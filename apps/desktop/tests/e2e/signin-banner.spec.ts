import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin, passActivation, signIn } from './seed';

test('public side banner respects placement and never gates sign-in', async () => {
  test.setTimeout(150000);
  let placement = 'signin';
  const requests: string[] = [];
  const server = createServer((req, res) => {
    if (req.url !== '/vendor/v1/banner') {
      res.writeHead(404).end();
      return;
    }
    requests.push(
      String(req.method) +
        ' ' +
        String(req.headers.cookie || '') +
        String(req.headers.authorization || ''),
    );
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        placement,
        headline: 'Manage expiry alerts',
        message: 'Choose six calendar months or set a specific date in Notifications.',
        artwork: '',
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('test server did not start');
    const options = {
      width: 1366,
      height: 768,
      env: {
        PHARMAPRO_LICENSE_SERVER_URL: 'http://127.0.0.1:' + addr.port,
        PHARMAPRO_ALLOW_HTTP_SYNC: '1',
      },
    };
    const first = await launchDesktop(options);
    try {
      await passActivation(first.page);
      await expect.poll(() => requests.length).toBeGreaterThan(0);
      await expect(first.page.getByLabel('Advertisement')).toHaveCount(0);
      await setupAdmin(first.page);
    } finally {
      await first.app.close();
    }
    const next = await launchDesktop({ ...options, userDataDir: first.userDataDir });
    try {
      const ad = next.page.getByLabel('Advertisement', { exact: true });
      await expect(ad).toContainText('Manage expiry alerts', { timeout: 15000 });
      await expect(ad.locator('a,button,input,iframe')).toHaveCount(0);
      if (process.env['OUT_DIR'])
        await next.page.screenshot({ path: process.env['OUT_DIR'] + '/Sign-in-banner.png' });
      await signIn(next.page, 'owner', 'owner-pass-1');
      await expect(ad).toHaveCount(0);
    } finally {
      await next.app.close();
    }
    placement = 'off';
    const last = await launchDesktop({ ...options, userDataDir: first.userDataDir });
    try {
      await expect(last.page.getByText('Fast checkout.', { exact: false })).toBeVisible();
      await signIn(last.page, 'owner', 'owner-pass-1');
      expect(requests.every((v) => v === 'GET ')).toBe(true);
    } finally {
      await last.app.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
