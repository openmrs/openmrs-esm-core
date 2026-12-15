/** @module @category Feature Flags */
import { triggerAppChange } from 'single-spa';
import { type ConfigObject, defineConfigSchema, getConfigStore } from '@openmrs/esm-config';
import { getGlobalStore } from '@openmrs/esm-state';
import { featureFlagsConfigSchema } from './config-schema';

export const featureFlagsModuleName = '@openmrs/esm-feature-flags';

const featureFlagLocalStoragePrefix = 'openmrs:feature-flag:';
const featureFlagMetaLocalStoragePrefix = 'openmrs:feature-flag-meta:';

export interface FeatureFlagsStore {
  flags: { [flagName: string]: FeatureFlag };
}

export interface FeatureFlag {
  enabled: boolean;
  label: string;
  description: string;
  /**
   * Whether the flag is currently controlled by site configuration
   * (`@openmrs/esm-feature-flags` config `featureFlags`).
   */
  isSiteConfigured?: boolean;
}

const initialFeatureFlags = { flags: getFeatureFlagsFromLocalStorage() };

/** @internal */
export const featureFlagsStore = getGlobalStore<FeatureFlagsStore>('feature-flags', initialFeatureFlags);

const registeredFlagNames = new Set<string>();
let siteConfigFlags: Record<string, boolean> = {};
let isSubscribedToConfig = false;

function hasEnabledFlagsChanged(prevFlags: FeatureFlagsStore['flags'], nextFlags: FeatureFlagsStore['flags']): boolean {
  const flagNames = new Set([...Object.keys(prevFlags), ...Object.keys(nextFlags)]);

  for (const flagName of flagNames) {
    if (Boolean(prevFlags[flagName]?.enabled) !== Boolean(nextFlags[flagName]?.enabled)) {
      return true;
    }
  }

  return false;
}

function triggerRoutingRecheck() {
  if (typeof triggerAppChange !== 'function') {
    return;
  }

  try {
    void Promise.resolve(triggerAppChange()).catch((err) => {
      console.error('Failed to trigger single-spa routing check after feature flag change.', err);
    });
  } catch (err) {
    console.error('Failed to trigger single-spa routing check after feature flag change.', err);
  }
}

featureFlagsStore.subscribe((state, prevState) => {
  for (const [flagName, flag] of Object.entries(state.flags)) {
    // Never overwrite the user's browser preference while a site config override is active,
    // so removing a temporary or site override can fall back to the prior localStorage state.
    if (!flag.isSiteConfigured && !Object.hasOwn(siteConfigFlags, flagName)) {
      writeLocalStorageFlag(flagName, flag.enabled, flag.label, flag.description);
    } else if (hasLocalStorageFlag(flagName) && (flag.label || flag.description)) {
      writeLocalStorageFlagMeta(flagName, flag.label, flag.description);
    }
  }

  if (hasEnabledFlagsChanged(prevState.flags, state.flags)) {
    triggerRoutingRecheck();
  }
});

function hasLocalStorageFlag(flagName: string): boolean {
  try {
    return localStorage.getItem(`${featureFlagLocalStoragePrefix}${flagName}`) !== null;
  } catch {
    return false;
  }
}

function readLocalStorageFlag(flagName: string): boolean | undefined {
  try {
    const value = localStorage.getItem(`${featureFlagLocalStoragePrefix}${flagName}`);
    if (value === null) {
      return undefined;
    }
    return value === 'true';
  } catch {
    return undefined;
  }
}

function writeLocalStorageFlag(flagName: string, enabled: boolean, label: string, description: string) {
  try {
    localStorage.setItem(`${featureFlagLocalStoragePrefix}${flagName}`, enabled.toString());
    writeLocalStorageFlagMeta(flagName, label, description);
  } catch {
    // localStorage may not be available in all environments
  }
}

function writeLocalStorageFlagMeta(flagName: string, label: string, description: string) {
  try {
    localStorage.setItem(`${featureFlagMetaLocalStoragePrefix}${flagName}`, JSON.stringify({ label, description }));
  } catch {
    // localStorage may not be available in all environments
  }
}

