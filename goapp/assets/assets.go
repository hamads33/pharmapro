package assets

import (
	_ "embed"
	"net/http"
)

//go:embed htmx.min.js
var js []byte

func Register(m *http.ServeMux) {
	m.HandleFunc("GET /assets/htmx.min.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "public,max-age=3600")
		w.Write(js)
	})
}
