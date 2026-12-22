package support

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"html/template"
	"net/http"
	"os"
	"strconv"
	"time"
)

var consentPage = template.Must(template.New("support").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vendor support · PharmaPro</title><link rel="stylesheet" href="/assets/owner.v1.css"></head>
<body><main><a href="/account">← Account</a><h1>Vendor support access</h1>
<aside>Read-only access expires automatically. Approve only a verified operator and purpose. All decisions are logged.</aside>
<h2>Pending requests</h2><a href="/account/support">Refresh requests</a>
{{range .requests}}<article><strong>{{.operatorName}}</strong>{{.operatorId}} · {{.purpose}} · Expires {{.expiresAt}}
<form method="post"><input type="hidden" name="csrf" value="{{$.csrf}}">
<input type="hidden" name="requestId" value="{{.id}}"><input type="hidden" name="operatorId" value="{{.operatorId}}">
<input type="hidden" name="purpose" value="{{.purpose}}">
{{range .scopes}}<label><input type="checkbox" name="scopes" value="{{.}}">{{.}}</label>{{end}}
<label>Minutes<input type="number" min="5" max="{{.minutes}}" name="minutes" value="{{.minutes}}" required></label>
<button name="op" value="grants">Approve selected access</button></form></article>{{else}}<p>No pending requests.</p>{{end}}
<h2>Grant access manually</h2><form method="post"><input type="hidden" name="csrf" value="{{.csrf}}">
<label>Operator UUID<input name="operatorId" required></label><label>Purpose<input name="purpose" required minlength="5" maxlength="500"></label>
<label>Minutes<input type="number" min="5" max="60" value="15" required name="minutes"></label>
<label><input type="checkbox" name="scopes" value="accounts">Accounts</label><label><input type="checkbox" name="scopes" value="overview">Overview</label>
<button name="op" value="grants">Grant selected access</button></form>
<h2>Grants</h2>{{range .grants}}<article><strong>{{.purpose}}</strong>Grant {{.id}} · Operator {{.operatorId}} · Installation {{.installationId}} · {{range .scopes}}{{.}} {{end}} · Expires {{.expiresAt}}
{{if .revokedAt}}Revoked {{.revokedAt}}{{else}}<form method="post"><input type="hidden" name="csrf" value="{{$.csrf}}"><input type="hidden" name="grantId" value="{{.id}}"><button name="op" value="revoke">Revoke access</button></form>{{end}}</article>{{else}}<p>No grants.</p>{{end}}
<h2>Audit log</h2>{{range .audit}}<p>{{.at}} · {{.action}} · {{.detail}}</p>{{else}}<p>No events.</p>{{end}}
</main></body></html>`))

func (s server) html(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private,no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	secret := os.Getenv("OWNER_SESSION_SECRET")
	if s.customer == "" || s.db == nil || len(secret) < 32 {
		http.Error(w, "Operational support is disabled.", 503)
		return
	}
	if r.Method == "POST" {
		r.Body = http.MaxBytesReader(w, r.Body, 8192)
		if r.Header.Get("Origin") == "" || r.ParseForm() != nil {
			http.Error(w, "Invalid submission.", 403)
			return
		}
		r.Header.Set("X-CSRF-Token", r.PostForm.Get("csrf"))
		r.Header.Set("X-Requested-With", "pharmapro-dashboard")
	}
	account, hash, ok := s.authorize(w, r.WithContext(ctx))
	if !ok {
		return
	}
	if r.Method == "POST" {
		op := r.PostForm.Get("op")
		v := object{"grantId": r.PostForm.Get("grantId")}
		if op == "grants" {
			n, _ := strconv.Atoi(r.PostForm.Get("minutes"))
			v = object{"operatorId": r.PostForm.Get("operatorId"), "purpose": r.PostForm.Get("purpose"), "minutes": n, "scopes": r.PostForm["scopes"]}
			if req := r.PostForm.Get("requestId"); req != "" {
				v["requestId"] = req
			}
		} else if op != "revoke" {
			http.Error(w, "Invalid action.", 400)
			return
		}
		raw, _ := json.Marshal(v)
		b, valid := decode(raw, op)
		if !valid {
			http.Error(w, "Check operator ID, purpose, scope and duration.", 400)
			return
		}
		err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { _, e := s.apply(ctx, tx, op, account, hash, b); return e })
		if err != nil {
			if audit(ctx, s.db, "grant.denied", b.GrantID, account, b.OperatorID, "Owner support approval refused.") != nil {
				http.Error(w, "Unable to record decision.", 500)
				return
			}
			http.Error(w, "Owner support consent refused.", 403)
			return
		}
		http.Redirect(w, r, "/account/support", 303)
		return
	}
	data, err := s.list(ctx, account)
	if err != nil {
		http.Error(w, "Could not load support information.", 500)
		return
	}
	c, err := r.Cookie("pp_owner")
	if err != nil {
		http.Error(w, "Session expired.", 401)
		return
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("csrf:" + c.Value))
	data["csrf"] = base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	consentPage.Execute(w, data)
}
