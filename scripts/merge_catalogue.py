"""Combine local DRAP snapshots with the supplied catalogue, without inferring pack conversions."""
import csv
import gzip
import hashlib
import io
import json
from collections import Counter, defaultdict
from pathlib import Path

import catalogue_fresh
import catalogue_legacy

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data/reference-catalogue"
NAME = "Pakistan_Medicine_Catalogue_Full_Data.csv.gz"
OUT = BASE / "2026-11-03"
NULL = r"\N"
DRAP = "drap_published_retail"


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def stable(prefix, *values):
    return prefix + "_" + hashlib.sha256(encode(values).encode()).hexdigest()[:32]


def norm(value):
    if not value or value == NULL:
        return ""
    return " ".join(value.casefold().replace("’", "'").split())


def identity(reg, name, manufacturer, composition, pack):
    return tuple(map(norm, (reg, name, manufacturer, composition, pack)))


def attach(row, sources):
    linked = json.loads(row["all_linked_sources_json"])
    ids = json.loads(row["price_source_ids"])
    known = {source["source_id"] for source in linked}
    for source in sources:
        sid = source["source_id"]
        if sid not in known:
            linked.append(source)
            known.add(sid)
        if sid not in ids:
            ids.append(sid)
    row["all_linked_sources_json"] = encode(linked)
    row["price_source_ids"] = encode(ids)


def evidence(item):
    return dict(source_id=stable("src", item["sha256"], item["locator"]),
                url=item["url"], retrieved_at=item["retrieved"], source_type="drap_price_record",
                sha256=item["sha256"], locator=item["locator"], supporting_text=encode(item))


def issues(row):
    value = row["review_issues_json"]
    return [] if value == NULL else json.loads(value)


def flag_disputes(merged, review, counts):
    variants = defaultdict(set)
    amounts = defaultdict(set)
    for row in merged:
        identity_key = norm(row["registration_number"]), norm(row["product_name"])
        variants[identity_key].add(row["medicine_id"])
        if row["price_price_type"] == DRAP:
            amounts[row["pack_id"], row["price_effective_date"]].add(row["price_amount_paisa"])
    for (pack, date), values in amounts.items():
        if len(values) > 1 or NULL in values:
            review.append(dict(pack=pack, effective=date, reason="missing or disputed DRAP amount"))
            counts["disputed_pack_dates"] += 1
    held = {mid for group in variants.values() if len(group) > 1 for mid in group}
    approved = json.loads((OUT / "confirmed-identities.json").read_text(encoding="utf-8"))
    canonical = {entry["medicine"]: entry for entry in approved}
    by_medicine = defaultdict(list)
    for row in merged:
        by_medicine[row["medicine_id"]].append(row)
    for entry in approved:
        mid, older = entry["medicine"], entry["older_medicine"]
        pack, older_pack = entry["pack"], entry["older_pack"]
        current, previous = by_medicine[mid], by_medicine[older]
        if ({row["pack_id"] for row in current} != {pack}
                or {row["pack_id"] for row in previous} != {older_pack}):
            raise ValueError(f"Reviewed identity pack changed: {entry}")
        key = norm(current[0]["registration_number"]), norm(current[0]["product_name"])
        if key[0] != entry["registration"] or variants[key] != {mid, older}:
            raise ValueError(f"Reviewed identity group changed: {entry}")
        dated = [(date, values) for (pid, date), values in amounts.items()
                 if pid in (pack, older_pack)]
        date = max(date for date, _ in dated)
        if (date != entry["effective"]
                or amounts[pack, date] != {str(entry["paisa"])}
                or (older_pack, date) in amounts):
            raise ValueError(f"Reviewed latest pack price changed: {entry}")
    counts["held_medicines"] = len(held) - len(canonical)
    counts["confirmed_identities"] = len(canonical)
    # Keep the original IDs resolvable for previously linked products, but exclude
    # conflicting compositions from customer searches and new links.
    for row in merged:
        mid = row["medicine_id"]
        if mid in held:
            held.remove(mid)
            if mid in canonical:
                entry = canonical[mid]
                issue = dict(review_id=stable("rev", mid, "confirmed_pack_alias"),
                             entity_type="medicine", entity_id=mid,
                             issue_code="confirmed_pack_alias", status="resolved",
                             pack_id=entry["pack"], older_pack_id=entry["older_pack"])
                row["review_issues_json"] = encode(issues(row) + [issue])
                continue
            review.append(dict(medicine=mid, reason="same registration and name, multiple variants"))
            issue = dict(review_id=stable("rev", mid, "identity_conflict"), entity_type="medicine",
                         entity_id=mid, issue_code="identity_conflict", status="open")
            row["review_issues_json"] = encode(issues(row) + [issue])


