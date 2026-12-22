package main

import (
	"context"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var kidPattern = regexp.MustCompile("^[A-Za-z0-9_-]{4,64}$")

func readKey(path string) (ed25519.PrivateKey, error) {
	fi, e := os.Stat(path)
	if e != nil || !fi.Mode().IsRegular() || fi.Mode().Perm()&0077 != 0 {
		return nil, errors.New("private signing key file with mode 0600 required")
	}
	data, e := os.ReadFile(path)
	if e != nil {
		return nil, errors.New("cannot read key")
	}
	block, _ := pem.Decode(data)
	if block == nil {
		return nil, errors.New("invalid key PEM")
	}
	raw, e := x509.ParsePKCS8PrivateKey(block.Bytes)
	key, ok := raw.(ed25519.PrivateKey)
	if e != nil || !ok {
		return nil, errors.New("invalid Ed25519 PKCS8 key")
	}
	return key, nil
}
func keygen(path string) (string, error) {
	pub, key, e := ed25519.GenerateKey(nil)
	if e != nil {
		return "", e
	}
	der, e := x509.MarshalPKCS8PrivateKey(key)
	if e != nil {
		return "", e
	}
	f, e := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if e != nil {
		return "", e
	}
	err := pem.Encode(f, &pem.Block{Type: "PRIVATE KEY", Bytes: der})
	if e = f.Close(); e != nil {
		return "", e
	}
	return b64.EncodeToString(pub), err
}
func migrate(ctx context.Context, c *pgx.Conn, dir string) error {
	if dir == "" {
		base, e := os.Getwd()
		if e != nil {
			return e
		}
		for i := 0; i < 8; i++ {
			candidate := filepath.Join(base, "database", "license", "migrations")
			if info, e := os.Stat(candidate); e == nil && info.IsDir() {
				dir = candidate
				break
			}
			base = filepath.Dir(base)
		}
	}
	entries, e := os.ReadDir(dir)
	if e != nil {
		return e
	}
	type migration struct{ name, sql, checksum string }
	var migrations []migration
	pattern := regexp.MustCompile("^([0-9]{4})_([a-z0-9_]+)[.]sql$")
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".sql") {
			continue
		}
		match := pattern.FindStringSubmatch(name)
		if match == nil {
			return errors.New("invalid migration filename")
		}
		n, _ := strconv.Atoi(match[1])
		if n != len(migrations)+1 {
			return errors.New("nonconsecutive migration")
		}
		raw, e := os.ReadFile(filepath.Join(dir, name))
		if e != nil {
			return e
		}
		migrations = append(migrations, migration{match[2], string(raw), hex.EncodeToString(sum(string(raw)))})
	}
	if len(migrations) == 0 {
		return errors.New("no license migrations found")
	}
	if _, e = c.Exec(ctx, "SELECT pg_advisory_lock(4172026005)"); e != nil {
		return e
	}
	defer c.Exec(ctx, "SELECT pg_advisory_unlock(4172026005)")
	if _, e = c.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY,name text NOT NULL,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`); e != nil {
		return e
	}
	rows, e := c.Query(ctx, "SELECT version,name,checksum FROM schema_migrations ORDER BY version")
	if e != nil {
		return e
	}
	defer rows.Close()
	applied := 0
	for rows.Next() {
		var version int
		var name, hash string
		if e = rows.Scan(&version, &name, &hash); e != nil {
			return e
		}
		if version != applied+1 || version > len(migrations) || hash != migrations[applied].checksum || name != migrations[applied].name {
			return errors.New("unknown or modified migration")
		}
		applied++
	}
	if rows.Err() != nil {
		return rows.Err()
	}
	for i := applied; i < len(migrations); i++ {
		m := migrations[i]
		e = pgx.BeginFunc(ctx, c, func(tx pgx.Tx) error {
			if _, e := tx.Exec(ctx, m.sql); e != nil {
				return e
			}
			_, e := tx.Exec(ctx, "INSERT INTO schema_migrations(version,name,checksum) VALUES($1,$2,$3)", i+1, m.name, m.checksum)
			return e
		})
		if e != nil {
			return e
		}
	}
	fmt.Printf("Licensing schema v%d -> v%d. Apply database/license/roles.sql for runtime permissions.\n", applied, len(migrations))
	return nil
}
func operator(ctx context.Context, args []string) error {
	cmd := args[0]
	args = args[1:]
	counts := map[string]int{"keygen": 2, "register-key": 2, "activate-key": 1, "retire-key": 1, "trusted-keys": 0, "bootstrap-super-admin": 2, "create-admin": 3, "reset-password": 1, "reset-mfa": 2, "disable-admin": 1, "purge": 0, "migrate": 0}
	n, ok := counts[cmd]
	if !ok || n != len(args) {
		return bad
	}
	for _, arg := range args {
		if strings.TrimSpace(arg) == "" {
			return bad
		}
	}
	if (cmd == "keygen" || strings.HasSuffix(cmd, "-key")) && !kidPattern.MatchString(args[0]) {
		return bad
	}
	if cmd == "keygen" {
		pub, e := keygen(args[1])
		if e != nil {
			return e
		}
		fmt.Printf("kid: %s\npublic key: %s\n", args[0], pub)
		return nil
	}
	dsn := os.Getenv("LICENSE_DATABASE_URL")
	if dsn == "" {
		return errors.New("missing licensing DSN")
	}
	c, e := pgx.Connect(ctx, dsn)
	if e != nil {
		return errors.New("licensing database unavailable")
	}
	defer c.Close(ctx)
	if cmd == "migrate" {
		return migrate(ctx, c, os.Getenv("LICENSE_MIGRATIONS_DIR"))
	}
	tx, e := c.Begin(ctx)
	if e != nil {
		return e
	}
	defer tx.Rollback(ctx)
	var result any = object{"ok": true}
	var id, action string
	details := object{}
	switch cmd {
	case "trusted-keys":
		rows, e := tx.Query(ctx, "SELECT kid,public_key FROM signing_keys WHERE status<>'retired' ORDER BY created_at")
		if e != nil {
			return e
		}
		keys := map[string]string{}
		for rows.Next() {
			var kid, pub string
			if e = rows.Scan(&kid, &pub); e != nil {
				return e
			}
			keys[kid] = pub
		}
		if rows.Err() != nil {
			return rows.Err()
		}
		result = keys
	case "register-key", "activate-key", "retire-key":
		kid := args[0]
		details["kid"] = kid
		if _, e = tx.Exec(ctx, "LOCK TABLE signing_keys IN SHARE ROW EXCLUSIVE MODE"); e != nil {
			return e
		}
		switch cmd {
		case "register-key":
			priv, e := readKey(args[1])
			if e != nil {
				return e
			}
			pub := b64.EncodeToString(priv.Public().(ed25519.PublicKey))
			if _, e = tx.Exec(ctx, "INSERT INTO signing_keys(kid,public_key,status) VALUES($1,$2,'retiring')", kid, pub); e != nil {
				return e
			}
			action = "signing_key.registered"
			details["publicKey"] = pub
		case "activate-key":
			if _, e = tx.Exec(ctx, "UPDATE signing_keys SET status='retiring' WHERE status='active' AND kid<>$1", kid); e != nil {
				return e
			}
			tag, e := tx.Exec(ctx, "UPDATE signing_keys SET status='active',activated_at=now() WHERE kid=$1 AND status<>'retired'", kid)
			if e != nil || tag.RowsAffected() != 1 {
				return errors.New("unknown or retired key")
			}
			action = "signing_key.activated"
		case "retire-key":
			tag, e := tx.Exec(ctx, "UPDATE signing_keys SET status='retired',retired_at=now() WHERE kid=$1 AND status='retiring'", kid)
			if e != nil || tag.RowsAffected() != 1 {
				return errors.New("only retiring keys can be retired")
			}
			action = "signing_key.retired"
		}
	case "purge":
		a, e := tx.Exec(ctx, "UPDATE license_audit SET ip_hash=NULL WHERE at<now()-interval '90 days' AND ip_hash IS NOT NULL")
		if e != nil {
			return e
		}
		b, e := tx.Exec(ctx, "DELETE FROM activation_requests WHERE outcome='refused' AND created_at<now()-interval '180 days'")
		if e != nil {
			return e
		}
		if _, e = tx.Exec(ctx, "DELETE FROM api_attempt_limits WHERE until<now()-interval '1 day'"); e != nil {
			return e
		}
		result = object{"auditAddressesCleared": a.RowsAffected(), "refusedRequestsDeleted": b.RowsAffected()}
	case "create-admin", "bootstrap-super-admin", "reset-password", "reset-mfa", "disable-admin":
		email := strings.ToLower(strings.TrimSpace(args[0]))
		purpose := "setup"
		if cmd == "create-admin" || cmd == "bootstrap-super-admin" {
			role := "super_admin"
			if cmd == "bootstrap-super-admin" {
				if _, e = tx.Exec(ctx, "LOCK TABLE vendor_admins IN SHARE ROW EXCLUSIVE MODE"); e != nil {
					return e
				}
				var exists bool
				if e = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM vendor_admins WHERE role='super_admin')").Scan(&exists); e != nil || exists {
					return errors.New("already bootstrapped")
				}
			} else {
				role = args[2]
				if roleLabels[role] == "" {
					return bad
				}
			}
			if e = tx.QueryRow(ctx, "INSERT INTO vendor_admins(email,display_name,role) VALUES($1,$2,$3) RETURNING id::text", email, args[1], role).Scan(&id); e != nil {
				return e
			}
			details = object{"email": email, "role": role}
			action = "vendor.admin.created"
			if cmd == "bootstrap-super-admin" {
				if _, e = tx.Exec(ctx, "INSERT INTO license_audit(actor,admin_id,action,details) VALUES('system',$1,'vendor.bootstrap',$2)", id, details); e != nil {
					return e
				}
			}
		} else {
			purpose = "reset"
			if e = tx.QueryRow(ctx, "SELECT id::text FROM vendor_admins WHERE email=$1 FOR UPDATE", email).Scan(&id); e != nil {
				return e
			}
		}
		if cmd == "reset-mfa" || cmd == "disable-admin" {
			if cmd == "reset-mfa" {
				action = "vendor.mfa.reset"
				details["reason"] = args[1]
				_, e = tx.Exec(ctx, "UPDATE vendor_admins SET mfa_secret=NULL,mfa_enabled_at=NULL,mfa_pending_secret=NULL,mfa_pending_until=NULL,mfa_last_step=0 WHERE id=$1", id)
			} else {
				action = "vendor.admin.disabled"
				_, e = tx.Exec(ctx, "UPDATE vendor_admins SET status='disabled' WHERE id=$1", id)
			}
			if e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, "UPDATE vendor_sessions SET revoked_at=now() WHERE admin_id=$1 AND revoked_at IS NULL", id); e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, "UPDATE vendor_mfa_challenges SET used_at=now() WHERE admin_id=$1 AND used_at IS NULL", id); e != nil {
				return e
			}
		} else {
			value := token()
			if _, e = tx.Exec(ctx, "INSERT INTO vendor_tokens(token_hash,admin_id,purpose,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')", sum(value), id, purpose); e != nil {
				return e
			}
			result = object{"oneTimeToken": value, "validMinutes": 30}
		}
	}
	if action != "" {
		if _, e = tx.Exec(ctx, "INSERT INTO license_audit(actor,admin_id,action,details) VALUES('system',NULLIF($1,'')::uuid,$2,$3)", id, action, details); e != nil {
			return e
		}
	}
	if e = tx.Commit(ctx); e != nil {
		return e
	}
	return json.NewEncoder(os.Stdout).Encode(result)
}
