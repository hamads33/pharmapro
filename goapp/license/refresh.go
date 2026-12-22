package main

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var (
	licenseID  = regexp.MustCompile("^lic_[A-Za-z0-9_-]{8,40}$")
	deviceID   = regexp.MustCompile("^dev_[0-9A-Z]{26}$")
	appVersion = regexp.MustCompile("^[0-9]+[.][0-9]+[.][0-9]+$")
	signature  = regexp.MustCompile("^[A-Za-z0-9_-]{86}$")
	b64        = base64.RawURLEncoding.Strict()
)

type refreshInput struct{ license, device, at, version, sig string }

func parseRefresh(body io.Reader) (refreshInput, bool) {
	data, err := io.ReadAll(body)
	if err != nil {
		return refreshInput{}, false
	}
	var fields map[string]*string
	if json.Unmarshal(data, &fields) != nil {
		return refreshInput{}, false
	}
	for k, v := range fields {
		if v == nil {
			return refreshInput{}, false
		}
		switch k {
		case "licenseId", "deviceId", "at", "signature":
		case "appVersion":
			if !appVersion.MatchString(*v) || len(*v) > 40 {
				return refreshInput{}, false
			}
		default:
			return refreshInput{}, false
		}
	}
	get := func(k string) string {
		if v := fields[k]; v != nil {
			return *v
		}
		return ""
	}
	i := refreshInput{get("licenseId"), get("deviceId"), get("at"), get("appVersion"), get("signature")}
	return i, fields["at"] != nil && len(i.at) <= 40 && signature.MatchString(i.sig) && licenseID.MatchString(i.license) && deviceID.MatchString(i.device)
}
func (i refreshInput) verify(pub string) bool {
	key, e := b64.DecodeString(pub)
	if e != nil || len(key) != 32 {
		return false
	}
	sig, e := b64.DecodeString(i.sig)
	if e != nil {
		return false
	}
	msg := "pharmapro:refresh:" + i.license + ":" + i.device + ":" + i.at
	if i.version != "" {
		msg += ":" + i.version
	}
	return ed25519.Verify(key, []byte(msg), sig)
}

