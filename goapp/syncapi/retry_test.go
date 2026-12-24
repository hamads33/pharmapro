package syncapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const fixtureID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func enrolled(t *testing.T) (*pgxpool.Pool, device, string) {
	t.Helper()
	p := fixturePool(t)
	code, err := CreatePairingCode(t.Context(), p)
	if err != nil {
		t.Fatal(err)
	}
	reply, err := enroll(t.Context(), p, "127.0.0.1", []byte(canonical(object{
		"pairingCode": code, "installationId": fixtureID, "deviceName": "fixture", "appVersion": "1",
	})))
	if err != nil {
		t.Fatal(err)
	}
	token := reply.(object)["token"].(string)
	id, raw, _ := strings.Cut(token, ".")
	return p, device{id: id, installation: fixtureID, credential: digest(raw)}, token
}

func meta(n int, value string) object {
	return object{"seq": n, "eventId": fmt.Sprintf("%032x", n), "table": "app_meta", "op": "upsert",
		"key": "receipt_prefix", "origin": "live", "createdAt": "now", "data": object{"key": "receipt_prefix", "value": value, "updated_at": "now"}}
}

func payload(events ...object) []byte {
	return []byte(canonical(object{"installationId": fixtureID, "protocol": 1, "specVersion": 1,
		"localSchemaVersion": 1, "snapshotThroughSeq": 1, "appVersion": "1", "events": events}))
}

func requireFault(t *testing.T, err error, code string) {
	t.Helper()
	var f fault
	if !errors.As(err, &f) || f.code != code {
		t.Fatalf("expected %s, got %v", code, err)
	}
}

func TestBatchEnvelope(t *testing.T) {
	b := string(payload(meta(1, "A")))
	for _, v := range []struct{ old, new, code string }{
		{`"protocol":1`, `"protocol":2,"Protocol":1`, "unsupported_version"},
		{`"protocol":1`, `"protocol":1,"protocol":2`, "invalid_request"},
		{`"protocol":1`, `"Protocol":1`, "invalid_request"},
		{`"eventId":`, `"EventId":`, "invalid_request"},
		{`"seq":1`, `"seq":2,"seq":1`, "invalid_request"},
		{`"seq":1`, `"seq":9007199254740992`, "invalid_request"},
		{`"snapshotThroughSeq":1`, `"snapshotThroughSeq":9007199254740992`, "invalid_request"},
		{`"specVersion":1`, `"specVersion":"1"`, "invalid_request"},
	} {
		raw := strings.Replace(b, v.old, v.new, 1)
		if raw == b {
			t.Fatal("missing test field", v.old)
		}
		_, err := ingest(t.Context(), nil, device{installation: fixtureID}, []byte(raw))
		requireFault(t, err, v.code)
	}
	for _, v := range []string{`{"protocol":2,"events":42}`, `{"specVersion":2}`} {
		_, err := ingest(t.Context(), nil, device{}, []byte(v))
		requireFault(t, err, "unsupported_version")
	}
	var list eventList
	if err := json.Unmarshal([]byte("["+strings.Repeat("{},", 500)+"{}]"), &list); err == nil || len(list) > 500 {
		t.Fatal("event limit")
	}
}

func TestOverlapAndConflicts(t *testing.T) {
	p, d, _ := enrolled(t)
	ctx := t.Context()
	a, b, c := meta(1, "a"), meta(2, "b"), meta(3, "c")
	if _, err := ingest(ctx, p, d, payload(a, b)); err != nil {
		t.Fatal(err)
	}
	r, err := ingest(ctx, p, d, payload(b, c))
	if err != nil || canonical(r) != `{"acceptedThroughSeq":3,"duplicates":1,"stored":1}` {
		t.Fatal(r, err)
	}
	_, err = ingest(ctx, p, d, payload(a, meta(2, "tamper"), c))
	requireFault(t, err, "event_conflict")
	reused := meta(4, "d")
	reused["eventId"] = c["eventId"]
	_, err = ingest(ctx, p, d, payload(reused))
	requireFault(t, err, "event_conflict")
	var value string
	if err = p.QueryRow(ctx, "select value from store_app_meta where key='receipt_prefix'").Scan(&value); err != nil || value != "c" {
		t.Fatal(value, err)
	}
}

func TestMalformedEventRedaction(t *testing.T) {
	p, d, _ := enrolled(t)
	malformed := meta(1, "never-store-me")
	malformed["data"].(object)["password_hash"] = "never-store-me"
	_, err := ingest(t.Context(), p, d, payload(malformed))
	requireFault(t, err, "rejected_event")
	var redacted bool
	if err = p.QueryRow(t.Context(), "select event->'data'='null'::jsonb and reason not like '%never-store-me%' from sync_rejected_events").Scan(&redacted); err != nil || !redacted {
		t.Fatal(err)
	}
}

