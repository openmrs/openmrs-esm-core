import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildExtractionBundle, describeDefinitions, describeResolve, type BundlerCompiler } from './child-build';
import { buildValidatorsModule } from './generate-validators';
import { getConfigSchemaPaths } from './paths';
import { clearStripPlan, setStripPlan } from './strip-loader';
import { setValidatorsSource, writeValidatorsPlaceholder } from './validators-loader';
import type { RunnerResponse } from './runner';
import type { ConfigSchemaArtifact, SerializeResult, TransposedValidator } from './types';

export { getConfigSchemaPaths, type ConfigSchemaPaths } from './paths';
export { serializeArtifact } from './serialize';
export * from './types';

const pluginName = 'OpenmrsConfigSchemaPlugin';

/** FAT dates files to two seconds, the coarsest of the file systems a module might be built on. */
const coarsestTimestampResolution = 2000;

/** The artifact's name in the module's output, alongside `routes.json`. */
export const configSchemaFileName = 'config-schema.json';
const routesFileName = 'routes.json';

/**
 * This package's version, part of the cache key. A plugin that cannot read its own manifest still
 * builds, but stops trusting its cache.
 */
function pluginVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return String(require('../package.json').version);
  } catch {
    // Unique per call, so the cache always misses: re-extracting on every build beats shipping an
    // artifact from an older serializer.
    return `unknown-${Date.now()}`;
  }
}

export interface ConfigSchemaPluginOptions {
  /** The module's package name, which is the module the schema applies to. */
  moduleName: string;
  /** The module's package root. */
  root: string;
  /** The module's entry point, as computed from `package.json`. */
  srcFile: string;
  /**
   * How long to let a module's `startupApp()` run before giving up, in milliseconds. Defaults to
   * 60 seconds. Building the module has its own, longer timeout.
   */
  timeout?: number;
}

interface CacheEntry {
  key: string;
  artifact: ConfigSchemaArtifact;
  transposedValidators: Array<TransposedValidator>;
  referencesAuthoredDefault: boolean;
  declaredModuleNames: Array<string>;
  /** The module's files under `src/` extraction read, to be watched by the real build. */
  fileDependencies: Array<string>;
  warnings: Array<string>;
}

/**
 * Emits a module's `config-schema.json` next to its `routes.json`, by running the module's
 * `startupApp()` and recording the schemas it declares, including its extensions' schemas.
 *
 * The module is executed rather than read statically because real schemas are assembled from
 * imported constants, spreads and sub-schemas.
 *
 * Extraction runs before the main compilation, which resolves the `./config-validators` entry
 * point this plugin generates.
 */
export class ConfigSchemaPlugin {
  constructor(private readonly options: ConfigSchemaPluginOptions) {}

