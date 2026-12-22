# Baseline

Clean default claude/pensive-maxwell-kq62v1 at 44eb5fdc57448dc0d95062479de6c5f3e020e504. No tags in this clone. Remote checkpoint/before-ui-redesign and claude/pensive-maxwell-kq62v1-owner-app also present. The latter contains mobile/owner-app at 3bb3282. Its api.ts retains pp_owner via Set-Cookie and sends x-requested-with and x-csrf-token. Release identity remains unconfirmed.

apps/desktop is the offline Electron POS. apps/api is Fastify with PostgreSQL migrations 1–8. Owner sign-in uses scrypt, a persisted session and optional or required TOTP. Desktop sync has separate device credentials. Production disables support access. apps/admin-web and apps/license-admin are separate web projects. apps/license-server has separate signing material and storage. Keep all five projects and shared packages for regression testing and rollback.

Run python docs/go-migration/inventory.py from the repository root. This source index does not establish behavioral coverage. Reconcile dynamically composed routes, actions and release artifacts manually before sign-off.

