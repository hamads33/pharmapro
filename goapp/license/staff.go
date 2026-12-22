package main

import (
	"errors"
	"github.com/jackc/pgx/v5/pgconn"
	"regexp"
	"strings"
)

func keysList(u vendorTx, in object) (object, error) {
	keys, e := u.query("kid algorithm public_key status created_at activated_at retired_at", "SELECT kid,algorithm,public_key,status,created_at,activated_at,retired_at FROM signing_keys ORDER BY created_at")
	return object{"keys": keys}, e
}
func adminsList(u vendorTx, in object) (object, error) {
	admins, e := u.query("id email displayName role status mfaEnabled", "SELECT id::text,email,display_name,role,status,mfa_enabled_at IS NOT NULL FROM vendor_admins ORDER BY created_at")
	return object{"admins": admins}, e
}
func staffList(u vendorTx, in object) (object, error) {
	cols := "id displayName role status"
	sql := "SELECT id::text,display_name,role,status"
	if u.role == "super_admin" {
		cols += " email mfaEnabled createdAt lastSignInAt"
		sql += ",email,mfa_enabled_at IS NOT NULL,created_at,(SELECT max(created_at) FROM vendor_sessions s WHERE s.admin_id=a.id)"
	}
	staff, e := u.query(cols, sql+" FROM vendor_admins a ORDER BY status,role,display_name")
	roles := []object{}
	for _, r := range []string{"super_admin", "operations_admin", "support_engineer", "license_manager", "auditor"} {
		roles = append(roles, object{"id": r, "label": roleLabels[r], "permissions": permissions(r, "full")})
	}
	return object{"staff": staff, "roles": roles}, e
}

var addressPattern = regexp.MustCompile("^[^@[:space:]]+@[^@[:space:]]+[.][A-Za-z]{2,}$")

func (u vendorTx) issueToken(id, purpose string) (string, error) {
	value := token()
	_, e := u.tx.Exec(u.ctx, "INSERT INTO vendor_tokens(token_hash,admin_id,purpose,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')", sum(value), id, purpose)
	return value, e
}
func duplicate(e error) bool { var pg *pgconn.PgError; return errors.As(e, &pg) && pg.Code == "23505" }
func createStaff(u vendorTx, in object) (object, error) {
	role, _ := in["role"].(string)
	email, ok := str(in, "email", 1, 200)
	email = strings.ToLower(email)
	name, nok := str(in, "displayName", 1, 120)
	reason, rok := str(in, "reason", 3, 500)
	if roleLabels[role] == "" || !ok || !nok || !rok || !addressPattern.MatchString(email) {
		return nil, bad
	}
	var id string
	e := u.tx.QueryRow(u.ctx, "INSERT INTO vendor_admins(email,display_name,role) VALUES($1,$2,$3) RETURNING id::text", email, name, role).Scan(&id)
	if duplicate(e) {
		return nil, problem{409, "exists", "A staff account with this e-mail already exists."}
	}
	if e != nil {
		return nil, e
	}
	if e = u.audit("vendor.staff.created", "", "", "", object{"staffId": id, "role": role, "email": email, "reason": reason}); e != nil {
		return nil, e
	}
	token, e := u.issueToken(id, "setup")
	return object{"id": id, "setupToken": token}, e
}
func changeStaff(u vendorTx, in object, op string) (object, error) {
	reason, ok := str(in, "reason", 3, 500)
	if !ok {
		return nil, bad
	}
	if u.id == u.adminID {
		if op == "security" {
			return nil, problem{400, "self_change", "Ask another Super Admin to change your security access."}
		}
		return nil, problem{403, "separation_of_duties", "Ask another Super Admin to change your account."}
	}
	var email, role, status string
	if e := u.tx.QueryRow(u.ctx, "SELECT email,role,status FROM vendor_admins WHERE id::text=$1 FOR UPDATE", u.id).Scan(&email, &role, &status); e != nil {
		return nil, e
	}
	details := object{"staffId": u.id, "email": email, "reason": reason}
	out := object{"ok": true}
	var action string
	var e error
	switch op {
	case "role":
		next, _ := in["role"].(string)
		if roleLabels[next] == "" {
			return nil, bad
		}
		details["from"] = role
		details["to"] = next
		action = "role_changed"
		if next == "super_admin" {
			action = "granted_super_admin"
		}
		_, e = u.tx.Exec(u.ctx, "UPDATE vendor_admins SET role=$2 WHERE id=$1", u.id, next)
	case "status":
		next, _ := in["status"].(string)
		if next != "active" && next != "disabled" {
			return nil, bad
		}
		action = "enabled"
		if next == "disabled" {
			action = "disabled"
		}
		_, e = u.tx.Exec(u.ctx, "UPDATE vendor_admins SET status=$2 WHERE id=$1", u.id, next)
	case "security":
		if status != "active" {
			return nil, missing
		}
		details = object{"targetId": u.id, "reason": reason}
		action, _ = in["action"].(string)
		switch action {
		case "revoke_sessions":
		case "reset_password":
			out["setupToken"], e = u.issueToken(u.id, "reset")
		case "reset_mfa":
			_, e = u.tx.Exec(u.ctx, "UPDATE vendor_admins SET mfa_secret=NULL,mfa_enabled_at=NULL,mfa_pending_secret=NULL,mfa_pending_until=NULL,mfa_last_step=0 WHERE id=$1", u.id)
			if e == nil {
				_, e = u.tx.Exec(u.ctx, "INSERT INTO license_audit(actor,admin_id,action,details) VALUES('vendor',$1,'vendor.mfa.reset',$2)", u.id, object{"reason": reason})
			}
		default:
			return nil, bad
		}
	default:
		return nil, bad
	}
	if e != nil {
		if strings.Contains(e.Error(), "last active vendor super admin") {
			return nil, problem{409, "last_super_admin", "The last active Super Admin must stay."}
		}
		return nil, e
	}
	if action != "enabled" {
		if _, e = u.tx.Exec(u.ctx, "UPDATE vendor_sessions SET revoked_at=now() WHERE admin_id=$1 AND revoked_at IS NULL", u.id); e != nil {
			return nil, e
		}
		if _, e = u.tx.Exec(u.ctx, "UPDATE vendor_mfa_challenges SET used_at=now() WHERE admin_id=$1 AND used_at IS NULL", u.id); e != nil {
			return nil, e
		}
	}
	return out, u.audit("vendor.staff."+action, "", "", "", details)
}
