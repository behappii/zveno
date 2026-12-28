<script lang="ts">
  import { templateComponents } from 'virtual:zveno-registry';
  import { safeUrl, type TemplateProps, type ThemeLogo } from '../../theme-kit/src/index';

  export let template: string;
  export let props: TemplateProps;

  $: siteName = typeof props.settings['site.name'] === 'string' ? props.settings['site.name'] as string : props.site.name;
  const copy = {
    ru: { home: 'Главная', journal: 'Журнал', navigation: 'Навигация сайта', skip: 'К содержимому', archive: 'Записи', missing: 'Страница не найдена' },
    en: { home: 'Home', journal: 'Journal', navigation: 'Site navigation', skip: 'Skip to content', archive: 'Posts', missing: 'Page not found' },
  } as const;

  $: configuredLogo = props.themeSettings?.logo;
  $: logo = configuredLogo && typeof configuredLogo === 'object' ? configuredLogo as ThemeLogo : { src: `${props.assetBase}/zveno-logo.svg`, width: 136, height: 48, alt: siteName };
  $: footerLogo = logo.src === `${props.assetBase}/zveno-logo.svg` ? { ...logo, src: `${props.assetBase}/zveno-logo-dark.svg` } : logo;
  $: editing = props.canvasPreview || (template === 'builder/page' && props.builderPage?.roots.some((node) => node.id));
  $: accent = typeof props.themeSettings?.accent === 'string' ? props.themeSettings.accent : '#2F5BEA';
  $: strings = copy[props.locale as keyof typeof copy] ?? copy.ru;
  $: contactTitle = props.locale === 'ru' ? 'Связаться с нами' : 'Contact us';
  $: title = template === 'builder/page'
    ? props.builderPage?.title ?? props.entry?.title ?? siteName
    : template === 'cms/contact' ? contactTitle : props.taxonomy?.title ?? (props.entry?.title ?? (template.endsWith('archive') ? strings.archive : strings.missing));
  $: activeTemplate = templateComponents[template] ?? templateComponents['cms/404'];
  $: homePath = props.locale === props.site.defaultLocale ? '/' : `/${props.locale}/`;
  $: journalPath = props.locale === props.site.defaultLocale ? '/blog' : `/${props.locale}/blog`;
  $: showJournal = props.site.archiveEnabled !== false && Object.hasOwn(templateComponents, 'cms/archive');
  $: alternate = props.translations?.filter((translation) => translation.locale !== props.locale) ?? [];
</script>

<svelte:head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content={props.seo?.description ?? (typeof props.entry?.data?.excerpt === 'string' ? props.entry.data.excerpt : typeof props.settings['site.description'] === 'string' ? props.settings['site.description'] : '')} />
  <title>{props.seo?.title ?? `${title} · ${siteName}`}</title>
  <link rel="stylesheet" href={`${props.assetBase}/theme.css`} />
</svelte:head>

<div class="zv-site" data-builder-accent={editing ? accent : undefined}
  style:--zv-accent={editing ? undefined : accent}>
<a class="skip-link" href="#content">{strings.skip}</a>
<header class="site-header">
  <a class="brand" href={homePath}>
    <img src={logo.src} alt={logo.alt} width={logo.width} height={logo.height} />
  </a>
  <nav aria-label={strings.navigation}>
    {#if props.menus}
      {#each props.menus.header as item}<a href={safeUrl(item.href)}>{item.label}</a>{/each}
    {:else}
      {#if showJournal}<a href={journalPath}>{strings.journal}</a>{/if}
    {/if}
    <div class="language-switch" role="group" aria-label={props.locale === 'en' ? 'Site language' : 'Язык сайта'}>
      {#each props.site.locales.filter((locale) => locale === props.locale || alternate.some((item) => item.locale === locale)) as locale, index}
        {#if index > 0}<span aria-hidden="true">/</span>{/if}
        {#if locale === props.locale}
          <span class="current-language" aria-current="true" lang={locale}>{locale.toUpperCase()}</span>
        {:else}
          {@const translation = alternate.find((item) => item.locale === locale)}
          {#if translation}<a href={translation.href} hreflang={locale} lang={locale}>{translation.label}</a>{/if}
        {/if}
      {/each}
    </div>
  </nav>
</header>

<main id="content" tabindex="-1" class:home-page={props.entry?.slug === 'home' && props.entry.type === 'page'} class:not-found-page={template.endsWith('404')}>
  <svelte:component this={activeTemplate} {props} />
</main>

<footer>
  <div class="footer-row">
    <a class="brand" href={homePath}><img src={footerLogo.src} alt={footerLogo.alt} width={footerLogo.width} height={footerLogo.height} /></a>
    <nav aria-label={props.locale === 'en' ? 'Footer navigation' : 'Навигация в подвале'}>
      {#if props.menus}
        {#each props.menus.footer as item}<a href={safeUrl(item.href)}>{item.label}</a>{/each}
      {:else}
      <a href={homePath}>{strings.home}</a>
      {#if showJournal}<a href={journalPath}>{strings.journal}</a>{/if}
      {/if}
    </nav>
    <div class="language-switch">
      <span class="current-language">{props.locale.toUpperCase()}</span>
      {#each alternate as translation}
        <span aria-hidden="true">/</span>
        <a href={translation.href} hreflang={translation.locale}>{translation.label}</a>
      {/each}
    </div>
  </div>
  <div class="copyright">© {new Date().getFullYear()} {siteName}</div>
</footer>

</div>
