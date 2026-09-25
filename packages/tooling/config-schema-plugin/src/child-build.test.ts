import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeDefinitions } from './child-build';

/** The shape of webpack's `DefinePlugin.runtimeValue`, recognised by its class name. */
class RuntimeValue {
  constructor(
    public fn: () => string,
    public options: unknown,
  ) {}
}

class DefinePlugin {
  constructor(public definitions: Record<string, unknown>) {}
}

const dirs: Array<string> = [];

afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function describeWith(options: unknown) {
  const definition = new RuntimeValue(() => '"x"', options);
  return describeDefinitions({ options: { plugins: [new DefinePlugin({ VALUE: definition })] } });
}

describe('describeDefinitions', () => {
  it('changes when a file inside a runtime value’s context dependency is edited', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-value-context-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'nested'));
    const file = join(dir, 'nested', 'a.json');
    writeFileSync(file, '{"x":1}');

    const before = describeWith({ contextDependencies: [dir] });
    writeFileSync(file, '{"x":2}');
    utimesSync(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));

    expect(describeWith({ contextDependencies: [dir] })).not.toBe(before);
  });

  it('changes when a missing dependency of a runtime value appears', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-value-missing-'));
    dirs.push(dir);
    const file = join(dir, 'override.json');

    const before = describeWith({ missingDependencies: [file] });
    writeFileSync(file, '{}');

    expect(describeWith({ missingDependencies: [file] })).not.toBe(before);
  });

  it('is the same for unchanged definitions, so the cache can hit', () => {
    expect(describeWith({})).toBe(describeWith({}));
  });
});
