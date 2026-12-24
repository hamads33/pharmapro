package syncapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func payment(amount string) event {
	stamp := "now"
	row := `{"amount_paisa":` + amount + `,"change_paisa":0,"id":"payment","method":"cash","received_at":"now","received_by":"<>&\u2028\u2029ع","sale_id":"s","tendered_paisa":9007199254740991}`
	return event{Seq: 1, EventID: strings.Repeat("0", 32), Table: "payments", Op: "insert", Key: "payment", Origin: "live", CreatedAt: &stamp, Data: json.RawMessage(row)}
}

func TestNoRounding(t *testing.T) {
	for _, s := range []string{"9007199254740990.9", "0.00000000000000000001", "1.0000000000000001", "1e-400", "-9007199254740992", "9007199254740992", "1e9999999", "null", "true", "`1`"} {
		e := payment(s)
		if e.valid() && e.validate() == "" {
			t.Errorf("accepted %s", s)
		}
	}
}

func TestLegacyHash(t *testing.T) {
	// Node crypto.createHash('sha256') on the sorted JSON of this event, excluding seq.
	const expected = "91c6033e8d0b38559b4d0b16f87b37c766f94bd00e395107f877775c377ffdbd"
	for _, s := range []string{"9007199254740991", "9007199254740991.0", "9.007199254740991e15"} {
		e := payment(s)
		if !e.valid() || e.validate() != "" || e.hash() != expected {
			t.Errorf("legacy hash mismatch for %s", s)
		}
	}
}

func TestInvalidRowData(t *testing.T) {
	for _, s := range []string{`"cash","method":"credit"`, `"cash\u0000"`, `"\udfff"`, `"\ud800"`, `"\ud800\u1234"`, `{"bad":"value"}`, `[]`, `"cash","password_hash":"test"`} {
		e := payment("1")
		e.Data = json.RawMessage(strings.Replace(string(e.Data), `"cash"`, s, 1))
		if e.valid() && e.validate() == "" {
			t.Errorf("accepted %s", s)
		}
	}
	for _, s := range []string{`"\ud834\udd1e"`, `"\\ud834"`, `"\\u0000"`, `"文字"`} {
		e := payment("1")
		e.Data = json.RawMessage(strings.Replace(string(e.Data), `"cash"`, s, 1))
		if !e.valid() || e.validate() != "" {
			t.Errorf("rejected %s", s)
		}
	}
}

func TestLocalOnlyFilters(t *testing.T) {
	for _, tc := range []struct {
		table, key string
		row        object
		allowed    bool
	}{
		{"app_meta", "receipt_prefix", object{"key": "receipt_prefix", "value": "AB", "updated_at": "now"}, true},
		{"app_meta", "private", object{"key": "private", "value": "secret", "updated_at": "now"}, false},
		{"audit_log", "1", object{"id": 1, "occurred_at": "now", "user_id": nil, "action": "auth.sign_in_failed", "entity_type": nil, "entity_id": nil, "summary": "private", "details": nil}, false},
		{"audit_log", "1", object{"id": 1, "occurred_at": "now", "user_id": nil, "action": "inventory.updated", "entity_type": nil, "entity_id": nil, "summary": "changed", "details": nil}, true},
	} {
		e := payment("1")
		e.Table, e.Key, e.Data = tc.table, tc.key, json.RawMessage(canonical(tc.row))
		if tc.table == "app_meta" {
			e.Op = "upsert"
		}
		if !e.valid() {
			t.Fatal("test wire error")
		}
		if ok := e.validate() == ""; ok != tc.allowed {
			t.Errorf("unexpected acceptance %v in %s", ok, tc.table)
		}
	}
}
