<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiFailure, EmptyState, link } from './kit/index';
  import { mountExtension, type ExtensionPage } from './lib/extensions';

  let { page, params, home }: {
    page: ExtensionPage;
    params: Record<string, string>;
    home: string;
  } = $props();

  let target = $state<HTMLDivElement>();
  let status = $state<'loading' | 'ready' | 'forbidden' | 'failed'>('loading');

  onMount(() => {
    if (!target) return;
    const controller = new AbortController();
    const { signal } = controller;
    mountExtension(target, page, params, signal).then(() => {
      if (!signal.aborted) status = 'ready';
    }).catch(error => {
      if (signal.aborted) return;
      controller.abort();
      status = error instanceof ApiFailure && error.status === 403 ? 'forbidden' : 'failed';
    });
    return () => controller.abort();
  });
</script>

{#if status === 'loading'}
  <p class="adm-loading" role="status">Загрузка раздела…</p>
  {#if page.standalone}<a class="zv-navlink" href={home} use:link>Перейти к разделам</a>{/if}
{:else if status === 'failed' || status === 'forbidden'}
  <div role="alert">
    <EmptyState
      title={status === 'forbidden' ? 'Доступ запрещён' : 'Не удалось открыть раздел'}
      text={status === 'forbidden' ? 'У вашей роли нет доступа к этой странице (403).' : 'Проверьте соединение и повторите попытку.'}
    >
      {#if status === 'failed'}
        <!-- Браузер может помнить ошибку импорта до конца жизни документа. -->
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => window.location.reload()}>Повторить</button>
      {/if}
      <a class="zv-navlink" href={home} use:link>Перейти к разделам</a>
    </EmptyState>
  </div>
{/if}
{#if status === 'loading' || status === 'ready'}
  <div class="adm-extension-page" bind:this={target}></div>
{/if}
