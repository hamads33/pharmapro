package owner

import (
	"bytes"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"testing"
)

func compare(t *testing.T, path string, want, got any) {
	t.Helper()
	if n, ok := want.(json.Number); ok {
		if gotNumber, ok := got.(json.Number); ok {
			a, _ := new(big.Rat).SetString(n.String())
			b, _ := new(big.Rat).SetString(gotNumber.String())
			if a.Cmp(b) == 0 {
				return
			}
		}
	}
	if reflect.DeepEqual(want, got) {
		return
	}
	switch w := want.(type) {
	case map[string]any:
		if g, ok := got.(map[string]any); ok {
			for k, v := range w {
				a, found := g[k]
				if !found {
					t.Fatalf("%s.%s missing", path, k)
				}
				compare(t, path+"."+k, v, a)
			}
			if len(w) != len(g) {
				t.Fatalf("%s: extra fields", path)
			}
			return
		}
	case []any:
		if g, ok := got.([]any); ok && len(w) == len(g) {
			for i, x := range w {
				compare(t, fmt.Sprintf("%s[%d]", path, i), x, g[i])
			}
			return
		}
	}
	t.Fatalf("%s: mismatch (expected %T, received %T)", path, want, got)
}
func TestReference(t *testing.T) {
	compareFile(t, os.Getenv("OWNER_REFERENCE"), len(apiPaths))
}
func TestFilterReference(t *testing.T) { compareFile(t, os.Getenv("OWNER_FILTER_OUTPUT"), 23) }
func compareFile(t *testing.T, file string, expected int) {
	if file == "" {
		t.Skip("generate JSON with reference.mjs")
	}
	ds := os.Getenv("OWNER_TEST_DATABASE_URL")
	if ds == "" {
		t.Fatal("OWNER_TEST_DATABASE_URL missing")
	}
	db, e := pgxpool.New(t.Context(), ds)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	b, e := os.ReadFile(file)
	if e != nil {
		t.Fatal(e)
	}
	var cases map[string]any
	decoder := json.NewDecoder(bytes.NewReader(b))
	decoder.UseNumber()
	if e = decoder.Decode(&cases); e != nil {
		t.Fatal(e)
	}
	if len(cases) != expected {
		t.Fatal("incomplete cases", len(cases))
	}
	mux := http.NewServeMux()
	t.Setenv("OWNER_CASHIER_REPORTS", "1")
	Register(mux, db, func(h http.Handler) http.Handler { return h })
	for path, want := range cases {
		t.Run(path, func(t *testing.T) {
			w := httptest.NewRecorder()
			r := httptest.NewRequest("GET", "/owner/v1/"+path, nil)
			mux.ServeHTTP(w, r)
			var got any
			dec := json.NewDecoder(w.Body)
			dec.UseNumber()
			if e := dec.Decode(&got); e != nil {
				t.Fatal(e)
			}
			compare(t, "$", want, got)
		})
	}
}
