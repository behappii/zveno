<script lang="ts">
  import { templateComponents } from 'virtual:zveno-registry';
  import { safeUrl, type TemplateProps } from '../../theme-kit/src/index';

  export let template: string;
  export let props: TemplateProps;

  $: siteName = typeof props.settings['site.name'] === 'string' ? props.settings['site.name'] as string : props.site.name;
  const copy = {
    ru: { home: 'Главная', journal: 'Журнал', navigation: 'Навигация сайта', skip: 'К содержимому', archive: 'Записи', missing: 'Страница не найдена', language: 'Язык сайта' },
    en: { home: 'Home', journal: 'Journal', navigation: 'Site navigation', skip: 'Skip to content', archive: 'Posts', missing: 'Page not found', language: 'Site language' },
  } as const;
  $: strings = copy[props.locale as keyof typeof copy] ?? copy.ru;
  $: contactTitle = props.locale === 'ru' ? 'Связаться с нами' : 'Contact us';
  $: title = template === 'builder/page'
    ? props.builderPage?.title ?? props.entry?.title ?? siteName
    : template === 'cms/contact' ? contactTitle : props.taxonomy?.title ?? (template === 'cms/404' ? strings.missing : template === 'cms/archive' ? strings.archive : props.entry?.title ?? siteName);
  $: home = props.locale === props.site.defaultLocale ? '/' : `/${props.locale}/`;
  $: journal = props.locale === props.site.defaultLocale ? '/blog' : `/${props.locale}/blog`;
  $: showJournal = props.site.archiveEnabled !== false && Object.hasOwn(templateComponents, 'cms/archive');
  $: activeTemplate = templateComponents[template];
  $: editing = props.canvasPreview || (template === 'builder/page' && props.builderPage?.roots.some((node) => node.id));
  $: accent = typeof props.themeSettings?.accent === 'string' ? props.themeSettings.accent : '#7A4DE8';
  $: logo = typeof props.themeSettings?.logo === 'object' ? props.themeSettings.logo : { src: `${props.assetBase}/plain-logo.png`, width: 48, height: 48, alt: siteName };
</script>

<svelte:head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content={props.seo?.description ?? (typeof props.entry?.data?.excerpt === 'string' ? props.entry.data.excerpt : typeof props.settings['site.description'] === 'string' ? props.settings['site.description'] : '')} />
  <title>{props.seo?.title ?? `${title} · ${siteName}`}</title>
  <link rel="stylesheet" href={`${props.assetBase}/tokens.css`} />
  <link rel="stylesheet" href={`${props.assetBase}/plain.css`} />
</svelte:head>

<div class="plain-site t-body" lang={props.locale} data-builder-accent={editing ? accent : undefined}
  style:--plain-accent={editing ? undefined : accent}>
  <a class="plain-skip" href="#content">{strings.skip}</a>
  <header class="plain-header">
    <a class="plain-brand" href={home}>
      <img src={safeUrl(logo.src, `${props.assetBase}/plain-logo.png`)} width={logo.width} height={logo.height} alt={logo.alt} />
      <span>{siteName}</span>
    </a>
    <nav aria-label={strings.navigation}>
      {#if props.menus}
        {#each props.menus.header as item}<a href={safeUrl(item.href)}>{item.label}</a>{/each}
      {:else}
        <a href={home}>{strings.home}</a>
        {#if showJournal}<a href={journal}>{strings.journal}</a>{/if}
      {/if}
    </nav>
    <nav aria-label={strings.language}>
      <span aria-current="true" lang={props.locale}>{props.locale.toUpperCase()}</span>
      {#each props.translations ?? [] as translation}
        {#if translation.locale !== props.locale}
          <a href={safeUrl(translation.href)} hreflang={translation.locale} lang={translation.locale}>{translation.label}</a>
        {/if}
      {/each}
    </nav>
  </header>
  <main id="content" tabindex="-1">
    <svelte:component this={activeTemplate} {props} />
  </main>
  <footer class="plain-footer">
    {#if props.menus}<nav aria-label={props.locale === 'en' ? 'Footer navigation' : 'Навигация в подвале'}>{#each props.menus.footer as item}<a href={safeUrl(item.href)}>{item.label}</a>{/each}</nav>{/if}
    {siteName} · Plain</footer>
</div>
