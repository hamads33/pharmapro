package main

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestRestrictionVersions(t *testing.T) {
	for v, want := range map[string]bool{"0.0.99": false, "0.1.0": false, "0.1.1": true, "1.0.0": true, "": false, "0.2.0": true, "0.1": false} {
		if supportsRestriction(v) != want {
			t.Error(v)
		}
	}
}
func TestRefreshParse(t *testing.T) {
	for _, input := range []string{"{}", "null", `{"licenseId":null}`, `{"foo":1}`} {
		if _, ok := parseRefresh(strings.NewReader(input)); ok {
			t.Fatal(input)
		}
	}
}
func TestLicensePostgres(t *testing.T) {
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
	device, priv, _ := ed25519.GenerateKey(nil)
	s := server{runtimePool(t, pool), "test", key, []byte("ip:test")}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, q, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec("INSERT INTO signing_keys(kid,public_key,status) VALUES ('test',$1,'active')", b64.EncodeToString(pub))
	exec("INSERT INTO license_customers(id,business_name) VALUES ('cus_12345678','Synthetic')")
	exec(`INSERT INTO licenses(id,customer_id,key_hash,key_hint,type,status,valid_from,renewal_warning_days,grace_days,emergency_days) VALUES ('lic_12345678','cus_12345678',repeat('a',64),'ABCDE','lifetime','active',now(),5,7,3)`)
	const id = "dev_12345678901234567890123456"
	exec(`INSERT INTO installations(id,license_id,device_id,device_public_key,status) VALUES ('ins_12345678','lic_12345678',$1,$2,'active')`, id, b64.EncodeToString(device))
	call := func(ver string, expected int) object {
		t.Helper()
		at := time.Now().UTC().Format(time.RFC3339Nano)
		sig := ed25519.Sign(priv, []byte("pharmapro:refresh:lic_12345678:"+id+":"+at+":"+ver))
		if expected == 404 {
			sig[0] ^= 1
		}
		body, _ := json.Marshal(object{"licenseId": "lic_12345678", "deviceId": id, "at": at, "appVersion": ver, "signature": b64.EncodeToString(sig)})
		w := httptest.NewRecorder()
		s.refresh(w, httptest.NewRequest("POST", "/license/v1/refresh", strings.NewReader(string(body))))
		if w.Code != expected {
			t.Fatalf("got %d, want %d", w.Code, expected)
		}
		if expected != 200 {
			return nil
		}
		var reply struct {
			License struct{ Payload, Signature string }
		}
		if json.Unmarshal(w.Body.Bytes(), &reply) != nil {
			t.Fatal("bad envelope")
		}
		data, _ := b64.DecodeString(reply.License.Payload)
		signature, _ := b64.DecodeString(reply.License.Signature)
		if !ed25519.Verify(pub, data, signature) {
			t.Fatal("bad signature")
		}
		var p object
		if json.Unmarshal(data, &p) != nil {
			t.Fatal("bad payload")
		}
		return p
	}
	call("0.1.0", 404)
	if p := call("0.1.0", 200); p["status"] != "active" || p["sequence"] != 1.0 {
		t.Fatal(p)
	}
	exec("UPDATE installations SET restricted=true WHERE id='ins_12345678'")
	if p := call("0.1.0", 200); p["status"] != "suspended" || p["installationRestriction"] != nil {
		t.Fatal(p)
	}
	if p := call("0.1.1", 200); p["installationRestriction"] == nil || p["sequence"] != 3.0 {
		t.Fatal(p)
	}
	exec("UPDATE signing_keys SET status='retired' WHERE kid='test'")
	call("0.1.1", 503)
}
func TestPortal(t *testing.T) {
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
	s := server{db: runtimePool(t, pool)}
	_, err = pool.Exec(ctx, `WITH a AS (INSERT INTO vendor_admins(email,display_name,role,mfa_secret,mfa_enabled_at) VALUES ('fixture@example.test','Fixture','auditor','fixture',now()) RETURNING id)
 INSERT INTO vendor_sessions(id_hash,admin_id,scope,expires_at) SELECT digest('fixture','sha256'),id,'full',now()+interval '1 hour' FROM a;
 INSERT INTO license_customers(id,business_name) VALUES('cus_87654321','<script>example</script>')`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path, token, hx string
		code            int
		match           string
	}{
		{"/vendor/customers", "bad", "", 401, "unauthenticated"},
		{"/vendor/customers?status=&q=example", "fixture", "", 200, "&lt;script&gt;example"},
		{"/vendor/customers?expiring=1", "fixture", "true", 200, "No matching"},
		{"/vendor/v1/customers?q=example", "fixture", "", 200, "cus_87654321"},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", tc.path, nil)
		r.Header.Set("Cookie", "pp_vendor="+tc.token)
		r.Header.Set("HX-Request", tc.hx)
		s.customers(w, r)
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.match) {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
	}
}

func runtimePool(t *testing.T, owner *pgxpool.Pool) *pgxpool.Pool {
	dsn := os.Getenv("LICENSE_TEST_RUNTIME_DSN")
	if dsn == "" {
		return owner
	}
	db, e := pgxpool.New(context.Background(), dsn)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(db.Close)
	return db
}
