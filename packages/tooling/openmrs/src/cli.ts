#!/usr/bin/env node

import yargs, { type Argv } from 'yargs';
import { fork } from 'child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getAvailablePort,
  getImportmapAndRoutes,
  isPortAvailable,
  logFail,
  mergeImportmapAndRoutes,
  proxyImportmapAndRoutes,
  resolvePackages,
  runProject,
  trimEnd,
} from './utils';

import type * as commands from './commands';

const runner = resolve(import.meta.dirname, `runner.js`);

type Commands = typeof commands;
type CommandNames = keyof Commands;

function runCommand<T extends CommandNames>(type: T, args: Parameters<Commands[T]>[0]) {
  const ps = fork(runner, [], { cwd: process.cwd() });

  ps.send({
    type,
    args,
  });

  ps.on('exit', (code) => process.exit(code || 0));
}

export function buildCli(y: Argv) {
  y.command(
    'develop',
    'Starts a new frontend module development session with the OpenMRS app shell.',
    (argv) =>
      argv
        .option('port', {
          describe: 'The port where the dev server should run. Defaults to 8080, or the next available port.',
          type: 'number',
        })
        .option('host', {
          default: 'localhost',
          describe: 'The host name or IP for the server to use.',
          type: 'string',
        })
        .option('backend', {
          default: 'https://dev3.openmrs.org',
          describe: 'The backend to proxy API requests to.',
          type: 'string',
          coerce: (arg) => (arg.endsWith('/') ? arg.slice(0, -1) : arg),
        })
        .option('add-cookie', {
          default: '',
          describe: 'Additional cookies to provide when proxying.',
          type: 'string',
        })
        .option('spa-path', {
          default: '/openmrs/spa/',
          describe: 'The path of the application on the target server.',
          type: 'string',
        })
        .option('api-url', {
          default: '/openmrs/',
          describe: 'The URL of the API. Can be a path if the API is on the same target server.',
          type: 'string',
        })
        .option('open', {
          default: true,
          describe: 'Immediately opens the SPA page URL in the browser.',
          type: 'boolean',
        })
        .option('config-url', {
          default: [],
          describe: 'The URL to a valid frontend configuration. Can be used multiple times.',
          type: 'array',
          string: true,
        })
        .option('config-file', {
          default: [],
          describe: 'The path to a frontend configuration file. Can be used multiple times.',
          type: 'array',
          string: true,
        })
        .option('sources', {
          describe:
            'Runs the projects from the provided source directories. Can be used multiple times. Defaults to the current directory if neither --sources nor --packages is specified.',
          type: 'array',
          string: true,
        })
        .option('packages', {
          default: [],
          describe:
            'Runs the projects by package name, resolved from the current workspace. Can be used multiple times.',
          type: 'array',
          string: true,
        })
        .option('shared-dependencies', {
          default: [],
          describe: 'The additional shared dependencies besides the ones from the app shell.',
          type: 'array',
        })
        .option('importmap', {
          default: 'importmap.json',
          describe:
            'The import map to use. Can be a path to a valid import map to be taken literally, an URL, or a fixed JSON object.',
          type: 'string',
        })
        .option('routes', {
          default: 'routes.registry.json',
          describe:
            'The routes.registry.json file to use. Can be a path to a valid routes registry to be taken literally, an URL, or a fixed JSON object.',
          type: 'string',
        })
        .option('use-rspack', {
          default: undefined,
          describe:
            "Set this flag to force the CLI to attempt to use the Rspack Dev Server. Note that this will fail if the project you are using it in doesn't use Rspack.",
          type: 'boolean',
        }),
    async (args) => {
      let port: number;
      if (args.port === undefined) {
        port = await getAvailablePort(8080);
      } else {
        // handle case where user has specified a port to run on
        if (!(await isPortAvailable(args.port))) {
          console.error(`Error: Port ${args.port} is already in use. Please choose a different port.`);
          process.exit(1);
        }
        port = args.port;
      }

      let resolvedFromPackages: string[] = [];
      if (args.packages.length > 0) {
        try {
          resolvedFromPackages = await resolvePackages(args.packages);
        } catch (e) {
          logFail((e as Error).message);
          process.exit(1);
        }
      }

      const explicitSources = args.sources ?? [];
      const combined = [...explicitSources, ...resolvedFromPackages];

      // De-duplicate by resolved absolute path
      const seen = new Set<string>();
      const deduplicated = combined.filter((s) => {
        const abs = resolve(s);
        if (seen.has(abs)) return false;
        seen.add(abs);
        return true;
      });

      const sources = deduplicated.length > 0 ? deduplicated : ['.'];

      runCommand('runDevelop', {
        configUrls: args['config-url'],
        configFiles: args['config-file'],
        ...args,
        port,
        ...proxyImportmapAndRoutes(
          await mergeImportmapAndRoutes(
            await getImportmapAndRoutes(args.importmap, args.routes, port),
            await runProject(port, sources, args['use-rspack']),
            args.backend,
            args.spaPath,
          ),
          args.backend,
          args.spaPath,
        ),
      });
    },
  );

  y.command(
    'build',
    'Builds a new app shell.',
    (argv) =>
      argv
        .option('target', {
          default: 'dist',
          describe: 'The target directory where the build artifacts will be stored.',
          type: 'string',
          coerce: (arg) => resolve(process.cwd(), arg),
        })
        .option('registry', {
          alias: 'reg',
          default: 'https://registry.npmjs.org/',
          describe: 'The NPM registry used for getting the packages.',
          type: 'string',
        })
        .option('fresh', {
          default: false,
          describe: 'Whether to clear the output directory before running the build.',
          type: 'boolean',
        })
        .option('build-config', {
          describe: 'Path to the SPA build config JSON',
          type: 'string',
          coerce: (arg) => resolve(process.cwd(), arg),
        })
        .option('spa-path', {
          default: '/openmrs/spa/',
          describe: 'The path of the application on the target server.',
          type: 'string',
        })
        .option('page-title', {
          default: 'OpenMRS',
          describe: 'The title of the web app usually displayed in the browser tab.',
          type: 'string',
        })
        .option('favicon', {
          describe:
            'The favicon to use. Can be a path to a local file, which is copied into the build directory, or a URL. Defaults to favicon.ico under the spa-path.',
          type: 'string',
          coerce: (arg: string) => {
            const path = resolve(process.cwd(), arg);
            return !/^https?:\/\//.test(arg) && existsSync(path) && statSync(path).isFile() ? path : arg;
          },
        })
        .option('api-url', {
          default: '/openmrs/',
          describe: 'The URL of the API. Can be a path if the API is on the same target server.',
          type: 'string',
        })
        .option('config-url', {
          default: [],
          describe:
            'The URL to a frontend configuration. Can be used multiple times. Resolved by the client during initialization.',
          type: 'array',
          string: true,
        })
        .option('config-path', {
          default: [],
          describe:
            'The path to a frontend configuration file. Can be used multiple times. The file is copied directly into the build directory.',
          type: 'array',
          coerce: (arg: Array<string>) => arg.map((p) => resolve(process.cwd(), p)),
        })
        .option('importmap', {
          default: undefined,
          describe:
            'The import map to use. Can be a path to an import map to be taken literally, an URL, or a fixed JSON object.',
          type: 'string',
        })
        .option('routes', {
          default: undefined,
          describe:
            'The routes registry to use. Can be a path to an routes registry to be taken literally, an URL, or a fixed JSON object.',
          type: 'string',
        })
        .option('default-locale', {
          default: '',
          describe:
            "The locale to use as a default for this build of the app shell. Should be a value that's valid to use in an HTML lang attribute, e.g., en or en_GB.",
          type: 'string',
        })
        .option('env', {
          default: 'production',
          describe: 'The environment to build for. e.g., development, production.',
          type: 'string',
        })
        .option('asset', {
          default: [],
          describe:
            "The path to CSS or JS assets to copy into 'assets/' in the build directory, and include as <link> and <script> tags in the generated HTML. Can be used multiple times.",
          type: 'array',
          coerce: (arg: Array<string>) => arg.map((p) => resolve(process.cwd(), p)),
        })
        .option('compress', {
          default: true,
          describe:
            'Whether to emit precompressed siblings (e.g. main.js.gz, main.js.br) for compressible assets, so that a web server can serve them without compressing on every request. Turning this off also skips removing precompressed files whose source no longer exists.',
          type: 'boolean',
        })
        .option('compress-gzip', {
          default: true,
          describe: 'Whether the precompressed siblings include gzip (.gz) output.',
          type: 'boolean',
        })
        .option('compress-brotli', {
          default: true,
          describe: 'Whether the precompressed siblings include brotli (.br) output.',
          type: 'boolean',
        }),
    async (args) =>
      runCommand('runBuild', {
        ...args,
        configUrls: args['config-url'],
        configPaths: args['config-path'],
        assets: args['asset'],
      }),
  );

  y.command(
    'assemble',
    'Assembles an import map incl. all required resources.',
    (argv) =>
      argv
        .option('target', {
          default: 'dist',
          description: 'The target directory where the gathered artifacts will be stored.',
          type: 'string',
          coerce: (arg) => resolve(process.cwd(), arg),
        })
        .option('registry', {
          alias: 'reg',
          default: '',
          description: 'The NPM registry used for getting the packages.',
          type: 'string',
          coerce: (arg) => trimEnd(arg, '/'),
        })
        .option('config', {
          default: ['spa-build-config.json'],
          description: 'Path to a SPA assemble config JSON.',
          type: 'array',
          coerce: (arg: Array<string>) => arg.map((p) => resolve(process.cwd(), p)),
        })
        .option('config-file', {
          default: [],
          describe:
            'Reference to a frontend configuration file. Can be used multiple times. Configurations are merged in the order specified into openmrs-config.json.',
          type: 'array',
          coerce: (arg: Array<string>) => arg.map((p) => resolve(process.cwd(), p)),
        })
        .option('hash-files', {
          default: false,
          alias: ['hasn', 'hash-importmap'],
          description:
            'Determines whether to include a content-specific hash for the generated JSON files. This is useful if you want to be able to cache those files.',
          type: 'boolean',
        })
        .option('fresh', {
          default: false,
          description: 'Determines if the output directory should be cleaned before the run.',
          type: 'boolean',
        })
        .option('manifest', {
          default: false,
          description: 'Whether to output a manifest',
          type: 'boolean',
        })
        .option('build-routes', {
          default: true,
          description: 'Whether to compile all module routes.json into a master routes.json',
          type: 'boolean',
        })
        .option('application-version', {
          default: undefined,
          description:
            'The overall application version to record as the top-level `version` in the routes registry. Exposed at runtime as `window.applicationVersion`. If omitted, the version is not set.',
          type: 'string',
        })
        .option('ensure-entrypoints', {
          default: true,
          description:
            'Whether to fail the assemble run if a frontend module is missing its routes.json or the code entrypoint referenced from the import map. Use --no-ensure-entrypoints to downgrade these to warnings.',
          type: 'boolean',
        })
        .option('strict-schemas', {
          default: false,
          description:
            "Whether to fail the assemble run if a frontend module's config-schema.json cannot be read, or if two frontend modules define a configuration schema for the same extension name. By default these are warnings and the first schema for an extension name wins.",
          type: 'boolean',
        })
        .option('mode', {
          choices: ['config', 'survey'],
          default: 'survey',
          description:
            'The source of the frontend modules to assemble. `config` uses a configuration file specified via `--config`. `survey` starts an interactive command-line survey.',
          type: 'string',
        }),
    (args) =>
      runCommand('runAssemble', {
        ...args,
        configFiles: args['config-file'],
        applicationVersion: args['application-version'],
      }),
  );

  y.command(
    ['start', '$0'],
    'Starts the app shell using the provided configuration. This uses express for serving static files with some proxy middleware.',
    (argv) =>
      argv
        .number('port')
        .default('port', 8080)
        .describe('port', 'The port where the dev server should run.')
        .string('host')
        .default('host', 'localhost')
        .describe('host', 'The host name or IP for the server to use.')
        .string('backend')
        .default('backend', 'https://dev3.openmrs.org/')
        .describe('backend', 'The backend to proxy API requests to.')
        .string('add-cookie')
        .default('add-cookie', '')
        .describe('add-cookie', 'Additional cookies to provide when proxying.')
        .boolean('open')
        .default('open', false)
        .describe('open', 'Immediately opens the SPA page URL in the browser.'),
    (args) =>
      runCommand('runStart', {
        ...args,
      }),
  );

  return y
    .epilog(
      '`build --build-config` and `assemble --config` read JSON config files. Distributions usually keep these as ' +
        '`spa-build-config.json` and `spa-assemble-config.json`. `assemble` reads `spa-build-config.json` by default, so ' +
        'one file with both sets of keys also works. The keys used by `build` are:\n' +
        '  `apiUrl`, `spaPath`, `configPaths`, `configUrls`, `assets`, `importmap`, `routes`, `pageTitle`, ' +
        '`favicon`, `defaultLocale`, `env`, `compress`, `compressGzip`, and `compressBrotli`;\n' +
        'each of which is equivalent to the corresponding command line argument (see `openmrs build --help`). ' +
        '`configPaths`, `configUrls` and `assets` are JSON arrays. Keys in the config file take precedence over ' +
        'the corresponding command line flags, except for `importmap`, `routes`, `defaultLocale` and `assets`, ' +
        'where a flag that is passed wins.\n' +
        'The keys used by `assemble` are:\n' +
        '  frontendModules  \tAn object which specifies which frontend modules to include. It should have package names ' +
        'for keys and versions for values.\n' +
        '  frontendModuleExcludes  \tPackage names to leave out. Used to remove modules added by an earlier config file ' +
        'when `--config` is given more than once.\n' +
        '  publicUrl  \tThe URL at which the frontend modules will be made available. Can be a full URL, like a CDN. ' +
        'Defaults to `.`, which the app shell loads from under the SPA path.\n\n' +
        'For more information visit https://github.com/openmrs/openmrs-esm-core/tree/main/packages/tooling/openmrs#readme.',
    )
    .help()
    .demandCommand()
    .strict();
}

// In ESM, the yargs default export is a factory function, not a pre-invoked Argv instance.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
buildCli(yargs(process.argv.slice(2))).argv;
