// Package support implements the isolated non-production owner consent protocol.
package support

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"pharmapro/goapp/owner"
)

type object = map[string]any
type guard func(http.ResponseWriter, *http.Request) (string, []byte, bool)
type server struct {
	db               *pgxpool.Pool
	customer, secret string
	authorize        guard
}
type input struct {
	OperatorID, OperatorName, InstallationID, CustomerID, GrantID, RequestID, OwnerID, Action, Purpose, Reason, Nonce string
	ExpiresAt                                                                                                         int64
	Scopes                                                                                                            []string
	Minutes                                                                                                           int
}

var uuid = regexp.MustCompile("(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")
var refused = errors.New("consent refused")

const prefix = "/owner/v1/auth/support/"
const readPath = "/owner/v1/support/read"

func Register(m *http.ServeMux, p *pgxpool.Pool, auth guard) {
	s := server{p, os.Getenv("OWNER_SUPPORT_CUSTOMER_ID"), os.Getenv("OWNER_SUPPORT_SECRET"), auth}
	if os.Getenv("OWNER_SUPPORT_ENABLED") != "1" || (os.Getenv("NODE_ENV") != "test" && os.Getenv("NODE_ENV") != "development") || len(s.customer) > 80 {
		s.customer = ""
	}
	m.HandleFunc("GET /account/support", s.html)
	m.HandleFunc("POST /account/support", s.html)
	for _, route := range []string{"GET " + prefix + "grants", "POST " + prefix + "grants", "POST " + prefix + "revoke", "POST " + readPath} {
		m.HandleFunc(route, s.serve)
	}
}

