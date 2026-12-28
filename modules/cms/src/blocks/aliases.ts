// Short CMS keys are part of the stored format. The values name the module's components.
export const cmsBlockAliases = {
  hero: 'hero',
  'rich-text': 'rich-text',
  image: 'image',
  cta: 'cta',
  cards: 'cards',
  code: 'code',
} as const;

export const cmsStoredKeys: ReadonlyMap<string, string> = new Map(
  Object.entries(cmsBlockAliases).map(([key, local]) => [`cms/${local}`, key]),
);