function getFeatureFlagsFromLocalStorage(): FeatureFlagsStore['flags'] {
  const flags: FeatureFlagsStore['flags'] = {};
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(featureFlagLocalStoragePrefix)) {
        const flagName = key.replace(featureFlagLocalStoragePrefix, '');
        let meta: Partial<Pick<FeatureFlag, 'label' | 'description'>> = {};
        try {
          meta = JSON.parse(localStorage.getItem(`${featureFlagMetaLocalStoragePrefix}${flagName}`) || '{}') ?? {};
        } catch {
          meta = {};
        }
        flags[flagName] = {
          enabled: localStorage.getItem(key) === 'true',
          label: typeof meta.label === 'string' ? meta.label : '',
          description: typeof meta.description === 'string' ? meta.description : '',
          isSiteConfigured: false,
        };
      }
    }
  } catch {
    // localStorage may not be available in all environments
  }
  return flags;
}

function extractSiteConfigFlags(config: ConfigObject | null): Record<string, boolean> {
  const rawFlags = config?.featureFlags;
  if (!rawFlags || typeof rawFlags !== 'object' || Array.isArray(rawFlags)) {
    return {};
  }

  const extracted: Record<string, boolean> = {};
  for (const [flagName, value] of Object.entries(rawFlags)) {
    if (typeof value === 'boolean') {
      extracted[flagName] = value;
    }
  }
  return extracted;
}

function resolveFlagState(flagName: string, fallbackEnabled = false): { enabled: boolean; isSiteConfigured: boolean } {
  if (Object.hasOwn(siteConfigFlags, flagName)) {
    return {
      enabled: siteConfigFlags[flagName],
      isSiteConfigured: true,
    };
  }

  const stored = readLocalStorageFlag(flagName);
  if (stored !== undefined) {
    return {
      enabled: stored,
      isSiteConfigured: false,
    };
  }

  return {
    enabled: fallbackEnabled,
    isSiteConfigured: false,
  };
}

function areFlagMapsEqual(a: FeatureFlagsStore['flags'], b: FeatureFlagsStore['flags']): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }

  for (const key of aKeys) {
    if (!Object.hasOwn(b, key)) {
      return false;
    }
    const flagA = a[key];
    const flagB = b[key];
    if (
      flagA.enabled !== flagB.enabled ||
      flagA.label !== flagB.label ||
      flagA.description !== flagB.description ||
      Boolean(flagA.isSiteConfigured) !== Boolean(flagB.isSiteConfigured)
    ) {
      return false;
    }
  }

  return true;
}

function syncFlagsWithSiteConfig(config: ConfigObject | null) {
  siteConfigFlags = extractSiteConfigFlags(config);
  const localFlags = getFeatureFlagsFromLocalStorage();

  featureFlagsStore.setState((state) => {
    const nextFlags: FeatureFlagsStore['flags'] = {};
    const allFlagNames = new Set<string>([...Object.keys(localFlags), ...Object.keys(siteConfigFlags)]);

    for (const [flagName, flag] of Object.entries(state.flags)) {
      if (registeredFlagNames.has(flagName) || !flag.isSiteConfigured) {
        allFlagNames.add(flagName);
      }
    }

    for (const flagName of allFlagNames) {
      const previous = state.flags[flagName];
      const local = localFlags[flagName];

      const label = previous?.label || local?.label || '';
      const description = previous?.description || local?.description || '';
      const fallbackEnabled = previous && !previous.isSiteConfigured ? previous.enabled : false;
      const { enabled, isSiteConfigured } = resolveFlagState(flagName, fallbackEnabled);

      nextFlags[flagName] = {
        enabled,
        label,
        description,
        isSiteConfigured,
      };
    }

    if (areFlagMapsEqual(state.flags, nextFlags)) {
      return state;
    }

    return { flags: nextFlags };
  });
}

