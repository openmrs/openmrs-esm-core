// Checks that the extraction cache is not reused once a file the schema was built from changes, and
// that extraction copes with the layouts and build configs a module may have.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchemaPlugin } from '@openmrs/config-schema-plugin';
import { settleFiles } from './build-fixture';

vi.setConfig({ testTimeout: 60_000 });

const bundlers = ['rspack', 'webpack'] as const;
const moduleName = '@openmrs/esm-cache-fixture-app';
const roots: Array<string> = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

async function extractGreeting(
  bundler: (typeof bundlers)[number],
  root: string,
  duringBuild?: () => void,
  entry = 'index.js',
  extraConfig: Record<string, unknown> = {},
) {
  const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
  const srcFile = join(root, 'src', entry);

  const compiler = (bundlerModule as any)({
    mode: 'production',
    context: root,
    entry: srcFile,
    output: { path: join(root, 'dist') },
    module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
    // The parent build only has to resolve the import; extraction substitutes its own framework.
    externals: { '@openmrs/esm-framework': 'var {}' },
    plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
    ...extraConfig,
  });

  const timer = duringBuild ? setTimeout(duringBuild, 1000) : undefined;

  await new Promise<void>((resolve, reject) =>
    compiler.run((error: Error | null, stats: any) => {
      compiler.close(() => {});
      if (error) {
        reject(error);
      } else if (stats.hasErrors()) {
        reject(new Error(stats.toString('errors-only')));
      } else {
        resolve();
      }
    }),
  );

  clearTimeout(timer);

  return JSON.parse(readFileSync(join(root, 'dist', 'config-schema.json'), 'utf8')).configurationSchema.greeting
    ._default;
}

