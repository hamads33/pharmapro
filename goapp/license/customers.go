package main

import (
	"errors"
	"github.com/jackc/pgx/v5"
	"html/template"
	"net/http"
	"pharmapro/goapp/assets"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"
)

func (s server) portal(m *http.ServeMux) {
	assets.Register(m)
	m.HandleFunc("GET /vendor/v1/customers", s.customers)
	m.HandleFunc("GET /vendor/customers", s.customers)
}

const customerQuery = `SELECT c.id,c.business_name,c.contact_name,c.phone,c.email,c.city,c.address,c.status,c.status_reason,
 c.support_rep_id::text,c.onboarding_status,c.renewal_status,
 to_char(c.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 to_char(c.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 (SELECT count(*) FROM licenses l WHERE l.customer_id=c.id),
 (SELECT to_char(min(l.expires_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM licenses l WHERE l.customer_id=c.id AND l.status='active'),
 (SELECT count(*) FROM installations i JOIN licenses l ON l.id=i.license_id WHERE l.customer_id=c.id AND i.status='active')
 FROM license_customers c WHERE
 ($1='%%' OR lower(c.business_name) LIKE $1 OR lower(c.contact_name) LIKE $1 OR c.phone LIKE $1
 OR lower(c.email) LIKE $1 OR lower(c.city) LIKE $1 OR c.id=$2 OR EXISTS
 (SELECT 1 FROM licenses l WHERE l.customer_id=c.id AND (l.id=$2 OR l.key_hint=upper($2))))
 AND ($3='' OR c.status=$3)
 AND ($4::int IS NULL OR EXISTS (SELECT 1 FROM licenses l WHERE l.customer_id=c.id AND l.status='active' AND l.expires_at<=now()+$4::int*interval '24 hours'))
 ORDER BY lower(c.business_name) LIMIT 200`