  apply(compiler: BundlerCompiler & Record<string, any>) {
    const paths = getConfigSchemaPaths(this.options.root);
    const cacheDirectory = join(this.options.root, 'node_modules', '.cache', 'openmrs');
    const cachePath = join(cacheDirectory, 'config-schema.cache.json');
    const artifactPath = join(cacheDirectory, configSchemaFileName);

    let result: CacheEntry | undefined;
    let failure: Error | undefined;
    let validatorsPlaceholders = [paths.generatedValidators];
    // Kept across a failed extraction, so that fixing the file that broke it starts a rebuild.
    let fileDependencies: Array<string> = [];

    // The bundler reports the entry by its real path unless `resolve.symlinks` is off, so both are matched.
    const entryPaths = [...new Set([this.options.srcFile, realpathOrSelf(this.options.srcFile)])];
    this.addStripLoader(compiler, entryPaths);

    if (!paths.handWrittenSchema) {
      writeValidatorsPlaceholder(paths.generatedValidators);
      // Matched by both paths, as the entry is.
      validatorsPlaceholders = [...new Set([paths.generatedValidators, realpathSync(paths.generatedValidators)])];
      this.addValidatorsLoader(compiler, validatorsPlaceholders);
    }

    const extractSchema = async () => {
      result = undefined;
      failure = undefined;
      entryPaths.forEach(clearStripPlan);

      // Looked up again on every build, so that a watch build sees a `src/config-validators.*`
      // created or removed since it started.
      const currentPaths = { ...paths, authoredValidators: getConfigSchemaPaths(this.options.root).authoredValidators };

      try {
        result = await this.extract(compiler, currentPaths, cachePath);
        fileDependencies = result.fileDependencies;

        writeArtifactFile(artifactPath, result.artifact);

        // Only now is it known what the registry will carry, and so which of the module's own
        // declarations have become redundant.
        const plan = {
          moduleName: this.options.moduleName,
          declaredModuleNames: result.declaredModuleNames,
          extensionNames: Object.keys(result.artifact.extensionConfigurationSchemas ?? {}),
        };
        entryPaths.forEach((entryPath) => setStripPlan(entryPath, plan));

        const validatorsSource = buildValidatorsModule({
          authoredValidatorsFile: currentPaths.authoredValidators,
          reexportAuthoredDefault: result.referencesAuthoredDefault,
          transposed: result.transposedValidators,
        });
        validatorsPlaceholders.forEach((placeholder) => setValidatorsSource(placeholder, validatorsSource));
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));

        // Drops any validators an earlier extraction lifted, which may no longer be in the module.
        const validatorsSource = buildValidatorsModule({
          authoredValidatorsFile: currentPaths.authoredValidators,
          transposed: [],
        });
        validatorsPlaceholders.forEach((placeholder) => setValidatorsSource(placeholder, validatorsSource));
      }
    };

    // `run` and `watchRun` rather than `beforeCompile`, which child compilers copy, so that a plugin
    // running one (html-webpack-plugin does) does not extract a second time partway through the build.
    compiler.hooks.run.tapPromise(pluginName, extractSchema);
    compiler.hooks.watchRun.tapPromise(pluginName, extractSchema);

    compiler.hooks.thisCompilation.tap(pluginName, (compilation: any) => {
      const { Compilation, sources } = (compiler.rspack ?? compiler.webpack) as any;

      for (const path of fileDependencies) {
        compilation.fileDependencies.add(path);
      }

      compilation.hooks.processAssets.tap(
        { name: pluginName, stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          if (failure) {
            compilation.errors.push(
              new Error(
                `${pluginName} could not read the configuration schema for ${this.options.moduleName}:\n\n${failure.message}`,
              ),
            );
            return;
          }

          if (!result) {
            return;
          }

          for (const warning of result.warnings) {
            compilation.warnings.push(new Error(`${this.options.moduleName}: ${warning}`));
          }

          const { configurationSchema, extensionConfigurationSchemas } = result.artifact;

          // A module with no configuration is ordinary; it simply has no artifact to ship.
          if (!configurationSchema && !extensionConfigurationSchemas) {
            return;
          }

          compilation.emitAsset(configSchemaFileName, new sources.RawSource(JSON.stringify(result.artifact)));
        },
      );

      // An import-map override replaces the module's whole registry entry with the routes.json its dev
      // server serves, and the module no longer declares its schemas itself, so that file carries them.
      if (compiler.options.mode === 'development') {
        compilation.hooks.processAssets.tap(
          { name: pluginName, stage: Compilation.PROCESS_ASSETS_STAGE_DERIVED },
          () => {
            const routes = compilation.getAsset(routesFileName);
            const { configurationSchema, extensionConfigurationSchemas } = result?.artifact ?? {};

            if (!routes || (!configurationSchema && !extensionConfigurationSchemas)) {
              return;
            }

            let parsed: unknown;

            try {
              parsed = JSON.parse(routes.source.source().toString());
            } catch {
              // Not this plugin's file to report on.
              return;
            }

            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              return;
            }

            compilation.updateAsset(
              routesFileName,
              new sources.RawSource(
                JSON.stringify({ ...(parsed as object), configurationSchema, extensionConfigurationSchemas }),
              ),
            );
          },
        );
      }
    });
  }

  /**
   * Rewrites the module's entry point as it is read.
   *
   * Matched by `resource` rather than `test`, so that it touches only the entry point and is not
   * copied into the extraction build by `getScriptRules`, where it would strip the declarations
   * that build records.
   */
  private addStripLoader(compiler: BundlerCompiler & Record<string, any>, entryPaths: Array<string>) {
    const module = (compiler.options.module ??= {});
    const rules = (module.rules ??= []);

    rules.push({
      resource: entryPaths,
      // Runs before the module is compiled, so it sees the source as written.
      enforce: 'pre',
      use: [{ loader: require.resolve('./strip-loader') }],
    });
  }

  private addValidatorsLoader(compiler: BundlerCompiler & Record<string, any>, placeholderPaths: Array<string>) {
    const module = (compiler.options.module ??= {});
    const rules = (module.rules ??= []);

    rules.push({
      resource: placeholderPaths,
      enforce: 'pre',
      use: [{ loader: require.resolve('./validators-loader') }],
    });
  }

  private async extract(
    compiler: BundlerCompiler & Record<string, any>,
    paths: ReturnType<typeof getConfigSchemaPaths>,
    cachePath: string,
  ): Promise<CacheEntry> {
    // The bundler configs copy a hand-written schema instead of using this plugin. This guards
    // against constructing the plugin directly and extracting over an authored schema.
    if (paths.handWrittenSchema) {
      return {
        key: 'hand-written',
        artifact: {},
        transposedValidators: [],
        referencesAuthoredDefault: false,
        declaredModuleNames: [],
        fileDependencies: [],
        warnings: [],
      };
    }

    const key = hashSources(
      this.options.root,
      this.options.srcFile,
      this.options.moduleName,
      compiler.options.mode ?? 'production',
      describeDefinitions(compiler),
      describeResolve(compiler),
    );
    const cached = readCache(cachePath);

    if (cached && cached.key === key) {
      return cached;
    }

    const extractionStartedAt = Date.now();
    const build = await buildExtractionBundle(compiler, {
      root: this.options.root,
      srcFile: this.options.srcFile,
      authoredValidatorsFile: paths.authoredValidators,
    });

    let serialized: SerializeResult;

    try {
      serialized = await this.run(build.bundlePath);
    } finally {
      // A watch build extracts again on every save, and each bundle is an unminified copy of the
      // whole module. Removed only once the runner has let go of it.
      rmSync(build.outputDirectory, { recursive: true, force: true });
    }

    if (serialized.errors.length > 0) {
      throw new Error(serialized.errors.join('\n\n'));
    }

    const entry: CacheEntry = {
      key,
      artifact: serialized.artifact,
      transposedValidators: serialized.transposedValidators,
      referencesAuthoredDefault: serialized.referencesAuthoredDefault,
      declaredModuleNames: serialized.declaredModuleNames,
      fileDependencies: build.fileDependencies,
      warnings: serialized.warnings,
    };

    // A file saved while extraction ran may have been read before or after the save, and the key, taken
    // before extraction, still matches it if the save kept its size and the file system dated it to the
    // same second or two. One dated later than now has a skewed clock, not a new save.
    const extractionFinishedAt = Date.now();
    const changedDuringExtraction = build.fileDependencies.some((path) => {
      const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
      return (
        modified === undefined ||
        (modified >= extractionStartedAt - coarsestTimestampResolution && modified <= extractionFinishedAt)
      );
    });

    if (!changedDuringExtraction) {
      writeCache(cachePath, entry);
    }

    return entry;
  }

  private run(bundlePath: string): Promise<SerializeResult> {
    const runnerPath = require.resolve('./runner');
    const timeout = this.options.timeout ?? 60_000;

    return new Promise((resolvePromise, rejectPromise) => {
      const child = fork(runnerPath, { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let output = '';
      let settled = false;

      const settle = (settleWith: () => void) => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timer);
        child.kill();
        settleWith();
      };

      const timer = setTimeout(() => {
        settle(() =>
          rejectPromise(
            new Error(
              `Running ${this.options.moduleName}'s startupApp() timed out after ${timeout}ms. ` +
                `Module-scope code that waits on the network or the DOM will do this.` +
                (output ? `\n\n${output}` : ''),
            ),
          ),
        );
      }, timeout);

      // Both pipes must be drained, or a module-scope `console.log` can fill the OS buffer and block
      // the child forever. The output is kept to make failures diagnosable.
      const collect = (chunk: unknown) => {
        output += String(chunk);
      };

      child.stdout?.on('data', collect);
      child.stderr?.on('data', collect);

      child.on('message', (response: RunnerResponse) => {
        if (response.ok) {
          settle(() => resolvePromise(response.result));
        } else {
          settle(() => rejectPromise(new Error(response.error)));
        }
      });

      child.on('error', (error) => settle(() => rejectPromise(error)));

      child.on('exit', (code) => {
        settle(() =>
          rejectPromise(
            new Error(
              `Running ${this.options.moduleName}'s startupApp() exited with code ${code} before reporting a schema.` +
                (output ? `\n\n${output}` : ''),
            ),
          ),
        );
      });

      child.send({ bundlePath, moduleName: this.options.moduleName });
    });
  }
}

