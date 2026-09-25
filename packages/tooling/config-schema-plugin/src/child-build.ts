import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

/**
 * Builds a Node-targeted bundle that runs a module's `startupApp()`.
 *
 * A child compilation rather than a separate bundler such as esbuild, so that the module's
 * `require.context`, aliases and loaders behave as in its real build.
 */

/** The parts of a `Compiler` this needs, typed structurally so one implementation serves both bundlers. */
export interface BundlerCompiler {
  options: Record<string, any>;
  rspack?: unknown;
  webpack?: unknown;
}

export interface ChildBuildOptions {
  /** The module's package root. */
  root: string;
  /** The module's entry point, as the bundler config computes it from `package.json`. */
  srcFile: string;
  /** The module's `config-validators` file, if it has one. */
  authoredValidatorsFile?: string;
}

export interface ChildBuildResult {
  /** The built bundle, ready to be loaded by the runner. */
  bundlePath: string;
  /**
   * The temporary directory holding the bundle and its async chunks. The caller removes it once the
   * runner has finished.
   */
  outputDirectory: string;
  /**
   * The module's files under `src/` the bundle was built from. Once the entry no longer references its
   * schema, the real build stops watching the files that declare it, so the caller has to watch these.
   */
  fileDependencies: Array<string>;
}

const pluginName = 'OpenmrsConfigSchemaPlugin';

/**
 * Directories outside the module that extraction may read: this package, which holds the framework
 * shim, and the configuration package the shim is built on.
 */
const frameworkRoots = [resolve(__dirname, '..'), findPackageRoot(require.resolve('@openmrs/esm-config/schema'))].map(
  (root) => realpathSync(root) + sep,
);

/**
 * How long to allow the child compilation. Generous: it exists to turn a compiler that never calls
 * back into an error, not to police slow builds.
 */
const buildTimeout = 300_000;

/**
 * Finds the bundler's entry function on a compiler, for rspack and webpack alike. Whether the
 * namespace on the compiler is itself callable differs between bundlers and versions.
 */
function getBundler(compiler: BundlerCompiler): (options: unknown, callback: (...args: any[]) => void) => void {
  const namespace: any = compiler.rspack ?? compiler.webpack;

  if (!namespace) {
    throw new Error(`${pluginName} could not find the bundler on the compiler. It supports webpack 5 and rspack.`);
  }

  const candidate =
    typeof namespace === 'function' ? namespace : (namespace.rspack ?? namespace.webpack ?? namespace.default);

  if (typeof candidate !== 'function') {
    throw new Error(`${pluginName} found the bundler on the compiler but could not call it.`);
  }

  return candidate;
}

/**
 * Picks out the rules that compile scripts, leaving behind the ones for stylesheets and assets.
 *
 * Matching on behavior rather than on loader names: the two bundlers use different loaders for the
 * same job, and a module is free to have replaced either.
 */
function getScriptRules(compiler: BundlerCompiler): Array<unknown> {
  const rules: Array<any> = compiler.options?.module?.rules ?? [];

  const scriptRules = rules.filter((rule) => {
    if (!rule || typeof rule !== 'object' || !(rule.test instanceof RegExp)) {
      return false;
    }

    // The strip rule would leave extraction recording nothing. It has no `test` today, but is
    // excluded explicitly in case that changes.
    if (usesStripLoader(rule)) {
      return false;
    }

    // Probed through a copy: `.test()` on a global or sticky regex advances `lastIndex` on the
    // parent build's live rule.
    const probe = new RegExp(rule.test.source, rule.test.flags.replace(/[gy]/g, ''));

    return probe.test('index.tsx') && !probe.test('styles.scss') && !probe.test('image.png');
  });

  if (scriptRules.length === 0) {
    throw new Error(
      `${pluginName} could not find a rule for compiling TypeScript in this module's bundler config, ` +
        `so it cannot build the module to read its config schema.`,
    );
  }

  return scriptRules;
}

/**
 * Copies the parent build's `DefinePlugin`s and `EnvironmentPlugin`s into the child build, the only
 * plugins carried over. They change what the module's code means: a default such as
 * `process.env.NODE_ENV === 'production' ? '/api' : '/dev-api'` must extract the branch that ships.
 */
