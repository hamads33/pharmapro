package support

import (
	"context"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type executor interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

func audit(ctx context.Context, db executor, action, grant, account, operator, detail string) error {
	_, err := db.Exec(ctx, `INSERT INTO owner_support_audit(action,grant_id,account_id,operator_id,detail) VALUES($1,NULLIF($2,'')::uuid,NULLIF($3,'')::uuid,NULLIF($4,'')::uuid,$5)`, action, grant, account, operator, detail)
	return err
}
func (s server) list(ctx context.Context, account string) (object, error) {
	out := object{}
	err := pgx.BeginTxFunc(ctx, s.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		for name, sql := range map[string]string{
			"requests": `SELECT r.id,r.operator_id AS "operatorId",r.operator_name AS "operatorName",r.purpose,r.scopes,r.minutes,r.expires_at AS "expiresAt" FROM owner_support_access_requests r JOIN sync_installation i ON i.installation_id=r.installation_id WHERE r.customer_id=$1 AND r.expires_at>now() AND NOT EXISTS(SELECT 1 FROM owner_support_grants g WHERE g.request_id=r.id) ORDER BY r.created_at DESC LIMIT 100`,
			"grants":   `SELECT id,installation_id AS "installationId",operator_id AS "operatorId",scopes,purpose,created_at AS "startsAt",request_id AS "requestId", expires_at AS "expiresAt",revoked_at AS "revokedAt" FROM owner_support_grants WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`,
			"audit":    `SELECT at,action,grant_id AS "grantId",operator_id AS "operatorId",detail FROM owner_support_audit WHERE account_id=$1 OR account_id IS NULL ORDER BY id DESC LIMIT 100`,
		} {
			param := account
			if name == "requests" {
				param = s.customer
			}
			var xs []object
			if err := tx.QueryRow(ctx, "SELECT coalesce(json_agg(t),'[]'::json) FROM ("+sql+") t", param).Scan(&xs); err != nil {
				return err
			}
			out[name] = xs
		}
		return nil
	})
	return out, err
}
