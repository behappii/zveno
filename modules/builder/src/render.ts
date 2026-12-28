import { createCatalogRegistry, type BuilderBlock, type Catalog } from '@zveno/block-kit/catalog';
import { prepareDocument, type BuilderDocument, type BuilderNode } from '@zveno/block-kit/document';
import { collectMediaIds, resolveImages } from '@zveno/block-kit/images';
import type { MediaServices, Props, PublicRenderResult, PublicServices } from '@zveno/module-kit';
import type { BuilderRenderNode, TemplateProps } from '@zveno/theme-kit';
import { documentCatalog } from './targets.ts';
import { pageQuery } from './query.ts';

export type RenderInput = {
  query?: unknown;
  document: BuilderDocument;
  title: string;
  locale: string;
  catalog: Catalog;
  theme: PublicServices;
  media: Pick<MediaServices, 'resolve'>;
  site: TemplateProps['site'];
  settings: TemplateProps['settings'];
  mode: 'preview' | 'public';
  target?: { key: string; record: Readonly<Props> };
};

export async function renderDocument(input: RenderInput): Promise<PublicRenderResult> {
  const { target, theme, media, locale, site, title, settings } = input;
  const catalog = documentCatalog(input.catalog, target && { kind: 'template', key: target.key });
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
  const preview = input.mode === 'preview';
  const queryFor = pageQuery(available, preview ? undefined : input.query);
  await Promise.all(available.map(async ({ block, rendered, definition }, index) => {
    rendered.props = resolved[index].props;
    const { query, navigation } = queryFor({ block, definition });
    if (definition.queryKeys?.length) rendered.navigation = { ...navigation, preview, defaultLocale: site.defaultLocale };
    if (definition.load) rendered.data = await definition.load({
      props: structuredClone(block.props), locale, query,
      ...(definition.target && target && { record: target.record }),
    });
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
