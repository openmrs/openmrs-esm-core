// Checks that extraction reads a module's defaults through the compile-time definitions its build
// supplies, including on a rebuild served from the extraction cache.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchemaPlugin } from '@openmrs/config-schema-plugin';
import { settleFiles } from './build-fixture';

vi.setConfig({ testTimeout: 60_000 });

const bundlers = ['rspack', 'webpack'] as const;
const moduleName = '@openmrs/esm-definitions-fixture-app';
const roots: Array<string> = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

function createModule() {
  const root = mkdtempSync(join(tmpdir(), 'config-schema-definitions-'));
  roots.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src', 'index.js'),
    `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { apiBase: { _type: Type.String, _default: process.env.API_BASE } });
}
`,
  );
  settleFiles(root);
  return root;
}

/** Builds the module with one definition plugin added, and returns the `apiBase` default it extracted. */
async function extractApiBase(
  bundler: (typeof bundlers)[number],
  root: string,
  plugin: (bundlerModule: any) => unknown,
) {
  const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
  const srcFile = join(root, 'src', 'index.js');

  const compiler = (bundlerModule as any)({
    mode: 'production',
    context: root,
    entry: srcFile,
    output: { path: join(root, 'dist') },
    module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
    // The parent build only has to resolve the import; extraction substitutes its own framework.
    externals: { '@openmrs/esm-framework': 'var {}' },
    plugins: [plugin(bundlerModule), new ConfigSchemaPlugin({ moduleName, root, srcFile })],
  });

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

  return JSON.parse(readFileSync(join(root, 'dist', 'config-schema.json'), 'utf8')).configurationSchema.apiBase
    ._default;
}

describe.each(bundlers)('%s: compile-time definitions', (bundler) => {
  it('does not serve a cached schema once a DefinePlugin value changes', async () => {
    const root = createModule();
    const define = (value: string) => (b: any) => new b.DefinePlugin({ 'process.env.API_BASE': JSON.stringify(value) });

    expect(await extractApiBase(bundler, root, define('/first'))).toBe('/first');
    expect(await extractApiBase(bundler, root, define('/second'))).toBe('/second');
  });

  it.runIf(bundler === 'webpack')('does not serve a cached schema once a runtimeValue file changes', async () => {
    const root = createModule();
    const valueFile = join(root, 'api-base.txt');
    const define = (b: any) =>
      new b.DefinePlugin({
        'process.env.API_BASE': b.DefinePlugin.runtimeValue(() => JSON.stringify(readFileSync(valueFile, 'utf8')), {
          fileDependencies: [valueFile],
        }),
      });

    writeFileSync(valueFile, '/first');
    settleFiles(root);
    expect(await extractApiBase(bundler, root, define)).toBe('/first');
    writeFileSync(valueFile, '/second-value');
    expect(await extractApiBase(bundler, root, define)).toBe('/second-value');
  });

  it('reads values an EnvironmentPlugin supplies', async () => {
    const root = createModule();
    vi.stubEnv('API_BASE', undefined);

    try {
      expect(await extractApiBase(bundler, root, (b: any) => new b.EnvironmentPlugin({ API_BASE: '/first' }))).toBe(
        '/first',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not serve a cached schema once the environment an EnvironmentPlugin reads changes', async () => {
    const root = createModule();
    const environment = (b: any) => new b.EnvironmentPlugin(['API_BASE']);

    try {
      vi.stubEnv('API_BASE', '/first');
      expect(await extractApiBase(bundler, root, environment)).toBe('/first');
      vi.stubEnv('API_BASE', '/second');
      expect(await extractApiBase(bundler, root, environment)).toBe('/second');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