function getDefinePlugins(compiler: BundlerCompiler): Array<any> {
  const plugins: Array<any> = compiler.options?.plugins ?? [];

  return plugins.filter((plugin) => definePluginNames.has(plugin?.constructor?.name));
}

const definePluginNames = new Set(['DefinePlugin', 'EnvironmentPlugin']);

/**
 * Describes the values the parent build's compile-time definitions give the module, so that a cached
 * schema is not reused once one of them changes.
 */
export function describeDefinitions(compiler: BundlerCompiler): string {
  const described = getDefinePlugins(compiler).map((plugin) => {
    if (plugin.constructor.name === 'EnvironmentPlugin') {
      const keys: Array<string> = plugin.keys ?? [];
      // The values it will define, read the way it reads them when applied.
      return keys.map((key) => [key, process.env[key] ?? plugin.defaultValues?.[key]]);
    }

    // webpack keeps its definitions on the instance; rspack keeps its constructor arguments.
    return plugin.definitions ?? plugin._args?.[0];
  });

  return JSON.stringify(described, (_, value) => {
    if (value?.constructor?.name === 'RuntimeValue') {
      return describeRuntimeValue(value);
    }

    return typeof value === 'function' || value instanceof RegExp ? String(value) : value;
  });
}

/**
 * Describes the `resolve` options extraction copies from the real build, since an alias or extension
 * change can point the schema at different files without changing any of them.
 */
export function describeResolve(compiler: BundlerCompiler): string {
  return JSON.stringify(compiler.options.resolve ?? {}, (_, value) => {
    if (typeof value === 'function' || value instanceof RegExp) {
      return String(value);
    }

    // A resolver plugin, which may be circular, is told apart by its class.
    const prototype = value && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;

    if (prototype && prototype !== Object.prototype && !Array.isArray(value)) {
      return { instanceOf: value.constructor?.name };
    }

    return value;
  });
}

/**
 * Describes a webpack `DefinePlugin.runtimeValue` the way webpack decides whether to reuse its own
 * result for one: never for an uncacheable value, otherwise by its version and its file dependencies.
 */
function describeRuntimeValue(runtimeValue: { fn: Function; options: any }) {
  const { fn, options } = runtimeValue;

  if (options === true) {
    return { uncacheable: `${process.pid}:${process.hrtime.bigint()}` };
  }

  const files: Array<string> = [...(options.fileDependencies ?? []), ...(options.missingDependencies ?? [])];

  return {
    fn: String(fn),
    version: typeof options.version === 'function' ? options.version() : options.version,
    files: files.map(describeFile),
    // A directory's own stats do not change when a file in it is edited, so its whole tree is described.
    directories: (options.contextDependencies ?? []).map((directory: string) => describeTree(directory)),
  };
}

function describeFile(path: string) {
  const stats = statSync(path, { throwIfNoEntry: false });
  return [path, stats?.size, stats?.mtimeMs];
}

function describeTree(directory: string): Array<unknown> {
  let entries: Array<string>;

  try {
    entries = readdirSync(directory).sort();
  } catch {
    return [directory, null];
  }

  return entries.map((entry) => {
    const path = join(directory, entry);
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ? describeTree(path) : describeFile(path);
  });
}

/** Whether a rule runs the loader that rewrites schema declarations away. */
function usesStripLoader(rule: any): boolean {
  const loaders = [rule.loader, ...(Array.isArray(rule.use) ? rule.use : [rule.use])];

  return loaders.some((entry) => {
    const loader = typeof entry === 'string' ? entry : entry?.loader;
    return typeof loader === 'string' && loader.includes('strip-loader');
  });
}

