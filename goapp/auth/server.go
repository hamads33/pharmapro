package auth

import (
	"context"
	"crypto/hmac"
	"encoding/base32"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type M = map[string]any
type Server struct {
	Pool                      *pgxpool.Pool
	Secret                    string
	Key                       []byte
	Origin                    string
	Required, Secure, Cashier bool
	slot                      chan struct{}
}

func New(p *pgxpool.Pool, secret, key, origin string) *Server {
	return &Server{Pool: p, Secret: secret, Key: digest("pharmapro-owner-mfa-v1:" + key), Origin: origin, Required: true, Secure: true, slot: make(chan struct{}, 1)}
}

type account struct {
	ID, Email, Name, Hash string
	Enabled, Locked       bool
	Secret, Pending       []byte
	Last                  int64
	Left                  int
}
type result struct {
	status int
	body   M
	cookie string
}

func ok(v M) result                       { return result{200, v, ""} }
func fail(n int, code, msg string) result { return result{n, M{"error": code, "message": msg}, ""} }

var denied = fail(401, "unauthenticated", "Sign in to continue.")
var invalid = fail(401, "invalid_credentials", "E-mail or password is incorrect.")
var badCode = fail(401, "mfa_invalid", "Invalid or expired verification code.")
var state = fail(409, "mfa_state", "Check your two-step verification settings.")
var busy = fail(503, "unavailable", "Service temporarily unavailable.")
var csrfErr = fail(403, "csrf", "Invalid request token.")

func send(w http.ResponseWriter, v result) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(v.status)
	json.NewEncoder(w).Encode(v.body)
}
func cookie(r *http.Request) string {
	c, e := r.Cookie("pp_owner")
	if e != nil {
		return ""
	}
	if len(c.Value) != 43 || !tokenPattern.MatchString(c.Value) {
		return ""
	}
	return c.Value
}
func (a *Server) me(b account, v string) M {
	return M{"account": M{"id": b.ID, "email": b.Email, "displayName": b.Name}, "csrfToken": a.csrf(v), "features": M{"cashierReports": a.Cashier, "mfaRequired": a.Required}, "mfa": M{"enabled": b.Enabled, "recoveryCodesLeft": b.Left}}
}
func (a *Server) Guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		res := a.run(r, "me", nil)
		api := strings.HasPrefix(r.URL.Path, "/owner/v1/")
		if res.status != 200 {
			if api || res.status != 401 {
				send(w, res)
			} else {
				redirect(w, r, "/login")
			}
			return
		}
		if a.Required && !res.body["mfa"].(M)["enabled"].(bool) {
			if api {
				send(w, fail(403, "mfa_enrollment_required", "Set up two-step verification (Account) before viewing reports."))
			} else {
				redirect(w, r, "/account")
			}
			return
		}
		next.ServeHTTP(w, r)
	})
}
func (a *Server) Register(m *http.ServeMux) {
	for _, op := range []string{"me", "login", "logout", "password-token", "change-password", "mfa/verify", "mfa/setup", "mfa/enable", "mfa/disable", "mfa/recovery-codes"} {
		method := "POST"
		if op == "me" {
			method = "GET"
		}
		m.HandleFunc(method+" /owner/v1/auth/"+op, func(w http.ResponseWriter, r *http.Request) {
			var in map[string]string
			if method == "POST" {
				if r.Header.Get("X-Requested-With") != "pharmapro-dashboard" || !a.allowed(r) {
					send(w, csrfErr)
					return
				}
				limit := int64(4096)
				if strings.HasPrefix(op, "mfa/") {
					limit = 2048
				}
				if op == "logout" {
					limit = 1024
				}
				d := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
				if op != "logout" && (d.Decode(&in) != nil || in == nil || d.Decode(new(any)) != io.EOF) {
					send(w, fail(400, "invalid_request", "Invalid request."))
					return
				}
			}
			v := a.run(r, op, in)
			a.setCookie(w, v)
			send(w, v)
		})
	}
	a.pages(m)
}
func (a *Server) allowed(r *http.Request) bool {
	return r.Header.Get("Origin") == "" || r.Header.Get("Origin") == a.Origin
}
func (a *Server) setCookie(w http.ResponseWriter, v result) {
	if v.cookie == "" {
		return
	}
	age := 604800
	value := v.cookie
	if value == "-" {
		age = -1
		value = ""
	}
	http.SetCookie(w, &http.Cookie{Name: "pp_owner", Path: "/", HttpOnly: true, Secure: a.Secure, SameSite: http.SameSiteStrictMode, MaxAge: age, Value: value})
}

