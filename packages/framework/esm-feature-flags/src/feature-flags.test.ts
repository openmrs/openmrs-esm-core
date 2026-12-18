import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configInternalStore, provide, resetConfigSystem, temporaryConfigStore } from '@openmrs/esm-config';
import {
  cleanupObsoleteFeatureFlags,
  featureFlagsModuleName,
  featureFlagsStore,
  getFeatureFlag,
  registerFeatureFlag,
  setFeatureFlag,
  setupFeatureFlags,
  subscribeToFeatureFlag,
} from './feature-flags';

const { triggerAppChangeMock } = vi.hoisted(() => ({
  triggerAppChangeMock: vi.fn(() => Promise.resolve()),
}));

vi.mock('single-spa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('single-spa')>();
  return {
    ...actual,
    triggerAppChange: triggerAppChangeMock,
  };
});

function resetAll() {
  triggerAppChangeMock.mockResolvedValue(undefined);
  localStorage.clear();
  featureFlagsStore.setState({ flags: {} });
  temporaryConfigStore.setState({ config: {} });
  configInternalStore.setState({ providedConfigs: [], schemas: {}, moduleLoaded: {}, moduleStarted: {} });
  resetConfigSystem();
  setupFeatureFlags();
  triggerAppChangeMock.mockClear();
}

