import { expect } from '@playwright/test';
import { test } from '../core';
import { OmnibarPage } from '../pages';

test.beforeEach(async ({ page }) => {
  const omnibarPage = new OmnibarPage(page);
  await omnibarPage.enableOmnibarOptIn();
});

test('Navigate to default Reference Application pages via /go and plain text', async ({ page }) => {
  const omnibarPage = new OmnibarPage(page);

  await test.step('When I visit the Home page', async () => {
    await omnibarPage.gotoHome();
    await expect(page).toHaveURL(/\/spa\/home/);
  });

  await test.step('And I open the omnibar and enter "/go ward"', async () => {
    await omnibarPage.typeQuery('/go ward');
    const wardOption = omnibarPage.option('Ward');
    await expect(wardOption).toBeVisible();
    await expect(wardOption).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
  });

  await test.step('Then the Ward page opens at /home/ward', async () => {
    await expect(page).toHaveURL(/\/spa\/home\/ward$/);
    await expect(page.getByRole('button', { name: 'Manage' })).toBeVisible();
  });

  await test.step('When I open the omnibar and type "appointments"', async () => {
    await omnibarPage.typeQuery('appointments');
    const appointmentsOption = omnibarPage.option('Appointments');
    await expect(appointmentsOption).toBeVisible();
    await appointmentsOption.click();
  });

  await test.step('Then the Appointments page opens at /home/appointments', async () => {
    await expect(page).toHaveURL(/\/spa\/home\/appointments$/);
    await expect(page.getByTestId('appointments-header')).toBeVisible();
  });
});
