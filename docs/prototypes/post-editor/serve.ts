// Запуск из корня проекта: bun docs/prototypes/post-editor/serve.ts
const file = (name: string) => Bun.file(new URL(name, import.meta.url));
const design = '../../../design/';
const photos = '../../../examples/real-estate/images/';
const assets = new Map([
  ['/', 'index.html'], ['/editor.css', 'editor.css'],
  ['/tokens.css', design + 'system/tokens.css'], ['/fonts.css', design + 'fonts.css'],
  ['/logo.svg', design + 'zveno-logo.svg'], ['/mark.svg', design + 'zveno-mark.svg'],
  ['/park.jpg', photos + 'park.jpg'], ['/sea.jpg', photos + 'sea.jpg'],
]);
const server = Bun.serve({
  hostname: '127.0.0.1', port: 3142,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const headers = {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    };
    if (path === '/editor.js') {
      const result = await Bun.build({ entrypoints: [import.meta.dir + '/editor.js'], target: 'browser' });
      return new Response(result.outputs[0], { headers: { ...headers, 'Content-Type': 'text/javascript' } });
    }
    if (path === '/system.css') {
      const css = await file(design + 'system/zveno.css').text();
      return new Response(css.replace(/^@import.*$/gm, ''), { headers: { ...headers, 'Content-Type': 'text/css' } });
    }
    const source = /^\/fonts\/onest-[a-z-]+\.woff2$/.test(path) ? design + path.slice(1) : assets.get(path);
    if (!source || !(await file(source).exists())) return new Response('Not found', { status: 404 });
    return new Response(file(source), { headers });
  },
});
console.log('Макет редактора Zveno', server.url.href);
