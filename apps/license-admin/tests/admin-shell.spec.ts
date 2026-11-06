import { expect, test } from '@playwright/test';

test('support request UI submits narrow purpose and duration without pretending access was approved (mocked transport)', async ({
  page,
}) => {
  let submitted: unknown;
  let dataReads = 0;
  await page.route('**/vendor/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/vendor/v1/auth/me')
      return route.fulfill({
        json: {
          admin: {
            id: '00000000-0000-4000-8000-000000000001',
            displayName: 'Test Super Admin',
            email: 'test@example.test',
            role: 'super_admin',
          },
          scope: 'full',
          csrfToken: 'test',
          roleLabel: 'Super Admin',
          permissions: ['platform.read', 'staff.manage'],
          support: null,
        },
      });
    if (path === '/vendor/v1/company')
      return route.fulfill({
        json: { name: 'PharmaPro', tagline: 'Test', supportEmail: '', website: '', logo: null },
      });
    if (path === '/vendor/v1/support/owner/request') {
      submitted = route.request().postDataJSON();
      return route.fulfill({
        json: {
          requestId: '00000000-0000-4000-8000-000000000002',
          expiresAt: '2026-11-06T20:00:00Z',
        },
      });
    }
    if (path.startsWith('/vendor/v1/support/owner/')) dataReads++;
    return route.fulfill({ json: {} });
  });
  await page.goto('/#/owner-support/customer-A');
  await page
    .getByRole('textbox', { name: 'Support reason', exact: true })
    .fill('Diagnose dashboard freshness');
  await page.getByRole('textbox', { name: 'Requested minutes (5–60)', exact: true }).fill('10');
  await page.getByRole('button', { name: 'Request owner approval', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('No operational access has been granted');
  expect(submitted).toEqual({
    customerId: 'customer-A',
    reason: 'Diagnose dashboard freshness',
    minutes: 10,
    scopes: ['accounts'],
  });
  expect(dataReads).toBe(0);
});

test('responsive branding and visible logout; a network failure never pretends the session ended', async ({
  page,
}) => {
  let signedIn = true;
  let failLogout = true;
  await page.route('**/vendor/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/vendor/v1/auth/logout') {
      if (failLogout) return route.abort();
      signedIn = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/vendor/v1/auth/me')
      return route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn
          ? {
              admin: {
                id: '00000000-0000-4000-8000-000000000001',
                displayName: 'Test Super Admin',
                email: 'test@example.test',
                role: 'super_admin',
              },
              scope: 'full',
              csrfToken: 'test',
              roleLabel: 'Super Admin',
              permissions: ['platform.read', 'staff.manage', 'audit.read'],
              support: null,
            }
          : { message: 'Sign in' },
      });
    if (path === '/vendor/v1/company')
      return route.fulfill({
        json: {
          name: 'PharmaPro',
          tagline: 'Pharmacy software & licensing',
          supportEmail: '',
          website: '',
          logo: null,
        },
      });
    if (path === '/vendor/v1/overview')
      return route.fulfill({
        json: {
          customers: 3,
          activeLicenses: 2,
          activeComputers: 1,
          renewalsDue: 0,
          recentCustomers: [],
        },
      });
    return route.fulfill({ json: { customers: [], staff: [], roles: [] } });
  });
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  await expect(
    page.locator('header').getByRole('button', { name: 'Log out', exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Company branding' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Close navigation' })).not.toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.locator('header').getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByText('The licensing server cannot be reached.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  failLogout = false;
  await page.locator('header').getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
});

test('impersonation is prominently identified and returns to the original account', async ({
  page,
}) => {
  let support = true;
  await page.route('**/vendor/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/vendor/v1/support/stop') {
      support = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/vendor/v1/auth/me')
      return route.fulfill({
        json: {
          admin: {
            id: '00000000-0000-4000-8000-000000000001',
            displayName: support ? 'Support Agent' : 'Super Admin',
            email: 'test@example.test',
            role: support ? 'support_engineer' : 'super_admin',
          },
          scope: 'full',
          csrfToken: 'test',
          roleLabel: 'Test role',
          permissions: support ? ['platform.read'] : ['platform.read', 'staff.manage'],
          support: support
            ? {
                kind: 'staff',
                targetId: 'target',
                targetName: 'Support Agent',
                operatorName: 'Super Admin',
                until: new Date(Date.now() + 60000).toISOString(),
                reason: 'Investigate access',
              }
            : null,
        },
      });
    if (path === '/vendor/v1/company')
      return route.fulfill({
        json: {
          name: 'PharmaPro',
          tagline: 'Pharmacy software & licensing',
          supportEmail: '',
          website: '',
          logo: null,
        },
      });
    return route.fulfill({
      json: {
        customers: 1,
        activeLicenses: 1,
        activeComputers: 1,
        renewalsDue: 0,
        recentCustomers: [],
      },
    });
  });
  await page.goto('/#/overview');
  await expect(page.getByText('Impersonating Support Agent · Read-only')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Company branding' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Return to Super Admin' }).click();
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Company branding' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Return to Super Admin' })).toHaveCount(0);
});
