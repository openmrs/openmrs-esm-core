import { expect } from '@playwright/test';
import { test } from '../core';
import { HomePage } from '../pages';

test('Toggle the omnibar feature flag on and off from Implementer Tools', async ({ page }) => {
  const homePage = new HomePage(page);
  const topNav = page.getByRole('banner', { name: 'OpenMRS' });
  const omnibarExtension = topNav.locator('[data-extension-id="omnibar"]');
  const omnibarInput = topNav.getByRole('combobox', { name: /search.*pages|type what to look for/i });
  const omnibarListbox = page.getByRole('listbox', { name: /search.*pages|type what to look for/i });
  const omnibarPanelFooter = omnibarExtension.getByText(/esc to close/i);
  const implementerToolsButton = topNav.getByRole('button', { name: /implementer tools/i });
  const featureFlagsTab = page.getByRole('tab', { name: /feature flags/i });
  const implementerToolsPopup = page.locator('[data-openmrs-implementer-tools] > div').filter({ has: featureFlagsTab });
  const omnibarFlagSwitch = implementerToolsPopup.getByRole('switch', { name: /^omnibar$/i });
  // Carbon renders the Toggle's <button role="switch"> as 1x1 visually-hidden at -1px offset,
  // so Playwright clicks the visible sibling wrapper instead (which forwards to onToggle).
  const omnibarFlagToggle = omnibarFlagSwitch.locator('xpath=following-sibling::*[1]');

  const expectOmnibarDisabledAndShortcutsIgnored = async () => {
    await expect(omnibarExtension).toHaveCount(0);
    await expect(omnibarInput).toBeHidden();

    for (const shortcut of ['Control+k', 'Meta+k']) {
      await page.keyboard.press(shortcut);
      await expect(omnibarExtension).toHaveCount(0);
      await expect(omnibarInput).toBeHidden();
      await expect(omnibarListbox).toBeHidden();
    }
  };

  const expectShortcutOpensOmnibar = async (shortcut: string) => {
    await page.keyboard.press(shortcut);
    await expect(omnibarInput).toBeFocused();
    await expect(omnibarInput).toHaveAttribute('aria-expanded', 'true');
    await expect(omnibarPanelFooter).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(omnibarInput).toHaveAttribute('aria-expanded', 'false');
    await expect(omnibarInput).not.toBeFocused();
    await expect(omnibarPanelFooter).toBeHidden();
  };

  const toggleOmnibarFlag = async (expectedCurrentState: boolean) => {
    await implementerToolsButton.click();
    await expect(implementerToolsPopup).toBeVisible();
    await featureFlagsTab.click();
    await expect(featureFlagsTab).toHaveAttribute('aria-selected', 'true');
    await expect(omnibarFlagSwitch).toHaveAttribute('aria-checked', String(expectedCurrentState));

    await omnibarFlagToggle.click();
    await expect(omnibarFlagSwitch).toHaveAttribute('aria-checked', String(!expectedCurrentState));

    await implementerToolsPopup.getByRole('button', { name: /^close$/i }).click();
    await expect(implementerToolsPopup).toBeHidden();
  };

  await test.step('When I visit the Home page with the omnibar flag off by default', async () => {
    await homePage.goto();
    await expect(page).toHaveURL(/\/spa\/home\/\w+/);
    await expect(implementerToolsButton).toBeVisible();
    await expect(topNav.getByRole('button', { name: /search patient/i })).toBeVisible();
  });

  await test.step('Then the top bar does not show the omnibar and Ctrl/⌘K does nothing', async () => {
    await expectOmnibarDisabledAndShortcutsIgnored();
  });

  await test.step('When I turn the Omnibar feature flag on in Implementer Tools', async () => {
    await toggleOmnibarFlag(false);
  });

  await test.step('Then the top bar shows the omnibar and Ctrl/⌘K opens it', async () => {
    await expect(omnibarExtension).toBeVisible();
    await expect(omnibarInput).toBeVisible();
    await expect(omnibarInput).toHaveAttribute('aria-expanded', 'false');

    await expectShortcutOpensOmnibar('Control+k');
    await expectShortcutOpensOmnibar('Meta+k');
  });

  await test.step('And reloading keeps the omnibar enabled in the top bar', async () => {
    await page.reload();
    await expect(omnibarExtension).toBeVisible();
    await expect(omnibarInput).toBeVisible();
    await expectShortcutOpensOmnibar('ControlOrMeta+k');
  });

  await test.step('When I turn the Omnibar feature flag off again in Implementer Tools', async () => {
    await toggleOmnibarFlag(true);
  });

  await test.step('Then the omnibar leaves the top bar and Ctrl/⌘K does nothing again', async () => {
    await expectOmnibarDisabledAndShortcutsIgnored();

    await page.reload();
    await expect(implementerToolsButton).toBeVisible();
    await expect(topNav.getByRole('button', { name: /search patient/i })).toBeVisible();
    await expectOmnibarDisabledAndShortcutsIgnored();
  });
});