/**
 * The cache key for a module's extracted schema.
 *
 * Hashes file sizes and modification times rather than contents, since this runs on every build.
 * Changes inside the module's `node_modules` are not seen, so a schema built from a library's
 * constants needs the cache cleared.
 */
function hashSources(
  root: string,
  srcFile: string,
  moduleName: string,
  mode: string,
  definitions: string,
  resolveOptions: string,
): string {
  const hash = createHash('sha256');
  const sourceRoot = resolve(root, 'src');

  // The cache outlives `yarn install`, and an artifact from an older serializer looks well-formed.
  hash.update(`plugin:${pluginVersion()}\n`);

  // Another entry point in the same `src/` declares other schemas.
  hash.update(`entry:${resolve(srcFile)}\n`);

  // Schemas declared under any other name are left out, so renaming the package must miss.
  hash.update(`module:${moduleName}\n`);

  // Defaults may read `process.env.NODE_ENV`, so without this a `yarn start` followed by a
  // `yarn build` would ship the development value.
  hash.update(`mode:${mode}\n`);

  // Defaults may also read anything else the build defines.
  hash.update(`definitions:${definitions}\n`);

  hash.update(`resolve:${resolveOptions}\n`);

  const walk = (directory: string) => {
    let entries: Array<string>;

    try {
      entries = readdirSync(directory).sort();
    } catch {
      return;
    }

    for (const entry of entries) {
      const path = join(directory, entry);
      let stats: ReturnType<typeof statSync>;

      try {
        stats = statSync(path);
      } catch {
        // Removed since it was listed, e.g. an editor's temp file, so it cannot affect the schema.
        continue;
      }

      if (stats.isDirectory()) {
        walk(path);
      } else {
        hash.update(`${path}:${stats.size}:${stats.mtimeMs}\n`);
      }
    }
  };

  walk(sourceRoot);

  return hash.digest('hex');
}

