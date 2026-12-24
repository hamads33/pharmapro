// Package owner serves the authenticated read-only dashboard and its JSON reports.
package owner

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

type params struct {
	from, to, q, g, by, filter, kind, id, product string
	page, size, limit                             int
}

var apiPaths = strings.Fields("overview sales sales/{id} reports/series reports/top-medicines reports/cashiers inventory/products inventory/products/{id} inventory/batches inventory/movements purchases purchases/{id} suppliers returns returns/{id} quarantine sync")
var pages = map[string]string{"/": "overview", "/sales": "sales", "/reports": "reports/series", "/inventory": "inventory/products", "/purchases": "purchases", "/returns": "returns", "/sync": "sync"}
var tabs = map[string]map[string]string{
	"/inventory": {"expiry": "inventory/batches", "movements": "inventory/movements"},
	"/purchases": {"suppliers": "suppliers"},
	"/returns":   {"stock": "quarantine"},
}
var details = map[string]string{"inventory/products": "product", "sales": "sale", "purchases": "purchase", "returns": "ret"}
var filters = map[string]string{"inventory/products": "all in_stock low out expired_only disabled", "inventory/batches": "expiring expired in_stock", "quarantine": "held all"}
var pk = time.FixedZone("PKT", 18000)

func parse(path, id string, q url.Values, today time.Time, html bool) (params, string) {
	var bad string
	choice := func(k, options string) string {
		vals := strings.Fields(options)
		if !q.Has(k) {
			return vals[0]
		}
		for _, x := range vals {
			if x == q.Get(k) {
				return x
			}
		}
		bad = k
		return ""
	}
	num := func(k string, def, max int) int {
		if !q.Has(k) {
			return def
		}
		n, e := strconv.Atoi(q.Get(k))
		if e != nil || n < 1 || n > max {
			bad = k
		}
		return n
	}
	p := params{id: id, q: strings.TrimSpace(q.Get("q")), from: q.Get("from"), to: q.Get("to"), g: "day", product: q.Get("productId"), size: num("pageSize", 25, 100), page: num("page", 1, 100000)}
	if utf8.RuneCountInString(p.q) > 60 {
		bad = "q"
	}
	if len(id) > 64 || len(p.product) > 64 {
		bad = "id"
	}
	if path == "reports/series" || path == "reports/top-medicines" {
		p.g = choice("granularity", "day week month")
		p.by = choice("by", "revenue quantity")
		p.limit = num("limit", 10, 50)
	}
	if html && path == "reports/series" {
		p.limit = 15
	}
	if path == "inventory/movements" {
		if html && !q.Has("pageSize") {
			p.size = 50
		}
		p.kind = choice("kind", "all opening purchase adjustment sale return_release")
	}
	if opts := filters[path]; opts != "" {
		p.filter = choice("filter", opts)
	}
	switch path {
	case "overview", "sales", "reports/series", "reports/top-medicines", "reports/cashiers", "purchases", "returns", "inventory/movements":
		if html {
			days := 30
			if path == "purchases" {
				days = 90
			} else if path == "inventory/movements" {
				days = 7
			}
			if p.from == "" {
				p.from = today.AddDate(0, 0, 1-days).Format(time.DateOnly)
			}
			if p.to == "" {
				p.to = today.Format(time.DateOnly)
			}
		}
		a, e := time.Parse(time.DateOnly, p.from)
		b, f := time.Parse(time.DateOnly, p.to)
		if e != nil || a.Year() == 0 || a.After(b) {
			bad = "from"
		}
		if f != nil || b.Sub(a) > 1100*24*time.Hour {
			bad = "to"
		}
		if path == "reports/series" && p.g == "day" && b.Sub(a) > 400*24*time.Hour {
			bad = "granularity"
		}
	}
	return p, bad
}