type operation struct {
	ctx context.Context
	tx  pgx.Tx
	err error
	ip  string
}

func (o *operation) exec(q string, args ...any) int64 {
	if o.err != nil {
		return 0
	}
	tag, e := o.tx.Exec(o.ctx, q, args...)
	o.err = e
	return tag.RowsAffected()
}
func (o *operation) audit(id, action string) {
	o.exec("INSERT INTO owner_audit(account_id,action,ip) VALUES(NULLIF($1,'')::uuid,$2,$3)", id, action, o.ip)
}
func (a *Server) run(r *http.Request, op string, in map[string]string) result {
	if v := validation(op, in); v != nil {
		return *v
	}
	if op == "me" {
		return a.session(r)
	}
	if op != "logout" {
		select {
		case a.slot <- struct{}{}:
			defer func() { <-a.slot }()
		case <-r.Context().Done():
			return busy
		case <-time.After(2 * time.Second):
			return busy
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	tx, e := a.Pool.Begin(ctx)
	if e != nil {
		return busy
	}
	defer tx.Rollback(ctx)
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	o := operation{ctx: ctx, tx: tx, ip: ip}
	bucket := map[string]string{"login": "owner_login", "mfa/verify": "owner_mfa", "password-token": "owner_token"}[op]
	if bucket != "" {
		max := 10
		if bucket == "owner_mfa" {
			max = 30
		}
		var blocked bool
		if tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM api_attempt_limits WHERE bucket=$1 AND key_hash=$2 AND until>now() AND hits>=$3)", bucket, digest(ip), max).Scan(&blocked) != nil {
			return busy
		}
		if blocked {
			return fail(429, "rate_limited", "Try again in 15 minutes.")
		}
	}
	v := a.apply(&o, r, op, in)
	if v.status >= 500 || o.err != nil {
		return busy
	}
	if v.status >= 400 && bucket != "" {
		o.exec("INSERT INTO api_attempt_limits AS t(bucket,key_hash,hits,until) VALUES($1,$2,1,now()+interval '15 minutes') ON CONFLICT(bucket,key_hash) DO UPDATE SET hits=CASE WHEN t.until<=now() THEN 1 ELSE t.hits+1 END,until=greatest(t.until,CASE WHEN t.until<=now() THEN excluded.until ELSE t.until END)", bucket, digest(ip))
	}
	if o.err != nil || tx.Commit(ctx) != nil {
		return busy
	}
	return v
}
func (a *Server) apply(o *operation, r *http.Request, op string, in map[string]string) result {
	v := cookie(r)
	sid := digest(v)
	key := any(sid)
	where := "id=(SELECT account_id FROM owner_sessions WHERE id_hash=$1 AND revoked_at IS NULL AND expires_at>now() AND last_seen_at>now()-interval '8 hours')"
	switch op {
	case "login":
		where = "email=$1"
		key = strings.ToLower(strings.TrimSpace(in["email"]))
	case "mfa/verify":
		where = "id=(SELECT account_id FROM owner_mfa_challenges WHERE id_hash=$1 AND used_at IS NULL AND attempts<5 AND expires_at>now())"
		key = digest(in["challenge"])
	case "password-token":
		where = "id=(SELECT account_id FROM owner_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now())"
		key = digest(in["token"])
	default:
		if v == "" {
			return denied
		}
		if !hmac.Equal([]byte(a.csrf(v)), []byte(r.Header.Get("X-CSRF-Token"))) {
			return csrfErr
		}
	}
	var b account
	q := "SELECT id,email,display_name,coalesce(password_hash,''),mfa_enabled,coalesce(locked_until>now(),false),mfa_totp_secret,CASE WHEN mfa_pending_until>now() THEN mfa_pending_secret END,mfa_last_step,(SELECT count(*) FROM owner_recovery_codes WHERE account_id=owner_accounts.id AND used_at IS NULL) FROM owner_accounts WHERE status='active' AND " + where
	q += " FOR UPDATE"
	e := o.tx.QueryRow(o.ctx, q, key).Scan(&b.ID, &b.Email, &b.Name, &b.Hash, &b.Enabled, &b.Locked, &b.Secret, &b.Pending, &b.Last, &b.Left)
	badToken := fail(400, "invalid_token", "This link is invalid, expired or already used. Ask for a new one.")
	if e != nil {
		if !errors.Is(e, pgx.ErrNoRows) {
			return busy
		}
		switch op {
		case "login":
			matches(in["password"], "")
			o.audit("", "login.failed")
			return invalid
		case "mfa/verify":
			return badCode
		case "password-token":
			return badToken
		}
		return denied
	}
	id := b.ID
	revoke := func(except []byte) {
		o.exec("UPDATE owner_sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL AND ($2::bytea IS NULL OR id_hash<>$2)", id, except)
		o.exec("UPDATE owner_mfa_challenges SET used_at=now() WHERE account_id=$1 AND used_at IS NULL", id)
	}

	success := ok(M{"ok": true})
	if op == "logout" {
		o.exec("UPDATE owner_sessions SET revoked_at=now() WHERE id_hash=$1", sid)
		o.audit(id, "logout")
		success.cookie = "-"
		return success
	}
	weak := fail(400, "weak_password", "Use 12–256 characters, with at least five distinct characters and without your email name.")
	if op == "password-token" {
		if !strong(in["password"], b.Email) {
			return weak
		}
		if o.exec("UPDATE owner_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()", key) != 1 {
			return badToken
		}
		o.exec("UPDATE owner_accounts SET password_hash=$2,password_changed_at=now(),failed_attempts=0,locked_until=NULL,mfa_pending_secret=NULL WHERE id=$1", id, hash(in["password"]))
		revoke(nil)
		o.audit(id, "password.set")
		return success
	}
	if b.Locked {
		return fail(429, "locked", "Too many failed attempts. Try again in 15 minutes.")
	}
	failed := func() {
		o.exec("UPDATE owner_accounts SET locked_until=CASE WHEN failed_attempts>=4 THEN now()+interval '15 minutes' END,failed_attempts=(failed_attempts+1)%5 WHERE id=$1", id)
		o.audit(id, op+".failed")
	}
	if op != "mfa/verify" && op != "mfa/enable" {
		pass := in["password"]
		if op == "change-password" {
			pass = in["currentPassword"]
		}
		if !matches(pass, b.Hash) {
			failed()
			return invalid
		}
	}
	if op == "login" && b.Enabled {
		c := token()
		expires := time.Now().UTC().Add(5 * time.Minute).Truncate(time.Millisecond)
		o.exec("INSERT INTO owner_mfa_challenges(id_hash,account_id,expires_at,ip) VALUES($1,$2,$3,$4)", digest(c), id, expires, o.ip)
		o.audit(id, "login.password_ok_mfa_required")
		return ok(M{"mfaRequired": true, "challenge": c, "expiresAt": expires})
	}
	if op == "mfa/verify" {
		if !b.Enabled || o.exec("UPDATE owner_mfa_challenges SET attempts=attempts+1 WHERE id_hash=$1 AND used_at IS NULL AND attempts<5 AND expires_at>now()", key) != 1 {
			return badCode
		}
	}
	if op == "mfa/disable" && a.Required {
		return state
	}
	if op == "change-password" && !strong(in["newPassword"], b.Email) {
		return weak
	}
	if op == "mfa/setup" || op == "mfa/enable" {
		if b.Enabled {
			return state
		}
	} else if b.Enabled {
		secret, e := a.open(b.Secret)
		if e != nil {
			return busy
		}
		if i := step(secret, in["code"], b.Last); i != 0 {
			o.exec("UPDATE owner_accounts SET mfa_last_step=$2 WHERE id=$1", id, i)
		} else if o.exec("UPDATE owner_recovery_codes SET used_at=now() WHERE account_id=$1 AND code_hash=$2 AND used_at IS NULL", id, a.recovery(in["code"])) == 1 {
			b.Left--
			o.audit(id, "mfa.recovery_used")
		} else {
			failed()
			return badCode
		}
	} else if op == "mfa/disable" || op == "mfa/recovery-codes" {
		return state
	}
	switch op {
	case "login", "mfa/verify":
		if op == "mfa/verify" {
			o.exec("UPDATE owner_mfa_challenges SET used_at=now() WHERE id_hash=$1", key)
		}
		o.exec("UPDATE owner_accounts SET failed_attempts=0,locked_until=NULL WHERE id=$1", id)
		v = token()
		o.exec("INSERT INTO owner_sessions(id_hash,account_id,expires_at,ip,user_agent) VALUES($1,$2,now()+interval '7 days',$3,left($4,200))", digest(v), id, o.ip, r.UserAgent())
		o.audit(id, "login.success")
		return result{200, a.me(b, v), v}
	case "change-password":
		o.exec("UPDATE owner_accounts SET password_hash=$2,password_changed_at=now(),mfa_pending_secret=NULL WHERE id=$1", id, hash(in["newPassword"]))
		revoke(sid)
		o.audit(id, "password.changed")
	case "mfa/setup":
		secret := random(20)
		encoded := base32.StdEncoding.EncodeToString(secret)
		o.exec("UPDATE owner_accounts SET mfa_pending_secret=$2,mfa_pending_until=now()+interval '15 minutes' WHERE id=$1", id, a.seal(secret))
		o.audit(id, "mfa.setup")
		return ok(M{"secret": encoded, "otpauthUri": "otpauth://totp/" + url.QueryEscape("PharmaPro:"+b.Email) + "?secret=" + encoded + "&issuer=PharmaPro&algorithm=SHA1&digits=6&period=30"})
	case "mfa/disable":
		o.exec("UPDATE owner_accounts SET mfa_enabled=false,mfa_totp_secret=NULL,mfa_enabled_at=NULL,mfa_last_step=0 WHERE id=$1", id)
		o.exec("DELETE FROM owner_recovery_codes WHERE account_id=$1", id)
		revoke(sid)
		o.audit(id, "mfa.disabled")
	case "mfa/enable", "mfa/recovery-codes":
		if op == "mfa/enable" {
			if b.Pending == nil {
				return state
			}
			s, e := a.open(b.Pending)
			if e != nil {
				return busy
			}
			i := step(s, in["code"], 0)
			if i == 0 {
				failed()
				return badCode
			}
			o.exec("UPDATE owner_accounts SET mfa_enabled=true,mfa_totp_secret=mfa_pending_secret,mfa_pending_secret=NULL,mfa_pending_until=NULL,mfa_last_step=$2,mfa_enabled_at=now() WHERE id=$1", id, i)
			revoke(sid)
		}
		codes := []string{}
		o.exec("DELETE FROM owner_recovery_codes WHERE account_id=$1", id)
		for range 10 {
			c := base32.StdEncoding.EncodeToString(random(7))
			c = c[:5] + "-" + c[5:10]
			codes = append(codes, c)
			o.exec("INSERT INTO owner_recovery_codes(account_id,code_hash) VALUES($1,$2)", id, a.recovery(c))
		}
		o.audit(id, op)
		return ok(M{"recoveryCodes": codes})
	default:
		return busy
	}
	return success
}

func redirect(w http.ResponseWriter, r *http.Request, path string) {
	if r.Header.Get("HX-Request") == "true" {
		w.Header().Set("HX-Redirect", path)
		w.WriteHeader(200)
		return
	}
	http.Redirect(w, r, path, 303)
}
