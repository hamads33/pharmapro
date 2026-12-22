package main

import (
	"net/http/httptest"
	"testing"
)

func TestProxy(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Real-IP", "2001:db8::1")
	if proxyIdentity(r) {
		t.Fatal("trusted remote proxy")
	}
	r.RemoteAddr = "127.0.0.1:1024"
	if !proxyIdentity(r) || r.RemoteAddr != "[2001:db8::1]:0" {
		t.Fatal(r.RemoteAddr)
	}
	r.RemoteAddr = "[::1]:1024"
	r.Header.Set("X-Real-IP", "192.0.2.1, 192.0.2.2")
	if proxyIdentity(r) {
		t.Fatal("trusted address list")
	}
}
