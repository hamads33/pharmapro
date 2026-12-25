package main

import (
	"context"
	"crypto/hmac"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

type vendorTx struct {
	check                   verification
	support                 object
	ctx                     context.Context
	tx                      pgx.Tx
	adminID, role, id, csrf string
}
type problem struct {
	status    int
	code, msg string
}

func (p problem) Error() string { return p.msg }

var bad = problem{400, "invalid_request", "Invalid request."}
var missing = problem{404, "not_found", "Record not found."}

type operation func(vendorTx, object) (object, error)

func (v vendorAuth) business(m *http.ServeMux) {
	register := func(method, path, perm string, limit int64, fields string, fn operation) {
		for _, prefix := range []string{"/vendor/v1/", "/vendor/"} {
			html := prefix == "/vendor/"
			if !html && method == "GET" && (path == "company" || path == "offline") {
				continue
			}
			m.HandleFunc(method+" "+prefix+path, func(w http.ResponseWriter, r *http.Request) {
				ctx := r.Context()
				cookie, e := r.Cookie("pp_vendor")
				if e != nil || cookie.Value == "" {
					vendorSignIn(w, r)
					return
				}
				csrfToken := csrf(v.secret, cookie.Value)
				if method == "POST" {
					allowed := false
					for _, origin := range v.origins {
						if strings.TrimSpace(origin) != "" && strings.TrimSpace(origin) == r.Header.Get("Origin") {
							allowed = true
						}
					}
					if !allowed || r.Header.Get("X-Requested-With") != "pharmapro-license-admin" || !hmac.Equal([]byte(csrfToken), []byte(r.Header.Get("X-CSRF-Token"))) {
						reject(w, 403, "csrf", "Request refused.")
						return
					}
				}
				in := object{}
				if method == "GET" {
					for k, v := range r.URL.Query() {
						in[k] = v[0]
					}
				} else {
					if html && path == "company" {
						limit = 850000
					}
					r.Body = http.MaxBytesReader(w, r.Body, limit)
					if html {
						if r.ParseForm() != nil {
							reject(w, 400, "invalid_request", "Invalid request.")
							return
						}
						for k, values := range r.PostForm {
							x := values[0]
							switch k {
							case "supportRepId", "logo":
								if x == "" {
									in[k] = nil
								} else {
									in[k] = x
								}
							case "rolloutPercent", "percent", "schemaVersion", "min", "max", "size", "durationDays", "maxDevices", "maxBranches", "extendDays":
								if x != "" {
									n, err := strconv.Atoi(x)
									if err != nil {
										reject(w, 400, "invalid_request", "Invalid request.")
										return
									}
									in[k] = float64(n)
								}
							case "approve", "restricted":
								if x == "true" || x == "false" {
									in[k] = x == "true"
								}
							default:
								in[k] = x
							}
						}
					} else {
						data, e := io.ReadAll(r.Body)
						if e != nil || json.Unmarshal(data, &in) != nil || in == nil {
							reject(w, 400, "invalid_request", "Invalid request.")
							return
						}
					}
					if html && path == "releases" {
						in["artifact"] = map[string]any{"file": in["file"], "url": in["url"], "sha512": in["sha512"], "size": in["size"]}
						in["protocol"] = map[string]any{"min": in["min"], "max": in["max"]}
						for _, k := range []string{"file", "url", "sha512", "size", "min", "max"} {
							delete(in, k)
						}
					}
					for k, x := range in {
						if !slices.Contains(strings.Fields(fields), k) || x == nil && k != "logo" && k != "supportRepId" {
							reject(w, 400, "invalid_request", "Invalid request.")
							return
						}
					}
				}
				var check verification
				if path == "releases/{id}/publish" || path == "releases/{id}/verify" {
					check, e = v.preflight(ctx, r.PathValue("id"), cookie.Value, path == "releases/{id}/publish")
					if e != nil {
						unavailable(w)
						return
					}
				}
				tx, e := v.s.db.Begin(ctx)
				if e != nil {
					unavailable(w)
					return
				}
				defer tx.Rollback(ctx)
				u := vendorTx{check: check, ctx: ctx, tx: tx, id: r.PathValue("id"), csrf: csrfToken}
				actor := authTx{ctx: ctx, tx: tx, session: cookie.Value}
				delegate, e := actor.delegation()
				if e == nil {
					u.adminID = delegate.operator.ID
					u.role = delegate.operator.Role
					if delegate.active {
						if method != "GET" || path == "offline" {
							reject(w, 403, "support_read_only", "End the current support session.")
							return
						}
						if delegate.owner != nil {
							reject(w, 403, "support_scope", "End the owner support session.")
							return
						}
						u.role = delegate.target.Role
						u.support = delegate.info()
						if actor.audit(u.adminID, "support.read", object{"kind": "staff", "readOnly": true, "targetId": delegate.target.ID, "path": r.URL.Path}) != nil {
							unavailable(w)
							return
						}
					}
				}
				if errors.Is(e, pgx.ErrNoRows) {
					vendorSignIn(w, r)
					return
				}
				if e != nil {
					unavailable(w)
					return
				}
				if !slices.Contains(permissions(u.role, "full"), perm) {
					reject(w, 403, "forbidden", "Your role does not allow this.")
					return
				}
				if _, e = tx.Exec(ctx, "UPDATE vendor_sessions SET last_seen_at=now() WHERE id_hash=$1", sum(cookie.Value)); e != nil {
					unavailable(w)
					return
				}
				if fn == nil {
					v.offline(u, w, in, path, html)
					return
				}
				if html && path == "transfers" && !r.URL.Query().Has("status") {
					in["status"] = "requested"
				}
				out, e := fn(u, in)
				if html && method == "GET" && e == nil {
					out["brand"] = delegate.brand
					out["withLogo"] = delegate.withLogo
					out["operator"] = delegate.operator.Name
					out["roleLabel"] = roleLabels[u.role]
					if path == "transfers" {
						out["filter"] = in["status"]
					}
				}
				if html && method == "GET" && e == nil && path == "overview" {
					var profile []object
					profile, e = u.query("name tagline supportEmail website logo", companySQL)
					if e == nil && len(profile) > 0 {
						out["company"] = profile[0]
					}
				}
				if html && method == "GET" && e == nil && path == "customers/{id}" && slices.Contains(permissions(u.role, "full"), "customers.manage") {
					out["reps"], e = u.query("id name", "SELECT id::text,display_name FROM vendor_admins WHERE status='active' ORDER BY display_name")
				}
				if e != nil {
					var p problem
					if errors.Is(e, pgx.ErrNoRows) {
						e = missing
					}
					if errors.As(e, &p) {
						if html {
							vendorHeaders(w)
							_ = supportView.ExecuteTemplate(w, "error", object{"message": p.msg})
							return
						}
						reject(w, p.status, p.code, p.msg)
						return
					}
					unavailable(w)
					return
				}
				if tx.Commit(ctx) != nil {
					unavailable(w)
					return
				}
				if html {
					u.view(w, r, path, out)
					return
				}
				send(w, 200, out)
			})
		}
	}
	m.HandleFunc("GET /vendor/v1/company", v.profile)
	m.HandleFunc("GET /vendor/v1/banner", v.publicBanner)
	register("POST", "company/banner", "staff.manage", 850000, "headline message placement through artwork", updateBanner)
	m.HandleFunc("GET /vendor/brand-logo", v.logo)
	register("GET", "company", "staff.manage", 0, "", companySettings)
	register("GET", "offline", "licenses.manage", 0, "", offlinePage)
	register("POST", "company", "staff.manage", 300000, "name tagline supportEmail website logo", company)
	register("GET", "overview", "platform.read", 0, "", overview)
	register("POST", "customers/{id}/status", "customers.lifecycle", 4096, "status reason", customerStatus)
	register("POST", "customers/{id}/account", "customers.manage", 4096, "supportRepId onboardingStatus renewalStatus", customerAccount)
	register("GET", "deployments", "platform.read", 0, "", deployments)
	register("POST", "deployments/{id}", "deployments.manage", 4096, "releaseChannel role branchCode counterCode reason", saveDeployment)
	register("GET", "staff", "platform.read", 0, "", staffList)
	register("GET", "admins", "staff.manage", 0, "", adminsList)
	register("GET", "signing-keys", "platform.read", 0, "", keysList)
	register("POST", "staff", "staff.manage", 4096, "email displayName role reason", createStaff)
	for op, field := range map[string]string{"security": "action", "role": "role", "status": "status"} {
		register("POST", "staff/{id}/"+op, "staff.manage", 4096, field+" reason", func(u vendorTx, in object) (object, error) { return changeStaff(u, in, op) })
	}
	register("GET", "releases", "platform.read", 0, "", releaseList)
	register("POST", "releases", "releases.manage", 4096, "channel version minFromVersion schemaVersion protocol artifact notes", draft)
	for op, field := range map[string]string{"publish": "rolloutPercent", "rollout": "percent", "verify": "", "pause": "", "resume": "", "withdraw": "reason"} {
		register("POST", "releases/{id}/"+op, "releases.manage", 4096, field, func(u vendorTx, in object) (object, error) { return v.changeRelease(u, in, op) })
	}
	register("POST", "offline-activations", "licenses.manage", 8192, "request licenseId", nil)
	register("POST", "installations/{id}/entitlement", "devices.manage", 1024, "", nil)
	register("GET", "customers/{id}", "platform.read", 0, "", customerDetail)
	register("GET", "licenses/{id}", "platform.read", 0, "", licenseDetail)
	register("GET", "transfers", "platform.read", 0, "", transferList)
	register("GET", "audit", "audit.read", 0, "", auditList)
	for _, path := range []string{"customers", "customers/{id}"} {
		register("POST", path, "customers.manage", 8192, "businessName contactName phone email city address", saveCustomer)
	}
	register("POST", "customers/{id}/notes", "notes.write", 8192, "body", addNote)
	register("POST", "licenses", "licenses.manage", 4096, "customerId type validFrom expiresAt durationDays maxDevices maxBranches reason", newLicense)
	for op, fields := range map[string]string{"renew": "expiresAt extendDays", "status": "status", "convert": "type expiresAt durationDays", "terms": "maxDevices maxBranches"} {
		register("POST", "licenses/{id}/"+op, "licenses.manage", 2048, fields+" reason", func(u vendorTx, in object) (object, error) { return changeLicense(u, in, op) })
	}
	register("POST", "installations/{id}/release", "devices.manage", 2048, "reason identityCheck", changeInstallation)
	register("POST", "installations/{id}/restriction", "devices.manage", 2048, "reason restricted", func(u vendorTx, in object) (object, error) {
		if _, ok := in["restricted"].(bool); !ok {
			return nil, bad
		}
		return changeInstallation(u, in)
	})
	register("POST", "transfers/{id}/decision", "devices.manage", 2048, "approve identityCheck releaseInstallationId", decide)
}
func (u vendorTx) audit(action, customer, license, device string, details object) error {
	_, e := u.tx.Exec(u.ctx, `INSERT INTO license_audit(actor,admin_id,action,customer_id,license_id,device_id,details) VALUES('vendor',$1,$2,NULLIF($3,''),NULLIF($4,''),NULLIF($5,''),$6)`, u.adminID, action, customer, license, device, details)
	return e
}
func str(in object, k string, min, max int) (string, bool) {
	x, ok := in[k].(string)
	if !ok {
		return "", in[k] == nil && min == 0
	}
	x = strings.TrimSpace(x)
	n := len(utf16.Encode([]rune(x)))
	return x, n >= min && n <= max
}
func number(in object, k string, max, def int) (int, bool) {
	if in[k] == nil {
		return def, def >= 0
	}
	x, ok := in[k].(float64)
	return int(x), ok && x >= 1 && x <= float64(max) && x == float64(int(x))
}
func date(in object, k string) (*time.Time, bool) {
	if in[k] == nil {
		return nil, true
	}
	x, ok := in[k].(string)
	if !ok || !strings.HasSuffix(x, "Z") {
		return nil, false
	}
	d, e := time.Parse(time.RFC3339Nano, x)
	d = d.Truncate(time.Millisecond)
	return &d, e == nil
}
func isoTime(d *time.Time) any {
	if d == nil {
		return nil
	}
	return d.UTC().Format("2006-01-02T15:04:05.000Z")
}
func (u vendorTx) query(keys, sql string, args ...any) ([]object, error) {
	rows, e := u.tx.Query(u.ctx, sql, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	names := strings.Fields(keys)
	results := []object{}
	for rows.Next() {
		values, e := rows.Values()
		if e != nil {
			return nil, e
		}
		if len(values) != len(names) {
			return nil, errors.New("column count mismatch")
		}
		item := object{}
		for j, x := range values {
			if d, ok := x.(time.Time); ok {
				x = isoTime(&d)
			}
			item[names[j]] = x
		}
		results = append(results, item)
	}
	return results, rows.Err()
}