/** Writes the entry that runs `startupApp()` and hands back what it declared. */
function writeEntry(directory: string, options: ChildBuildOptions): string {
  const entryPath = join(directory, 'extract-entry.js');
  const shimPath = require.resolve('./framework-shim');

  // Loaded before the module, as the browser loads `./config-validators` on its own. Loaded after,
  // an import cycle between the two would go unnoticed here and fail in the browser.
  const authoredImport = options.authoredValidatorsFile
    ? `let authoredValidators;

  try {
    authoredValidators = await import(/* webpackMode: "eager" */ ${JSON.stringify(options.authoredValidatorsFile)});
  } catch (error) {
    throw new Error(
      ${JSON.stringify(
        `${options.authoredValidatorsFile} could not be loaded on its own, as the browser loads it. If it imports ` +
          `the module's schema or entry point, move what they share into a file of its own.`,
      )} + '\\n\\n' + (error?.stack ?? error),
    );
  }`
    : 'const authoredValidators = undefined;';

  // `startupApp` is optional, and may be async: awaiting it records schemas declared after its
  // first `await`.
  writeFileSync(
    entryPath,
    `import { getRecordedSchemas, getValidTypes } from ${JSON.stringify(shimPath)};

export async function extract() {
  ${authoredImport}

  const app = await import(/* webpackMode: "eager" */ ${JSON.stringify(options.srcFile)});

  if (typeof app.startupApp === 'function') {
    await app.startupApp();
  }

  return { recorded: getRecordedSchemas(), authoredValidators, validTypes: getValidTypes() };
}
`,
    'utf8',
  );

  return entryPath;
}

export function buildExtractionBundle(
  compiler: BundlerCompiler,
  options: ChildBuildOptions,
): Promise<ChildBuildResult> {
  const bundler = getBundler(compiler);
  const scriptRules = getScriptRules(compiler);
  const outputDirectory = mkdtempSync(join(tmpdir(), 'openmrs-config-schema-'));
  const entryPath = writeEntry(outputDirectory, options);
  const shimPath = require.resolve('./framework-shim');
  const nullLoaderPath = require.resolve('./null-loader');

  const childOptions = {
    name: pluginName,
    context: compiler.options.context ?? options.root,
    mode: 'development',
    target: 'node',
    devtool: false,
    entry: entryPath,
    output: {
      path: outputDirectory,
      filename: 'extract.js',
      library: { type: 'commonjs2' },
      // Async chunks come from `getAsyncLifecycle(() => import(...))`. Loading them with `require`
      // keeps them working from disk without a browser's script loading.
      chunkLoading: 'require',
      chunkFormat: 'commonjs',
    },
    optimization: {
      minimize: false,
      splitChunks: false,
      runtimeChunk: false,
      // From the real build: this build's `mode` is 'development' only to skip minification, and
      // defaults may read `process.env.NODE_ENV`.
      nodeEnv: compiler.options.mode ?? 'production',
    },
    resolve: {
      ...(compiler.options.resolve ?? {}),
      alias: withShimAliases(compiler.options.resolve?.alias, shimPath),
    },
    module: {
      rules: [
        ...scriptRules,
        { test: /\.(css|scss|sass|less)$/, use: [{ loader: nullLoaderPath }], type: 'javascript/auto' },
        {
          test: /\.(png|jpe?g|gif|svg|webp|avif|woff2?|ttf|eot|mp[34]|webm|ogg|wav)$/,
          type: 'asset/resource',
          generator: { emit: false },
        },
      ],
    },
    // Everything else the real build adds is either irrelevant here or actively in the way: Module
    // Federation, the routes copy, type checking, the banner, the analyzer.
    plugins: getDefinePlugins(compiler),
    // Warnings from code we are not building are noise; a genuine failure comes back as an error.
    infrastructureLogging: { level: 'error' },
    stats: 'errors-only',
  };

  return new Promise((resolvePromise, rejectPromise) => {
    let childCompiler: any;
    let settled = false;

    // The directory is only the caller's to clean up once this resolves, so every failure removes
    // it; otherwise each failed watch rebuild leaks a bundle.
    const fail = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      rmSync(outputDirectory, { recursive: true, force: true });
      rejectPromise(error);
    };

    let fileDependencies: Array<string> = [];

    const succeed = () => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolvePromise({ bundlePath: resolve(outputDirectory, 'extract.js'), outputDirectory, fileDependencies });
    };

    // Awaited from `beforeCompile`, so a compiler that never calls back would silently stall the
    // whole build.
    const timer = setTimeout(
      () => fail(new Error(`Building ${options.srcFile} to read its config schema timed out after ${buildTimeout}ms.`)),
      buildTimeout,
    );

    try {
      childCompiler = bundler(childOptions, (error: Error | null, stats: any) => {
        // Real paths, since that is how the bundler reports them.
        const moduleRoot = realpathSync(options.root);
        const sourceRoot = join(moduleRoot, 'src') + sep;
        // `translations/` sits beside `src/` by convention and is loaded through `require.context`.
        const translationsRoot = join(moduleRoot, 'translations') + sep;
        const ownRoots = [sourceRoot, translationsRoot, ...frameworkRoots, realpathSync(outputDirectory) + sep];
        const modulePaths = getModulePaths(stats);
        fileDependencies = modulePaths.filter((path) => path.startsWith(sourceRoot));
        const outsideFiles = getInitialModulePaths(stats).filter(
          (path) => !ownRoots.some((root) => path.startsWith(root)) && !path.includes(`${sep}node_modules${sep}`),
        );

        const buildError =
          error ??
          (stats?.hasErrors?.() ? new Error(stats.toString({ all: false, errors: true, colors: false })) : undefined) ??
          (outsideFiles.length > 0
            ? new Error(
                `The configuration schema of ${options.srcFile} may only be built from the module's src/ and translations/ directories and ` +
                  `installed packages, but it imports:\n\n${outsideFiles.map((path) => `  ${relative(moduleRoot, path)}`).join('\n')}\n\n` +
                  `Move what the schema needs into src/.`,
              )
            : undefined);

        if (!childCompiler?.close) {
          return buildError ? fail(buildError) : succeed();
        }

        childCompiler.close((closeError: Error | null) => {
          if (buildError) {
            fail(buildError);
          } else if (closeError) {
            // Reported rather than discarded: the bundle on disk may be incomplete, and the runner
            // would fail on it with something far less obvious than this.
            fail(closeError);
          } else {
            succeed();
          }
        });
      });
    } catch (error) {
      fail(error as Error);
    }
  });
}

