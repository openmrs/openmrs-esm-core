import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ImportmapDeclaration, RoutesDeclaration } from './importmap';

/** The files of the app shell's production build that its `index.html` refers to. */
export interface ShellFiles {
  scripts: Array<string>;
  stylesheets: Array<string>;
  preloads: Array<{ file: string; as: 'script' | 'style' }>;
  icons: Array<{ file: string; sizes: string; type: string }>;
}

/** Options for rendering the app shell's `index.html`. Each has a default, documented by the app shell. */
export interface ShellOptions {
  apiUrl?: string;
  spaPath?: string;
  pageTitle?: string;
  favicon?: string;
  /** The favicon, as a path relative to the SPA path. */
  faviconFile?: string;
  defaultLocale?: string;
  env?: string;
  configUrls?: Array<string>;
  importmap?: ImportmapDeclaration;
  routes?: RoutesDeclaration;
  /** JS and CSS files to load, as paths relative to the SPA path. */
  extraAssets?: Array<string>;
}

export interface RenderedShell {
  indexHtml: string;
  manifest: { fileName: string; content: string };
}

/** Files of the prebuilt app shell that are rendered for each build rather than copied. */
export const shellRenderedFiles = ['index.html', 'shell-files.json', /^manifest\.[0-9a-f]+\.json$/];

/**
 * Loads the prebuilt app shell from `@openmrs/esm-app-shell`.
 *
 * @returns `dist`, the directory holding the app shell's production build, and `render()`, which renders the
 *  `index.html` and web app manifest that load that build with the given options.
 */
export function loadShell() {
  const require = createRequire(import.meta.url);
  const dist = resolve(require.resolve('@openmrs/esm-app-shell/package.json'), '..', 'dist');
  const files: ShellFiles = JSON.parse(readFileSync(resolve(dist, 'shell-files.json'), 'utf8'));
  const { renderShell } = require('@openmrs/esm-app-shell/tools/index-html.js') as {
    renderShell(options: ShellOptions, files: ShellFiles): RenderedShell;
  };

  return {
    dist,
    render: (options: ShellOptions) => renderShell(options, files),
  };
}
