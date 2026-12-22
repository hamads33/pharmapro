package owner

import (
	"net/url"
	"time"
)

type link struct{ Label, Href string }

func dateLinks(q url.Values, now time.Time) []link {
	first := now.AddDate(0, 0, 1-now.Day())
	for _, key := range []string{"page", "sale", "product", "purchase", "ret"} {
		q.Del(key)
	}
	var links []link
	for _, p := range []struct {
		label      string
		start, end time.Time
	}{
		{"Today", now, now}, {"7 days", now.AddDate(0, 0, -6), now}, {"30 days", now.AddDate(0, 0, -29), now},
		{"This month", first, now}, {"Last month", first.AddDate(0, -1, 0), first.AddDate(0, 0, -1)}, {"12 months", now.AddDate(0, 0, -364), now},
	} {
		q.Set("from", p.start.Format(time.DateOnly))
		q.Set("to", p.end.Format(time.DateOnly))
		links = append(links, link{p.label, "?" + q.Encode()})
	}
	return links
}

var stockLinks = map[string]string{
	"productsWithSellableStock": "/inventory?filter=in_stock",
	"sellableBatches":           "/inventory?tab=expiry&batch=in_stock",
	"lowStockProducts":          "/inventory?filter=low",
	"outOfStockProducts":        "/inventory?filter=out",
	"expiringBatches":           "/inventory?tab=expiry",
	"expiredBatchesWithStock":   "/inventory?tab=expiry&batch=expired",
	"quarantineHeldLots":        "/returns?tab=stock",
}

type bar struct {
	Label string
	Value int64
}

func (v *view) chart(points []row, net bool) {
	v.Metric = "Daily gross sales"
	key := "grossPaisa"
	if net {
		key = "netPaisa"
		v.Metric = map[string]string{"day": "Daily", "week": "Weekly", "month": "Monthly"}[v.Selected["g"]] + " net sales"
	}
	v.Bars = make([]bar, len(points))
	for i, x := range points {
		n := max(int64(0), x.n(key))
		v.Max = max(v.Max, n)
		v.Bars[i] = bar{show("bucket", x["bucket"]) + " · Gross " + money(x["grossPaisa"]) + " · Refunds " + money(x["refundedPaisa"]) + " · Net " + money(x["netPaisa"]), n}
	}
}
