import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runBuild, type BuildArgs } from './build';

// Suppress log noise during tests
vi.mock('../utils/logger', () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logFail: vi.fn(),
}));

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'build-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  tempDirs.length = 0;
});

function defaultArgs(overrides: Partial<BuildArgs> = {}): BuildArgs {
  return {
    target: join(createTempDir(), 'dist'),
    registry: 'https://registry.npmjs.org/',
    defaultLocale: '',
    spaPath: '/openmrs/spa/',
    apiUrl: '/openmrs/',
    pageTitle: 'OpenMRS',
    env: 'production',
    configUrls: ['https://example.com/config.json'],
    configPaths: [],
    assets: [],
    // Precompression is exercised by its own test; leaving it off elsewhere keeps these
    // already-slow real builds from paying for a compression pass they don't assert on. The
    // per-encoding flags keep the CLI defaults, so the one test that turns `compress` on
    // gets both encodings.
    compress: false,
    compressGzip: true,
    compressBrotli: true,
    ...overrides,
  };
}

function readIndex(target: string): string {
  return readFileSync(join(target, 'index.html'), 'utf8');
}

function listFiles(target: string): string[] {
  return readdirSync(target, { recursive: true }).map(String);
}

describe('runBuild', () => {
  it('produces a complete build with correct index.html content', async () => {
    const target = join(createTempDir(), 'dist');

    await runBuild(defaultArgs({ target }));

    const html = readIndex(target);

    // Page title is baked into the HTML <title> tag
    expect(html).toContain('<title>');

    // The initializeSpa() call must be present with the expected structure
    expect(html).toContain('initializeSpa(');
    expect(html).toMatch(/apiUrl:/);
    expect(html).toMatch(/spaPath:/);
    expect(html).toMatch(/configUrls:/);

    // There should be a <script> tag referencing a hashed openmrs JS bundle
    expect(html).toMatch(/openmrs\.[a-f0-9]+\.js/);

    // There should be a stylesheet link to the openmrs CSS
    expect(html).toMatch(/openmrs\.[a-f0-9]+\.css/);
  }, 30_000);

  it('renders each build with its own options', async () => {
    const first = join(createTempDir(), 'dist');
    const second = join(createTempDir(), 'dist');

    await runBuild(defaultArgs({ target: first, pageTitle: 'First', spaPath: '/first/spa/' }));
    await runBuild(defaultArgs({ target: second, pageTitle: 'Second', spaPath: '/second/spa/' }));

    for (const [target, title, spaPath] of [
      [first, 'First', '/first/spa'],
      [second, 'Second', '/second/spa'],
    ]) {
      const html = readIndex(target);
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toContain(`spaPath: "${spaPath}"`);
      expect(html).toMatch(new RegExp(`<script src="${spaPath}/openmrs\\.[a-f0-9]+\\.js">`));

      const manifestHref = new RegExp(`<link rel="manifest" href="${spaPath}/(manifest\\.[a-f0-9]+\\.json)">`).exec(
        html,
      );
      expect(manifestHref).not.toBeNull();
      const manifest = JSON.parse(readFileSync(join(target, manifestHref![1]), 'utf8'));
      expect(manifest.name).toBe(title);
      for (const icon of manifest.icons) {
        expect(icon.src.startsWith(`${spaPath}/`)).toBe(true);
        expect(existsSync(join(target, icon.src.slice(spaPath.length + 1)))).toBe(true);
      }
    }

    expect(listFiles(first).filter((f) => /^manifest\.[a-f0-9]+\.json$/.test(f))).toHaveLength(1);
    expect(existsSync(join(first, 'shell-files.json'))).toBe(false);
  });

  it('uses the default paths for an empty spaPath or apiUrl', async () => {
    const target = join(createTempDir(), 'dist');

    await runBuild(defaultArgs({ target, spaPath: '', apiUrl: '' }));

    const html = readIndex(target);
    expect(html).toContain('spaPath: "/openmrs/spa"');
    expect(html).toContain('apiUrl: "/openmrs"');
    expect(html).toMatch(/<script src="\/openmrs\/spa\/openmrs\.[a-f0-9]+\.js">/);
  });

  it('links the favicon given as a flag or in the build config', async () => {
    const dir = createTempDir();
    const fromFlag = join(dir, 'flag');
    const fromConfig = join(dir, 'config');
    const buildConfig = join(dir, 'spa-build-config.json');
    writeFileSync(buildConfig, JSON.stringify({ favicon: '/from-config.ico' }));

    await runBuild(defaultArgs({ target: fromFlag, favicon: '/from-flag.ico' }));
    await runBuild(defaultArgs({ target: fromConfig, favicon: '/from-flag.ico', buildConfig }));

    expect(readIndex(fromFlag)).toMatch(/rel="shortcut icon"[\s\S]*?href="\/from-flag\.ico"/);
    expect(readIndex(fromConfig)).toMatch(/rel="shortcut icon"[\s\S]*?href="\/from-config\.ico"/);
  });

  it('copies a favicon given as a local file into the target directory', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    const favicon = join(dir, 'clinic.ico');
    writeFileSync(favicon, 'icon');

    await runBuild(defaultArgs({ target, favicon }));

    expect(readFileSync(join(target, 'clinic.ico'), 'utf8')).toBe('icon');
    expect(readIndex(target)).toMatch(/rel="shortcut icon"[\s\S]*?href="\/openmrs\/spa\/clinic\.ico"/);
  });

  it('links a copied favicon under the default spaPath when spaPath is empty', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    const favicon = join(dir, 'clinic.ico');
    writeFileSync(favicon, 'icon');

    await runBuild(defaultArgs({ target, favicon, spaPath: '' }));

    expect(readIndex(target)).toMatch(/rel="shortcut icon"[\s\S]*?href="\/openmrs\/spa\/clinic\.ico"/);
  });

  describe('with relative paths in the build config', () => {
    const originalCwd = process.cwd();
    afterEach(() => process.chdir(originalCwd));

    function writeFiles(dir: string, content: string) {
      writeFileSync(join(dir, 'clinic.ico'), content);
      writeFileSync(join(dir, 'my-config.json'), JSON.stringify({ from: content }));
      writeFileSync(join(dir, 'style.css'), content);
    }

    function setUp() {
      const configDir = createTempDir();
      const buildConfig = join(configDir, 'spa-build-config.json');
      writeFileSync(
        buildConfig,
        JSON.stringify({ favicon: 'clinic.ico', configPaths: ['my-config.json'], assets: ['style.css'] }),
      );
      writeFiles(configDir, 'config-dir');
      const workingDir = createTempDir();
      process.chdir(workingDir);
      return { buildConfig, workingDir, target: join(createTempDir(), 'dist') };
    }

    it('resolves them in the working directory', async () => {
      const { buildConfig, workingDir, target } = setUp();
      writeFiles(workingDir, 'working-dir');

      await runBuild(defaultArgs({ target, buildConfig }));

      expect(readFileSync(join(target, 'clinic.ico'), 'utf8')).toBe('working-dir');
      expect(JSON.parse(readFileSync(join(target, 'my-config.json'), 'utf8'))).toEqual({ from: 'working-dir' });
      expect(readFileSync(join(target, 'assets', 'style.css'), 'utf8')).toBe('working-dir');
    }, 30_000);

    it('resolves them next to the build config when the working directory lacks them', async () => {
      const { buildConfig, target } = setUp();

      await runBuild(defaultArgs({ target, buildConfig }));

      expect(readFileSync(join(target, 'clinic.ico'), 'utf8')).toBe('config-dir');
      expect(readIndex(target)).toMatch(/rel="shortcut icon"[\s\S]*?href="\/openmrs\/spa\/clinic\.ico"/);
      expect(JSON.parse(readFileSync(join(target, 'my-config.json'), 'utf8'))).toEqual({ from: 'config-dir' });
      expect(readFileSync(join(target, 'assets', 'style.css'), 'utf8')).toBe('config-dir');
    }, 30_000);
  });

  it('starts the app in the environment given as a flag or in the build config', async () => {
    const dir = createTempDir();
    const buildConfig = join(dir, 'spa-build-config.json');
    writeFileSync(buildConfig, JSON.stringify({ env: 'dev' }));
    const fromFlag = join(dir, 'flag');
    const fromConfig = join(dir, 'config');
    const unknown = join(dir, 'unknown');

    await runBuild(defaultArgs({ target: fromFlag, env: 'test' }));
    await runBuild(defaultArgs({ target: fromConfig, env: 'production', buildConfig }));
    await runBuild(defaultArgs({ target: unknown, env: 'staging' }));

    expect(readIndex(fromFlag)).toContain('env: "test"');
    expect(readIndex(fromConfig)).toContain('env: "development"');
    expect(readIndex(unknown)).toContain('env: "production"');
  }, 30_000);

  it('copies the contents of an asset directory into assets/', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    mkdirSync(join(dir, 'branding'));
    writeFileSync(join(dir, 'branding', 'logo.png'), 'logo');

    await runBuild(defaultArgs({ target, assets: [join(dir, 'branding')] }));

    expect(readFileSync(join(target, 'assets', 'logo.png'), 'utf8')).toBe('logo');
  }, 30_000);

  it('rebuilds into the same target when the copied assets and favicon are read-only', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    mkdirSync(join(dir, 'branding'));
    for (const file of ['style.css', 'clinic.ico', join('branding', 'logo.png')]) {
      writeFileSync(join(dir, file), file);
      chmodSync(join(dir, file), 0o444);
    }
    const args = defaultArgs({
      target,
      assets: [join(dir, 'style.css'), join(dir, 'branding')],
      favicon: join(dir, 'clinic.ico'),
    });

    await runBuild(args);
    await runBuild(args);

    expect(readFileSync(join(target, 'assets', 'logo.png'), 'utf8')).toBe(join('branding', 'logo.png'));
  }, 30_000);

  it('copies the assets given as flags rather than those in the build config', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    const flagAsset = join(dir, 'flag.css');
    const configAsset = join(dir, 'config.css');
    writeFileSync(flagAsset, 'flag');
    writeFileSync(configAsset, 'config');
    const buildConfig = join(dir, 'spa-build-config.json');
    writeFileSync(buildConfig, JSON.stringify({ assets: [configAsset] }));

    await runBuild(defaultArgs({ target, buildConfig, assets: [flagAsset] }));

    expect(readdirSync(join(target, 'assets'))).toEqual(['flag.css']);
  }, 30_000);

  it('copies assets into assets/ and loads them', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    const script = join(dir, 'extra.js');
    const stylesheet = join(dir, 'extra.css');
    writeFileSync(script, 'console.log("extra");');
    writeFileSync(stylesheet, 'body { color: red; }');

    await runBuild(defaultArgs({ target, assets: [script, stylesheet] }));

    expect(readFileSync(join(target, 'assets', 'extra.js'), 'utf8')).toBe('console.log("extra");');
    expect(readFileSync(join(target, 'assets', 'extra.css'), 'utf8')).toBe('body { color: red; }');
    const html = readIndex(target);
    expect(html).toContain('<script src="/openmrs/spa/assets/extra.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="/openmrs/spa/assets/extra.css">');
  });

  it('clears the target directory first only when fresh is set', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'kept.txt'), '');

    await runBuild(defaultArgs({ target }));
    expect(existsSync(join(target, 'kept.txt'))).toBe(true);

    await runBuild(defaultArgs({ target, fresh: true }));
    expect(existsSync(join(target, 'kept.txt'))).toBe(false);
    expect(existsSync(join(target, 'index.html'))).toBe(true);
  });

  it('produces at least one hashed JS bundle named openmrs.<hash>.js', async () => {
    const target = join(createTempDir(), 'dist');

    await runBuild(defaultArgs({ target }));

    const files = listFiles(target);
    const openmrsBundle = files.find((f) => /^openmrs\.[a-f0-9]+\.js$/.test(f));
    expect(openmrsBundle).toBeDefined();
  }, 30_000);

  it('produces at least one CSS file', async () => {
    const target = join(createTempDir(), 'dist');

    await runBuild(defaultArgs({ target }));

    const files = listFiles(target);
    const cssFile = files.find((f) => f.endsWith('.css'));
    expect(cssFile).toBeDefined();
  }, 30_000);

  it('copies config files from configPaths to the target directory', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    const configFile = join(dir, 'my-config.json');
    writeFileSync(configFile, JSON.stringify({ setting: 'value' }));

    await runBuild(defaultArgs({ target, configPaths: [configFile] }));

    const copiedConfig = join(target, 'my-config.json');
    expect(existsSync(copiedConfig)).toBe(true);
    expect(JSON.parse(readFileSync(copiedConfig, 'utf8'))).toEqual({ setting: 'value' });
  }, 30_000);

  it('emits precompressed siblings for its own output and for pre-existing assembled files', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    mkdirSync(target, { recursive: true });

    // Stand in for a frontend module that `assemble` placed here before `build` ran, which
    // is the order a distro image build uses.
    const assembledAsset = join(target, 'esm-test-app-1.0.0', 'main.js');
    mkdirSync(join(assembledAsset, '..'), { recursive: true });
    writeFileSync(assembledAsset, 'export const value = "openmrs";\n'.repeat(200));

    await runBuild(defaultArgs({ target, compress: true }));

    const files = listFiles(target);
    const bundle = files.find((f) => /^openmrs\.[a-f0-9]+\.js$/.test(f));
    expect(bundle).toBeDefined();

    for (const file of [`${bundle}`, 'index.html', join('esm-test-app-1.0.0', 'main.js')]) {
      expect(existsSync(join(target, `${file}.gz`))).toBe(true);
      expect(existsSync(join(target, `${file}.br`))).toBe(true);
      const rawSize = statSync(join(target, file)).size;
      expect(statSync(join(target, `${file}.gz`)).size).toBeLessThan(rawSize);
      expect(statSync(join(target, `${file}.br`)).size).toBeLessThan(rawSize);
    }
  }, 60_000);

  it('resolves a hashed importmap filename when the exact file does not exist', async () => {
    const dir = createTempDir();
    const target = join(dir, 'dist');
    mkdirSync(target, { recursive: true });

    // Simulate a prior assemble --hash-importmap
    const hashedImportmap = JSON.stringify({ imports: { '@openmrs/esm-test': './test.js' } });
    writeFileSync(join(target, 'importmap.abc123.json'), hashedImportmap);

    // Request importmap.json (which doesn't exist); the build should find the hashed version
    await runBuild(defaultArgs({ target, importmap: 'importmap.json' }));

    // The build should succeed and the hashed importmap file should still be present
    expect(existsSync(join(target, 'importmap.abc123.json'))).toBe(true);
    expect(existsSync(join(target, 'index.html'))).toBe(true);
  }, 30_000);

  describe('without an importmap or routes option', () => {
    const originalCwd = process.cwd();
    afterEach(() => process.chdir(originalCwd));

    it('links the assembled files even when the working directory has files of the same name', async () => {
      const workingDir = createTempDir();
      writeFileSync(
        join(workingDir, 'importmap.json'),
        JSON.stringify({ imports: { '@openmrs/esm-stray-app': './stray.js' } }),
      );
      writeFileSync(
        join(workingDir, 'routes.registry.json'),
        JSON.stringify({ routes: { '@openmrs/esm-stray-app': { pages: [] } } }),
      );
      process.chdir(workingDir);
      const target = join(createTempDir(), 'dist');

      await runBuild(defaultArgs({ target }));

      const html = readIndex(target);
      expect(html).toContain('<script type="systemjs-importmap" src="importmap.json"></script>');
      expect(html).toContain('<script type="openmrs-routes" src="routes.registry.json"></script>');
      expect(html).not.toContain('esm-stray-app');
    }, 30_000);
  });
});
