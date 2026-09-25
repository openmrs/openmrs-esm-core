import { defineConfigSchema } from '@openmrs/esm-framework';
import { configSchema } from './config-schema';

const moduleName = '@openmrs/esm-named-validators-fixture-app';

export function startupApp() {
  defineConfigSchema(moduleName, configSchema);
}
