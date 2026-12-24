package syncapi

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCanonical(t *testing.T) {
	if got := canonical(object{"b": "<>&\u2028\\u2029", "a": 4}); got != "{\"a\":4,\"b\":\"<>&\u2028\\\\u2029\"}" {
		t.Fatal(got)
	}
}
func fixturePool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("SYNC_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := t.Context()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	schema := fmt.Sprintf("fixture_%x", random(12))
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	p, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	if _, err = p.Exec(ctx, "create schema "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := p.Exec(ctx, "drop schema "+schema+" cascade"); err != nil {
			t.Error(err)
		}
	})
	for _, file := range []string{"0001_foundation", "0002_sync", "0005_rate_limits"} {
		b, err := os.ReadFile("../../database/postgres/migrations/" + file + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = p.Exec(ctx, string(b)); err != nil {
			t.Fatal(err)
		}
	}
	return p
}

func TestSyncPostgres(t *testing.T) {
	ctx := t.Context()
	p := fixturePool(t)
	mux := http.NewServeMux()
	Register(mux, p, nil)
	token := ""
	call := func(name string, v any, want int) object {
		t.Helper()
		method := "POST"
		if v == nil {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/sync/v1/"+name, strings.NewReader(canonical(v)))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s: got %d want %d %s", name, w.Code, want, w.Body.String())
		}
		var out object
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	if call("status", nil, 200)["status"] != "not_enrolled" {
		t.Fatal("initial")
	}
	code, err := CreatePairingCode(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	id := strings.Repeat("a", 32)
	enroll := object{"installationId": id, "pairingCode": code, "deviceName": "fixture", "appVersion": "1"}
	token = call("enroll", enroll, 200)["token"].(string)
	call("enroll", enroll, 401)
	next := call("rotate", object{}, 200)["token"].(string)
	call("device", nil, 200)
	old := token
	token = next
	call("device", nil, 200)
	token = old
	call("device", nil, 401)
	token = next
	summary := object{}
	for metric := range contracts.Sums {
		summary[metric] = 0
	}
	summary["stock.batch_balances_digest"] = fmt.Sprintf("%x", digest(""))
	check := object{"installationId": id, "throughSeq": 0, "summary": summary}
	if result := call("reconcile", check, 200); result["matched"] != true {
		t.Fatal(result)
	}
	mk := func(n int, amount int) object {
		return object{"seq": n, "eventId": fmt.Sprintf("%032x", n), "table": "stock_movements", "op": "insert", "key": "1", "createdAt": "now", "origin": "live", "data": object{"id": 1, "batch_id": "b", "product_id": "p", "kind": "purchase", "quantity_base": amount, "balance_after_base": amount, "source_id": "s", "unit_id": "u", "unit_quantity": 1, "reason": nil, "user_id": "z", "occurred_at": "now"}}
	}
	batch := object{"protocol": 1, "specVersion": 1, "installationId": id, "appVersion": "1", "snapshotThroughSeq": 1, "localSchemaVersion": 1}
	batch["events"] = []object{mk(2, 5)}
	call("batches", batch, 409)
	batch["events"] = []object{mk(1, 5), mk(2, 6)}
	call("batches", batch, 409)
	if call("device", nil, 200)["acceptedThroughSeq"] != float64(0) {
		t.Fatal("partial commit")
	}
	batch["events"] = []object{mk(1, 5), mk(2, 5)}
	if call("batches", batch, 200)["stored"] != float64(2) {
		t.Fatal("stored")
	}
	if call("batches", batch, 200)["duplicates"] != float64(2) {
		t.Fatal("duplicate")
	}
	if call("status", nil, 200)["status"] != "receiving" {
		t.Fatal("freshness")
	}
	call("reconcile", check, 409)
	check["throughSeq"] = 2
	summary["stock_movements.count"] = 1
	summary["stock_movements.quantity_base"] = 5
	summary["stock.on_hand_base"] = 5
	summary["stock.batch_balances_digest"] = fmt.Sprintf("%x", digest("b:5"))
	if result := call("reconcile", check, 200); result["matched"] != true {
		t.Fatal(result)
	}
	report, err := Verify(ctx, p)
	if err != nil || report["ok"] != true || report["summary"].(object)["stock.on_hand_base"] != int64(5) {
		t.Fatal(report, err)
	}
	var count int
	if err = p.QueryRow(ctx, "select count(*) from sync_reconciliations").Scan(&count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
	if _, err = p.Exec(ctx, "update sync_installation set accepted_through_seq=3"); err != nil {
		t.Fatal(err)
	}
	report, err = Verify(ctx, p)
	if err != nil || report["ok"] != false || len(report["problems"].([]string)) == 0 {
		t.Fatal(report, err)
	}
	if _, err = p.Exec(ctx, "update sync_installation set accepted_through_seq=2"); err != nil {
		t.Fatal(err)
	}
	// Submit every remaining projection twice concurrently. Exactly one transaction stores the batch.
	all := []object{}
	for name, s := range contracts.Tables {
		if name == "stock_movements" {
			continue
		}
		row := object{}
		for k, t := range s.Columns {
			if strings.HasPrefix(t, "int") {
				row[k] = 1
			} else {
				row[k] = "fixture"
			}
		}
		if name == "app_meta" {
			row["key"] = "receipt_prefix"
		}
		e := mk(len(all)+3, 1)
		e["data"] = row
		e["table"] = name
		e["key"] = fmt.Sprint(row[s.Key])
		if s.Mutable {
			e["op"] = "upsert"
		}
		all = append(all, e)
	}
	batch["events"] = all
	ch := make(chan *httptest.ResponseRecorder, 2)
	for i := 0; i < 2; i++ {
		go func() {
			r := httptest.NewRequest("POST", "/sync/v1/batches", strings.NewReader(canonical(batch)))
			r.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			ch <- w
		}()
	}
	var stored, duplicates int
	for i := 0; i < 2; i++ {
		w := <-ch
		var result struct{ Stored, Duplicates int }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Errorf("concurrent batch: %s", w.Body.String())
		}
		stored += result.Stored
		duplicates += result.Duplicates
	}
	if stored != len(all) || duplicates != len(all) {
		t.Fatal(stored, duplicates)
	}
	check["throughSeq"] = 2 + len(all)
	if call("reconcile", check, 200)["matched"] != false {
		t.Fatal("stale summary")
	}
	if call("status", nil, 200)["status"] != "inconsistent" {
		t.Fatal("inconsistent")
	}
	if _, err = p.Exec(ctx, "update sync_devices set status='revoked',revoked_at=now()"); err != nil {
		t.Fatal(err)
	}
	call("device", nil, 403)
	for i := 0; i < 4; i++ {
		call("enroll", enroll, 401)
	}
	call("enroll", enroll, 429)
}
