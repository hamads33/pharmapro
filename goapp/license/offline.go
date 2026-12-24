package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"html/template"
	"net/http"
	"strings"
)

func (v vendorAuth) offline(u vendorTx, w http.ResponseWriter, in object, path string, html bool) {
	if html {
		w = downloadWriter{w}
	}
	if path == "offline-activations" {
		raw, ok := str(in, "request", 1, 6000)
		id, idOK := str(in, "licenseId", 0, 64)
		if !ok || !idOK {
			reject(w, 400, "invalid_request", "Invalid request.")
			return
		}
		parts := strings.Split(raw, ".")
		var data []byte
		if len(parts) == 3 && parts[0] == "PPRQ1" {
			data, _ = json.Marshal(object{"request": object{"body": parts[1], "signature": parts[2]}})
		}
		a, why := parseActivation(bytes.NewReader(data), false)
		a.vendor = &u
		a.override = id
		v.s.processActivation(u.ctx, w, u.tx, a, why, false, "")
		return
	}
	var i refreshInput
	a := activationInput{vendor: &u}
	e := u.tx.QueryRow(u.ctx, "SELECT license_id,device_id,device_public_key FROM installations WHERE id=$1", u.id).Scan(&i.license, &i.device, &a.pub)
	if errors.Is(e, pgx.ErrNoRows) {
		reject(w, 404, "not_found", "Computer not found.")
		return
	}
	if e != nil {
		unavailable(w)
		return
	}
	v.s.issue(w, u.ctx, u.tx, i, "", func(status int, code, msg string) { reject(w, status, code, msg) }, &a)
}

// Render the single bounded JSON response from send as a local file link.
// No signed material or activation keys enter the URL or server logs.
type downloadWriter struct{ http.ResponseWriter }

func (w downloadWriter) WriteHeader(status int) { vendorHeaders(w.ResponseWriter) }
func (w downloadWriter) Write(data []byte) (int, error) {
	var out struct {
		License json.RawMessage
		Message string
	}
	if json.Unmarshal(data, &out) != nil {
		return 0, errors.New("invalid licence response")
	}
	if out.License == nil {
		_ = supportView.ExecuteTemplate(w.ResponseWriter, "error", object{"message": out.Message})
		return len(data), nil
	}
	href := template.URL("data:application/json;base64," + base64.StdEncoding.EncodeToString(out.License))
	return len(data), downloadView.Execute(w.ResponseWriter, href)
}

var downloadView = template.Must(template.New("download").Parse(`<p><a download="PharmaPro.pplic" href="{{.}}">Download signed licence file</a></p>`))
