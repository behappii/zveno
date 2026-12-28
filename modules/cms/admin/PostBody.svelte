<script lang="ts">
  import { Editor, type NodeViewRenderer } from '@tiptap/core';
  import { mount, onMount, unmount } from 'svelte';
  import { api } from '../../../packages/admin/src/kit/index.ts';
  import type { StoredBlock } from './lib/blocks.ts';
  import { isSafeRichTextHref } from './rich-text/editor.ts';
  import { postContent, postExtensions, readPost } from './post/document.ts';
  import { createPhotoLoader, type PhotoPreview } from './post/photo-loader.ts';
  import Photo from './post/Photo.svelte';
  import PhotoDialog from './post/PhotoDialog.svelte';
  import Toolbar from './post/Toolbar.svelte';

  let { blocks, locale, disabled, focus, onfocusmode, onchange, onwords }: {
    blocks: StoredBlock[];
    locale: string;
    disabled: boolean;
    focus: boolean;
    onfocusmode: () => void;
    onchange: (blocks: StoredBlock[]) => void;
    onwords: (n: number) => void;
  } = $props();

  let host: HTMLElement;
  let editor = $state.raw<Editor>();
  let empty = $state(false);
  let photos = $state<PhotoDialog>();
  let links = $state<HTMLDialogElement>();
  let href = $state<HTMLInputElement>();
  const loadPhoto = createPhotoLoader(ids =>
    api.get<{ items: PhotoPreview[] }>(`/api/media/previews?ids=${ids.join(',')}`),
  );

  const photoView: NodeViewRenderer = ({ node, getPos }) => {
    const dom = document.createElement('div');
    const photo = mount(Photo, { target: dom, props: {
      block: node.attrs.block, locale: () => locale, disabled: () => disabled, loadPhoto,
      edit: (file) => {
        const pos = getPos();
        if (pos !== undefined && !disabled) photos?.open(node.attrs.block, pos, file);
      },
    } });
    return { dom, stopEvent: () => true, ignoreMutation: () => true, destroy: () => { void unmount(photo); } };
  };

  function updateCount(current: Editor) {
    empty = current.isEmpty;
    onwords(current.getText().match(/\S+/g)?.length ?? 0);
  }

  onMount(() => {
    // Собственная история и выделение живут до загрузки другой редакции.
    const original = $state.snapshot(blocks);
    const content = postContent(original);
    const current = new Editor({
      element: host, extensions: postExtensions(photoView), content,
      injectCSS: false, editable: !disabled, enablePasteRules: ['bold', 'italic'],
      editorProps: {
        attributes: { class: 'prose', role: 'textbox', 'aria-label': 'Текст записи', 'aria-multiline': 'true' },
        handleKeyDown: (_, event) => {
          if (!disabled && (event.ctrlKey || event.metaKey) && event.code === 'KeyK') {
            openLink();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor }) => {
        updateCount(editor);
        onchange(readPost(editor.state.doc, initial, original));
      },
    });
    const initial = current.state.doc;
    editor = current;
    updateCount(current);
    return () => current.destroy();
  });

  $effect(() => {
    if (!editor) return;
    if (editor.isEditable === disabled) editor.setEditable(!disabled, false);
    editor.view.dom.setAttribute('aria-readonly', String(disabled));
  });

  function openLink() {
    if (!editor || disabled || !links || !href) return;
    href.value = editor.getAttributes('link').href ?? '';
    href.setCustomValidity('');
    links.showModal();
    href.select();
  }

  function applyLink(value: string) {
    if (!editor || disabled || !links || !href) return;
    const url = value.trim();
    if (url && !isSafeRichTextHref(url)) {
      href.setCustomValidity('Введите адрес http, https, mailto, путь от корня сайта или #якорь.');
      href.reportValidity();
      return;
    }
    links.close();
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!url) chain.unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive('link')) {
      chain.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run();
    } else chain.setLink({ href: url }).run();
  }
</script>

{#if editor}
  <Toolbar {editor} {disabled} {focus} {onfocusmode} onlink={openLink} onmedia={() => photos?.open()} />
{/if}
<div bind:this={host} class="body" class:empty={!disabled && empty} lang={locale}></div>

{#if editor && !disabled}
  <PhotoDialog bind:this={photos} {editor} {locale} />
  <dialog class="adm-dialog" aria-label="Ссылка" bind:this={links} onclose={() => editor?.commands.focus()}>
    <div class="adm-dialog__body">
      <label class="zv-field">Адрес ссылки
        <input bind:this={href} class="zv-input" placeholder="https:// или /blog" oninput={(event) => event.currentTarget.setCustomValidity('')}
          onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyLink(e.currentTarget.value); } }} />
      </label>
      <div class="adm-actions adm-dialog__foot">
        <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => applyLink('')}>Убрать ссылку</button>
        <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => links?.close()}>Отмена</button>
        <button type="button" class="zv-btn zv-btn--admin zv-btn--primary" onclick={() => href && applyLink(href.value)}>Применить</button>
      </div>
    </div>
  </dialog>
{/if}

<style>
  dialog { max-width: 32rem; }
  .body :global(.prose) {
    padding: var(--space-24) var(--gutter) var(--space-48); min-height: 52vh; scroll-margin-block: 6rem;
    font-size: 1.125rem; line-height: 1.7; overflow-wrap: anywhere; color: var(--ink); outline: none;
  }
  .empty :global(.prose:not(:focus) p:only-child)::before {
    content: 'Начните писать…'; color: var(--ink-3); float: left; height: 0; pointer-events: none;
  }
  .body :global(.prose > :first-child),
  .body :global(.post-text:first-child > :first-child) { margin-top: 0; }
  .body :global(:is(p, ul, ol)) { margin: 0 0 var(--space-20); }
  .body :global(li p) { margin: 0; }
  .body :global(:is(h2, h3)) {
    margin: var(--space-36) 0 calc(var(--space-8) * 2); line-height: 1.25; font-weight: 600; letter-spacing: -.025em;
  }
  .body :global(h2) { font-size: 1.75rem; }
  .body :global(dt) { font-weight: 600; }
  .body :global(a) { color: var(--blue); }
  .body :global(blockquote) {
    border-left: var(--space-4) solid var(--blue); padding-left: var(--space-20);
    margin: var(--space-24) 0; color: var(--ink-2);
  }
  .body :global(.ProseMirror-selectednode) { outline: 2px solid var(--blue); }
  .body :global(.post-protected) {
    margin-block: var(--space-24); padding: var(--space-12); border-radius: var(--radius-control);
    background: var(--bg-soft); color: var(--ink-2); font-size: .875rem;
  }
  @media (max-width: 700px) {
    .body :global(.prose) { font-size: 1.0625rem; padding-top: var(--space-20); line-height: 1.6; }
    .body :global(h2) { font-size: 1.45rem; }
  }
</style>
