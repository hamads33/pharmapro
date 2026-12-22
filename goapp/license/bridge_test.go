package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"pharmapro/goapp/auth"
	"pharmapro/goapp/support"
	"strings"
	"testing"
)

func TestSupportBridge(t *testing.T) {
	ctx := t.Context()
	app, lic := os.Getenv("SUPPORT_DISPOSABLE_TEST_DATABASE_URL"), os.Getenv("LICENSE_EMPTY_TEST_DSN")
	if app == "" || lic == "" {
		t.Skip("requires two disposable databases")
	}
	a, e := pgxpool.New(ctx, app)
	if e != nil {
		t.Fatal(e)
	}
	defer a.Close()
	l, e := pgxpool.New(ctx, lic)
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	if a.Config().ConnConfig.Database == l.Config().ConnConfig.Database {
		t.Fatal("separate databases required")
	}
	secret, key, vs, oc, vc := token(), token(), token(), token(), token()
	var oid, vid, install string
	if e = a.QueryRow(ctx, "select installation_id from sync_installation").Scan(&install); e != nil {
		t.Fatal(e)
	}
	if e = a.QueryRow(ctx, `WITH u AS (INSERT INTO owner_accounts(id,email,display_name,mfa_enabled,mfa_totp_secret) VALUES(gen_random_uuid(),'bridge@example.test','Bridge owner',true,$1) RETURNING id) INSERT INTO owner_sessions(id_hash,account_id,expires_at) SELECT $2,id,now()+interval '1 hour' FROM u RETURNING account_id::text`, randomBytes(48), sum(oc)).Scan(&oid); e != nil {
		t.Fatal(e)
	}
	if e = l.QueryRow(ctx, `WITH u AS (INSERT INTO vendor_admins(email,display_name,role,mfa_enabled_at,mfa_secret) VALUES('bridge@example.test','Bridge admin','super_admin',now(),'dummy') RETURNING id) INSERT INTO vendor_sessions(id_hash,admin_id,scope,expires_at) SELECT $1,id,'full',now()+interval '1 hour' FROM u RETURNING admin_id::text`, sum(vc)).Scan(&vid); e != nil {
		t.Fatal(e)
	}
	t.Setenv("NODE_ENV", "test")
	t.Setenv("OWNER_SUPPORT_ENABLED", "1")
	t.Setenv("OWNER_SUPPORT_CUSTOMER_ID", "bridge")
	t.Setenv("OWNER_SUPPORT_SECRET", key)
	m := http.NewServeMux()
	s := auth.New(a, secret, token(), "https://example.test")
	support.Register(m, a, s.SupportIdentity)
	ts := httptest.NewServer(m)
	defer ts.Close()
	conns, _ := json.Marshal(object{"bridge": object{"installationId": install, "url": ts.URL, "secret": key}})
	t.Setenv("LICENSE_OWNER_CONNECTIONS", string(conns))
	vendor := vendorAuth{s: server{db: runtimePool(t, l)}, secret: vs, origins: []string{"https://example.test"}}
	vendor.register(m)
	call := func(path string, body object, status int) object {
		t.Helper()
		b, _ := json.Marshal(body)
		method := "POST"
		if body == nil {
			method = "GET"
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(b))
		w := httptest.NewRecorder()
		r.Header.Set("Origin", "https://example.test")
		if strings.HasPrefix(path, "/owner/") {
			r.AddCookie(&http.Cookie{Name: "pp_owner", Value: oc})
			mac := hmac.New(sha256.New, []byte(secret))
			mac.Write([]byte("csrf:" + oc))
			r.Header.Set("X-CSRF-Token", base64.RawURLEncoding.EncodeToString(mac.Sum(nil)))
			r.Header.Set("X-Requested-With", "pharmapro-dashboard")
		} else {
			r.AddCookie(&http.Cookie{Name: "pp_vendor", Value: vc})
			r.Header.Set("X-CSRF-Token", csrf(vs, vc))
			r.Header.Set("X-Requested-With", "pharmapro-license-admin")
		}
		m.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s got %d expected %d", path, w.Code, status)
		}
		if path == "/vendor/support" {
			if !strings.Contains(w.Body.String(), "Support access") {
				t.Fatal("support UI missing")
			}
			return nil
		}
		var out object
		if json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal("invalid JSON")
		}
		return out
	}
	call("/vendor/support", nil, 200)
	reason := "Verify sales report"
	scopes := []string{"accounts", "overview"}
	req := call("/vendor/v1/support/owner/request", object{"customerId": "bridge", "reason": reason, "minutes": 10, "scopes": scopes}, 200)
	grant := call("/owner/v1/auth/support/grants", object{"requestId": req["requestId"], "operatorId": vid, "purpose": reason, "minutes": 10, "scopes": scopes}, 200)
	args := object{"customerId": "bridge", "reason": reason, "grantId": grant["id"]}
	call("/vendor/v1/support/owner/accounts", args, 200)
	args["ownerId"] = oid
	call("/vendor/v1/support/owner/start", args, 200)
	call("/vendor/v1/support/owner/view", nil, 200)
	call("/vendor/v1/staff", nil, 403)
	call("/owner/v1/auth/support/revoke", object{"grantId": grant["id"]}, 200)
	call("/vendor/v1/support/owner/view", nil, 403)
	call("/vendor/v1/support/stop", object{}, 200)
	call("/vendor/v1/support/owner/view", nil, 403)
}