func Register(mux *http.ServeMux, pool *pgxpool.Pool, auth func(http.Handler) http.Handler) {
	static(mux)
	var cache atomic.Pointer[checkResult]
	// Leave pool capacity for sync and session validation under dashboard bursts.
	reads := make(chan struct{}, 2)
	cashier := os.Getenv("OWNER_CASHIER_REPORTS") == "1"
	handler := func(route string, html bool) http.Handler {
		return auth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "private, no-store")
			if html {
				w.Header().Add("Vary", "HX-Request")
				w.Header().Add("Vary", "HX-History-Restore-Request")
			}
			fail := func(status int, code, msg, field string) {
				if html {
					http.Error(w, msg, status)
					return
				}
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(status)
				obj := row{"error": code, "message": msg}
				if field != "" {
					obj["fieldErrors"] = row{field: msg}
				}
				json.NewEncoder(w).Encode(obj)
			}
			select {
			case reads <- struct{}{}:
				defer func() { <-reads }()
			case <-r.Context().Done():
				return
			case <-time.After(2 * time.Second):
				w.Header().Set("Retry-After", "2")
				fail(503, "unavailable", "Reports are busy. Try again shortly.", "")
				return
			}
			path, id, q := route, r.PathValue("id"), r.URL.Query()
			if html {
				if sub := tabs[r.URL.Path][q.Get("tab")]; sub != "" {
					path = sub
				}
				if key := details[route]; key != "" && q.Get(key) != "" {
					id = q.Get(key)
					path = route + "/{id}"
				}
				switch path {
				case "reports/series":
					if q.Has("g") {
						q.Set("granularity", q.Get("g"))
					}
				case "inventory/batches":
					if q.Has("batch") {
						q.Set("filter", q.Get("batch"))
					}
				case "quarantine":
					if q.Has("held") {
						q.Set("filter", q.Get("held"))
					}
				}
			}
			if path == "reports/cashiers" && !cashier {
				fail(403, "not_enabled", "Cashier reports are switched off until the owner approves them (Q-50).", "")
				return
			}
			now := time.Now().In(pk)
			p, bad := parse(path, id, q, now, html)
			if bad != "" {
				fail(400, "invalid_request", "Check the "+bad+" filter and try again.", bad)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
			defer cancel()
			var data row
			err := pgx.BeginTxFunc(ctx, pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
				d := reader{cache: &cache, ctx: ctx, tx: tx, today: now.Format(time.DateOnly), cashiers: cashier}
				data = d.report(path, p)
				if data != nil && path != "sync" && (html || path == "overview" || strings.HasPrefix(path, "reports/") || path == "inventory/products" || path == "inventory/batches") {
					data.merge(d.status(false))
				}
				if html && path == "reports/series" {
					data["top"] = d.report("reports/top-medicines", p)["items"]
					if cashier {
						data["cashiers"] = d.report("reports/cashiers", p)["items"]
					}
				}
				if html && data != nil && (os.Getenv("NODE_ENV") == "test" || os.Getenv("NODE_ENV") == "development") && os.Getenv("OWNER_SUPPORT_ENABLED") == "1" {
					if c, e := r.Cookie("pp_owner"); e == nil {
						hash := sha256.Sum256([]byte(c.Value))
						data["activeGrants"] = d.one("SELECT count(*) AS n FROM owner_support_grants g JOIN owner_sessions s ON s.account_id=g.account_id WHERE s.id_hash=$1 AND g.customer_id=$2 AND g.revoked_at IS NULL AND g.expires_at>now()", hash[:], os.Getenv("OWNER_SUPPORT_CUSTOMER_ID")).n("n")
					}
				}
				return d.err
			})
			if err != nil {
				fail(500, "internal", "The report could not be prepared. Try again.", "")
				return
			}
			if data == nil {
				fail(404, "not_found", "Not found.", "")
				return
			}
			if html {
				data["cashierAllowed"] = cashier
				render(w, r, path, p, data)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			json.NewEncoder(w).Encode(data)
		}))
	}
	for _, path := range apiPaths {
		mux.Handle("GET /owner/v1/"+path, handler(path, false))
	}
	for url, path := range pages {
		if url == "/" {
			url = "/{$}"
		}
		mux.Handle("GET "+url, handler(path, true))
	}
}
