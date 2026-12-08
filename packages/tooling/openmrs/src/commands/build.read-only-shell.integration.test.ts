import { afterAll, expect, it, vi } from 'vitest';
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runBuild } from './build';

vi.mock('../utils/logger', () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logFail: vi.fn(),
}));

const root = mkdtempSync(join(tmpdir(), 'build-read-only-shell-'));
const readOnlyDist = join(root, 'shell-dist');

function setFileModes(dir: string, mode: number) {
  for (const entry of readdirSync(dir, { recursive: true })) {
    const path = join(dir, String(entry));
    if (statSync(path).isFile()) {
      chmodSync(path, mode);
    }
  }
}

// The app shell installed read-only, as in a Nix store.
vi.mock('../utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils')>();
  return {
    ...actual,
    loadShell: () => {
      const shell = actual.loadShell();
      cpSync(shell.dist, readOnlyDist, { recursive: true });
      setFileModes(readOnlyDist, 0o444);
      return { ...shell, dist: readOnlyDist };
    },
  };
});

afterAll(() => {
  setFileModes(readOnlyDist, 0o644);
  rmSync(root, { recursive: true, force: true });
});

it('builds with a favicon.ico of its own when the app shell is read-only', async () => {
  const target = join(root, 'dist');
  const favicon = join(root, 'favicon.ico');
  writeFileSync(favicon, 'custom');

  await runBuild({
    target,
    registry: 'https://registry.npmjs.org/',
    defaultLocale: '',
    spaPath: '/openmrs/spa/',
    apiUrl: '/openmrs/',
    pageTitle: 'OpenMRS',
    env: 'production',
    configUrls: [],
    configPaths: [],
    assets: [],
    favicon,
    compress: false,
  });

  expect(readFileSync(join(target, 'favicon.ico'), 'utf8')).toBe('custom');
}, 30_000);
