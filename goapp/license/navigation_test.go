package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestVendorRouteRegistration(t *testing.T) {
	mux := http.NewServeMux()
	var v vendorAuth
	v.s.portal(mux)
	v.register(mux)
	for path, want := range map[string]int{"/": 303, "/vendor/company": 401, "/vendor/offline": 401, "/vendor/static/qr.min.js": 200, "/vendor/static/vendor.js": 200, "/vendor/static/portal.css": 200, "/vendor/static/unknown": 404} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Fatalf("%s got %d want %d", path, w.Code, want)
		}
	}
}
func TestLegacyDestination(t *testing.T) {
	for path, want := range map[string]string{
		"/vendor/overview":                        "/vendor/overview",
		"/vendor/support?customerId=cus_12345678": "/vendor/support?customerId=cus_12345678",
		"/vendor/customers/cus_12345678":          "/vendor/customers/cus_12345678",
		"//example.test":                          "/vendor/customers",
		"/vendor/../../admin":                     "/vendor/customers",
		"/vendor/overview?secret=1":               "/vendor/customers",
		"/vendor/overview\nLocation: other":       "/vendor/customers",
	} {
		req := httptest.NewRequest("GET", "/vendor/", nil)
		req.AddCookie(&http.Cookie{Name: "pp_vendor_return", Value: url.QueryEscape(path)})
		w := httptest.NewRecorder()
		if actual := signedInDestination(w, req); actual != want {
			t.Fatalf("got %q want %q", actual, want)
		}
	}
}
func TestSupportFieldValidation(t *testing.T) {
	for _, tc := range []struct {
		op, body string
		valid    bool
	}{
		{"staff/start", `{"targetId":"5aaa7777-3333-4111-8444-222222222222","reason":"Test account"}`, true},
		{"staff/start", `{"targetId":"not-an-id","reason":"Test account"}`, false},
		{"staff/start", `{"targetId":"5aaa7777-3333-4111-8444-222222222222","reason":"Test account","ownerId":"ignored"}`, false},
		{"owner/accounts", `{"customerId":"c","grantId":"5aaa7777-3333-4111-8444-222222222222","reason":"Test account"}`, true},
		{"owner/start", `{"customerId":"c","grantId":"5aaa7777-3333-4111-8444-222222222222","reason":"Test account"}`, false},
		{"owner/request", `{"customerId":"c","reason":"Test account","minutes":61,"scopes":["accounts"]}`, false},
		{"owner/request", `{"customerId":"c","reason":"Test account","minutes":60,"scopes":["accounts"]}`, true},
	} {
		in, ok := parseSupportJSON(strings.NewReader(tc.body), tc.op)
		if (ok && validSupport(in, tc.op)) != tc.valid {
			t.Errorf("unexpected validation on %s", tc.body)
		}
	}
}
