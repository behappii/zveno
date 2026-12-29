import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { publisherWorkspace } from './extension-build.ts';

export async function publishIsland({ temp, publish }: Awaited<ReturnType<typeof publisherWorkspace>>) {
  const source = join(temp, 'independent');
  await mkdir(join(source, 'src'), { recursive: true });
  await mkdir(join(source, 'islands'));
  const component = `<script>import {step} from './step.ts'; let { number } = $props();</script>
    <button onclick={() => number += step}>{number}</button><style>button { color: red; }</style>`;
  // The host can serve a pre-rendered island without a Svelte compiler or runtime.
  // Generate its actual hydration boundary with the same Svelte input as the client.
  const ssr = join(source, 'islands/ssr.mjs');
  await writeFile(join(source, 'islands/step.ts'), 'export const step: number = 1;');
  await writeFile(ssr, compile(component, { generate: 'server', filename: 'Click.svelte' }).js.code);
  const { body: initial } = render((await import(pathToFileURL(ssr).href)).default, { props: { number: 1 } });
  for (const [file, body] of Object.entries({
    'package.json': JSON.stringify({ version: '1.0.0', type: 'module' }),
    'tsconfig.json': JSON.stringify({ extends: '../../tsconfig.svelte.json' }),
    'extension.json': JSON.stringify({
      formatVersion: 1, kind: 'module', publisher: 'zveno', name: 'counter', version: '1.0.0',
      requires: { core: '^0.1.0', moduleKit: '^0.1.0' }, dependencies: {}, optionalDependencies: {},
      capabilities: ['islands'], entrypoints: { server: 'server/index.js', islands: 'islands/manifest.json' },
      migrations: [], locales: [],
    }),
    LICENSE: 'MPL-2.0', THIRD_PARTY_NOTICES: 'test',
    'src/extension.ts': `import { fileURLToPath } from 'node:url';
      import { ApiError } from '@zveno/module-kit';
      if (import.meta.path.endsWith('extension.ts') && (process.env.DATABASE_URL || process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE || process.env.PRIVATE_FIXTURE)) {
        throw Error('publisher credentials in worker');
      }
      function markup(ctx) { return ctx.islands.render('click', {number: 1}, ${JSON.stringify(initial)}); }
      export default {name:'counter',version:'1.0.0',
        islands: { click: fileURLToPath(new URL('../islands/Click.svelte', import.meta.url)) },
        register(app, ctx) {
          app.get('/markup', async () => markup(ctx));
          app.get('/error', async () => { throw new ApiError(422, 'invalid_value', 'Invalid value'); });
        },
        registerSite(app, ctx) { app.get('/counter', async (request, reply) => {
          const {head, body} = markup(ctx);
          return reply.type('text/html').send('<!doctype html><head>' + head + '</head><body>' + body + '</body>');
        }); }
      };`,
    'islands/Click.svelte': component,
    '.env': 'PRIVATE_FIXTURE=1',
  })) await writeFile(join(source, file), body);
  const pkg = await publish(source);
  await rm(source, { recursive: true });
  return pkg;
}
