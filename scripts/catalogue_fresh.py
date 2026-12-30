"""Read the archived 2026-11-03 DRAP price-index pass in source order."""

import json
from pathlib import Path


def rows(root: Path):
    """Yield original observations with page-level evidence and one-based row locators."""
    archive = root / "data/research/drap-pass-2026-11-03"
    run = json.loads((archive / "run.json").read_text(encoding="utf-8"))
    for number in range(1, run["maxPage"] + 1):
        path = archive / "pages" / f"{number:04d}.json"
        page = json.loads(path.read_text(encoding="utf-8"))
        if (page["page"] != number or page["status"] != 200
                or page["rowCount"] != len(page["rows"])):
            raise ValueError(f"Incomplete or mismatched DRAP page: {path}")
        for index, row in enumerate(page["rows"], start=1):
            if type(row["pricePaisa"]) is not int or row["pricePaisa"] < 0:
                raise ValueError(f"Invalid paisa amount in {path}, row {index}")
            yield {
                "name": row["productName"],
                "composition": row["composition"],
                "registration": row["registrationNumber"],
                "manufacturer": row["manufacturer"],
                "licence": row["licence"],
                "category": row["category"],
                "pack": row["packSize"],
                "paisa": row["pricePaisa"],
                "date": row["effectiveDate"],
                "url": page["url"],
                "retrieved": page["retrievedAt"],
                "locator": f"page={number};row={index}",
                "sha256": page["sha256"],
            }