describe('esm-feature-flags', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to false when neither site config nor localStorage has a value', () => {
    registerFeatureFlag('experimental-feature', 'Experimental Feature', 'Tests default value');

    expect(getFeatureFlag('experimental-feature')).toBe(false);
    expect(featureFlagsStore.getState().flags['experimental-feature']).toEqual({
      enabled: false,
      label: 'Experimental Feature',
      description: 'Tests default value',
      isSiteConfigured: false,
    });
  });

  it('reads and writes browser localStorage when a flag is absent from site config', () => {
    localStorage.setItem('openmrs:feature-flag:browser-flag', 'true');
    registerFeatureFlag('browser-flag', 'Browser Flag', 'Controlled locally');

    expect(getFeatureFlag('browser-flag')).toBe(true);
    expect(featureFlagsStore.getState().flags['browser-flag'].isSiteConfigured).toBe(false);

    setFeatureFlag('browser-flag', false);
    expect(getFeatureFlag('browser-flag')).toBe(false);
    expect(localStorage.getItem('openmrs:feature-flag:browser-flag')).toBe('false');

    setFeatureFlag('browser-flag', true);
    expect(getFeatureFlag('browser-flag')).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:browser-flag')).toBe('true');
  });

  it('turns a flag on for everyone when site config sets it to true even if localStorage is empty or false', () => {
    registerFeatureFlag('rollout-empty', 'Rollout Empty', 'No prior localStorage');
    localStorage.setItem('openmrs:feature-flag:rollout-false', 'false');
    registerFeatureFlag('rollout-false', 'Rollout False', 'Prior localStorage false');

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'rollout-empty': true,
          'rollout-false': true,
        },
      },
    });

    expect(getFeatureFlag('rollout-empty')).toBe(true);
    expect(featureFlagsStore.getState().flags['rollout-empty'].isSiteConfigured).toBe(true);
    expect(getFeatureFlag('rollout-false')).toBe(true);
    expect(featureFlagsStore.getState().flags['rollout-false'].isSiteConfigured).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:rollout-false')).toBe('false');
  });

  it('forces a flag off (rollback) when site config sets it to false even if localStorage is true', () => {
    localStorage.setItem('openmrs:feature-flag:rollback-flag', 'true');
    registerFeatureFlag('rollback-flag', 'Rollback Flag', 'Previously turned on locally');

    expect(getFeatureFlag('rollback-flag')).toBe(true);

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'rollback-flag': false,
        },
      },
    });

    expect(getFeatureFlag('rollback-flag')).toBe(false);
    expect(featureFlagsStore.getState().flags['rollback-flag']).toEqual({
      enabled: false,
      label: 'Rollback Flag',
      description: 'Previously turned on locally',
      isSiteConfigured: true,
    });
    // Preserves the user's pre-existing localStorage value without clobbering it
    expect(localStorage.getItem('openmrs:feature-flag:rollback-flag')).toBe('true');
  });

  it('respects site config precedence when config is provided before registerFeatureFlag', () => {
    localStorage.setItem('openmrs:feature-flag:early-rollback', 'true');

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'early-rollback': false,
          'early-enable': true,
        },
      },
    });

    registerFeatureFlag('early-rollback', 'Early Rollback', 'Site disabled before register');
    registerFeatureFlag('early-enable', 'Early Enable', 'Site enabled before register');

    expect(getFeatureFlag('early-rollback')).toBe(false);
    expect(featureFlagsStore.getState().flags['early-rollback'].isSiteConfigured).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:early-rollback')).toBe('true');

    expect(getFeatureFlag('early-enable')).toBe(true);
    expect(featureFlagsStore.getState().flags['early-enable'].isSiteConfigured).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:early-enable')).toBeNull();
  });

  it('does not allow setFeatureFlag to overwrite or bypass an active site-level override', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem('openmrs:feature-flag:locked-off', 'false');
    registerFeatureFlag('locked-off', 'Locked Off', 'Site forces false');
    registerFeatureFlag('locked-on', 'Locked On', 'Site forces true');

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'locked-off': false,
          'locked-on': true,
        },
      },
    });

    setFeatureFlag('locked-off', true);
    setFeatureFlag('locked-on', false);

    expect(getFeatureFlag('locked-off')).toBe(false);
    expect(getFeatureFlag('locked-on')).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:locked-off')).toBe('false');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('notifies reactive subscribers immediately on site config updates and falls back when override is removed', () => {
    localStorage.setItem('openmrs:feature-flag:dynamic-flag', 'true');
    registerFeatureFlag('dynamic-flag', 'Dynamic Flag', 'Reacts to temporary config changes');

    const observed: Array<boolean> = [];
    subscribeToFeatureFlag('dynamic-flag', (value) => observed.push(value));

    temporaryConfigStore.setState({
      config: {
        [featureFlagsModuleName]: {
          featureFlags: {
            'dynamic-flag': false,
          },
        },
      },
    });

    expect(getFeatureFlag('dynamic-flag')).toBe(false);
    expect(featureFlagsStore.getState().flags['dynamic-flag'].isSiteConfigured).toBe(true);

    temporaryConfigStore.setState({ config: {} });

    expect(getFeatureFlag('dynamic-flag')).toBe(true);
    expect(featureFlagsStore.getState().flags['dynamic-flag'].isSiteConfigured).toBe(false);
    expect(observed).toEqual([false, true]);
  });

  it('keeps unconfigured flags independent when other flags are controlled by site config', () => {
    registerFeatureFlag('site-flag', 'Site Flag', 'Configured centrally');
    registerFeatureFlag('local-flag', 'Local Flag', 'Controlled per browser');

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'site-flag': true,
        },
      },
    });

    expect(getFeatureFlag('site-flag')).toBe(true);
    expect(featureFlagsStore.getState().flags['site-flag'].isSiteConfigured).toBe(true);
    expect(getFeatureFlag('local-flag')).toBe(false);
    expect(featureFlagsStore.getState().flags['local-flag'].isSiteConfigured).toBe(false);

    setFeatureFlag('local-flag', true);
    expect(getFeatureFlag('local-flag')).toBe(true);
    expect(localStorage.getItem('openmrs:feature-flag:local-flag')).toBe('true');
  });

  it('ignores non-boolean values in site config and logs a config validation error', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerFeatureFlag('validated-flag', 'Validated Flag', 'Requires boolean');

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'validated-flag': 'yes',
        },
      },
    });

    expect(getFeatureFlag('validated-flag')).toBe(false);
    expect(featureFlagsStore.getState().flags['validated-flag'].isSiteConfigured).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/validated-flag.*must be a boolean/i));
  });

  it('triggers a single-spa routing check when effective feature flag states change', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    registerFeatureFlag('route-flag', 'Route Flag', 'Controls a routed page');
    expect(triggerAppChangeMock).not.toHaveBeenCalled();

    setFeatureFlag('route-flag', true);
    expect(triggerAppChangeMock).toHaveBeenCalledTimes(1);

    triggerAppChangeMock.mockClear();
    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'route-flag': false,
        },
      },
    });
    expect(triggerAppChangeMock).toHaveBeenCalledTimes(1);

    triggerAppChangeMock.mockClear();
    setFeatureFlag('route-flag', true);
    expect(triggerAppChangeMock).not.toHaveBeenCalled();

    temporaryConfigStore.setState({
      config: {
        [featureFlagsModuleName]: {
          featureFlags: {
            'route-flag': true,
          },
        },
      },
    });
    expect(triggerAppChangeMock).toHaveBeenCalledTimes(1);
  });

  it('does not trigger a single-spa routing check for no-op or metadata-only updates', () => {
    registerFeatureFlag('stable-off', 'Stable Off', 'Starts disabled');
    expect(triggerAppChangeMock).not.toHaveBeenCalled();

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'stable-off': false,
        },
      },
    });
    expect(triggerAppChangeMock).not.toHaveBeenCalled();

    provide({
      [featureFlagsModuleName]: {
        featureFlags: {
          'early-on': true,
        },
      },
    });
    expect(triggerAppChangeMock).toHaveBeenCalledTimes(1);

    triggerAppChangeMock.mockClear();
    registerFeatureFlag('early-on', 'Early On', 'Metadata added after rollout');
    expect(triggerAppChangeMock).not.toHaveBeenCalled();
  });

  it('cleans up obsolete feature flags from localStorage', () => {
    localStorage.setItem('openmrs:feature-flag:obsolete-flag', 'true');
    localStorage.setItem(
      'openmrs:feature-flag-meta:obsolete-flag',
      JSON.stringify({ label: 'Obsolete', description: 'Removed' }),
    );
    registerFeatureFlag('active-flag', 'Active Flag', 'Still exists');

    cleanupObsoleteFeatureFlags();

    expect(localStorage.getItem('openmrs:feature-flag:obsolete-flag')).toBeNull();
    expect(localStorage.getItem('openmrs:feature-flag-meta:obsolete-flag')).toBeNull();
    expect(localStorage.getItem('openmrs:feature-flag:active-flag')).toBe('false');
  });
});
