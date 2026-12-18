import { expect } from '@playwright/test';
import { test } from '../core';
import { HomePage } from '../pages';

test('Site-configured feature flags override localStorage and disable local toggles while unconfigured flags remain toggleable', async ({
  page,
}) => {
  const homePage = new HomePage(page);

  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('__o3_6438_seeded')) {
      return;
    }
    window.sessionStorage.setItem('__o3_6438_seeded', 'true');

    // Simulate pre-existing browser localStorage values, including a flag the user turned on locally
    window.localStorage.setItem('openmrs:feature-flag:site-rollback-flag', 'true');
    window.localStorage.setItem(
      'openmrs:feature-flag-meta:site-rollback-flag',
      JSON.stringify({ label: 'Site Rollback Flag', description: 'Rolled back via site configuration' }),
    );
    window.localStorage.setItem('openmrs:feature-flag:site-enabled-flag', 'false');
    window.localStorage.setItem(
      'openmrs:feature-flag-meta:site-enabled-flag',
      JSON.stringify({ label: 'Site Enabled Flag', description: 'Enabled via site configuration' }),
    );
    window.localStorage.setItem('openmrs:feature-flag:browser-local-flag', 'false');
    window.localStorage.setItem(
      'openmrs:feature-flag-meta:browser-local-flag',
      JSON.stringify({ label: 'Browser Local Flag', description: 'Controlled per browser' }),
    );
    window.localStorage.setItem(
      'openmrs:temporaryConfig',
      JSON.stringify({
        '@openmrs/esm-feature-flags': {
          featureFlags: {
            'site-rollback-flag': false,
            'site-enabled-flag': true,
          },
        },
      }),
    );
  });

  await test.step('When I visit the Home page and open the Feature flags tab in Implementer Tools', async () => {
    await homePage.goto();
    await page.getByRole('button', { name: 'Implementer Tools', exact: true }).click();
    await page.getByRole('tab', { name: /feature flags/i }).click();
  });

  await test.step('Then site-configured flags reflect site config precedence, show the indicator, and disable toggling', async () => {
    const rollbackRow = page.getByRole('row', { name: /site rollback flag/i });
    const rollbackToggle = rollbackRow.getByRole('switch');
    await expect(rollbackToggle).toBeDisabled();
    await expect(rollbackToggle).toHaveAttribute('aria-checked', 'false');
    await expect(rollbackRow.getByText('Set by site configuration')).toBeVisible();

    const enabledRow = page.getByRole('row', { name: /site enabled flag/i });
    const enabledToggle = enabledRow.getByRole('switch');
    await expect(enabledToggle).toBeDisabled();
    await expect(enabledToggle).toHaveAttribute('aria-checked', 'true');
    await expect(enabledRow.getByText('Set by site configuration')).toBeVisible();
  });

  await test.step('And unconfigured flags remain toggleable and persist to localStorage', async () => {
    const localRow = page.getByRole('row', { name: /browser local flag/i });
    const localToggle = localRow.getByRole('switch');
    await expect(localToggle).toBeEnabled();
    await expect(localToggle).toHaveAttribute('aria-checked', 'false');
    await expect(localRow.getByText('Set by site configuration')).toHaveCount(0);

    await localRow.locator('.cds--toggle__appearance').click();
    await expect(localToggle).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('openmrs:feature-flag:browser-local-flag')))
      .toBe('true');
  });

  await test.step('When site config overrides are cleared, flags revert to their preserved browser localStorage values', async () => {
    await page.getByRole('tab', { name: /configuration/i }).click();
    await page.getByRole('button', { name: /clear local config/i }).click();
    await page.getByRole('tab', { name: /feature flags/i }).click();

    const rollbackRow = page.getByRole('row', { name: /site rollback flag/i });
    await expect(rollbackRow.getByRole('switch')).toBeEnabled();
    await expect(rollbackRow.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(rollbackRow.getByText('Set by site configuration')).toHaveCount(0);

    const enabledRow = page.getByRole('row', { name: /site enabled flag/i });
    await expect(enabledRow.getByRole('switch')).toBeEnabled();
    await expect(enabledRow.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(enabledRow.getByText('Set by site configuration')).toHaveCount(0);
  });
});
