/* eslint-disable testing-library/no-manual-cleanup */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { configInternalStore, provide, resetConfigSystem, temporaryConfigStore } from '@openmrs/esm-config';
import { attach, registerExtension, updateInternalExtensionStore } from '@openmrs/esm-extensions';
import {
  featureFlagsModuleName,
  featureFlagsStore,
  registerFeatureFlag,
  setFeatureFlag,
  setupFeatureFlags,
} from '@openmrs/esm-feature-flags';
import { ExtensionSlot, getSyncLifecycle, openmrsComponentDecorator, useFeatureFlag } from '@openmrs/esm-react-utils';

function FeatureFlagProbe({ flagName }: { flagName: string }) {
  const enabled = useFeatureFlag(flagName);
  return <div data-testid={`flag-${flagName}`}>{enabled ? 'enabled' : 'disabled'}</div>;
}

describe('Site-wide feature flag configuration integration', () => {
  beforeEach(() => {
    localStorage.clear();
    featureFlagsStore.setState({ flags: {} });
    temporaryConfigStore.setState({ config: {} });
    configInternalStore.setState({ providedConfigs: [], schemas: {}, moduleLoaded: {}, moduleStarted: {} });
    updateInternalExtensionStore(() => ({ slots: {}, extensions: {} }));
    resetConfigSystem();
    setupFeatureFlags();
  });

  afterEach(() => {
    cleanup();
  });

  it('reactively updates useFeatureFlag on site rollout and rollback over localStorage', () => {
    localStorage.setItem('openmrs:feature-flag:test-feature', 'true');
    registerFeatureFlag('test-feature', 'Test Feature', 'Used in integration test');

    render(<FeatureFlagProbe flagName="test-feature" />);
    expect(screen.getByTestId('flag-test-feature')).toHaveTextContent('enabled');

    // Site config rolls back the feature even though localStorage had it enabled
    act(() => {
      provide({
        [featureFlagsModuleName]: {
          featureFlags: {
            'test-feature': false,
          },
        },
      });
    });

    expect(screen.getByTestId('flag-test-feature')).toHaveTextContent('disabled');

    // Temporary config (e.g., Implementer Tools) overrides to enable it immediately
    act(() => {
      temporaryConfigStore.setState({
        config: {
          [featureFlagsModuleName]: {
            featureFlags: {
              'test-feature': true,
            },
          },
        },
      });
    });

    expect(screen.getByTestId('flag-test-feature')).toHaveTextContent('enabled');
  });

  it('mounts and rolls back feature-flagged extensions reactively via site config', async () => {
    function FlaggedExtension() {
      return <div>Site Controlled Extension</div>;
    }

    registerExtension({
      name: 'SiteControlledExt',
      moduleName: 'test-module',
      load: getSyncLifecycle(FlaggedExtension, {
        featureName: 'test-feature',
        moduleName: 'test-module',
        disableTranslations: true,
      }),
      featureFlag: 'site-ext-flag',
      meta: {},
      order: undefined,
    });
    attach('test-slot', 'SiteControlledExt');
    registerFeatureFlag('site-ext-flag', 'Site Ext Flag', 'Controls extension visibility');

    const App = openmrsComponentDecorator({
      moduleName: 'test-module',
      featureName: 'test-feature',
      disableTranslations: true,
    })(() => <ExtensionSlot name="test-slot" />);

    render(<App />);
    expect(screen.queryByText('Site Controlled Extension')).not.toBeInTheDocument();

    // User enables locally
    act(() => setFeatureFlag('site-ext-flag', true));
    expect(await screen.findByText('Site Controlled Extension')).toBeInTheDocument();

    // Admin rolls back via site config
    act(() => {
      provide({
        [featureFlagsModuleName]: {
          featureFlags: {
            'site-ext-flag': false,
          },
        },
      });
    });

    expect(screen.queryByText('Site Controlled Extension')).not.toBeInTheDocument();
  });
});
