package main

import (
	"context"
	"encoding/base32"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestTotp(t *testing.T) {
	if totp([]byte("12345678901234567890"), 1) != "287082" {
		t.Fatal("RFC 4226 mismatch")
	}
	a := vendorCipher("test")
	seed := randomBytes(20)
	blob := seal(a, seed)
	raw, err := unseal(a, blob)
	if err != nil || string(raw) != string(seed) {
		t.Fatal("round trip")
	}
	blob[15] ^= 1
	if _, err := unseal(a, blob); err == nil {
		t.Fatal("accepted tampering")
	}
}
func TestVendorAuth(t *testing.T) {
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
	_, err = pool.Exec(ctx, `WITH a AS (INSERT INTO vendor_admins(email,display_name,role) VALUES ('auth@example.test','Auth','auditor') RETURNING id)
 INSERT INTO vendor_tokens(token_hash,admin_id,purpose,expires_at) SELECT digest('token','sha256'),id,'setup',now()+interval '1 hour' FROM a`)
	if err != nil {
		t.Fatal(err)
	}
	secret := token()
	v := vendorAuth{server{db: runtimePool(t, pool)}, secret, vendorCipher(token()), []string{"https://example.test"}, releaseService{}}
	mux := http.NewServeMux()
	v.register(mux)
	var session, csrfToken string
	call := func(op string, fields object, want int) object {
		t.Helper()
		data, _ := json.Marshal(fields)
		method := "POST"
		if op == "me" {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/vendor/v1/auth/"+op, strings.NewReader(string(data)))
		r.Header.Set("Origin", "https://example.test")
		r.Header.Set("X-Requested-With", "pharmapro-license-admin")
		r.Header.Set("X-CSRF-Token", csrfToken)
		r.Header.Set("Cookie", "pp_vendor="+session)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d want %d", op, w.Code, want)
		}
		for _, cookie := range w.Result().Cookies() {
			if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
				t.Fatal("unsafe cookie")
			}
			session = cookie.Value
		}
		var out object
		if json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal("bad auth response")
		}
		if token, ok := out["csrfToken"].(string); ok {
			csrfToken = token
		}
		return out
	}
	password := token()
	call("me", nil, 401)
	call("password-token", object{"token": "token", "password": password}, 200)
	call("password-token", object{"token": "token", "password": password}, 400)
	login := object{"email": "auth@example.test", "password": password}
	call("login", object{"email": "auth@example.test", "password": "wrong"}, 401)
	call("login", login, 200)
	if call("me", nil, 200)["scope"] != "mfa_setup" {
		t.Fatal("MFA bypass")
	}
	csrfToken = "bad"
	call("mfa/setup", object{}, 403)
	call("me", nil, 200)
	setup := call("mfa/setup", object{}, 200)
	seed, err := base32.StdEncoding.DecodeString(setup["secret"].(string))
	if err != nil {
		t.Fatal(err)
	}
	old := session
	call("mfa/setup/confirm", object{"code": "invalid"}, 400)
	code := totp(seed, time.Now().Unix()/30)
	call("mfa/setup/confirm", object{"code": code}, 200)
	if old == session || call("me", nil, 200)["scope"] != "full" {
		t.Fatal("session upgrade")
	}
	call("logout", object{}, 200)
	call("me", nil, 401)
	challenge := call("login", login, 200)["challenge"]
	call("mfa/verify", object{"code": code, "challenge": challenge}, 401)
	next := totp(seed, time.Now().Unix()/30+1)
	call("mfa/verify", object{"code": next, "challenge": challenge}, 200)
	call("mfa/verify", object{"code": next, "challenge": challenge}, 401)
	if call("me", nil, 200)["scope"] != "full" {
		t.Fatal("MFA login")
	}
}
