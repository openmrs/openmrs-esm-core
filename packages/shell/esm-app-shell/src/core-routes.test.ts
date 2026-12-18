// @vitest-environment node
// The registry `yarn run:shell` builds for the core apps, which is the third place a registry is
// assembled besides `openmrs assemble` and `openmrs develop`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isOpenmrsRoutes } from '../../../framework/esm-globals/src/type-utils';
import { renderShell } from '../tools/index-html';

const require = createRequire(import.meta.url);
const configPath = resolve(__dirname, '..', 'rspack.config.js');
const appsDirs: Array<string> = [];
const previousAppsDir = process.env.OMRS_ESM_CORE_APPS_DIR;

afterEach(() => {
  appsDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  process.env.OMRS_ESM_CORE_APPS_DIR = previousAppsDir;
});

/** The core-app registry the dev config builds for one app with the given build output. */
function coreRoutesFor(routesJson: object, schemaJson: object) {
  const appsDir = mkdtempSync(join(tmpdir(), 'shell-core-routes-'));
  appsDirs.push(appsDir);
  const appDir = join(appsDir, 'esm-foo-app');
  mkdirSync(join(appDir, 'dist'), { recursive: true });
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: '@openmrs/esm-foo-app', browser: 'dist/foo.js' }));
  writeFileSync(join(appDir, 'dist', 'foo.js'), '');
  writeFileSync(join(appDir, 'dist', 'routes.json'), JSON.stringify(routesJson));
  writeFileSync(join(appDir, 'dist', 'config-schema.json'), JSON.stringify(schemaJson));

  process.env.OMRS_ESM_CORE_APPS_DIR = appsDir;
  delete require.cache[configPath];
  const config = require(configPath)({}, { mode: 'development' });
  const plugin = config.plugins.find((candidate: any) => candidate?.constructor?.name === 'ShellHtmlPlugin');

  return plugin.options.shellOptions.coreRoutes;
}

describe('the core-app registry', () => {
  const schema = { configurationSchema: { greeting: { _type: 'String', _default: 'hi' } } };

  it('carries the schema from config-schema.json', () => {
    const coreRoutes = coreRoutesFor({ pages: [] }, schema);

    expect(coreRoutes['@openmrs/esm-foo-app'].configurationSchema).toEqual(schema.configurationSchema);
    expect(isOpenmrsRoutes({ routes: coreRoutes })).toBe(true);
  });

  it('ignores schema keys in routes.json, which would otherwise reach the registry unchecked', () => {
    const coreRoutes = coreRoutesFor(
      { pages: [], extensionConfigurationSchemas: { 'foo-ext': 'not a schema' } },
      schema,
    );

    expect(coreRoutes['@openmrs/esm-foo-app']).not.toHaveProperty('extensionConfigurationSchemas');
    expect(isOpenmrsRoutes({ routes: coreRoutes })).toBe(true);
  });

  it('stays one script element when a schema description mentions </script>', () => {
    const coreRoutes = {
      '@openmrs/esm-foo-app': {
        pages: [],
        configurationSchema: {
          snippet: { _type: 'String', _default: '', _description: 'Inserted as <script>...</script> into the page.' },
        },
      },
    };
    const { indexHtml } = renderShell(
      { coreRoutes, routes: { type: 'url', value: '/routes.registry.json' } },
      { scripts: [], stylesheets: [], preloads: [], icons: [] },
    );
    const inline = /<script type="openmrs-routes">([\s\S]*?)<\/script>/.exec(indexHtml)![1];

    expect(JSON.parse(inline)).toEqual({ routes: coreRoutes });
  });

  it('keeps an inline routes registry one script element when a schema description mentions </script>', () => {
    // What `openmrs build --routes <file>` embeds, from a registry `openmrs assemble` wrote.
    const registry = {
      routes: {
        '@openmrs/esm-foo-app': {
          pages: [],
          configurationSchema: {
            snippet: { _type: 'String', _default: '', _description: 'Inserted as <script>...</script> into the page.' },
          },
        },
      },
    };
    const { indexHtml } = renderShell(
      { routes: { type: 'inline', value: JSON.stringify(registry) } },
      { scripts: [], stylesheets: [], preloads: [], icons: [] },
    );
    const inline = /<script type="openmrs-routes">([\s\S]*?)<\/script>/.exec(indexHtml)![1];

    expect(JSON.parse(inline)).toEqual(registry);
  });
});
