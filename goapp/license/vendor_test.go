package main

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestVendorLifecycle(t *testing.T) {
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
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, sql, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec(`WITH a AS (INSERT INTO vendor_admins(email,display_name,role,mfa_secret,mfa_enabled_at) VALUES ('lifecycle@example.test','Lifecycle','super_admin','fixture',now()) RETURNING id)
 INSERT INTO vendor_sessions(id_hash,admin_id,scope,expires_at) SELECT digest('lifecycle','sha256'),id,'full',now()+interval '1 hour' FROM a`)
	secret := token()
	pub, key, _ := ed25519.GenerateKey(nil)
	exec("INSERT INTO signing_keys(kid,public_key,status) VALUES ('offline',$1,'active')", b64.EncodeToString(pub))
	defer exec("UPDATE signing_keys SET status='retired' WHERE kid='offline'")
	v := vendorAuth{server{db: runtimePool(t, pool), kid: "offline", key: key}, secret, vendorCipher(token()), []string{"https://example.test"}, releaseService{}}
	mux := http.NewServeMux()
	v.s.portal(mux)
	v.register(mux)
	call := func(path string, in object, want int) object {
		t.Helper()
		data, _ := json.Marshal(in)
		method := "POST"
		if in == nil {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/vendor/v1/"+path, strings.NewReader(string(data)))
		r.Header.Set("Origin", "https://example.test")
		r.Header.Set("X-Requested-With", "pharmapro-license-admin")
		r.Header.Set("X-CSRF-Token", csrf(secret, "lifecycle"))
		r.Header.Set("Cookie", "pp_vendor=lifecycle")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d want %d", path, w.Code, want)
		}
		var out object
		if json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal("invalid response")
		}
		return out
	}
	var target string
	if err = pool.QueryRow(ctx, "INSERT INTO vendor_admins(email,display_name,role) VALUES ($1,$2,$3) RETURNING id::text", "observer@example.test", "Observer", "auditor").Scan(&target); err != nil {
		t.Fatal(err)
	}
	call("support/staff/start", object{"targetId": target, "reason": "Synthetic support test"}, 200)
	if call("auth/me", nil, 200)["admin"].(map[string]any)["role"] != "auditor" {
		t.Fatal("incorrect support role")
	}
	call("customers", object{"businessName": "Blocked"}, 403)
	req := httptest.NewRequest("GET", "/vendor/customers", nil)
	req.Header.Set("Cookie", "pp_vendor=lifecycle")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, req)
	if response.Code != 200 || !strings.Contains(response.Body.String(), "Read-only until") || strings.Contains(response.Body.String(), "Add customer") {
		t.Fatal("support mode must be visibly read-only")
	}
	call("support/stop", object{}, 200)
	call("support/owner/accounts", object{"customerId": "absent", "grantId": target, "reason": "Synthetic support test"}, 409)
	profile := object{"name": "Synthetic Vendor", "tagline": "Fixture", "supportEmail": "contact@example.test", "website": "https://example.test", "logo": nil}
	call("company", profile, 200)
	ad := object{"headline": "Seasonal offer", "message": "Public promotion", "artwork": "", "placement": "signin", "through": ""}
	call("company/banner", ad, 200)
	if call("banner", nil, 200)["headline"] != "Seasonal offer" {
		t.Fatal("missing banner")
	}
	ad["through"] = "2001-01-01"
	call("company/banner", ad, 200)
	if len(call("banner", nil, 200)) != 0 {
		t.Fatal("expired ad visible")
	}
	ad["through"] = ""
	ad["placement"] = "off"
	call("company/banner", ad, 200)
	if len(call("banner", nil, 200)) != 0 {
		t.Fatal("draft exposed")
	}
	ad["artwork"] = "data:image/png;base64,AAAA"
	call("company/banner", ad, 400)
	if call("company", nil, 200)["name"] != "Synthetic Vendor" {
		t.Fatal("company identity")
	}
	call("overview", nil, 200)
	customer := call("customers", object{"businessName": "Synthetic"}, 200)["id"].(string)
	call("customers/"+customer, object{"businessName": "Example"}, 200)
	call("customers/"+customer+"/status", object{"status": "suspended", "reason": "Synthetic"}, 200)
	call("customers/"+customer+"/status", object{"status": "active", "reason": "Synthetic"}, 200)
	call("customers/"+customer+"/account", object{"supportRepId": target, "onboardingStatus": "training", "renewalStatus": "due_soon"}, 200)
	call("customers/"+customer+"/notes", object{"body": "Test"}, 200)
	issued := call("licenses", object{"customerId": customer, "type": "trial"}, 200)
	license := issued["licenseId"].(string)
	if keyHash(issued["licenseKey"].(string)) == "" {
		t.Fatal("key normalization")
	}
	path := "licenses/" + license
	call(path, nil, 200)
	call(path+"/renew", object{"extendDays": 14, "reason": "Test"}, 200)
	call(path+"/convert", object{"type": "annual", "reason": "Test"}, 200)
	call(path+"/terms", object{"maxDevices": 2, "maxBranches": 3, "reason": "Test"}, 200)
	exec(`INSERT INTO installations(id,license_id,device_id,device_public_key,status) VALUES ('ins_11111111',$1,'dev_12345678901234567890123456',repeat('a',43),'active')`, license)
	call("deployments/ins_11111111", object{"releaseChannel": "pilot", "role": "main", "branchCode": "T1", "counterCode": "D1", "reason": "Synthetic"}, 200)
	if len(call("deployments?channel=pilot&customerId="+customer, nil, 200)["items"].([]any)) != 1 {
		t.Fatal("deployment filter")
	}
	call("installations/ins_11111111/restriction", object{"restricted": true, "reason": "Test"}, 200)
	exec(`INSERT INTO device_transfers(id,license_id,to_device_id,to_device_public_key,requested_via,status,reason) VALUES('trf_11111111',$1,'dev_12345678901234567890123457',repeat('b',43),'desktop','requested','Test')`, license)
	call("transfers", nil, 200)
	call("transfers/trf_11111111/decision", object{"approve": true, "identityCheck": "Test"}, 200)
	call("installations/ins_11111111/release", object{"reason": "Test", "identityCheck": "Test"}, 409)
	_, priv, _ := ed25519.GenerateKey(nil)
	var envelope struct {
		Request struct{ Body, Signature string }
	}
	if json.Unmarshal([]byte(signedRequest(priv, "", time.Now())), &envelope) != nil {
		t.Fatal("bad request")
	}
	offline := object{"licenseId": license, "request": "PPRQ1." + envelope.Request.Body + "." + envelope.Request.Signature}
	if call("offline-activations", offline, 200)["reused"] != false || call("offline-activations", offline, 200)["reused"] != true {
		t.Fatal("offline idempotency")
	}
	detail := call(path, nil, 200)
	installation := detail["installations"].([]any)[0].(map[string]any)["id"].(string)
	call("installations/"+installation+"/entitlement", object{}, 200)
	for _, status := range []string{"suspended", "active", "revoked"} {
		call(path+"/status", object{"status": status, "reason": "Test"}, 200)
	}
	call(path+"/renew", object{"extendDays": 1, "reason": "Test"}, 409)
	call("audit?customerId="+customer, nil, 200)
	for _, p := range []string{"customers/" + customer, path, "transfers", "audit", "company", "offline", "overview", "deployments"} {
		req := httptest.NewRequest("GET", "/vendor/"+p, nil)
		req.Header.Set("Cookie", "pp_vendor=lifecycle")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "</html>") {
			t.Fatalf("incomplete vendor page %s", p)
		}
	}
	result := call("customers/"+customer, nil, 200)
	if len(result["licenses"].([]any)) != 1 || len(result["notes"].([]any)) != 1 {
		t.Fatal("missing data")
	}
	exec("INSERT INTO vendor_admins(email,display_name,role) VALUES ('backup@example.test','Backup','super_admin')")
	exec("UPDATE vendor_admins SET role='auditor' WHERE email='lifecycle@example.test'")
	call("company/banner", ad, 403)
	call("licenses", object{"customerId": customer, "type": "trial"}, 403)
}
