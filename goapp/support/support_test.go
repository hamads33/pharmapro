package support

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestDisabledInProduction(t *testing.T) {
	t.Setenv("NODE_ENV", "production")
	t.Setenv("OWNER_SUPPORT_ENABLED", "1")
	t.Setenv("OWNER_SUPPORT_CUSTOMER_ID", "customer")
	t.Setenv("OWNER_SUPPORT_SECRET", rand.Text()+rand.Text())
	m := http.NewServeMux()
	Register(m, new(pgxpool.Pool), nil)
	for _, url := range []string{readPath, prefix + "grants", prefix + "revoke"} {
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", url, nil))
		if w.Code != 503 {
			t.Fatal(url, w.Code)
		}
	}
}
func TestRejectAmbiguous(t *testing.T) {
	for _, body := range []string{`{"grantId":"db420e43-f35c-4341-b712-ea26c4674ff3","grantId":"db420e43-f35c-4341-b712-ea26c4674ff3"}`, `{"grantId":"db420e43-f35c-4341-b712-ea26c4674ff3","x":true}`, `{"grantId":null}`} {
		if _, ok := decode([]byte(body), "revoke"); ok {
			t.Fatal(body)
		}
	}
}
func TestConsent(t *testing.T) {
	dsn := os.Getenv("SUPPORT_DISPOSABLE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires disposable migrated and paired database")
	}
	ctx := t.Context()
	db, e := pgxpool.New(ctx, dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	key := rand.Text() + rand.Text()
	t.Setenv("NODE_ENV", "test")
	t.Setenv("OWNER_SUPPORT_ENABLED", "1")
	t.Setenv("OWNER_SUPPORT_SECRET", key)
	t.Setenv("OWNER_SUPPORT_CUSTOMER_ID", "test")
	var account, installation, operator string
	hash := []byte(rand.Text())
	e = db.QueryRow(ctx, "INSERT INTO owner_accounts(id,email,display_name,mfa_enabled,mfa_totp_secret) VALUES(gen_random_uuid(),gen_random_uuid()::text||'@example.test','Fixture',true,$1) RETURNING id", hash).Scan(&account)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec(ctx, "INSERT INTO owner_sessions(id_hash,account_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", hash, account); e != nil {
		t.Fatal(e)
	}
	if e = db.QueryRow(ctx, "SELECT installation_id,gen_random_uuid() FROM sync_installation").Scan(&installation, &operator); e != nil {
		t.Fatal(e)
	}
	mux := http.NewServeMux()
	Register(mux, db, func(http.ResponseWriter, *http.Request) (string, []byte, bool) { return account, hash, true })
	call := func(path string, in object, status int) object {
		t.Helper()
		raw, _ := json.Marshal(in)
		w := httptest.NewRecorder()
		method := "POST"
		if in == nil {
			method = "GET"
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		mac := hmac.New(sha256.New, []byte(key))
		mac.Write(raw)
		r.Header.Set("X-Pharmapro-Support-Signature", hex.EncodeToString(mac.Sum(nil)))
		mux.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s got %d want %d", path, w.Code, status)
		}
		var out object
		if e = json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		return out
	}
	nonce := func() string {
		var id string
		if err := db.QueryRow(ctx, "SELECT gen_random_uuid()").Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	reason := "Fixture report check"
	req := object{"action": "request", "customerId": "test", "operatorId": operator, "operatorName": "Test", "installationId": installation, "reason": reason, "expiresAt": time.Now().Add(55 * time.Second).UnixMilli(), "nonce": nonce(), "minutes": 10, "scopes": []string{"accounts", "overview"}}
	id := call(readPath, req, 200)["requestId"]
	call(readPath, req, 403)
	call(prefix+"grants", nil, 200)
	t.Setenv("OWNER_SESSION_SECRET", rand.Text()+rand.Text())
	browser := httptest.NewRequest("GET", "/account/support", nil)
	browser.AddCookie(&http.Cookie{Name: "pp_owner", Value: rand.Text()})
	page := httptest.NewRecorder()
	mux.ServeHTTP(page, browser)
	if page.Code != 200 || !bytes.Contains(page.Body.Bytes(), []byte("Approve selected access")) {
		t.Fatal("missing support page", page.Code)
	}
	grant := object{"requestId": id, "operatorId": operator, "purpose": reason, "minutes": 11, "scopes": []string{"accounts", "overview"}}
	call(prefix+"grants", grant, 403)
	grant["minutes"] = 10
	gid := call(prefix+"grants", grant, 200)["id"]
	call(prefix+"grants", grant, 403)
	delete(req, "minutes")
	delete(req, "scopes")
	req["grantId"] = gid
	for _, kind := range []string{"accounts", "overview"} {
		req["action"] = kind
		req["nonce"] = nonce()
		call(readPath, req, 200)
	}
	req["nonce"] = nonce()
	req["reason"] = "Changed purpose"
	call(readPath, req, 403)
	call(prefix+"revoke", object{"grantId": gid}, 200)
	req["nonce"] = nonce()
	req["reason"] = reason
	call(readPath, req, 403)
}
