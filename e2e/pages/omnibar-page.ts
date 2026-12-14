import { type Locator, type Page } from '@playwright/test';

export class OmnibarPage {
  constructor(readonly page: Page) {}

  readonly omnibarExtension = (): Locator => this.page.locator('[data-extension-id^="omnibar"]').first();
  readonly omnibarInput = (): Locator =>
    this.page.getByRole('combobox', { name: /search.*pages|type what to look for/i });
  readonly iconTrigger = (): Locator =>
    this.omnibarExtension()
      .locator('[data-testid="searchPatientIcon"], [data-tutorial-target="search-patient-icon"]')
      .first();
  readonly resultsListbox = (): Locator => this.page.getByRole('listbox');

  async gotoHome() {
    await this.page.goto('home');
  }

  async enableOmnibarOptIn() {
    await this.page.addInitScript(() => {
      window.localStorage.setItem('openmrs:feature-flag:omnibar', 'true');

      try {
        const tempConfig = JSON.parse(window.localStorage.getItem('openmrs:temporaryConfig') || '{}');
        const primaryNav = tempConfig['@openmrs/esm-primary-navigation-app'] ?? {};
        const extensionSlots = primaryNav.extensionSlots ?? {};
        const topNavSlot = extensionSlots['top-nav-actions-slot'] ?? {};
        const remove = Array.isArray(topNavSlot.remove) ? topNavSlot.remove : [];
        if (!remove.includes('patient-search-icon')) {
          tempConfig['@openmrs/esm-primary-navigation-app'] = {
            ...primaryNav,
            extensionSlots: {
              ...extensionSlots,
              'top-nav-actions-slot': {
                ...topNavSlot,
                remove: [...remove, 'patient-search-icon'],
              },
            },
          };
          window.localStorage.setItem('openmrs:temporaryConfig', JSON.stringify(tempConfig));
        }
      } catch {
        // Ignore malformed localStorage state and proceed with feature-flag opt-in.
      }
    });
  }

  async open(): Promise<Locator> {
    const input = this.omnibarInput();
    const trigger = this.iconTrigger();

    await input.or(trigger).first().waitFor({ state: 'visible' });

    if (await input.isVisible()) {
      await input.click();
      return input;
    }

    await trigger.click();
    await input.waitFor({ state: 'visible' });
    return input;
  }

  async typeQuery(query: string) {
    const input = await this.open();
    await input.fill('');
    await input.pressSequentially(query);
  }

  option(name: string | RegExp): Locator {
    return this.resultsListbox().getByRole('option', { name });
  }
}
