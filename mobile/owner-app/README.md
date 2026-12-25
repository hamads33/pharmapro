# PharmaPro Owner

Read-only Expo SDK 53 mobile companion for the Go /owner/v1 API. Sign in with your HTTPS dashboard address, owner email and password. Complete two-step verification when required. Only the address and email are remembered in secure storage. Server permissions govern cashier visibility.

The mobile screens use Outfit, monochrome navigation, pale backgrounds, white panels and status colors from the desktop design. No desktop update is required.

- Overview compares sales and refunds with the prior period. Select a chart day for details. Cash flow is based on recorded payments and refunds, not a physical drawer count or profit.
- Sales includes receipt search, payment and batch details, returns and held stock.
- Stock covers products, pricing units, quantities, expiry, batches and movements.
- Reports groups results by day, week and month, ranks medicines and shows authorized cashier activity.
- Review supplier records, invoices and line items, and check synchronization before using figures. Reports use Pakistan business dates and integer paisa.

## Development

Run npm ci, npm run typecheck and npm test from this directory. Set OWNER_API_URL to a disposable seeded demo API to enable the integration suite. Never point tests at production.

Use npx expo start for development. Use npx expo export --platform android for a Hermes bundle or npx expo export --platform web for a browser build. Browser access needs the API to accept the preview origin.

For local Android testing with the Android SDK and Java installed, run npx expo prebuild --platform android and then gradlew.bat assembleRelease from android on Windows. The default debug signing key is for testing only. Distribution requires the appropriate private signing key. An exported JS bundle alone cannot be installed as an APK.

## Mobile tools

Use More to manage supplier demands. Add catalogue or custom items, review suggested pack quantities, save by supplier, edit, duplicate, print or share a PDF. A demand is a draft. It does not send an order, post a purchase or change stock. Sales, returns and purchase detail views can export A4 records. Share these files only with authorized people.

Use Alerts & reminders to set the expiry window and custom reminders. Scheduled phone alerts require permission and use generic text. Open the app to check current inventory. The app stores demands and preferences locally per account and server. Browser previews use tab storage. These records do not sync to desktop or other phones. Back up important demands as PDFs before uninstalling.

Selling, scanning, receipt configuration, printer setup and staff administration stay outside the owner app. Behtreen staff use the separate admin-app package.
