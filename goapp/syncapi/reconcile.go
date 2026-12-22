package syncapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"strings"
	"time"
)

func iso(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }
func Freshness(ctx context.Context, p *pgxpool.Pool) (object, error) {
	out := object{"lastBatchAt": nil, "lastReconciliation": nil, "acceptedThroughSeq": 0, "initialSyncComplete": false}
	state := func(status, detail string) (object, error) {
		out["status"] = status
		out["detail"] = detail
		return out, nil
	}
	var n, snap int64
	var last, checked *time.Time
	var matched, active, issues bool
	var seq int64
	err := p.QueryRow(ctx, `select accepted_through_seq,snapshot_through_seq,last_batch_at,
exists(select from sync_devices where status='active'),exists(select from sync_integrity_issues),
checked_at,coalesce(matched,true),coalesce(through_seq,0)
from sync_installation left join (select * from sync_reconciliations order by id desc limit 1) r on true`).Scan(&n, &snap, &last, &active, &issues, &checked, &matched, &seq)
	if errors.Is(err, pgx.ErrNoRows) {
		return state("not_enrolled", "No checkout computer has been paired. No business data is in the cloud.")
	}
	if err != nil {
		return nil, err
	}
	complete := snap > 0 && n >= snap
	out["acceptedThroughSeq"] = n
	out["initialSyncComplete"] = complete
	if last != nil {
		out["lastBatchAt"] = iso(*last)
	}
	if checked != nil {
		out["lastReconciliation"] = object{"checkedAt": iso(*checked), "matched": matched, "throughSeq": seq}
	}
	switch {
	case issues || !matched:
		return state("inconsistent", "Cloud data failed a consistency check. Do not rely on it until investigated.")
	case !active:
		return state("revoked", "The checkout computer was disconnected. Cloud data stops at the last batch.")
	case !complete || last == nil:
		return state("stale", "Initial upload of existing records is still in progress. Totals are incomplete.")
	case time.Since(*last) > 30*time.Minute:
		return state("stale", fmt.Sprintf("No data received for %.0f minutes. The checkout computer may be offline or closed; newer sales may exist.", time.Since(*last).Minutes()))
	default:
		return state("receiving", "Receiving data from the checkout computer.")
	}
}

func reconcile(ctx context.Context, p *pgxpool.Pool, d device, b []byte) (any, error) {
	var in struct {
		InstallationID string
		ThroughSeq     *int64
		Summary        object
	}
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.UseNumber()
	if !json.Valid(b) || dec.Decode(&in) != nil || in.ThroughSeq == nil || *in.ThroughSeq < 0 || in.Summary == nil || !idPattern.MatchString(in.InstallationID) {
		return nil, invalid
	}
	for _, v := range in.Summary {
		switch v.(type) {
		case json.Number, string:
		default:
			return nil, invalid
		}
	}
	if in.InstallationID != d.installation {
		return nil, mismatch
	}
	diff := []object{}
	problems := []string{}
	seq := *in.ThroughSeq
	var checked time.Time
	var matched bool
	err := pgx.BeginTxFunc(ctx, p, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		var n int64
		if err := tx.QueryRow(ctx, "select accepted_through_seq from sync_installation where installation_id=$1", d.installation).Scan(&n); err != nil {
			return err
		}
		if seq != n {
			return fault{409, "sequence_gap", fmt.Sprintf("The cloud holds events up to %d; the desktop compared up to %d. Sync first, then compare.", n, seq), n + 1}
		}
		summary := object{}
		if err := snapshot(ctx, tx, d.installation, summary, &problems); err != nil {
			return err
		}
		for _, metric := range contracts.Metrics {
			value := summary[metric]
			if canonical(in.Summary[metric]) != canonical(value) {
				diff = append(diff, object{"metric": metric, "local": in.Summary[metric], "cloud": value})
			}
		}
		matched = len(diff) == 0 && len(problems) == 0
		return tx.QueryRow(ctx, "insert into sync_reconciliations(device_id,through_seq,matched,differences,cloud_problems) values($1,$2,$3,$4,$5) returning checked_at", d.id, seq, matched, diff, problems).Scan(&checked)
	})
	return object{"matched": matched, "throughSeq": seq, "differences": diff, "cloudProblems": problems, "checkedAt": iso(checked)}, err
}

// snapshot collects both sets of checks in the caller's repeatable-read transaction.
func snapshot(ctx context.Context, tx pgx.Tx, id string, summary object, out *[]string) error {
	problems := *out
	for _, metric := range contracts.Metrics {
		var value any
		if metric == "stock.batch_balances_digest" {
			h := sha256.New()
			rows, err := tx.Query(ctx, `select (batch_id||':'||quantity_base) collate "C" as line from store_batch_balances where quantity_base<>0 order by 1`)
			if err != nil {
				return err
			}
			first := true
			for rows.Next() {
				var line string
				if err = rows.Scan(&line); err != nil {
					rows.Close()
					return err
				}
				if !first {
					h.Write([]byte{'\n'})
				}
				first = false
				h.Write([]byte(line))
			}
			if err = rows.Err(); err != nil {
				return err
			}
			value = fmt.Sprintf("%x", h.Sum(nil))
		} else {
			var v int64
			if err := tx.QueryRow(ctx, contracts.Sums[metric]).Scan(&v); err != nil {
				return err
			}
			value = v
		}
		summary[metric] = value
	}
	for _, q := range contracts.Problems {
		var args []any
		if strings.Contains(q.SQL, "$1") {
			args = append(args, id)
		}
		rows, err := tx.Query(ctx, q.SQL, args...)
		if err != nil {
			return err
		}
		for rows.Next() {
			v, err := rows.Values()
			if err != nil {
				rows.Close()
				return err
			}
			if len(args) > 0 {
				v = []any{v[2], v[1]}
			}
			problems = append(problems, fmt.Sprintf(q.Fmt, v...))
		}
		if err = rows.Err(); err != nil {
			return err
		}
	}

	*out = problems
	return nil
}
