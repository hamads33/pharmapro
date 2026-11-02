# PharmaPro Owner (Android)

Read-only companion app for pharmacy owners. React Native (Expo SDK 53), same look as the
desktop redesign: night ink, lavender accent, gradient cards, Plus Jakarta Sans.

| Screen | What it shows |
|---|---|
| Sign in | Dashboard address, e-mail, password, two-step code. Only the address and e-mail are remembered (secure storage), never the password. |
| Home | Net sales with change against the previous period, a daily chart, bills, cash in drawer, returns, stock value, alerts (out of stock, low stock, expiring and expired batches), best sellers, data freshness. |
| Sales | Bills for today, 7 or 30 days. Receipt search, infinite scroll, returns marked. |
| Stock | Low, out of stock, expiring and expired batches, with value at cost |
| Account | Owner, two-step status, checkout-computer sync status, sign out |

## What it can and cannot do

- It uses the existing owner API (`/owner/v1`), the same one as the web dashboard. That API is GET-only for reports. The app calls only sign-in, sign-out and report endpoints, so **nothing can be changed from the phone**.
- The session is the API's HttpOnly cookie. It has the same 8-hour limit and the same two-step verification rules as the web dashboard.
- Android permissions: internet only. Camera, location, storage and microphone are blocked in `app.json`.
- Release builds talk to **https** servers only. Android blocks plain http in release builds.

## Develop and test locally

```bash
# 1. Local demo owner API (real API, throw-away PostgreSQL, 60 days of generated records)
TEST_DATABASE_URL=postgres://pharmapro:pharmapro@127.0.0.1:5432/pharmapro_test \
  pnpm --filter @pharmapro/api demo:owner
#    sign in as owner@demo.pharmapro.test / Shifa-Demo-2026!

# 2. The app
cd mobile/owner-app
npm ci
npm run typecheck
OWNER_API_URL=http://127.0.0.1:8787 npm test   # unit + integration against the demo API
npx expo start                                  # Expo Go / emulator
```

## APK

The GitHub Actions workflow `Owner app (Android)` runs on every push to this branch:

1. typecheck;
2. tests against the local demo API;
3. `expo prebuild` and `gradlew assembleRelease`;
4. uploads `app-release.apk` with its SHA-256 as an artifact.

The APK is signed with the Android **debug** key, for sideloading and testing only. A Play Store release needs your own upload key and is not set up. Nothing is deployed.

## Verified in this session

- Typecheck is clean. 8 unit and integration tests pass against the real local owner API: wrong password, sign-in, every report, paging, sign-out returning 401, and an unreachable server.
- The Android JS bundle builds with Metro (`expo export --platform android`).
- The same screens were rendered with react-native-web at 393×852 and driven end to end with Playwright against the demo API, with no page errors.
- **Not yet verified:** running on a real Android phone or emulator. No Android SDK or device is available here; the CI APK job is the first native build.
