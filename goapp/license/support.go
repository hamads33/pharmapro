package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"
)

type delegation struct {
	operator, target admin
	brand            string
	withLogo         bool
	until            *time.Time
	reason           string
	owner            map[string]string
	active           bool
}

func (d delegation) info() object {
	if !d.active {
		return nil
	}
	v := object{"operatorId": d.operator.ID, "operatorName": d.operator.Name, "reason": d.reason, "until": d.until.UTC().Format("2006-01-02T15:04:05.000Z"), "kind": "staff", "targetId": d.target.ID, "targetName": d.target.Name}
	if d.owner != nil {
		v["kind"] = "owner"
		v["customerId"] = d.owner["customerId"]
		v["grantId"] = d.owner["grantId"]
		v["targetId"] = d.owner["id"]
		v["targetName"] = d.owner["name"]
	}
	return v
}
func (a authTx) clearSupport(id, reason string) error {
	_, e := a.tx.Exec(a.ctx, "UPDATE vendor_sessions SET impersonated_admin_id=NULL,owner_support=NULL,impersonation_until=NULL,impersonation_reason=NULL WHERE id_hash=$1", sum(a.session))
	if e != nil {
		return e
	}
	return a.audit(id, "support.ended", object{"reason": reason})
}
func (a authTx) delegation() (d delegation, e error) {
	var other string
	e = a.tx.QueryRow(a.ctx, `SELECT a.id::text,a.email,a.display_name,a.role,s.impersonation_until,coalesce(s.impersonation_reason,''),s.owner_support,coalesce(s.impersonated_admin_id::text,''),c.name,c.logo IS NOT NULL
 FROM vendor_sessions s JOIN vendor_admins a ON a.id=s.admin_id CROSS JOIN vendor_company c WHERE c.singleton AND s.id_hash=$1 AND s.scope='full' AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '2 hours' AND a.status='active' AND a.mfa_enabled_at IS NOT NULL FOR UPDATE OF s FOR SHARE OF a`, sum(a.session)).Scan(&d.operator.ID, &d.operator.Email, &d.operator.Name, &d.operator.Role, &d.until, &d.reason, &d.owner, &other, &d.brand, &d.withLogo)
	if e != nil {
		return
	}
	if other == "" && d.owner == nil {
		return
	}
	if d.operator.Role == "super_admin" && d.until != nil && d.until.After(time.Now()) {
		if other != "" && d.owner == nil {
			e = a.tx.QueryRow(a.ctx, "SELECT id::text,email,display_name,role FROM vendor_admins WHERE id=$1 AND status='active' AND role<>'super_admin' FOR SHARE", other).Scan(&d.target.ID, &d.target.Email, &d.target.Name, &d.target.Role)
			if e == nil {
				d.active = true
				return
			}
			if !errors.Is(e, pgx.ErrNoRows) {
				return
			}
		} else if other == "" && d.owner != nil {
			d.active = true
			return
		}
	}
	e = a.clearSupport(d.operator.ID, "expired_or_unavailable")
	return
}

type supportInput struct {
	TargetID, CustomerID, Reason, GrantID, OwnerID string
	Minutes                                        int
	Scopes                                         []string
}

var supportUUID = regexp.MustCompile("(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")

func parseSupportJSON(body io.Reader, op string) (supportInput, bool) {
	var in supportInput
	raw, e := io.ReadAll(body)
	var fields map[string]json.RawMessage
	if e != nil || json.Unmarshal(raw, &fields) != nil || json.Unmarshal(raw, &in) != nil {
		return in, false
	}
	keys := map[string]string{"staff/start": "targetId reason", "owner/request": "customerId reason minutes scopes", "owner/accounts": "customerId grantId reason", "owner/start": "customerId ownerId grantId reason"}
	allowed := strings.Fields(keys[op])
	if len(allowed) != len(fields) {
		return in, false
	}
	for _, k := range allowed {
		if fields[k] == nil || string(fields[k]) == "null" {
			return in, false
		}
	}
	return in, true
}
func validSupport(in supportInput, op string) bool {
	reasonLength := len(utf16.Encode([]rune(in.Reason)))
	if reasonLength < 5 || reasonLength > 500 {
		return false
	}
	if op == "staff/start" {
		return supportUUID.MatchString(in.TargetID)
	}
	if in.CustomerID == "" || len(utf16.Encode([]rune(in.CustomerID))) > 80 {
		return false
	}
	if op == "owner/request" {
		if in.Minutes < 5 || in.Minutes > 60 || len(in.Scopes) < 1 || len(in.Scopes) > 2 {
			return false
		}
		for _, s := range in.Scopes {
			if s != "accounts" && s != "overview" {
				return false
			}
		}
		return true
	}
	return supportUUID.MatchString(in.GrantID) && (op == "owner/accounts" || op == "owner/start" && supportUUID.MatchString(in.OwnerID))
}

