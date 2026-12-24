package owner

import (
	"math/big"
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
	if net {
		v.Summary = summary(points)
	}
	v.Bars = make([]bar, len(points))
	for i, x := range points {
		n := max(int64(0), x.n(key))
		v.Max = max(v.Max, n)
		v.Bars[i] = bar{show("bucket", x["bucket"]) + " · Gross " + displayMoney(x["grossPaisa"]) + " · Refunds " + displayMoney(x["refundedPaisa"]) + " · Net " + displayMoney(x["netPaisa"]), n}
	}
}

// UI totals use exact integer arithmetic even if the selected period crosses
// multiple high-volume years. Round the average once to the nearest paisa.
func summary(points []row) row {
	var count, gross, refunds, net, term big.Int
	for _, x := range points {
		count.Add(&count, term.SetInt64(x.n("salesCount")))
		gross.Add(&gross, term.SetInt64(x.n("grossPaisa")))
		refunds.Add(&refunds, term.SetInt64(x.n("refundedPaisa")))
	}
	net.Sub(&gross, &refunds)
	result := row{"sales": count.String(), "gross": gross.String(), "refunds": refunds.String(), "net": net.String()}
	if count.Sign() > 0 {
		var avg big.Int
		avg.Rsh(&count, 1)
		avg.Add(&avg, &gross)
		avg.Quo(&avg, &count)
		result["average"] = avg.String()
	}
	return result
}

var terms = map[string]string{
	"ok": "In stock", "low": "Low stock", "out": "Out of stock", "expired_only": "Only expired stock",
	"expired": "Expired", "expiring": "Expiring within 90 days", "in_stock": "In stock",
	"held": "Still held", "all": "All", "inventory_only": "Inventory only",
	"day": "Daily", "week": "Weekly", "month": "Monthly", "bucket": "Period",
	"products": "Medicines", "batches": "Batches", "movements": "Stock movements", "quarantine": "Returned stock",
	"baseUnitPlural": "Base unit", "unitLabel": "Unit", "lineNo": "Line", "receiptNo": "Receipt",
	"quantityBase": "Base quantity", "heldBase": "Held", "onHandBase": "On hand",
	"sellableBase": "Sellable", "expiredBase": "Expired", "quarantineBase": "Returned (held)",
	"sellableValuePaisa": "Sellable value at cost", "valuePaisa": "Value at cost", "lowStockThresholdBase": "Low stock threshold",
	"nearestSellableExpiry": "Nearest sellable expiry", "batchNo": "Batch", "supplierInvoiceNo": "Invoice",
	"productsWithSellableStock": "Medicines in stock", "outOfStockProducts": "Out of stock", "expiredBatchesWithStock": "Expired batches with stock",
	"quarantineHeldLots": "Held returns", "expiringBatches": "Expiring within 90 days", "lowStockProducts": "Low stock",
}
var searchLabels = map[string]string{
	"inventory/products": "Brand or generic name", "inventory/batches": "Brand or batch",
	"sales": "Receipt number", "purchases": "Supplier or invoice", "returns": "Return or receipt number",
}
