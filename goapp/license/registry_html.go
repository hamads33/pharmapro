package main

import (
	"html/template"
	"strings"
)

func init() {
	vendorPages.Funcs(template.FuncMap{"choices": strings.Fields})
	template.Must(vendorPages.Parse(`
{{define "overview"}}
<h1>{{.company.name}}</h1><p>{{.company.tagline}}</p>
<article><h2>Licensing overview</h2>
<p>{{.customers}} customers · {{.activeLicenses}} active licences · {{.activeComputers}} active computers</p><strong>{{.renewalsDue}} renewals due within 30 days</strong></article>
<h2>Recent customers</h2>
{{range .recentCustomers}}<section><a href="/vendor/customers/{{.id}}">{{.businessName}}</a> · {{.city}} · {{.status}}</section>{{end}}
{{if index . "staff.manage"}}{{with .company}}
<details><summary>Company settings</summary>
<form method="post" hx-post="/vendor/company">
<label>Name<input name="name" value="{{.name}}" maxlength="80" required></label>
<label>Tagline<input name="tagline" value="{{.tagline}}" maxlength="140"></label>
<label>Support email<input type="email" name="supportEmail" value="{{.supportEmail}}"></label>
<label>HTTPS website<input type="url" name="website" value="{{.website}}"></label>
<label>Logo data URL<textarea name="logo" maxlength="280000">{{or .logo ""}}</textarea></label>
<button>Save company</button></form></details>
{{end}}{{end}}
{{end}}
{{define "account"}}
{{if index . "customers.lifecycle"}}<details><summary>Customer status</summary><form method="post" hx-post="/vendor/customers/{{.customer.id}}/status">
<label>Status<select name="status">{{range choices "active suspended archived"}}<option {{if eq . $.customer.status}}selected{{end}}>{{.}}</option>{{end}}</select></label>{{template "reason"}}<button>Apply status</button></form></details>{{end}}
{{if index . "customers.manage"}}
<details><summary>Onboarding and renewal</summary><form method="post" hx-post="/vendor/customers/{{.customer.id}}/account">
<label>Representative<select name="supportRepId"><option value="">Unassigned</option>{{range .reps}}<option value="{{.id}}" {{if eq .id (or $.customer.supportRepId "")}}selected{{end}}>{{.name}}</option>{{end}}</select></label>
<label>Onboarding<select name="onboardingStatus">{{range choices "not_started installing training live"}}<option {{if eq . $.customer.onboardingStatus}}selected{{end}}>{{.}}</option>{{end}}</select></label>
<label>Renewal<select name="renewalStatus">{{range choices "none due_soon contacted renewed lapsed"}}<option {{if eq . $.customer.renewalStatus}}selected{{end}}>{{.}}</option>{{end}}</select></label>
<button>Save account</button></form></details>{{end}}
{{end}}
{{define "deployments"}}
<h1>Deployments</h1><p>Latest version seen in this group · {{or .latestVersion "Unknown"}}</p>
<form hx-get="/vendor/deployments" hx-select="#registry" hx-target="#registry" hx-swap="outerHTML">
<label>Channel<select name="channel"><option value="">All</option><option>internal</option><option>pilot</option><option>stable</option></select></label>
<label>Status<select name="status"><option value="">All</option><option>online</option><option>offline</option><option>outdated</option></select></label>
<button>Filter</button></form>
<div id="registry">
{{range .items}}{{$d:=.}}
<article><a href="/vendor/customers/{{.customerId}}">{{.customerName}}</a> · {{.label}}
<p>{{.appVersion}} {{if .outdated}}(outdated){{end}} · {{.releaseChannel}} · {{if .online}}Online{{else}}Offline{{end}}</p>
<small>{{.deviceId}} · {{.branchCode}} / {{.counterCode}} · {{.role}} · Last seen {{.lastSeenAt}}</small>
{{if index $ "deployments.manage"}}<details><summary>Edit deployment</summary>
<form method="post" hx-post="/vendor/deployments/{{.installationId}}">
<label>Channel<select name="releaseChannel">{{range choices "internal pilot stable"}}<option {{if eq . $d.releaseChannel}}selected{{end}}>{{.}}</option>{{end}}</select></label>
<label>Role<select name="role">{{range choices "unknown main client"}}<option {{if eq . $d.role}}selected{{end}}>{{.}}</option>{{end}}</select></label>
<label>Branch<input name="branchCode" maxlength="16" value="{{.branchCode}}"></label><label>Counter<input name="counterCode" maxlength="16" value="{{.counterCode}}"></label>
{{template "reason"}}<button>Update deployment</button></form></details>{{end}}
</article>{{else}}<p>No matching installations.</p>{{end}}
</div>{{end}}`))
}