/**
 * Reads a cached entry, treating anything malformed as a miss. The plugin version in the key
 * catches shape changes between releases; this catches them in a working tree, where the version
 * does not move.
 */
function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function readCache(cachePath: string): CacheEntry | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
  } catch {
    return undefined;
  }

  const entry = parsed as Partial<CacheEntry>;

  const looksRight =
    Boolean(entry) &&
    typeof entry === 'object' &&
    typeof entry.key === 'string' &&
    Boolean(entry.artifact) &&
    Array.isArray(entry.transposedValidators) &&
    typeof entry.referencesAuthoredDefault === 'boolean' &&
    Array.isArray(entry.declaredModuleNames) &&
    Array.isArray(entry.fileDependencies) &&
    Array.isArray(entry.warnings);

  return looksRight ? (entry as CacheEntry) : undefined;
}

function writeCache(cachePath: string, entry: CacheEntry): void {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(entry), 'utf8');
  } catch {
    // A cache that cannot be written is not worth failing a build over.
  }
}

/**
 * Writes the artifact to disk as well as into the build output, because `openmrs develop` reads it
 * from each module's directory and a dev server keeps its output in memory.
 *
 * A module with nothing to declare gets an empty file, so a schema that was removed stops being
 * served.
 */
function writeArtifactFile(artifactPath: string, artifact: ConfigSchemaArtifact): void {
  try {
    mkdirSync(dirname(artifactPath), { recursive: true });
    writeFileSync(artifactPath, JSON.stringify(artifact), 'utf8');
  } catch {
    // As with the cache: useful when it works, never a reason to fail a build.
  }
}
