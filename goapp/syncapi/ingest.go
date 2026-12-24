package syncapi

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"

	"slices"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:generate node generate.mjs
//go:embed contracts.json
var schema []byte

type spec struct {
	Name, Key        string
	Mutable, Deletes bool
	Columns          map[string]string
	names            []string
	insert           string
}

var contracts struct {
	Tables              map[string]*spec
	Metrics             []string
	LocalAudit, AppMeta []string
	Sums                map[string]string
	Problems            []struct{ SQL, Fmt string }
}

func quote(s string) string { return pgx.Identifier{s}.Sanitize() }
func init() {
	if err := json.Unmarshal(schema, &contracts); err != nil {
		panic(err)
	}
	for _, s := range contracts.Tables {
		for k := range s.Columns {
			s.names = append(s.names, k)
		}
		sort.Strings(s.names)
		var cols, params, updates []string
		for i, k := range s.names {
			q := quote(k)
			cols = append(cols, q)
			params = append(params, fmt.Sprintf("$%d", i+1))
			updates = append(updates, q+"=excluded."+q)
		}
		s.insert = fmt.Sprintf("insert into %s as t (%s,_seq) values (%s,$%d) on conflict (%s) do ", quote("store_"+s.Name), strings.Join(cols, ","), strings.Join(params, ","), len(params)+1, quote(s.Key))
		if s.Mutable {
			s.insert += "update set " + strings.Join(updates, ",") + ",_seq=excluded._seq,_synced_at=now() where t._seq<excluded._seq"
		} else {
			s.insert += "nothing"
		}
	}
}

type event struct {
	Seq       int64           `json:"seq"`
	EventID   string          `json:"eventId"`
	Table     string          `json:"table"`
	Op        string          `json:"op"`
	Key       string          `json:"key"`
	Origin    string          `json:"origin"`
	CreatedAt *string         `json:"createdAt"`
	Data      json.RawMessage `json:"data"`
	row       object
}

func (e *event) valid() bool {
	return e.Seq >= 1 && e.Seq <= maxSafeInteger && idPattern.MatchString(e.EventID) && e.Table != "" && size(e.Table) <= 64 && e.Key != "" && size(e.Key) <= 200 && (e.Origin == "live" || e.Origin == "snapshot") && (e.Op == "insert" || e.Op == "upsert" || e.Op == "delete") && e.CreatedAt != nil && size(*e.CreatedAt) <= 40 && len(e.Data) > 0 && (e.Data[0] == '{' || bytes.Equal(e.Data, []byte("null")))
}

// JSON.stringify leaves HTML characters and Unicode line separators unescaped.
func canonical(v any) string {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		panic(err)
	}
	s := strings.TrimSuffix(b.String(), "\n")
	if !strings.Contains(s, `\u202`) {
		return s
	}
	var out strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			if strings.HasPrefix(s[i:], `\u2028`) {
				out.WriteRune(0x2028)
				i += 5
				continue
			}
			if strings.HasPrefix(s[i:], `\u2029`) {
				out.WriteRune(0x2029)
				i += 5
				continue
			}
			out.WriteByte('\\')
			i++
		}
		out.WriteByte(s[i])
	}
	return out.String()
}
func (e *event) hash() string {
	return fmt.Sprintf("%x", digest(canonical(object{"eventId": e.EventID, "table": e.Table, "op": e.Op, "key": e.Key, "data": e.row, "origin": e.Origin, "createdAt": *e.CreatedAt})))
}
func (e *event) validate() string {
	s := contracts.Tables[e.Table]
	if s == nil {
		return "table is not synchronized"
	}
	if s.Mutable == (e.Op == "insert") || e.Op == "delete" && !s.Deletes {
		return "operation is not permitted on " + s.Name
	}
	deleted := bytes.Equal(e.Data, []byte("null"))
	if deleted != (e.Op == "delete") {
		return "data must be null exactly for deletes"
	}
	if deleted {
		return ""
	}
	if reason := e.decodeRow(s); reason != "" {
		return reason
	}
	// Enforce the same local-only filters as the SQLite journal triggers.
	if s.Name == "audit_log" && slices.Contains(contracts.LocalAudit, e.row["action"].(string)) {
		return "this audit action must stay on the checkout computer"
	}
	if s.Name == "app_meta" && !slices.Contains(contracts.AppMeta, e.Key) {
		return "this setting must stay on the checkout computer"
	}
	if size(canonical(e.row)) > 65536 {
		return "event larger than 65536 bytes"
	}
	if fmt.Sprint(e.row[s.Key]) != e.Key {
		return "row key does not match the event key"
	}
	return ""
}

