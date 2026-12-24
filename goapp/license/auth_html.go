package main

import (
	"html/template"
	"net/http"
)

func vendorHeaders(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
}
func (a authTx) render(status int, out object) {
	vendorHeaders(a.w)
	if status >= 400 {
		_ = authView.ExecuteTemplate(a.w, "failed", out)
		return
	}
	switch a.op {
	case "login":
		if out["mfaSetupRequired"] != nil {
			_ = authView.ExecuteTemplate(a.w, "start", out)
		} else {
			_ = authView.ExecuteTemplate(a.w, "verify", out)
		}
	case "mfa/setup":
		out["csrfToken"] = csrf(a.secret, a.session)
		_ = authView.ExecuteTemplate(a.w, "setup", out)
	case "logout", "password-token":
		a.w.Header().Set("HX-Redirect", "/vendor/")
	default:
		a.w.Header().Set("HX-Redirect", signedInDestination(a.w, a.r))
	}
}

var authView = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vendor sign-in · PharmaPro</title>
<meta name="htmx-config" content='{"allowEval":false,"allowScriptTags":false,"allowNestedOobSwaps":false,"includeIndicatorStyles":false,"historyCacheSize":0}'>
<script defer src="/assets/htmx.min.js"></script><script defer src="/vendor/static/vendor.js"></script><link rel="stylesheet" href="/vendor/static/portal.css">
<style>body{background:#f4f7f9;color:#152f42;font:1rem/1.5 system-ui;margin:0;padding:5vw}
main{margin:5vh auto;max-width:24rem;background:white;padding:clamp(1rem,5vw,3rem);border:1px solid #d2e0e5;border-radius:1rem}
input,button{box-sizing:border-box;width:100%;padding:.7rem;font:inherit;border-radius:.4rem;border:1px solid #789;margin:.3rem 0 1rem}
button{background:#085f54;color:white;font-weight:600;cursor:pointer}a,summary{color:#085f54}code{overflow-wrap:anywhere}</style></head>
<body><main hx-history="false" hx-target="#stage" hx-headers='{"X-Requested-With":"pharmapro-license-admin"}'>
<header class="brand">{{if .logo}}<img alt="" src="{{.logo}}">{{end}}<span>{{.name}}<br><small>{{.tagline}}</small></span></header><div id="stage" data-session="{{or .scope ""}}" aria-live="polite">
{{if eq .scope "full"}}<p><a href="/vendor/overview">Continue to the vendor portal</a></p>{{else if eq .scope "mfa_setup"}}{{template "start" .}}{{else}}
<h1>Sign in</h1>
<form method="post" hx-post="/vendor/auth/login"><label>Email<input type="email" name="email" autocomplete="username" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Continue</button></form>
<details><summary>Set or reset password</summary>
<form method="post" hx-post="/vendor/auth/password-token"><label>One-time setup token<input type="password" name="token" autocomplete="off" required></label>
<label>New password<input type="password" name="password" autocomplete="new-password" minlength="14" maxlength="256" required></label><button>Set password</button></form></details>
{{end}}</div></main></body></html>
{{define "failed"}}<h1>Sign-in unsuccessful</h1><p role="alert">{{.message}}</p><a href="/vendor/">Return to sign-in</a>{{end}}
{{define "start"}}<h1>Protect your account</h1><p>Set up two-step verification with an authenticator app.</p>
<button hx-post="/vendor/auth/mfa/setup" hx-headers='{"X-CSRF-Token":"{{.csrfToken}}"}'>Start setup</button>{{end}}
{{define "setup"}}<h1>Set up your authenticator</h1><p>Scan this code in your authenticator or enter the key manually. Keep it private.</p><canvas hidden data-totp="{{.otpauthUri}}" aria-label="Authenticator setup QR code"></canvas><br><code>{{.secret}}</code>
<form method="post" hx-post="/vendor/auth/mfa/setup/confirm" hx-headers='{"X-CSRF-Token":"{{.csrfToken}}"}'>{{template "code"}}</form>{{end}}
{{define "verify"}}<h1>Two-step verification</h1>
<form method="post" hx-post="/vendor/auth/mfa/verify"><input type="hidden" name="challenge" value="{{.challenge}}">{{template "code"}}</form>{{end}}
{{define "code"}}<label>Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required></label><button>Verify</button>{{end}}`))
