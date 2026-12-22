# Baseline

Clean default claude/pensive-maxwell-kq62v1 at 44eb5fdc57448dc0d95062479de6c5f3e020e504. No tags in this clone. Remote checkpoint/before-ui-redesign and claude/pensive-maxwell-kq62v1-owner-app also present. The latter contains mobile/owner-app at 3bb3282. Its api.ts retains pp_owner via Set-Cookie and sends x-requested-with and x-csrf-token. Release identity remains unconfirmed.

apps/desktop is the offline Electron POS. apps/api is Fastify with PostgreSQL migrations 1–8. Owner sign-in uses scrypt, a persisted session and optional or required TOTP. Desktop sync has separate device credentials. Production disables support access. apps/admin-web and apps/license-admin are separate web projects. apps/license-server has separate signing material and storage. Keep all five projects and shared packages for regression testing and rollback.

Run python docs/go-migration/inventory.py from the repository root. This source index does not establish behavioral coverage. Reconcile dynamically composed routes, actions and release artifacts manually before sign-off.


The detached original checkout passed typecheck and build. Shared package tests passed 131 cases. The independently rerun API passed 72 with four skipped and licensing passed 33 with two skipped. Architecture passed 17 using vitest.architecture.config.ts with 60000 ms test and hook timeouts after a support integration timeout at 5000 ms. Admin web passed three. The existing lint run flagged k6 __ENV declarations.

The first desktop run excluded 22 generated adapter tests from baseline accounting. Of the 368 original cases, 357 passed, six skipped and five failed including cloud timeouts, archive retention and a fixed sales reporting period. Electron passed 58, failed two, skipped 30 and left one unrun. USB redundancy requires independent storage and the date picker assumed a different current month. See ELECTRON.txt. No client source was fixed to change these results.

Use a disposable checkout at the baseline SHA with Node 24.19.0, pnpm 10.28, PostgreSQL 16 on loopback and TEST_DATABASE_URL pointing only to a development cluster that allows creation of temporary databases. Run pnpm install --frozen-lockfile, pnpm typecheck, pnpm build, pnpm test and pnpm exec vitest run --config vitest.architecture.config.ts --testTimeout=60000 --hookTimeout=60000. See RESOURCE_BENCHMARK.md for matched measurements.

The clean serial run in apps/desktop with vitest run --maxWorkers=1 --minWorkers=1 --testTimeout=120000 --hookTimeout=120000 passed 359, failed three and skipped six in 466.95 s. Both cloud timeouts cleared. The two Q-67 archive scenarios and the last-30-day best seller case still failed with the original code. No wall-clock override was used in this baseline.