/**
 * Adds the framework shim to the real build's aliases. The real framework is browser code and would
 * drag in the styleguide, single-spa and Carbon; the shim answers every name and records the schemas
 * as they are declared.
 *
 * webpack also takes aliases as an array of `{ name, alias, onlyModule }`, where the first match wins.
 */
function withShimAliases(alias: unknown, shimPath: string) {
  if (Array.isArray(alias)) {
    return [
      { name: '@openmrs/esm-framework/src/internal', alias: shimPath, onlyModule: true },
      { name: '@openmrs/esm-framework', alias: shimPath, onlyModule: true },
      ...alias,
    ];
  }

  return {
    ...(alias as Record<string, unknown> | undefined),
    '@openmrs/esm-framework/src/internal$': shimPath,
    '@openmrs/esm-framework$': shimPath,
  };
}

/** The files a finished compilation built modules from, without loader queries. */
function getModulePaths(stats: any): Array<string> {
  const paths = new Set<string>();

  for (const module of stats?.compilation?.modules ?? []) {
    if (typeof module.resource === 'string') {
      paths.add(realpathOrSelf(module.resource.split('?')[0]));
    }
  }

  return [...paths];
}

/**
 * The files of the modules in the entry's initial chunks. A module reached only through `import()`,
 * such as a lazily loaded component, is not run to declare a schema.
 */
function getInitialModulePaths(stats: any): Array<string> {
  const compilation = stats?.compilation;
  const paths = new Set<string>();

  for (const chunk of compilation?.chunks ?? []) {
    if (!chunk.canBeInitial()) {
      continue;
    }

    for (const module of compilation.chunkGraph.getChunkModules(chunk)) {
      if (typeof module.resource === 'string') {
        paths.add(realpathOrSelf(module.resource.split('?')[0]));
      }
    }
  }

  return [...paths];
}

/**
 * The real path of a module's file. The bundler reports the linked path instead when the build sets
 * `resolve.symlinks: false`, which would hide a linked workspace sibling inside `node_modules`.
 */
function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The nearest directory above a file that has a `package.json`. */
function findPackageRoot(file: string): string {
  let directory = dirname(file);

  while (!existsSync(join(directory, 'package.json')) && dirname(directory) !== directory) {
    directory = dirname(directory);
  }

  return directory;
}
