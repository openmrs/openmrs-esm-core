import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { basename, resolve } from 'node:path';
import { type Stats, readFileSync, unwatchFile, watchFile } from 'node:fs';
import {
  type ImportmapDeclaration,
  type RoutesDeclaration,
  type WatchedApp,
  loadShell,
  logInfo,
  logWarn,
  removeTrailingSlash,
} from '../utils';
import { getAppRoutes } from '../utils/dependencies';

export interface DevelopArgs {
  port: number;
  host: string;
  backend: string;
  open: boolean;
  importmap: ImportmapDeclaration;
  routes: RoutesDeclaration;
  watchedApps: Record<string, WatchedApp>;
  spaPath: string;
  apiUrl: string;
  configUrls: Array<string>;
  configFiles: Array<string>;
  addCookie: string;
}

export async function runDevelop(args: DevelopArgs, signal?: AbortSignal) {
  const { backend, host, port, open, importmap, routes, watchedApps, configUrls, configFiles, addCookie } = args;
  const apiUrl = removeTrailingSlash(args.apiUrl);
  const spaPath = removeTrailingSlash(args.spaPath);
  const app = express();

  const localConfigUrlPrefix = '__local_config__';
  const localConfigUrls = configFiles.map((path) => `${spaPath}/${localConfigUrlPrefix}/${basename(path)}`);

  const shell = loadShell();
  const source = shell.dist;
  // `render()` treats empty paths as unset, so the root is passed as `/`.
  const { indexHtml: indexContent, manifest } = shell.render({
    apiUrl: apiUrl || '/',
    spaPath: spaPath || '/',
    env: 'development',
    configUrls: [...configUrls, ...localConfigUrls],
  });

  const pageUrl = `http://${host}:${port}${spaPath}`;

  // Set up routes. Note that different middlewares have different rules
  // about route precedence.
  //
  // HPM/createProxyMiddleware always takes top precedence, so we must
  // explicitly exclude routes that we want to use other handlers for.
  //
  // express.static respects normal route declaration order.

  // Route for custom `importmap.json` goes above static assets
  if (importmap.type === 'inline') {
    app.get(`${spaPath}/importmap.json`, (_, res) => {
      res.contentType('application/json').send(importmap.value);
    });
  }

  if (routes.type === 'inline') {
    let stringifiedRoutes = routes.value;
    if (watchedApps && !!Object.keys(watchedApps).length) {
      logInfo(`Watching routes and configuration schemas for ${Object.keys(watchedApps).join(', ')}`);

      // Polled rather than watched with OS events, because a schema file may not exist yet: the
      // plugin writes it only once extraction first succeeds, and a polled path reports its creation.
      for (const [appName, app] of Object.entries(watchedApps)) {
        for (const path of app.paths) {
          const onChange = (current: Stats, previous: Stats) => {
            if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) {
              return;
            }

            // Rebuilt from every file, since reading back only the changed one would drop the others.
            const jsonRoutes = JSON.parse(stringifiedRoutes);
            jsonRoutes.routes[appName] = getAppRoutes(app.sourceDirectory, app.project);
            stringifiedRoutes = JSON.stringify(jsonRoutes);
            logInfo(`Updated routes for ${appName}`);
          };

          watchFile(path, { interval: 500 }, onChange);
          signal?.addEventListener('abort', () => unwatchFile(path, onChange));
        }
      }
    }

    app.get(`${spaPath}/routes.registry.json`, (_, res) => {
      res.contentType('application/json').send(stringifiedRoutes);
    });
  }

  configFiles.forEach((file, i) => {
    const url = localConfigUrls[i];
    app.get(url, (_, res) => {
      res.contentType('application/json').send(readFileSync(resolve(process.cwd(), file)));
    });
  });

  // Escape the spaPath so it can be safely used in a regex
  const escapedSpaPath = spaPath.replace(/[|\\{}()[\]^$+*?.]/g, String.raw`\$&`).replace(/-/g, String.raw`\x2d`);

  // Return our custom `index.html` for all requests beginning with spaPath
  // and not ending in `.js`, `.woff`, `.woff2`, `.json`, or any two- or three-character
  // extension.
  const indexHtmlPathMatcher = new RegExp(String.raw`${escapedSpaPath}\/(?!.*\.(js|woff2?|json|.{2,3}$)).*$`);

  // Routes for the rendered `index.html` and web app manifest go above static assets
  app.get(indexHtmlPathMatcher, (_, res) => res.contentType('text/html').send(indexContent));
  app.get(`${spaPath}/${manifest.fileName}`, (_, res) => res.contentType('application/json').send(manifest.content));

  // Return static assets for any request for which we have one, except importmap.json and index.html
  app.use(spaPath, express.static(source, { index: false }));

  // Proxy requests beginning with `apiUrl` but which should not serve `index.html`.
  // This may include the JS bundles when using an import map that refers to
  // JS bundles located at the same domain as `apiUrl`.
  app.use(
    apiUrl,
    createProxyMiddleware(
      (path) => {
        return new RegExp(`${apiUrl}/.*`).test(path) && !indexHtmlPathMatcher.test(path);
      },
      {
        target: backend,
        changeOrigin: true,
        onProxyReq(proxyReq) {
          if (addCookie) {
            const origCookie = proxyReq.getHeader('cookie');
            const newCookie = `${origCookie};${addCookie}`;
            proxyReq.setHeader('cookie', newCookie);
          }
        },
      },
    ),
  );

  const server = app.listen(port, host, () => {
    logInfo(`Listening at http://${host}:${port}`);
    logInfo(`SPA available at ${pageUrl}`);

    if (open) {
      import('open').then(({ default: open }) => {
        setTimeout(
          () =>
            open(pageUrl, { wait: false }).catch(() => {
              logWarn(
                `Unable to open "${pageUrl}" in browser. If you are running in a headless environment, please do not use the --open flag.`,
              );
            }),
          2000,
        );
      });
    }
  });

  signal?.addEventListener('abort', () => server.close());

  // Keep the promise pending so the runner process doesn't exit
  return new Promise<void>(() => {});
}
