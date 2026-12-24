package main

import (
	"html/template"
	"net/http"
	"os"
	"strconv"
	"strings"
)

func (v vendorAuth) supportPage(w http.ResponseWriter, r *http.Request) {
	cookie, e := r.Cookie("pp_vendor")
	if e != nil {
		http.Redirect(w, r, "/vendor/", 303)
		return
	}
	ctx := r.Context()
	tx, e := v.s.db.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	a := authTx{ctx: ctx, session: cookie.Value, tx: tx}
	d, e := a.delegation()
	if e != nil || d.operator.Role != "super_admin" {
		reject(w, 403, "forbidden", "Super Admin required.")
		return
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	vendorHeaders(w)
	env := os.Getenv("NODE_ENV")
	_ = supportView.ExecuteTemplate(w, "support", object{"csrf": csrf(v.secret, cookie.Value), "operator": d.operator.ID, "current": d.info(), "connected": (env == "test" || env == "development") && os.Getenv("LICENSE_OWNER_CONNECTIONS") != "", "customer": r.URL.Query().Get("customerId")})
}
func parseSupportForm(w http.ResponseWriter, r *http.Request) (supportInput, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if r.ParseForm() != nil {
		return supportInput{}, false
	}
	f := r.PostForm
	mins, _ := strconv.Atoi(f.Get("minutes"))
	return supportInput{TargetID: f.Get("targetId"), CustomerID: f.Get("customerId"), OwnerID: f.Get("ownerId"), Reason: f.Get("reason"), GrantID: f.Get("grantId"), Minutes: mins, Scopes: f["scopes"]}, true
}
func (a authTx) supportResult(code int, out object) {
	vendorHeaders(a.w)
	if code >= 400 {
		_ = supportView.ExecuteTemplate(a.w, "error", out)
		return
	}
	if a.op == "stop" || strings.HasSuffix(a.op, "/start") {
		a.w.Header().Set("HX-Redirect", "/vendor/support")
		return
	}
	if a.op == "owner/accounts" {
		out["customer"] = a.r.PostForm.Get("customerId")
		out["reason"] = a.r.PostForm.Get("reason")
		out["grant"] = a.r.PostForm.Get("grantId")
	}
	_ = supportView.ExecuteTemplate(a.w, a.op, out)
}

var supportView = template.Must(template.New("support").Parse(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="htmx-config" content='{"allowEval":false,"allowScriptTags":false,"includeIndicatorStyles":false,"historyCacheSize":0}'>
<title>Support access · PharmaPro</title><script defer src="/assets/htmx.min.js"></script><script defer src="/vendor/static/vendor.js"></script><link rel="stylesheet" href="/vendor/static/portal.css">
<style>body{max-width:44rem;margin:auto;padding:4vw;color:#163244;background:#f4f7f9;font:1rem/1.55 system-ui;overflow-wrap:anywhere}article,form{background:white;padding:1.2rem;margin-block:1rem;border-radius:1rem}input,button,select{font:inherit;padding:.6rem;display:block;margin:.4rem 0;width:100%;box-sizing:border-box}button{background:#085f54;color:white;border:none;border-radius:.4rem}input[type=checkbox]{display:inline;width:auto}</style></head>
<body hx-history="false" hx-headers='{"X-Requested-With":"pharmapro-license-admin","X-CSRF-Token":"{{.csrf}}"}' hx-target="#result">
<h1>Support access</h1>
{{with .current}}<article><h2>Read-only session for {{.targetName}}</h2><p>{{.reason}}</p><p>Expires {{.until}}</p>
<button hx-post="/vendor/support/stop">End support session</button>
{{if eq .kind "staff"}}<a href="/vendor/customers">View as staff member</a>{{else}}<button hx-get="/vendor/support/owner/view">View authorized overview</button>{{end}}</article>
{{else}}<a href="/vendor/customers">Return to customers</a><p>Operator ID <code>{{.operator}}</code></p>
{{if .connected}}
<form hx-post="/vendor/support/owner/request" method="post"><h2>Request owner consent</h2>
<label>Customer ID<input name="customerId" value="{{.customer}}" required></label>
<label>Reason<input name="reason" required minlength="5" maxlength="500"></label>
<label>Minutes<input type="number" name="minutes" min="5" max="60" value="15" required></label>
<input type="hidden" name="scopes" value="accounts"><label><input type="checkbox" name="scopes" value="overview"> Include sales overview</label>
<button>Request access</button></form>
<form hx-post="/vendor/support/owner/accounts" method="post"><h2>Use an approved grant</h2>
<label>Customer ID<input name="customerId" value="{{.customer}}" required></label>
<label>Grant ID<input name="grantId" required></label><label>Approved reason<input name="reason" required minlength="5" maxlength="500"></label>
<button>Find accounts</button></form>
{{else}}<p>Owner connections are disabled.</p>{{end}}{{end}}
<section id="result" aria-live="polite"></section></body></html>
{{define "error"}}<p role="alert">{{.message}}</p>{{end}}
{{define "owner/request"}}<p>Request recorded. Share this reference with the owner <code>{{.requestId}}</code></p>{{end}}
{{define "owner/accounts"}}<form method="post" hx-post="/vendor/support/owner/start">
<input type="hidden" name="customerId" value="{{.customer}}"><input type="hidden" name="reason" value="{{.reason}}"><input type="hidden" name="grantId" value="{{.grant}}">
<label>Owner<select name="ownerId" required>{{range .accounts}}<option value="{{.id}}">{{.displayName}} · {{.email}}</option>{{end}}</select></label><button>Start read-only session</button></form>{{end}}
{{define "owner/view"}}<article><h2>{{.owner.displayName}}</h2><p>{{.from}} to {{.to}}</p><p>All amounts in paisa</p>
<dl><dt>Sales</dt><dd>{{.overview.sales.count}}</dd><dt>Gross</dt><dd>{{.overview.sales.grossPaisa}}</dd><dt>Refunds</dt><dd>{{.overview.returns.refundedPaisa}}</dd><dt>Net sales</dt><dd>{{.overview.netSalesPaisa}}</dd><dt>Net cash</dt><dd>{{.overview.cash.netPaisa}}</dd></dl></article>{{end}}`))
