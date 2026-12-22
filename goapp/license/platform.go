package main

import (
	"net/http"
	"regexp"
	"slices"
	"strconv"
)

const companySQL = "SELECT name,tagline,support_email,website,logo FROM vendor_company WHERE singleton"

func (v vendorAuth) profile(w http.ResponseWriter, r *http.Request) {
	var name, tagline, email, website string
	var logo *string
	if e := v.s.db.QueryRow(r.Context(), companySQL).Scan(&name, &tagline, &email, &website, &logo); e != nil {
		unavailable(w)
		return
	}
	send(w, 200, object{"name": name, "tagline": tagline, "supportEmail": email, "website": website, "logo": logo})
}

var logoPattern = regexp.MustCompile("^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$")

func company(u vendorTx, in object) (object, error) {
	if len(in) != 5 {
		return nil, bad
	}
	name, nok := str(in, "name", 1, 80)
	tagline, tok := str(in, "tagline", 0, 140)
	email, eok := str(in, "supportEmail", 0, 254)
	website, wok := str(in, "website", 0, 300)
	if !nok || !tok || !eok || !wok || email != "" && !addressPattern.MatchString(email) || website != "" && !artifactURL(website) {
		return nil, bad
	}
	if in["logo"] != nil {
		logo, ok := in["logo"].(string)
		if !ok || len(logo) > 280000 || !logoPattern.MatchString(logo) {
			return nil, bad
		}
	}
	var changed bool
	if e := u.tx.QueryRow(u.ctx, "SELECT logo IS DISTINCT FROM $1 FROM vendor_company WHERE singleton FOR UPDATE", in["logo"]).Scan(&changed); e != nil {
		return nil, e
	}
	if _, e := u.tx.Exec(u.ctx, `UPDATE vendor_company SET name=$1,tagline=$2,support_email=$3,website=$4,logo=$5,updated_at=now() WHERE singleton`, name, tagline, email, website, in["logo"]); e != nil {
		return nil, e
	}
	return object{"name": name, "tagline": tagline, "supportEmail": email, "website": website, "logo": in["logo"]}, u.audit("company.updated", "", "", "", object{"name": name, "logoChanged": changed})
}
func overview(u vendorTx, in object) (object, error) {
	items, e := u.query("customers activeLicenses activeComputers renewalsDue", `SELECT
(SELECT count(*) FROM license_customers),
(SELECT count(*) FROM licenses WHERE status='active' AND (expires_at IS NULL OR expires_at>now())),
(SELECT count(*) FROM installations WHERE status='active'),
(SELECT count(*) FROM licenses WHERE status='active' AND expires_at BETWEEN now() AND now()+interval '30 days')`)
	if e != nil {
		return nil, e
	}
	items[0]["recentCustomers"], e = u.query("id businessName city status createdAt", "SELECT id,business_name,city,status,created_at FROM license_customers ORDER BY created_at DESC LIMIT 6")
	return items[0], e
}
func customerStatus(u vendorTx, in object) (object, error) {
	status, _ := in["status"].(string)
	reason, ok := str(in, "reason", 3, 500)
	if !ok || !slices.Contains([]string{"active", "suspended", "archived"}, status) {
		return nil, bad
	}
	old, e := u.customer(true)
	if e != nil {
		return nil, e
	}
	if old["status"] != status {
		if _, e = u.tx.Exec(u.ctx, "UPDATE license_customers SET status=$2,status_reason=$3,updated_at=now() WHERE id=$1", u.id, status, reason); e != nil {
			return nil, e
		}
		action := status
		if status == "active" {
			action = "reinstated"
		}
		if e = u.audit("customer."+action, u.id, "", "", object{"from": old["status"], "to": status, "reason": reason}); e != nil {
			return nil, e
		}
	}
	return customerDetail(u, in)
}
func customerAccount(u vendorTx, in object) (object, error) {
	onboarding, _ := in["onboardingStatus"].(string)
	renewal, _ := in["renewalStatus"].(string)
	if len(in) != 3 || !slices.Contains([]string{"not_started", "installing", "training", "live"}, onboarding) || !slices.Contains([]string{"none", "due_soon", "contacted", "renewed", "lapsed"}, renewal) {
		return nil, bad
	}
	if rep := in["supportRepId"]; rep != nil {
		id, ok := rep.(string)
		if !ok {
			return nil, bad
		}
		var active bool
		if e := u.tx.QueryRow(u.ctx, "SELECT EXISTS(SELECT 1 FROM vendor_admins WHERE id::text=$1 AND status='active')", id).Scan(&active); e != nil {
			return nil, e
		}
		if !active {
			return nil, problem{400, "invalid_request", "The support representative must be an active staff member."}
		}
	}
	tag, e := u.tx.Exec(u.ctx, "UPDATE license_customers SET support_rep_id=$2,onboarding_status=$3,renewal_status=$4,updated_at=now() WHERE id=$1", u.id, in["supportRepId"], onboarding, renewal)
	if e != nil {
		return nil, e
	}
	if tag.RowsAffected() != 1 {
		return nil, missing
	}
	if e = u.audit("customer.account_updated", u.id, "", "", in); e != nil {
		return nil, e
	}
	return customerDetail(u, in)
}

