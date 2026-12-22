package auth

import (
	"html/template"
	"net/http"
	"os"
	"strings"
)

var page = template.Must(template.New("account").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{.title}} · PharmaPro</title><link rel="stylesheet" href="/assets/account.css"><script defer src="/assets/account.js"></script></head>
<body><main><header>PharmaPro <small>Owner</small></header><h1>{{.title}}</h1>
{{with .message}}<p role="alert">{{.}}</p>{{end}}
{{if .challenge}}<form method="post" action="/login"><input type="hidden" name="challenge" value="{{.challenge}}">{{template "code"}}<button>Verify</button></form>
{{else if eq .title "Sign in"}}<form method="post" action="/login"><label>Email<input required type="email" name="email" autocomplete="username"></label>
<label>Password<input required type="password" name="password" autocomplete="current-password"></label><button>Sign in</button></form><a href="/set-password">Use a setup or reset token</a>
{{else if eq .title "Set password"}}<form method="post" action="/set-password"><label>One-time token<input name="token" required autocomplete="off"></label>
<label>New password<input type="password" name="password" required minlength="12" autocomplete="new-password"></label><button>Set password</button></form>
{{else}}
<a href="/">Dashboard</a>{{if .support}} · <a href="/account/support">Support access</a>{{end}}<p>{{.account.email}}</p>
{{with .recoveryCodes}}<h2>Save these one-time codes now</h2>{{range .}}<code>{{.}}</code> {{end}}{{end}}
{{if .secret}}<p>Enter this setup key in your authenticator</p><code>{{.secret}}</code>
<form method="post">{{template "csrf" $}}{{template "code"}}<button name="op" value="mfa/enable">Enable verification</button></form>
{{else if .mfa.enabled}}
<p>Two-step verification is on. {{.mfa.recoveryCodesLeft}} recovery codes remain.</p>
<form method="post">{{template "csrf" .}}{{template "password"}}{{template "code"}}<button name="op" value="mfa/recovery-codes">Replace recovery codes</button>{{if not .features.mfaRequired}}<button name="op" value="mfa/disable">Disable verification</button>{{end}}</form>
{{else}}<h2>Set up two-step verification</h2><form method="post">{{template "csrf" .}}{{template "password"}}<button name="op" value="mfa/setup">Get setup key</button></form>{{end}}
<h2>Change password</h2><form method="post">{{template "csrf" .}}<label>Current password<input type="password" name="currentPassword" required></label>
<label>New password<input type="password" name="newPassword" required minlength="12" autocomplete="new-password"></label>
{{if .mfa.enabled}}{{template "code"}}{{end}}<button name="op" value="change-password">Change password</button></form>
<form method="post">{{template "csrf" .}}<button name="op" value="logout">Sign out</button></form>{{end}}
</main></body></html>
{{define "csrf"}}<input type="hidden" name="csrf" value="{{.csrfToken}}">{{end}}
{{define "password"}}<label>Password<input type="password" name="password" required autocomplete="current-password"></label>{{end}}
{{define "code"}}<label>Authenticator or recovery code<input name="code" required autocomplete="one-time-code"></label>{{end}}`))

func (a *Server) pages(m *http.ServeMux) {
	m.HandleFunc("GET /assets/account.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css")
		w.Write([]byte("body{margin:0;background:#edf3f5;color:#142e42;font:16px/1.55 system-ui}main{margin:6vh auto;max-width:26rem;background:white;padding:clamp(20px,5vw,46px);border-radius:18px;box-shadow:0 8px 40px #13293910}header{font-weight:750;color:#096858}small{font-weight:400}a{color:#096858}input,button{display:block;font:inherit;padding:.65rem;border:1px solid #8496a6;border-radius:7px;width:100%;box-sizing:border-box;margin:.35rem 0 1rem}button{cursor:pointer;background:#096858;color:white;font-weight:600;border:none}h2{font-size:1.2rem}form{margin:1.4rem 0}code{overflow-wrap:anywhere}p[role]{color:#973919}"))
	})
	m.HandleFunc("GET /assets/account.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		w.Write([]byte(`if(location.hash.startsWith('#/set-password?')){const t=new URLSearchParams(location.hash.split('?')[1]).get('token');if(location.pathname!='/set-password')location.replace('/set-password'+location.hash);else{document.querySelector('[name=token]').value=t;history.replaceState(null,'','/set-password')}}`))
	})
	for path, title := range map[string]string{"/login": "Sign in", "/account": "Account", "/set-password": "Set password"} {
		m.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			data := M{"title": title, "support": os.Getenv("OWNER_SUPPORT_ENABLED") == "1" && (os.Getenv("NODE_ENV") == "development" || os.Getenv("NODE_ENV") == "test")}
			if r.Method == "POST" {
				r.Body = http.MaxBytesReader(w, r.Body, 8192)
				if r.Header.Get("Origin") != a.Origin || r.ParseForm() != nil {
					send(w, csrfErr)
					return
				}
				in := map[string]string{}
				for k := range r.PostForm {
					in[k] = r.PostForm.Get(k)
				}
				op := "login"
				if path == "/account" {
					op = in["op"]
					switch op {
					case "logout", "change-password", "mfa/setup", "mfa/enable", "mfa/disable", "mfa/recovery-codes":
					default:
						send(w, csrfErr)
						return
					}
					r.Header.Set("X-CSRF-Token", in["csrf"])
				} else if path == "/set-password" {
					op = "password-token"
				} else if in["challenge"] != "" {
					op = "mfa/verify"
					data["challenge"] = in["challenge"]
				}
				res := a.run(r, op, in)
				a.setCookie(w, res)
				if res.status == 200 {
					if res.cookie != "" || op == "password-token" {
						to := "/"
						if res.cookie == "-" || op == "password-token" {
							to = "/login"
						}
						http.Redirect(w, r, to, 303)
						return
					}
					if strings.HasPrefix(op, "mfa/") || op == "login" {
						for k, v := range res.body {
							data[k] = v
						}
					} else {
						data["message"] = "Password changed."
					}
				} else {
					data["message"] = res.body["message"]
				}
			} else if r.Method != "GET" {
				w.WriteHeader(405)
				return
			}
			if path == "/account" {
				res := a.run(r, "me", nil)
				if res.status != 200 {
					http.Redirect(w, r, "/login", 303)
					return
				}
				for k, v := range res.body {
					data[k] = v
				}
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			page.Execute(w, data)
		})
	}
}
