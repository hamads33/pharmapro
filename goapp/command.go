package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"pharmapro/goapp/syncapi"
	"regexp"
	"strconv"
	"strings"
)

func migrate(ctx context.Context, p *pgxpool.Pool) error {
	lock := int64(4172026001)
	dir := os.Getenv("PG_MIGRATIONS_DIR")

	if dir == "" {
		dir = "../database/postgres/migrations"
	}
	files, e := filepath.Glob(filepath.Join(dir, "*.sql"))
	if e != nil || len(files) == 0 {
		return errors.New("missing migrations")
	}
	c, e := p.Acquire(ctx)
	if e != nil {
		return e
	}
	defer c.Release()
	if _, e = c.Exec(ctx, "SELECT pg_advisory_lock($1)", lock); e != nil {
		return e
	}
	defer c.Exec(ctx, "SELECT pg_advisory_unlock($1)", lock)
	if _, e = c.Exec(ctx, "CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY,name text NOT NULL,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())"); e != nil {
		return e
	}
	var max, count int
	if e = c.QueryRow(ctx, "SELECT coalesce(max(version),0),count(*) FROM schema_migrations").Scan(&max, &count); e != nil {
		return e
	}
	if max != count || max > len(files) {
		return errors.New("migration history mismatch")
	}
	pattern := regexp.MustCompile("^([0-9]{4})_([a-z0-9_]+)[.]sql$")
	for i, path := range files {
		m := pattern.FindStringSubmatch(filepath.Base(path))
		if m == nil {
			return errors.New("invalid migration filename")
		}
		v, _ := strconv.Atoi(m[1])
		if v != i+1 {
			return errors.New("migration gap")
		}
		sql, e := os.ReadFile(path)
		if e != nil {
			return e
		}
		sum := fmt.Sprintf("%x", sha256.Sum256(sql))
		if v <= max {
			var valid bool
			if e = c.QueryRow(ctx, "SELECT name=$2 AND checksum=$3 FROM schema_migrations WHERE version=$1", v, m[2], sum).Scan(&valid); e != nil || !valid {
				return fmt.Errorf("migration %d differs", v)
			}
			continue
		}
		e = pgx.BeginFunc(ctx, c, func(t pgx.Tx) error {
			if _, e := t.Exec(ctx, string(sql)); e != nil {
				return e
			}
			_, e := t.Exec(ctx, "INSERT INTO schema_migrations(version,name,checksum) VALUES($1,$2,$3)", v, m[2], sum)
			return e
		})
		if e != nil {
			return e
		}
	}
	return nil
}
func command(ctx context.Context, p *pgxpool.Pool, args []string) error {
	op := args[0]
	var query string
	switch op {

	case "migrate":
		return migrate(ctx, p)
	case "verify":
		report, e := syncapi.Verify(ctx, p)
		if e != nil {
			return e
		}
		if err := printResult(report, nil); err != nil {
			return err
		}
		if report["ok"] != true {
			return errors.New("cloud verification failed")
		}
		return nil
	case "status":
		return printResult(syncapi.Freshness(ctx, p))
	case "pair":
		return printResult(syncapi.CreatePairingCode(ctx, p))
	case "devices":
		query = "SELECT id,name,status,enrolled_at,revoked_at,rotated_at,last_seen_at FROM sync_devices ORDER BY enrolled_at"
	case "rejected":
		query = "SELECT id,received_at,seq,code,reason FROM sync_rejected_events ORDER BY id DESC LIMIT 50"
	}
	if query != "" {
		rows, e := p.Query(ctx, query)
		if e != nil {
			return e
		}
		return printResult(pgx.CollectRows(rows, pgx.RowToMap))
	}
	if len(args) < 2 {
		return errors.New("missing command argument")
	}
	if op == "revoke" {
		tag, e := p.Exec(ctx, "UPDATE sync_devices SET status='revoked', revoked_at=now(), pending_secret_hash=NULL WHERE status='active' AND ($1='active' OR id::text=$1)", args[1])
		return printResult(tag.RowsAffected(), e)
	}
	email := strings.ToLower(strings.TrimSpace(args[1]))
	detail := strings.TrimSpace(strings.Join(args[2:], " "))
	if (op == "owner-reset-mfa" || op == "owner-invite") && detail == "" {
		return errors.New("provide a display name or audited reset reason")
	}
	var token string
	e := pgx.BeginFunc(ctx, p, func(t pgx.Tx) error {
		var id string
		purpose := "reset"
		e := t.QueryRow(ctx, "SELECT id FROM owner_accounts WHERE email=$1 FOR UPDATE", email).Scan(&id)
		if errors.Is(e, pgx.ErrNoRows) && op == "owner-invite" {
			purpose = "setup"
			e = t.QueryRow(ctx, "INSERT INTO owner_accounts(id,email,display_name) VALUES(gen_random_uuid(),$1,$2) RETURNING id", email, detail).Scan(&id)
		}
		if e != nil {
			return e
		}
		switch op {
		case "owner-reset", "owner-invite":
			raw := make([]byte, 24)
			rand.Read(raw)
			token = base64.RawURLEncoding.EncodeToString(raw)
			sum := sha256.Sum256([]byte(token))
			_, e = t.Exec(ctx, "INSERT INTO owner_tokens(token_hash,account_id,purpose,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')", sum[:], id, purpose)
		case "owner-disable", "owner-reset-mfa":
			if op == "owner-disable" {
				_, e = t.Exec(ctx, "UPDATE owner_accounts SET status='disabled' WHERE id=$1", id)
			} else {
				_, e = t.Exec(ctx, "UPDATE owner_accounts SET mfa_enabled=false,mfa_totp_secret=NULL,mfa_pending_secret=NULL,mfa_pending_until=NULL,mfa_enabled_at=NULL,mfa_last_step=0 WHERE id=$1", id)
				if e == nil {
					_, e = t.Exec(ctx, "DELETE FROM owner_recovery_codes WHERE account_id=$1", id)
				}
			}
			if e == nil {
				_, e = t.Exec(ctx, "UPDATE owner_sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL", id)
			}
			if e == nil {
				_, e = t.Exec(ctx, "UPDATE owner_mfa_challenges SET used_at=now() WHERE account_id=$1 AND used_at IS NULL", id)
			}
		default:
			return errors.New("unknown command")
		}
		if e != nil {
			return e
		}
		_, e = t.Exec(ctx, "INSERT INTO owner_audit(account_id,action,detail) VALUES($1,$2,$3)", id, op, detail)
		return e
	})
	if e == nil && token != "" {
		fmt.Println("/#/set-password?token=" + token)
	}
	return e
}
