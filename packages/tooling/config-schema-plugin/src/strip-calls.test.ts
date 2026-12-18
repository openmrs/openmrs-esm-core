import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stripSchemaCalls, type StripPlan } from './strip-calls';

const moduleName = '@openmrs/esm-foo-app';

const plan: StripPlan = {
  moduleName,
  declaredModuleNames: [moduleName],
  extensionNames: ['link', 'nav-group', 'dashboard'],
};

/** Declares `moduleName` as the module's name, at the end so that it moves no offsets, unless the source does. */
const withModuleName = (source: string) =>
  source.includes('const moduleName') ? source : `${source}const moduleName = '${moduleName}';\n`;

const strip = (source: string, overrides: Partial<StripPlan> = {}) =>
  stripSchemaCalls(withModuleName(source), 'index.ts', { ...plan, ...overrides });

describe('rewriting a module schema declaration', () => {
  it('replaces the call and drops the schema argument', () => {
    // The shape every frontend module in this repository actually uses.
    const { code, stripped } = strip(
      `import { defineConfigSchema, getSyncLifecycle } from '@openmrs/esm-framework';\n` +
        `import { configSchema } from './config-schema';\n` +
        `const moduleName = '${moduleName}';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(code).not.toContain('defineConfigSchema(moduleName, configSchema)');
    expect(stripped).toEqual(['defineConfigSchema(...)']);
  });

  it('imports the marker from wherever the module imports the framework', () => {
    const { code } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework/src/internal';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, schema);\n}\n`,
    );

    expect(code).toContain(
      `import { requireStaticConfigSchema as __openmrs_requireStaticConfigSchema } from "@openmrs/esm-framework/src/internal";`,
    );
  });

  it('leaves the rest of the module untouched', () => {
    const source =
      `import { defineConfigSchema, getSyncLifecycle } from '@openmrs/esm-framework';\n` +
      `export const importTranslation = require.context('../translations', false, /.json$/, 'lazy');\n` +
      `export function startupApp() {\n  defineConfigSchema(name, schema);\n}\n` +
      `export const root = getSyncLifecycle(rootComponent, options);\n`;

    const { code } = strip(source);

    expect(code).toContain("require.context('../translations', false, /.json$/, 'lazy')");
    expect(code).toContain('export const root = getSyncLifecycle(rootComponent, options);');
  });

  it('produces a source map carrying the source it rewrote', () => {
    const source =
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
      `export function startupApp() {\n  defineConfigSchema(moduleName, schema);\n}\n` +
      `const moduleName = '${moduleName}';\n`;
    const { code, map } = strip(source);

    expect(map).toBeDefined();

    const parsed = JSON.parse(map!);

    expect(parsed.sources).toEqual(['index.ts']);
    expect(parsed.sourcesContent).toEqual([source]);
    // Generated at full resolution, so every line of output carries mappings rather than the file
    // being mapped as one block from its first line.
    expect(parsed.mappings.split(';')).toHaveLength(code.split('\n').length);
  });
});

describe('rewriting extension schema declarations', () => {
  it('rewrites each one whose name the registry carries', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema, defineExtensionConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n` +
        `  defineConfigSchema(moduleName, configSchema);\n` +
        `  defineExtensionConfigSchema('link', genericLinkConfigSchema);\n` +
        `  defineExtensionConfigSchema('nav-group', navGroupConfigSchema);\n` +
        `}\n`,
    );

    expect(code).toContain(`__openmrs_requireStaticExtensionConfigSchema('link');`);
    expect(code).toContain(`__openmrs_requireStaticExtensionConfigSchema('nav-group');`);
    expect(stripped).toHaveLength(3);
  });

  it('leaves alone an extension the registry does not carry', () => {
    const { code, stripped } = strip(
      `import { defineExtensionConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n` +
        `  defineExtensionConfigSchema('link', a);\n` +
        `  defineExtensionConfigSchema('not-recorded', b);\n` +
        `}\n`,
    );

    expect(code).toContain(`defineExtensionConfigSchema('not-recorded', b);`);
    expect(stripped).toEqual(["defineExtensionConfigSchema('link')"]);
  });

  it('leaves alone an extension whose name is not written down in the source', () => {
    // Nothing here can show which extension this configures, so nothing about it can be proven.
    const { code, stripped } = strip(
      `import { defineExtensionConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineExtensionConfigSchema(someName, schema);\n}\n`,
    );

    expect(code).toContain('defineExtensionConfigSchema(someName, schema);');
    expect(stripped).toEqual([]);
  });
});

describe('a module name imported from another file', () => {
  const directories: Array<string> = [];

  afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

  /** Writes `constants.ts` beside the entry and strips the entry. */
  function stripWithConstants(constants: string, otherFiles: Record<string, string> = {}) {
    const directory = mkdtempSync(join(tmpdir(), 'strip-calls-'));
    directories.push(directory);
    writeFileSync(join(directory, 'constants.ts'), constants);

    for (const [file, content] of Object.entries(otherFiles)) {
      writeFileSync(join(directory, file), content);
    }

    return stripSchemaCalls(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `import { moduleName } from './constants';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
      join(directory, 'index.ts'),
      plan,
    );
  }

  it('is read from that file, which the result then depends on', () => {
    const { code, stripped, dependencies } = stripWithConstants(`export const moduleName = '${moduleName}';\n`);

    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(stripped).toEqual(['defineConfigSchema(...)']);
    expect(dependencies).toEqual([expect.stringMatching(/constants\.ts$/)]);
  });

  it('is not trusted when another file could satisfy the same import', () => {
    // Which one the bundler picks depends on its `resolve.extensions`.
    const { stripped } = stripWithConstants(`export const moduleName = '${moduleName}';\n`, {
      'constants.tsx': `export const moduleName = 'other';\n`,
    });

    expect(stripped).toEqual([]);
  });

  it('is not trusted when that file does not export it as a string constant', () => {
    const { stripped } = stripWithConstants(`export let moduleName = '${moduleName}';\n`);

    expect(stripped).toEqual([]);
  });
});

