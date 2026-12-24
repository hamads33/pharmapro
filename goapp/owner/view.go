package owner

import (
	"bytes"
	_ "embed"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
)

//go:embed owner.html
var markup string

//go:embed owner.css
var style string

//go:embed owner.js
var script string

func static(m *http.ServeMux) {
	for path, body := range map[string]string{"owner.v1.css": style, "owner.v1.js": script} {
		m.HandleFunc("GET /assets/"+path, func(w http.ResponseWriter, r *http.Request) {
			typ := "text/css"
			if strings.HasSuffix(path, ".js") {
				typ = "text/javascript"
			}
			w.Header().Set("Content-Type", typ+"; charset=utf-8")
			w.Header().Set("Cache-Control", "public,max-age=3600")
			fmt.Fprint(w, body)
		})
	}
}
func label(s string) string {
	if text, ok := terms[s]; ok {
		return text
	}
	var b strings.Builder
	s = strings.TrimSuffix(s, "Paisa")
	for i, r := range s {
		switch {
		case i == 0:
			r = unicode.ToUpper(r)
		case unicode.IsUpper(r):
			b.WriteByte(' ')
			r = unicode.ToLower(r)
		case r == '_':
			r = ' '
		}
		b.WriteRune(r)
	}
	return b.String()
}
func money(n any) string {
	if n == nil {
		return "—"
	}
	v := fmt.Sprint(n)
	sign := ""
	if strings.HasPrefix(v, "-") {
		sign = "-"
		v = v[1:]
	}
	digits, frac, _ := strings.Cut(v, ".")
	for len(digits) < 3 {
		digits = "0" + digits
	}
	return sign + "Rs " + digits[:len(digits)-2] + "." + digits[len(digits)-2:] + strings.TrimRight(frac, "0")
}
func show(k string, x any) string {
	if x == nil && (k == "costPerBasePaisa" || k == "valuePaisa") {
		return "No cost"
	}
	if x == nil {
		return "—"
	}
	if strings.HasSuffix(k, "At") {
		if t, e := time.Parse(time.RFC3339, fmt.Sprint(x)); e == nil {
			return t.In(pk).Format("02 Jan 2006 · 15:04")
		}
	}
	if strings.HasSuffix(k, "Paisa") {
		return displayMoney(x)
	}
	if k == "status" || k == "kind" || k == "stockAction" || k == "condition" || k == "reasonCode" {
		return label(fmt.Sprint(x))
	}
	switch v := x.(type) {
	case bool:
		if v {
			return "Yes"
		}
		return "No"
	case []string:
		return strings.Join(v, ", ")
	case []row:
		out := []string{}
		for _, a := range v {
			out = append(out, fmt.Sprintf("%v · %v × %v", a["batchNo"], a["expiryDate"], a["quantityBase"]))
		}
		return strings.Join(out, ", ")
	case []any:
		out := []string{}
		for _, a := range v {
			if item, ok := a.(map[string]any); ok {
				out = append(out, fmt.Sprintf("%v × %v · %v · %v", item["decision"], item["quantityBase"], item["decidedAt"], item["note"]))
			}
		}
		return strings.Join(out, ", ")
	}
	return fmt.Sprint(x)
}

type table struct {
	Title   string
	Columns []string
	Rows    [][]string

	Links []string
}
type view struct {
	Summary                                                  row
	Cashier                                                  bool
	ReportURL                                                string
	SearchLabel                                              string
	Presets                                                  []link
	StockLinks                                               map[string]string
	Original, Metric                                         string
	Bars                                                     []bar
	Title, Path, Tab, From, To, Q, Prev, Next, Back, Product string
	Search                                                   bool
	Choices                                                  map[string][]string
	Selected                                                 map[string]string
	Data                                                     row
	Tables                                                   []table
	Max                                                      int64
}

