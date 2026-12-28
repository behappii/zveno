import type { PublicServices, RequiredTemplate, SiteContext, TemplateSampleProps } from '@zveno/module-kit';
import type { TemplateProps, ThemeManifest, ThemeRenderer, ThemeSettingsValues } from '@zveno/theme-kit';

type Requirement = string | RequiredTemplate;
type ProbeTarget = { manifest: ThemeManifest; assetBase: string; render: ThemeRenderer };

export function assertRequiredTemplates(manifest: ThemeManifest, required: readonly Requirement[]) {
  const missing = required.map(item => typeof item === 'string' ? item : item.name)
    .filter(name => !manifest.templates.includes(name));
  if (missing.length) throw new Error(`В теме отсутствуют шаблоны: ${missing.join(', ')}`);
}

function defaults(theme: ProbeTarget): ThemeSettingsValues {
  return Object.fromEntries(Object.entries(theme.manifest.settings).map(([key, field]) => [key,
    field.type === 'color' ? field.default : { ...field.default, src: `${theme.assetBase}/${field.default.src}`, alt: theme.manifest.label },
  ]));
}

// Preserve the old probe contract for callers and modules that only supplied names.
function legacySample(name: string, locale: string, mode: 'paged' | 'full'): TemplateSampleProps {
  if (name === 'cms/archive') {
    return mode === 'paged'
      ? { entry: null, archive: { items: [], pagination: { page: 1, perPage: 20, pages: 1, total: 0 } } }
      : { entry: null, entries: [] };
  }
  if (name.endsWith('/404')) return { entry: null };
  return { entry: {
    id: 1, type: name.split('/').at(-1)!, locale, translationGroup: 'probe',
    slug: 'probe', title: 'Проверка темы', data: {}, status: 'published', blocks: [],
  } };
}

function sampleList(name: string, value: TemplateSampleProps | readonly TemplateSampleProps[]): readonly TemplateSampleProps[] {
  if (!value || typeof value !== 'object') throw new Error(`Invalid template sample: ${name}`);
  if ('entry' in value) return [value];
  if (!Array.isArray(value)) throw new Error(`Invalid template sample: ${name}`);
  if (!value.length) throw new Error(`Empty template samples: ${name}`);
  return value;
}

export async function probeTheme(theme: ProbeTarget, required: readonly Requirement[], site: SiteContext) {
  assertRequiredTemplates(theme.manifest, required);
  await renderSamples(theme, required, site, () => defaults(theme), theme.manifest.archiveMode);
}

export async function probePublicServices(theme: PublicServices, required: readonly RequiredTemplate[], site: SiteContext) {
  await renderSamples(theme, required, site, () => ({}), theme.archiveMode);
}

async function renderSamples(
  theme: Pick<ProbeTarget, 'assetBase' | 'render'>, required: readonly Requirement[], site: SiteContext,
  settings: () => ThemeSettingsValues, archiveMode: 'paged' | 'full' = 'full',
) {
  const locale = site.defaultLocale;
  for (const requirement of required) {
    const { name, sample } = typeof requirement === 'string' ? { name: requirement } : requirement;
    const value = sample ? sample({ locale, archiveMode }) : legacySample(name, locale, archiveMode);
    for (const item of sampleList(name, value)) {
      if (!item || !Object.hasOwn(item, 'entry')
        || (item.entry !== null && (typeof item.entry !== 'object' || Array.isArray(item.entry)))) {
        throw new Error(`Invalid template sample: ${name}`);
      }
      // Renderers may mutate their input. Never pass the site configuration (which
      // also contains executable modules) or a shared sample object to a theme.
      const props: TemplateProps = {
        settings: {}, translations: [], ...structuredClone(item),
        site: { name: site.name, locales: [...site.locales], defaultLocale: locale },
        locale, assetBase: theme.assetBase, themeSettings: settings(),
      };
      const result = await theme.render(name, props);
      if (!result || typeof result.head !== 'string' || typeof result.body !== 'string') {
        throw new Error(`Тема вернула неверный результат рендера для ${name}`);
      }
    }
  }
}
