// Checks the plugin in a bundler config of a module's own, without the shared configs' alias of the
// framework to its internal entry point: the markers stripping imports must still resolve.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigSchemaPlugin } from '@openmrs/config-schema-plugin';

vi.setConfig({ testTimeout: 180_000 });
const moduleName = '@openmrs/esm-standalone-fixture-app';
const roots: Array<string> = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

it.each(['rspack', 'webpack'] as const)(
  '%s: a stripped entry imports only what @openmrs/esm-framework exports',
  async (bundler) => {
    const root = mkdtempSync(join(__dirname, '..', '.standalone-build-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: moduleName, version: '1.0.0' }));
    writeFileSync(
      join(root, 'src', 'index.js'),
      `import { defineConfigSchema, Type } from '@openmrs/esm-framework';
export function startupApp() {
  defineConfigSchema(${JSON.stringify(moduleName)}, { count: { _type: Type.Number, _default: 1 } });
}
`,
    );
    const { default: bundlerModule } = bundler === 'rspack' ? await import('@rspack/core') : await import('webpack');
    const srcFile = join(root, 'src', 'index.js');
    const compiler = (bundlerModule as any)({
      mode: 'development',
      devtool: false,
      context: root,
      entry: { main: srcFile },
      output: { path: join(root, 'dist') },
      module: {
        rules: [
          { test: /\.(m?js|tsx?)$/, type: 'javascript/auto', resolve: { fullySpecified: false } },
          { test: /\.(css|scss)$/, type: 'asset/source' },
        ],
      },
      plugins: [new ConfigSchemaPlugin({ moduleName, root, srcFile })],
    });
    const stats: any = await new Promise((resolve, reject) =>
      compiler.run((error: Error | null, result: any) => {
        compiler.close(() => {});
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      }),
    );
    const json = stats.toJson({ all: false, warnings: true, errors: true });
    const messages = [...(json.warnings ?? []), ...(json.errors ?? [])].map((w: any) => String(w.message ?? w));
    const relevant = messages.filter((m) => /requireStaticConfigSchema/.test(m));
    expect(relevant).toEqual([]);
  },
);
