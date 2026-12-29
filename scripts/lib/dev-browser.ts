import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { join, resolve } from 'node:path';
import { adminViteConfig } from '@zveno/admin/build';
import type { SiteConfig } from '@zveno/module-kit';
import { moduleIslandDeclarations } from '@zveno/module-kit/islands';
import { renderIsland, type IslandsManifest } from '@zveno/theme-kit/islands';
import type { FastifyInstance } from 'fastify';
import { createServer as createVite, isFileLoadingAllowed, normalizePath, type ViteDevServer } from 'vite';
import { islandsPlugin, virtualPrefix } from '../build-islands.ts';

type Options = { site: SiteConfig; host: string; publicOrigin: string; linkedRoots: readonly string[]; islandsDir?: string };
type DevBrowser = {
  origin: string;
  configureServer(app: FastifyInstance): void;
  refreshCSS(): void;
  close(): Promise<void>;
};

const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const client = resolve(import.meta.dirname, 'dev-browser-client.ts');
const reloadBase = '/_site/__zveno-dev';
const denied = [
  '.env', '.env.*', '.npmrc', '.netrc', '*.{crt,pem,key,pfx,p12,sql,sqlite,db,dump,log,zip}',
  '**/{.git,.zveno,.ssh,.aws,data,uploads,keys,secrets,credentials,backups}/**',
  'credentials.*', 'secrets.*', 'password*', 'id_rsa*', 'id_ed25519*',
];
const staticAsset = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf)$/i;

// Vite resolves imports as well as direct /@fs/ requests. Check the real file
// before handing a request to its middleware, including aliases in linked roots.
async function allowedRequest(vite: ViteDevServer, request: IncomingMessage, publicOrigin: string, islands: Set<string>) {
  const { headers, method, url } = request;
  if (!url || (method !== 'GET' && method !== 'HEAD')) return false;
  const path = decodeURIComponent(url.split('?', 1)[0]);
  // Browsers send Origin for modules and fonts, but not for images.
  const image = headers.origin === undefined && staticAsset.test(path) && headers.referer?.startsWith(publicOrigin + '/');
  if (headers.origin !== publicOrigin && !image) return false;
  if (path === '/@vite/client' || path === '/@vite/env' || path === '/@id/__x00__virtual:zveno-admin'
    || islands.has(path)) return true;
  if (!path.startsWith('/') || path.includes('\\') || path.includes('%')) return false;
  const file = path.startsWith('/@fs/') ? resolve('/', path.slice(5)) : resolve(vite.config.root, '.' + path);
  if (!isFileLoadingAllowed(vite.config, normalizePath(file))) return false;
  const actual = normalizePath(await realpath(file));
  if (!isFileLoadingAllowed(vite.config, actual)) return false;
  // A linked module can also contain its server, configs and private files.
  // Only serve module sources reached from a browser entry.
  return path === '/src/main.ts' || (staticAsset.test(path) && staticAsset.test(actual))
    || Boolean(vite.environments.client.moduleGraph.getModulesByFile(actual)?.size);
}

async function islandHeads(sources: ReadonlyMap<string, string>, dir: string, entry: (name: string) => string) {
  const heads = new Map<string, string>();
  if (!sources.size) return heads;
  const manifest: IslandsManifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  for (const name of sources.keys()) {
    const assets = manifest.islands[name];
    const original = renderIsland(name, {}, '', assets).head;
    const script = renderIsland(name, {}, '', { ...assets, css: [] }).head;
    const css = original.slice(0, -script.length);
    const hot = renderIsland(name, {}, '', { entry: entry(name), css: [] }, '').head;
    heads.set(original, (css ? `<noscript>${css}</noscript>` : '') + hot);
  }
  return heads;
}

