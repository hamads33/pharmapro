package main

import (
	"context"
	"crypto/cipher"
	"crypto/hmac"
	"encoding/base32"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf16"
)

type vendorAuth struct {
	s       server
	secret  string
	aead    cipher.AEAD
	origins []string
	release releaseService
}
type admin struct {
	ID    string `json:"id"`
	Name  string `json:"displayName"`
	Email string `json:"email"`
	Role  string `json:"role"`
}

var roleLabels = map[string]string{
	"super_admin":      "Vendor Super Admin",
	"operations_admin": "Vendor Operations Admin",
	"support_engineer": "Vendor Support Engineer",
	"license_manager":  "Vendor Billing/License Manager",
	"auditor":          "Vendor Read-Only Auditor",
}

func permissions(role, scope string) []string {
	p := []string{}
	if scope != "full" || roleLabels[role] == "" {
		return p
	}
	p = append(p, "platform.read")
	super, ops, manager := role == "super_admin", role == "operations_admin", role == "license_manager"
	if role != "support_engineer" {
		p = append(p, "audit.read")
	}
	if role != "auditor" {
		p = append(p, "notes.write")
	}
	if super || ops || manager {
		p = append(p, "customers.manage")
	}
	if super || ops {
		p = append(p, "customers.lifecycle")
	}
	if super || manager {
		p = append(p, "licenses.manage", "devices.manage")
	}
	if super || ops {
		p = append(p, "deployments.manage", "releases.manage")
	}
	if super {
		p = append(p, "releases.publish_stable", "staff.manage")
	}
	return p
}
func (v vendorAuth) me(a admin, scope, session string) object {
	return object{"admin": a, "scope": scope, "roleLabel": roleLabels[a.Role], "permissions": permissions(a.Role, scope), "csrfToken": csrf(v.secret, session)}
}

type authTx struct {
	vendorAuth
	ctx                 context.Context
	tx                  pgx.Tx
	w                   http.ResponseWriter
	r                   *http.Request
	session, bucket, op string
	hash                []byte
	html                bool
}

