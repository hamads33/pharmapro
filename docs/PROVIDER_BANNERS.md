# Desktop sign-in advertising

Deploy the Go licensing service and its database migrations through 0005_signin_banner.sql. Use the established runtime role grants. Build the production desktop with the approved HTTPS licensing origin in apps/desktop/electron/main/services/licensing/policy.ts. A blank origin leaves the standard desktop panel in place. The unsigned local candidate has a blank origin.

In Behtreen Admin open **Publishing → Company & sign-in ads**. The same controls are available on the staff site's Company page. Only staff with company management permission can change the shared banner. Support sessions are read-only.

1. Select **Sign in**, **First-time setup**, or **Both screens**.
2. Enter a public headline and optional message. Optional artwork accepts PNG or JPEG up to 200 KB and 1920 pixels per side. Use a landscape image and keep important details in text.
3. Optionally select the last visible date in Pakistan. Apply the settings. The placement applies to all connected pharmacies using this licensing server.
4. To withdraw the ad, select **Off · keep draft** and apply. Expired or disabled content is excluded from the public response.

The public endpoint is GET /vendor/v1/banner. The desktop fetches it anonymously on opening the form, rate-limits requests for one minute and checks again every five minutes while the form stays open. The banner appears only where the desktop side panel is visible. The lock screen and signed-in workspace have no ads. A failed request restores the normal panel. The server records changes in the staff audit log. No tracking links, payment forms, scripts or remote image URLs are supported.

For a local rehearsal run the desktop Playwright test signin-banner.spec.ts against a development build. It starts its own loopback HTTP fixture and temporary pharmacy. The Go integration test TestVendorLifecycle exercises publishing, withdrawal, expiry, artwork rejection and permissions with disposable PostgreSQL.
