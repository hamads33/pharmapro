package auth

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

func TestSecurity(t *testing.T) {
	if totp([]byte("12345678901234567890"), 1) != "287082" {
		t.Fatal("RFC vector")
	}
	a := New(nil, "a", "b", "")
	b := a.seal([]byte("secret"))
	s, e := a.open(b)
	if e != nil || string(s) != "secret" {
		t.Fatal(e)
	}
	b[12] ^= 1
	if _, e = a.open(b); e == nil {
		t.Fatal("altered tag accepted")
	}
	if strong("repeatrepeat", "repeat@example.test") || strong("aaaaaaaaaaaa", "owner@example.test") {
		t.Fatal("weak password")
	}
}
func TestOwnerLifecycle(t *testing.T) {
	dsn := os.Getenv("PP_EMPTY_TEST_DSN")
	if dsn == "" {
		t.Skip("needs disposable migrated postgres")
	}
	ctx := context.Background()
	p, e := pgxpool.New(ctx, dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Close()
	if p.Config().ConnConfig.Database != "go_test" {
		t.Fatal("use go_test")
	}
	email := strings.ToLower(token()) + "@example.test"
	pass := "ExampleOnly!1234"
	x := token()[:32]
	_, e = p.Exec(ctx, "WITH a AS (INSERT INTO owner_accounts(id,email,display_name) VALUES(gen_random_uuid(),$1,'Test') RETURNING id) INSERT INTO owner_tokens(token_hash,account_id,purpose,expires_at) SELECT $2,id,'setup',now()+interval '30 minutes' FROM a", email, digest(x))
	if e != nil {
		t.Fatal(e)
	}
	a := New(p, token(), token(), "https://pharmacy.test")
	m := http.NewServeMux()
	a.Register(m)
	var c *http.Cookie
	var csrf string
	call := func(op string, in M, status int) M {
		b, _ := json.Marshal(in)
		method := "POST"
		if op == "me" {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/owner/v1/auth/"+op, strings.NewReader(string(b)))
		r.Header.Set("X-Requested-With", "pharmapro-dashboard")
		r.Header.Set("X-CSRF-Token", csrf)
		if c != nil {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s got %d want %d", op, w.Code, status)
		}
		var out M
		if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		if cs := w.Result().Cookies(); len(cs) > 0 && cs[0].Value != "" {
			c = cs[0]
		}
		return out
	}
	setup := M{"token": x, "password": pass}
	call("password-token", setup, 200)
	call("password-token", setup, 400)
	login := M{"email": email, "password": pass}
	me := call("login", login, 200)
	call("me", nil, 200)
	call("logout", M{}, 403)
	csrf = me["csrfToken"].(string)
	secret := call("mfa/setup", M{"password": pass}, 200)["secret"].(string)
	s, e := base32.StdEncoding.DecodeString(secret)
	if e != nil {
		t.Fatal(e)
	}
	code := totp(s, time.Now().Unix()/30)
	codes := call("mfa/enable", M{"code": code}, 200)["recoveryCodes"].([]any)
	call("logout", M{}, 200)
	call("me", nil, 401)
	ch := call("login", login, 200)["challenge"]
	call("mfa/verify", M{"challenge": ch, "code": code}, 401)
	call("mfa/verify", M{"challenge": ch, "code": codes[0]}, 200)
	call("mfa/verify", M{"challenge": ch, "code": codes[1]}, 401)
	ch = call("login", login, 200)["challenge"]
	call("mfa/verify", M{"challenge": ch, "code": codes[0]}, 401)
}
