<script lang="ts">
  import markUrl from '@zveno/design/zveno-mark-dark.svg';
  import { api, canLeave, link, navigateUnguarded, session } from './kit/index';
  import { isSignOutConfirmed } from './lib/signout';

  type Group = {
    module: string;
    label: string;
    builtin?: boolean;
    items: ReadonlyArray<{ label: string; href: string }>;
  };

  let { groups, current }: { groups: Group[]; current: string } = $props();

  const roleLabels: Record<string, string> = {
    admin: 'Администратор',
    editor: 'Редактор',
    author: 'Автор',
  };
  const isCurrent = (href: string) => current === href || current.startsWith(`${href}/`);

  let leaving = $state(false);
  let logoutError = $state<string | null>(null);

  function finishLogout() {
    // Явный выход открывает чистый экран входа, без адреса прежней страницы.
    navigateUnguarded('/admin/login', { replace: true });
    session.set(null);
  }

  async function logout(event: MouseEvent) {
    event.preventDefault();
    if (leaving) return;
    // Выход уводит со страницы: сначала спрашиваем о несохранённых правках, потом гасим сессию.
    if (!canLeave('/admin/login')) return;
    leaving = true;
    logoutError = null;
    try {
      await api.post('/api/auth/logout');
      finishLogout();
    } catch (failure) {
      if (isSignOutConfirmed(failure)) finishLogout();
      else logoutError = 'Не удалось выйти. Повторите попытку.';
    } finally {
      leaving = false;
    }
  }
</script>

<nav class="zv-sidebar zv-on-night" aria-label="Разделы админки">
  <a class="zv-sidebar__brand" href="/admin" use:link>
    <img src={markUrl} width="32" height="32" alt="" />
    <span class="zv-logo__word">Zveno</span>
  </a>
  <div class="adm-sidebar-sections">
    {#each groups as group (group.builtin ? '' : group.module)}
      <div class="zv-sidebar__group">
        <div class="zv-sidebar__label">
          {group.label}{#if !group.builtin} <span class="zv-chip zv-chip--night">модуль</span>{/if}
        </div>
        {#each group.items as item (item.href)}
          <a
            class="zv-sidebar__item"
            href={item.href}
            use:link
            aria-current={isCurrent(item.href) ? 'page' : undefined}
          >{item.label}</a>
        {/each}
      </div>
    {/each}
  </div>
  <div class="zv-sidebar__foot">
    <span>{roleLabels[$session?.user.role ?? ''] ?? ''}</span>
    <a href="/admin/login" onclick={logout}>Выйти</a>
  </div>
  {#if logoutError}<p class="adm-sidebar-error" role="alert">{logoutError}</p>{/if}
</nav>