function installBrowserHooks(
  app: FastifyInstance, origin: string, adminRoot: string, heads: ReadonlyMap<string, string>,
  version: { server: string; css: number },
) {
  const reload = `<script type="module" src="${reloadBase}/reload.js"></script>`;
  app.get(reloadBase + '/version', async (_, reply) => reply.header('Cache-Control', 'no-store').send(version));
  app.get(reloadBase + '/reload.js', async (_, reply) => reply.header('Cache-Control', 'no-store')
    .type('text/javascript').send(`
let css = ${version.css};
function refreshStyles(revision) {
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const url = new URL(link.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/themes/') || !url.pathname.endsWith('.css')) continue;
    url.searchParams.set('zveno-dev', revision);
    const replacement = link.cloneNode();
    replacement.href = url.href;
    replacement.onload = () => link.remove();
    replacement.onerror = () => replacement.remove();
    link.after(replacement);
  }
}
async function checkVersion() {
  try {
    const response = await fetch('${reloadBase}/version', { cache: 'no-store', credentials: 'omit' });
    if (response.ok) {
      const state = await response.json();
      if (state.server !== '${version.server}') return location.reload();
      if (state.css !== css) refreshStyles(css = state.css);
    }
  } catch { /* The new server may still be starting. */ }
  setTimeout(checkVersion, 1000);
}
setTimeout(checkVersion, 1000);`));

  app.addHook('onSend', async (request, reply, payload) => {
    // Theme stylesheets may import sibling files, so they too must revalidate.
    if (request.url.startsWith('/themes/') && String(reply.getHeader('content-type')).startsWith('text/css')) {
      reply.header('Cache-Control', 'no-store');
    }
    if (request.method !== 'GET' || reply.statusCode !== 200 || !String(reply.getHeader('content-type')).startsWith('text/html')
      || !(typeof payload === 'string' || Buffer.isBuffer(payload))) return payload;
    const policy = reply.getHeader('content-security-policy');
    const route = request.routeOptions.url;
    if (route === '/admin' || (route === '/admin/*' && !(request.params as { '*': string })['*'].startsWith('assets/'))) {
      const nonce = randomBytes(18).toString('base64');
      const html = await readFile(join(adminRoot, 'index.html'), 'utf8');
      const icon = new URL(import.meta.resolve('@zveno/design/zveno-mark.svg')).pathname;
      reply.header('Content-Security-Policy', String(policy).replace("img-src 'self'", `img-src 'self' ${origin}`)
        + `; script-src 'self' ${origin}; style-src 'self' 'nonce-${nonce}'; font-src 'self' ${origin}`
        + `; connect-src 'self' ${origin} ${origin.replace('http:', 'ws:')}`);
      reply.header('Cache-Control', 'no-store');
      const viteClient = `<script type="module" src="${origin}/@vite/client"></script>`;
      return html.replace('@zveno/design/zveno-mark.svg', `${origin}/@fs${icon}`)
        .replace('<head>', `<head><meta property="csp-nonce" nonce="${nonce}">${reload}${viteClient}`)
        .replace('src="/src/main.ts"', `src="${origin}/src/main.ts"`);
    }
    // Keep the original same-origin JS and CSS under a module's own CSP.
    if (policy) return payload;
    let html = payload.toString();
    for (const [built, hot] of heads) html = html.replaceAll(built, hot);
    return html.replace('</head>', reload + '</head>');
  });
}

export async function startDevBrowser(
  { site, host, publicOrigin, linkedRoots, islandsDir = 'dist/islands' }: Options,
): Promise<DevBrowser | undefined> {
  const page = new URL(publicOrigin);
  if (!loopback.has(host) || !loopback.has(page.hostname) || page.protocol !== 'http:' || page.origin !== publicOrigin) return;
  const config = adminViteConfig({ modules: site.modules, outDir: 'dist/admin' });
  const sources = new Map(site.modules.flatMap(moduleIslandDeclarations));
  const entry = (name: string) => '/@id/__x00__' + virtualPrefix + name;
  const islands = new Set([...sources.keys()].map(entry));
  const version = { server: randomUUID(), css: 0 };
  const allow = ['node_modules', 'design', 'modules', 'packages/admin/src', 'packages/theme-kit/src',
    'packages/module-kit/src', 'packages/block-kit/src'].map(path => resolve(path));
  allow.push(client, ...linkedRoots);

  // The OS reserves one ephemeral IPv4 loopback port shared by HTTP and HMR.
  const http = createServer();
  let vite: ViteDevServer | undefined;
  async function close() {
    try { await vite?.close(); }
    finally {
      http.closeAllConnections();
      if (http.listening) await new Promise<void>(resolve => http.close(() => resolve()));
    }
  }
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(0, '127.0.0.1', resolve);
    });
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Cannot start local Vite listener');
    const authority = '127.0.0.1:' + address.port;
    const origin = 'http://' + authority;
    const heads = await islandHeads(sources, islandsDir, name => origin + entry(name) + '?import');
    http.on('upgrade', (request, socket) => {
      if (request.headers.host !== authority || request.headers.origin !== publicOrigin) socket.destroy();
    });
    vite = await createVite({
      ...config, base: '/', appType: 'custom', envDir: false, envPrefix: [], publicDir: false,
      // Finish optimization before exposing the server. An asynchronous dependency
      // scan can otherwise outlive a rapid restart (or trigger a full page reload).
      optimizeDeps: { noDiscovery: true, include: ['bits-ui'] },
      resolve: { dedupe: ['svelte', '@zveno/admin', '@zveno/design', '@zveno/block-kit', '@zveno/theme-kit', '@zveno/module-kit'] },
      plugins: [config.plugins, islandsPlugin(sources), {
        name: 'zveno-dev-forms',
        transform(code, id) {
          if (id === normalizePath(join(config.root!, 'src/main.ts')) || id.startsWith('\0' + virtualPrefix)) {
            return `import ${JSON.stringify(normalizePath(client))};\n${code}`;
          }
        },
      }],
      server: {
        middlewareMode: true, host: '127.0.0.1', port: address.port, origin,
        hmr: { server: http, clientPort: address.port },
        cors: { origin: publicOrigin },
        fs: { strict: true, allow, deny: denied },
      },
    });
    const server = vite;
    http.on('request', async (request, response) => {
      if (request.headers.host !== authority
        || !await allowedRequest(server, request, publicOrigin, islands).catch(() => false)) {
        response.writeHead(403).end();
        return;
      }
      server.middlewares(request, response);
    });
    return {
      origin, close,
      refreshCSS() { version.css++; },
      configureServer: app => installBrowserHooks(app, origin, server.config.root, heads, version),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
