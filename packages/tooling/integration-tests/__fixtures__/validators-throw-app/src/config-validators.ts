// A validators file that fails as it loads, for a reason of its own rather than an import cycle.
import { validator } from '@openmrs/esm-framework';

function readLimit(): number {
  throw new Error('The limit is not configured');
}

export const limit = readLimit();

export const belowLimit = validator((value: number) => value < limit, 'Above the limit');
