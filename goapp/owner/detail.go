package owner

import (
	"encoding/json"
	"strings"
)

func product(x row) row {
	return x.pick("productId:id productName:name genericName:generic_name baseUnitPlural:base_unit_plural onHandBase:on_hand sellableBase:sellable expiredBase:expired quarantineBase:held lowStockThresholdBase:low_stock_threshold_base nearestSellableExpiry:nearest status sellableValuePaisa:value").merge(row{"isActive": x.n("is_active") == 1})
}
func batch(x row) row {
	status := "ok"
	switch {
	case x.n("on_hand") <= 0:
		status = "empty"
		x["value"] = 0
	case x.n("days") < 0:
		status = "expired"
	case x.n("days") <= 90:
		status = "expiring"
	}
	if x["cost_per_base"] != nil {
		x["cost_per_base"] = json.Number(x["cost_per_base"].(string))
	}
	return x.pick("batchId:id productId:product_id productName:name baseUnitPlural:base_unit_plural batchNo:batch_no expiryDate:expiry_date daysToExpiry:days onHandBase:on_hand costPerBasePaisa:cost_per_base valuePaisa:value").merge(row{"status": status})
}
func lot(x row) row {
	return x.pick("lotId:id returnId:return_id returnNo:return_no productName:name baseUnitPlural:base_unit_plural batchNo:batch_no expiryDate:expiry_date quantityBase:quantity_base heldBase:held condition createdAt:created_at dispositions").merge(row{"serialized": x.n("serialized") == 1})
}
func (d *reader) lots(prod, ret string) []row {
	xs := d.query(quarantineSQL, prod, ret, "all", 200, 0)
	for i, x := range xs {
		xs[i] = lot(x)
	}
	return xs
}
func (d *reader) detail(path, id string) row {
	var out row
	var lines, allocs []row
	codes := map[any][]string{}
	switch path {
	case "inventory/products/{id}":
		x := d.one(productsSQL, d.today, "", id, "all", 1, 0)
		if len(x) == 0 {
			return nil
		}
		units := d.query("SELECT label,base_units_per_unit,price_paisa,is_sellable,is_active FROM store_product_units WHERE product_id=$1 ORDER BY base_units_per_unit DESC", id)
		for i, u := range units {
			units[i] = u.pick("label baseUnitsPerUnit:base_units_per_unit pricePaisa:price_paisa").merge(row{"isActive": u.n("is_active") == 1, "isSellable": u.n("is_sellable") == 1})
		}
		bars := []string{}
		for _, b := range d.query("SELECT code FROM store_product_barcodes WHERE product_id=$1 ORDER BY code", id) {
			bars = append(bars, b["code"].(string))
		}
		bs := d.query(batchesSQL, d.today, "", id, "in_stock", nil, 0)
		for i, b := range bs {
			bs[i] = batch(b)
		}
		return row{"product": product(x).merge(x.pick("sku manufacturer")), "units": units, "barcodes": bars, "batches": bs, "quarantine": d.lots(id, "")}
	case "purchases/{id}":
		h := d.one(purchaseSQL, id)
		if len(h) == 0 {
			return nil
		}
		h["supplier"] = h.defaults("supplier", "Unknown supplier")
		out = h.pick(purchaseFields + " notes")
		out["lines"] = project(d.query(purchaseLinesSQL, id), "lineNo:line_no productName:name unitLabel:label quantity baseQuantity:base_quantity baseUnitPlural:base_unit_plural unitCostPaisa:unit_cost_paisa lineCostPaisa:line_cost_paisa batchNo:batch_no expiryDate:expiry_date")
		return out
	case "sales/{id}":
		h := d.one(saleSQL, id, d.cashiers)
		if len(h) == 0 {
			return nil
		}
		out = h.pick(saleFields + " subtotalPaisa:subtotal_paisa tenderedPaisa:tendered_paisa changePaisa:change_paisa")
		lines = d.query(saleLinesSQL, id)
		allocs = d.query("SELECT sale_item_id AS line,batch_no,expiry_date,quantity_base FROM store_sale_allocations WHERE sale_id=$1 ORDER BY expiry_date,batch_no", id)
		for _, c := range d.query("SELECT sale_item_id,serial FROM store_sale_item_codes WHERE sale_id=$1 ORDER BY serial", id) {
			key := c["sale_item_id"]
			codes[key] = append(codes[key], c["serial"].(string))
		}
		out["payments"] = project(d.query("SELECT * FROM store_payments WHERE sale_id=$1 ORDER BY received_at", id), "method amountPaisa:amount_paisa tenderedPaisa:tendered_paisa changePaisa:change_paisa receivedAt:received_at")
		out["returns"] = project(d.query("SELECT id,return_no,business_date,kind,refund_paisa FROM store_returns WHERE sale_id=$1 ORDER BY return_seq", id), "id returnNo:return_no businessDate:business_date kind refundPaisa:refund_paisa")
	case "returns/{id}":
		h := d.one("SELECT r.*,s.receipt_no FROM store_returns r LEFT JOIN store_sales s ON s.id=r.sale_id WHERE r.id=$1", id)
		if len(h) == 0 {
			return nil
		}
		h["receipt_no"] = h.defaults("receipt_no", "(not synced)")
		out = h.pick(returnFields)
		lines = d.query("SELECT * FROM store_return_items WHERE return_id=$1 ORDER BY line_no", id)
		allocs = d.query("SELECT return_item_id AS line,batch_no,expiry_date,quantity_base FROM store_return_allocations WHERE return_id=$1 ORDER BY expiry_date,batch_no", id)
		out["quarantine"] = d.lots("", id)
	default:
		return nil
	}
	grouped := map[any][]row{}
	for _, a := range allocs {
		k := a["line"]
		grouped[k] = append(grouped[k], a.pick("batchNo:batch_no expiryDate:expiry_date quantityBase:quantity_base"))
	}
	for i, l := range lines {
		x := l.pick("lineNo:line_no unitLabel:unit_label quantity baseQuantity:base_quantity baseUnitPlural:base_unit_plural unitPricePaisa:unit_price_paisa")
		parts := []string{}
		for _, k := range []string{"brand_name", "strength", "dosage_form"} {
			if v, _ := l[k].(string); v != "" {
				parts = append(parts, v)
			}
		}
		x["productName"] = strings.Join(parts, " ")
		x["batches"] = append([]row{}, grouped[l["id"]]...)
		if path == "sales/{id}" {
			x.merge(l.pick("productId:product_id lineTotalPaisa:line_total_paisa returnedQuantity:returned"))
			x["serials"] = append([]string{}, codes[l["id"]]...)
		} else {
			x.merge(l.pick("refundPaisa:refund_paisa condition stockAction:stock_action"))
		}
		lines[i] = x
	}
	out["lines"] = lines
	return out
}