func TestInterruptedTransaction(t *testing.T) {
	p, d, _ := enrolled(t)
	ctx := t.Context()
	_, err := p.Exec(ctx, `create function fail_second() returns trigger language plpgsql as $$
 begin if new.seq=2 then raise exception 'simulated failure'; end if; return new; end $$;
 create trigger trip before insert on sync_events for each row execute function fail_second()`)
	if err != nil {
		t.Fatal(err)
	}
	data := payload(meta(1, "a"), meta(2, "b"))
	if _, err = ingest(ctx, p, d, data); err == nil {
		t.Fatal("expected rollback")
	}
	var unchanged bool
	err = p.QueryRow(ctx, `select accepted_through_seq=0 and not exists(select from store_app_meta)
 and not exists(select from sync_events) and not exists(select from sync_batches) from sync_installation`).Scan(&unchanged)
	if err != nil || !unchanged {
		t.Fatal(err)
	}
	if _, err = p.Exec(ctx, "drop trigger trip on sync_events"); err != nil {
		t.Fatal(err)
	}
	if r, err := ingest(ctx, p, d, data); err != nil || r.(object)["stored"] != 2 {
		t.Fatal(r, err)
	}
}

func TestCredentialChangedDuringUpload(t *testing.T) {
	p, d, _ := enrolled(t)
	ctx := t.Context()
	for _, tc := range []struct{ query, code string }{
		{"update sync_devices set secret_hash=sha256('new'::bytea)", "unauthorized"},
		{"update sync_devices set status='revoked',revoked_at=now()", "revoked"},
	} {
		if _, err := p.Exec(ctx, tc.query); err != nil {
			t.Fatal(err)
		}
		_, err := ingest(ctx, p, d, payload(meta(1, "x")))
		requireFault(t, err, tc.code)
		_, err = reconcile(ctx, p, d, []byte(canonical(object{"installationId": fixtureID, "throughSeq": 0, "summary": object{}})))
		requireFault(t, err, tc.code)
	}
}

func TestLostBalanceProjection(t *testing.T) {
	p, _, _ := enrolled(t)
	_, err := p.Exec(t.Context(), `insert into store_stock_movements
 (id,product_id,batch_id,kind,quantity_base,balance_after_base,source_id,unit_id,unit_quantity,user_id,occurred_at,_seq)
 values(1,'p','lost','opening',1,1,'src','u',1,'a','today',1)`)
	if err != nil {
		t.Fatal(err)
	}
	r, err := Verify(t.Context(), p)
	if err != nil || r["ok"] != false || !strings.Contains(canonical(r["problems"]), "missing balance") {
		t.Fatal(r, err)
	}
}

func TestConcurrentRetries(t *testing.T) {
	p, _, token := enrolled(t)
	mux := http.NewServeMux()
	Register(mux, p, nil)
	var events []object
	for i := 1; i <= 50; i++ {
		events = append(events, meta(i, "v"))
	}
	raw := string(payload(events...))
	var group sync.WaitGroup
	ch := make(chan *httptest.ResponseRecorder, 6)
	for range 6 {
		group.Go(func() {
			r := httptest.NewRequest(http.MethodPost, "/sync/v1/batches", strings.NewReader(raw))
			r.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			ch <- w
		})
	}
	group.Wait()
	close(ch)
	stored := 0
	for w := range ch {
		var result struct{ Stored, Duplicates int }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Stored+result.Duplicates != 50 {
			t.Fatal(w.Code, w.Body.String())
		}
		stored += result.Stored
	}
	if stored != 50 {
		t.Fatal(stored)
	}
	r := httptest.NewRequest("POST", "/sync/v1/batches", strings.NewReader(strings.Repeat("x", (2<<20)+1)))
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 413 {
		t.Fatal(w.Code)
	}
}

func TestDesktopDigestOrder(t *testing.T) {
	p := fixturePool(t)
	// Astral characters sort ahead of U+E000 in JS, even at the same prefix.
	keys := []string{"a", "b\U00010000", "b\U0010ffff", "b\ue000", "b\uffff"}
	var lines []string
	for _, id := range keys {
		_, err := p.Exec(t.Context(), "insert into store_batch_balances values($1,'p',1,1,1)", id)
		if err != nil {
			t.Fatal(err)
		}
		lines = append(lines, id+":1")
	}
	r, err := Verify(t.Context(), p)
	if err != nil {
		t.Fatal(err)
	}
	want := fmt.Sprintf("%x", digest(strings.Join(lines, "\n")))
	if got := r["summary"].(object)["stock.batch_balances_digest"]; got != want {
		t.Fatal(got, want)
	}
}
