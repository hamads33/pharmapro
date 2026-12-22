package main

import (
	"slices"
	"strings"
)

const transferCols = "id licenseId toDeviceId fromInstallationId requestedVia status reason identityCheck requestedAt decidedAt"
const transferSQL = "SELECT t.id,t.license_id,t.to_device_id,t.from_installation_id,t.requested_via,t.status,t.reason,t.identity_check,t.requested_at,t.decided_at"

func transferList(u vendorTx, in object) (object, error) {
	status, _ := in["status"].(string)
	if status != "" && !slices.Contains([]string{"requested", "approved", "rejected"}, status) {
		return nil, bad
	}
	items, e := u.query(transferCols+" customerId customerName", transferSQL+`,l.customer_id,c.business_name FROM device_transfers t JOIN licenses l ON t.license_id=l.id JOIN license_customers c ON c.id=l.customer_id WHERE ($1='' OR t.status=$1) ORDER BY t.requested_at DESC LIMIT 200`, status)
	return object{"transfers": items}, e
}
func auditList(u vendorTx, in object) (object, error) {
	customer, cok := str(in, "customerId", 0, 64)
	license, lok := str(in, "licenseId", 0, 64)
	if !cok || !lok {
		return nil, bad
	}
	items, e := u.query("id at actor by action customerId licenseId deviceId details", `SELECT a.id,a.at,a.actor,COALESCE(v.display_name,CASE WHEN a.actor='device' THEN 'pharmacy computer' ELSE 'system' END),a.action,a.customer_id,a.license_id,a.device_id,a.details FROM license_audit a LEFT JOIN vendor_admins v ON v.id=a.admin_id WHERE ($1='' OR a.customer_id=$1) AND ($2='' OR a.license_id=$2) ORDER BY a.at DESC,a.id DESC LIMIT 200`, customer, license)
	return object{"events": items}, e
}

const customerCols = "id businessName contactName phone email city address status statusReason supportRepId onboardingStatus renewalStatus createdAt updatedAt"

