<script lang="ts">
  import type { Editor } from '@tiptap/core';
  import { defaultAlt, MediaPicker, thumbnailUrl, type MediaItem } from '../../../../packages/admin/src/kit/index.ts';
  import type { StoredBlock } from '../lib/blocks.ts';
  import { insertPhoto } from './document.ts';
  import type { PhotoPreview } from './photo-loader.ts';

  let { editor, locale }: { editor: Editor; locale: string } = $props();
  let dialog: HTMLDialogElement;
  let picker = $state(false);
  let file = $state.raw<PhotoPreview>();
  let position = $state<number>();
  let original = $state.raw<StoredBlock>();
  let alt = $state('');
  let caption = $state('');
  const image = $derived(original?.props.image as { mediaId: number; alt?: string } | undefined);

  export function open(block?: StoredBlock, pos?: number, item?: PhotoPreview) {
    original = block;
    position = pos;
    file = item;
    caption = String(block?.props.caption ?? '');
    alt = image ? image.alt ?? '' : String(block?.props.alt ?? '');
    if (block) dialog.showModal();
    else picker = true;
  }

  function select(item: MediaItem) {
    if (file?.id !== item.id) alt = '';
    file = item;
    if (!dialog.open) dialog.showModal();
  }

  function apply() {
    const props = { ...original?.props };
    const mediaId = file?.id ?? image?.mediaId;
    if (mediaId) {
      props.image = { mediaId, ...(alt.trim() && { alt: alt.trim() }) };
    } else {
      props.alt = alt.trim();
    }
    if (caption.trim()) props.caption = caption.trim();
    else delete props.caption;
    const block = { type: 'image', version: 2, props };
    editor.view.dispatch(insertPhoto(editor.state.tr, block, position));
    dialog.close();
  }

  function remove() {
    if (position === undefined) return;
    editor.view.dispatch(editor.state.tr.delete(position, position + 1));
    dialog.close();
  }
</script>

<MediaPicker bind:open={picker} onselect={select} />
<dialog class="adm-dialog" aria-label="Изображение в записи" bind:this={dialog} onclose={() => editor.commands.focus()}>
  <div class="adm-dialog__body">
    <h2 class="t-admin-h2">Изображение в записи</h2>
    <div class="adm-actions">
      {#if file}<img src={thumbnailUrl(file)} alt={file.originalName} />{/if}
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => { picker = true; }}>Заменить</button>
      {#if original}
        <button type="button" class="zv-btn zv-btn--admin zv-btn--danger" onclick={remove}>Убрать</button>
      {/if}
    </div>
    <label class="zv-field">Описание для незрячих (alt)
      <input class="zv-input" bind:value={alt} maxlength="500" placeholder={file ? defaultAlt(file, locale) : ''} />
    </label>
    <label class="zv-field">Подпись
      <input class="zv-input" bind:value={caption} maxlength="2000" />
    </label>
    <div class="adm-actions adm-dialog__foot">
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => dialog.close()}>Отмена</button>
      <button type="button" class="zv-btn zv-btn--admin zv-btn--primary" onclick={apply}>{original ? 'Применить' : 'Вставить'}</button>
    </div>
  </div>
</dialog>

<style>
  dialog { max-width: 32rem; }
  h2 { margin: 0; }
  img { width: 100%; max-height: 24vh; object-fit: contain; background: var(--bg-soft); border-radius: var(--radius-control); }
</style>
