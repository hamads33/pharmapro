package main

import (
	"context"
	"crypto/ed25519"

	"encoding/json"

	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"log"
	"net/http"
	"os"
	"os/signal"

	"strings"
	"syscall"
	"time"
)

type object map[string]any
type server struct {
	db    *pgxpool.Pool
	kid   string
	key   ed25519.PrivateKey
	ipKey []byte
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if len(os.Args) > 1 {
		if err := operator(ctx, os.Args[1:]); err != nil {
			log.Fatal("Licensing command failed. Verify arguments, files, permissions and database state.")
		}
		return
	}
	dsn := os.Getenv("LICENSE_DATABASE_URL")
	secret := os.Getenv("LICENSE_SESSION_SECRET")
	kid := os.Getenv("LICENSE_SIGNING_KID")
	if dsn == "" || len(secret) < 32 || !kidPattern.MatchString(kid) {
		log.Fatal("Missing licensing configuration")
	}
	path := os.Getenv("LICENSE_SIGNING_KEY_FILE")
	key, e := readKey(path)
	if e != nil {
		log.Fatal(e)
	}
	config, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		log.Fatal("Invalid licensing DSN")
	}
	config.MaxConns = 3
	config.MinConns = 0
	db, e := pgxpool.NewWithConfig(ctx, config)
	if e != nil {
		log.Fatal("Cannot configure licensing pool")
	}
	defer db.Close()
	s := server{db, kid, key, []byte("ip:" + secret)}
	mux := http.NewServeMux()
	s.portal(mux)
	mfaKey := os.Getenv("LICENSE_MFA_KEY")
	origins := os.Getenv("LICENSE_ADMIN_ORIGINS")
	if len(mfaKey) < 32 || origins == "" {
		log.Fatal("Missing vendor MFA key or allowed origins")
	}
	release := releaseService{kid: os.Getenv("LICENSE_RELEASE_KID"), client: artifactClient()}
	if file := os.Getenv("LICENSE_RELEASE_KEY_FILE"); file != "" || release.kid != "" {
		release.key, e = readKey(file)
		if e != nil || !kidPattern.MatchString(release.kid) || release.kid == kid || release.key.Equal(key) {
			log.Fatal("Invalid or non-independent release key")
		}
	}
	vendorAuth{s, secret, vendorCipher(mfaKey), strings.Split(origins, ","), release}.register(mux)
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /updates/v1/manifest/{channel}", s.manifest)
	mux.HandleFunc("POST /license/v1/refresh", s.refresh)
	mux.HandleFunc("POST /license/v1/activate", s.activate)
	mux.HandleFunc("POST /license/v1/transfer-request", s.activate)
	addr := os.Getenv("HOST")
	if addr == "" {
		addr = "127.0.0.1"
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "4100"
	}
	standard := http.TimeoutHandler(mux, 8*time.Second, "")
	slow := http.TimeoutHandler(mux, 910*time.Second, "")
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" && (strings.HasPrefix(r.URL.Path, "/vendor/v1/releases/") || strings.HasPrefix(r.URL.Path, "/vendor/releases/")) && (strings.HasSuffix(r.URL.Path, "/verify") || strings.HasSuffix(r.URL.Path, "/publish")) {
			if http.NewResponseController(w).SetWriteDeadline(time.Now().Add(915*time.Second)) != nil {
				unavailable(w)
				return
			}
			slow.ServeHTTP(w, r)
			return
		}
		standard.ServeHTTP(w, r)
	})
	httpServer := http.Server{Addr: addr + ":" + port, Handler: handler, ReadTimeout: 5 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}
	go func() {
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdown); err != nil {
		log.Print("Shutdown timed out")
	}
}

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func reject(w http.ResponseWriter, status int, code, msg string) {
	send(w, status, object{"error": code, "message": msg})
}
func unavailable(w http.ResponseWriter) {
	reject(w, 503, "unavailable", "The licensing service is temporarily unavailable. Your licence keeps working; try again later.")
}
func (s server) health(w http.ResponseWriter, r *http.Request) {
	status, db, code := "ok", "ok", 200
	if s.db.Ping(r.Context()) != nil {
		status, db, code = "degraded", "down", 503
	}
	send(w, code, object{"status": status, "version": "0.1.0", "database": db, "signingKey": len(s.key) > 0})
}
func (s server) manifest(w http.ResponseWriter, r *http.Request) {
	channel := r.PathValue("channel")
	switch channel {
	case "stable", "internal", "pilot":
	default:
		reject(w, 404, "not_found", "Unknown channel.")
		return
	}
	var out json.RawMessage
	err := s.db.QueryRow(r.Context(), `SELECT signed_manifest FROM releases WHERE channel=$1 AND status<>'draft' ORDER BY sequence DESC LIMIT 1`, channel).Scan(&out)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (len(out) == 0 || string(out) == "null") {
		reject(w, 404, "not_found", "No release on this channel.")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	send(w, 200, out)
}