var versionSplit = regexp.MustCompile("[.+-]")
var numericPrefix = regexp.MustCompile("^[0-9]+")

func versionLess(a, b string) bool {
	left, right := versionSplit.Split(a, -1), versionSplit.Split(b, -1)
	part := func(p []string, i int) int64 {
		if i >= len(p) {
			return -1
		}
		s := numericPrefix.FindString(p[i])
		if s == "" {
			return -1
		}
		n, _ := strconv.ParseInt(s, 10, 64)
		return n
	}
	for i := 0; i < max(len(left), len(right)); i++ {
		x, y := part(left, i), part(right, i)
		if x != y {
			return x < y
		}
	}
	return false
}
func deployments(u vendorTx, in object) (object, error) {
	customer, ok := str(in, "customerId", 0, 64)
	channel, _ := in["channel"].(string)
	status, _ := in["status"].(string)
	if !ok || !slices.Contains([]string{"", "internal", "pilot", "stable"}, channel) || !slices.Contains([]string{"", "online", "offline", "outdated"}, status) {
		return nil, bad
	}
	rows, e := u.query("installationId customerId customerName deviceId label role branchCode counterCode appVersion releaseChannel updateStatus licenseId licenseStatus licenseType licenseExpiresAt lastSeenAt online activatedAt", `SELECT d.installation_id,d.customer_id,c.business_name,i.device_id,i.label,d.role,d.branch_code,d.counter_code,i.app_version,d.release_channel,d.update_status,i.license_id,l.status,l.type,l.expires_at,i.last_seen_at,i.last_seen_at>=now()-interval '15 minutes',i.activated_at
FROM deployments d JOIN installations i ON d.installation_id=i.id JOIN licenses l ON i.license_id=l.id JOIN license_customers c ON d.customer_id=c.id
WHERE i.status='active' AND ($1='' OR d.customer_id=$1) AND ($2='' OR d.release_channel=$2) ORDER BY c.business_name,d.branch_code,d.counter_code`, customer, channel)
	if e != nil {
		return nil, e
	}
	var latest *string
	for _, item := range rows {
		v := item["appVersion"].(string)
		if v != "" && (latest == nil || versionLess(*latest, v)) {
			latest = &v
		}
	}
	items := rows[:0]
	for _, item := range rows {
		v := item["appVersion"].(string)
		outdated := latest != nil && v != "" && versionLess(v, *latest)
		item["outdated"] = outdated
		if status == "" || status == "online" && item["online"] == true || status == "offline" && item["online"] == false || status == "outdated" && outdated {
			items = append(items, item)
		}
	}
	return object{"latestVersion": latest, "items": items}, nil
}
func saveDeployment(u vendorTx, in object) (object, error) {
	channel, _ := in["releaseChannel"].(string)
	role, _ := in["role"].(string)
	branch, bok := str(in, "branchCode", 0, 16)
	counter, cok := str(in, "counterCode", 0, 16)
	reason, ok := str(in, "reason", 3, 500)
	if len(in) != 5 || !ok || !bok || !cok || !slices.Contains([]string{"internal", "pilot", "stable"}, channel) || !slices.Contains([]string{"main", "client", "unknown"}, role) {
		return nil, bad
	}
	var customer, oldChannel, oldRole string
	if e := u.tx.QueryRow(u.ctx, "SELECT customer_id,release_channel,role FROM deployments WHERE installation_id=$1 FOR UPDATE", u.id).Scan(&customer, &oldChannel, &oldRole); e != nil {
		return nil, e
	}
	if _, e := u.tx.Exec(u.ctx, "UPDATE deployments SET release_channel=$2,role=$3,branch_code=$4,counter_code=$5,updated_at=now() WHERE installation_id=$1", u.id, channel, role, branch, counter); e != nil {
		return nil, e
	}
	return object{"ok": true}, u.audit("deployment.updated", customer, "", "", object{"installationId": u.id, "reason": reason, "from": object{"channel": oldChannel, "role": oldRole}, "to": object{"channel": channel, "role": role}})
}
