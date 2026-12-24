package syncapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type object = map[string]any
type device struct {
	id, installation string
	credential       []byte
}
type fault struct {
	status    int
	code, msg string
	seq       int64
}

func (f fault) Error() string                 { return f.msg }
func fail(status int, code, msg string) fault { return fault{status, code, msg, 0} }

var invalid = fail(400, "invalid_request", "Invalid request body.")
var mismatch = fail(409, "installation_mismatch", "This device belongs to a different installation.")
var idPattern = regexp.MustCompile("^[0-9a-f]{32}$")
var bearer = regexp.MustCompile("^Bearer ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.]([A-Za-z0-9_-]{43})$")
var pairing = regexp.MustCompile("^[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}$")

func digest(s string) []byte { h := sha256.Sum256([]byte(s)); return h[:] }
func random(n int) []byte    { b := make([]byte, n); rand.Read(b); return b }
func secret() string         { return base64.RawURLEncoding.EncodeToString(random(32)) }
func size(s string) int {
	n := 0
	for _, r := range s {
		if r >= 0x10000 {
			n++
		}
		n++
	}
	return n
}

func Register(mux *http.ServeMux, p *pgxpool.Pool, _ func(http.Handler) http.Handler) {
	// One installation has a single writer. Bound in-memory parse buffers across
	// concurrent retries and let waiting clients cancel without taking DB slots.
	uploads := make(chan struct{}, 2)
	for name, limit := range map[string]int64{"enroll": 4096, "device": 0, "status": 0, "rotate": 1024, "batches": 2 << 20, "reconcile": 64 << 10} {
		method := "POST"
		if limit == 0 {
			method = "GET"
		}
		mux.HandleFunc(method+" /sync/v1/"+name, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			result, err := dispatch(r.Context(), p, w, r, name, limit, uploads)
			if err != nil {
				var f fault
				if !errors.As(err, &f) {
					f = fail(503, "unavailable", "The cloud could not process the request. Try again.")
				}
				body := object{"error": f.code, "message": f.msg}
				if f.code == "sequence_gap" {
					body["expectedSeq"] = f.seq
				} else if f.seq > 0 {
					body["seq"] = f.seq
				}
				result = body
				w.WriteHeader(f.status)
			}
			json.NewEncoder(w).Encode(result)
		})
	}
}