var tmpl = template.Must(template.New("owner").Funcs(template.FuncMap{"label": label, "show": show, "money": displayMoney}).Parse(markup))
var columns = map[string]string{
	"sales":               "receiptNo businessDate completedAt lineCount totalPaisa refundedPaisa returnCount cashierName",
	"inventory/products":  "productName genericName status sellableBase baseUnitPlural lowStockThresholdBase nearestSellableExpiry onHandBase expiredBase quarantineBase sellableValuePaisa",
	"inventory/batches":   "productName batchNo expiryDate daysToExpiry status onHandBase baseUnitPlural costPerBasePaisa valuePaisa",
	"inventory/movements": "occurredAt productName batchNo kind quantityBase balanceAfterBase baseUnitPlural reason userName",
	"returns":             "returnNo originalReceiptNo businessDate createdAt kind reasonCode reasonNote refundPaisa lineCount",
	"purchases":           "supplierInvoiceNo supplierName invoiceDate postedAt lineCount totalCostPaisa",
	"quarantine":          "returnNo productName batchNo expiryDate quantityBase heldBase baseUnitPlural condition serialized createdAt dispositions",
	"suppliers":           "name phone isActive purchaseCount totalCostPaisa lastPurchaseAt",
}

func render(w http.ResponseWriter, r *http.Request, path string, p params, data row) {
	q := r.URL.Query()
	today := time.Now().In(pk)
	if date, err := time.Parse(time.DateOnly, fmt.Sprint(data["today"])); err == nil {
		today = date
	}
	v := view{SearchLabel: searchLabels[path], Cashier: data["cashierAllowed"] == true, StockLinks: stockLinks, Title: label(strings.TrimPrefix(r.URL.Path, "/")), Path: r.URL.Path, Tab: q.Get("tab"), Data: data, Q: p.q, Choices: map[string][]string{}, Selected: map[string]string{"filter": p.filter, "kind": p.kind, "g": p.g, "by": p.by}, Max: 0, Product: p.product}
	if v.Title == "" {
		v.Title = "Overview"
	}
	add := func(title, cols string, items any, key string) {
		xs, _ := items.([]row)
		if !v.Cashier {
			cols = strings.ReplaceAll(strings.ReplaceAll(cols, " cashierName", ""), " userName", "")
		}
		t := table{Title: title, Columns: strings.Fields(cols), Rows: make([][]string, len(xs)), Links: make([]string, len(xs))}

		for i, x := range xs {
			cells := make([]string, len(t.Columns))
			for j, k := range t.Columns {
				cells[j] = show(k, x[k])
			}
			t.Rows[i] = cells
		}
		if key != "" {
			for i, x := range xs {
				dest := r.URL.Path
				args := r.URL.Query()
				id := x["id"]
				if key == "product" {
					id = x["productId"]
					dest = "/inventory"
					if !strings.HasPrefix(path, "inventory/") {
						args = url.Values{}
					}
				}
				if key == "ret" {
					id = x.defaults("returnId", id)
					dest = "/returns"
					if path != "returns" && path != "quarantine" {
						args = url.Values{}
					}

				}

				if key == "q" {
					dest = "/purchases"
					args = url.Values{"from": {today.AddDate(0, 0, -1000).Format(time.DateOnly)}, "to": {today.Format(time.DateOnly)}}
					id = x["name"]
				}
				if key == "ret" && path == "sales/{id}" {
					date := fmt.Sprint(x["businessDate"])
					args.Set("from", date)
					args.Set("to", date)
				}
				args.Set(key, fmt.Sprint(id))
				t.Links[i] = dest + "?" + args.Encode()
			}
		}
		v.Tables = append(v.Tables, t)
	}
	if p.id != "" {
		base := strings.TrimSuffix(path, "/{id}")
		q.Del(details[base])
		v.Back = r.URL.Path + "?" + q.Encode()
		if base == "inventory/products" {
			x := data["product"].(row)
			x["barcodes"] = data["barcodes"]
			add("Medicine", columns[base]+" sku manufacturer barcodes", []row{x}, "")
			add("Units", "label baseUnitsPerUnit pricePaisa isSellable isActive", data["units"], "")
			add("Batches", columns["inventory/batches"], data["batches"], "")
		} else {
			extra := map[string]string{"sales": " subtotalPaisa tenderedPaisa changePaisa", "purchases": " notes"}
			add("Record", columns[base]+extra[base], []row{data}, "")
			line := map[string]string{"sales": "unitPricePaisa lineTotalPaisa returnedQuantity batches serials", "returns": "unitPricePaisa refundPaisa condition stockAction batches", "purchases": "unitCostPaisa lineCostPaisa batchNo expiryDate"}
			add("Lines", "lineNo productName quantity unitLabel baseQuantity baseUnitPlural "+line[base], data["lines"], "")
		}
		if base == "returns" {
			day, _ := time.Parse(time.DateOnly, fmt.Sprint(data["businessDate"]))
			v.Original = "/sales?" + url.Values{"q": {fmt.Sprint(data["originalReceiptNo"])}, "sale": {fmt.Sprint(data["saleId"])}, "from": {day.AddDate(0, 0, -1000).Format(time.DateOnly)}, "to": {day.Format(time.DateOnly)}}.Encode()
		}
		if base == "sales" {
			add("Payments", "method amountPaisa tenderedPaisa changePaisa receivedAt", data["payments"], "")
			add("Returns", "returnNo businessDate kind refundPaisa", data["returns"], "ret")
		}
		if data["quarantine"] != nil {
			add("Returned stock", columns["quarantine"], data["quarantine"], "ret")
		}
	} else {
		if path == "sales" || path == "returns" || path == "purchases" || path == "inventory/products" || path == "inventory/batches" {
			v.Search = true
		}
		if path == "sales" || path == "returns" || path == "purchases" || path == "overview" || path == "reports/series" || path == "inventory/movements" {
			v.Presets = dateLinks(r.URL.Query(), today)
			v.From = p.from
			v.To = p.to
		}
		if opts := filters[path]; opts != "" {
			v.Choices["filter"] = strings.Fields(opts)
		}
		if path == "inventory/movements" {
			v.Choices["kind"] = strings.Fields("all opening purchase adjustment sale return_release")
		}
		if path == "reports/series" {
			v.Choices["g"] = strings.Fields("day week month")
			v.Choices["by"] = strings.Fields("revenue quantity")
		}
		if path == "overview" || path == "reports/series" {
			v.ReportURL = "/reports?from=" + p.from + "&to=" + p.to
			a, _ := time.Parse(time.DateOnly, p.from)
			b, _ := time.Parse(time.DateOnly, p.to)
			if b.Sub(a) > 400*24*time.Hour {
				v.ReportURL += "&g=week"
			}
			points := data.defaults("daily", data["points"]).([]row)
			v.chart(points, path == "reports/series")
			add("Sales trend", "bucket salesCount grossPaisa refundedPaisa netPaisa", points, "")
			if data["top"] != nil {
				add("Top medicines", "productName soldBase baseUnitPlural returnedBase saleCount revenuePaisa", data["top"], "product")
			}
			if data["cashiers"] != nil {
				add("Cashiers", "cashierName salesCount grossPaisa", data["cashiers"], "")
			}
		}
		if data["items"] != nil {
			key := details[path]
			if path == "suppliers" {
				key = "q"
			}
			if path == "inventory/batches" || path == "inventory/movements" {
				key = "product"
			}
			if path == "quarantine" {
				key = "ret"
			}
			add(label(path[strings.LastIndex(path, "/")+1:]), columns[path], data["items"], key)
			page := func(n int) string { q.Set("page", strconv.Itoa(n)); return r.URL.Path + "?" + q.Encode() }
			if p.page > 1 {
				v.Prev = page(p.page - 1)
			}
			if data.n("total") > int64(p.page*p.size) {
				v.Next = page(p.page + 1)
			}
		}
	}
	name := "page"
	if r.Header.Get("HX-Request") == "true" && r.Header.Get("HX-History-Restore-Request") != "true" {
		name = "report"
	}
	var b bytes.Buffer
	if err := tmpl.ExecuteTemplate(&b, name, v); err != nil {
		http.Error(w, "Could not display report.", 500)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(b.Bytes())
}

func displayMoney(n any) string {
	s := money(n)
	if n == nil {
		return s
	}
	prefix, amount, _ := strings.Cut(s, " ")
	whole, part, _ := strings.Cut(amount, ".")
	for i := len(whole) - 3; i > 0; i -= 3 {
		whole = whole[:i] + "," + whole[i:]
	}
	return prefix + " " + whole + "." + part
}
