import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { belowLimit } from './config-validators';

export const importTranslation = () => Promise.resolve({});

export function startupApp() {
  defineConfigSchema('@openmrs/esm-validators-throw-fixture-app', {
    count: { _type: Type.Number, _default: 1, _validators: [belowLimit] },
  });
}
