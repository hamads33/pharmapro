package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
)

func TestReleaseAndStaff(t *testing.T) {
	dsn := os.Getenv("LICENSE_EMPTY_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable migrated licensing DB")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var changed atomic.Bool
	artifact := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if changed.Load() {
			w.Write([]byte("changed"))
			return
		}
		w.Write([]byte("fixture"))
	}))
	defer artifact.Close()
	ids := map[string]string{}
	for name, role := range map[string]string{"author": "super_admin", "publisher": "super_admin", "ops": "operations_admin", "read": "auditor"} {
		var id string
		e := pool.QueryRow(ctx, `WITH a AS (INSERT INTO vendor_admins(email,display_name,role,mfa_secret,mfa_enabled_at) VALUES ($1,$2,$3,'fixture',now()) RETURNING id)
 INSERT INTO vendor_sessions(id_hash,admin_id,scope,expires_at) SELECT $4,id,'full',now()+interval '1 hour' FROM a RETURNING admin_id::text`, name+"@release.test", name, role, sum(name)).Scan(&id)
		if e != nil {
			t.Fatal(e)
		}
		ids[name] = id
	}
	secret := token()
	pub, key, _ := ed25519.GenerateKey(nil)
	licensePub, licenseKey, _ := ed25519.GenerateKey(nil)
	v := vendorAuth{server{db: runtimePool(t, pool), key: licenseKey, kid: "fixturekey"}, secret, vendorCipher(token()), []string{"https://example.test"}, releaseService{"releasekey", key, artifact.Client()}}
	mux := http.NewServeMux()
	v.register(mux)
	mux.HandleFunc("GET /updates/v1/manifest/{channel}", v.s.manifest)
	call := func(name, path string, in object, want int) object {
		t.Helper()
		data, _ := json.Marshal(in)
		method := "POST"
		if in == nil {
			method = "GET"
		}
		r := httptest.NewRequest(method, "/vendor/v1/"+path, strings.NewReader(string(data)))
		r.Header.Set("Origin", "https://example.test")
		r.Header.Set("X-Requested-With", "pharmapro-license-admin")
		r.Header.Set("X-CSRF-Token", csrf(secret, name))
		r.Header.Set("Cookie", "pp_vendor="+name)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s got %d want %d", name, path, w.Code, want)
		}
		var out object
		if json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal("invalid response")
		}
		return out
	}
	call("read", "admins", nil, 403)
	call("author", "admins", nil, 200)
	call("read", "signing-keys", nil, 200)
	for _, user := range call("ops", "staff", nil, 200)["staff"].([]any) {
		if len(user.(map[string]any)) != 4 {
			t.Fatal("staff fields leaked")
		}
	}
	newStaff := object{"email": "newstaff@example.test", "displayName": "Staff", "role": "auditor", "reason": "Test"}
	call("ops", "staff", newStaff, 403)
	id := call("author", "staff", newStaff, 200)["id"].(string)
	call("author", "staff/"+ids["author"]+"/role", object{"role": "auditor", "reason": "Test"}, 403)
	call("author", "staff/"+ids["author"]+"/security", object{"action": "reset_mfa", "reason": "Test"}, 400)
	call("author", "staff/"+id+"/role", object{"role": "support_engineer", "reason": "Test"}, 200)
	call("author", "staff/"+id+"/status", object{"status": "disabled", "reason": "Test"}, 200)
	call("author", "staff/"+id+"/security", object{"action": "reset_password", "reason": "Test"}, 404)
	digest := sha512.Sum512([]byte("fixture"))
	draft := object{"version": "0.2.1", "channel": "stable", "minFromVersion": "0.1.1", "schemaVersion": 1, "protocol": object{"min": 1, "max": 2}, "artifact": object{"file": "PharmaPro-POS-Setup-0.2.1-x64.exe", "url": artifact.URL, "size": 7, "sha512": base64.StdEncoding.EncodeToString(digest[:])}}
	call("read", "releases", draft, 403)
	rel := call("author", "releases", draft, 200)["id"].(string)
	path := "releases/" + rel + "/"
	publish := object{"rolloutPercent": 50}
	call("ops", path+"publish", publish, 403)
	call("author", path+"publish", publish, 403)
	changed.Store(true)
	call("publisher", path+"publish", publish, 409)
	changed.Store(false)
	call("publisher", path+"publish", publish, 200)
	verify := func(seq float64, paused, withdrawn bool) {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", "/updates/v1/manifest/stable", nil))
		var env map[string]string
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &env) != nil {
			t.Fatal("manifest unavailable")
		}
		data, _ := b64.DecodeString(env["payload"])
		sig, _ := b64.DecodeString(env["signature"])
		if !ed25519.Verify(pub, data, sig) || ed25519.Verify(licensePub, data, sig) {
			t.Fatal("invalid signing boundary")
		}
		var p object
		if json.Unmarshal(data, &p) != nil || p["sequence"] != seq || p["rollout"].(map[string]any)["paused"] != paused || p["rollout"].(map[string]any)["withdrawn"] != withdrawn {
			t.Fatal("invalid release state")
		}
	}
	verify(1, false, false)
	call("ops", path+"rollout", object{"percent": 80}, 403)
	call("publisher", path+"rollout", object{"percent": 80}, 200)
	changed.Store(true)
	call("ops", path+"verify", object{}, 200)
	verify(3, true, false)
	call("ops", path+"resume", object{}, 403)
	changed.Store(false)
	call("publisher", path+"resume", object{}, 200)
	call("ops", path+"pause", object{}, 200)
	call("ops", path+"withdraw", object{"reason": "Test"}, 200)
	verify(6, false, true)
	call("publisher", path+"resume", object{}, 409)
	for _, p := range []string{"staff", "releases"} {
		req := httptest.NewRequest("GET", "/vendor/"+p, nil)
		req.Header.Set("Cookie", "pp_vendor=author")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "</html>") {
			t.Fatalf("incomplete page %s", p)
		}
	}
	call("author", "staff/"+ids["ops"]+"/security", object{"action": "revoke_sessions", "reason": "Test"}, 200)
	call("ops", "releases", nil, 401)
}
func TestArtifactClientRejectsPrivateHosts(t *testing.T) {
	if _, e := artifactClient().Get("https://127.0.0.1:1234"); e == nil || !strings.Contains(e.Error(), "unavailable artifact host") {
		t.Fatal(e)
	}
}
