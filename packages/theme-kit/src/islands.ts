import { escapeHtml, type RenderResult } from './index.ts';

export const islandsAssetBase = '/_site/islands/';

export type IslandAssets = {
  entry: string;
  css: string[];
  files: string[];
};

export type IslandsManifest = {
  version: 1;
  islands: Record<string, IslandAssets>;
};

export function renderIsland(
  name: string,
  props: Record<string, unknown>,
  ssrBody: string,
  assets: Pick<IslandAssets, 'entry' | 'css'>,
  base = islandsAssetBase,
): RenderResult {
  const json = JSON.stringify(props);
  if (!json?.startsWith('{')) throw new TypeError(`Island ${name} props must serialize to a JSON object`);
  const url = (path: string) => escapeHtml(base + path);
  return {
    head: assets.css.map((path) => `<link rel="stylesheet" href="${url(path)}">`).join('')
      + `<script type="module" src="${url(assets.entry)}"></script>`,
    body: `<div data-zveno-island="${escapeHtml(name)}"><div data-zveno-island-target>${ssrBody}</div>`
      + `<script type="application/json" data-zveno-island-props>${json.replaceAll('<', '\\u003c')}</script></div>`,
  };
}
