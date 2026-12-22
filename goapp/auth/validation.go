package auth

import (
	"regexp"
	"strings"
	"unicode/utf16"
)

var emailPattern = regexp.MustCompile("^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$")
var codePattern = regexp.MustCompile("^[0-9]{6}$")
var tokenPattern = regexp.MustCompile("^[A-Za-z0-9_-]+$")

func validation(op string, in map[string]string) *result {
	fields := map[string]string{}
	first := ""
	reject := func(k, msg string) {
		if first == "" {
			first = msg
		}
		fields[k] = msg
	}
	check := func(k string, min, max int) {
		v, found := in[k]
		n := len(utf16.Encode([]rune(v)))
		if !found || n < min || n > max {
			reject(k, "Invalid "+k)
		}
	}
	if code, present := in["code"]; present {
		in["code"] = strings.TrimSpace(code)
	}
	switch op {
	case "login":
		if !emailPattern.MatchString(strings.TrimSpace(in["email"])) || len(in["email"]) > 200 {
			reject("email", "Invalid email address")
		}
		check("password", 1, 256)
	case "password-token":
		if len(in["token"]) != 32 || !tokenPattern.MatchString(in["token"]) {
			reject("token", "Invalid token")
		}
		check("password", 0, 256)
	case "change-password":
		check("currentPassword", 1, 256)
		check("newPassword", 0, 256)
		if _, ok := in["code"]; ok {
			check("code", 0, 20)
		}
	case "mfa/verify":
		if len(in["challenge"]) != 43 || !tokenPattern.MatchString(in["challenge"]) {
			reject("challenge", "Invalid challenge")
		}
		check("code", 6, 20)
	case "mfa/setup":
		check("password", 1, 256)
	case "mfa/enable":
		if !codePattern.MatchString(in["code"]) {
			reject("code", "Enter the 6-digit code")
		}
	case "mfa/disable", "mfa/recovery-codes":
		check("password", 1, 256)
		check("code", 6, 20)
	}
	if first == "" {
		return nil
	}
	v := fail(400, "invalid_request", first)
	v.body["fieldErrors"] = fields
	return &v
}