func supportsRestriction(v string) bool {
	if !appVersion.MatchString(v) {
		return false
	}
	p := strings.Split(v, ".")
	major, minor, patch := strings.TrimLeft(p[0], "0"), strings.TrimLeft(p[1], "0"), strings.TrimLeft(p[2], "0")
	return major != "" || minor != "" && (minor != "1" || patch != "")
}
func (s server) refresh(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		unavailable(w)
		return
	}
	hash := sha256.Sum256([]byte(ip))
	tx, err := s.db.Begin(ctx)
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	var blocked bool
	if tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM api_attempt_limits WHERE bucket='refresh' AND key_hash=$1 AND until>now() AND hits>=30)`, hash[:]).Scan(&blocked) != nil {
		unavailable(w)
		return
	}
	if blocked {
		reject(w, 429, "rate_limited", "Too many attempts. Wait 15 minutes and try again.")
		return
	}
	fail := func(code int, kind, msg string) {
		_, e := tx.Exec(ctx, `INSERT INTO api_attempt_limits AS t(bucket,key_hash,hits,until)
 VALUES ('refresh',$1,1,now()+interval '15 minutes')
 ON CONFLICT(bucket,key_hash) DO UPDATE SET hits=CASE WHEN t.until<=now() THEN 1 ELSE t.hits+1 END,
 until=CASE WHEN t.until<=now() THEN excluded.until ELSE t.until END`, hash[:])
		if e != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		reject(w, code, kind, msg)
	}
	i, ok := parseRefresh(http.MaxBytesReader(w, r.Body, 2048))
	if !ok {
		fail(400, "invalid_request", "Invalid request.")
		return
	}
	at, e := time.Parse(time.RFC3339Nano, i.at)
	if delta := time.Since(at); e != nil || delta > 10*time.Minute || delta < -10*time.Minute {
		fail(400, "clock", "This computer’s clock is too far from the correct time. Correct the Windows date and time, then try again.")
		return
	}
	s.issue(w, ctx, tx, i, ip, fail, nil)
}

func (s server) issue(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, i refreshInput, ip string, fail func(int, string, string), activation *activationInput) {
	var e error
	var pub, customer, name, kind, status, version string
	var reason *string
	var maxDevices, maxBranches, warning, grace, emergency, seq int
	var start, activated time.Time
	var expiry *time.Time
	var released, restricted bool
	e = tx.QueryRow(ctx, `SELECT i.device_public_key,l.customer_id,c.business_name,l.type,l.status,i.app_version,i.restriction_reason,
 l.max_devices,l.max_branches,l.renewal_warning_days,l.grace_days,l.emergency_days,l.valid_from,i.activated_at,l.expires_at,i.status='released',i.restricted
 FROM licenses l JOIN installations i ON i.license_id=l.id JOIN license_customers c ON c.id=l.customer_id
 WHERE l.id=$1 AND i.device_id=$2 FOR UPDATE OF l,i`, i.license, i.device).Scan(&pub, &customer, &name, &kind, &status, &version, &reason, &maxDevices, &maxBranches, &warning, &grace, &emergency, &start, &activated, &expiry, &released, &restricted)
	if e != nil && !errors.Is(e, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if e != nil || (activation == nil && !i.verify(pub)) || (activation != nil && activation.pub != pub) {
		fail(404, "unknown_installation", "This computer is not activated for this licence.")
		return
	}
	var active string
	if tx.QueryRow(ctx, "SELECT public_key FROM signing_keys WHERE kid=$1 AND status='active'", s.kid).Scan(&active) != nil || active != b64.EncodeToString(s.key.Public().(ed25519.PublicKey)) {
		unavailable(w)
		return
	}
	if i.version != "" {
		version = i.version
	}
	now := time.Now()
	if tx.QueryRow(ctx, `UPDATE installations SET sequence=sequence+1,app_version=$3,last_seen_at=$4 WHERE license_id=$1 AND device_id=$2 RETURNING sequence`, i.license, i.device, version, now).Scan(&seq) != nil {
		unavailable(w)
		return
	}
	mac := hmac.New(sha256.New, s.ipKey)
	mac.Write([]byte(ip))
	action := "refresh.issued"
	details := object{"status": status, "released": released}
	if activation != nil {
		action = "activation.issued"
		details = object{"requestId": activation.id, "channel": activation.channel(), "label": activation.label, "appVersion": activation.version}
	}
	if activation != nil && activation.vendor != nil {
		if activation.id == "" {
			action = "entitlement.exported"
			details = object{"status": status, "released": released}
		}
		e = activation.vendor.audit(action, customer, i.license, i.device, details)
	} else {
		_, e = tx.Exec(ctx, `INSERT INTO license_audit(actor,action,customer_id,license_id,device_id,details,ip_hash)
VALUES('device',$6,$1,$2,$3,$4,$5)`, customer, i.license, i.device, details, hex.EncodeToString(mac.Sum(nil)[:16]), action)
	}
	if e != nil {
		unavailable(w)
		return
	}
	iso := func(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }
	p := object{"schema": "pharmapro.license", "version": 1, "kid": s.kid, "licenseId": i.license, "customerId": customer, "customerName": name, "product": "pharmapro-pos", "type": kind, "status": status, "maxDevices": maxDevices, "maxBranches": maxBranches, "deviceId": i.device, "devicePublicKey": pub, "issuedAt": iso(now), "activatedAt": iso(activated), "validFrom": iso(start), "expiresAt": nil, "policy": object{"renewalWarningDays": warning, "graceDays": grace, "emergencyDays": emergency}, "sequence": seq, "requestId": nil}
	if activation != nil && activation.vendor != nil && activation.id != "" {
		p["requestId"] = activation.id
	}
	if expiry != nil {
		p["expiresAt"] = iso(*expiry)
	}
	if released || restricted {
		why := "Installation restricted by the vendor."
		if reason != nil {
			why = *reason
		}
		p["status"] = "suspended"
		if released {
			p["status"] = "released"
			why = "This computer was unpaired by the vendor."
		}
		if supportsRestriction(version) {
			p["installationRestriction"] = object{"reason": why}
		}
	}
	data, e := json.Marshal(p)
	if e != nil || len(data) > 12288 {
		unavailable(w)
		return
	}
	env := object{"format": "pharmapro-license-v1", "kid": s.kid, "payload": b64.EncodeToString(data), "signature": b64.EncodeToString(ed25519.Sign(s.key, data))}
	if activation != nil && activation.id != "" && activation.record(ctx, tx, i.license, "", env) != nil {
		unavailable(w)
		return
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	out := object{"license": env}
	if activation != nil && activation.vendor != nil && activation.id != "" {
		out["reused"] = false
	}
	send(w, 200, out)
}
