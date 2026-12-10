import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, parse, relative, resolve } from 'path';
import {
  checkImportmapJson,
  checkRoutesJson,
  compressAssets,
  getImportMap,
  getRoutes,
  loadShell,
  logInfo,
  resolveCompression,
  shellRenderedFiles,
} from '../utils';

export interface BuildArgs {
  target: string;
  registry: string;
  defaultLocale: string;
  importmap?: string;
  routes?: string;
  spaPath: string;
  fresh?: boolean;
  apiUrl: string;
  pageTitle: string;
  favicon?: string;
  env: string;
  configUrls: Array<string>;
  configPaths: Array<string>;
  buildConfig?: string;
  assets: Array<string>;
  compress?: boolean;
  compressGzip?: boolean;
  compressBrotli?: boolean;
}

export type BuildConfig = Partial<{
  apiUrl: string;
  configUrls: Array<string>;
  configPaths: Array<string>;
  defaultLocale: string;
  pageTitle: string;
  favicon: string;
  env: string;
  importmap: string;
  routes: string;
  spaPath: string;
  assets: Array<string>;
  compress: boolean;
  compressGzip: boolean;
  compressBrotli: boolean;
}>;

/**
 * Reads the build config. Its relative paths are resolved against the working directory or, for files that are
 * not there, against the build config's directory.
 */
function loadBuildConfig(buildConfigPath?: string): BuildConfig {
  if (!buildConfigPath) {
    return {};
  }

  const buildConfig: BuildConfig = JSON.parse(readFileSync(buildConfigPath, 'utf8'));
  const resolvePath = (path: string) => {
    if (existsSync(resolve(path))) {
      return path;
    }
    const besideConfig = resolve(dirname(buildConfigPath), path);
    return existsSync(besideConfig) ? besideConfig : path;
  };

  return {
    ...buildConfig,
    ...(buildConfig.favicon && { favicon: resolvePath(buildConfig.favicon) }),
    ...(buildConfig.configPaths && { configPaths: buildConfig.configPaths.map(resolvePath) }),
    ...(buildConfig.assets && { assets: buildConfig.assets.map(resolvePath) }),
  };
}

function addConfigFilesFromPaths(configPaths: Array<string>, targetDir: string) {
  for (let configPath of configPaths) {
    const realPath = resolve(configPath);
    copyFileSync(realPath, join(targetDir, basename(configPath)));
  }
}

/**
 * Copies a file, or a directory's contents, without the source's permissions, so that later writes to the
 * target, like the next build's, can overwrite copies of read-only files.
 *
 * @param include Whether to copy a file or directory, given its path. Defaults to copying everything.
 */
function copyContents(source: string, destination: string, include: (path: string) => boolean = () => true) {
  if (!include(source)) {
    return;
  }
  if (statSync(source).isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const entry of readdirSync(source)) {
      copyContents(join(source, entry), join(destination, entry), include);
    }
  } else {
    writeFileSync(destination, readFileSync(source));
  }
}

/**
 * Copies a favicon given as a local file into the target directory. Any other value is the favicon's URL.
 */
function addFavicon(favicon: string | undefined, targetDir: string): { favicon?: string; faviconFile?: string } {
  if (!favicon || /^https?:\/\//.test(favicon)) {
    return { favicon };
  }

  const path = resolve(favicon);
  if (!existsSync(path) || !statSync(path).isFile()) {
    return { favicon };
  }

  copyContents(path, join(targetDir, basename(path)));
  return { faviconFile: basename(path) };
}

