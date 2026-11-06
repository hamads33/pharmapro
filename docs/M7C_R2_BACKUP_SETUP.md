# R2 backup choice and remaining setup

On 2026-11-06 the owner selected **Cloudflare R2 for backups**, then confirmed that **no Cloudflare account has been created yet**. The provider choice is approved; account creation, credentials, bucket configuration and verified off-site recovery are still pending. Do not reopen R2-versus-B2 as an undecided backup-provider choice.

The private staging deployment can remain running while this is arranged. Its current local encrypted logical backups are **not R2 backups**, and a local encryption key plus local ciphertext is not protection against complete host loss. No R2 account/bucket/API token/billing plan has been created, no objects uploaded and no paid service purchased by this deployment.

## Owner-controlled account and custody

1. The owner creates the company-controlled Cloudflare account and enables MFA/recovery custody. The owner completes any provider verification or billing steps; no payment/terms/account identity is invented by the agent.
2. Record account ownership, billing contact, backup/recovery custodians, approved region/location and retention. Share only account ID and intended bucket name as ordinary configuration; keep secret credentials in an owner-provided local protected file or approved secret manager, never chat/Git/issue comments.
3. Enable R2 after reviewing the current allowance/charges. Current Standard pricing is $0.015/GB-month, with an account-wide 10 GB allowance and operation allowances; egress is free for R2 itself. A 100 GB retained-backup example is about $1.35 storage with unused storage allowance, or $1.50 without it, before operations/other products. This is not an approved spend cap or a guarantee of a zero invoice. [Current R2 pricing](https://developers.cloudflare.com/r2/pricing/).

## Proposed configuration to review before upload

- Use a dedicated private staging-backup bucket; separate any future mutable pgBackRest operational repository from the immutable logical-copy tier and from software artifacts.
- Endpoint format: `https://<account-id>.r2.cloudflarestorage.com`; S3 region `auto`. Exact account/bucket values are not yet available. No r2.dev/public access, CDN distribution, public object policy or website hosting for backup data.
- Uploader token scoped to the selected backup bucket's object operations only; no account/bucket-policy administration. R2 object read/write credentials may include delete capability, so do not describe them as inherently append-only. Active bucket locks and separate retention-admin custody enforce the additional boundary.
- Approve retention before creating lock rules. R2 active bucket locks block overwrites/deletes but account/bucket administrators can change/remove rules. This is not a claim of irreversible compliance-mode WORM. [Bucket-lock behavior](https://developers.cloudflare.com/r2/buckets/bucket-locks/).
- Upload **ciphertext only**, with unique date/content-hash object keys and a protected manifest recording byte count, SHA-256, schema/build and retention. Never upload the database passwords, issuer/TLS keys, one-time access links or backup decryption key into the same bucket as a convenience.
- Establish an independently recoverable off-host copy of the encryption key before claiming host-loss recovery. The current one-time AES-GCM backup key remains server-root-only; that custody task is not finished.

## Required proof before marking R2 backups working

Configure access without logging secrets; upload a synthetic encrypted object, read it back, compare bytes/hash, decrypt with the recovery-held key and verify contents. Test overwrite/delete refusal with uploader credentials under the active retention rule. Upload actual staging encrypted backups, list/check them independently, download and restore into isolated scratch databases, reconcile schema/event/accounting/audit state and record observed RPO/RTO. Then configure a reviewed recurring encrypted backup/WAL strategy, retention, failure alerts and a recovery drill. Do not blanket-lock mutable pgBackRest metadata; lifecycle and repository compatibility must be tested.

Until account access exists, all upload/retention/restore steps are **NOT RUN / BLOCKED BY OWNER DECISION**. Initial local backup verification and runtime permission checks remain valid but do not substitute for this proof. Public hosting, production remote updates/licensing enforcement and customer pilot gates remain unchanged.
