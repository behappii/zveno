<script lang="ts">
  import { tick } from 'svelte';
  import { ApiFailure, EmptyState, Toolbar, can, link, location, navigate, relativeDate, session } from '../../../packages/admin/src/kit/index';
  import { formLabel, getSubmission, readSubmission, removeSubmission, statusLabel, submissionsPath } from './lib/submissions';
  import type { SubmissionDetail } from '../src/forms/types';

  let { params }: { params: Record<string, string> } = $props();
  const id = $derived(params.id);
  const allowed = $derived(can($session?.user ?? null, 'forms.read'));
  const canManage = $derived(can($session?.user ?? null, 'forms.manage'));
  const returnPath = $derived(submissionsPath + $location.search);
  let detail = $state<SubmissionDetail | null>(null);
  let failure = $state('');
  let absent = $state(false);
  let forbidden = $state(false);
  let busy = $state(false);
  let confirming = $state(false);
  let cancelButton = $state<HTMLButtonElement>();
  let deleteButton = $state<HTMLButtonElement>();
  let reload = $state(0);
  let generation = 0;

  function handleFailure(error: unknown, fallback: string) {
    const status = error instanceof ApiFailure ? error.status : 0;
    if (status === 404 || status === 401 || (error instanceof ApiFailure && error.code === 'forbidden')) {
      detail = null;
      absent = status === 404;
      forbidden = status !== 404;
    } else {
      failure = fallback;
    }
  }

  $effect(() => {
    const requestId = id;
    void reload;
    detail = null;
    failure = '';
    absent = false;
    forbidden = false;
    busy = false;
    confirming = false;
    if (!allowed) return;
    const requestGeneration = ++generation;
    getSubmission(requestId).then((item) => {
      if (generation === requestGeneration) detail = item;
    }, (error: unknown) => {
      if (generation === requestGeneration) handleFailure(error, 'Не удалось загрузить обращение.');
    });
    return () => { ++generation; };
  });

  async function mutate(action: 'read' | 'delete') {
    if (!detail || !allowed || !canManage || busy || (action === 'delete' && !confirming)) return;
    const requestGeneration = generation;
    const requestId = id;
    const stillCurrent = () => generation === requestGeneration && id === requestId && allowed;
    busy = true;
    failure = '';
    try {
      if (action === 'read') {
        const updated = await readSubmission(requestId);
        if (stillCurrent()) detail = updated;
      } else {
        await removeSubmission(requestId);
        if (stillCurrent()) navigate(returnPath, { replace: true });
      }
    } catch (error) {
      if (stillCurrent()) handleFailure(error, action === 'read' ? 'Не удалось отметить обращение прочитанным.' : 'Не удалось удалить обращение.');
    } finally {
      if (stillCurrent()) busy = false;
    }
  }

  async function confirmDeletion(show: boolean) {
    confirming = show;
    await tick();
    (show ? cancelButton : deleteButton)?.focus();
  }
</script>

{#if !allowed || forbidden}
  <EmptyState title="Нет доступа" text="У вашей роли нет права читать обращения." />
{:else}
  <Toolbar title="Обращение">
    <a class="zv-btn zv-btn--admin zv-btn--secondary" href={returnPath} use:link>К списку обращений</a>
  </Toolbar>

  {#if absent}
    <EmptyState title="Обращение не найдено" text="Откройте другое обращение из списка." />
  {:else if detail}
    <section class="zv-panel adm-submission-detail" aria-label="Данные обращения">
      <dl class="zv-kv">
        <dt>Имя</dt><dd>{detail.name}</dd>
        <dt>Email</dt><dd>{detail.email}</dd>
        <dt>Форма</dt><dd>{formLabel(detail.formKey)}</dd>
        <dt>Язык</dt><dd>{detail.locale.toUpperCase()}</dd>
        <dt>Дата</dt><dd><time datetime={detail.createdAt}>{relativeDate(detail.createdAt)}</time></dd>
        <dt>Статус</dt><dd>{statusLabel[detail.status]}</dd>
      </dl>
      <h2>Сообщение</h2>
      <p class="adm-submission-message">{detail.message}</p>
      {#if failure}<p class="adm-error" role="alert">{failure}</p>{/if}
      {#if canManage}
        {#if confirming}
          <p>Удалить обращение без восстановления?</p>
          <div class="adm-submission-nav">
            <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy} bind:this={cancelButton} onclick={() => confirmDeletion(false)}>Отмена</button>
            <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} onclick={() => mutate('delete')}>Подтвердить удаление</button>
          </div>
        {:else}
          <div class="adm-submission-nav">
            {#if detail.status === 'new'}
              <button class="zv-btn zv-btn--admin zv-btn--primary" type="button" disabled={busy} onclick={() => mutate('read')}>Отметить прочитанным</button>
            {/if}
            <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} bind:this={deleteButton} onclick={() => confirmDeletion(true)}>Удалить обращение</button>
          </div>
        {/if}
      {/if}
    </section>
  {:else if failure}
    <p class="adm-error" role="alert">{failure}</p>
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => reload += 1}>Повторить</button>
  {:else}
    <p class="adm-loading" role="status">Загрузка</p>
  {/if}
{/if}
