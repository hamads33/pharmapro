package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"golang.org/x/crypto/scrypt"
	"strconv"
	"strings"
	"time"
)

func randomBytes(n int) []byte { v := make([]byte, n); rand.Read(v); return v }
func token() string            { return b64.EncodeToString(randomBytes(32)) }
func sum(v string) []byte      { h := sha256.Sum256([]byte(v)); return h[:] }
func csrf(secret, session string) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte("vendor-csrf:" + session))
	return b64.EncodeToString(m.Sum(nil))
}
func totp(seed []byte, step int64) string {
	m := hmac.New(sha1.New, seed)
	m.Write(binary.BigEndian.AppendUint64(nil, uint64(step)))
	d := m.Sum(nil)
	idx := d[19] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(d[idx:])&0x7fffffff)%1000000)
}
func validStep(seed []byte, code string, last int64) int64 {
	now := time.Now().Unix() / 30
	var result int64
	for n := now - 1; n <= now+1; n++ {
		if hmac.Equal([]byte(totp(seed, n)), []byte(strings.TrimSpace(code))) && n > last {
			result = n
		}
	}
	return result
}
func vendorCipher(config string) cipher.AEAD {
	block, _ := aes.NewCipher(sum("pharmapro-owner-mfa-v1:" + config))
	aead, err := cipher.NewGCM(block)
	if err != nil {
		panic(err)
	}
	return aead
}

// Legacy Node stores nonce, tag, ciphertext. Go appends the tag after ciphertext.
func seal(a cipher.AEAD, seed []byte) []byte {
	iv := randomBytes(12)
	body := a.Seal(nil, iv, seed, nil)
	return append(append(iv, body[len(seed):]...), body[:len(seed)]...)
}
func unseal(a cipher.AEAD, data []byte) ([]byte, error) {
	if len(data) != 48 {
		return nil, fmt.Errorf("invalid vendor secret")
	}
	return a.Open(nil, data[:12], append(append([]byte{}, data[28:]...), data[12:28]...), nil)
}

// Reserve at most one vendor password derivation at a time.
var passwordSlot = make(chan struct{}, 1)

func passwordMatches(password, stored string) bool {
	parts := strings.Split(stored, "$")
	n, r, p := 32768, 8, 1
	salt := make([]byte, 16)
	var expected []byte
	if len(parts) == 6 && parts[0] == "scrypt" {
		n, _ = strconv.Atoi(parts[1])
		r, _ = strconv.Atoi(parts[2])
		p, _ = strconv.Atoi(parts[3])
		salt, _ = base64.StdEncoding.DecodeString(parts[4])
		expected, _ = base64.StdEncoding.DecodeString(parts[5])
		if n < 2 || n > 65536 || r < 1 || r > 8 || p < 1 || p > 4 || len(salt) != 16 {
			return false
		}
	}
	key, err := scrypt.Key([]byte(password), salt, n, r, p, 32)
	return err == nil && hmac.Equal(key, expected)
}
func hashPassword(password string) (string, error) {
	salt := randomBytes(16)
	key, err := scrypt.Key([]byte(password), salt, 32768, 8, 1, 32)
	if err != nil {
		return "", err
	}
	return "scrypt$32768$8$1$" + base64.StdEncoding.EncodeToString(salt) + "$" + base64.StdEncoding.EncodeToString(key), nil
}
