<script lang="ts" module>
  let counter = 0;
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { api } from './index';
  import { ApiFailure } from '../lib/api';
  import { uploadAccept, uploadLabel, type MediaItem, type UploadFailure, type UploadRow } from '../lib/media';

  let { onuploaded, disabled = false }: {
    onuploaded: (items: MediaItem[]) => void;
    disabled?: boolean;
  } = $props();

  const hintId = `adm-upload-hint-${++counter}`;
  let input: HTMLInputElement | undefined;
  let busy = $state(false);
  let dragging = $state(false);
  let notice = $state<string | null>(null);
  let general = $state<string[]>([]);
  let rows = $state<UploadRow[]>([]);
  // При уходе со страницы текущая отправка прерывается, очередь останавливается.
  const controller = new AbortController();
  onDestroy(() => controller.abort());

  // Один файл — один запрос: так у каждого файла свой прогресс и своя ошибка.
  async function sendOne(file: File, row: UploadRow): Promise<MediaItem | null> {
    row.state = 'uploading';
    const form = new FormData();
    form.append('file', file, file.name);
    try {
      const result = await api.upload<{ created: MediaItem[]; failed: UploadFailure[] }>(
        '/api/media', form, (percent) => {
          row.percent = percent;
          // Все байты отправлены, ждём ответ сервера: он обрабатывает картинку.
          if (percent >= 100) row.state = 'processing';
        },
        controller.signal,
      );
      const created = result.created[0] ?? null;
      if (created) {
        row.state = 'done';
        row.percent = 100;
        return created;
      }
      row.state = 'error';
      row.message = result.failed[0]?.message;
    } catch (failure) {
      if (failure instanceof ApiFailure && failure.code === 'aborted') return null;
      row.state = 'error';
      const reported = failure instanceof ApiFailure ? failure.failed ?? [] : [];
      const own = reported.find((item) => item.name !== '') ?? reported[0];
      if (own && own.name === '') general = [...general, own.message];
      row.message = own && own.name !== '' ? own.message
        : failure instanceof ApiFailure ? failure.message : 'Не удалось загрузить файл. Повторите попытку.';
    }
    return null;
  }

  async function upload(files: File[]) {
    if (files.length === 0 || busy || disabled) return;
    busy = true;
    notice = null;
    general = [];
    rows = files.map((file, index) => ({ id: index, name: file.name, state: 'queued', percent: 0 }));
    const created: MediaItem[] = [];
    try {
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) return;
        const item = await sendOne(file, rows[index]);
        if (controller.signal.aborted) return;
        if (item) created.push(item);
      }
      notice = `Загружено: ${created.length} из ${files.length}.`;
      onuploaded(created);
    } finally {
      if (!controller.signal.aborted) {
        busy = false;
        if (input) input.value = '';
      }
    }
  }

  const pick = () => input?.click();
  function drop(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    upload(Array.from(event.dataTransfer?.files ?? []));
  }
</script>

<div class="adm-upload">
  <input
    bind:this={input}
    class="adm-visually-hidden"
    type="file"
    multiple
    accept={uploadAccept}
    aria-label="Файлы для загрузки"
    aria-describedby={hintId}
    disabled={busy || disabled}
    onchange={(event) => upload(Array.from(event.currentTarget.files ?? []))}
  />
  <button
    class="zv-dropzone"
    class:adm-dropzone--active={dragging}
    type="button"
    disabled={busy || disabled}
    ondragenter={(event) => { event.preventDefault(); dragging = true; }}
    ondragover={(event) => { event.preventDefault(); dragging = true; }}
    ondragleave={() => { dragging = false; }}
    ondrop={drop}
    onclick={pick}
  >{busy ? 'Загрузка файлов…' : 'Перетащите файлы сюда или выберите на компьютере'}</button>
  <p class="zv-count" id={hintId}>JPEG, PNG, WebP, AVIF и GIF. SVG не принимается.</p>
  {#if notice}<p class="adm-notice" role="status">{notice}</p>{/if}
  {#each general as message, index (index)}<p class="adm-error" role="alert">{message}</p>{/each}
  {#if rows.length > 0}
    <ul class="adm-upload__rows" aria-label="Загрузка файлов">
      {#each rows as row (row.id)}
        <li class="adm-upload__row" class:adm-error={row.state === 'error'} role={row.state === 'error' ? 'alert' : undefined}>
          <b class="adm-wrap">{row.name}</b>
          <span class="adm-upload__state">{uploadLabel(row)}</span>
        </li>
      {/each}
    </ul>
  {/if}
</div>