func (u vendorTx) customer(lock bool) (object, error) {
	sql := `SELECT id,business_name,contact_name,phone,email,city,address,status,status_reason,support_rep_id::text,onboarding_status,renewal_status,created_at,updated_at FROM license_customers WHERE id=$1`
	if lock {
		sql += " FOR UPDATE"
	}
	rows, e := u.query(customerCols, sql, u.id)
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, problem{404, "not_found", "Customer not found."}
	}
	return rows[0], nil
}
func customerDetail(u vendorTx, in object) (object, error) {
	cust, e := u.customer(false)
	if e != nil {
		return nil, e
	}
	notes, e := u.query("id body at by", `SELECT n.id,n.body,n.created_at,a.display_name FROM customer_notes n JOIN vendor_admins a ON n.admin_id=a.id WHERE n.customer_id=$1 ORDER BY n.created_at DESC`, u.id)
	if e != nil {
		return nil, e
	}
	history, e := auditList(u, object{"customerId": u.id})
	if e != nil {
		return nil, e
	}
	licenses, e := u.licenses(false)
	return object{"customer": cust, "notes": notes, "history": history["events"], "licenses": licenses}, e
}
func licenseDetail(u vendorTx, in object) (object, error) {
	items, e := u.licenses(true)
	if e != nil {
		return nil, e
	}
	if len(items) == 0 {
		return nil, problem{404, "not_found", "Licence not found."}
	}
	return items[0], nil
}
func (u vendorTx) licenses(single bool) ([]object, error) {
	where := "customer_id=$1"
	if single {
		where = "id=$1"
	}
	licenses, e := u.query("id customerId keyHint type status maxDevices maxBranches validFrom expiresAt policy activeDevices createdAt", `SELECT id,customer_id,key_hint,type,status,max_devices,max_branches,valid_from,expires_at,
jsonb_build_object('renewalWarningDays',renewal_warning_days,'graceDays',grace_days,'emergencyDays',emergency_days),
(SELECT count(*) FROM installations i WHERE i.license_id=l.id AND i.status='active'), created_at FROM licenses l WHERE `+where+" ORDER BY created_at DESC", u.id)
	if e != nil || len(licenses) == 0 {
		return licenses, e
	}
	byID := map[string]object{}
	ids := []string{}
	for _, l := range licenses {
		id := l["id"].(string)
		byID[id] = l
		ids = append(ids, id)
		for _, key := range []string{"installations", "changes", "transfers"} {
			l[key] = []object{}
		}
	}
	for _, q := range []struct{ key, cols, sql string }{
		{"installations", "licenseId id deviceId label appVersion status restricted restrictionReason restrictionChangedAt activatedAt releasedAt releaseReason lastSeenAt", `SELECT license_id,id,device_id,label,app_version,status,restricted,restriction_reason,restriction_changed_at,activated_at,released_at,release_reason,last_seen_at FROM installations WHERE license_id=ANY($1) ORDER BY activated_at DESC`},
		{"changes", "licenseId change fromStatus toStatus fromExpiry toExpiry reason by at", `SELECT s.license_id,s.change,s.from_status,s.to_status,s.from_expiry,s.to_expiry,s.reason,COALESCE(a.display_name,'system'),s.created_at FROM license_status_changes s LEFT JOIN vendor_admins a ON s.admin_id=a.id WHERE s.license_id=ANY($1) ORDER BY s.created_at DESC,s.id DESC`},
		{"transfers", transferCols, transferSQL + " FROM device_transfers t WHERE t.license_id=ANY($1) ORDER BY t.requested_at DESC"},
	} {
		rows, e := u.query(q.cols, q.sql, ids)
		if e != nil {
			return nil, e
		}
		for _, row := range rows {
			l := byID[row["licenseId"].(string)]
			if q.key != "transfers" {
				delete(row, "licenseId")
			}
			l[q.key] = append(l[q.key].([]object), row)
		}
	}
	return licenses, nil
}
func saveCustomer(u vendorTx, in object) (object, error) {
	cols := strings.Fields("businessName contactName phone email city address")
	args := []any{u.id}
	for i, max := range []int{200, 120, 40, 200, 80, 400} {
		min := 0
		if i == 0 {
			min = 1
		}
		value, ok := str(in, cols[i], min, max)
		if !ok {
			return nil, bad
		}
		args = append(args, value)
	}
	if u.id == "" {
		u.id = randomID("cus")
		args[0] = u.id
		args = append(args, u.adminID)
		if _, e := u.tx.Exec(u.ctx, `INSERT INTO license_customers(id,business_name,contact_name,phone,email,city,address,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, args...); e != nil {
			return nil, e
		}
		if e := u.audit("customer.created", u.id, "", "", object{"businessName": args[1]}); e != nil {
			return nil, e
		}
	} else {
		old, e := u.customer(true)
		if e != nil {
			return nil, e
		}
		changed := []string{}
		for i, col := range cols {
			if old[col] != args[i+1] {
				changed = append(changed, col)
			}
		}
		if _, e = u.tx.Exec(u.ctx, `UPDATE license_customers SET business_name=$2,contact_name=$3,phone=$4,email=$5,city=$6,address=$7,updated_at=now() WHERE id=$1`, args...); e != nil {
			return nil, e
		}
		if e = u.audit("customer.updated", u.id, "", "", object{"fields": changed}); e != nil {
			return nil, e
		}
	}
	return u.customer(false)
}
func addNote(u vendorTx, in object) (object, error) {
	body, ok := str(in, "body", 1, 4000)
	if !ok {
		return nil, bad
	}
	if _, e := u.customer(false); e != nil {
		return nil, e
	}
	if _, e := u.tx.Exec(u.ctx, "INSERT INTO customer_notes(customer_id,admin_id,body) VALUES($1,$2,$3)", u.id, u.adminID, body); e != nil {
		return nil, e
	}
	return object{"ok": true}, u.audit("customer.note_added", u.id, "", "", object{})
}
