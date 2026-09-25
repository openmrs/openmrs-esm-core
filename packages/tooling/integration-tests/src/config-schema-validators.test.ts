// Checks that a build's `./config-validators` entry point exports every custom validator its
// `config-schema.json` refers to, by loading the built entry point.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchemaPlugin, getConfigSchemaPaths } from '@openmrs/config-schema-plugin';

vi.setConfig({ testTimeout: 60_000 });

const bundlers = ['rspack', 'webpack'] as const;
const moduleName = '@openmrs/esm-default-validator-fixture-app';
const roots: Array<string> = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

describe.each(bundlers)('%s: a validator that is the validators file’s default export', (bundler) => {
  it('is exported by the built entry point under the name the schema uses', async () => {
    const root = mkdtempSync(join(tmpdir(), 'config-schema-validators-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'src', 'config-validators.js'),
      `import { validator } from '@openmrs/esm-framework';
export default validator((value) => value > 0, 'must be positive');
`,
    );
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
import isPositive from './config-validators';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { count: { _type: Type.Number, _default: 1, _validators: [isPositive] } });
}
`,
    );
    // Just enough of the framework for the built entry point to load in Node.
    const framework = join(root, 'framework.cjs');
    writeFileSync(
      framework,
      'exports.validator = (test, message) => (value) => (test(value) ? undefined : message);\n',
    );

    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const srcFile = join(root, 'src', 'index.js');
    const compiler = (bundlerModule as any)({
      mode: 'development',
      devtool: false,
      context: root,
      entry: {
        main: srcFile,
        validators: { import: getConfigSchemaPaths(root).generatedValidators, library: { type: 'commonjs2' } },
      },
      output: { path: join(root, 'dist') },
      module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
      externals: { '@openmrs/esm-framework': `commonjs2 ${framework}` },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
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

    const artifact = JSON.parse(readFileSync(join(root, 'dist', 'config-schema.json'), 'utf8'));
    const [reference] = artifact.configurationSchema.count._validators;
    const shipped = createRequire(__filename)(join(root, 'dist', 'validators.js'));

    expect(reference).toEqual({ type: 'custom', export: 'default' });
    expect(shipped[reference.export](0)).toBe('must be positive');
  });
});

describe.each(bundlers)('%s: a module whose node_modules is reached through a link', (bundler) => {
  it.each([true, false])('ships its lifted validators with resolve.symlinks %s', async (symlinks) => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'config-schema-validators-')));
    roots.push(base);
    const root = join(base, 'app');
    mkdirSync(join(root, 'src'), { recursive: true });
    // Kept elsewhere and linked in, as some CI caches and container setups do.
    mkdirSync(join(base, 'shared-node-modules'));
    symlinkSync(join(base, 'shared-node-modules'), join(root, 'node_modules'));
    const srcFile = join(root, 'src', 'index.js');
    writeFileSync(
      srcFile,
      `import { defineConfigSchema, Type, validator } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, {
    greeting: { _type: Type.String, _default: 'hi', _validators: [validator((v) => v.length > 0, 'must not be empty')] },
  });
}
`,
    );

    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const compiler = (bundlerModule as any)({
      mode: 'production',
      context: root,
      // The generated entry point is in the graph, as Module Federation's expose puts it there.
      entry: { main: srcFile, validators: getConfigSchemaPaths(root).generatedValidators },
      output: { path: join(root, 'dist') },
      optimization: { minimize: false },
      module: { rules: [{ test: /\.(js|tsx?)$/, type: 'javascript/auto' }] },
      externals: { '@openmrs/esm-framework': 'var {}' },
      resolve: { symlinks },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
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

    const validatorsChunk = readdirSync(join(root, 'dist'))
      .filter((file) => file.startsWith('validators'))
      .map((file) => readFileSync(join(root, 'dist', file), 'utf8'))
      .join('\n');

    expect(validatorsChunk).toContain('must not be empty');
  });
});
