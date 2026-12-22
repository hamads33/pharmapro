package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"golang.org/x/crypto/scrypt"
	"strings"
	"time"
	"unicode/utf16"
)

func digest(s string) []byte { d := sha256.Sum256([]byte(s)); return d[:] }
func mac(key []byte, s string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(s))
	return h.Sum(nil)
}
func random(n int) []byte { b := make([]byte, n); rand.Read(b); return b }
func token() string       { return base64.RawURLEncoding.EncodeToString(random(32)) }
func (a *Server) csrf(v string) string {
	return base64.RawURLEncoding.EncodeToString(mac([]byte(a.Secret), "csrf:"+v))
}
func strong(p, email string) bool {
	n := len(utf16.Encode([]rune(p)))
	local, _, _ := strings.Cut(email, "@")
	chars := map[rune]bool{}
	for _, c := range p {
		chars[c] = true
	}
	return n >= 12 && n <= 256 && len(chars) >= 5 && (len(local) < 4 || !strings.Contains(strings.ToLower(p), strings.ToLower(local)))
}

const prefix = "scrypt$32768$8$1$"

func derive(p string, s []byte) []byte {
	k, e := scrypt.Key([]byte(p), s, 32768, 8, 1, 32)
	if e != nil {
		panic(e)
	}
	return k
}
func hash(p string) string {
	s := random(16)
	return prefix + base64.StdEncoding.EncodeToString(s) + "$" + base64.StdEncoding.EncodeToString(derive(p, s))
}
func matches(p, h string) bool {
	salt, expected, _ := strings.Cut(strings.TrimPrefix(h, prefix), "$")
	s, _ := base64.StdEncoding.DecodeString(salt)
	k, _ := base64.StdEncoding.DecodeString(expected)
	got := derive(p, s)
	return strings.HasPrefix(h, prefix) && len(s) == 16 && hmac.Equal(k, got)
}
func (a *Server) gcm() cipher.AEAD {
	b, e := aes.NewCipher(a.Key)
	if e != nil {
		panic(e)
	}
	g, e := cipher.NewGCM(b)
	if e != nil {
		panic(e)
	}
	return g
}

// Node stores the authentication tag before the ciphertext.
func (a *Server) seal(s []byte) []byte {
	iv := random(12)
	b := a.gcm().Seal(nil, iv, s, nil)
	return append(append(iv, b[len(s):]...), b[:len(s)]...)
}
func (a *Server) open(b []byte) ([]byte, error) {
	if len(b) < 29 {
		return nil, errors.New("invalid encrypted secret")
	}
	return a.gcm().Open(nil, b[:12], append(append([]byte{}, b[28:]...), b[12:28]...), nil)
}
func totp(s []byte, i int64) string {
	h := hmac.New(sha1.New, s)
	h.Write(binary.BigEndian.AppendUint64(nil, uint64(i)))
	b := h.Sum(nil)
	o := b[19] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(b[o:])&0x7fffffff)%1000000)
}
func step(s []byte, code string, last int64) int64 {
	n := time.Now().Unix() / 30
	for i := n - 1; i <= n+1; i++ {
		if i > last && hmac.Equal([]byte(code), []byte(totp(s, i))) {
			return i
		}
	}
	return 0
}
func (a *Server) recovery(c string) []byte {
	return mac(a.Key, "recovery:"+strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(c)))
}
