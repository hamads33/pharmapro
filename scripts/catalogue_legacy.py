"""Read the original DRAP price list without inferring medicine or pack identities."""

import hashlib
import json
from datetime import date
from pathlib import Path


def rows(root: Path):
    path = root / "apps/desktop/test-data/drap-catalog.json"
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    catalogue = json.loads(raw)
    retrieved = date.fromisoformat(catalogue["retrievedAt"]).isoformat()
    for number, entry in enumerate(catalogue["rows"], start=1):
        name, composition, registration, manufacturer, category, pack, paisa, effective = entry
        if type(paisa) is not int or paisa <= 0:
            raise ValueError(f"Invalid DRAP price in {path.name} row {number}")
        if not isinstance(registration, str) or not registration.strip():
            raise ValueError(f"Invalid DRAP registration in {path.name} row {number}")
        yield {
            "name": name,
            "composition": composition,
            "registration": registration,
            "manufacturer": manufacturer,
            "category": category,
            "pack": pack,
            "paisa": paisa,
            "date": date.fromisoformat(effective).isoformat(),
            "url": catalogue["source"],
            "retrieved": retrieved,
            "locator": f"{path.name} row {number}",
            "sha256": digest,
        }