def new_price(template, item, source, fields):
    row = dict.fromkeys(fields, NULL)
    if template:
        for field in fields:
            if field.startswith(("price_", "supplier_")) or field in (
                    "row_id", "documented_buying_price_paisa", "all_linked_sources_json",
                    "review_issues_json"):
                continue
            row[field] = template[field]
    else:
        med = stable("med", item["registration"], item["name"], item["manufacturer"], item["composition"])
        pack = stable("pack", med, item["pack"])
        row.update(medicine_id=med, pack_id=pack, registration_number=item["registration"],
                   product_name=item["name"], manufacturer=item["manufacturer"],
                   manufacturer_as_listed=item["manufacturer"], manufacturer_licence=item.get("licence") or NULL,
                   composition_raw=item["composition"] or NULL, country="PK", verification_status="single_source",
                   pack_pack_description_raw=item["pack"], pack_hierarchy_confirmed="false",
                   pack_verification_status="single_source", pack_conversion_status="unconfirmed",
                   review_issues_json=encode([dict(review_id=stable("rev", pack), entity_type="pack",
                       entity_id=pack, issue_code="pack_hierarchy_incomplete", status="open",
                       source_ids=[source["source_id"]])]))
    price = stable("price", row["pack_id"], item["date"], item["paisa"])
    row.update(row_id=price, price_observation_id=price, price_price_type=DRAP,
               price_amount_paisa=str(item["paisa"]), price_currency="PKR", price_price_basis="listed_pack",
               price_basis_quantity="1", price_effective_date=item["date"], price_observed_at=item["retrieved"],
               price_verification_status="single_source", price_source_ids=encode([source["source_id"]]),
               all_linked_sources_json=encode([source]), data_research_date="2026-11-03", csv_export_date="2026-11-03")
    return row


def main():
    OUT.mkdir(exist_ok=True)
    counts = Counter()
    reviewed = {
        (entry["source"], entry["locator"]): entry
        for entry in json.loads((OUT / "confirmed-observations.json").read_text(encoding="utf-8"))
    }
    confirmed = []
    review = []
    packs = defaultdict(dict)
    registrations = set()
    observations = {}
    merged = []
    with gzip.open(BASE / "2026-11-02" / NAME, "rt", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fields = reader.fieldnames
        for row in reader:
            registrations.add(norm(row["registration_number"]))
            if row["price_price_type"] == DRAP:
                key = identity(row["registration_number"], row["product_name"], row["manufacturer_as_listed"],
                               row["composition_raw"], row["pack_pack_description_raw"])
                packs[key][row["pack_id"]] = row
                amount = row["price_amount_paisa"]
                price = (row["pack_id"], row["price_effective_date"], None if amount == NULL else int(amount))
                if price in observations:
                    original = observations[price]
                    linked_issues = {i["review_id"]: i for i in issues(original) + issues(row)}
                    original["review_issues_json"] = encode(list(linked_issues.values()))
                    attach(original, [s for s in json.loads(row["all_linked_sources_json"])
                                      if s["source_id"] in json.loads(row["price_source_ids"])])
                    counts["duplicate_base_prices"] += 1
                    continue
                observations[price] = row
            merged.append(row)

    for label, module in (("legacy", catalogue_legacy), ("fresh", catalogue_fresh)):
        for item in module.rows(ROOT):
            key = identity(item["registration"], item["name"], item["manufacturer"],
                           item["composition"], item["pack"])
            decision = reviewed.pop((label, item["locator"]), None)
            if decision:
                confirmed.append((decision, item, key))
                continue
            hits = packs.get(key, {})
            new = key[0] not in registrations and label == "fresh"
            if item["paisa"] <= 0 or not all((key[0], key[1], key[2], key[4])) or (not new and len(hits) != 1):
                review.append(dict(source=label, locator=item["locator"], reason="check identity or price"))
                counts[label + "_held"] += 1
                continue
            source = evidence(item)
            template = None if new else next(iter(hits.values()))
            if template:
                price = (template["pack_id"], item["date"], item["paisa"])
                if price in observations:
                    attach(observations[price], [source])
                    counts[label + "_matched"] += 1
                    continue
            row = new_price(template, item, source, fields)
            registrations.add(key[0])
            packs[key][row["pack_id"]] = row
            observations[(row["pack_id"], item["date"], item["paisa"])] = row
            merged.append(row)
            counts[label + ("_new_medicine" if new else "_new_price")] += 1

    if reviewed:
        raise ValueError(f"Reviewed observations missing from sources: {list(reviewed)}")
    for decision, item, key in confirmed:
        observation = (decision["pack"], decision["effective"], decision["paisa"])
        if (item["sha256"] != decision["sha256"]
                or (item["date"], item["paisa"]) != observation[1:]):
            raise ValueError(f"Reviewed source changed: {decision}")
        target = observations.get(observation)
        if (target is None or norm(target["registration_number"]) != key[0]
                or norm(target["pack_pack_description_raw"]) != key[4]):
            raise ValueError(f"Reviewed observation no longer matches: {decision}")
        manufacturer = norm(target["manufacturer_as_listed"])
        # DRAP 363rd Registration Board minutes, page 116, confirm this rename.
        renamed = (item.get("licence") == "DML: 000427"
                   and key[2] == "horizon pharmaceuticals (pvt) ltd."
                   and manufacturer == "hamaz pharmaceuticals (pvt) ltd.")
        reason = "manufacturer_rename" if renamed else "label_formatting"
        if (manufacturer != key[2] and not renamed) or decision["reason"] != reason:
            raise ValueError(f"Reviewed manufacturer no longer matches: {decision}")
        attach(target, [evidence(item)])
        counts[decision["source"] + "_reviewed"] += 1
    flag_disputes(merged, review, counts)
    with (OUT / NAME).open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0, compresslevel=5) as gz:
        with io.TextIOWrapper(gz, encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
            writer.writeheader()
            writer.writerows(merged)
    with gzip.open(OUT / NAME, "rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    report = dict(sourceSha256=digest, counts=dict(medicines=len({r["medicine_id"] for r in merged}),
                  packs=len({r["pack_id"] for r in merged}), prices=len(merged)), reconciliation=counts)
    print(report)
    for name, data in (("validation", report), ("review", review)):
        (OUT / (name + ".json")).write_bytes((json.dumps(data, indent=2) + "\n").encode())


if __name__ == "__main__":
    main()
