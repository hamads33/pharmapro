package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

const testKey = "PPRO-00000-00000-00000-00000-00000"

func signedRequest(priv ed25519.PrivateKey, key string, at time.Time) string {
	pub := priv.Public().(ed25519.PublicKey)
	digest := sha256.Sum256(pub)
	body, _ := json.Marshal(object{"format": "pharmapro-activation-request-v1", "requestId": randomID("req"), "createdAt": at.UTC().Format("2006-01-02T15:04:05.000Z"), "deviceId": "dev_" + crockford.EncodeToString(digest[:])[:26], "devicePublicKey": b64.EncodeToString(pub), "licenseKey": key, "appVersion": "0.1.1", "label": "Desk"})
	encoded := b64.EncodeToString(body)
	sig := ed25519.Sign(priv, []byte("pharmapro:activation-request:"+encoded))
	data, _ := json.Marshal(object{"request": object{"body": encoded, "signature": b64.EncodeToString(sig)}})
	return string(data)
}
func TestActivationProof(t *testing.T) {
	_, priv, _ := ed25519.GenerateKey(nil)
	for _, tc := range []struct {
		age time.Duration
		why string
	}{{0, ""}, {15 * 24 * time.Hour, "expired"}, {-48 * time.Hour, "future"}} {
		a, why := parseActivation(strings.NewReader(signedRequest(priv, testKey, time.Now().Add(-tc.age))), false)
		if why != tc.why || a.hash == "" || a.hash != keyHash(strings.Repeat("o", 25)) {
			t.Error(why, a.id)
		}
	}
	if keyHash(testKey[:len(testKey)-1]+"1") != "" {
		t.Fatal("bad check character")
	}
}
func TestActivationPostgres(t *testing.T) {
	dsn := os.Getenv("LICENSE_EMPTY_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable migrated licensing DB")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	pub, key, _ := ed25519.GenerateKey(nil)
	_, first, _ := ed25519.GenerateKey(nil)
	_, other, _ := ed25519.GenerateKey(nil)
	s := server{runtimePool(t, pool), "activate", key, []byte("ip:test")}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, q, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec("INSERT INTO signing_keys(kid,public_key,status) VALUES ('activate',$1,'active')", b64.EncodeToString(pub))
	defer exec("UPDATE signing_keys SET status='retired' WHERE kid='activate'")
	exec("INSERT INTO license_customers(id,business_name) VALUES ('cus_00000000','Synthetic activation')")
	exec(`INSERT INTO licenses(id,customer_id,key_hash,key_hint,type,status,valid_from,expires_at,renewal_warning_days,grace_days,emergency_days) VALUES ('lic_00000000','cus_00000000',$1,'00000','trial','active',now(),now()+interval '14 days',5,7,3)`, keyHash(testKey))
	call := func(path, body string, expected int) map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		s.activate(w, httptest.NewRequest("POST", "/license/v1/"+path, strings.NewReader(body)))
		if w.Code != expected {
			t.Fatalf("got %d, want %d, response %s", w.Code, expected, w.Body.String())
		}
		var reply map[string]any
		if json.Unmarshal(w.Body.Bytes(), &reply) != nil {
			t.Fatal("bad reply")
		}
		return reply
	}
	call("activate", "{}", 400)
	one := signedRequest(first, testKey, time.Now())
	two := signedRequest(other, testKey, time.Now())
	a := call("activate", one, 200)["license"].(map[string]any)
	b := call("activate", one, 200)["license"].(map[string]any)
	if a["signature"] != b["signature"] {
		t.Fatal("reissued retry")
	}
	if call("activate", two, 409)["error"] != "device_limit" {
		t.Fatal("device limit")
	}
	if call("transfer-request", two, 200)["id"] != call("transfer-request", two, 200)["id"] {
		t.Fatal("duplicate transfer")
	}
	exec("UPDATE licenses SET status='suspended' WHERE id='lic_00000000'")
	if call("activate", signedRequest(first, testKey, time.Now()), 409)["error"] != "suspended" {
		t.Fatal("suspension")
	}
}