func validLength(s string, min, max int) bool {
	n := utf8.RuneCountInString(s)
	return n >= min && n <= max
}
func decode(raw []byte, op string) (input, bool) {
	var b input
	if !utf8.Valid(raw) || json.Unmarshal(raw, &b) != nil {
		return b, false
	}
	keys := "grantId"
	switch op {
	case "grants":
		keys = "operatorId scopes minutes purpose requestId"
	case "read":
		keys = "action customerId installationId operatorId operatorName reason expiresAt nonce"
		if b.Action == "request" {
			keys += " scopes minutes"
		} else {
			keys += " grantId ownerId"
		}
	}
	// encoding/json alone accepts duplicate and case-insensitive object keys.
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('{') {
		return b, false
	}
	seen := map[string]bool{}
	for dec.More() {
		k, e := dec.Token()
		if e != nil {
			return b, false
		}
		name := k.(string)
		var v json.RawMessage
		if seen[name] || !strings.Contains(" "+keys+" ", " "+name+" ") || strings.Contains(name, " ") || dec.Decode(&v) != nil || string(v) == "null" {
			return b, false
		}
		seen[name] = true
	}
	for _, k := range strings.Fields(keys) {
		if k != "ownerId" && k != "requestId" && !seen[k] {
			return b, false
		}
	}
	if op == "revoke" {
		return b, uuid.MatchString(b.GrantID)
	}
	if !uuid.MatchString(b.OperatorID) {
		return b, false
	}
	if op == "read" {
		b.Purpose = strings.TrimSpace(b.Reason)
		if !uuid.MatchString(b.Nonce) || !validLength(b.CustomerID, 1, 80) || !validLength(b.InstallationID, 1, 100) || !validLength(b.OperatorName, 1, 200) {
			return b, false
		}
	} else {
		b.Purpose = strings.TrimSpace(b.Purpose)
	}
	if !validLength(b.Purpose, 5, 500) {
		return b, false
	}
	if op == "read" && b.Action != "request" {
		return b, (b.Action == "overview" || b.Action == "accounts") && uuid.MatchString(b.GrantID) && (!seen["ownerId"] || uuid.MatchString(b.OwnerID))
	}
	if len(b.Scopes) < 1 || len(b.Scopes) > 2 || b.Minutes < 5 || b.Minutes > 60 || seen["requestId"] && !uuid.MatchString(b.RequestID) {
		return b, false
	}
	for _, v := range b.Scopes {
		if v != "accounts" && v != "overview" {
			return b, false
		}
	}
	if len(b.Scopes) == 2 && b.Scopes[0] == b.Scopes[1] {
		b.Scopes = b.Scopes[:1]
	}
	return b, true
}
func (s server) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	write := func(status int, v any) { w.WriteHeader(status); json.NewEncoder(w).Encode(v) }
	internal := func() { write(500, object{"error": "internal", "message": "Unable to complete request."}) }
	op := strings.TrimPrefix(r.URL.Path, prefix)
	if r.URL.Path == readPath {
		op = "read"
	}
	if s.db == nil || s.customer == "" || op == "read" && len(s.secret) < 32 {
		if op == "read" {
			write(503, object{"message": "Owner support access is not configured."})
		} else {
			write(503, object{"error": "disabled", "message": "Operational support is disabled."})
		}
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	var account string
	var hash []byte
	if op != "read" {
		var ok bool
		account, hash, ok = s.authorize(w, r.WithContext(ctx))
		if !ok {
			return
		}
	}
	if r.Method == "GET" || r.Method == "HEAD" {
		v, err := s.list(ctx, account)
		if err != nil {
			internal()
			return
		}
		write(200, v)
		return
	}
	max := map[string]int64{"read": 4096, "grants": 2048, "revoke": 1024}[op]
	raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, max))
	if e != nil {
		write(413, object{"message": "Request too large."})
		return
	}
	b, valid := decode(raw, op)
	deny := func(status int, why string) {
		if audit(ctx, s.db, "access.denied", "", "", "", why) != nil {
			internal()
			return
		}
		write(status, object{"message": why})
	}
	if !valid {
		if op == "read" {
			deny(400, "Invalid support request.")
		} else {
			write(400, object{"error": "invalid_request", "message": "Invalid request"})
		}
		return
	}
	if op == "read" {
		var compact bytes.Buffer
		if json.Compact(&compact, raw) != nil {
			deny(400, "Invalid support request.")
			return
		}
		mac := hmac.New(sha256.New, []byte(s.secret))
		mac.Write(compact.Bytes())
		sig, err := hex.DecodeString(r.Header.Get("X-Pharmapro-Support-Signature"))
		now := time.Now().UnixMilli()
		if err != nil || !hmac.Equal(mac.Sum(nil), sig) || b.CustomerID != s.customer || b.ExpiresAt <= now || b.ExpiresAt > now+60000 {
			deny(403, "Support request refused.")
			return
		}
		tag, err := s.db.Exec(ctx, "INSERT INTO owner_support_requests(nonce,expires_at) VALUES($1,$2) ON CONFLICT DO NOTHING", b.Nonce, time.UnixMilli(b.ExpiresAt))
		if err != nil {
			internal()
			return
		}
		if tag.RowsAffected() == 0 {
			deny(403, "Support request already used.")
			return
		}
		if _, err = s.db.Exec(ctx, "DELETE FROM owner_support_requests WHERE expires_at<now()-interval '5 minutes'"); err != nil {
			internal()
			return
		}
		op = b.Action
	}
	var out object
	iso := pgx.RepeatableRead
	if op == "request" || op == "grants" {
		iso = pgx.ReadCommitted
	}
	err := pgx.BeginTxFunc(ctx, s.db, pgx.TxOptions{IsoLevel: iso}, func(tx pgx.Tx) error {
		var err error
		out, err = s.apply(ctx, tx, op, account, hash, b)
		return err
	})
	if errors.Is(err, refused) {
		event := map[string]string{"request": "request.denied", "grants": "grant.denied", "revoke": "grant.denied"}[op]
		if event == "" {
			event = "access.denied"
		}
		if audit(ctx, s.db, event, b.GrantID, account, b.OperatorID, "Grant, scope, owner or installation refused.") != nil {
			internal()
			return
		}
		write(403, object{"error": "consent_refused", "message": "Owner support consent refused."})
		return
	}
	if err != nil {
		internal()
		return
	}
	write(200, out)
}

