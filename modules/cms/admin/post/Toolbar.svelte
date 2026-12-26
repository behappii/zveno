<script lang="ts">
  import type { Editor } from '@tiptap/core';
  import { onMount } from 'svelte';

  let { editor, disabled, focus, onfocusmode, onlink, onmedia }: {
    editor: Editor;
    disabled: boolean;
    focus: boolean;
    onfocusmode: () => void;
    onlink: () => void;
    onmedia: () => void;
  } = $props();

  const paths = {
    down: 'M6 9l6 6 6-6',
    link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5m2 6a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19',
    bold: 'M6 12h8a4.25 4.25 0 0 0 0-8.5H6v17h9a4.25 4.25 0 0 0 0-8.5',
    italic: 'M10 4h10M4 20h10M15 4 9 20',
    bulletList: 'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
    orderedList: 'M10 7h11M10 17h11M3 4l1-1v6M3 9h2M2 15a2 2 0 1 1 4 0l-4 5h4',
    blockquote: 'M3 6h7v7q0 4-6 6l2-6H3ZM14 6h7v7q0 4-6 6l2-6h-3Z',
    image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M4 18l5-5 3 3 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    undo: 'M8 4 3 9l5 5M3 9h11a6 6 0 0 1 6 6v3',
    redo: 'M16 4l5 5-5 5M21 9H10a6 6 0 0 0-6 6v3',
    focus: 'M3 9V4h5M16 4h5v5M3 15v5h5M16 20h5v-5',
    exit: 'M8 4v5H3M16 4v5h5M8 20v-5H3M16 20v-5h5',
  };

  let revision = $state(0);
  onMount(() => {
    const changed = () => { revision += 1; };
    editor.on('transaction', changed);
    return () => { editor.off('transaction', changed); };
  });

  const format = $derived.by(() => {
    void revision;
    return {
      level: String(editor.getAttributes('heading').level ?? 0),
      bold: editor.isActive('bold'), italic: editor.isActive('italic'), link: editor.isActive('link'),
      bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'),
      blockquote: editor.isActive('blockquote'), undo: editor.can().undo(), redo: editor.can().redo(),
    };
  });

  function changeStyle(value: string) {
    const level = Number(value);
    const chain = editor.chain().focus();
    if (level === 2 || level === 3) chain.setHeading({ level }).run();
    else chain.setParagraph().run();
  }
</script>

