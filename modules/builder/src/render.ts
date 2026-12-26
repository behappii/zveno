import { createCatalogRegistry, type BuilderBlock, type Catalog } from '../../../packages/block-kit/src/catalog.ts';
import { prepareDocument, type BuilderDocument, type BuilderNode } from '../../../packages/block-kit/src/document.ts';
import { collectMediaIds, resolveImages } from '../../../packages/block-kit/src/images.ts';
import type { MediaServices, PublicRenderResult, PublicServices } from '../../../packages/module-kit/src/index.ts';
import type { BuilderRenderNode, TemplateProps } from '../../../packages/theme-kit/src/index.ts';

export type RenderInput = {
  document: BuilderDocument;
  title: string;
  locale: string;
  catalog: Catalog;
  theme: PublicServices;
  media: Pick<MediaServices, 'resolve'>;
  site: TemplateProps['site'];
  settings: TemplateProps['settings'];
  mode: 'preview' | 'public';
};

export async function renderDocument(input: RenderInput): Promise<PublicRenderResult> {
  const { catalog, theme, media, locale, site, title, settings } = input;
  const document = prepareDocument(input.document, catalog);
  const registry = createCatalogRegistry(catalog);
  const available: { block: BuilderNode; rendered: BuilderRenderNode; definition: BuilderBlock }[] = [];

  function prepareTree(nodes: readonly BuilderNode[]): BuilderRenderNode[] {
    return nodes.flatMap((block) => {
      const { id, type, version, children } = block;
      const definition = catalog.get(type);
      if (!definition || version !== definition.version) {
        return input.mode === 'preview' ? [{
          id, type, props: {}, diagnostic: definition ? 'unsupported-version' : 'missing-provider',
        }] : [];
      }

      const rendered: BuilderRenderNode = { type, props: {} };
      if (input.mode === 'preview') rendered.id = id;
      if (block.style) rendered.style = block.style;
      available.push({ block, rendered, definition });
      if (children?.length) rendered.children = prepareTree(children);
      return [rendered];
    });
  }

  const roots = prepareTree(document.roots);
  const blocks = available.map(({ block }) => block);
  const ids = collectMediaIds(blocks, registry);
  const files = ids.length ? await media.resolve(ids) : new Map();
  const resolved = resolveImages(blocks, registry, files, locale);
  await Promise.all(available.map(async ({ block, rendered, definition }, index) => {
    rendered.props = resolved[index].props;
    if (definition.load) rendered.data = await definition.load({ props: structuredClone(block.props), locale, query: {} });
  }));

  const props: TemplateProps = {
    entry: null, builderPage: { title, roots },
    locale, settings, assetBase: theme.assetBase,
    site: {
      name: site.name, locales: site.locales, defaultLocale: site.defaultLocale,
      archiveEnabled: site.archiveEnabled === true,
    },
  };
  return theme.render('builder/page', props);
}
