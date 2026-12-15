import { type ConfigSchema, Type } from '@openmrs/esm-config';

export const featureFlagsConfigSchema: ConfigSchema = {
  featureFlags: {
    _type: Type.Object,
    _default: {},
    _description:
      'Site-wide feature flag overrides. Map feature flag names to `true` to enable for all users or `false` to disable (rollback) for all users, overriding per-browser toggles.',
    _elements: {
      _type: Type.Boolean,
    },
  },
};

export interface FeatureFlagsConfigObject {
  featureFlags: Record<string, boolean>;
}
