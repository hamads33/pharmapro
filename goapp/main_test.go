package main

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http/httptest"
	"os"
	"pharmapro/goapp/auth"
	"testing"
)

func TestMux(t *testing.T) {
	h := routes(auth.New(nil, "a", "b", "https://pharmacy.test"))
	for _, path := range []string{"/login", "/set-password", "/assets/htmx.min.js", "/assets/account.css"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 || w.Body.Len() == 0 || w.Header().Get("X-Frame-Options") != "DENY" {
			t.Fatal(path, w.Code)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/owner/v1/auth/login", nil))
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
}
func TestMigrations(t *testing.T) {
	dsn := os.Getenv("PP_EMPTY_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable postgres")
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
	for range 2 {
		if e = migrate(ctx, p); e != nil {
			t.Fatal(e)
		}
	}
	if e = command(ctx, p, []string{"owner-invite", "fixture@example.test", "Test"}); e != nil {
		t.Fatal(e)
	}
	h := routes(auth.New(p, "test", "key", "https://pharmacy.test"))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/health", nil))
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
}
