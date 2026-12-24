package owner

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestPeriodSummaryRoundsOnce(t *testing.T) {
	points := []row{
		{"grossPaisa": 100, "refundedPaisa": 151, "salesCount": 1, "netPaisa": -51},
		{"grossPaisa": 101, "refundedPaisa": 0, "salesCount": 1, "netPaisa": 101},
	}
	x := summary(points)
	if x["net"] != "50" || x["average"] != "101" || x["sales"] != "2" {
		t.Fatal(x)
	}
	if summary(nil)["average"] != nil {
		t.Fatal("empty period must have no average")
	}
	var v view
	v.chart(points, true)
	if v.Bars[0].Value != 0 || !strings.Contains(v.Bars[0].Label, "-Rs 0.51") || v.Max != 101 {
		t.Fatal(v.Bars)
	}
}
func TestPeriodSummaryBeyondInt64(t *testing.T) {
	p := row{"grossPaisa": int64(9223372036854775807), "salesCount": 2}
	got := summary([]row{p, p})
	if got["gross"] != "18446744073709551614" || got["average"] != "4611686018427387904" {
		t.Fatal(got)
	}
	if displayMoney(got["gross"]) != "Rs 184,467,440,737,095,516.14" {
		t.Fatal(displayMoney(got["gross"]))
	}
}
func TestLeapYearPresets(t *testing.T) {
	links := dateLinks(url.Values{"q": {"A & B"}, "page": {"2"}, "g": {"week"}}, time.Date(2024, time.March, 1, 0, 0, 0, 0, pk))
	if len(links) != 6 || links[4].Href != "?from=2024-02-01&g=week&q=A+%26+B&to=2024-02-29" {
		t.Fatal(links)
	}
}
func TestReportLimits(t *testing.T) {
	q := url.Values{"from": {"2026-01-01"}, "to": {"2026-01-30"}}
	for _, html := range []bool{false, true} {
		p, err := parse("reports/series", "", q, time.Now(), html)
		if err != "" || html && p.limit != 15 || !html && p.limit != 10 {
			t.Fatal(p, err)
		}
		p, err = parse("inventory/movements", "", q, time.Now(), html)
		if err != "" || html && p.size != 50 || !html && p.size != 25 {
			t.Fatal(p, err)
		}
	}
}
func TestHistoryAndCashierPrivacy(t *testing.T) {
	req := httptest.NewRequest("GET", "/sales", nil)
	req.Header.Set("HX-Request", "true")
	req.Header.Set("HX-History-Restore-Request", "true")
	w := httptest.NewRecorder()
	render(w, req, "sales", params{page: 1, size: 25}, row{"items": []row{{"id": "a", "receiptNo": "Sale 1", "cashierName": "Forbidden"}}})
	if w.Code != 200 || strings.Contains(w.Body.String(), "Forbidden") || !strings.Contains(w.Body.String(), `hx-history="false"`) {
		t.Fatal(w.Code)
	}
}
func TestCashierAPIRequiresConsent(t *testing.T) {
	t.Setenv("OWNER_CASHIER_REPORTS", "0")
	mux := http.NewServeMux()
	Register(mux, nil, func(h http.Handler) http.Handler { return h })
	w := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/owner/v1/reports/cashiers", nil)
	req.Header.Set("HX-Request", "true")
	mux.ServeHTTP(w, req)
	if w.Code != 403 || !strings.Contains(w.Body.String(), `"error":"not_enabled"`) || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal(w.Code)
	}
}