export async function runBuild(args: BuildArgs) {
  const buildConfig = loadBuildConfig(args.buildConfig);
  const configUrls = buildConfig.configUrls || args.configUrls;
  for (let configPath of buildConfig.configPaths || args.configPaths) {
    configUrls.push(basename(configPath));
  }

  // Unless one is given, link the import map `assemble` writes into the target rather than reading a local file.
  const importmapPath = args.importmap || buildConfig.importmap;
  const importMap = importmapPath
    ? await getImportMap(importmapPath)
    : { type: 'url' as const, value: 'importmap.json' };
  // if we're supplying a URL importmap and the dist folder exists and the raw importmap file doesn't exist
  // we use the nearest thing. Basically, this is added to support the --hash-importmap assemble option.
  if (importMap.type === 'url') {
    if (
      !/^https?:\/\//.test(importMap.value) &&
      existsSync(args.target) &&
      !existsSync(resolve(args.target, basename(importMap.value)))
    ) {
      const { name: fileName, ext: extension } = parse(importMap.value);
      const paths = readdirSync(args.target).filter(
        (entry) =>
          entry.startsWith(fileName) &&
          entry.endsWith(extension) &&
          statSync(resolve(args.target, entry)).isFile() &&
          checkImportmapJson(readFileSync(resolve(args.target, entry)).toString()),
      );

      if (paths.length > 0 && paths[0]) {
        importMap.value = importMap.value.replace(/importmap\.json/i, paths[0]);
      }
    }
  }

  const routesPath = args.routes || buildConfig.routes;
  const routes = routesPath ? await getRoutes(routesPath) : { type: 'url' as const, value: 'routes.registry.json' };
  // As above, check for a hashed routes.registry.json if --hash-importmap assmeble option was used
  if (routes.type === 'url') {
    if (
      !/^https?:\/\//.test(routes.value) &&
      existsSync(args.target) &&
      !existsSync(resolve(args.target, routes.value))
    ) {
      const { name: fileName, ext: extension } = parse(routes.value);
      const paths = readdirSync(args.target).filter(
        (entry) =>
          entry.startsWith(fileName) &&
          entry.endsWith(extension) &&
          statSync(resolve(args.target, entry)).isFile() &&
          checkRoutesJson(readFileSync(resolve(args.target, entry)).toString()),
      );

      if (paths.length > 0 && paths[0]) {
        routes.value = routes.value.replace(/routes\.registry\.json/i, paths[0]);
      }
    }
  }

  logInfo(`Building the app shell into ${args.target} ...`);

  if (args.fresh) {
    rmSync(args.target, { recursive: true, force: true });
  }

  const shell = loadShell();
  copyContents(shell.dist, args.target, (source) => {
    const path = relative(shell.dist, source);
    return !shellRenderedFiles.some((file) => (typeof file === 'string' ? file === path : file.test(path)));
  });

  const assets = (args.assets?.length ? args.assets : (buildConfig.assets ?? [])).map((asset) => resolve(asset));
  if (assets.length) {
    mkdirSync(join(args.target, 'assets'), { recursive: true });
    for (const asset of assets) {
      // A directory's contents are copied, not the directory itself.
      copyContents(
        asset,
        statSync(asset).isDirectory() ? join(args.target, 'assets') : join(args.target, 'assets', basename(asset)),
      );
    }
  }

  const { indexHtml, manifest } = shell.render({
    importmap: importMap,
    routes,
    apiUrl: buildConfig.apiUrl || args.apiUrl,
    env: buildConfig.env || args.env,
    configUrls: configUrls,
    defaultLocale: args.defaultLocale || buildConfig.defaultLocale,
    pageTitle: buildConfig.pageTitle || args.pageTitle,
    ...addFavicon(buildConfig.favicon || args.favicon, args.target),
    spaPath: buildConfig.spaPath || args.spaPath,
    extraAssets: assets.map((asset) => `assets/${basename(asset)}`),
  });
  writeFileSync(join(args.target, 'index.html'), indexHtml);
  writeFileSync(join(args.target, manifest.fileName), manifest.content);

  addConfigFilesFromPaths(buildConfig.configPaths || args.configPaths, args.target);

  logInfo(`Build finished.`);

  // Compression runs after the bundler so that it covers both what the bundler just wrote
  // and the output of `assemble`
  const compression = resolveCompression(args, buildConfig);
  if (compression) {
    await compressAssets(args.target, compression);
  }
}
