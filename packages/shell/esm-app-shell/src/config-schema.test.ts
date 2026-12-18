import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readConfigSchema } from '../tools/config-schema';

const dirs: Array<string> = [];

afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function distWithSchema(json: string) {
  const dir = mkdtempSync(join(tmpdir(), 'shell-config-schema-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'config-schema.json'), json);
  return dir;
}

describe('readConfigSchema', () => {
  it('keeps a schema for an extension named __proto__', () => {
    const dist = distWithSchema(
      '{"extensionConfigurationSchemas":{"__proto__":{"title":{"_type":"String","_default":"x"}}}}',
    );

    const entry = JSON.parse(JSON.stringify(readConfigSchema(dist, '@openmrs/esm-foo-app')));

    expect(Object.keys(entry.extensionConfigurationSchemas ?? {})).toEqual(['__proto__']);
  });

  it('returns nothing for an app without a schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-config-schema-'));
    dirs.push(dir);

    expect(readConfigSchema(dir, '@openmrs/esm-foo-app')).toEqual({});
  });
});
