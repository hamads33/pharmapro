# M7B hardware evidence form — deferred

Status: BLOCKED BY OWNER DECISION. On 2026-11-06 the owner requested physical evidence/testing be left pending until the end. This blank form does not require immediate completion. Basic scanner and printer operation were positively reported for November 5; formal acceptance remains pending.

Complete one copy per environment/build when execution resumes. Link evidence to canonical WIN identifiers in [MASTER_ACCEPTANCE_REGISTER.md](MASTER_ACCEPTANCE_REGISTER.md), not bare legacy W identifiers. No new execution is recorded by filling environment fields alone.

| Field                                                                    | Recorded value                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Run ID / date / operator / reviewer                                      | PENDING                                                                               |
| PC role (main / secondary), CPU, RAM, storage and Windows edition/build  | PENDING                                                                               |
| PharmaPro installed version / exact source commit / edition              | PENDING                                                                               |
| Installer filename / SHA-256 / signature status and publisher            | PENDING                                                                               |
| Data isolation / verified backup / recovery custodian                    | PENDING — use disposable data only                                                    |
| Scanner manufacturer/model/firmware                                      | PENDING — iTech IT-5 VF-USB was previously named; not confirmed for this smoke report |
| Scanner connection, keyboard layout, wedge mode, Enter/Tab suffix        | PENDING                                                                               |
| Barcode formats / sample strings / pack-unit mapping                     | PENDING — EAN-13, UPC-A, Code 128 and GS1 must be recorded individually               |
| Printer manufacturer/model / USB or other interface                      | PENDING — XP-T80Q was previously named; not confirmed for this smoke report           |
| Windows printer name / driver provider/version                           | PENDING                                                                               |
| Paper width / printable width / margins / scaling / cutter settings      | PENDING                                                                               |
| Short/long/return/reprint receipt samples and persisted totals           | PENDING                                                                               |
| Failure coverage (paper-out, unplug, spooler, cancellation, uncertainty) | PENDING — no pass inferred                                                            |
| Second physical PC, network/firewall, paired counters and app versions   | PENDING                                                                               |
| USB drive / DPAPI user-boundary / restore environment                    | PENDING                                                                               |
| Before/after stock, cash, khata, sales and returns reconciliation        | PENDING                                                                               |
| Observed RPO / RTO and timing method                                     | PENDING — do not invent targets/results                                               |
| Evidence filenames/hashes, actual outcomes and incident references       | PENDING                                                                               |

For each actual test record: **WIN ID; prerequisites; steps actually performed; expected result; actual result; PASS (observed), FAIL, BLOCKED, NOT RUN or OWNER-REPORTED SMOKE PASS; evidence source; operator/date/build; reviewer disposition.** These are execution outcomes, not additional feature-status categories.

Avoid collecting patient information, real pharmacy databases, credentials, tokens or private signing material. Hardware failure, installer interruption and restore tests must use a verified disposable installation; never the owner's only business dataset. No unsupported cutter/drawer or GS1 capability is assumed. Do not repeat basic smoke testing solely to erase the existing positive report; concentrate on its missing context and untested edge cases.
