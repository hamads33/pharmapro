package main

import "html/template"

func init() {
	template.Must(vendorPages.Parse(`
{{define "token"}}<article>One-time setup token valid for 30 minutes. Share privately with the account holder.<br><code>{{.setupToken}}</code></article>{{end}}
{{define "staff"}}
<h1>Staff</h1>
{{if index . "staff.manage"}}
<details><summary>Add staff member</summary>
<form method="post" hx-post="/vendor/staff" hx-target="next div">
<label>Full name<input name="displayName" required maxlength="120"></label><label>Email<input name="email" type="email" required></label>
{{template "role" .roles}}{{template "reason"}}<button>Create account</button></form><div></div></details>{{end}}
{{range .staff}}
<article><h2>{{.displayName}}</h2><p>{{.role}} · {{.status}}</p>
{{if index $ "staff.manage"}}
<small>{{.email}} · {{if .mfaEnabled}}Authenticator enabled{{else}}Setup pending{{end}} · Last sign-in {{or .lastSignInAt "Never"}}</small>
{{if ne .id $.adminID}}
<details><summary>Change role</summary><form method="post" hx-post="/vendor/staff/{{.id}}/role">{{template "role" $.roles}}{{template "reason"}}<button>Change role and sign out</button></form></details>
<details><summary>Account status</summary><form method="post" hx-post="/vendor/staff/{{.id}}/status">
<input type="hidden" name="status" value="{{if eq .status "active"}}disabled{{else}}active{{end}}">{{template "reason"}}<button>{{if eq .status "active"}}Disable{{else}}Enable{{end}} account</button></form></details>
{{if eq .status "active"}}<details><summary>Security</summary>{{if ne .role "super_admin"}}<form method="post" hx-post="/vendor/support/staff/start"><input type="hidden" name="targetId" value="{{.id}}"><label>Support reason<input name="reason" required minlength="5" maxlength="500"></label><button>Start read-only support</button></form>{{end}}<form method="post" hx-post="/vendor/staff/{{.id}}/security" hx-confirm="This ends all sessions for this staff account. Continue?" hx-target="next div">
<label>Action<select name="action"><option value="revoke_sessions">Revoke sessions</option><option value="reset_password">Reset password</option><option value="reset_mfa">Reset authenticator</option></select></label>{{template "reason"}}<button>Confirm</button></form><div></div></details>{{end}}{{end}}{{end}}</article>{{end}}
{{end}}
{{define "role"}}<label>Role<select name="role" required><option value="">Choose role</option>{{range .}}<option value="{{.id}}">{{.label}}</option>{{end}}</select></label>{{end}}
{{define "releases"}}
<h1>Releases</h1>
{{if index . "releases.manage"}}
<details><summary>Create installer draft</summary>
<form method="post" hx-post="/vendor/releases">
<label>Channel<select name="channel"><option>internal</option><option>pilot</option><option>stable</option></select></label>
<label>Version<input name="version" required></label>
<label>Minimum source version<input name="minFromVersion" required></label>
<label>Schema version<input name="schemaVersion" type="number" min="1" required></label>
<label>Protocol minimum<input name="min" type="number" min="1" required></label>
<label>Protocol maximum<input name="max" type="number" min="1" required></label>
<label>File name<input name="file" required></label>
<label>HTTPS address<input name="url" type="url" required></label>
<label>Size in bytes<input name="size" type="number" min="1" max="1000000000" required></label>
<label>SHA-512 (base64)<input name="sha512" required></label>
<label>Notes<textarea name="notes"></textarea></label><button>Create draft</button>
</form></details>{{end}}
{{range .releases}}
<article><h2>{{.version}} · {{.channel}}</h2>
<p>{{.status}} · {{.rolloutPercent}}% rollout · sequence {{.sequence}}</p>
<small>{{.artifact.file}} · {{.artifact.size}} bytes</small><p>{{.notes}}</p>
{{if index $ "releases.manage"}}
<button hx-post="/vendor/releases/{{.id}}/verify" hx-target="next div">Verify installer</button><div></div>
{{$publish:=or (ne .channel "stable") (index $ "releases.publish_stable")}}
{{if eq .status "draft"}}
{{if and $publish (or (ne .channel "stable") (ne .createdBy $.adminID))}}
<form method="post" hx-post="/vendor/releases/{{.id}}/publish" hx-confirm="Publish the signed manifest?"><label>Initial rollout %<input type="number" name="rolloutPercent" min="0" max="100" required></label><button>Verify and publish</button></form>
{{else}}<p>A different Super Admin must publish this stable release.</p>{{end}}
{{else if ne .status "withdrawn"}}
{{if $publish}}<form method="post" hx-post="/vendor/releases/{{.id}}/rollout"><label>Rollout %<input type="number" name="percent" min="0" max="100" required value="{{.rolloutPercent}}"></label><button>Update rollout</button></form>{{end}}
{{if eq .status "published"}}<button hx-post="/vendor/releases/{{.id}}/pause">Pause rollout</button>{{else if $publish}}<button hx-post="/vendor/releases/{{.id}}/resume">Resume rollout</button>{{end}}
<details><summary>Withdraw</summary><form method="post" hx-post="/vendor/releases/{{.id}}/withdraw" hx-confirm="Permanently withdraw this release?">{{template "reason"}}<button>Withdraw release</button></form></details>
{{end}}{{end}}
</article>{{else}}<p>No releases yet.</p>{{end}}
{{end}}
{{define "verified"}}<p role="status">{{.detail}}. Reload to see the current rollout status.</p>{{end}}
`))
}