func dispatch(ctx context.Context, p *pgxpool.Pool, w http.ResponseWriter, r *http.Request, name string, limit int64, uploads chan struct{}) (any, error) {
	if p == nil {
		return nil, fail(503, "unavailable", "The cloud database is not configured.")
	}
	if name == "status" {
		return Freshness(ctx, p)
	}
	if limit > 0 && r.ContentLength > limit {
		return nil, fail(413, "invalid_request", "Request body is too large.")
	}
	readBody := func() ([]byte, error) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				return nil, fail(413, "invalid_request", "Request body is too large.")
			}
			return nil, invalid
		}
		if !validText(body) {
			return nil, invalid
		}
		return body, nil
	}
	if name == "enroll" {
		body, err := readBody()
		if err != nil {
			return nil, err
		}
		ip, _, _ := net.SplitHostPort(r.RemoteAddr)
		return enroll(ctx, p, ip, body)
	}
	m := bearer.FindStringSubmatch(r.Header.Get("Authorization"))
	if m == nil || len(r.Header.Values("Authorization")) != 1 {
		return nil, fail(401, "unauthorized", "A device credential is required.")
	}
	d := device{id: m[1], credential: digest(m[2])}
	err := pgx.BeginFunc(ctx, p, func(tx pgx.Tx) error {
		var current, pending []byte
		var status string
		err := tx.QueryRow(ctx, "select installation_id,status,secret_hash,pending_secret_hash from sync_devices where id=$1 for update", d.id).Scan(&d.installation, &status, &current, &pending)
		if errors.Is(err, pgx.ErrNoRows) {
			return fail(401, "unauthorized", "Unknown device.")
		}
		if err != nil {
			return err
		}
		h := d.credential
		promote := subtle.ConstantTimeCompare(h, pending)
		if subtle.ConstantTimeCompare(h, current)|promote == 0 {
			return fail(401, "unauthorized", "Invalid device credential.")
		}
		if status != "active" {
			return fail(403, "revoked", "This device has been revoked.")
		}
		sql := "update sync_devices set last_seen_at=now()"
		if promote == 1 {
			sql += ",secret_hash=pending_secret_hash,pending_secret_hash=null,rotated_at=now()"
		}
		_, err = tx.Exec(ctx, sql+" where id=$1", d.id)
		return err
	})
	if err != nil {
		return nil, err
	}
	if name == "batches" {
		select {
		case uploads <- struct{}{}:
			defer func() { <-uploads }()
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	var body []byte
	if limit > 0 {
		body, err = readBody()
		if err != nil {
			return nil, err
		}
	}
	switch name {
	case "device":
		var n int64
		err = p.QueryRow(ctx, "select accepted_through_seq from sync_installation where installation_id=$1", d.installation).Scan(&n)
		return object{"deviceId": d.id, "acceptedThroughSeq": n, "status": "active"}, err
	case "rotate":
		s := secret()
		tag, err := p.Exec(ctx, "update sync_devices set pending_secret_hash=$2 where id=$1 and status='active' and secret_hash=$3", d.id, digest(s), digest(m[2]))
		if err == nil && tag.RowsAffected() != 1 {
			return nil, fail(401, "unauthorized", "Invalid device credential.")
		}
		return object{"token": d.id + "." + s}, err
	case "batches":
		return ingest(ctx, p, d, body)
	default:
		return reconcile(ctx, p, d, body)
	}
}

func CreatePairingCode(ctx context.Context, p *pgxpool.Pool) (string, error) {
	b := random(12)
	for i, v := range b {
		b[i] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[v%32]
	}
	_, err := p.Exec(ctx, "insert into sync_pairing_codes(code_hash,expires_at) values($1,now()+interval '15 minutes')", digest(string(b)))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%s-%s", b[:4], b[4:8], b[8:]), nil
}

func enroll(ctx context.Context, p *pgxpool.Pool, ip string, b []byte) (any, error) {
	var result object
	var refusal error
	err := pgx.BeginFunc(ctx, p, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "select pg_advisory_xact_lock(28163957)"); err != nil {
			return err
		}
		var blocked bool
		if err := tx.QueryRow(ctx, "select exists(select from api_attempt_limits where bucket='pairing' and key_hash in ($1,$2) and hits>=5 and until>now())", digest(ip), digest("*")).Scan(&blocked); err != nil {
			return err
		}
		if blocked {
			return fail(429, "rate_limited", "Too many pairing attempts. Wait 15 minutes.")
		}
		var in struct {
			PairingCode, InstallationID, DeviceName string
			AppVersion                              *string
		}
		parseErr := decodeFields(b, map[string]any{"pairingCode": &in.PairingCode, "installationId": &in.InstallationID, "deviceName": &in.DeviceName, "appVersion": &in.AppVersion})
		code := strings.ToUpper(strings.TrimSpace(in.PairingCode))
		in.DeviceName = strings.TrimSpace(in.DeviceName)
		hash := digest(strings.ReplaceAll(code, "-", ""))
		if parseErr != nil || !pairing.MatchString(code) || !idPattern.MatchString(in.InstallationID) || in.DeviceName == "" || size(in.DeviceName) > 80 || in.AppVersion == nil || size(*in.AppVersion) > 40 {
			refusal = invalid
		} else {
			var ok bool
			err := tx.QueryRow(ctx, "select true from sync_pairing_codes where code_hash=$1 and used_at is null and expires_at>=clock_timestamp() for update", hash).Scan(&ok)
			if errors.Is(err, pgx.ErrNoRows) {
				refusal = fail(401, "pairing_failed", "The pairing code is wrong, expired or already used.")
			} else if err != nil {
				return err
			}
		}
		if refusal != nil {
			_, err := tx.Exec(ctx, "insert into api_attempt_limits as t(bucket,key_hash,hits,until) values('pairing',$1,1,now()+interval '15 minutes'),('pairing',$2,1,now()+interval '15 minutes') on conflict(bucket,key_hash) do update set hits=case when t.until<=now() then 1 else t.hits+1 end, until=case when t.until<=now() then excluded.until else t.until end", digest(ip), digest("*"))
			return err
		}
		if _, err := tx.Exec(ctx, "lock table sync_installation in share row exclusive mode"); err != nil {
			return err
		}
		var inst string
		var n int64
		err := tx.QueryRow(ctx, "select installation_id,accepted_through_seq from sync_installation").Scan(&inst, &n)
		if errors.Is(err, pgx.ErrNoRows) {
			_, err = tx.Exec(ctx, "insert into sync_installation(installation_id,app_version) values($1,$2)", in.InstallationID, *in.AppVersion)
		} else if err == nil && inst != in.InstallationID {
			return mismatch
		}
		if err != nil {
			return err
		}
		var active bool
		if err = tx.QueryRow(ctx, "select exists(select from sync_devices where status='active')").Scan(&active); err != nil {
			return err
		}
		if active {
			return fail(409, "already_enrolled", "A device is already paired. Revoke it on the server before pairing again.")
		}
		s := secret()
		var id string
		if err = tx.QueryRow(ctx, "insert into sync_devices(id,installation_id,name,secret_hash,status) values(gen_random_uuid(),$1,$2,$3,'active') returning id::text", in.InstallationID, in.DeviceName, digest(s)).Scan(&id); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "update sync_pairing_codes set used_at=now(),device_id=$2 where code_hash=$1", hash, id)
		result = object{"deviceId": id, "token": id + "." + s, "expectedSeq": n + 1}
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, refusal
}

// Authentication is separate from reading the upload. Hold a shared lock for
// the mutation so a revoked or superseded credential cannot resume a slow body.
func (d device) authorizeWrite(ctx context.Context, tx pgx.Tx) error {
	var status string
	var current []byte
	err := tx.QueryRow(ctx, "select status,secret_hash from sync_devices where id=$1 and installation_id=$2 for share", d.id, d.installation).Scan(&status, &current)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if status != "active" {
		return fail(403, "revoked", "This device has been revoked.")
	}
	if subtle.ConstantTimeCompare(current, d.credential) != 1 {
		return fail(401, "unauthorized", "Invalid device credential.")
	}
	return nil
}
