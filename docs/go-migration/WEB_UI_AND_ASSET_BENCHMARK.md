# Browser and asset evidence

[Asset inventory](ASSETS.csv) measures selected local files. Legacy owner JavaScript and CSS total 339222 bytes, 101667 gzip. HTMX, owner script and CSS total 55780 bytes, 18550 gzip. This reduces compressed static bytes by 81.8%. Dynamic HTML, fonts, headers, cache behavior and subsequent requests are excluded. This comparison cannot predict full page transfer or rendering time.

The overview template benchmark improved from 4.224 ms, 192279 B and 6698 allocations per operation to 2.303 ms, 98655 B and 3399 allocations. See [owner evidence and reproduction](../../goapp/owner/evidence/README.md) for viewport captures and methodology.

Chromium checks exercised origin handling, cookies, filters, history, detail navigation and JavaScript-disabled behavior. The original referrer policy yielded a null origin and broke form submission. The revised same-origin policy passed the exercised flow. Vendor browser coverage, assisted navigation, additional browser engines and physical device checks remain open.
