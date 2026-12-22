package main

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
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
	"unicode"
	"unicode/utf16"
)

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

var crockford = base32.NewEncoding(alphabet).WithPadding(base32.NoPadding)
var reqID = regexp.MustCompile("^req_[A-Za-z0-9_-]{22}$")
var instant = regexp.MustCompile("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?Z$")
var refusals = map[string]string{
	"invalid_request": "This activation request could not be read or is too old. Create a new request on the pharmacy computer.",
	"invalid_key":     "This licence key was not accepted. Check it, or contact PharmaPro support.",
	"request_reused":  "This activation request has already been used by another computer. Create a new request on this computer.",
	"suspended":       "This licence is suspended. Contact PharmaPro support.",
	"revoked":         "This licence has been cancelled. Contact PharmaPro support.",
	"expired":         "This licence has expired. Contact PharmaPro support to renew it.",
	"device_limit":    "This licence is already active on another computer. If this computer replaces it, request a transfer.",
	"trial_used":      "A trial has already been used on this computer. Contact PharmaPro support for a licence.",
}

func randomID(prefix string) string {
	var b [16]byte
	rand.Read(b[:])
	return prefix + "_" + b64.EncodeToString(b[:])
}
func keyHash(input string) string {
	k := strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' {
			return -1
		}
		return unicode.ToUpper(r)
	}, input)
	k = strings.NewReplacer("O", "0", "I", "1", "L", "1").Replace(strings.TrimPrefix(k, "PPRO"))
	if len(k) != 25 {
		return ""
	}
	sum := 0
	for j := 0; j < 24; j++ {
		n := strings.IndexByte(alphabet, k[j])
		if n < 0 {
			return ""
		}
		sum += (j + 1) * n
	}
	if k[24] != alphabet[sum%32] {
		return ""
	}
	standard := "PPRO"
	for j := 0; j < 25; j += 5 {
		standard += "-" + k[j:j+5]
	}
	digest := sha256.Sum256([]byte("pharmapro-license-key:" + standard))
	return hex.EncodeToString(digest[:])
}

type activationInput struct {
	id, device, pub, version, label, hash, reason string
	vendor                                        *vendorTx
	override                                      string
}

func (a activationInput) channel() string {
	if a.vendor != nil {
		return "offline"
	}
	return "online"
}

