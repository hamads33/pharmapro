package main

import (
	"net"
	"net/http"
)

// A loopback reverse proxy must overwrite X-Real-IP. Never trust a client-provided list.
func proxyIdentity(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !net.ParseIP(host).IsLoopback() {
		return false
	}
	real := net.ParseIP(r.Header.Get("X-Real-IP"))
	if real == nil {
		return false
	}
	r.RemoteAddr = net.JoinHostPort(real.String(), "0")
	return true
}
