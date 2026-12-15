import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { getAppNames, getMountedApps, start, triggerAppChange, unregisterApplication } from 'single-spa';
import { configInternalStore, provide, resetConfigSystem, temporaryConfigStore } from '@openmrs/esm-config';
import { importDynamic } from '@openmrs/esm-dynamic-loading';
import {
  featureFlagsModuleName,
  featureFlagsStore,
  registerFeatureFlag,
  setFeatureFlag,
  setupFeatureFlags,
} from '@openmrs/esm-feature-flags';
import { getSyncLifecycle } from '@openmrs/esm-react-utils';
import { finishRegisteringAllApps, registerApp } from '@openmrs/esm-routes';

vi.mock('@openmrs/esm-dynamic-loading', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openmrs/esm-dynamic-loading')>();
  return {
    ...actual,
    importDynamic: vi.fn(),
  };
});

const testAppName = '@openmrs/esm-flagged-page-test-app';

function SiteControlledPage() {
  return <div>Site Controlled Page Content</div>;
}

function LocalControlledPage() {
  return <div>Local Controlled Page Content</div>;
}

describe('Feature flag routing integration', () => {
  let appsContainer: HTMLDivElement;

  beforeAll(() => {
    appsContainer = document.createElement('div');
    appsContainer.id = 'omrs-apps-container';
    document.body.appendChild(appsContainer);

    setupFeatureFlags();

    registerApp(testAppName, {
      featureFlags: [
        {
          flagName: 'site-controlled-page',
          label: 'Site Controlled Page',
          description: 'Page controlled by site feature flag',
        },
        {
          flagName: 'local-controlled-page',
          label: 'Local Controlled Page',
          description: 'Page controlled by local feature flag',
        },
      ],
      pages: [
        {
          component: 'SiteControlledPage',
          route: 'site-controlled-page',
          featureFlag: 'site-controlled-page',
        },
        {
          component: 'LocalControlledPage',
          route: 'local-controlled-page',
          featureFlag: 'local-controlled-page',
        },
      ],
    });

    finishRegisteringAllApps();
    start();
  });

  beforeEach(async () => {
    vi.mocked(importDynamic).mockImplementation(async (appName: string) => {
      if (appName === testAppName) {
        return {
          SiteControlledPage: getSyncLifecycle(SiteControlledPage, {
            moduleName: testAppName,
            featureName: 'site-controlled-page',
            disableTranslations: true,
          }),
          LocalControlledPage: getSyncLifecycle(LocalControlledPage, {
            moduleName: testAppName,
            featureName: 'local-controlled-page',
            disableTranslations: true,
          }),
        };
      }
      return {};
    });

    localStorage.clear();
    featureFlagsStore.setState({ flags: {} });
    temporaryConfigStore.setState({ config: {} });
    configInternalStore.setState({ providedConfigs: [], schemas: {}, moduleLoaded: {}, moduleStarted: {} });
    resetConfigSystem();
    setupFeatureFlags();
    window.history.replaceState({}, '', '/openmrs/spa/');
    await triggerAppChange();
  });

  afterEach(async () => {
    window.history.replaceState({}, '', '/openmrs/spa/');
    featureFlagsStore.setState({ flags: {} });
    await triggerAppChange();
  });

  afterAll(async () => {
    await Promise.all(getAppNames().map((appName) => unregisterApplication(appName)));
    appsContainer.remove();
  });

  it('unmounts an open page immediately on rollback and mounts it again when re-enabled at the same URL', async () => {
    localStorage.setItem('openmrs:feature-flag:site-controlled-page', 'true');
    registerFeatureFlag('site-controlled-page', 'Site Controlled Page', 'Controlled centrally');

    window.history.replaceState({}, '', '/openmrs/spa/site-controlled-page');
    await triggerAppChange();

    expect(await screen.findByText('Site Controlled Page Content')).toBeInTheDocument();
    expect(getMountedApps()).toContain(`${testAppName}-page-0`);

    // Roll back via Implementer Tools temporary config while viewing the page.
    temporaryConfigStore.setState({
      config: {
        [featureFlagsModuleName]: {
          featureFlags: {
            'site-controlled-page': false,
          },
        },
      },
    });

    await waitFor(() => {
      expect(screen.queryByText('Site Controlled Page Content')).not.toBeInTheDocument();
    });
    expect(getMountedApps()).not.toContain(`${testAppName}-page-0`);

    // Removing the temporary override restores localStorage ('true') and remounts the page.
    temporaryConfigStore.setState({ config: {} });

    expect(await screen.findByText('Site Controlled Page Content')).toBeInTheDocument();
    expect(getMountedApps()).toContain(`${testAppName}-page-0`);

    // Roll back via site config while localStorage is still 'true'.
    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'site-controlled-page': false,
        },
      },
    });

    await waitFor(() => {
      expect(screen.queryByText('Site Controlled Page Content')).not.toBeInTheDocument();
    });
    expect(getMountedApps()).not.toContain(`${testAppName}-page-0`);

    // Re-enable via Implementer Tools temporary config without navigating.
    temporaryConfigStore.setState({
      config: {
        [featureFlagsModuleName]: {
          featureFlags: {
            'site-controlled-page': true,
          },
        },
      },
    });

    expect(await screen.findByText('Site Controlled Page Content')).toBeInTheDocument();
    expect(getMountedApps()).toContain(`${testAppName}-page-0`);
  });

  it('mounts and unmounts a page at the current URL when toggled via setFeatureFlag', async () => {
    registerFeatureFlag('local-controlled-page', 'Local Controlled Page', 'Controlled locally');

    window.history.replaceState({}, '', '/openmrs/spa/local-controlled-page');
    await triggerAppChange();

    expect(screen.queryByText('Local Controlled Page Content')).not.toBeInTheDocument();

    setFeatureFlag('local-controlled-page', true);
    expect(await screen.findByText('Local Controlled Page Content')).toBeInTheDocument();
    expect(getMountedApps()).toContain(`${testAppName}-page-1`);

    setFeatureFlag('local-controlled-page', false);
    await waitFor(() => {
      expect(screen.queryByText('Local Controlled Page Content')).not.toBeInTheDocument();
    });
    expect(getMountedApps()).not.toContain(`${testAppName}-page-1`);
  });
});
