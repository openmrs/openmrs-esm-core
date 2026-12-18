import type { SerializedConfigSchema } from '@openmrs/esm-globals';
import type { MockedStore } from '@openmrs/esm-state/mock';
import { mockStores } from '@openmrs/esm-state/mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validator } from '../validators/validator';
import * as Config from './module-config';
import type { ConfigExtensionStore, ConfigInternalStore } from './state';
import { configExtensionStore, configInternalStore, setConfigValidationEnabled, temporaryConfigStore } from './state';

vi.mock('@openmrs/esm-state', () => import('@openmrs/esm-state/mock'));

const mockConfigInternalStore = configInternalStore as MockedStore<ConfigInternalStore>;
const mockTemporaryConfigStore = temporaryConfigStore as MockedStore<object>;
const mockConfigExtensionStore = configExtensionStore as MockedStore<ConfigExtensionStore>;

function resetAll() {
  mockConfigInternalStore.resetMock();
  mockTemporaryConfigStore.resetMock();
  mockConfigExtensionStore.resetMock();
  for (const storeName of Object.keys(mockStores)) {
    if (storeName.startsWith('config-module-') || storeName.startsWith('config-extension')) {
      delete mockStores[storeName];
    }
  }
  Config.resetConfigSystem();
  Config.clearConfigErrors();
  setConfigValidationEnabled(false);
  setEnvironment(undefined);
}

function setEnvironment(env: 'production' | 'development' | undefined) {
  Object.defineProperty(window, 'spaEnv', { value: env, writable: true, configurable: true });
}

beforeEach(resetAll);
afterEach(resetAll);

function mount(extensionId: string, extensionModuleName: string, slotModuleName = '@openmrs/esm-slot-app') {
  configExtensionStore.setState({
    mountedExtensions: [{ slotModuleName, extensionModuleName, slotName: 'a-slot', extensionId }],
  });
}

describe('extension configs and validation', () => {
  const owner = '@openmrs/esm-owner-app';
  const sizeSchema: SerializedConfigSchema = {
    size: { _type: 'Number', _default: 1, _validators: [{ type: 'custom', export: 'checkSize' }] },
  };

  it('load the custom validators of an app that has only extension schemas, and run them', async () => {
    setEnvironment('development');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loader = vi.fn().mockResolvedValue({ checkSize: validator((v: number) => v <= 4, 'too big') });
    Config.registerCustomValidatorLoader(loader);
    Config.registerModuleWithConfigSystem(owner);
    Config.defineStaticExtensionConfigSchema('sized-ext', sizeSchema, owner);
    Config.provide({ 'sized-ext': { size: 9 } });
    mount('sized-ext', owner);

    await vi.waitFor(() => expect(loader).toHaveBeenCalledWith(owner));
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('too big')));
  });
});
