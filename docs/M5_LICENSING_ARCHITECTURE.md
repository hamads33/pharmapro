> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M5 commercial licensing: architecture

**Status.** Implemented and tested in this repository. It has **not** been run on a real Windows PC, and no licensing server is deployed. Installed builds ship in **advisory** mode: the licence is shown and can be activated, but nothing is blocked. See [M5_RELEASE_REVIEW.md](M5_RELEASE_REVIEW.md).

## 1. Parts

| Part              | Where                                           | Role                                                                                                                                                                          |
| ----------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Licensing core    | `packages/licensing`                            | Signed entitlement format, Ed25519 verification, device identity, licence keys, offline requests, licence states, clock guard. **No private key.**                            |
| Licensing server  | `apps/license-server`                           | Separate Fastify app and **separate PostgreSQL database** (`database/license`). Issuance, activation, refresh, renewal, transfer, revocation, vendor-admin API, operator CLI. |
| Vendor portal     | `apps/license-admin`                            | Internal React app for vendor staff only (customers, licences, computers, transfers, offline activation, audit).                                                              |
| Desktop licensing | `apps/desktop/electron/main/services/licensing` | Device key pair, licence and state files, offline evaluation, activation flows and the configurable gate.                                                                     |
| Desktop UI        | `apps/desktop/src/features/licensing`           | Activation screen before first-time setup, Settings › Licence, workspace banner.                                                                                              |

The licensing server shares no code paths, tables, roles, cookies or secrets with the pharmacy cloud API (`apps/api`) or the owner dashboard (`apps/admin-web`). Architecture tests enforce this (`tests/architecture.test.ts`, "M5 licensing boundaries").

## 2. Signed entitlement (format v1)

A licence file (`.pplic`) is `{ format: "pharmapro-license-v1", kid, payload, signature }`.

- `payload` is base64url of the **exact UTF-8 JSON bytes** that were signed. Verification checks the Ed25519 signature over those bytes **before** parsing them, so there is no canonicalisation ambiguity.
- The payload fields (`packages/licensing/src/format.ts`) are:
  - `schema`, `version`, `kid`;
  - `licenseId`, `customerId`, `customerName` (display only);
  - `product`, `type` (trial / monthly / annual / lifetime);
  - `status` (active / suspended / revoked / released);
  - `maxDevices`, `maxBranches`;
  - `deviceId`, `devicePublicKey`;
  - `issuedAt`, `activatedAt`, `validFrom`, `expiresAt` (null only for lifetime);
  - `policy` (`renewalWarningDays`, `graceDays`, `emergencyDays`);
  - `sequence` (strictly increasing per licence and device);
  - `requestId` (the offline request answered, if any).
- **Trusted keys.** A `kid` maps to a raw Ed25519 public key. A licence signed by any other key, or whose payload `kid` differs from the envelope's, is rejected. Rotation keeps several keys trusted at once ([M5_LICENSE_SECURITY.md](M5_LICENSE_SECURITY.md) §2).
- **What is rejected.** Malformed files, unknown format or schema versions, tampered payloads, untrusted signers and invalid fields. Each is rejected with a plain-language message, never a raw crypto or database error.

## 3. Device identity and binding

- **The key pair.** Each installation has an Ed25519 key pair, created on first use. The installation id is `dev_` plus 26 base32 characters of SHA-256(public key).
- **Where the private key lives.** It is stored in `<userData>\license\device.json`, encrypted by Windows DPAPI (Electron `safeStorage`), the same protection as the cloud-sync credential. It never leaves the computer.
- **Binding.** Every entitlement names the device id **and** the public key. Online operations require a signature by the private key (proof of possession):
  - an activation request is signed by the device;
  - a refresh is a signature over `licenceId:deviceId:time`, checked against the key stored at activation.
- **Copying.** If the private key cannot be decrypted (app data copied to another computer or Windows user), it is set aside and a **new** identity is created. The copied licence then belongs to another device, so this computer must be activated itself.
- **Hardware binding.** None. MAC address, host name and disk serial are deliberately not used.
- **TPM / Windows CNG.** Non-exportable, hardware-backed keys need a native module, which is not in this milestone. The DPAPI software fallback is what ships: it stops casual copying, but someone with administrator rights on the PC, or a full disk image, may extract the key ([M5_LICENSE_SECURITY.md](M5_LICENSE_SECURITY.md) §4). Decision Q-77.

## 4. Desktop files and state (never in the pharmacy database)

