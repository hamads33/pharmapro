# Owner dashboard validation

Local Windows host, WSL2 Ubuntu 24.04, Linux amd64, Go 1.27.2, PostgreSQL 16 Alpine, real Chromium via Playwright CLI. The test fixture contains only synthetic data. This is an application check on a development host, with no resource cap.

## Reproduction

Use a fresh disposable database migrated through 0008. Set OWNER_TEST_DATABASE_URL to that database only. Install locked legacy workspace dependencies and run from the repository root. Keep reference JSON in a private temporary path. The legacy ingestion path writes a pairing, synthetic events and projections.

```sh
export OWNER_REFERENCE=$(mktemp)
(
cd apps/api
node --import tsx --input-type=module <<'EOF'
import {buildFixture,ingestFixture} from './src/owner/fixture.ts';
import {createPool} from './src/db/pool.ts';
import {SyncService} from './src/sync/service.ts';
if (!process.env.OWNER_TEST_DATABASE_URL) throw Error('Missing fixture database');
const db=createPool(process.env.OWNER_TEST_DATABASE_URL);
const f=buildFixture({products:40,days:60,salesPerDay:12,endDate:'2026-10-21',seed:11});
await ingestFixture(new SyncService(db),f.rows).finally(()=>db.end());
EOF
node --import tsx ../../goapp/owner/reference.mjs > "$OWNER_REFERENCE"
)
cd goapp
go test -buildvcs=false -count=1 -v -bench=. -benchtime=200ms ./owner
SUPPORT_DISPOSABLE_TEST_DATABASE_URL="$OWNER_TEST_DATABASE_URL" go test -buildvcs=false -count=1 -v ./support
```

Run the comparisons immediately to avoid time-dependent changes in freshness or Karachi date. The support suite writes a synthetic MFA flag, session and grants. Destroy this isolated database after testing.

## Results

* All 17 JSON report responses matched the parsed legacy service responses for this fixture with cashier reporting enabled. Gross 5,332,200 paisa less 308,900 paisa refunds yielded 5,023,300 paisa net on 720 sales. The query includes 22 August for purchase data, with sales from 23 August to 21 October 2026.
* 36 PostgreSQL route subtests passed, covering 17 JSON paths including missing detail IDs, 11 HTML fragments and eight populated detail requests. Four additional unit tests covered template escaping and fragment boundaries, exact formatting, filters and route guards. Tests inject an authorization callback. Browser authentication was tested separately.
* In the browser, the first form submission exposed an Origin mismatch with the no-referrer policy. Changing to same-origin restored sign-in. A legacy-created synthetic account signed in with MFA optional in the isolated test environment. A boosted date filter returned 200, 61 chart bars and Rs 50233.00 net. Inventory pagination returned 15 remaining records. Back, product details, reload and the legacy sales hash worked. Signed-in setup-token hash navigation filled 32 synthetic characters and cleared the token from the URL. Removing the session cookie before a boosted expiry click navigated to the full login page. JavaScript-disabled sales filters returned 25 records. Sales, purchases, suppliers, returns, held stock, movements, expiry, sync and account routes returned 200.
* Document widths matched viewports at [1440 × 1050](owner-1440.png), [768 × 1024](owner-768.png) and [390 × 844](owner-390.png). Screenshots precede the table allocation optimization.
* The synthetic 30-point fragment benchmark went from 4,224,345 ns/op, 192,279 B/op, 6,698 allocations/op to 2,302,807 ns/op, 98,655 B/op, 3,399 allocations/op after moving repeated template index operations into Go. Concurrent builds affected timing. This excludes authentication and database traffic.

No claim is made for every possible query, malformed input, historical release, native mobile app or all browser engines. Support read signatures are checked on compact JSON in the order sent by the vendor. Noncanonical escaping can differ from the legacy JSON.stringify behavior. No production support route is enabled.