func ingest(ctx context.Context, p *pgxpool.Pool, d device, b []byte) (any, error) {
	var batch struct {
		InstallationID                         string
		LocalSchemaVersion, SnapshotThroughSeq *int64
		AppVersion                             *string
	}
	var protocol, version, rawEvents json.RawMessage
	if decodeFields(b, map[string]any{
		"protocol": &protocol, "specVersion": &version,
		"installationId": &batch.InstallationID, "appVersion": &batch.AppVersion,
		"snapshotThroughSeq": &batch.SnapshotThroughSeq, "localSchemaVersion": &batch.LocalSchemaVersion,
		"events": &rawEvents,
	}) != nil {
		return nil, invalid
	}
	// Version negotiation precedes event decoding even for unfamiliar future formats.
	numbers := 0
	for _, raw := range []json.RawMessage{protocol, version} {
		if len(raw) == 0 || raw[0] != '-' && (raw[0] < '0' || raw[0] > '9') {
			continue
		}
		numbers++
		if n, ok := integer(json.Number(raw)); !ok || n != 1 {
			return nil, fail(422, "unsupported_version", "This cloud service supports sync protocol 1, table spec 1. Update the server or the desktop.")
		}
	}
	if numbers != 2 || !idPattern.MatchString(batch.InstallationID) ||
		batch.LocalSchemaVersion == nil || *batch.LocalSchemaVersion < 0 || *batch.LocalSchemaVersion > 2147483647 ||
		batch.SnapshotThroughSeq == nil || *batch.SnapshotThroughSeq < 0 || *batch.SnapshotThroughSeq > maxSafeInteger ||
		batch.AppVersion == nil || size(*batch.AppVersion) > 40 {
		return nil, invalid
	}
	var events eventList
	if events.UnmarshalJSON(rawEvents) != nil || len(events) == 0 {
		return nil, invalid
	}
	first, last := events[0].Seq, events[len(events)-1].Seq
	for i := range events {
		if !events[i].valid() || events[i].Seq != first+int64(i) {
			return nil, invalid
		}
	}
	if batch.InstallationID != d.installation {
		return nil, mismatch
	}
	reject := func(e event, f fault) error {
		// Never persist unsupported fields (e.g. password hashes) in diagnostic JSON.
		if f.code == "rejected_event" {
			e.Data = nil
		}
		_, err := p.Exec(ctx, "insert into sync_rejected_events(device_id,seq,event_id,code,reason,event) values($1,$2,$3,$4,$5,$6)", d.id, e.Seq, e.EventID, f.code, f.msg, e)
		if err != nil {
			return err
		}
		return f
	}
	for i := range events {
		if reason := events[i].validate(); reason != "" {
			return nil, reject(events[i], fault{422, "rejected_event", reason, events[i].Seq})
		}
	}
	var accepted int64
	stored, duplicates := 0, 0
	var current event
	err := pgx.BeginFunc(ctx, p, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, "select accepted_through_seq from sync_installation where installation_id=$1 for update", d.installation).Scan(&accepted); err != nil {
			return err
		}
		if err := d.authorizeWrite(ctx, tx); err != nil {
			return err
		}
		if first > accepted+1 {
			return fault{409, "sequence_gap", fmt.Sprintf("The cloud expects event %d next.", accepted+1), accepted + 1}
		}
		// One indexed scan checks the whole duplicate prefix, bounded by 500 events.
		if first <= accepted {
			rows, err := tx.Query(ctx, "select seq,payload_hash from sync_events where installation_id=$1 and seq between $2 and $3 order by seq", d.installation, first, min(last, accepted))
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var seq int64
				var prev string
				if err := rows.Scan(&seq, &prev); err != nil {
					return err
				}
				current = events[duplicates]
				if seq != current.Seq || prev != current.hash() {
					return current.conflict()
				}
				duplicates++
			}
			if err := rows.Err(); err != nil {
				return err
			}
			if int64(duplicates) != min(last, accepted)-first+1 {
				current = events[duplicates]
				return current.conflict()
			}
		}
		for _, e := range events[duplicates:] {
			current = e
			hash := e.hash()
			var data any
			if e.row != nil {
				data = e.row
			}
			tag, err := tx.Exec(ctx, "insert into sync_events(installation_id,seq,event_id,table_name,op,row_key,data,origin,payload_hash,local_created_at,device_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict(event_id) do nothing", d.installation, e.Seq, e.EventID, e.Table, e.Op, e.Key, data, e.Origin, hash, *e.CreatedAt, d.id)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return e.conflict()
			}
			if err = e.project(ctx, tx); err != nil {
				return err
			}
			stored++
		}
		accepted = max(accepted, last)
		if _, err := tx.Exec(ctx, "update sync_installation set accepted_through_seq=$2,last_batch_at=now(),snapshot_through_seq=$3,local_schema_version=$4,app_version=$5 where installation_id=$1", d.installation, accepted, *batch.SnapshotThroughSeq, *batch.LocalSchemaVersion, *batch.AppVersion); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "insert into sync_batches(device_id,first_seq,last_seq,stored,duplicates) values($1,$2,$3,$4,$5)", d.id, first, last, stored, duplicates)
		return err
	})
	var f fault
	var dbErr *pgconn.PgError
	if errors.As(err, &f) && f.code == "event_conflict" {
		return nil, reject(current, f)
	}
	if errors.As(err, &dbErr) && (strings.HasPrefix(dbErr.Code, "22") || strings.HasPrefix(dbErr.Code, "23")) && current.Seq > 0 {
		return nil, reject(current, fault{422, "rejected_event", "Database rejected event: " + dbErr.Code, current.Seq})
	}
	return object{"acceptedThroughSeq": accepted, "stored": stored, "duplicates": duplicates}, err
}
func (e event) conflict() fault {
	return fault{409, "event_conflict", fmt.Sprintf("Event %d conflicts with stored data.", e.Seq), e.Seq}
}
func (e event) project(ctx context.Context, tx pgx.Tx) error {
	s := contracts.Tables[e.Table]
	table, key := quote("store_"+s.Name), quote(s.Key)
	if e.Op == "delete" {
		_, err := tx.Exec(ctx, "delete from "+table+" where "+key+"::text=$1 and _seq<$2", e.Key, e.Seq)
		return err
	}
	args := make([]any, 0, len(s.names)+1)
	for _, k := range s.names {
		args = append(args, e.row[k])
	}
	tag, err := tx.Exec(ctx, s.insert, append(args, e.Seq)...)
	if err != nil {
		return err
	}
	if !s.Mutable && tag.RowsAffected() == 0 {
		var same bool
		err = tx.QueryRow(ctx, "select (to_jsonb(t)-'_seq'-'_synced_at')=$2::jsonb from "+table+" t where "+key+"::text=$1", e.Key, e.row).Scan(&same)
		if err != nil {
			return err
		}
		if !same {
			return e.conflict()
		}
		return nil
	}
	if s.Name != "stock_movements" {
		return nil
	}
	m := e.row
	id := m["id"].(int64)
	batch := m["batch_id"].(string)
	var prev int64
	err = tx.QueryRow(ctx, "select last_movement_id from store_batch_balances where batch_id=$1 for update", batch).Scan(&prev)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	var issues []string
	if err == nil && id <= prev {
		issues = append(issues, fmt.Sprintf("movement %d arrived after movement %d of the same batch", id, prev))
	}
	var after int64
	err = tx.QueryRow(ctx, "insert into store_batch_balances as b(batch_id,product_id,quantity_base,movement_count,last_movement_id) values($1,$2,$3,1,$4) on conflict(batch_id) do update set quantity_base=b.quantity_base+excluded.quantity_base,movement_count=b.movement_count+1,last_movement_id=greatest(b.last_movement_id,$4) returning quantity_base", batch, m["product_id"], m["quantity_base"], id).Scan(&after)
	if err != nil {
		return err
	}
	if after != m["balance_after_base"] {
		issues = append(issues, fmt.Sprintf("batch %s: cloud balance %d but the desktop recorded %v", batch, after, m["balance_after_base"]))
	}
	if after < 0 {
		issues = append(issues, fmt.Sprintf("batch %s: balance below zero (%d)", batch, after))
	}
	for _, issue := range issues {
		if _, err = tx.Exec(ctx, "insert into sync_integrity_issues(seq,table_name,row_key,problem) values($1,'stock_movements',$2,$3)", e.Seq, e.Key, issue); err != nil {
			return err
		}
	}
	return nil
}