func parseActivation(body io.Reader, transfer bool) (activationInput, string) {
	var a activationInput
	data, err := io.ReadAll(body)
	var top map[string]json.RawMessage
	if err != nil || json.Unmarshal(data, &top) != nil {
		return a, "malformed"
	}
	if reason, ok := top["reason"]; ok {
		if !transfer || string(reason) == "null" || json.Unmarshal(reason, &a.reason) != nil || len(utf16.Encode([]rune(a.reason))) > 500 {
			return a, "malformed"
		}
		delete(top, "reason")
	}
	var env map[string]string
	if len(top) != 1 || json.Unmarshal(top["request"], &env) != nil || len(env) != 2 || len(env["body"]) > 4096 || !signature.MatchString(env["signature"]) {
		return a, "malformed"
	}
	raw, e := b64.DecodeString(env["body"])
	var fields map[string]*string
	if e != nil || b64.EncodeToString(raw) != env["body"] || json.Unmarshal(raw, &fields) != nil || len(fields) != 8 {
		return a, "malformed"
	}
	for _, key := range []string{"format", "requestId", "createdAt", "deviceId", "devicePublicKey", "appVersion", "label"} {
		if fields[key] == nil {
			return a, "malformed"
		}
	}
	key, ok := fields["licenseKey"]
	if !ok {
		return a, "malformed"
	}
	if key != nil {
		if len(utf16.Encode([]rune(*key))) > 40 {
			return a, "malformed"
		}
		a.hash = keyHash(*key)
	}
	a.id, a.device, a.pub, a.version, a.label = *fields["requestId"], *fields["deviceId"], *fields["devicePublicKey"], *fields["appVersion"], *fields["label"]
	if *fields["format"] != "pharmapro-activation-request-v1" || !reqID.MatchString(a.id) || !deviceID.MatchString(a.device) || len(utf16.Encode([]rune(a.version))) > 40 || len(utf16.Encode([]rune(a.label))) > 60 || !instant.MatchString(*fields["createdAt"]) {
		return a, "malformed"
	}
	pub, e := b64.DecodeString(a.pub)
	if e != nil || len(pub) != 32 || len(a.pub) != 43 {
		return a, "malformed"
	}
	sig, e := b64.DecodeString(env["signature"])
	if e != nil || !ed25519.Verify(pub, []byte("pharmapro:activation-request:"+env["body"]), sig) {
		return a, "bad_signature"
	}
	digest := sha256.Sum256(pub)
	if a.device != "dev_"+crockford.EncodeToString(digest[:])[:26] {
		return a, "device_mismatch"
	}
	at, e := time.Parse(time.RFC3339Nano, *fields["createdAt"])
	if e != nil {
		return a, "malformed"
	}
	age := time.Since(at)
	if age > 14*24*time.Hour {
		return a, "expired"
	}
	if age < -24*time.Hour {
		return a, "future"
	}
	return a, ""
}
func (a activationInput) record(ctx context.Context, tx pgx.Tx, license, why string, env object) error {
	var response any
	outcome := "refused"
	if why == "" {
		outcome = "issued"
		response = env
	}
	_, e := tx.Exec(ctx, `INSERT INTO activation_requests(request_id,channel,device_id,license_id,outcome,reason,response)
VALUES($1,$7,$2,NULLIF($3,''),$4,NULLIF($5,''),$6)
ON CONFLICT(request_id) DO UPDATE SET outcome=excluded.outcome,reason=excluded.reason,response=excluded.response,license_id=excluded.license_id`, a.id, a.device, license, outcome, why, response, a.channel())
	return e
}
func (s server) activate(w http.ResponseWriter, r *http.Request) {
	transfer := r.URL.Path == "/license/v1/transfer-request"
	bucket, maxHits := "activation", 20
	if transfer {
		bucket, maxHits = "transfer", 5
	}
	ctx := r.Context()
	ip, _, e := net.SplitHostPort(r.RemoteAddr)
	if e != nil {
		unavailable(w)
		return
	}
	key := sha256.Sum256([]byte(ip))
	tx, e := s.db.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	var blocked bool
	if tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM api_attempt_limits WHERE bucket=$1 AND key_hash=$2 AND until>now() AND hits>=$3)", bucket, key[:], maxHits).Scan(&blocked) != nil {
		unavailable(w)
		return
	}
	if blocked {
		reject(w, 429, "rate_limited", "Too many attempts. Wait 15 minutes and try again.")
		return
	}
	a, why := parseActivation(http.MaxBytesReader(w, r.Body, 8192), transfer)
	s.processActivation(ctx, w, tx, a, why, transfer, ip)
}
func (s server) processActivation(ctx context.Context, w http.ResponseWriter, tx pgx.Tx, a activationInput, why string, transfer bool, ip string) {
	var e error
	var license, customer, status, kind string
	bucket, seconds := "activation", 900
	if transfer {
		bucket, seconds = "transfer", 3600
	}
	key := sha256.Sum256([]byte(ip))
	mac := hmac.New(sha256.New, s.ipKey)
	mac.Write([]byte(ip))
	audit := func(action string, details object) error {
		device := a.device
		if why != "" {
			device = ""
		}
		if a.vendor != nil {
			return a.vendor.audit(action, customer, license, device, details)
		}
		_, err := tx.Exec(ctx, `INSERT INTO license_audit(actor,action,customer_id,license_id,device_id,details,ip_hash) VALUES('device',$1,NULLIF($2,''),NULLIF($3,''),NULLIF($4,''),$5,$6)`, action, customer, license, device, details, hex.EncodeToString(mac.Sum(nil)[:16]))
		return err
	}
	fail := func(code string) {
		var err error
		if !transfer {
			switch code {
			case "invalid_request":
				err = audit("activation.invalid_request", object{"reason": why, "channel": a.channel()})
			case "request_reused":
				err = audit("activation.request_reused", object{"requestId": a.id, "channel": a.channel()})
			default:
				err = a.record(ctx, tx, license, code, nil)
				if err == nil {
					err = audit("activation.refused", object{"reason": code, "requestId": a.id, "channel": a.channel()})
				}
			}
		}
		if a.vendor == nil && err == nil && code != "trial_used" && code != "device_limit" {
			_, err = tx.Exec(ctx, `INSERT INTO api_attempt_limits AS t(bucket,key_hash,hits,until) VALUES($1,$2,1,now()+make_interval(secs=>$3))
ON CONFLICT(bucket,key_hash) DO UPDATE SET hits=CASE WHEN t.until<=now() THEN 1 ELSE t.hits+1 END,until=CASE WHEN t.until<=now() THEN excluded.until ELSE t.until END`, bucket, key[:], seconds)
		}
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		httpCode := 409
		if a.vendor == nil && (code == "invalid_key" || code == "invalid_request") {
			httpCode = 400
		}
		reject(w, httpCode, code, refusals[code])
	}
	if why != "" {
		fail("invalid_request")
		return
	}
	if !transfer {
		if _, e = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext($1))", a.id); e != nil {
			unavailable(w)
			return
		}
		var device, outcome string
		var response json.RawMessage
		e = tx.QueryRow(ctx, "SELECT device_id,outcome,response FROM activation_requests WHERE request_id=$1", a.id).Scan(&device, &outcome, &response)
		if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			unavailable(w)
			return
		}
		if e == nil {
			if device != a.device {
				fail("request_reused")
				return
			}
			if outcome == "issued" {
				out := object{"license": response}
				if a.vendor != nil {
					out["reused"] = true
				}
				send(w, 200, out)
				return
			}
		}
	}
	var expired bool
	var maxDevices int
	e = tx.QueryRow(ctx, `SELECT id,customer_id,status,type,COALESCE(expires_at<=clock_timestamp(),false),max_devices FROM licenses WHERE ($2='' AND key_hash=$1) OR ($2<>'' AND id=$2) FOR UPDATE`, a.hash, a.override).Scan(&license, &customer, &status, &kind, &expired, &maxDevices)
	if errors.Is(e, pgx.ErrNoRows) {
		fail("invalid_key")
		return
	}
	if e != nil {
		unavailable(w)
		return
	}
	if status != "active" {
		fail(status)
		return
	}
	if transfer {
		var id string
		e = tx.QueryRow(ctx, `SELECT id FROM device_transfers WHERE license_id=$1 AND to_device_id=$2 AND status='requested'`, license, a.device).Scan(&id)
		if errors.Is(e, pgx.ErrNoRows) {
			id = randomID("trf")
			_, e = tx.Exec(ctx, `INSERT INTO device_transfers(id,license_id,to_device_id,to_device_public_key,requested_via,status,reason) VALUES($1,$2,$3,$4,'desktop','requested',COALESCE(NULLIF($5,''),'Replacement computer'))`, id, license, a.device, a.pub, a.reason)
			if e == nil {
				e = audit("transfer.requested", object{"transferId": id, "label": a.label})
			}
		}
		if e != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		send(w, 200, object{"id": id, "status": "requested"})
		return
	}
	if expired {
		fail("expired")
		return
	}
	var active bool
	var pub string
	e = tx.QueryRow(ctx, `SELECT status='active',device_public_key FROM installations WHERE license_id=$1 AND device_id=$2 FOR UPDATE`, license, a.device).Scan(&active, &pub)
	if e != nil && !errors.Is(e, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if e == nil && pub != a.pub {
		fail("request_reused")
		return
	}
	if !active {
		var count int
		if tx.QueryRow(ctx, `SELECT count(*) FROM installations WHERE license_id=$1 AND status='active'`, license).Scan(&count) != nil {
			unavailable(w)
			return
		}
		if count >= maxDevices {
			fail("device_limit")
			return
		}
		if kind == "trial" {
			var existing string
			if tx.QueryRow(ctx, `INSERT INTO trial_devices(device_id,license_id) VALUES($1,$2) ON CONFLICT(device_id) DO UPDATE SET device_id=trial_devices.device_id RETURNING license_id`, a.device, license).Scan(&existing) != nil {
				unavailable(w)
				return
			}
			if existing != license {
				fail("trial_used")
				return
			}
		}
		_, e = tx.Exec(ctx, `INSERT INTO installations(id,license_id,device_id,device_public_key,label,app_version,status) VALUES($1,$2,$3,$4,$5,$6,'active')
ON CONFLICT(license_id,device_id) DO UPDATE SET status='active',released_at=NULL,release_reason=NULL,activated_at=now(),label=excluded.label,app_version=excluded.app_version`, randomID("ins"), license, a.device, a.pub, a.label, a.version)
		if e != nil {
			unavailable(w)
			return
		}
	}
	s.issue(w, ctx, tx, refreshInput{license: license, device: a.device}, ip, func(int, string, string) { unavailable(w) }, &a)
}
