package main

import (
	"html/template"
	"net/http"
	"slices"
	"strings"
)

func (u vendorTx) view(w http.ResponseWriter, r *http.Request, path string, out object) {
	vendorHeaders(w)
	if out["setupToken"] != nil {
		_ = vendorPages.ExecuteTemplate(w, "token", out)
		return
	}
	if out["verified"] != nil {
		_ = vendorPages.ExecuteTemplate(w, "verified", out)
		return
	}
	if r.Method == "POST" && out["licenseKey"] == nil {
		if path == "customers" || path == "customers/{id}" {
			w.Header().Set("HX-Redirect", "/vendor/customers/"+out["id"].(string))
		} else {
			w.Header().Set("HX-Refresh", "true")
		}
		return
	}
	perms := permissions(u.role, "full")
	for _, p := range []string{"deployments.manage", "customers.lifecycle", "staff.manage", "releases.manage", "releases.publish_stable", "customers.manage", "licenses.manage", "notes.write", "devices.manage", "audit.read"} {
		out[p] = slices.Contains(perms, p) && (u.support == nil || p == "audit.read")
	}
	out["CSRF"] = u.csrf
	out["adminID"] = u.adminID
	out["support"] = u.support
	out["offline"] = path == "offline"
	out["branding"] = path == "company"
	if profile, ok := out["company"].(object); ok {
		if logo, ok := profile["logo"].(string); ok && logoPattern.MatchString(logo) {
			profile["preview"] = template.URL(logo)
		}
	}
	out["overview"] = path == "overview"
	out["deployments"] = path == "deployments"
	out["showStaff"] = path == "staff"
	out["showReleases"] = path == "releases"
	out["showTransfers"] = path == "transfers"
	out["showEvents"] = path == "audit"
	if out["licenseKey"] != nil {
		_ = vendorPages.ExecuteTemplate(w, "issued", out)
		return
	}
	if path == "licenses/{id}" {
		out["licenses"] = []object{{"activeDevices": out["activeDevices"], "validFrom": out["validFrom"], "id": out["id"], "status": out["status"], "type": out["type"], "expiresAt": out["expiresAt"], "keyHint": out["keyHint"], "maxDevices": out["maxDevices"], "maxBranches": out["maxBranches"], "installations": out["installations"], "changes": out["changes"]}}
	}
	_ = vendorPages.ExecuteTemplate(w, "page", out)
}