func ownerCall(ctx context.Context, d delegation, op string, in supportInput) (object, error) {
	var conns map[string]struct{ URL, Secret, InstallationID string }
	env := os.Getenv("NODE_ENV")
	disconnected := problem{409, "not_connected", "Owner support is not connected for this customer."}
	if env != "test" && env != "development" || json.Unmarshal([]byte(os.Getenv("LICENSE_OWNER_CONNECTIONS")), &conns) != nil {
		return nil, disconnected
	}
	if op == "owner/view" {
		in.CustomerID = d.owner["customerId"]
		in.GrantID = d.owner["grantId"]
		in.OwnerID = d.owner["id"]
		in.Reason = d.reason
	}
	c, ok := conns[in.CustomerID]
	u, e := url.Parse(c.URL)
	if !ok || len(c.Secret) < 32 || c.InstallationID == "" || e != nil || u.User != nil || u.Host == "" || u.RawQuery != "" || u.Fragment != "" || u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")) {
		return nil, disconnected
	}
	b := randomBytes(16)
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	nonce := fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
	p := object{"customerId": in.CustomerID, "operatorId": d.operator.ID, "operatorName": d.operator.Name, "installationId": c.InstallationID, "reason": in.Reason, "nonce": nonce, "expiresAt": time.Now().Add(30 * time.Second).UnixMilli()}
	switch op {
	case "owner/request":
		p["action"] = "request"
		p["scopes"] = in.Scopes
		p["minutes"] = in.Minutes
	case "owner/view":
		p["action"] = "overview"
		p["ownerId"] = in.OwnerID
		p["grantId"] = in.GrantID
	default:
		p["action"] = "accounts"
		p["grantId"] = in.GrantID
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if e = enc.Encode(p); e != nil {
		return nil, e
	}
	body := bytes.TrimSpace(buf.Bytes())
	mac := hmac.New(sha256.New, []byte(c.Secret))
	mac.Write(body)
	req, e := http.NewRequestWithContext(ctx, "POST", strings.TrimSuffix(c.URL, "/")+"/owner/v1/support/read", bytes.NewReader(body))
	if e != nil {
		return nil, e
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-PharmaPro-Support-Signature", hex.EncodeToString(mac.Sum(nil)))
	client := http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, e := client.Do(req)
	if e != nil {
		return nil, problem{503, "unreachable", "Owner service unavailable."}
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		code := resp.StatusCode
		if code != 403 && code != 404 {
			code = 503
		}
		return nil, problem{code, "support_refused", "The owner API refused support."}
	}
	var out object
	dec := json.NewDecoder(io.LimitReader(resp.Body, 1<<20))
	dec.UseNumber()
	if e = dec.Decode(&out); e != nil || out == nil || dec.Decode(new(any)) != io.EOF {
		return nil, problem{503, "support_refused", "Invalid owner support response."}
	}
	return out, nil
}
func (v vendorAuth) registerSupport(m *http.ServeMux) {
	m.HandleFunc("GET /vendor/support", v.supportPage)
	for _, prefix := range []string{"/vendor/v1/support/", "/vendor/support/"} {
		html := prefix == "/vendor/support/"
		for _, op := range []string{"staff/start", "stop", "owner/request", "owner/accounts", "owner/start", "owner/view"} {
			method := "POST"
			if op == "owner/view" {
				method = "GET"
			}
			m.HandleFunc(method+" "+prefix+op, func(w http.ResponseWriter, r *http.Request) {
				c, e := r.Cookie("pp_vendor")
				if e != nil {
					reject(w, 401, "unauthenticated", "Sign in again.")
					return
				}
				var in supportInput
				if method == "POST" {
					allowed := false
					for _, o := range v.origins {
						if strings.TrimSpace(o) != "" && strings.TrimSpace(o) == r.Header.Get("Origin") {
							allowed = true
						}
					}
					if !allowed || r.Header.Get("X-Requested-With") != "pharmapro-license-admin" || !hmac.Equal([]byte(csrf(v.secret, c.Value)), []byte(r.Header.Get("X-CSRF-Token"))) {
						reject(w, 403, "csrf", "Request refused.")
						return
					}
					if op != "stop" {
						if html {
							var ok bool
							in, ok = parseSupportForm(w, r)
							if !ok {
								reject(w, 400, bad.code, bad.msg)
								return
							}
						} else {
							var valid bool
							in, valid = parseSupportJSON(http.MaxBytesReader(w, r.Body, 2048), op)
							if !valid {
								reject(w, 400, bad.code, bad.msg)
								return
							}
						}
						in.Reason = strings.TrimSpace(in.Reason)
						if !validSupport(in, op) {
							reject(w, 400, bad.code, bad.msg)
							return
						}
					}
				}
				ctx := r.Context()
				tx, e := v.s.db.Begin(ctx)
				if e != nil {
					unavailable(w)
					return
				}
				defer tx.Rollback(ctx)
				a := authTx{vendorAuth: v, tx: tx, ctx: ctx, w: w, r: r, session: c.Value, html: html, op: op}
				d, e := a.delegation()
				if e != nil {
					if errors.Is(e, pgx.ErrNoRows) {
						reject(w, 401, "unauthenticated", "Sign in again.")
					} else {
						unavailable(w)
					}
					return
				}
				id := d.operator.ID
				if _, e = tx.Exec(ctx, "UPDATE vendor_sessions SET last_seen_at=now() WHERE id_hash=$1", sum(c.Value)); e != nil {
					unavailable(w)
					return
				}
				if op == "stop" {
					if d.active && a.clearSupport(id, "operator_ended") != nil {
						unavailable(w)
						return
					}
					a.finish(200, object{"ok": true})
					return
				}
				if d.operator.Role != "super_admin" {
					reject(w, 403, "forbidden", "Super Admin required.")
					return
				}
				if op == "owner/view" {
					if !d.active || d.owner == nil {
						reject(w, 403, "support_scope", "Start owner support first.")
						return
					}
				} else if d.active {
					reject(w, 403, "support_read_only", "End the current support session.")
					return
				}
				var target, owner any
				var name string
				if op == "staff/start" {
					e = tx.QueryRow(ctx, "SELECT display_name FROM vendor_admins WHERE id::text=$1 AND role<>'super_admin' AND status='active' FOR SHARE", in.TargetID).Scan(&name)
					if e != nil && !errors.Is(e, pgx.ErrNoRows) {
						unavailable(w)
						return
					}
					if e != nil {
						reject(w, 400, "invalid_target", "Choose an active staff member.")
						return
					}
					target = in.TargetID
				} else {
					if op == "owner/view" {
						in.CustomerID = d.owner["customerId"]
						in.GrantID = d.owner["grantId"]
						if a.audit(id, "support.read", object{"kind": "owner", "targetId": d.owner["id"], "readOnly": true, "path": r.URL.Path}) != nil {
							unavailable(w)
							return
						}
					}
					out, e := ownerCall(ctx, d, op, in)
					outcome := "allowed"
					if e != nil {
						outcome = "denied"
					}
					scope := "accounts"
					if op == "owner/view" {
						scope = "overview"
					} else if op == "owner/request" {
						scope = "request"
					}
					details := object{"scope": scope, "customerId": in.CustomerID, "readOnly": true}
					if in.GrantID != "" {
						details["grantId"] = in.GrantID
					}
					if requestID, ok := out["requestId"].(string); ok {
						details["requestId"] = requestID
					}
					if a.audit(id, "support.owner."+outcome, details) != nil {
						unavailable(w)
						return
					}
					if e != nil {
						var p problem
						if errors.As(e, &p) {
							a.finish(p.status, object{"error": p.code, "message": p.msg})
						} else {
							unavailable(w)
						}
						return
					}
					if op != "owner/start" {
						a.finish(200, out)
						return
					}
					list, _ := out["accounts"].([]any)
					for _, entry := range list {
						row, _ := entry.(map[string]any)
						if row["id"] == in.OwnerID {
							name, _ = row["displayName"].(string)
						}
					}
					if name == "" {
						a.finish(404, object{"error": "not_found", "message": "Owner not found."})
						return
					}
					owner = object{"id": in.OwnerID, "name": name, "grantId": in.GrantID, "customerId": in.CustomerID}
				}
				until := time.Now().UTC().Add(15 * time.Minute).Truncate(time.Millisecond)
				_, e = tx.Exec(ctx, "UPDATE vendor_sessions SET impersonated_admin_id=$2,owner_support=$3,impersonation_until=$4,impersonation_reason=$5 WHERE id_hash=$1", sum(c.Value), target, owner, until, in.Reason)
				kind, targetID := "staff", in.TargetID
				if owner != nil {
					kind, targetID = "owner", in.OwnerID
				}
				if e != nil || a.audit(id, "support.started", object{"targetId": targetID, "targetName": name, "reason": in.Reason, "until": isoTime(&until), "kind": kind}) != nil {
					unavailable(w)
					return
				}
				a.finish(200, object{"until": isoTime(&until)})
			})
		}
	}
}