func (a authTx) finish(code int, result object) {
	if a.tx.Commit(a.ctx) != nil {
		unavailable(a.w)
		return
	}
	if a.html {
		if strings.HasPrefix(a.r.URL.Path, "/vendor/support/") {
			a.supportResult(code, result)
			return
		}
		a.render(code, result)
		return
	}
	send(a.w, code, result)
}
func (a authTx) deny(status int, reason, msg string) {
	if a.bucket != "" {
		_, e := a.tx.Exec(a.ctx, `INSERT INTO api_attempt_limits AS t(bucket,key_hash,hits,until) VALUES($1,$2,1,now()+interval '15 minutes')
ON CONFLICT(bucket,key_hash) DO UPDATE SET hits=CASE WHEN t.until<=now() THEN 1 ELSE t.hits+1 END,until=CASE WHEN t.until<=now() THEN excluded.until ELSE t.until END`, a.bucket, a.hash)
		if e != nil {
			unavailable(a.w)
			return
		}
	}
	a.finish(status, object{"error": reason, "message": msg})
}
func (a authTx) audit(id, action string, details object) error {
	_, e := a.tx.Exec(a.ctx, "INSERT INTO license_audit(actor,admin_id,action,details) VALUES('vendor',NULLIF($1,'')::uuid,$2,$3)", id, action, details)
	return e
}
func (a authTx) failure(id, action string) error {
	var locked bool
	e := a.tx.QueryRow(a.ctx, `UPDATE vendor_admins SET failed_attempts=CASE WHEN failed_attempts>=4 THEN 0 ELSE failed_attempts+1 END,
 locked_until=CASE WHEN failed_attempts>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1 RETURNING locked_until IS NOT NULL`, id).Scan(&locked)
	if e != nil {
		return e
	}
	if locked {
		return a.audit(id, action+".locked", object{})
	}
	return a.audit(id, action+".failed", object{})
}
func (a authTx) sessionReply(user admin, scope string) {
	val := token()
	_, e := a.tx.Exec(a.ctx, `INSERT INTO vendor_sessions(id_hash,admin_id,scope,expires_at) VALUES($1,$2,$3,now()+interval '12 hours')`, sum(val), user.ID, scope)
	if e != nil || a.tx.Commit(a.ctx) != nil {
		unavailable(a.w)
		return
	}
	age := 43200
	out := a.me(user, scope, val)
	if scope == "mfa_setup" {
		age = 900
		out = object{"mfaSetupRequired": true, "csrfToken": csrf(a.secret, val)}
	}
	setSession(a.w, val, age)
	if a.html {
		a.render(200, out)
		return
	}
	send(a.w, 200, out)
}
func setSession(w http.ResponseWriter, val string, age int) {
	http.SetCookie(w, &http.Cookie{Name: "pp_vendor", Value: val, Path: "/vendor/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: age})
}
func (v vendorAuth) register(m *http.ServeMux) {
	v.business(m)
	v.registerSupport(m)
	for _, op := range []string{"login", "mfa/setup", "mfa/setup/confirm", "mfa/verify", "password-token", "logout", "me"} {
		method := "POST "
		if op == "me" {
			method = "GET "
		}
		m.HandleFunc(method+"/vendor/v1/auth/"+op, func(w http.ResponseWriter, r *http.Request) { v.handle(w, r, op, false) })
		if op != "me" {
			m.HandleFunc(method+"/vendor/auth/"+op, func(w http.ResponseWriter, r *http.Request) { v.handle(w, r, op, true) })
		}
	}
	v.navigation(m)
}
func (v vendorAuth) handle(w http.ResponseWriter, r *http.Request, op string, html bool) {
	ctx := r.Context()
	w.Header().Set("Cache-Control", "no-store")
	var session string
	if c, e := r.Cookie("pp_vendor"); e == nil {
		session = c.Value
	}
	if op != "me" {
		allowed := false
		for _, origin := range v.origins {
			if strings.TrimSpace(origin) != "" && strings.TrimSpace(origin) == r.Header.Get("Origin") {
				allowed = true
			}
		}
		needsToken := op == "mfa/setup" || op == "mfa/setup/confirm" || op == "logout" && session != ""
		if !allowed || r.Header.Get("X-Requested-With") != "pharmapro-license-admin" || needsToken && !hmac.Equal([]byte(csrf(v.secret, session)), []byte(r.Header.Get("X-CSRF-Token"))) {
			reject(w, 403, "csrf", "Request refused.")
			return
		}
	}
	fields := map[string]string{}
	if op != "me" {
		limit := int64(1024)
		if op == "login" || op == "password-token" {
			limit = 2048
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		if html {
			if r.ParseForm() != nil {
				reject(w, 400, "invalid_request", "Invalid request.")
				return
			}
			for k, x := range r.PostForm {
				if len(x) != 1 {
					reject(w, 400, "invalid_request", "Invalid request.")
					return
				}
				fields[k] = x[0]
			}
		} else if op != "logout" && op != "mfa/setup" {
			data, e := io.ReadAll(r.Body)
			var raw map[string]*string
			if e != nil || json.Unmarshal(data, &raw) != nil {
				reject(w, 400, "invalid_request", "Invalid request.")
				return
			}
			for k, x := range raw {
				if x == nil {
					reject(w, 400, "invalid_request", "Invalid request.")
					return
				}
				fields[k] = *x
			}
		}
	}
	var spec map[string]int
	var bucket string
	var max int
	switch op {
	case "login":
		spec = map[string]int{"email": 200, "password": 256}
		bucket, max = "vendor_login", 10
	case "mfa/verify":
		spec = map[string]int{"challenge": 100, "code": 12}
		bucket, max = "vendor_mfa", 20
	case "mfa/setup/confirm":
		spec = map[string]int{"code": 12}
		bucket, max = "vendor_mfa", 20
	case "password-token":
		spec = map[string]int{"token": 100, "password": 256}
		bucket, max = "vendor_token", 10
	}
	if len(spec) != len(fields) {
		reject(w, 400, "invalid_request", "Invalid request.")
		return
	}
	for k, n := range spec {
		if x, ok := fields[k]; !ok || len(utf16.Encode([]rune(x))) > n {
			reject(w, 400, "invalid_request", "Invalid request.")
			return
		}
	}
	ip, _, e := net.SplitHostPort(r.RemoteAddr)
	if e != nil {
		unavailable(w)
		return
	}
	if op == "login" || op == "password-token" {
		select {
		case passwordSlot <- struct{}{}:
			defer func() { <-passwordSlot }()
		default:
			reject(w, 429, "rate_limited", "Please retry shortly.")
			return
		}
	}
	tx, e := v.s.db.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	a := authTx{v, ctx, tx, w, r, session, bucket, op, sum(ip), html}
	if bucket != "" {
		var blocked bool
		if tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM api_attempt_limits WHERE bucket=$1 AND key_hash=$2 AND until>now() AND hits>=$3)", bucket, a.hash, max).Scan(&blocked) != nil {
			unavailable(w)
			return
		}
		if blocked {
			reject(w, 429, "rate_limited", "Too many attempts. Try again in 15 minutes.")
			return
		}
	}
	switch op {
	case "login":
		a.login(fields["email"], fields["password"])
	case "mfa/verify":
		a.verify(fields["challenge"], fields["code"])
	case "password-token":
		a.password(fields["token"], fields["password"])
	case "logout":
		var operator string
		logoutErr := tx.QueryRow(ctx, "SELECT admin_id::text FROM vendor_sessions WHERE id_hash=$1 AND (impersonated_admin_id IS NOT NULL OR owner_support IS NOT NULL) FOR UPDATE", sum(session)).Scan(&operator)
		if logoutErr == nil {
			logoutErr = a.clearSupport(operator, "signed_out")
		}
		if logoutErr != nil && !errors.Is(logoutErr, pgx.ErrNoRows) {
			unavailable(w)
			return
		}
		if _, e = tx.Exec(ctx, "UPDATE vendor_sessions SET revoked_at=now() WHERE id_hash=$1 AND revoked_at IS NULL", sum(session)); e != nil {
			unavailable(w)
			return
		}
		setSession(w, "", -1)
		a.finish(200, object{"ok": true})
	default:
		a.enroll(fields["code"])
	}
}
func (a authTx) login(email, password string) {
	var u admin
	var valid, locked, enrolled bool
	var stored string
	e := a.tx.QueryRow(a.ctx, `SELECT id::text,display_name,email,role,status='active' AND password_hash IS NOT NULL,COALESCE(locked_until>now(),false),mfa_enabled_at IS NOT NULL,COALESCE(password_hash,'') FROM vendor_admins WHERE email=$1 FOR UPDATE`, strings.ToLower(strings.TrimSpace(email))).Scan(&u.ID, &u.Name, &u.Email, &u.Role, &valid, &locked, &enrolled, &stored)
	if e != nil && !errors.Is(e, pgx.ErrNoRows) {
		unavailable(a.w)
		return
	}
	if valid && locked {
		a.deny(429, "locked", "Too many failed attempts. Try again in 15 minutes.")
		return
	}
	if !passwordMatches(password, stored) || !valid {
		if valid {
			e = a.failure(u.ID, "vendor.login")
		} else {
			reason := "unknown"
			if u.ID != "" {
				reason = "inactive"
			}
			e = a.audit(u.ID, "vendor.login.failed", object{"reason": reason})
		}
		if e != nil {
			unavailable(a.w)
			return
		}
		a.deny(401, "invalid_credentials", "E-mail or password is incorrect.")
		return
	}
	if !enrolled {
		_, e = a.tx.Exec(a.ctx, "UPDATE vendor_admins SET failed_attempts=0, locked_until=NULL WHERE id=$1", u.ID)
		if e != nil || a.audit(u.ID, "vendor.login.mfa_setup_required", object{}) != nil {
			unavailable(a.w)
			return
		}
		a.sessionReply(u, "mfa_setup")
		return
	}
	challenge := token()
	if _, e = a.tx.Exec(a.ctx, "INSERT INTO vendor_mfa_challenges(id_hash,admin_id,expires_at) VALUES($1,$2,now()+interval '5 minutes')", sum(challenge), u.ID); e != nil {
		unavailable(a.w)
		return
	}
	a.finish(200, object{"mfaRequired": true, "challenge": challenge})
}
func (a authTx) verify(challenge, code string) {
	var u admin
	var locked bool
	var last int64
	var data []byte
	e := a.tx.QueryRow(a.ctx, `SELECT a.id::text,a.display_name,a.email,a.role,COALESCE(a.locked_until>now(),false),a.mfa_last_step,a.mfa_secret
 FROM vendor_mfa_challenges c JOIN vendor_admins a ON c.admin_id=a.id WHERE c.id_hash=$1 AND c.expires_at>now() AND c.attempts<5 AND c.used_at IS NULL AND a.status='active' AND a.mfa_enabled_at IS NOT NULL FOR UPDATE OF a,c`, sum(challenge)).Scan(&u.ID, &u.Name, &u.Email, &u.Role, &locked, &last, &data)
	if errors.Is(e, pgx.ErrNoRows) {
		a.deny(401, "invalid_challenge", "Sign in again.")
		return
	}
	if e != nil {
		unavailable(a.w)
		return
	}
	if locked {
		a.deny(429, "locked", "Too many failed attempts. Try again in 15 minutes.")
		return
	}
	seed, e := unseal(a.aead, data)
	if e != nil {
		unavailable(a.w)
		return
	}
	step := validStep(seed, code, last)
	if _, e = a.tx.Exec(a.ctx, `UPDATE vendor_mfa_challenges SET attempts=attempts+1,used_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id_hash=$1`, sum(challenge), step > 0); e != nil {
		unavailable(a.w)
		return
	}
	if step == 0 {
		if a.failure(u.ID, "vendor.mfa") != nil {
			unavailable(a.w)
			return
		}
		a.deny(401, "mfa_invalid", "That code is not correct.")
		return
	}
	_, e = a.tx.Exec(a.ctx, "UPDATE vendor_admins SET mfa_last_step=$2,failed_attempts=0,locked_until=NULL WHERE id=$1", u.ID, step)
	if e != nil || a.audit(u.ID, "vendor.login.success", object{}) != nil {
		unavailable(a.w)
		return
	}
	a.sessionReply(u, "full")
}
func (a authTx) enroll(code string) {
	if a.op == "me" {
		d, err := a.delegation()
		if err == nil {
			if _, err = a.tx.Exec(a.ctx, "UPDATE vendor_sessions SET last_seen_at=now() WHERE id_hash=$1", sum(a.session)); err != nil {
				unavailable(a.w)
				return
			}
			user := d.operator
			if d.active && d.owner == nil {
				user = d.target
			}
			out := a.me(user, "full", a.session)
			out["support"] = d.info()
			a.finish(200, out)
			return
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			unavailable(a.w)
			return
		}
	}
	var u admin
	var scope string
	var pending []byte
	var enrolled bool
	e := a.tx.QueryRow(a.ctx, `SELECT a.id::text,a.display_name,a.email,a.role,s.scope,CASE WHEN a.mfa_pending_until>now() THEN a.mfa_pending_secret END,a.mfa_enabled_at IS NOT NULL
FROM vendor_sessions s JOIN vendor_admins a ON s.admin_id=a.id WHERE s.id_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '2 hours' AND a.status='active' AND s.impersonated_admin_id IS NULL AND s.owner_support IS NULL FOR UPDATE OF a,s`, sum(a.session)).Scan(&u.ID, &u.Name, &u.Email, &u.Role, &scope, &pending, &enrolled)
	if errors.Is(e, pgx.ErrNoRows) || e == nil && (scope == "full" && (!enrolled || a.op != "me") || scope == "mfa_setup" && enrolled) {
		reject(a.w, 401, "unauthenticated", "Sign in again.")
		return
	}
	if e != nil {
		unavailable(a.w)
		return
	}
	if _, e = a.tx.Exec(a.ctx, "UPDATE vendor_sessions SET last_seen_at=now() WHERE id_hash=$1", sum(a.session)); e != nil {
		unavailable(a.w)
		return
	}
	if a.op == "me" {
		out := a.me(u, scope, a.session)
		out["support"] = nil
		a.finish(200, out)
		return
	}
	if a.op == "mfa/setup" {
		seed := randomBytes(20)
		if _, e = a.tx.Exec(a.ctx, "UPDATE vendor_admins SET mfa_pending_secret=$2,mfa_pending_until=now()+interval '15 minutes' WHERE id=$1", u.ID, seal(a.aead, seed)); e != nil {
			unavailable(a.w)
			return
		}
		encoded := base32.StdEncoding.EncodeToString(seed)
		label := strings.ReplaceAll(url.QueryEscape("PharmaPro Licensing:"+u.Email), "+", "%20")
		a.finish(200, object{"secret": encoded, "otpauthUri": "otpauth://totp/" + label + "?secret=" + encoded + "&issuer=PharmaPro%20Licensing&algorithm=SHA1&digits=6&period=30"})
		return
	}
	if pending == nil {
		a.deny(409, "mfa_state", "Start the set-up again.")
		return
	}
	seed, e := unseal(a.aead, pending)
	if e != nil {
		unavailable(a.w)
		return
	}
	step := validStep(seed, code, 0)
	if step == 0 {
		a.deny(400, "mfa_invalid", "That code is not correct. Check the time on your phone.")
		return
	}
	_, e = a.tx.Exec(a.ctx, `UPDATE vendor_admins SET mfa_secret=mfa_pending_secret,mfa_pending_secret=NULL,mfa_pending_until=NULL,mfa_last_step=$2,mfa_enabled_at=now() WHERE id=$1`, u.ID, step)
	if e == nil {
		_, e = a.tx.Exec(a.ctx, "UPDATE vendor_sessions SET revoked_at=now() WHERE admin_id=$1 AND scope='mfa_setup' AND revoked_at IS NULL", u.ID)
	}
	if e != nil || a.audit(u.ID, "vendor.mfa.enabled", object{}) != nil {
		unavailable(a.w)
		return
	}
	a.sessionReply(u, "full")
}
func (a authTx) password(tok, password string) {
	if len(utf16.Encode([]rune(password))) < 14 {
		reject(a.w, 400, "weak_password", "Use at least 14 characters.")
		return
	}
	set := map[rune]bool{}
	for _, r := range password {
		set[r] = true
	}
	if len(set) < 6 {
		reject(a.w, 400, "weak_password", "Use a less repetitive password.")
		return
	}
	var id string
	e := a.tx.QueryRow(a.ctx, "UPDATE vendor_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING admin_id::text", sum(tok)).Scan(&id)
	if errors.Is(e, pgx.ErrNoRows) {
		a.deny(400, "invalid_token", "This link is invalid or has expired. Ask for a new one.")
		return
	}
	if e != nil {
		unavailable(a.w)
		return
	}
	stored, e := hashPassword(password)
	if e == nil {
		_, e = a.tx.Exec(a.ctx, "UPDATE vendor_admins SET password_hash=$2,failed_attempts=0,locked_until=NULL WHERE id=$1", id, stored)
	}
	if e == nil {
		_, e = a.tx.Exec(a.ctx, "UPDATE vendor_sessions SET revoked_at=now() WHERE admin_id=$1 AND revoked_at IS NULL", id)
	}
	if e == nil {
		_, e = a.tx.Exec(a.ctx, "UPDATE vendor_mfa_challenges SET used_at=now() WHERE admin_id=$1 AND used_at IS NULL", id)
	}
	if e != nil {
		unavailable(a.w)
		return
	}
	a.finish(200, object{"ok": true})
}
