<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { ApiFailure, Field, api, can, link, navigateUnguarded } from '../../../packages/admin/src/kit/index';
  import { roleAtLeast } from '../../../packages/module-kit/src/index';
  import type { EntryDetails, EntrySidebarContext } from './lib/types';

  let { context }: { context: EntrySidebarContext } = $props();
  const { entry, user, busy, dirty, locales, listPath, draftSlug, run } = $derived(context);
  const canTranslate = $derived(Boolean(user && can(user, 'entries.edit') &&
    (roleAtLeast(user.role, 'editor') || entry.authorId === user.id)));
  let translationLocale = $state<string | null>(null);
  let translationSlug = $state('');
  let translationError = $state<string | null>(null);
  let form = $state<HTMLFormElement>();
  let active = true;

  onDestroy(() => { active = false; });

  function startTranslation(code: string) {
    translationLocale = code;
    translationSlug = draftSlug;
    translationError = null;
    void tick().then(() => form?.querySelector('input')?.focus());
  }

  async function createTranslation() {
    if (!translationLocale || !canTranslate || busy) return;
    const locale = translationLocale;
    const slug = translationSlug.trim();
    if (!slug) {
      translationError = 'Введите адрес перевода.';
      return;
    }
    if (dirty && !window.confirm('Создать перевод из сохранённой версии? Несохранённые изменения будут потеряны.')) return;
    translationError = null;
    await run(async () => {
      try {
        const created = await api.post<EntryDetails>(`/api/cms/entries/${entry.id}/translations`, { locale, slug });
        if (active) navigateUnguarded(`${listPath}/${created.id}`);
      } catch (error) {
        translationError = error instanceof ApiFailure
          ? error.fields?.slug ?? error.fields?.locale ?? error.message
          : 'Не удалось создать перевод. Повторите попытку.';
      }
    });
  }
</script>

<section class="zv-panel">
  <div class="zv-panel__head"><h2>Языки</h2></div>
  <div class="zv-list">
    {#each locales as code (code)}
      {@const existing = entry.translations.find((item) => item.locale === code)}
      <div>
        <span class="zv-chip zv-chip--lang">{code.toUpperCase()}</span>
        {#if code === entry.locale}
          <span class="zv-count">{entry.type === 'page' ? 'эта страница' : 'эта запись'}</span>
        {:else if existing}
          <a class="zv-navlink" href={`${listPath}/${existing.id}`} use:link>Открыть перевод</a>
        {:else if canTranslate}
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy} onclick={() => startTranslation(code)}>
            Создать перевод
          </button>
        {:else}
          <span class="zv-count">перевода нет</span>
        {/if}
      </div>
    {/each}
  </div>
  {#if translationLocale}
    <form class="adm-translation" bind:this={form} novalidate onsubmit={(event) => { event.preventDefault(); createTranslation(); }}>
      <Field
        label={`Адрес перевода (${translationLocale.toUpperCase()})`}
        bind:value={translationSlug}
        error={translationError}
        disabled={busy}
      />
      <div class="adm-actions">
        <button class="zv-btn zv-btn--admin zv-btn--primary" type="submit" disabled={busy}>
          Создать
        </button>
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy} onclick={() => { translationLocale = null; }}>
          Отмена
        </button>
      </div>
    </form>
  {/if}
</section>