describe('names mentioned only in types', () => {
  it.each([
    ['a typed parameter', `export function label(options: { moduleName: string; validators: string }) {}`],
    ['a function type', `type Factory = (moduleName: string, validator: string) => void;`],
    ['an interface method', `interface Registry { register(moduleName: string, validators: string): void }`],
  ])('do not stop %s from being stripped', (_label, declaration) => {
    const { stripped } = strip(
      `import { defineConfigSchema, validators } from '@openmrs/esm-framework';\n` +
        `${declaration}\n` +
        `export function startupApp() {\n` +
        `  defineConfigSchema(moduleName, { mode: { _validators: [validators.oneOf(['a'])] } });\n}\n`,
    );

    expect(stripped).toEqual(['defineConfigSchema(...)']);
  });
});

describe('a schema written inline', () => {
  it('is dropped along with the validator factories it calls', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema, validator, validators, Type } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, {\n` +
        `    mode: { _type: Type.String, _default: 'a', _validators: [validators.oneOf(['a', 'b'])] },\n` +
        `    size: { _type: Type.Number, _default: 1, _validators: [validator((v) => v > 0, 'positive')] },\n` +
        `  });\n}\n`,
    );

    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(stripped).toEqual(['defineConfigSchema(...)']);
  });
});

describe('what is left alone', () => {
  it('a module whose registry entry has no schema for it', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
      { declaredModuleNames: [] },
    );

    expect(code).toContain('defineConfigSchema(moduleName, configSchema);');
    expect(stripped).toEqual([]);
  });

  it('a call naming some other module, which the registry entry does not cover', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema('@openmrs/esm-other-app', schema);\n}\n`,
    );

    expect(code).toContain(`defineConfigSchema('@openmrs/esm-other-app', schema);`);
    expect(stripped).toEqual([]);
  });

  it('a lone call naming a constant, when extraction also recorded a schema for another module', () => {
    // The module's own schema is declared from another file; the entry's one call is for another app.
    const source =
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
      `import { registerOwnSchema } from './own';\n` +
      `const patientChart = '@openmrs/esm-patient-chart-app';\n` +
      `export function startupApp() {\n  registerOwnSchema();\n  defineConfigSchema(patientChart, additions);\n}\n`;
    const { code, stripped } = strip(source, { declaredModuleNames: [moduleName, '@openmrs/esm-patient-chart-app'] });

    expect(code).toContain('defineConfigSchema(patientChart, additions);');
    expect(stripped).toEqual([]);
  });

  it('a call whose schema argument has side effects, which would no longer run', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, buildSchema(registerFeatureFlags()));\n}\n`,
    );

    expect(code).toContain('defineConfigSchema(moduleName, buildSchema(registerFeatureFlags()));');
    expect(stripped).toEqual([]);
  });

  it('a call whose schema argument calls into the module through a member', () => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, { a: { _validators: [flags.register()] } });\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call whose schema argument calls a local that shadows a framework import', () => {
    const { stripped } = strip(
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  const Type = { register() { return 'String'; } };\n` +
        `  defineConfigSchema(moduleName, { a: { _type: Type.register() } });\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call whose schema argument calls a framework member chosen by a computed key', () => {
    const { stripped } = strip(
      `import { defineConfigSchema, validators } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, { a: { _validators: [validators[track()]()] } });\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call naming a constant that holds some other module name, beside one that names this module', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `const otherName = '@openmrs/esm-other-app';\n` +
        `export function startupApp() {\n` +
        `  defineConfigSchema(moduleName, configSchema);\n` +
        `}\n` +
        // Never run by startupApp(), so extraction cannot have recorded it.
        `export function registerOther() {\n  defineConfigSchema(otherName, otherSchema);\n}\n`,
    );

    expect(code).toContain('defineConfigSchema(otherName, otherSchema);');
    expect(stripped).toEqual(['defineConfigSchema(...)']);
  });

  it('the only call in the entry, when it names some other module and startupApp() never runs it', () => {
    // The module's own schema is declared from another file.
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `import { setup } from './setup';\n` +
        `const otherName = '@openmrs/esm-other-app';\n` +
        `export function startupApp() {\n  setup();\n}\n` +
        `export function registerOther() {\n  defineConfigSchema(otherName, otherSchema);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call naming a variable that cannot be read statically', () => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `import { name } from '@openmrs/esm-some-lib';\n` +
        `export function startupApp() {\n  defineConfigSchema(name, configSchema);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it.each([
    [
      'a class method parameter',
      `class R { register(moduleName, schema) { defineConfigSchema(moduleName, schema); } }`,
    ],
    ['a class setter parameter', `class R { set module(moduleName) { defineConfigSchema(moduleName, {}); } }`],
    ['an object setter parameter', `const r = { set module(moduleName) { defineConfigSchema(moduleName, {}); } };`],
    ['an enum', `function f() { enum moduleName { A } defineConfigSchema(moduleName, {}); }`],
  ])('a call naming a constant that %s redeclares', (_label, body) => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `${body}\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call naming an ambient constant, which describes a global', () => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `declare const moduleName = '${moduleName}';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a call naming a constant that an inner scope redeclares', () => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp(moduleName) {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a binding that is passed around rather than only called', () => {
    // Once it escapes, the calls visible here may not be all of them.
    const { code, stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `const define = defineConfigSchema;\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(code).toContain('defineConfigSchema(moduleName, configSchema);');
    expect(stripped).toEqual([]);
  });

  it('a call whose result is used', () => {
    const { stripped } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export const result = defineConfigSchema(moduleName, configSchema);\n`,
    );

    expect(stripped).toEqual([]);
  });

  it('a name that comes from somewhere other than the framework', () => {
    const { code, stripped } = strip(
      `import { defineConfigSchema } from './my-own-helpers';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(code).toBe(
      withModuleName(
        `import { defineConfigSchema } from './my-own-helpers';\n` +
          `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
      ),
    );
    expect(stripped).toEqual([]);
  });

  it('a module that declares no schema at all', () => {
    const source = `import { getSyncLifecycle } from '@openmrs/esm-framework';\nexport const root = getSyncLifecycle(c, o);\n`;

    expect(strip(source).code).toBe(withModuleName(source));
  });

  it('a first argument that is spread, which hides what is being configured', () => {
    const { stripped } = strip(
      `import { defineExtensionConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineExtensionConfigSchema(...args);\n}\n`,
    );

    expect(stripped).toEqual([]);
  });
});