describe.each(bundlers)('%s: the extraction cache', (bundler) => {
  it('fails the build when the schema imports a file outside src/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'defaults.json'), JSON.stringify({ greeting: 'first' }));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import defaults from '../defaults.json';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: defaults.greeting } });
}
`,
    );

    await expect(extractGreeting(bundler, root)).rejects.toThrow(/only be built from[\s\S]*defaults\.json/);
  });

  it('fails the build when the schema imports a workspace sibling linked into node_modules', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(repo);
    const sibling = join(repo, 'libs', 'common');
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, 'package.json'), JSON.stringify({ name: '@scope/common', main: 'index.js' }));
    writeFileSync(join(sibling, 'index.js'), `export const greeting = 'first';\n`);
    const root = join(repo, 'apps', 'esm-app');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules', '@scope'), { recursive: true });
    symlinkSync(sibling, join(root, 'node_modules', '@scope', 'common'));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { greeting } from '@scope/common';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: greeting } });
}
`,
    );

    await expect(extractGreeting(bundler, root)).rejects.toThrow(/only be built from[\s\S]*libs\/common\/index\.js/);
  });

  it('allows a lazily loaded component to import a workspace sibling', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(repo);
    const sibling = join(repo, 'libs', 'common');
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, 'package.json'), JSON.stringify({ name: '@scope/common', main: 'index.js' }));
    writeFileSync(join(sibling, 'index.js'), `export const label = 'sibling';\n`);
    const root = join(repo, 'apps', 'esm-app');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules', '@scope'), { recursive: true });
    symlinkSync(sibling, join(root, 'node_modules', '@scope', 'common'));
    writeFileSync(
      join(root, 'src', 'root.component.js'),
      `import { label } from '@scope/common';\nexport default function Root() { return label; }\n`,
    );
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export const root = () => import('./root.component');
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: 'local' } });
}
`,
    );

    expect(await extractGreeting(bundler, root)).toBe('local');
  });

  it('builds with resolve.symlinks off, where the bundler reports linked paths', async () => {
    // On macOS the temporary directory extraction writes its entry to is itself reached through a link.
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: 'hi' } });
}
`,
    );

    expect(await extractGreeting(bundler, root, undefined, 'index.js', { resolve: { symlinks: false } })).toBe('hi');
  });

  it('rejects a linked workspace sibling with resolve.symlinks off', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(repo);
    const sibling = join(repo, 'libs', 'common');
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, 'package.json'), JSON.stringify({ name: '@scope/common', main: 'index.js' }));
    writeFileSync(join(sibling, 'index.js'), `export const greeting = 'first';\n`);
    const root = join(repo, 'apps', 'esm-app');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules', '@scope'), { recursive: true });
    symlinkSync(sibling, join(root, 'node_modules', '@scope', 'common'));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { greeting } from '@scope/common';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: greeting } });
}
`,
    );

    await expect(
      extractGreeting(bundler, root, undefined, 'index.js', { resolve: { symlinks: false } }),
    ).rejects.toThrow(/only be built from[\s\S]*libs\/common\/index\.js/);
  });

  it("allows the module's translations/ directory beside src/", async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'translations'));
    writeFileSync(join(root, 'translations', 'en.json'), JSON.stringify({ greeting: 'Hello' }));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export const importTranslation = require.context('../translations', false, /.json$/, 'lazy');
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: 'hi' } });
}
`,
    );

    expect(await extractGreeting(bundler, root)).toBe('hi');
  });

  it('is not reused once the entry point changes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    const entry = (greeting: string) => `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: '${greeting}' } });
}
`;
    writeFileSync(join(root, 'src', 'a.js'), entry('a'));
    writeFileSync(join(root, 'src', 'b.js'), entry('b'));
    settleFiles(root);

    expect(await extractGreeting(bundler, root, undefined, 'a.js')).toBe('a');
    expect(await extractGreeting(bundler, root, undefined, 'b.js')).toBe('b');
  });

  it('is not reused once the build resolves an import to a different file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'greeting-a.js'), `export const greeting = 'a';\n`);
    writeFileSync(join(root, 'src', 'greeting-b.js'), `export const greeting = 'b';\n`);
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { greeting } from 'greeting';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: greeting } });
}
`,
    );
    settleFiles(root);

    const aliasTo = (file: string) => ({ resolve: { alias: { greeting$: join(root, 'src', file) } } });

    expect(await extractGreeting(bundler, root, undefined, 'index.js', aliasTo('greeting-a.js'))).toBe('a');
    expect(await extractGreeting(bundler, root, undefined, 'index.js', aliasTo('greeting-b.js'))).toBe('b');
  });

  it.runIf(bundler === 'webpack')('resolves through aliases given in array form', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'greeting.js'), `export const greeting = 'aliased';\n`);
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { greeting } from 'greeting';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: greeting } });
}
`,
    );

    const resolveOptions = { resolve: { alias: [{ name: 'greeting', alias: join(root, 'src', 'greeting.js') }] } };

    expect(await extractGreeting(bundler, root, undefined, 'index.js', resolveOptions)).toBe('aliased');
  });

  it('strips the declaration from an entry point reached through a link', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(directory);
    mkdirSync(join(directory, 'module', 'src'), { recursive: true });
    const root = join(directory, 'link');
    symlinkSync(join(directory, 'module'), root);
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: 'SENTINEL_DEFAULT' } });
}
`,
    );

    await extractGreeting(bundler, root, undefined, 'index.js', { mode: 'development', devtool: false });
    const code = readFileSync(join(root, 'dist', 'main.js'), 'utf8');

    expect(code).toContain('requireStaticConfigSchema');
    expect(code).not.toContain('SENTINEL_DEFAULT');
  });

  it('is not written when a file the schema reads is saved while extraction runs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    const defaults = join(root, 'src', 'defaults.json');
    writeFileSync(defaults, JSON.stringify({ greeting: 'first' }));
    // The wait holds extraction open long enough to save the file partway through.
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import defaults from './defaults.json';
export async function startupApp() {
  await new Promise((resolve) => setTimeout(resolve, 2500));
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: defaults.greeting } });
}
`,
    );

    settleFiles(root);
    const saveDuringBuild = () => writeFileSync(defaults, JSON.stringify({ greeting: 'second' }));

    expect(await extractGreeting(bundler, root, saveDuringBuild)).toBe('first');
    expect(await extractGreeting(bundler, root)).toBe('second');
  });

  it('is still written when a module file is dated in the future', async () => {
    // As after unpacking an archive made on a machine whose clock runs ahead.
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    const entry = join(root, 'src', 'index.js');
    writeFileSync(
      entry,
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: 'hello' } });
}
`,
    );
    const anHourAhead = new Date(Date.now() + 60 * 60 * 1000);
    settleFiles(root);
    utimesSync(entry, anHourAhead, anHourAhead);

    await extractGreeting(bundler, root);

    expect(existsSync(join(root, 'node_modules', '.cache', 'openmrs', 'config-schema.cache.json'))).toBe(true);
  });

  it('is not written when a file is saved during extraction on a file system with whole-second times', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-cache-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    const defaults = join(root, 'src', 'defaults.json');
    writeFileSync(defaults, JSON.stringify({ greeting: 'first' }));
    // Saves the file after extraction has read it, dated as HFS+ or ext3 would date it: rounded down
    // to the second, so earlier than the moment extraction started.
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import defaults from './defaults.json';
export function startupApp() {
  const fs = globalThis.process.getBuiltinModule('fs');
  fs.writeFileSync(${JSON.stringify(defaults)}, JSON.stringify({ greeting: 'second' }));
  const savedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  fs.utimesSync(${JSON.stringify(defaults)}, savedAt, savedAt);
  defineConfigSchema(${JSON.stringify(moduleName)}, { greeting: { _type: Type.String, _default: defaults.greeting } });
}
`,
    );

    settleFiles(root);

    // Started just after a second begins, so the save lands in the same second.
    await vi.waitFor(() => expect(Date.now() % 1000).toBeLessThan(50), { interval: 1 });

    expect(await extractGreeting(bundler, root)).toBe('first');
    expect(existsSync(join(root, 'node_modules', '.cache', 'openmrs', 'config-schema.cache.json'))).toBe(false);
  });
});
