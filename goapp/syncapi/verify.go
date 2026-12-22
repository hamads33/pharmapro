package syncapi

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Verify inspects the cloud or a restored backup. It never writes a reconciliation.
func Verify(ctx context.Context, p *pgxpool.Pool) (map[string]any, error) {
	installations := []object{}
	summary := object{}
	problems := []string{}
	err := pgx.BeginTxFunc(ctx, p, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `select i.installation_id,i.accepted_through_seq,i.last_batch_at,i.snapshot_through_seq,
count(e.seq),coalesce(max(e.seq),0)
from sync_installation i left join sync_events e on i.installation_id=e.installation_id
group by i.installation_id order by i.installation_id`)
		if err != nil {
			return err
		}
		defer rows.Close()
		var id string
		for rows.Next() {
			var accepted, snap, stored, highest int64
			var last *time.Time
			if err := rows.Scan(&id, &accepted, &last, &snap, &stored, &highest); err != nil {
				return err
			}
			if accepted != stored || accepted != highest {
				problems = append(problems, fmt.Sprintf("Installation %s: %d events stored (highest %d) but %d acknowledged", id, stored, highest, accepted))
			}
			inst := object{"installationId": id, "acceptedThroughSeq": accepted, "storedEvents": stored, "lastBatchAt": nil, "initialSyncComplete": accepted >= snap}
			if last != nil {
				inst["lastBatchAt"] = iso(*last)
			}
			installations = append(installations, inst)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		var orphan bool
		if err := tx.QueryRow(ctx, "select exists(select from sync_events e where not exists(select from sync_installation i where i.installation_id=e.installation_id))").Scan(&orphan); err != nil {
			return err
		}
		if orphan {
			problems = append(problems, "Event log contains records without an installation")
		}
		return snapshot(ctx, tx, id, summary, &problems)
	})
	if err != nil {
		return nil, err
	}
	return object{"ok": len(problems) == 0, "checkedAt": iso(time.Now()), "installations": installations, "summary": summary, "problems": problems}, nil
}