{#snippet icon(name: keyof typeof paths)}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === 'bold' ? 3 : 2}
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
{/snippet}

{#snippet command(name: 'bold' | 'italic' | 'link' | 'bulletList' | 'orderedList' | 'blockquote', label: string, action: () => void, shortcut = '')}
  <button type="button" aria-label={label} title={label + shortcut} aria-pressed={format[name]}
    class:first-list={name === 'bulletList'} {disabled} onclick={action}>{@render icon(name)}</button>
{/snippet}

<div class="tools" role="toolbar" tabindex="-1" aria-label="Форматирование"
  onmousedown={(event) => { if ((event.target as Element).closest('button')) event.preventDefault(); }}>
  <div class="zv-block__format">
    <label class="type">
      <select aria-label="Стиль текста" value={format.level} {disabled} onchange={(e) => changeStyle(e.currentTarget.value)}>
        <option value="0">Абзац</option><option value="2">Заголовок 2</option><option value="3">Заголовок 3</option>
      </select>
      {@render icon('down')}
    </label>
    <i></i>
    {@render command('bold', 'Полужирный', () => editor.chain().focus().toggleBold().run(), ' (⌘/Ctrl+B)')}
    {@render command('italic', 'Курсив', () => editor.chain().focus().toggleItalic().run(), ' (⌘/Ctrl+I)')}
    {@render command('link', 'Ссылка', onlink, ' (⌘/Ctrl+K)')}
    <i></i>
    {@render command('bulletList', 'Маркированный список', () => editor.chain().focus().toggleBulletList().run())}
    {@render command('orderedList', 'Нумерованный список', () => editor.chain().focus().toggleOrderedList().run())}
    {@render command('blockquote', 'Цитата', () => editor.chain().focus().toggleBlockquote().run())}
    <i></i>
    <button class="media" type="button" title="Вставить изображение" aria-label="Вставить изображение" {disabled}
      onclick={onmedia}>{@render icon('image')}<span>Медиа</span></button>
    <span class="spacer"></span>
    <button type="button" aria-label="Отменить" title="Отменить" disabled={disabled || !format.undo}
      onclick={() => editor.chain().focus().undo().run()}>{@render icon('undo')}</button>
    <button type="button" aria-label="Повторить" title="Повторить" disabled={disabled || !format.redo}
      onclick={() => editor.chain().focus().redo().run()}>{@render icon('redo')}</button>
  </div>
  <button type="button" class="zv-icon-btn" aria-label="Режим фокуса" aria-pressed={focus}
    title={focus ? 'Выйти из режима фокуса (Esc)' : 'Режим фокуса'} onclick={onfocusmode}>
    {@render icon(focus ? 'exit' : 'focus')}
  </button>
</div>

<style>
  .tools {
    position: sticky; top: 0; display: flex; align-items: center; gap: var(--space-8);
    background: var(--bg); border-block: 1px solid var(--line); z-index: 1;
    padding: var(--space-8) var(--space-20);
  }
  .zv-block__format {
    border: 0; padding: 0; flex: 1; align-items: center; flex-wrap: nowrap; gap: 0;
    overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--line) transparent;
  }
  .zv-block__format button { display: inline-flex; gap: var(--space-8); align-items: center; justify-content: center; padding: 0; flex: none; }
  .zv-block__format i { margin-inline: var(--space-8); height: var(--space-20); width: 1px; background: var(--line); flex: none; }
  .zv-block__format button[aria-pressed=true], .zv-block__format button:enabled:hover, .type:hover {
    color: var(--blue); background: var(--bg-soft);
  }
  .zv-block__format button:disabled { opacity: .35; cursor: default; }
  .zv-block__format :focus-visible { outline-offset: calc(-1 * var(--focus-width)) !important; }
  .type { position: relative; flex: none; border-radius: var(--radius-control); }
  select {
    height: var(--control-admin); appearance: none; border: 0; padding: 0 var(--space-36) 0 var(--space-12);
    background: transparent; cursor: pointer; font: inherit; color: inherit; font-weight: 500;
  }
  svg { flex: none; width: var(--space-20); height: var(--space-20); }
  .type svg { position: absolute; right: var(--space-8); top: var(--space-12); pointer-events: none; }
  .zv-block__format .media { font-weight: 500; color: var(--blue); padding-inline: var(--space-8); }
  .spacer { flex: 1; }
  .zv-icon-btn { flex: none; }
  .zv-icon-btn[aria-pressed=true] { color: var(--blue); background: var(--blue-soft); }
  @media (max-width: 1199px) {
    .tools { padding-inline: var(--space-8); }
    .zv-block__format i { margin-inline: var(--space-4); }
    .media span { display: none; }
  }
  @container (max-width: 630px) {
    .tools { padding: var(--space-4) var(--space-8); }
    .zv-block__format {
      display: grid; grid-template-columns: repeat(6, minmax(0, 1fr));
      grid-auto-rows: var(--control-admin); overflow: visible;
    }
    .zv-block__format i, .spacer, .media span { display: none; }
    .type { grid-column: span 2; }
    select { width: 100%; padding-inline: var(--space-8) var(--space-20); font-size: .875rem; }
    .type svg { right: 0; }
    .first-list { grid-column: 1; }
    .zv-icon-btn { position: absolute; top: var(--space-4); right: var(--space-8); width: calc((100% - 2 * var(--space-8)) / 6); }
  }
</style>
