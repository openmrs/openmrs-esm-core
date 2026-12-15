const { sources } = require('@rspack/core');
const { indexTemplatePath, renderShell } = require('./index-html');

const pluginName = 'ShellHtmlPlugin';

/** The file `openmrs build` reads to render `index.html` for a prebuilt app shell. */
const shellFilesName = 'shell-files.json';

/**
 * Writes the app shell's `index.html` and web app manifest with {@link renderShell}, along with
 * `shell-files.json`, the list of files they refer to.
 *
 * Besides the entry scripts, `index.html` preloads the chunks the app shell always loads while starting up, so
 * the browser fetches them alongside the entry script instead of only once it has run. Preloaded are the files
 * of each named chunk group (named with `webpackChunkName`) and of the shared modules those groups consume. The
 * app shell provides each library it consumes, so a consumed module is preloaded from the app shell's provided
 * copy, which is what loads at startup, not the fallback chunk the consume would otherwise use. Other lazy
 * children, like the per-locale translations, still load on demand.
 *
 * The manifest's icons are read from the manifest `webpack-pwa-manifest` writes, which this plugin replaces,
 * so that plugin must be configured to write `pwaManifest` and to run first.
 */
class ShellHtmlPlugin {
  /**
   * @param {object} options
   * @param {Array<string>} options.startupChunkGroups Names of the chunk groups loaded on every startup
   * @param {Array<string>} options.stylesheets Stylesheets loaded before the entry's own
   * @param {string} options.pwaManifest The name of the manifest `webpack-pwa-manifest` writes
   * @param {import('./index-html').ShellOptions} options.shellOptions
   */
  constructor(options) {
    this.options = options;
  }

  apply(compiler) {
    compiler.hooks.afterCompile.tap(pluginName, (compilation) => {
      compilation.fileDependencies.add(indexTemplatePath);
    });

    // `webpack-pwa-manifest` only adds its files in `emit`, so this has to run after it there.
    // Errors are reported on the compilation: thrown from `emit`, they would stop a watching compiler for good.
    compiler.hooks.emit.tap({ name: pluginName, stage: 100 }, (compilation) => {
      try {
        this.emitShell(compilation);
      } catch (error) {
        compilation.errors.push(error);
      }
    });
  }

  emitShell(compilation) {
    const { startupChunkGroups, stylesheets, pwaManifest, shellOptions } = this.options;

    // Hot-update chunks are fetched by the HMR runtime; loaded by the page, they throw.
    const isPageFile = (file) => !compilation.getAsset(file)?.info.hotModuleReplacement;
    const entryFiles = [...compilation.entrypoints.values()]
      .flatMap((entrypoint) => entrypoint.getFiles())
      .filter(isPageFile);
    const pwaManifestAsset = compilation.getAsset(pwaManifest);
    if (!pwaManifestAsset) {
      throw new Error(`${pluginName}: webpack-pwa-manifest did not write "${pwaManifest}"`);
    }

    /** @type {import('./index-html').ShellFiles} */
    const files = {
      scripts: entryFiles.filter((file) => file.endsWith('.js')),
      stylesheets: [...stylesheets, ...entryFiles.filter((file) => file.endsWith('.css'))],
      preloads: getStartupFiles(compilation, startupChunkGroups)
        .filter((file) => isPageFile(file) && (file.endsWith('.js') || file.endsWith('.css')))
        .map((file) => ({ file, as: file.endsWith('.css') ? 'style' : 'script' })),
      icons: JSON.parse(pwaManifestAsset.source.source().toString()).icons.map(({ src, sizes, type }) => ({
        file: src.slice(src.lastIndexOf('/') + 1),
        sizes,
        type,
      })),
    };

    const { indexHtml, manifest } = renderShell(shellOptions, files);

    compilation.deleteAsset(pwaManifest);
    compilation.emitAsset('index.html', new sources.RawSource(indexHtml));
    compilation.emitAsset(manifest.fileName, new sources.RawSource(manifest.content));
    compilation.emitAsset(shellFilesName, new sources.RawSource(JSON.stringify(files, null, 2)));
  }
}

/**
 * @param {Array<string>} chunkGroupNames
 * @returns {Array<string>} The files of the named chunk groups and of the shared modules they consume
 */
function getStartupFiles(compilation, chunkGroupNames) {
  const providedGroups = new Map();
  for (const group of compilation.chunkGroups) {
    const shareKey = getShareKey(group, 'provide');
    if (shareKey) {
      providedGroups.set(shareKey, group);
    }
  }

  const files = new Set();
  for (const name of chunkGroupNames) {
    const group = compilation.namedChunkGroups.get(name);
    if (!group) {
      throw new Error(`${pluginName}: no chunk group is named "${name}"`);
    }

    const consumedGroups = group.childrenIterable.flatMap((child) => {
      const shareKey = getShareKey(child, 'consume');
      return shareKey ? [providedGroups.get(shareKey) ?? child] : [];
    });

    for (const g of [group, ...consumedGroups]) {
      g.getFiles().forEach((file) => files.add(file));
    }
  }

  return [...files];
}

/**
 * Returns the share key of the shared module a chunk group was created for, or `undefined` if it wasn't
 * created for one of the given kind. Module Federation identifies these modules as, e.g.,
 * `consume shared module (default) swr/infinite@2.5.1 (strict) ...`.
 *
 * @param {'consume' | 'provide'} kind
 */
function getShareKey(group, kind) {
  const prefix = `${kind} shared module (`;
  for (const origin of group.origins) {
    const identifier = origin.module?.identifier();
    if (identifier?.startsWith(prefix)) {
      return identifier.match(/^\w+ shared module \([^)]*\) (.+?)@/)?.[1];
    }
  }
}

module.exports = { ShellHtmlPlugin, shellFilesName };
