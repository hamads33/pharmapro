package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"pharmapro/goapp/assets"
	"pharmapro/goapp/auth"
	"pharmapro/goapp/owner"
	"pharmapro/goapp/support"
	"pharmapro/goapp/syncapi"
	"syscall"
	"time"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}
func run(ctx context.Context) error {
	dsn := os.Getenv("DATABASE_URL")

	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil || dsn == "" {
		return errors.New("invalid DATABASE_URL")
	}
	cfg.MaxConns = 4
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = time.Minute
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	p, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		return errors.New("pool configuration failed")
	}
	defer p.Close()
	if len(os.Args) > 1 {
		return command(ctx, p, os.Args[1:])
	}
	secret, key, origin := os.Getenv("OWNER_SESSION_SECRET"), os.Getenv("OWNER_MFA_KEY"), os.Getenv("PUBLIC_ORIGIN")
	u, err := url.Parse(origin)
	if len(secret) < 32 || len(key) < 32 || key == secret || err != nil || u.Host == "" || u.Path != "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" {
		return errors.New("set distinct owner secrets and PUBLIC_ORIGIN")
	}
	a := auth.New(p, secret, key, origin)
	a.Cashier = os.Getenv("OWNER_CASHIER_REPORTS") == "1"
	a.Required = os.Getenv("OWNER_MFA_REQUIRED") != "0"
	a.Secure = os.Getenv("OWNER_COOKIE_SECURE") != "0"
	if (!a.Required || !a.Secure || u.Scheme != "https") && os.Getenv("NODE_ENV") != "test" {
		return errors.New("HTTPS, secure cookies and MFA required outside tests")
	}
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = "127.0.0.1:3000"
	}
	s := &http.Server{Addr: addr, Handler: routes(a), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 45 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16384}
	done := make(chan error, 1)
	go func() { done <- s.ListenAndServe() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		c, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		return s.Shutdown(c)
	}
}
func routes(a *auth.Server) http.Handler {
	p := a.Pool
	start := time.Now()
	m := http.NewServeMux()
	assets.Register(m)
	a.Register(m)
	support.Register(m, p, a.SupportIdentity)
	m.HandleFunc("GET /health/live", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(auth.M{"status": "alive"})
	})
	owner.Register(m, p, a.Guard)
	syncapi.Register(m, p, a.Guard)
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		c, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		ts := time.Now()
		var ver int
		err := p.QueryRow(c, "SELECT coalesce(max(version),0) FROM schema_migrations").Scan(&ver)
		db := auth.M{"status": "up", "schemaVersion": ver, "latencyMs": time.Since(ts).Milliseconds()}
		status := "ok"
		code := 200
		var sync any = auth.M{"status": "not_configured", "detail": "The cloud database is not available or not migrated"}
		if err != nil {
			db["status"] = "down"
			status = "degraded"
			code = 503
		} else if ver >= 2 {
			if v, e := syncapi.Freshness(c, p); e == nil {
				sync = v
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(auth.M{"service": "pharmapro-api", "version": "0.1.0", "status": status, "time": time.Now().UTC().Truncate(time.Millisecond), "uptimeSeconds": int(time.Since(start).Round(time.Second) / time.Second), "checks": auth.M{"database": db, "sync": sync}})
	})
	trust := os.Getenv("TRUST_PROXY") == "1"
	active := make(chan struct{}, 32)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if trust && !proxyIdentity(r) {
			http.Error(w, "Invalid proxy", 400)
			return
		}
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-site")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
		if a.Secure {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		if r.Header.Get("Origin") == a.Origin {
			h.Set("Access-Control-Allow-Origin", a.Origin)
			h.Set("Access-Control-Allow-Credentials", "true")
			h.Set("Access-Control-Allow-Headers", "content-type,x-csrf-token,x-requested-with")
			h.Set("Access-Control-Allow-Methods", "GET,POST")
			h.Add("Vary", "Origin")
			if r.Method == "OPTIONS" {
				w.WriteHeader(204)
				return
			}
		}
		select {
		case active <- struct{}{}:
			defer func() { <-active }()
		default:
			h.Set("Retry-After", "2")
			http.Error(w, "Busy", 503)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 35*time.Second)
		defer cancel()
		m.ServeHTTP(w, r.WithContext(ctx))
	})
}
func printResult(v any, err error) error {
	if err == nil {
		b, e := json.Marshal(v)
		if e != nil {
			return e
		}
		fmt.Println(string(b))
	}
	return err
}
