// Checks that a watch build ships the current `./config-validators` entry point, which the plugin
// generates during the build, and does not build or extract twice for one change.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchemaPlugin, getConfigSchemaPaths } from '@openmrs/config-schema-plugin';

vi.setConfig({ testTimeout: 60_000 });

const bundlers = ['rspack', 'webpack'] as const;
const moduleName = '@openmrs/esm-watch-fixture-app';
const roots: Array<string> = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 3000));

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

function writeEntry(root: string, message: string) {
  const entry = join(root, 'src', 'index.js');
  writeFileSync(
    entry,
    `import { defineConfigSchema, validator, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, {
    count: { _type: Type.Number, _default: 1, _validators: [validator((value) => value > 0, ${JSON.stringify(message)})] },
  });
}
`,
  );
}

describe.each(bundlers)('%s: watching a module with a lifted validator', (bundler) => {
  it('builds once per change, shipping the current validators', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'config-schema-watch-'));
    roots.push(directory);
    mkdirSync(join(directory, 'module', 'src'), { recursive: true });
    // Reached through a link, as a root often is; the bundler reports the real path.
    const root = join(directory, 'link');
    symlinkSync(join(directory, 'module'), root);
    writeEntry(root, 'must be positive');

    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const srcFile = join(root, 'src', 'index.js');
    const compiler = (bundlerModule as any)({
      mode: 'development',
      context: root,
      // The generated entry point is in the graph, as Module Federation's expose puts it there.
      entry: { main: srcFile, validators: getConfigSchemaPaths(root).generatedValidators },
      output: { path: join(root, 'dist') },
      module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
      externals: { '@openmrs/esm-framework': 'var {}' },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
    });

    const shippedValidators = () => readFileSync(join(root, 'dist', 'validators.js'), 'utf8');
    let builds = 0;
    const watching = compiler.watch({ aggregateTimeout: 100 }, (error: Error | null) => {
      if (!error) {
        builds++;
      }
    });

    try {
      await vi.waitFor(() => expect(builds).toBe(1), { timeout: 30_000 });
      await settle();
      expect(builds, 'builds for a cold start').toBe(1);
      expect(shippedValidators()).toContain('must be positive');

      writeEntry(root, 'must be greater than zero');
      await vi.waitFor(() => expect(builds).toBe(2), { timeout: 30_000 });
      await settle();
      expect(builds, 'builds after changing the lifted validator').toBe(2);
      expect(shippedValidators()).toContain('must be greater than zero');
    } finally {
      await new Promise<void>((resolve) => watching.close(() => resolve()));
    }
  });
});

describe.each(bundlers)('%s: watching a module that gains a src/config-validators file', (bundler) => {
  it('refers to the new file once the schema imports a validator from it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-watch-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeEntry(root, 'must be positive');

    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const srcFile = join(root, 'src', 'index.js');
    const compiler = (bundlerModule as any)({
      mode: 'development',
      context: root,
      entry: srcFile,
      output: { path: join(root, 'dist') },
      module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
      externals: { '@openmrs/esm-framework': 'var {}' },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
    });

    const results: Array<string> = [];
    const watching = compiler.watch({ aggregateTimeout: 100 }, (error: Error | null, stats: any) => {
      results.push(error ? String(error) : stats.hasErrors() ? stats.toString('errors-only') : 'ok');
    });

    try {
      await vi.waitFor(() => expect(results).toHaveLength(1), { timeout: 30_000 });
      expect(results[0]).toBe('ok');
      await settle();

      // Reads module scope, so it can only be referred to by its export name.
      writeFileSync(
        join(root, 'src', 'config-validators.js'),
        `import { validator } from '@openmrs/esm-framework';
const minimum = 0;
export const positive = validator((value) => value > minimum, 'must be positive');
`,
      );
      writeFileSync(
        srcFile,
        `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import { positive } from './config-validators';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { count: { _type: Type.Number, _default: 1, _validators: [positive] } });
}
`,
      );

      await vi.waitFor(() => expect(results.length).toBeGreaterThanOrEqual(2), { timeout: 30_000 });
      await settle();
      expect(results.at(-1)).toBe('ok');
    } finally {
      await new Promise<void>((resolve) => watching.close(() => resolve()));
    }
  });
});

/** Runs a child compiler during `make`, as html-webpack-plugin does. */
class ChildCompilerPlugin {
  apply(compiler: any) {
    compiler.hooks.make.tapAsync('ChildCompilerPlugin', (compilation: any, callback: () => void) => {
      const { EntryPlugin } = compiler.webpack ?? compiler.rspack;
      const child = compilation.createChildCompiler('child', { filename: 'child.js' }, [
        new EntryPlugin(compiler.context, join(compiler.context, 'src', 'child.js'), { name: 'child' }),
      ]);
      child.runAsChild(() => callback());
    });
  }
}

describe.each(bundlers)('%s: a build that runs a child compiler', (bundler) => {
  it('extracts once', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-watch-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    const log = join(root, 'runs.log');
    writeFileSync(join(root, 'src', 'child.js'), `export const x = 1;\n`);
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  globalThis.process.getBuiltinModule('fs').appendFileSync(${JSON.stringify(log)}, 'run\\n');
  defineConfigSchema(${JSON.stringify(moduleName)}, { count: { _type: Type.Number, _default: 1 } });
}
`,
    );

    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const srcFile = join(root, 'src', 'index.js');
    const compiler = (bundlerModule as any)({
      mode: 'development',
      context: root,
      entry: srcFile,
      output: { path: join(root, 'dist') },
      module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
      externals: { '@openmrs/esm-framework': 'var {}' },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile }), new ChildCompilerPlugin()],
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

    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1);
  });
});
