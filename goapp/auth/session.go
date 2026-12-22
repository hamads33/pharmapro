package auth

import (
	"crypto/hmac"
	"errors"
	"github.com/jackc/pgx/v5"
	"net/http"
)

// Fetch the identity and touch an active session in a single round trip.
// The read path should never fetch the account's password hash or encrypted secret.
func (a *Server) session(r *http.Request) result {
	value := cookie(r)
	if value == "" {
		return denied
	}
	var b account
	err := a.Pool.QueryRow(r.Context(), `
 WITH current_owner AS MATERIALIZED (
  SELECT a.id,a.email,a.display_name,a.mfa_enabled FROM owner_accounts a
  JOIN owner_sessions s ON a.id=s.account_id WHERE s.id_hash=$1 AND s.revoked_at IS NULL
   AND s.expires_at>now() AND s.last_seen_at>now()-interval '8 hours' AND a.status='active'
 ), touch AS (
  UPDATE owner_sessions SET last_seen_at=now() WHERE id_hash=$1 AND revoked_at IS NULL
   AND last_seen_at<now()-interval '60 seconds' AND EXISTS(SELECT 1 FROM current_owner)
 )
 SELECT id,email,display_name,mfa_enabled,(SELECT count(*) FROM owner_recovery_codes
  WHERE account_id=current_owner.id AND used_at IS NULL) FROM current_owner`, digest(value)).Scan(&b.ID, &b.Email, &b.Name, &b.Enabled, &b.Left)
	if errors.Is(err, pgx.ErrNoRows) {
		return denied
	}
	if err != nil {
		return busy
	}
	return ok(a.me(b, value))
}
func (a *Server) SupportIdentity(w http.ResponseWriter, r *http.Request) (string, []byte, bool) {
	res := a.session(r)
	if res.status != 200 {
		send(w, res)
		return "", nil, false
	}
	if !res.body["mfa"].(M)["enabled"].(bool) {
		send(w, fail(403, "mfa_required", "Two-step verification is required."))
		return "", nil, false
	}
	if r.Method != "GET" && (!a.allowed(r) || r.Header.Get("X-Requested-With") != "pharmapro-dashboard" || !hmac.Equal([]byte(res.body["csrfToken"].(string)), []byte(r.Header.Get("X-CSRF-Token")))) {
		send(w, csrfErr)
		return "", nil, false
	}
	return res.body["account"].(M)["id"].(string), digest(cookie(r)), true
}