`<userData>\license\` (`%APPDATA%\PharmaPro POS\license` on Windows) holds:

- `device.json`: the protected key pair.
- `license.json`: the latest accepted signed licence. It is verified on every read.
- `state.json`: the clock high-water mark, the highest sequence seen per licence, when blocking began, and the last refresh. It is signed by the device key; an edited file is detected and ignored.

Consequences:

- **Pharmacy database.** Deleting `data\pharmapro.sqlite`, restoring a backup, or reinstalling the app leaves the identity and licence untouched (the uninstaller keeps `%APPDATA%`).
- **Backups.** Pharmacy backups contain only the SQLite database, so they never carry a licence, a device key or vendor credentials. A restore can neither create nor move a licence. A test checks that no table or meta row in the pharmacy database refers to licensing.

## 5. States and the gate

`evaluateLicense()` (pure, `packages/licensing/src/state.ts`) evaluates the signed payload at a trusted time:

| State                   | When                                                                              | New sales / purchases    |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------ |
| `activated`             | valid, more than `renewalWarningDays` before expiry (or lifetime)                 | allowed                  |
| `renewal_due`           | within the warning window                                                         | allowed (warning)        |
| `grace`                 | expired, within `graceDays`                                                       | allowed (warning)        |
| `emergency_continuity`  | after grace, within `emergencyDays`                                               | allowed (urgent warning) |
| `expired`               | after that                                                                        | **blocked**              |
| `suspended` / `revoked` | signed status from the vendor                                                     | **blocked**              |
| `activation_required`   | no licence, another device's licence, transferred away, damaged or untrusted file | **blocked**              |

**The gate** applies only in **enforce** mode, and only to:

- **first-time setup**;
- **new sales**, though a retry of a sale that is already recorded always succeeds;
- **new purchases**.

Never blocked: sign-in, records, reports, returns and refunds, stock checks, backups, restore, exports, recovery and cloud sync of existing data.

**An open shift may finish.** A cashier who signed in before the licence stopped allowing new work may keep selling for up to 12 hours (`SHIFT_CONTINUITY_MS`).

Licensing never modifies or deletes business data.

**Trusted time.** The licence is evaluated at `max(PC clock, signed state high-water, the licence's signed issuedAt, the pharmacy database's clock guard)`:

- Turning the clock back never extends a licence.
- A rollback of more than one hour is reported.
- A newer signed licence corrects a high-water mark that a wrongly future-dated clock had pushed ahead.

## 6. Activation, refresh, transfer

**Online.** The desktop signs an activation request (`createActivationRequest`) and posts it to `POST /license/v1/activate`. The server, in one transaction:

1. Serialises retries of the same request (advisory lock on the request id). A request that was already answered returns the **same** file.
2. Finds the licence by the **hash** of the key and **locks the licence row**.
3. Checks:
   - status (revoked or suspended);
   - expiry;
   - whether the device is already active (re-issue, no new slot);
   - the device limit, counting active installations under the lock;
   - for trials, `trial_devices`: one trial per device, ever.
4. Records the installation and signs the entitlement.

Nothing the client sends about the customer, dates, type or limits is trusted.

**Offline.**

1. The desktop shows or saves the same signed request as one line of text (`PPRQ1.…`).
2. The vendor portal answers it through the same code path with channel `offline` and returns a `.pplic` file.
3. The customer imports the file.
4. The desktop verifies the signature, the device id and public key, and the sequence.

Requests older than 14 days, or from the future, are refused. A request reused by another device is refused.

**Refresh** (`POST /license/v1/refresh`, background every 24 h, or "Check for renewal now") returns the current signed state: renewal, conversion, suspension, revocation, or `released`. An older file can never replace a newer one (sequence).

**Transfer.**

1. The new computer requests it (`POST /license/v1/transfer-request`, signed by the new device, with the licence key and a reason).
2. The vendor confirms the customer's identity and approves, with the identity check recorded. Approval releases the old installation.
3. The new computer activates normally.

The old computer learns at its next refresh that it was released. Moving pharmacy data is a separate step: restore a backup.

## 7. Modes and configuration

`apps/desktop/electron/main/services/licensing/policy.ts` holds **build-time constants**:

| Constant                  | This build     | Meaning                                                                                         |
| ------------------------- | -------------- | ----------------------------------------------------------------------------------------------- |
| `LICENSE_ENFORCEMENT`     | `'advisory'`   | Nothing is blocked; the first screen offers "Continue without activating", with an explanation. |
| `PRODUCTION_TRUSTED_KEYS` | `{}`           | No production signing key has been generated yet.                                               |
| `LICENSE_SERVER_URL`      | `''`           | No licensing server is deployed: offline activation only.                                       |
| `SUPPORT_CONTACT`         | not configured | Owner supplies it (Q-79).                                                                       |

**Installed (packaged) builds read only these constants.** Development and automated tests may use:

- `PHARMAPRO_LICENSE_ENFORCE=1`;
- `PHARMAPRO_LICENSE_DEV_KEYS` (a JSON kid→public-key map);
- `PHARMAPRO_LICENSE_SERVER_URL`.

All three are **ignored when `app.isPackaged`**. This isolated development mode cannot switch licensing off, or on, in an installed app; an architecture test pins the packaged branch.

**Enabling enforcement** for a release is a reviewed code change:

1. Set `LICENSE_ENFORCEMENT = 'enforce'`.
2. Add the production public key(s).
3. Set the server URL.

Do it only after the gates in [M5_RELEASE_REVIEW.md](M5_RELEASE_REVIEW.md) pass.

## 8. Licensing database (PostgreSQL, `database/license/migrations/0001_licensing.sql`)

**Tables:**

- Vendor accounts: `vendor_admins` (roles owner / admin / support), `vendor_sessions`, `vendor_mfa_challenges`, `vendor_tokens`.
- `api_attempt_limits`.
- `signing_keys`: public halves and life cycle only; at most one active.
- Customers: `license_customers`, `customer_notes`.
- `licenses`: explicit terms, with check constraints.
- `installations`: unique per licence and device.
- `trial_devices`.
- `activation_requests`: the stored response makes activation idempotent.
- `license_status_changes`.
- `device_transfers`: an approval requires an identity check.
- `license_audit`: append-only by trigger; only `ip_hash` may be cleared by retention.

**Rules enforced by the database:**

- A revoked licence can never be reinstated (trigger).
- The runtime role (`database/license/roles.sql`) has row privileges only. It cannot change audit or history rows, cannot write signing-key metadata, and has no DDL.

**Prices and payments are not modelled.** There is no payment processing.

## 9. Retention and privacy

- **Device information** is limited to: the device id and public key, an optional label typed by the customer, the app version, and timestamps.
- **Client addresses** are stored only as a keyed hash. `license:admin purge` clears them after 90 days and deletes refused activation requests after 180 days.
- **Offline requests** contain no pharmacy records, no hardware serials and no user names (a test asserts the field list).
