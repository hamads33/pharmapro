# Provider-managed Windows releases

The unsigned local build has no release or publisher pins. It never polls or installs provider updates. The mobile staff console controls distribution of Windows desktop installers through the existing Go vendor service. Android application updates use their own distribution process.

## Before enabling a customer build

Use a reviewed Windows x64 release build with the existing PharmaPro POS installer identity. Configure these **public build inputs** in the desktop main process.

| Source in `electron/main/services` | Public input |
| --- | --- |
| `licensing/policy.ts` | Set `LICENSE_SERVER_URL` to the HTTPS origin serving the Go license app. This origin also serves sign-in branding. |
| `updates/update-service.ts` | Pin the provider's approved Ed25519 release public keys in `PRODUCTION_RELEASE_KEYS`, keyed by `rel_prod_…` IDs. Use raw 32-byte public keys encoded as unpadded base64url. |
| `updates/update-config.ts` | Pin the Windows publisher certificate thumbprints in `PRODUCTION_PUBLISHER_THUMBPRINTS`. Use `CUSTOMER_CHANNEL` to select stable or pilot. |

Keep private keys outside the client and repository. The provider service requires its dedicated release signer through `LICENSE_RELEASE_KID` and `LICENSE_RELEASE_KEY_FILE`. Its release key must be independent of license signing. Development trust files and environment overrides cannot enable packaged updates.

The pilot packaging configuration skips executable metadata editing and code signing. A real distribution requires a properly signed Windows installer with a trusted certificate chain, a pinned publisher, product name **PharmaPro POS** and the exact release version. Validate the signed artifact and the initial trusted client on a pilot PC before distribution. An existing unconfigured client needs a manually verified upgrade to acquire those public trust settings.

## Publish and monitor

1. In the staff app choose **Publishing → Software updates**. Sign in with an authorized release account. **Company & sign-in ads** opens the separate company settings.
2. Create an installer draft using a versioned HTTPS artifact, exact filename, byte size, base64 SHA-512, minimum source version, target schema, supported branch protocol range and release notes. Verify the stored artifact.
3. Start with a limited rollout. Stable publishing requires a different super admin from the draft author. The server signs the release state and assigns a new channel sequence. Use the rollout controls to increase coverage, pause, resume or withdraw.
4. Signed manifests expire after 24 hours. To continue offering the same approved release, verify the installer and submit the current rollout percentage again before expiry. Only the latest sequence on each channel is served. Avoid updating an older release unintentionally.

## What happens on the PC

While running, an enabled client checks `/updates/v1/manifest/{channel}` after a 15–45 second startup delay and every 15 minutes thereafter. Distribution uses polling. There is no inbound listener or remote command execution. Eligible clients request a Windows notification once per release per app session. Administrators can also use **Settings → Updates → Check now**.

The administrator reviews the offer, downloads and verifies it, opens a maintenance window and chooses **Back up and install**. A staged file stays local until that action. After backup the release must still be confirmed online. A changed sequence requires a new review. A pause, withdrawal, stale response or unavailable server blocks launch. File integrity, publisher, product identity, maintenance lease, active payments, print jobs and protocol compatibility remain enforced. Check update history after restart and close maintenance only after all counters have recovered.
