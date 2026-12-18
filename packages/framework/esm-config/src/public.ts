export * from './types';
export * from './validators/validator';
export * from './validators/validators';
export { defineConfigSchema, defineExtensionConfigSchema, provide, getConfig } from './module-config/module-config';
// What `@openmrs/config-schema-plugin` rewrites a module's schema declarations into, so they must resolve
// from the specifier a module imports the framework by, whatever bundler config built it.
export { requireStaticConfigSchema, requireStaticExtensionConfigSchema } from './module-config/module-config';
export { type ConfigStore, getConfigStore } from './module-config/state';
