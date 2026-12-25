# Behtreen Admin

Private Expo application for Behtreen staff. Install separately from PharmaPro Owner. The Android and iOS identifier is pk.behtreen.admin.

Enter the HTTPS origin of your Behtreen licence server, confirmed through your staff onboarding channel. Select a workspace and sign in with your vendor credentials and MFA. For support, select the customer and use the existing consent flow. Staff permissions, client approvals, audit history, session expiry and logout are enforced by the Go vendor portal. Use Sign out in the portal before leaving a shared device. Home leaves the view and does not revoke a server session.

The native launcher remembers the server address in SecureStore. It opens the server's /vendor/ pages in a private WebView with same-origin navigation checks. Passwords and verification codes are submitted directly to the portal. The browser preview navigates in the current tab. Rebuild and deploy the Go licence service to include the updated embedded mobile stylesheet.

Run npm ci, npm run typecheck and npm test from this directory. Start development with npx expo start. For distribution, use your own signing credentials and verify against a staging server on a real phone. Test both authorized and denied roles, MFA, logout, client consent, device replacement and session expiry before release.
