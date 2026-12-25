package main

import (
	"embed"
	"errors"
	"github.com/jackc/pgx/v5"
	"html/template"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// QR bundle is generated from the existing locked qrcode 1.5.4 dependency.
// Rebuild from the checkout root with the locked esbuild version:
// node -e "require('./node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild').buildSync({entryPoints:['apps/license-admin/node_modules/qrcode/lib/browser.js'],platform:'browser',bundle:true,minify:true,format:'iife',globalName:'PharmaQR',outfile:'goapp/license/static/qr.min.js'})"
//
//go:embed static/*
var vendorFiles embed.FS

func (v vendorAuth) navigation(m *http.ServeMux) {
	m.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	m.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/vendor/", http.StatusSeeOther) })
	m.HandleFunc("GET /vendor/static/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		data, e := vendorFiles.ReadFile("static/" + name)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		mime := "text/plain; charset=utf-8"
		if strings.HasSuffix(name, ".js") {
			mime = "text/javascript; charset=utf-8"
		}
		if strings.HasSuffix(name, ".css") {
			mime = "text/css; charset=utf-8"
		}
		if strings.HasSuffix(name, ".ttf") {
			mime = "font/ttf"
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(data)
	})
	m.HandleFunc("GET /vendor/{$}", v.entry)
}
func (v vendorAuth) entry(w http.ResponseWriter, r *http.Request) {
	vendorHeaders(w)
	ctx := r.Context()
	var name, tagline string
	var logo *string
	if e := v.s.db.QueryRow(ctx, "SELECT name,tagline,logo FROM vendor_company WHERE singleton").Scan(&name, &tagline, &logo); e != nil {
		unavailable(w)
		return
	}
	data := object{"scope": "", "name": name, "tagline": tagline}
	if logo != nil && logoPattern.MatchString(*logo) {
		data["logo"] = template.URL(*logo)
	}
	if c, e := r.Cookie("pp_vendor"); e == nil {
		var scope string
		e = v.s.db.QueryRow(ctx, `SELECT s.scope FROM vendor_sessions s JOIN vendor_admins a ON a.id=s.admin_id
WHERE s.id_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '2 hours' AND a.status='active'
AND ((s.scope='full' AND a.mfa_enabled_at IS NOT NULL) OR (s.scope='mfa_setup' AND a.mfa_enabled_at IS NULL))`, sum(c.Value)).Scan(&scope)
		if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			unavailable(w)
			return
		}
		data["scope"] = scope
		if scope == "mfa_setup" {
			data["csrfToken"] = csrf(v.secret, c.Value)
		}
	}
	_ = authView.ExecuteTemplate(w, "page", data)
}

var vendorDestination = regexp.MustCompile(`^/vendor/(overview|customers|offline|company|deployments|releases|staff|audit|transfers|customers/cus_[A-Za-z0-9_-]{8,40}|support[?]customerId=cus_[A-Za-z0-9_-]{8,40})$`)

func signedInDestination(w http.ResponseWriter, r *http.Request) string {
	if c, e := r.Cookie("pp_vendor_return"); e == nil {
		http.SetCookie(w, &http.Cookie{Name: "pp_vendor_return", Path: "/vendor/", MaxAge: -1, Secure: true, SameSite: http.SameSiteStrictMode})
		if path, e := url.QueryUnescape(c.Value); e == nil && vendorDestination.MatchString(path) {
			return path
		}
	}
	return "/vendor/customers"
}

func companySettings(u vendorTx, in object) (object, error) {
	profile, e := u.query("name tagline supportEmail website logo", companySQL)
	if e != nil {
		return nil, e
	}
	if len(profile) == 0 {
		return nil, missing
	}
	banner, err := bannerSettings(u)
	if err != nil {
		return nil, err
	}
	profile[0]["banner"] = banner
	return object{"company": profile[0]}, nil
}
func offlinePage(u vendorTx, in object) (object, error) { return object{}, nil }

func init() {
	template.Must(vendorPages.Parse(`
{{define "offline"}}
<h1>Offline activation</h1>
<article><p>Confirm the customer's identity and licence before signing. The downloaded file works only on the requesting computer.</p>
<form method="post" hx-post="/vendor/offline-activations" hx-target="#file-result">
<label>Activation request beginning with PPRQ1.<textarea required rows="6" cols="72" maxlength="6000" name="request"></textarea></label>
<label>Licence ID if the request has no key<input name="licenseId" maxlength="64" placeholder="lic_…"></label>
<button>Create licence file</button></form>
<div id="file-result" aria-live="polite"></div></article>
{{end}}
{{define "company"}}
<h1>Company branding</h1>
{{with .banner}}
<article id="signin-banner">
<h2>Desktop side banner</h2>
<p>Show an advertisement beside the sign-in form, first-time setup, or both. Connected counters check every five minutes. Keep passwords and private details out of this public message.</p>
<form method="post" hx-post="/vendor/company/banner">
<label>Show on<select name="placement">
<option value="off" {{if eq .placement "off"}}selected{{end}}>Off · keep draft</option>
<option value="signin" {{if eq .placement "signin"}}selected{{end}}>Sign in</option>
<option value="signup" {{if eq .placement "signup"}}selected{{end}}>First-time setup</option>
<option value="both" {{if eq .placement "both"}}selected{{end}}>Both screens</option></select></label>
<label>Headline<input name="headline" value="{{.headline}}" maxlength="64" placeholder="New services for your pharmacy"></label>
<label>Message<textarea name="message" maxlength="200" rows="3">{{.message}}</textarea></label>
<label>Show through (Pakistan date, optional)<input type="date" name="through" value="{{.through}}"></label>
<input type="hidden" name="artwork" value="{{.artwork}}">
<label>Optional artwork · PNG or JPEG, up to 200 KB, 1920 px per side<input type="file" id="ad-file" accept="image/png,image/jpeg"></label>
<img id="ad-preview" alt="Advertisement preview" {{if .preview}}src="{{.preview}}"{{else}}hidden{{end}}>
<button type="button" id="ad-remove">Remove image</button><p id="ad-error" role="alert"></p>
<button type="submit">Apply banner settings</button></form></article>
{{end}}
<article><form method="post" hx-post="/vendor/company">
<label>Company name<input name="name" value="{{.name}}" maxlength="80" required></label>
<label>Tagline<input name="tagline" value="{{.tagline}}" maxlength="140"></label>
<label>Support email<input type="email" name="supportEmail" value="{{.supportEmail}}"></label>
<label>HTTPS website<input type="url" name="website" value="{{.website}}" maxlength="300"></label>
<input type="hidden" name="logo" value="{{or .logo ""}}">
<label>Upload logo<input id="logo-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
<img alt="Logo preview" id="logo-preview" {{if .preview}}src="{{.preview}}"{{else}}hidden{{end}}>
<button type="button" id="logo-remove">Remove logo</button><p id="logo-error" role="alert"></p>
<button type="submit">Save company branding</button></form></article>
{{end}}`))
}
