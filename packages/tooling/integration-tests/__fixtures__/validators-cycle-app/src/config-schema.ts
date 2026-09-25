// A module whose validators file and schema file import each other. The browser loads
// `./config-validators` on its own, where the cycle leaves the validator uninitialized.

import { Type } from '@openmrs/esm-framework';
import { sectionsAreKnown } from './config-validators';

export const builtInSections = ['demographics', 'contact'];

export const configSchema = {
  sections: { _type: Type.Array, _default: ['demographics'], _elements: { _type: Type.String } },
  _validators: [sectionsAreKnown],
};