describe('sources that the offsets have to survive', () => {
  it('a file that starts with comments and blank lines', () => {
    // A program's span starts at its first token, so leading trivia is what breaks naive offsets.
    const { code } = strip(
      `/**\n * A licence header.\n */\n\n// and a note\n\n` +
        `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
    );

    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(code).toContain('A licence header.');
  });

  it('characters that are more than one byte', () => {
    // swc spans are bytes and MagicString indexes UTF-16. Each character here has a different
    // encoded width, and some follow the call too, so drift in either direction shows.
    const { code, stripped } = strip(
      `// café ☕ 🚀\n` +
        `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `const gruß = 'días';\n` +
        `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n` +
        `export const note = 'naïve';\n`,
    );

    expect(stripped).toEqual(['defineConfigSchema(...)']);
    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(code).not.toContain('configSchema');
    expect(code).toContain(`const gruß = 'días';`);
    expect(code).toContain(`export const note = 'naïve';`);
  });

  it('an aliased import', () => {
    const { code } = strip(
      `import { defineConfigSchema as declareSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n  declareSchema(moduleName, configSchema);\n}\n`,
    );

    expect(code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(code).not.toContain('declareSchema(moduleName, configSchema)');
  });

  it('a call written across several lines', () => {
    const { code } = strip(
      `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
        `export function startupApp() {\n` +
        `  defineConfigSchema(\n    moduleName,\n    configSchema,\n  );\n` +
        `}\n`,
    );

    expect(code).toContain('__openmrs_requireStaticConfigSchema(\n    moduleName)');
    expect(code).not.toContain('configSchema');
  });

  it('TSX, which needs a different parser configuration', () => {
    const result = stripSchemaCalls(
      withModuleName(
        `import { defineConfigSchema } from '@openmrs/esm-framework';\n` +
          `const element = <div className="x" />;\n` +
          `export function startupApp() {\n  defineConfigSchema(moduleName, configSchema);\n}\n`,
      ),
      'index.tsx',
      plan,
    );

    expect(result.code).toContain('__openmrs_requireStaticConfigSchema(moduleName);');
    expect(result.code).toContain('<div className="x" />');
  });
});