function ensureConfigSubscription() {
  if (isSubscribedToConfig) {
    return;
  }

  isSubscribedToConfig = true;
  const configStore = getConfigStore(featureFlagsModuleName);
  configStore.subscribe(({ config }) => {
    syncFlagsWithSiteConfig(config);
  });
}

/**
 * Registers the `@openmrs/esm-feature-flags` configuration schema and subscribes
 * the feature flag store to configuration updates.
 *
 * @internal
 */
export function setupFeatureFlags() {
  ensureConfigSubscription();
  defineConfigSchema(featureFlagsModuleName, featureFlagsConfigSchema);
  syncFlagsWithSiteConfig(getConfigStore(featureFlagsModuleName).getState().config);
}

/**
 * This function creates a feature flag. Call it in top-level code anywhere. It will
 * not reset whether the flag is enabled or not, so it's safe to call it multiple times.
 * Once a feature flag is created, it will appear with a toggle in the Implementer Tools.
 * It can then be used to turn on or off features in the code.
 *
 * @param flagName A code-friendly name for the flag, which will be used to reference it in code
 * @param label A human-friendly name which will be displayed in the Implementer Tools
 * @param description An explanation of what the flag does, which will be displayed in the Implementer Tools
 */
export function registerFeatureFlag(flagName: string, label: string, description: string) {
  registeredFlagNames.add(flagName);
  featureFlagsStore.setState((state) => {
    const existing = state.flags[flagName];
    const fallbackEnabled = existing && !existing.isSiteConfigured ? existing.enabled : false;
    const { enabled, isSiteConfigured } = resolveFlagState(flagName, fallbackEnabled);

    return {
      flags: {
        ...state.flags,
        [flagName]: {
          enabled,
          label,
          description,
          isSiteConfigured,
        },
      },
    };
  });
}

/**
 * This function removes feature flags from local storage that no longer exist in the current state.
 */
export function cleanupObsoleteFeatureFlags() {
  const flags = featureFlagsStore.getState().flags;
  Object.keys(localStorage)
    .filter((key) => key.startsWith(featureFlagLocalStoragePrefix))
    .forEach((key) => {
      const flagName = key.replace(featureFlagLocalStoragePrefix, '');
      if (!flags[flagName]) {
        localStorage.removeItem(key);
        localStorage.removeItem(`${featureFlagMetaLocalStoragePrefix}${flagName}`);
      }
    });
}

/**
 * Use this function to access the current value of the feature flag.
 *
 * If you are using React, use `useFeatureFlag` instead.
 *
 * @param flagName The name of the feature flag to check.
 * @returns `true` if the feature flag is enabled, `false` otherwise.
 */
export function getFeatureFlag(flagName: string) {
  return featureFlagsStore.getState().flags[flagName]?.enabled ?? false;
}

/**
 * Use this function to subscribe to the value of the feature flag.
 * The callback will be invoked immediately with the current value and
 * again whenever the flag value changes.
 *
 * If you are using React, use `useFeatureFlag` instead.
 *
 * @param flagName The name of the feature flag to subscribe to.
 * @param callback A function that will be called with the current flag value.
 */
export function subscribeToFeatureFlag(flagName: string, callback: (value: boolean) => void) {
  featureFlagsStore.subscribe((state) => {
    callback(state.flags[flagName]?.enabled ?? false);
  });
}

/** @internal for Implementer Tools */
export function setFeatureFlag(flagName: string, value: boolean) {
  if (Object.hasOwn(siteConfigFlags, flagName)) {
    console.warn(`Feature flag "${flagName}" is set by site configuration and cannot be modified locally.`);
    return;
  }

  featureFlagsStore.setState((state) => {
    const existing = state.flags[flagName];
    return {
      flags: {
        ...state.flags,
        [flagName]: {
          label: existing?.label ?? '',
          description: existing?.description ?? '',
          enabled: value,
          isSiteConfigured: false,
        },
      },
    };
  });
}

setupFeatureFlags();