func (s server) customers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cookie, e := r.Cookie("pp_vendor")
	if e != nil || cookie.Value == "" {
		vendorSignIn(w, r)
		return
	}
	tx, e := s.db.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	a := authTx{ctx: ctx, tx: tx, session: cookie.Value}
	d, e := a.delegation()
	role := d.operator.Role
	if e == nil && d.active {
		if d.owner != nil {
			reject(w, 403, "support_scope", "End the owner support session.")
			return
		}
		role = d.target.Role
		e = a.audit(d.operator.ID, "support.read", object{"kind": "staff", "readOnly": true, "path": r.URL.Path, "targetId": d.target.ID})
	}
	if e == nil {
		_, e = tx.Exec(ctx, "UPDATE vendor_sessions SET last_seen_at=now() WHERE id_hash=$1", sum(cookie.Value))
	}
	if e == nil {
		e = tx.Commit(ctx)
	}
	if errors.Is(e, pgx.ErrNoRows) {
		vendorSignIn(w, r)
		return
	}
	if e != nil {
		unavailable(w)
		return
	}
	if roleLabels[role] == "" {
		vendorSignIn(w, r)
		return
	}
	q := r.URL.Query()
	term, status := q.Get("q"), q.Get("status")
	var days *int
	invalid := len(utf16.Encode([]rune(term))) > 100
	if (q.Has("status") && (status != "" || r.URL.Path == "/vendor/v1/customers")) && status != "active" && status != "suspended" && status != "archived" {
		invalid = true
	}
	if d := q.Get("expiring"); d != "" {
		n, e := strconv.Atoi(d)
		if e != nil || n < 0 || n > 365 {
			invalid = true
		}
		days = &n
	}
	if invalid {
		reject(w, 400, "invalid_request", "Invalid request.")
		return
	}
	rows, e := s.db.Query(ctx, customerQuery, "%"+strings.ToLower(term)+"%", strings.TrimSpace(term), status, days)
	if e != nil {
		unavailable(w)
		return
	}
	defer rows.Close()
	list := []object{}
	for rows.Next() {
		values, e := rows.Values()
		if e != nil {
			unavailable(w)
			return
		}
		item := object{}
		for j, k := range []string{"id", "businessName", "contactName", "phone", "email", "city", "address", "status", "statusReason", "supportRepId", "onboardingStatus", "renewalStatus", "createdAt", "updatedAt", "licenseCount", "nextExpiry", "activeDevices"} {
			item[k] = values[j]
		}
		list = append(list, item)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	if r.URL.Path == "/vendor/v1/customers" {
		send(w, 200, object{"customers": list})
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Vary", "HX-Request")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	view := "page"
	if r.Header.Get("HX-Request") == "true" {
		view = "results"
	}
	_ = customerView.ExecuteTemplate(w, view, object{"Brand": d.brand, "Logo": d.withLogo, "Operator": d.operator.Name, "Role": roleLabels[role], "Support": d.info(), "Super": role == "super_admin", "Licenses": !d.active && slices.Contains(permissions(role, "full"), "licenses.manage"), "Manage": !d.active && slices.Contains(permissions(role, "full"), "customers.manage"), "Audit": slices.Contains(permissions(role, "full"), "audit.read"), "Term": term, "Status": status, "CSRF": csrf(strings.TrimPrefix(string(s.ipKey), "ip:"), cookie.Value), "Days": q.Get("expiring"), "List": list})
}

var customerView = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="htmx-config" content='{"allowEval":false,"allowScriptTags":false,"includeIndicatorStyles":false}'>
<title>Customers · PharmaPro</title><script defer src="/assets/htmx.min.js"></script><script defer src="/vendor/static/vendor.js"></script><link rel="stylesheet" href="/vendor/static/portal.css">
<style>body{margin:0 auto;max-width:66rem;padding:4vw;background:#f4f7f9;color:#152f42;font:1rem/1.5 system-ui}
form{display:flex;flex-wrap:wrap;gap:1rem;align-items:end}input,button,select{display:block;font:inherit;border:1px solid #789;border-radius:.4rem;padding:.55rem}button{background:#085f54;color:white}section{overflow:auto}table{border-collapse:collapse;width:100%;background:white}td,th{text-align:left;padding:.85rem;border-bottom:1px solid #d6e0eb}small{display:block;color:#495c6d}</style>
</head><body hx-history="false"><a class="skip-link" href="#content">Skip to customers</a><header class="brand">{{if .Logo}}<img alt="" src="/vendor/brand-logo">{{end}}<span>{{.Brand}}<small>{{.Operator}} · {{.Role}}</small></span> <button hx-post="/vendor/auth/logout" hx-headers='{"X-Requested-With":"pharmapro-license-admin","X-CSRF-Token":"{{.CSRF}}"}'>Sign out</button></header><main><nav aria-label="Vendor">{{if .Super}}<a href="/vendor/support">Support</a> <a href="/vendor/company">Company</a> · {{end}}{{if .Licenses}}<a href="/vendor/offline">Offline activation</a> · {{end}} <a href="/vendor/overview">Overview</a> <a href="/vendor/deployments">Deployments</a> <a href="/vendor/transfers">Transfers</a> <a href="/vendor/staff">Staff</a> <a href="/vendor/releases">Releases</a> {{if .Audit}} <a href="/vendor/audit">Audit</a>{{end}}</nav>{{with .Support}}<aside class="support-notice">Viewing as {{.targetName}} · Read-only until {{.until}}. <a href="/vendor/support">End support session</a></aside>{{end}}<h1 id="content" tabindex="-1">Customers</h1>
{{if .Manage}}<details><summary>Add customer</summary><form method="post" hx-post="/vendor/customers" hx-headers='{"X-Requested-With":"pharmapro-license-admin","X-CSRF-Token":"{{.CSRF}}"}'><label>Business name<input required name="businessName" maxlength="200"></label><label>City<input name="city" maxlength="80"></label><button>Create customer</button></form></details>{{end}}
<form hx-get="/vendor/customers" hx-target="#results">
<label>Name, contact or licence<input type="search" maxlength="100" name="q" value="{{.Term}}"></label>
<label>Status<select name="status"><option value="">All</option><option value="active" {{if eq .Status "active"}}selected{{end}}>Active</option><option value="suspended" {{if eq .Status "suspended"}}selected{{end}}>Suspended</option><option value="archived" {{if eq .Status "archived"}}selected{{end}}>Archived</option></select></label>
<label>Expires within days<input type="number" name="expiring" min="0" max="365" value="{{.Days}}"></label><button>Search</button></form>
<section id="results" aria-live="polite">{{template "results" .}}</section></main></body></html>
{{define "results"}}<p>{{len .List}} customers shown · Up to 200 results</p>
<table><thead><tr><th>Pharmacy</th><th>Status</th><th>Licences</th><th>Active devices</th><th>Next expiry (UTC)</th></tr></thead>
<tbody>{{range .List}}<tr><td><a href="/vendor/customers/{{.id}}">{{.businessName}}</a><small>{{.city}}</small></td><td>{{.status}}</td><td>{{.licenseCount}}</td><td>{{.activeDevices}}</td><td>{{if .nextExpiry}}{{slice .nextExpiry 0 10}}{{else}}—{{end}}</td></tr>{{else}}<tr><td colspan="5">No matching customers</td></tr>{{end}}</tbody></table>{{end}}`))
