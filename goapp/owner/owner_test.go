package owner

import (
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

func TestMoney(t *testing.T) {
	for in, want := range map[string]string{"0": "Rs 0.00", "-7": "-Rs 0.07", "9007199254740993": "Rs 90071992547409.93", "102.35": "Rs 1.0235"} {
		if money(in) != want {
			t.Fatal(in, money(in))
		}
	}
}
func TestFilters(t *testing.T) {
	for _, v := range []string{"from=2025-02-29&to=2025-03-01", "from=2024-02-29&to=2023-01-01", "from=2020-01-01&to=2026-01-01", "from=2026-01-01&to=2026-01-02&pageSize=101", "from=2026-01-01&to=2026-01-02&page=0"} {
		q, _ := url.ParseQuery(v)
		if _, bad := parse("sales", "", q, time.Now(), false); bad == "" {
			t.Fatal(v)
		}
	}
}
func TestGuard(t *testing.T) {
	mux := http.NewServeMux()
	Register(mux, nil, func(http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(401) })
	})
	for _, path := range append([]string{"/", "/reports", "/sales", "/purchases", "/inventory", "/sync", "/returns"}, apiPaths...) {
		if !strings.HasPrefix(path, "/") {
			path = "/owner/v1/" + path
		}
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("HX-Request", "true")
		mux.ServeHTTP(w, r)
		if w.Code != 401 {
			t.Fatal(path, w.Code)
		}
	}
}
func TestMarkup(t *testing.T) {
	for _, hx := range []string{"true", "false"} {
		r := httptest.NewRequest("GET", "/sales", nil)
		r.Header.Set("HX-Request", hx)
		w := httptest.NewRecorder()
		render(w, r, "sales", params{page: 1, size: 25}, row{"items": []row{{"id": "a&b", "receiptNo": "<script>test</script>"}}})
		if w.Code != 200 || strings.Contains(w.Body.String(), "<script>test") || !strings.Contains(w.Body.String(), "&lt;script") || strings.Contains(w.Body.String(), "<!doctype") != (hx == "false") {
			t.Fatal(w.Body.String())
		}
	}
}
func TestPostgres(t *testing.T) {
	dsn := os.Getenv("OWNER_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires migrated PostgreSQL")
	}
	db, e := pgxpool.New(t.Context(), dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	t.Setenv("OWNER_CASHIER_REPORTS", "1")
	mux := http.NewServeMux()
	Register(mux, db, func(h http.Handler) http.Handler { return h })
	run := func(path string, want int) {
		t.Run(path, func(t *testing.T) {
			w := httptest.NewRecorder()
			r := httptest.NewRequest("GET", path, nil)
			r.Header.Set("HX-Request", "true")
			mux.ServeHTTP(w, r)
			if w.Code != want || w.Header().Get("Cache-Control") != "private, no-store" || strings.HasPrefix(path, "/owner/v1/") != strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
				t.Fatal(w.Code, w.Body.String())
			}
		})
	}
	for _, path := range apiPaths {
		status := 200
		if strings.Contains(path, "{id}") {
			path = strings.Replace(path, "{id}", "invalid", 1)
			status = 404
		}
		run("/owner/v1/"+path+"?from=2026-10-01&to=2026-10-21", status)
	}
	for _, path := range []string{"/", "/sales", "/purchases", "/returns", "/inventory", "/reports", "/sync", "/inventory?tab=expiry", "/inventory?tab=movements", "/purchases?tab=suppliers", "/returns?tab=stock"} {
		run(path, 200)
	}
	for path, col := range details {
		table := strings.TrimPrefix(path, "inventory/")
		var id string
		if err := db.QueryRow(t.Context(), "SELECT id FROM store_"+table+" LIMIT 1").Scan(&id); err == nil {
			run(fmt.Sprintf("/owner/v1/%s/%s", path, id), 200)
			run(fmt.Sprintf("/%s?%s=%s", strings.Split(path, "/")[0], col, id), 200)
		}
	}
}
func BenchmarkOverviewFragment(b *testing.B) {
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("HX-Request", "true")
	xs := make([]row, 30)
	for i := range xs {
		xs[i] = row{"bucket": "2026-10-01", "salesCount": 12, "grossPaisa": 85400, "refundedPaisa": 3200, "netPaisa": 82200}
	}
	data := row{"daily": xs, "sales": row{"count": 360, "grossPaisa": 2562000}, "netSalesPaisa": 2466000}
	b.ReportAllocs()
	for b.Loop() {
		w := httptest.NewRecorder()
		render(w, r, "overview", params{}, data)
		if w.Code != 200 {
			b.Fatal(w.Body.String())
		}
		b.SetBytes(int64(w.Body.Len()))
	}
}
