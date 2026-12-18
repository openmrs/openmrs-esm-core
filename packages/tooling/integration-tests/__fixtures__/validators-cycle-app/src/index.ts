import { defineConfigSchema } from '@openmrs/esm-framework';
import { configSchema } from './config-schema';

export const importTranslation = () => Promise.resolve({});

export function startupApp() {
  defineConfigSchema('@openmrs/esm-validators-cycle-fixture-app', configSchema);
}
