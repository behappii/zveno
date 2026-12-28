<script lang="ts">
  import { onMount } from 'svelte';
  import { menuGroups, pages } from 'virtual:zveno-admin';
  import LoginPage from './LoginPage.svelte';
  import ThemesPage from './ThemesPage.svelte';
  import MediaPage from './MediaPage.svelte';
  import SiteSettingsPage from './SiteSettingsPage.svelte';
  import Sidebar from './Sidebar.svelte';
  import { EmptyState, bootSession, can, link, location, navigate, session } from './kit/index';
  import { adminPath, matchRoute, safeReturnPath } from './lib/router';

  let ready = $state(false);
  onMount(async () => {
    await bootSession();
    ready = true;
  });

  const path = $derived(adminPath($location.pathname));
  const builtinPages = [
    { pattern: '/media', component: MediaPage },
    { pattern: '/themes', component: ThemesPage },
    { pattern: '/settings', component: SiteSettingsPage },
  ];
  // Встроенные страницы оболочки проверяются раньше страниц модулей.
  const match = $derived(matchRoute(builtinPages, path) ?? matchRoute(pages, path));
  const standalone = $derived(match && 'standalone' in match.route && match.route.standalone);
  const siteGroup = $derived({
    module: 'site',
    label: 'Сайт',
    builtin: true,
    items: [
      { label: 'Медиа', href: '/admin/media', permission: undefined as string | undefined },
      ...(can($session?.user ?? null, 'themes.manage') ? [{ label: 'Темы', href: '/admin/themes', permission: 'themes.manage' }] : []),
      ...(can($session?.user ?? null, 'site.manage') ? [{ label: 'Настройки сайта', href: '/admin/settings', permission: 'site.manage' }] : []),
    ],
  });
  const moduleGroups = $derived(menuGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        !item.permission || can($session?.user ?? null, item.permission)),
    }))
    .filter((group) => group.items.length > 0));
  const groups = $derived([siteGroup, ...moduleGroups]);
  // Домашний раздел — первый пункт модулей; без модулей — «Медиа».
  const home = $derived((moduleGroups[0] ?? siteGroup).items[0]?.href ?? null);

  $effect(() => {
    if (!ready) return;
    if (!$session) {
      if (path !== '/login') {
        const next = encodeURIComponent($location.pathname + $location.search);
        navigate(`/admin/login?next=${next}`, { replace: true });
      }
      return;
    }
    if (path === '/login' || path === '/') {
      const next = safeReturnPath(new URLSearchParams($location.search).get('next'));
      const target = next ?? home;
      if (target) navigate(target, { replace: true });
      else if (path === '/login') navigate('/admin', { replace: true });
    }
  });
</script>

{#if !ready}
  <p class="adm-loading" role="status">Загрузка</p>
{:else if !$session}
  <LoginPage />
{:else}
  <div class="zv-shell adm-shell">
    {#if !standalone}
      <Sidebar {groups} current={$location.pathname} />
    {/if}
    <main class="zv-main">
      {#if match}
        {#key path}
          <match.route.component params={match.params} />
        {/key}
      {:else if !home}
        <EmptyState
          title="Нет доступных разделов"
          text="Для вашей роли в админке пока ничего нет. Обратитесь к администратору сайта."
        />
      {:else if path !== '/' && path !== '/login'}
        <EmptyState title="Раздел не найден" text="Такой страницы в админке нет. Возможно, адрес введён с ошибкой.">
          <a class="zv-btn zv-btn--secondary" href={home} use:link>Перейти к разделам</a>
        </EmptyState>
      {/if}
    </main>
  </div>
{/if}
