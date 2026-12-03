import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const shellRoot = resolve(__dirname, '..');

function loadShellConfig(mode: 'production' | 'development') {
  const originalCwd = process.cwd();
  process.chdir(shellRoot);

  try {
    // The config reads environment variables when it loads.
    delete require.cache[require.resolve('../rspack.config.js')];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../rspack.config.js')({}, { mode }) as Record<string, any>;
  } finally {
    process.chdir(originalCwd);
  }
}

describe('the app shell build', () => {
  const outDirs: Array<string> = [];
  afterAll(() => outDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it('requires the versions of its shared libraries that it was built with', () => {
    const config = loadShellConfig('production');
    const federation = config.plugins.find(
      (plugin: object | false) => plugin && plugin.constructor.name === 'ModuleFederationPlugin',
    );

    expect(federation._options.shared.react.requiredVersion).toBe('18.x');
    expect(federation._options.shared['react-router-dom'].requiredVersion).toBe('6.x');
  });

  // `rspack serve` recompiles with the same compiler on every change.
  it('writes index.html and the web app manifest on every compilation of a compiler', async () => {
    const config = loadShellConfig('development');
    const outDir = mkdtempSync(join(tmpdir(), 'shell-build-'));
    outDirs.push(outDir);
    config.output.path = outDir;
    config.plugins = config.plugins.filter(
      (plugin: object | false) => plugin && plugin.constructor.name !== 'CleanWebpackPlugin',
    );

    const { rspack } = await import('@rspack/core');
    const compiler = rspack(config as any);
    const run = () =>
      new Promise<any>((resolvePromise, reject) =>
        compiler.run((err, stats) => (err ? reject(err) : resolvePromise(stats))),
      );

    try {
      for (let compilation = 1; compilation <= 2; compilation++) {
        const stats = await run();
        expect(stats.toJson({ all: false, errors: true }).errors).toEqual([]);
        const assets = Object.keys(stats.compilation.assets);
        expect(assets).toContain('index.html');
        expect(assets.some((asset) => /^manifest\.[0-9a-f]+\.json$/.test(asset))).toBe(true);
      }
    } finally {
      await new Promise((resolvePromise) => compiler.close(resolvePromise));
    }
  }, 120_000);

  it('serves the app from the root when OMRS_PUBLIC_PATH and OMRS_API_URL are /', async () => {
    process.env.OMRS_PUBLIC_PATH = '/';
    process.env.OMRS_API_URL = '/';
    let config: Record<string, any>;
    try {
      config = loadShellConfig('development');
    } finally {
      delete process.env.OMRS_PUBLIC_PATH;
      delete process.env.OMRS_API_URL;
    }
    const outDir = mkdtempSync(join(tmpdir(), 'shell-build-'));
    outDirs.push(outDir);
    config.output.path = outDir;
    config.plugins = config.plugins.filter(
      (plugin: object | false) => plugin && plugin.constructor.name !== 'CleanWebpackPlugin',
    );

    const { rspack } = await import('@rspack/core');
    const compiler = rspack(config as any);

    try {
      await new Promise<any>((resolvePromise, reject) =>
        compiler.run((err, stats) => (err ? reject(err) : resolvePromise(stats))),
      );
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      expect(html).toContain('spaPath: ""');
      expect(html).toContain('apiUrl: ""');
      expect(html).toContain('<script src="/openmrs.js"></script>');
    } finally {
      await new Promise((resolvePromise) => compiler.close(resolvePromise));
    }
  }, 120_000);

  // A fatal error, unlike a compilation error, stops a watching compiler until it is restarted.
  it('reports a failure to render index.html as a compilation error', async () => {
    const config = loadShellConfig('development');
    const outDir = mkdtempSync(join(tmpdir(), 'shell-build-'));
    outDirs.push(outDir);
    config.output.path = outDir;
    config.plugins = config.plugins.filter(
      (plugin: object | false) => plugin && plugin.constructor.name !== 'CleanWebpackPlugin',
    );
    const shellHtmlPlugin = config.plugins.find((plugin: object) => plugin.constructor.name === 'ShellHtmlPlugin');
    shellHtmlPlugin.options = { ...shellHtmlPlugin.options, pwaManifest: 'missing.json' };

    const { rspack } = await import('@rspack/core');
    const compiler = rspack(config as any);

    try {
      const stats = await new Promise<any>((resolvePromise, reject) =>
        compiler.run((err, stats) => (err ? reject(err) : resolvePromise(stats))),
      );
      expect(
        stats
          .toJson({ all: false, errors: true })
          .errors.map((error) => error.message)
          .join('\n'),
      ).toContain('did not write "missing.json"');
    } finally {
      await new Promise((resolvePromise) => compiler.close(resolvePromise));
    }
  }, 120_000);

  it('rewrites index.html when its template changes while watching', async () => {
    const config = loadShellConfig('development');
    const outDir = mkdtempSync(join(tmpdir(), 'shell-build-'));
    outDirs.push(outDir);
    config.output.path = outDir;
    config.plugins = config.plugins.filter(
      (plugin: object | false) => plugin && plugin.constructor.name !== 'CleanWebpackPlugin',
    );

    const templatePath = resolve(shellRoot, 'src/index.ejs');
    const template = readFileSync(templatePath, 'utf8');
    const marker = `template-edit-${Date.now()}`;

    const { rspack } = await import('@rspack/core');
    const compiler = rspack(config as any);
    let watching: any;

    try {
      // Rejects well before the test timeout, so that `finally` restores the template.
      await new Promise<void>((resolvePromise, reject) => {
        setTimeout(() => reject(new Error('index.html was not rewritten with the edited template')), 30_000);
        let compilations = 0;
        watching = compiler.watch({ aggregateTimeout: 100 }, (err) => {
          if (err) {
            return reject(err);
          }
          compilations++;
          if (compilations === 1) {
            writeFileSync(templatePath, template.replace('<title>', `<title>${marker}`));
          } else if (readFileSync(join(outDir, 'index.html'), 'utf8').includes(marker)) {
            resolvePromise();
          }
        });
      });
    } finally {
      writeFileSync(templatePath, template);
      await new Promise((resolvePromise) => (watching ? watching.close(resolvePromise) : resolvePromise(undefined)));
    }
  }, 60_000);
});
