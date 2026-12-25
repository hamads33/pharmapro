package main

import (
	"bytes"
	"encoding/base64"
	"html/template"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"strings"
	"time"
)

func validArtwork(data string) bool {
	if data == "" {
		return true
	}
	if len(data) > 270000 {
		return false
	}
	prefix, b64, ok := strings.Cut(data, ",")
	if !ok || (prefix != "data:image/png;base64" && prefix != "data:image/jpeg;base64") {
		return false
	}
	raw, e := base64.StdEncoding.DecodeString(b64)
	if e != nil || len(raw) > 200000 {
		return false
	}
	config, format, e := image.DecodeConfig(bytes.NewReader(raw))
	if e != nil || prefix != "data:image/"+format+";base64" || config.Width > 1920 || config.Height > 1920 {
		return false
	}
	_, _, e = image.Decode(bytes.NewReader(raw))
	return e == nil
}

func bannerSettings(u vendorTx) (object, error) {
	rows, e := u.query("headline message artwork placement through", "SELECT headline,message,artwork,placement,coalesce(through_date::text,'') FROM vendor_signin_banner WHERE singleton")
	if e != nil {
		return nil, e
	}
	if len(rows) != 1 {
		return nil, missing
	}
	if art, ok := rows[0]["artwork"].(string); ok && art != "" && validArtwork(art) {
		rows[0]["preview"] = template.URL(art)
	}
	return rows[0], nil
}

func updateBanner(u vendorTx, in object) (object, error) {
	title, a := str(in, "headline", 0, 64)
	msg, b := str(in, "message", 0, 200)
	art, c := str(in, "artwork", 0, 270000)
	placement, d := str(in, "placement", 1, 8)
	until, f := str(in, "through", 0, 10)
	if !a || !b || !c || !d || !f || len(in) != 5 || !validArtwork(art) {
		return nil, bad
	}
	if placement != "off" && ((placement != "signin" && placement != "signup" && placement != "both") || title == "") {
		return nil, bad
	}
	if until != "" {
		if _, e := time.Parse("2006-01-02", until); e != nil {
			return nil, bad
		}
	}
	_, err := u.tx.Exec(u.ctx, "UPDATE vendor_signin_banner SET headline=$1,message=$2,artwork=$3,placement=$4,through_date=nullif($5,'')::date,updated_at=now() WHERE singleton", title, msg, art, placement, until)
	if err != nil {
		return nil, err
	}
	return object{"saved": true}, u.audit("banner.updated", "", "", "", object{"placement": placement, "headline": title, "through": until, "hasImage": art != ""})
}

func (v vendorAuth) publicBanner(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var data object
	err := v.s.db.QueryRow(r.Context(), `SELECT CASE WHEN placement <> 'off' AND (through_date IS NULL OR through_date >= (now() AT TIME ZONE 'Asia/Karachi')::date)
 THEN jsonb_build_object('headline',headline,'message',message,'artwork',artwork,'placement',placement)
 ELSE '{}'::jsonb END FROM vendor_signin_banner WHERE singleton`).Scan(&data)
	if err != nil {
		unavailable(w)
		return
	}
	send(w, 200, data)
}
