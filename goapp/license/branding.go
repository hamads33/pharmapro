package main

import (
	"encoding/base64"
	"net/http"
	"strings"
)

// Read the public logo only on demand. Returning the binary separately keeps
// every other vendor page free of the base64 data URL.
func (v vendorAuth) logo(w http.ResponseWriter, r *http.Request) {
	var raw *string
	if e := v.s.db.QueryRow(r.Context(), "SELECT logo FROM vendor_company WHERE singleton").Scan(&raw); e != nil {
		unavailable(w)
		return
	}
	if raw == nil || !logoPattern.MatchString(*raw) {
		http.NotFound(w, r)
		return
	}
	prefix, encoded, _ := strings.Cut(*raw, ",")
	mime := strings.TrimSuffix(strings.TrimPrefix(prefix, "data:"), ";base64")
	content, e := base64.StdEncoding.DecodeString(encoded)
	if e != nil || http.DetectContentType(content) != mime {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cache-Control", "private, max-age=120")
	_, _ = w.Write(content)
}
func vendorSignIn(w http.ResponseWriter, r *http.Request) {
	if !strings.HasPrefix(r.URL.Path, "/vendor/v1/") && r.Method == "GET" && r.Header.Get("Sec-Fetch-Mode") == "navigate" {
		http.Redirect(w, r, "/vendor/", http.StatusSeeOther)
		return
	}
	reject(w, 401, "unauthenticated", "Sign in again.")
}
