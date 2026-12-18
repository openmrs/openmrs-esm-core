// A module that keeps its schema in a file of its own, as most real modules do. Once its declaration
// is rewritten, nothing in the bundle imports that file any more.
import { defineConfigSchema } from '@openmrs/esm-framework';
import { configSchema } from './config-schema';

export function startupApp() {
  defineConfigSchema('@openmrs/esm-split-schema-fixture-app', configSchema);
}
