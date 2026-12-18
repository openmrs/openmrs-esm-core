import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Supplies the source of a module's generated `./config-validators` entry point.
 *
 * The file Module Federation exposes is a fixed placeholder, and this loader substitutes what
 * extraction generated. Writing the generated source to that file instead would, under webpack's
 * watcher, make every change to it start a second build, since it is written during the first.
 *
 * @module
 */

/** Generated sources, by the path of the placeholder they replace. Filled in by the plugin. */
const sources = new Map<string, string>();

/** @internal */
export function setValidatorsSource(placeholderPath: string, source: string): void {
  sources.set(placeholderPath, source);
}

/** @internal The source the loader will supply for a placeholder, for tests to inspect. */
export function getValidatorsSource(placeholderPath: string): string | undefined {
  return sources.get(placeholderPath);
}

const placeholder = '// Replaced at build time by @openmrs/config-schema-plugin.\nexport {};\n';

/**
 * Writes the placeholder the bundler config exposes, unless it is already there. Call before the
 * first compilation, so that writing it does not count as a change to a watched file.
 *
 * @internal
 */
export function writeValidatorsPlaceholder(placeholderPath: string): void {
  try {
    if (readFileSync(placeholderPath, 'utf8') === placeholder) {
      return;
    }
  } catch {
    // Not written yet.
  }

  mkdirSync(dirname(placeholderPath), { recursive: true });
  writeFileSync(placeholderPath, placeholder, 'utf8');
}

interface LoaderContext {
  resourcePath: string;
  cacheable(flag?: boolean): void;
}

export default function validatorsLoader(this: LoaderContext, source: string): string {
  // The placeholder never changes, so a cached result would outlive the source it stood for.
  this.cacheable(false);

  return sources.get(this.resourcePath) ?? source;
}
