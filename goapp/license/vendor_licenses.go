package main

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf16"
)

type terms struct{ days, warning, grace, emergency int }

var defaults = map[string]terms{"trial": {14, 3, 0, 0}, "monthly": {31, 7, 30, 7}, "annual": {365, 30, 30, 7}, "lifetime": {0, 0, 30, 7}}

func newKey() string {
	body := crockford.EncodeToString(randomBytes(15))
	n := 0
	for i := range body {
		n += (i + 1) * strings.IndexByte(alphabet, body[i])
	}
	body += string(alphabet[n%32])
	out := "PPRO"
	for i := 0; i < 25; i += 5 {
		out += "-" + body[i:i+5]
	}
	return out
}
func endDate(start time.Time, kind string, in object) (*time.Time, error) {
	d, ok := defaults[kind]
	if !ok {
		return nil, bad
	}
	days, nok := number(in, "durationDays", 3660, d.days)
	expiry, eok := date(in, "expiresAt")
	if !nok || !eok {
		return nil, bad
	}
	if kind == "lifetime" {
		return nil, nil
	}
	if expiry == nil {
		x := start.Add(time.Duration(days) * 24 * time.Hour)
		expiry = &x
	}
	return expiry, nil
}
func newLicense(u vendorTx, in object) (object, error) {
	customer, cok := str(in, "customerId", 1, 64)
	kind, _ := in["type"].(string)
	reason, rok := str(in, "reason", 0, 500)
	devices, dok := number(in, "maxDevices", 1000, 1)
	branches, bok := number(in, "maxBranches", 1000, 1)
	start, sok := date(in, "validFrom")
	if !cok || !rok || !dok || !bok || !sok {
		return nil, bad
	}
	if start == nil {
		x := time.Now().Truncate(time.Millisecond)
		start = &x
	}
	expiry, e := endDate(*start, kind, in)
	if e != nil {
		return nil, e
	}
	if expiry != nil && !expiry.After(*start) {
		return nil, problem{400, "invalid_terms", "The end date must be after the start date."}
	}
	var active bool
	if e = u.tx.QueryRow(u.ctx, "SELECT EXISTS(SELECT 1 FROM license_customers WHERE id=$1 AND status='active' FOR SHARE)", customer).Scan(&active); e != nil {
		return nil, e
	}
	if !active {
		return nil, problem{404, "not_found", "Active customer not found."}
	}
	id, key := randomID("lic"), newKey()
	p := defaults[kind]
	_, e = u.tx.Exec(u.ctx, `INSERT INTO licenses(id,customer_id,key_hash,key_hint,type,status,max_devices,max_branches,valid_from,expires_at,renewal_warning_days,grace_days,emergency_days,created_by) VALUES($1,$2,$3,$4,$5,'active',$6,$7,$8,$9,$10,$11,$12,$13)`, id, customer, keyHash(key), key[len(key)-5:], kind, devices, branches, start, expiry, p.warning, p.grace, p.emergency, u.adminID)
	if e != nil {
		return nil, e
	}
	if reason == "" {
		reason = kind + " licence issued"
	}
	if _, e = u.tx.Exec(u.ctx, `INSERT INTO license_status_changes(license_id,change,to_status,to_expiry,reason,admin_id) VALUES($1,'issued','active',$2,$3,$4)`, id, expiry, reason, u.adminID); e != nil {
		return nil, e
	}
	action := "license.issued"
	if kind == "trial" {
		action = "license.trial_issued"
	}
	return object{"licenseId": id, "licenseKey": key}, u.audit(action, customer, id, "", object{"type": kind, "expiresAt": isoTime(expiry), "maxDevices": devices, "maxBranches": branches})
}
func changeLicense(u vendorTx, in object, op string) (object, error) {
	reason, ok := str(in, "reason", 3, 500)
	if !ok {
		return nil, bad
	}
	var customer, kind, status string
	var start time.Time
	var end *time.Time
	var devices, branches int
	e := u.tx.QueryRow(u.ctx, `SELECT customer_id,type,status,valid_from,expires_at,max_devices,max_branches FROM licenses WHERE id=$1 FOR UPDATE`, u.id).Scan(&customer, &kind, &status, &start, &end, &devices, &branches)
	if e != nil {
		return nil, e
	}
	toStatus, toEnd := status, end
	var change string
	if status == "revoked" && op != "terms" {
		return nil, problem{409, "revoked", "A revoked licence cannot be changed. Issue a new licence."}
	}
	switch op {
	case "status":
		toStatus, _ = in["status"].(string)
		if toStatus != "active" && toStatus != "suspended" && toStatus != "revoked" {
			return nil, bad
		}
		if status == toStatus {
			return nil, problem{409, "unchanged", "The licence is already " + status + "."}
		}
		change = toStatus
		if change == "active" {
			change = "reinstated"
		}
		_, e = u.tx.Exec(u.ctx, "UPDATE licenses SET status=$2,updated_at=now() WHERE id=$1", u.id, toStatus)
	case "renew":
		if kind == "lifetime" {
			return nil, problem{409, "lifetime", "Lifetime licences do not need renewal."}
		}
		explicit, eok := date(in, "expiresAt")
		days, dok := number(in, "extendDays", 3660, 0)
		if !eok || !dok || explicit == nil && days == 0 {
			return nil, bad
		}
		toEnd = explicit
		if toEnd == nil {
			base := time.Now().Truncate(time.Millisecond)
			if end.After(base) {
				base = *end
			}
			x := base.Add(time.Duration(days) * 24 * time.Hour)
			toEnd = &x
		}
		if !toEnd.After(*end) {
			return nil, problem{400, "invalid_terms", "The new end date must be later than the current one."}
		}
		change = "renewed"
		_, e = u.tx.Exec(u.ctx, "UPDATE licenses SET expires_at=$2,updated_at=now() WHERE id=$1", u.id, toEnd)
	case "convert":
		next, _ := in["type"].(string)
		toEnd, e = endDate(time.Now().Truncate(time.Millisecond), next, in)
		if e != nil {
			return nil, e
		}
		if toEnd != nil && !toEnd.After(start) {
			return nil, problem{400, "invalid_terms", "The end date must be after the start date."}
		}
		p := defaults[next]
		change = "converted"
		reason = kind + " → " + next + ": " + reason
		_, e = u.tx.Exec(u.ctx, `UPDATE licenses SET type=$2,expires_at=$3,renewal_warning_days=$4,grace_days=$5,emergency_days=$6,updated_at=now() WHERE id=$1`, u.id, next, toEnd, p.warning, p.grace, p.emergency)
	case "terms":
		d, dok := number(in, "maxDevices", 1000, -1)
		b, bok := number(in, "maxBranches", 1000, -1)
		if !dok || !bok {
			return nil, bad
		}
		var active int
		if e = u.tx.QueryRow(u.ctx, "SELECT count(*) FROM installations WHERE license_id=$1 AND status='active'", u.id).Scan(&active); e != nil {
			return nil, e
		}
		if d < active {
			return nil, problem{409, "devices_in_use", fmt.Sprintf("%d computers are active; release some before lowering the limit.", active)}
		}
		change = "terms_changed"
		reason += fmt.Sprintf(" (devices %d → %d, branches %d → %d)", devices, d, branches, b)
		_, e = u.tx.Exec(u.ctx, "UPDATE licenses SET max_devices=$2,max_branches=$3,updated_at=now() WHERE id=$1", u.id, d, b)
	default:
		return nil, bad
	}
	if e != nil {
		return nil, e
	}
	if len(utf16.Encode([]rune(reason))) > 500 {
		return nil, bad
	}
	_, e = u.tx.Exec(u.ctx, `INSERT INTO license_status_changes(license_id,change,from_status,to_status,from_expiry,to_expiry,reason,admin_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, u.id, change, status, toStatus, end, toEnd, reason, u.adminID)
	if e != nil {
		return nil, e
	}
	if e = u.audit("license."+change, customer, u.id, "", object{"fromStatus": status, "toStatus": toStatus, "fromExpiry": isoTime(end), "toExpiry": isoTime(toEnd), "reason": reason}); e != nil {
		return nil, e
	}
	return licenseDetail(u, in)
}
func changeInstallation(u vendorTx, in object) (object, error) {
	reason, ok := str(in, "reason", 3, 500)
	if !ok {
		return nil, bad
	}
	var customer, license, device, status string
	var restricted bool
	if e := u.tx.QueryRow(u.ctx, `SELECT l.customer_id,l.id,i.device_id,i.status,i.restricted FROM licenses l JOIN installations i ON l.id=i.license_id WHERE i.id=$1 FOR UPDATE OF l,i`, u.id).Scan(&customer, &license, &device, &status, &restricted); e != nil {
		return nil, e
	}
	details := object{"reason": reason}
	out := object{"ok": true}
	action := "installation.released"
	if flag, set := in["restricted"].(bool); set {
		if status != "active" {
			return nil, problem{409, "released", "An unpaired computer cannot be restricted."}
		}
		if restricted == flag {
			return nil, problem{409, "unchanged", "This restriction is already set."}
		}
		if _, e := u.tx.Exec(u.ctx, "UPDATE installations SET restricted=$2,restriction_reason=$3,restriction_changed_at=now() WHERE id=$1", u.id, flag, reason); e != nil {
			return nil, e
		}
		action = "installation.restricted"
		if !flag {
			action = "installation.unrestricted"
		}
		details["delivery"] = "next signed licence refresh"
		details["minimumVersion"] = "0.1.1"
		out["delivery"] = "Applies on the next signed licence check. Desktop 0.1.1 or later is required for enforcement in advisory mode."
	} else {
		check, ok := str(in, "identityCheck", 3, 500)
		if !ok {
			return nil, bad
		}
		if status == "released" {
			return nil, problem{409, "unchanged", "This computer was already released."}
		}
		if _, e := u.tx.Exec(u.ctx, "UPDATE installations SET status='released',released_at=now(),release_reason=$2 WHERE id=$1", u.id, reason); e != nil {
			return nil, e
		}
		details["identityCheck"] = check
	}
	return out, u.audit(action, customer, license, device, details)
}
func decide(u vendorTx, in object) (object, error) {
	approve, ok := in["approve"].(bool)
	check, cok := str(in, "identityCheck", 3, 500)
	release, rok := str(in, "releaseInstallationId", 0, 64)
	if !ok || !cok || !rok {
		return nil, bad
	}
	var customer, license, device, status string
	var max int
	if e := u.tx.QueryRow(u.ctx, `SELECT l.customer_id,l.id,t.to_device_id,t.status,l.max_devices FROM licenses l JOIN device_transfers t ON l.id=t.license_id WHERE t.id=$1 FOR UPDATE OF l,t`, u.id).Scan(&customer, &license, &device, &status, &max); e != nil {
		return nil, e
	}
	if status != "requested" {
		return nil, problem{409, "decided", "This request was already decided."}
	}
	target := "rejected"
	var released any
	if approve {
		target = "approved"
		active, e := u.query("id", "SELECT id FROM installations WHERE license_id=$1 AND status='active' ORDER BY activated_at FOR UPDATE", license)
		if e != nil {
			return nil, e
		}
		for _, d := range active {
			if d["id"] == release || release == "" && len(active) == 1 {
				released = d["id"]
			}
		}
		if released == nil && max <= len(active) {
			return nil, problem{400, "choose_device", "Choose which computer this licence moves away from."}
		}
		if released != nil {
			if _, e = u.tx.Exec(u.ctx, "UPDATE installations SET status='released',released_at=now(),release_reason=$2 WHERE id=$1", released, "transfer "+u.id); e != nil {
				return nil, e
			}
		}
	}
	if _, e := u.tx.Exec(u.ctx, "UPDATE device_transfers SET status=$2,identity_check=$3,decided_at=now(),decided_by=$4,from_installation_id=$5 WHERE id=$1", u.id, target, check, u.adminID, released); e != nil {
		return nil, e
	}
	return object{"ok": true}, u.audit("transfer."+target, customer, license, device, object{"transferId": u.id, "releasedInstallation": released, "identityCheck": check})
}
