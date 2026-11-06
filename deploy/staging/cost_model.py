"""USD planning arithmetic, not a quote. Decimal GB; no blockmap/delta assumption."""
from decimal import Decimal, ROUND_CEILING
import json


def costs(devices, installer_gb=Decimal("0.15"), releases_per_month=4, retained_releases=12):
    if devices <= 0 or installer_gb <= 0 or releases_per_month < 1 or retained_releases < 1:
        raise ValueError("Positive workload assumptions are required")
    storage = installer_gb * retained_releases
    egress = devices * installer_gb * releases_per_month
    # 6 checks/day, 30 days plus 4 downloads. Retries/HEAD shown separately as a multiplier.
    reads = devices * (180 + releases_per_month)
    storage_billable = max(Decimal(0), storage - 10).to_integral_value(rounding=ROUND_CEILING)
    r2_reads_billable = max(0, reads - 10_000_000)
    r2_request_units = (Decimal(r2_reads_billable) / 1_000_000).to_integral_value(rounding=ROUND_CEILING)
    return {
        "devices": devices, "storage_gb": str(storage), "downloads_gb_month": str(egress),
        "metadata_plus_download_requests": reads,
        "r2_standard_usd": str(storage_billable * Decimal("0.015") + r2_request_units * Decimal("0.36")),
        # Conservatively charge ALL B2 storage; free storage is account-wide and may be used elsewhere.
        "b2_direct_usd": str(storage * Decimal("0.00695") + max(Decimal(0), egress - storage*3)*Decimal("0.01")),
        "r2_no_allowance_whole_unit_bound_usd": str(storage.to_integral_value(rounding=ROUND_CEILING)*Decimal("0.015") + (Decimal(reads)/1_000_000).to_integral_value(rounding=ROUND_CEILING)*Decimal("0.36") + Decimal("4.50")),
    }


if __name__ == "__main__":
    print(json.dumps([costs(n) for n in [100, 1000, 10000]], indent=2))
