<script lang="ts">
  import { link } from '../../../packages/admin/src/kit/index.ts';
  import { pagesPath } from './pages.ts';

  let { params }: { params: { id: string } } = $props();
</script>

{#await import('./Editor.svelte')}
  <p class="adm-loading" role="status">Загружаем редактор…</p>
{:then editor}
  <editor.default {params} />
{:catch}
  <p class="adm-error" role="alert">Не удалось загрузить редактор.</p>
  <a class="zv-link" href={pagesPath} use:link>Назад в админку</a>
{/await}
