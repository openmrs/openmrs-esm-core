import { validator } from '@openmrs/esm-framework';
import { builtInSections } from './config-schema';

// Here because it reads `builtInSections`, which is what makes the two files import each other.
export const sectionsAreKnown = validator(
  (config: { sections: Array<string> }) => config.sections.every((s) => builtInSections.includes(s)),
  'Unknown section',
);
