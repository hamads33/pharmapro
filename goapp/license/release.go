package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"
)

type releaseService struct {
	kid    string
	key    ed25519.PrivateKey
	client *http.Client
}

var artifactSlot = make(chan struct{}, 1)
var hash512Pattern = regexp.MustCompile("^[a-zA-Z0-9+/]{86}==$")
var denyRanges = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("2001::/32"),
}

func artifactClient() *http.Client {
	dial := net.Dialer{Timeout: 10 * time.Second}
	transport := &http.Transport{DisableCompression: true, DisableKeepAlives: true, TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 20 * time.Second}
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, e := net.SplitHostPort(addr)
		if e != nil {
			return nil, e
		}
		ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if e != nil {
			return nil, e
		}
		for _, ip := range ips {
			ip = ip.Unmap()
			if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" {
				continue
			}
			denied := false
			for _, r := range denyRanges {
				if r.Contains(ip) {
					denied = true
					break
				}
			}
			if denied {
				continue
			}
			conn, e := dial.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if e == nil {
				return conn, nil
			}
		}
		return nil, errors.New("unavailable artifact host")
	}
	return &http.Client{Transport: transport, Timeout: 900 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
func artifactURL(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && strings.HasPrefix(raw, "https://") && u.Hostname() != "" && u.User == nil && u.Fragment == ""
}

type verification struct {
	url, hash, detail string
	size              int64
	match             bool
}

// Verify outside the transaction. Recheck session, privilege, artifact identity and state under lock before signing.
func (v vendorAuth) preflight(ctx context.Context, id, session string, publish bool) (verification, error) {
	var check verification
	var channel, author, adminID, role string
	e := v.s.db.QueryRow(ctx, `SELECT r.artifact_url,r.artifact_sha512,r.artifact_size,r.channel,r.created_by::text,a.id::text,a.role FROM vendor_sessions s JOIN vendor_admins a ON s.admin_id=a.id CROSS JOIN releases r
WHERE s.id_hash=$1 AND s.scope='full' AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '2 hours' AND a.status='active' AND a.mfa_enabled_at IS NOT NULL AND s.impersonated_admin_id IS NULL AND s.owner_support IS NULL AND a.role IN ('super_admin','operations_admin') AND r.id=$2`, sum(session), id).Scan(&check.url, &check.hash, &check.size, &channel, &author, &adminID, &role)
	if errors.Is(e, pgx.ErrNoRows) {
		return check, nil
	}
	if e != nil {
		return check, e
	}
	if publish && channel == "stable" && (role != "super_admin" || author == adminID) {
		return verification{}, nil
	}
	select {
	case artifactSlot <- struct{}{}:
		defer func() { <-artifactSlot }()
	default:
		return check, errors.New("artifact verification busy")
	}
	check.detail = "artifact unreachable"
	if !artifactURL(check.url) || check.size < 1 || check.size > 1000000000 || v.release.client == nil {
		return check, nil
	}
	req, e := http.NewRequestWithContext(ctx, "GET", check.url, nil)
	if e != nil {
		return check, nil
	}
	res, e := v.release.client.Do(req)
	if e != nil {
		return check, nil
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return check, nil
	}
	h := sha512.New()
	n, e := io.Copy(h, io.LimitReader(res.Body, check.size+1))
	if e != nil {
		return check, nil
	}
	check.match = n == check.size && base64.StdEncoding.EncodeToString(h.Sum(nil)) == check.hash
	if check.match {
		check.detail = "stored artifact matches"
	} else {
		check.detail = "stored artifact differs from the release"
	}
	return check, nil
}

const releaseCols = "id channel version minFromVersion schemaVersion protocol artifact notes status rolloutPercent sequence signingKid createdBy createdAt publishedBy publishedAt"
const releaseSQL = `SELECT id,channel,version,min_from_version,schema_version,jsonb_build_object('min',protocol_min,'max',protocol_max),
 jsonb_build_object('file',artifact_file,'url',artifact_url,'sha512',artifact_sha512,'size',artifact_size),notes,status,rollout_percent,sequence,signing_kid,created_by::text,created_at,published_by::text,published_at FROM releases`

func releaseList(u vendorTx, in object) (object, error) {
	rows, e := u.query(releaseCols, releaseSQL+" ORDER BY created_at DESC")
	return object{"releases": rows}, e
}
func draft(u vendorTx, in object) (object, error) {
	channel, _ := in["channel"].(string)
	version, _ := in["version"].(string)
	minVersion, _ := in["minFromVersion"].(string)
	schema, sok := number(in, "schemaVersion", 2147483647, -1)
	protocol, _ := in["protocol"].(map[string]any)
	artifact, _ := in["artifact"].(map[string]any)
	min, mok := number(protocol, "min", 2147483647, -1)
	max, xok := number(protocol, "max", 2147483647, -1)
	size, zok := number(artifact, "size", 1000000000, -1)
	file, _ := artifact["file"].(string)
	raw, _ := artifact["url"].(string)
	hash, _ := artifact["sha512"].(string)
	notes, nok := in["notes"].(string)
	if len(protocol) != 2 || len(artifact) != 4 || !sok || !mok || !xok || !zok || min > max || !appVersion.MatchString(version) || !appVersion.MatchString(minVersion) || file != "PharmaPro-POS-Setup-"+version+"-x64.exe" || !artifactURL(raw) || !hash512Pattern.MatchString(hash) || !nok && in["notes"] != nil || len(utf16.Encode([]rune(notes))) > 4000 || channel != "internal" && channel != "pilot" && channel != "stable" {
		return nil, bad
	}
	id := "rel_" + b64.EncodeToString(randomBytes(12))
	_, e := u.tx.Exec(u.ctx, `INSERT INTO releases(id,channel,version,min_from_version,schema_version,protocol_min,protocol_max,artifact_file,artifact_url,artifact_sha512,artifact_size,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, id, channel, version, minVersion, schema, min, max, file, raw, hash, size, notes, u.adminID)
	if duplicate(e) {
		return nil, problem{409, "exists", "Version " + version + " already exists on " + channel + "."}
	}
	if e != nil {
		return nil, e
	}
	return object{"id": id}, u.audit("release.created", "", "", "", object{"releaseId": id, "channel": channel, "version": version})
}
func (v vendorAuth) changeRelease(u vendorTx, in object, op string) (object, error) {
	rows, e := u.query(releaseCols, releaseSQL+" WHERE id=$1 FOR UPDATE", u.id)
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, missing
	}
	row := rows[0]
	channel := row["channel"].(string)
	state := row["status"].(string)
	pct := int(row["rolloutPercent"].(int32))
	action, reason := "", ""
	if channel == "stable" && (op == "publish" || op == "resume" || op == "rollout") {
		if u.role != "super_admin" {
			return nil, problem{403, "forbidden", "Only a Vendor Super Admin can publish to Stable."}
		}
		if op == "publish" && row["createdBy"] == u.adminID {
			return nil, problem{403, "separation_of_duties", "A different Super Admin must publish a Stable release you created."}
		}
	}
	artifact := row["artifact"].(map[string]any)
	check := u.check
	if op == "publish" || op == "verify" {
		if check.url != artifact["url"] || check.hash != artifact["sha512"] || float64(check.size) != artifact["size"] {
			return nil, problem{409, "conflict", "Verify the stored artifact again."}
		}
	}
	conflict := problem{409, "conflict", "This release state does not allow that operation."}
	switch op {
	case "verify":
		if check.match || state != "published" {
			action = "release.artifact_verified"
			if !check.match {
				action = "release.artifact_mismatch"
			}
			return object{"ok": check.match, "detail": check.detail, "verified": true}, u.audit(action, "", "", "", object{"releaseId": u.id, "detail": check.detail})
		}
		state, action, reason = "paused", "release.artifact_mismatch_paused", check.detail
	case "publish", "rollout":
		key := "percent"
		if op == "publish" {
			key = "rolloutPercent"
		}
		var ok bool
		pct, ok = number(in, key, 100, -1)
		if n, exists := in[key].(float64); exists && n == 0 {
			pct = 0
			ok = true
		}
		if !ok {
			return nil, bad
		}
		if op == "publish" {
			if state != "draft" {
				return nil, conflict
			}
			if !check.match {
				if e = u.audit("release.publish_refused", "", "", "", object{"releaseId": u.id, "detail": check.detail}); e != nil {
					return nil, e
				}
				if e = u.tx.Commit(u.ctx); e != nil {
					return nil, e
				}
				return nil, problem{409, "artifact_mismatch", "The stored installer cannot be published: " + check.detail + "."}
			}
			state, action = "published", "release.published"
		} else {
			if state == "draft" || state == "withdrawn" {
				return nil, conflict
			}
			action = "release.rollout_changed"
		}
	case "pause":
		if state != "published" {
			return nil, conflict
		}
		state, action = "paused", "release.paused"
	case "resume":
		if state != "paused" {
			return nil, conflict
		}
		state, action = "published", "release.resumed"
	case "withdraw":
		if state == "draft" || state == "withdrawn" {
			return nil, conflict
		}
		var ok bool
		reason, ok = str(in, "reason", 3, 500)
		if !ok {
			return nil, bad
		}
		state, action, pct = "withdrawn", "release.withdrawn", 0
	default:
		return nil, bad
	}
	signer := v.release
	if len(signer.key) != ed25519.PrivateKeySize || signer.kid == v.s.kid || signer.key.Equal(v.s.key) {
		return nil, problem{503, "unavailable", "No release-signing key is configured on this server."}
	}
	var overlap bool
	if e = u.tx.QueryRow(u.ctx, "SELECT EXISTS(SELECT 1 FROM signing_keys WHERE public_key=$1 OR kid=$2)", b64.EncodeToString(signer.key.Public().(ed25519.PublicKey)), signer.kid).Scan(&overlap); e != nil || overlap {
		return nil, errors.New("release signing key overlaps licensing keys")
	}
	if _, e = u.tx.Exec(u.ctx, "SELECT pg_advisory_xact_lock(hashtext($1))", "release-channel:"+channel); e != nil {
		return nil, e
	}
	var sequence int
	if e = u.tx.QueryRow(u.ctx, "SELECT COALESCE(max(sequence),0)+1 FROM releases WHERE channel=$1", channel).Scan(&sequence); e != nil {
		return nil, e
	}
	now := time.Now()
	expires := now.Add(24 * time.Hour)
	if artifact["size"].(float64) > 1e9 || !artifactURL(artifact["url"].(string)) {
		return nil, bad
	}
	artifact["os"] = "win32"
	artifact["arch"] = "x64"
	manifest := object{"schema": "pharmapro.release", "v": 1, "appId": "pk.pharmapro.pos", "kid": signer.kid, "releaseId": u.id, "channel": channel, "version": row["version"], "minFromVersion": row["minFromVersion"], "schemaVersion": row["schemaVersion"], "protocol": row["protocol"], "artifact": artifact, "rollout": object{"percent": pct, "paused": state == "paused", "withdrawn": state == "withdrawn"}, "sequence": sequence, "publishedAt": isoTime(&now), "expiresAt": isoTime(&expires), "notes": row["notes"]}
	data, e := json.Marshal(manifest)
	if e != nil {
		return nil, e
	}
	signed := object{"format": "pharmapro-release-v1", "kid": signer.kid, "payload": b64.EncodeToString(data), "signature": b64.EncodeToString(ed25519.Sign(signer.key, data))}
	_, e = u.tx.Exec(u.ctx, `UPDATE releases SET status=$2,rollout_percent=$3,sequence=$4,signed_manifest=$5,signing_kid=$6,published_by=COALESCE(published_by,$7),published_at=COALESCE(published_at,$8),updated_at=now() WHERE id=$1`, u.id, state, pct, sequence, signed, signer.kid, u.adminID, now)
	if e != nil {
		return nil, e
	}
	details := object{"releaseId": u.id, "channel": channel, "version": row["version"], "rollout": pct, "sequence": sequence}
	if reason != "" {
		details["reason"] = reason
	}
	if e = u.audit(action, "", "", "", details); e != nil {
		return nil, e
	}
	if op == "verify" {
		return object{"ok": false, "verified": true, "detail": reason}, nil
	}
	rows, e = u.query(releaseCols, releaseSQL+" WHERE id=$1", u.id)
	if e != nil {
		return nil, e
	}
	return rows[0], nil
}
