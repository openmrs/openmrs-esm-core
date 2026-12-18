const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const template = require('lodash/template');
const { normalizeEnvironment, removeTrailingSlash } = require('./helpers');

/**
 * @typedef {object} ShellFiles The files of a production build of the app shell that `index.html` and the
 *  web app manifest refer to, as paths relative to the SPA path. The app shell build writes them to
 *  `shell-files.json` next to its output.
 * @property {Array<string>} scripts Scripts loaded by `<script>` tags, in order
 * @property {Array<string>} stylesheets Stylesheets loaded by `<link rel="stylesheet">` tags, in order
 * @property {Array<{ file: string, as: 'script' | 'style' }>} preloads Files fetched alongside the scripts
 * @property {Array<{ file: string, sizes: string, type: string }>} icons Icons listed in the web app manifest
 */

/**
 * @typedef {{ type: 'inline' | 'url', value: string }} Declaration An import map or routes registry, given
 *  either inline as JSON or as the URL to load it from.
 */

/**
 * @typedef {object} ShellOptions
 * @property {string} [apiUrl] The URL of the OpenMRS API. Defaults to `/openmrs`.
 * @property {string} [spaPath] The path the app is served from. Defaults to `/openmrs/spa`.
 * @property {string} [pageTitle] Defaults to `OpenMRS`.
 * @property {string} [favicon] The favicon's URL. Defaults to `faviconFile`.
 * @property {string} [faviconFile] The favicon, as a path relative to the SPA path. Defaults to `favicon.ico`.
 * @property {string} [defaultLocale] Defaults to `en`.
 * @property {string} [env] The environment passed to `initializeSpa()`: `production`, `development` or `test`, or
 *  the aliases `prod` and `dev`. Defaults to `production`.
 * @property {Array<string>} [configUrls] Frontend configuration files the app loads when it starts.
 * @property {Declaration} [importmap] Defaults to `importmap.json` under the SPA path.
 * @property {Declaration} [routes] Defaults to `routes.registry.json` under the SPA path.
 * @property {object} [coreImportmap] An import map added alongside `importmap`.
 * @property {object} [coreRoutes] A routes registry added alongside `routes`.
 * @property {Array<string>} [extraAssets] JS and CSS files to load, as paths relative to the SPA path.
 */

const themeColor = '#005d5d';

/** The template `renderShell()` reads on every call, so that edits reach the next render. */
const indexTemplatePath = resolve(__dirname, '../src/index.ejs');

/**
 * Renders the `index.html` and web app manifest that load the app shell, so that a prebuilt app shell can be
 * served with any of the options a distribution is built with. Both the app shell's own build and the
 * `openmrs` CLI use this, so their output only differs in the options given.
 *
 * Option values are written into the page unescaped, as placeholders like `$SPA_PATH` that are substituted
 * later must reach the page as given.
 *
 * @param {ShellOptions} options
 * @param {ShellFiles} files
 * @returns {{ indexHtml: string, manifest: { fileName: string, content: string } }}
 */
function renderShell(options, files) {
  const spaPath = removeTrailingSlash(options.spaPath || '/openmrs/spa');
  const pageTitle = options.pageTitle || 'OpenMRS';
  const url = (file) => `${spaPath}/${file}`;

  const manifest = renderManifest(
    pageTitle,
    files.icons.map((icon) => ({ ...icon, src: url(icon.file) })),
  );

  const headTags = [
    ...files.preloads.map(({ file, as }) => `<link rel="preload" href="${url(file)}" as="${as}">`),
    `<meta name="theme-color" content="${themeColor}">`,
    `<link rel="manifest" href="${url(manifest.fileName)}">`,
  ].join('\n    ');
  const bodyTags = files.scripts.map((file) => `<script src="${url(file)}"></script>`).join('\n    ');

  const importmap = options.importmap?.value ? options.importmap : undefined;
  const routes = options.routes?.value ? options.routes : undefined;

  const indexTemplate = template(readFileSync(indexTemplatePath, 'utf8'), { interpolate: /<%=([\s\S]+?)%>/g });
  const indexHtml = indexTemplate({
    openmrsApiUrl: removeTrailingSlash(options.apiUrl || '/openmrs'),
    openmrsPublicPath: spaPath,
    openmrsFavicon: options.favicon || url(options.faviconFile || 'favicon.ico'),
    openmrsPageTitle: pageTitle,
    openmrsDefaultLocale: options.defaultLocale || 'en',
    openmrsImportmapDef: importmap?.type === 'inline' ? importmap.value : undefined,
    openmrsImportmapUrl: importmap?.type === 'url' ? importmap.value : url('importmap.json'),
    openmrsRoutesDef: routes?.type === 'inline' ? escapeJsonForScript(routes.value) : undefined,
    openmrsRoutesUrl: routes?.type === 'url' ? routes.value : url('routes.registry.json'),
    openmrsEnvironment: normalizeEnvironment(options.env),
    openmrsConfigUrls: (options.configUrls ?? []).map((configUrl) => JSON.stringify(configUrl)).join(', '),
    openmrsCoreImportmap: options.coreImportmap && inlineJson(options.coreImportmap),
    openmrsCoreRoutes: options.coreRoutes && inlineJson({ routes: options.coreRoutes }),
    openmrsStylesheets: files.stylesheets,
    openmrsExtraAssets: options.extraAssets ?? [],
    headTags,
    bodyTags,
  });

  return { indexHtml, manifest };
}

/**
 * The manifest's file name carries a hash of its content, so that browsers pick up a changed title or icon.
 *
 * @param {string} pageTitle
 * @param {Array<{ src: string, sizes: string, type: string }>} icons
 */
/**
 * JSON for an inline `<script>`. `<` is escaped so that text such as a schema description containing
 * `</script>` cannot end the element early; `JSON.parse` reads `\u003c` back as `<`.
 */
function inlineJson(value) {
  return escapeJsonForScript(JSON.stringify(value));
}

/** The same for JSON that is already text. `<` can only occur inside a JSON string, where the escape is valid. */
function escapeJsonForScript(json) {
  return json.replace(/</g, '\\u003c');
}

function renderManifest(pageTitle, icons) {
  const content = JSON.stringify(
    {
      icons: icons.map(({ src, sizes, type }) => ({ src, sizes, type })),
      name: pageTitle,
      short_name: pageTitle,
      orientation: 'portrait',
      display: 'standalone',
      start_url: '.',
      description: 'Open source Health IT by and for the entire planet, starting with the developing world.',
      background_color: '#ffffff',
      theme_color: themeColor,
    },
    null,
    2,
  );
  const hash = createHash('md5').update(content).digest('hex');
  return { fileName: `manifest.${hash}.json`, content };
}

module.exports = { renderShell, indexTemplatePath, themeColor };