var vendorPages = template.Must(template.New("page").Funcs(template.FuncMap{"choices": strings.Fields}).Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vendor records · PharmaPro</title><meta name="htmx-config" content='{"allowEval":false,"allowScriptTags":false,"includeIndicatorStyles":false,"historyCacheSize":0}'>
<script defer src="/assets/htmx.min.js"></script><script defer src="/vendor/static/vendor.js"></script><link rel="stylesheet" href="/vendor/static/portal.css">
<style>body{margin:0 auto;max-width:62rem;padding:4vw;background:#f4f7f9;color:#152f42;font:1rem/1.5 system-ui;overflow-wrap:anywhere}
form,nav{display:flex;flex-wrap:wrap;gap:1rem;align-items:end}input,button,select,textarea{display:block;font:inherit;border:1px solid #789;border-radius:.4rem;padding:.5rem;max-width:100%;box-sizing:border-box}button{background:#085f54;color:white;cursor:pointer}
a,summary{color:#07584d}summary{cursor:pointer;font-weight:600;padding:.6rem 0}
article{padding:1.2rem;border:1px solid #dae1e7;background:white;border-radius:.7rem;margin:1rem 0}
section{border-top:1px solid #d2dde3;padding:.7rem 0}small{display:block;color:#495c6d}code{font-size:1.1rem}</style></head>
<body hx-history="false" hx-headers='{"X-Requested-With":"pharmapro-license-admin","X-CSRF-Token":"{{.CSRF}}"}' hx-target="#notice">
<a class="skip-link" href="#content">Skip to content</a><header class="brand">{{if .withLogo}}<img alt="" src="/vendor/brand-logo">{{end}}<span>{{.brand}}<small>{{.operator}} · {{.roleLabel}}</small></span></header><nav aria-label="Vendor">{{if index . "staff.manage"}}<a href="/vendor/support">Support</a><a href="/vendor/company">Company</a>{{end}}{{if index . "licenses.manage"}}<a href="/vendor/offline">Offline activation</a>{{end}} <a href="/vendor/customers">Customers</a><a href="/vendor/overview">Overview</a> <a href="/vendor/deployments">Deployments</a> <a href="/vendor/transfers">Transfers</a><a href="/vendor/staff">Staff</a><a href="/vendor/releases">Releases</a>{{if index . "audit.read"}}<a href="/vendor/audit">Audit</a>{{end}}<button hx-post="/vendor/auth/logout">Sign out</button></nav>
{{with .support}}<aside class="support-notice">Viewing as {{.targetName}} · Read-only until {{.until}}. <a href="/vendor/support">End support session</a></aside>{{end}}
<main id="content" tabindex="-1"><div id="notice" aria-live="polite"></div>
{{if .offline}}{{template "offline" .}}{{end}}{{if .branding}}{{template "company" .company}}{{end}}
{{if .overview}}{{template "overview" .}}{{end}}{{if .deployments}}{{template "deployments" .}}{{end}}
{{if .showStaff}}{{template "staff" .}}{{end}}{{if .showReleases}}{{template "releases" .}}{{end}}
{{with .customer}}
<h1>{{.businessName}}</h1><small>{{.id}} · {{.status}} {{if ne .status "active"}}{{.statusReason}}{{end}}</small>{{if index $ "staff.manage"}}<a href="/vendor/support?customerId={{.id}}">Owner support</a>{{end}}{{template "account" $}}<p>{{.address}} {{.city}} · {{.contactName}} {{.phone}} {{.email}}</p>
{{if index $ "customers.manage"}}<details><summary>Edit customer</summary>
<form method="post" hx-post="/vendor/customers/{{.id}}">
<label>Business<input name="businessName" required value="{{.businessName}}"></label>
<label>Contact<input name="contactName" value="{{.contactName}}"></label><label>Phone<input name="phone" value="{{.phone}}"></label>
<label>Email<input name="email" value="{{.email}}"></label><label>City<input name="city" value="{{.city}}"></label>
<label>Address<input name="address" value="{{.address}}"></label><button>Save changes</button></form></details>{{end}}
{{if index $ "licenses.manage"}}<details><summary>Issue licence</summary>
<form method="post" hx-post="/vendor/licenses" hx-target="#issued" hx-disabled-elt="find button">
<input type="hidden" name="customerId" value="{{.id}}">{{template "plan"}}{{template "limits"}}{{template "reason"}}<button>Issue licence</button></form><div id="issued" aria-live="polite"></div></details>{{end}}
{{end}}
{{range .licenses}}
<article><h2>{{.type}} · {{.status}} · …{{.keyHint}}</h2><p><code>{{.id}}</code><br>{{.activeDevices}} of {{.maxDevices}} computers active · Branch limit {{.maxBranches}}<br>Valid from {{.validFrom}} · {{if .expiresAt}}Expires {{.expiresAt}}{{else}}Lifetime{{end}}</p>
{{if and (index $ "licenses.manage") (ne .status "revoked")}}
<details><summary>Offline activation</summary><form method="post" hx-post="/vendor/offline-activations" hx-target="next div"><input type="hidden" name="licenseId" value="{{.id}}"><label>Activation request<textarea name="request" required maxlength="6000"></textarea></label><button>Sign request</button></form><div></div></details>
{{if ne .type "lifetime"}}<details><summary>Renew</summary><form method="post" hx-post="/vendor/licenses/{{.id}}/renew"><label>Extend by days<input name="extendDays" type="number" min="1" max="3660" required></label>{{template "reason"}}<button>Renew</button></form></details>{{end}}
<details><summary>Convert plan</summary><form method="post" hx-post="/vendor/licenses/{{.id}}/convert">{{template "plan"}}{{template "reason"}}<button>Convert</button></form></details>
<details><summary>Change limits</summary><form method="post" hx-post="/vendor/licenses/{{.id}}/terms">{{template "limits" .}}{{template "reason"}}<button>Save limits</button></form></details>
<details><summary>Change status</summary><form method="post" hx-post="/vendor/licenses/{{.id}}/status" hx-confirm="Confirm the status change. Revocation is permanent."><label>New status<select name="status" required><option value="">Choose status</option><option>active</option><option>suspended</option><option>revoked</option></select></label>{{template "reason"}}<button>Apply status</button></form></details>{{end}}
{{range .installations}}<section><strong>{{.label}} · {{.status}}</strong><small>{{.id}} · {{.deviceId}} · {{.appVersion}}<br>Activated {{.activatedAt}} · Last seen {{.lastSeenAt}}</small>{{if .restricted}}<p>Restriction configured · {{.restrictionReason}}<br>Delivered at the next licence check. Requires desktop 0.1.1 or newer.</p>{{end}}{{if .releaseReason}}<p>Released {{.releasedAt}} · {{.releaseReason}}</p>{{end}}
{{if index $ "devices.manage"}}<button hx-post="/vendor/installations/{{.id}}/entitlement" hx-target="next div">Export entitlement</button><div></div>{{end}}
{{if and (index $ "devices.manage") (eq .status "active")}}
<details><summary>{{if .restricted}}Remove restriction{{else}}Restrict{{end}}</summary>
<form method="post" hx-post="/vendor/installations/{{.id}}/restriction"><input type="hidden" name="restricted" value="{{not .restricted}}">{{template "reason"}}<button>Apply at next refresh</button></form></details>
<details><summary>Release computer</summary>
<form method="post" hx-post="/vendor/installations/{{.id}}/release" hx-confirm="Release this installation?">{{template "reason"}}{{template "identity"}}<button>Release</button></form></details>{{end}}</section>{{end}}
<details><summary>Licence history</summary>{{range .changes}}<p>{{.change}} · {{.by}} · {{.at}}<br>{{.reason}}</p>{{end}}</details></article>{{end}}
{{if .customer}}<h2>Internal notes</h2>
{{if index . "notes.write"}}<form method="post" hx-post="/vendor/customers/{{.customer.id}}/notes"><label>New note<textarea name="body" required maxlength="4000"></textarea></label><button>Add note</button></form>{{end}}
{{range .notes}}<article>{{.body}}<small>{{.by}} · {{.at}}</small></article>{{end}}
<h2>Customer history</h2>{{template "events" .history}}{{end}}
{{if index . "showTransfers"}}<h1>Transfers</h1><form method="get"><label>Show requests<select name="status"><option value="">All</option>{{range choices "requested approved rejected"}}<option {{if eq . $.filter}}selected{{end}}>{{.}}</option>{{end}}</select></label><button>Filter</button></form>
{{range .transfers}}<article><a href="/vendor/customers/{{.customerId}}">{{.customerName}}</a> · {{.status}}<p>{{.reason}}</p><small>Licence {{.licenseId}} · New computer {{.toDeviceId}} · {{.requestedAt}}</small>{{if .decidedAt}}<p>Decided {{.decidedAt}} · {{.identityCheck}}</p>{{end}}
{{if and (index $ "devices.manage") (eq .status "requested")}}
<form method="post" hx-post="/vendor/transfers/{{.id}}/decision" hx-confirm="Confirm transfer decision. Approval may release an existing installation.">
<label>Decision<select required name="approve"><option value="">Choose</option><option value="true">Approve</option><option value="false">Reject</option></select></label>
<label>Installation ID to release<input name="releaseInstallationId"></label>{{template "identity"}}<button>Record decision</button></form>{{end}}</article>{{else}}<p>No requests.</p>{{end}}{{end}}
{{if index . "showEvents"}}<h1>Audit</h1>{{template "events" .events}}{{end}}
</main></body></html>
{{define "events"}}{{range .}}<section><strong>{{.action}}</strong> · {{.by}}<small>{{.at}} · {{.licenseId}} {{.deviceId}}</small>{{range $key,$value:=.details}}<div>{{$key}} = {{$value}}</div>{{end}}</section>{{else}}<p>No events.</p>{{end}}{{end}}
{{define "plan"}}<label>Plan<select name="type"><option>trial</option><option>monthly</option><option>annual</option><option>lifetime</option></select></label><label>Custom days<input name="durationDays" type="number" min="1" max="3660"></label>{{end}}
{{define "limits"}}<label>Devices<input type="number" name="maxDevices" value="{{or .maxDevices 1}}" required min="1" max="1000"></label><label>Branches<input type="number" name="maxBranches" value="{{or .maxBranches 1}}" required min="1" max="1000"></label>{{end}}
{{define "reason"}}<label>Reason<input name="reason" required minlength="3" maxlength="450"></label>{{end}}
{{define "identity"}}<label>Identity check<input name="identityCheck" required minlength="3" maxlength="500"></label>{{end}}
{{define "issued"}}<article>Save the licence key now. It is shown once.<br><code>{{.licenseKey}}</code><p>Reload the page after saving the key.</p></article>{{end}}`))