func (s server) apply(ctx context.Context, tx pgx.Tx, op, account string, hash []byte, b input) (object, error) {
	if op == "request" {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext($1))", "support-request:"+strings.ToLower(b.OperatorID)); err != nil {
			return nil, err
		}
	}
	var inst string
	if err := tx.QueryRow(ctx, "SELECT installation_id FROM sync_installation").Scan(&inst); err != nil {
		return nil, refused
	}
	if op == "request" {
		if inst != b.InstallationID {
			return nil, refused
		}
		var id string
		var until time.Time
		err := tx.QueryRow(ctx, `INSERT INTO owner_support_access_requests(id,customer_id,installation_id,operator_id,operator_name,purpose,scopes,minutes)
 SELECT gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM owner_support_access_requests WHERE operator_id=$3 AND created_at>now()-interval '15 minutes')<3 RETURNING id,expires_at`, s.customer, inst, b.OperatorID, b.OperatorName, b.Purpose, b.Scopes, b.Minutes).Scan(&id, &until)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, refused
		}
		if err != nil {
			return nil, err
		}
		return object{"requestId": id, "expiresAt": until}, audit(ctx, tx, "request.created", "", "", b.OperatorID, "Support request "+id+" awaits owner review.")
	}
	if op == "grants" || op == "revoke" {
		var check string
		if err := tx.QueryRow(ctx, `SELECT a.id FROM owner_accounts a JOIN owner_sessions s ON s.account_id=a.id WHERE a.id=$1 AND s.id_hash=$2 AND a.status='active' AND a.mfa_enabled AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '8 hours' FOR SHARE OF a,s`, account, hash).Scan(&check); err != nil {
			return nil, refused
		}
		if op == "revoke" {
			var operator string
			if err := tx.QueryRow(ctx, "UPDATE owner_support_grants SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND account_id=$2 RETURNING operator_id", b.GrantID, account).Scan(&operator); err != nil {
				return nil, refused
			}
			return object{"ok": true}, audit(ctx, tx, "grant.revoked", b.GrantID, account, operator, "Owner revoked support access.")
		}
		var request any
		if b.RequestID != "" {
			request = b.RequestID
			if err := tx.QueryRow(ctx, `SELECT id FROM owner_support_access_requests r WHERE id=$1 AND expires_at>clock_timestamp() AND customer_id=$2 AND installation_id=$3 AND operator_id=$4 AND purpose=$5 AND minutes>=$6 AND scopes @> $7::text[] AND NOT EXISTS(SELECT 1 FROM owner_support_grants WHERE request_id=r.id) FOR UPDATE`, request, s.customer, inst, b.OperatorID, b.Purpose, b.Minutes, b.Scopes).Scan(&check); err != nil {
				return nil, refused
			}
		}
		var id string
		var until time.Time
		err := tx.QueryRow(ctx, `INSERT INTO owner_support_grants(id,account_id,customer_id,installation_id,operator_id,scopes,expires_at,purpose,request_id)
 VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,now()+$6::int*interval '1 minute',$7,$8) RETURNING id,expires_at`, account, s.customer, inst, b.OperatorID, b.Scopes, b.Minutes, b.Purpose, request).Scan(&id, &until)
		if err != nil {
			return nil, err
		}
		return object{"id": id, "expiresAt": until, "installationId": inst, "purpose": b.Purpose, "scopes": b.Scopes}, audit(ctx, tx, "grant.created", id, account, b.OperatorID, "Owner explicitly approved scoped support.")
	}
	if inst != b.InstallationID {
		return nil, refused
	}
	var id, email, name string
	err := tx.QueryRow(ctx, `SELECT a.id,a.email,a.display_name FROM owner_accounts a JOIN owner_support_grants g ON a.id=g.account_id WHERE g.id=$1 AND a.status='active' AND a.mfa_enabled FOR SHARE OF a`, b.GrantID).Scan(&id, &email, &name)
	if err != nil || b.OwnerID != "" && b.OwnerID != id {
		return nil, refused
	}
	var valid bool
	err = tx.QueryRow(ctx, `SELECT created_at<=clock_timestamp() AND expires_at>clock_timestamp() AND revoked_at IS NULL AND customer_id=$2 AND installation_id=$3 AND operator_id=$4 AND purpose=$5 AND $6=ANY(scopes) FROM owner_support_grants WHERE id=$1 FOR UPDATE`, b.GrantID, s.customer, inst, b.OperatorID, b.Purpose, op).Scan(&valid)
	if err != nil || !valid {
		return nil, refused
	}
	who := object{"id": id, "email": email, "displayName": name}
	out := object{"accounts": []object{who}}
	if op == "overview" {
		out, err = owner.SupportOverview(ctx, tx)
		if err != nil {
			return nil, err
		}
		out["owner"] = who
	}
	if err = tx.QueryRow(ctx, "SELECT expires_at>clock_timestamp() FROM owner_support_grants WHERE id=$1", b.GrantID).Scan(&valid); err != nil || !valid {
		return nil, refused
	}
	return out, audit(ctx, tx, "access."+op, b.GrantID, id, b.OperatorID, "Scoped read under active owner consent.")
}
