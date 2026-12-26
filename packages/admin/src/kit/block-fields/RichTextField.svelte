<script lang="ts" module>
  let counter = 0;
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import RichTextPreview from './RichTextPreview.svelte';

  type EditorModule = typeof import('../rich-text/editor');

  let { label, value, disabled = false, error = null, onchange }: {
    label: string;
    value: unknown;
    disabled?: boolean;
    error?: string | null;
    onchange: (doc: unknown) => void;
  } = $props();

  const uid = `adm-rich-text-${++counter}`;
  let host = $state<HTMLElement | undefined>();
  let mod = $state<EditorModule | undefined>();
  let handle = $state<ReturnType<EditorModule['createRichTextEditor']> | undefined>();
  let unsupported = $state(false);
  let version = $state(0);
  let linkOpen = $state(false);
  let linkValue = $state('');
  let linkError = $state<string | null>(null);
  let linkInput = $state<HTMLInputElement | undefined>();

  const editor = $derived(handle?.editor);
  // Читает version, чтобы состояние кнопок обновлялось после каждой транзакции.
  const active = (name: string, attrs?: Record<string, unknown>) => (version >= 0 && editor ? editor.isActive(name, attrs) : false);

  onMount(() => {
    let cancelled = false;
    import('../rich-text/editor').then((loaded) => {
      if (cancelled) return;
      mod = loaded;
      if (!loaded.canEditRichText(value)) { unsupported = true; return; }
      if (!host) return;
      handle = loaded.createRichTextEditor(host, {
        content: value,
        editable: !disabled,
        labelledby: `${uid}-label`,
        // Исходное значение уходит наружу только после правки пользователя.
        onchange: (doc) => onchange(doc),
        ontransaction: () => { version += 1; },
      });
    }).catch((failure) => {
      // Текст остаётся виден и не меняется: показываем его без редактора.
      console.error('Не удалось запустить редактор текста', failure);
      unsupported = true;
    });
    return () => { cancelled = true; };
  });

  // Поле ввода создаёт редактор, поэтому связь с ошибкой выставляется на его элементе.
  $effect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    if (error) {
      dom.setAttribute('aria-invalid', 'true');
      dom.setAttribute('aria-describedby', `${uid}-error`);
    } else {
      dom.removeAttribute('aria-invalid');
      dom.removeAttribute('aria-describedby');
    }
  });

  $effect(() => {
    if (editor && editor.isEditable === disabled) editor.setEditable(!disabled, false);
  });

  $effect(() => {
    if (handle && mod?.canEditRichText(value)) handle.replace(value);
  });

  onDestroy(() => handle?.destroy());

  // Нажатие на любой заголовок (в том числе третьего уровня) снимает его; обычный абзац становится заголовком второго уровня.
  function toggleHeading() {
    if (!editor) return;
    if (editor.isActive('heading')) editor.chain().focus().setParagraph().run();
    else editor.chain().focus().toggleHeading({ level: 2 }).run();
  }
  function toggleLink() {
    if (!editor) return;
    if (linkOpen) { linkOpen = false; return; }
    linkValue = (editor.getAttributes('link').href as string | undefined) ?? '';
    linkError = null;
    linkOpen = true;
    queueMicrotask(() => linkInput?.focus());
  }
  function applyLink() {
    if (!editor || !mod) return;
    const href = linkValue.trim();
    if (href === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else if (!mod.isSafeRichTextHref(href)) {
      linkError = 'Ссылка: http, https, mailto или адрес сайта.';
      return;
    } else if (editor.state.selection.empty && !editor.isActive('link')) {
      linkError = 'Выделите текст, к которому нужна ссылка.';
      return;
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    linkError = null;
    linkOpen = false;
  }
  function removeLink() {
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
    linkError = null;
    linkOpen = false;
  }
  function linkKey(event: KeyboardEvent) {
    if (event.key === 'Enter') { event.preventDefault(); applyLink(); }
    if (event.key === 'Escape') { event.preventDefault(); linkOpen = false; editor?.commands.focus(); }
  }
</script>

{#if unsupported}
  <div class="adm-stack adm-rich-field">
    <RichTextPreview {label} doc={value} />
    <span class="zv-count">Этот текст содержит элементы, которые редактор не поддерживает. Он сохранится без изменений.</span>
  </div>
{:else}
  <div class="zv-field adm-rich-field" role="group" aria-labelledby={`${uid}-label`}>
    <span id={`${uid}-label`}>{label}</span>
    <div class="adm-rich-text" class:adm-rich-text--invalid={error}>
      {#if editor && !disabled}
        <!-- Нажатие мышью не уводит фокус и выделение из текста. -->
        <div class="zv-block__format" role="toolbar" aria-label="Форматирование" tabindex="-1"
          onmousedown={(event) => { if ((event.target as HTMLElement).closest('button')) event.preventDefault(); }}>
          <button type="button" aria-label="Полужирный" aria-pressed={active('bold')}
            onclick={() => editor.chain().focus().toggleBold().run()}>Ж</button>
          <button type="button" class="adm-format-italic" aria-label="Курсив" aria-pressed={active('italic')}
            onclick={() => editor.chain().focus().toggleItalic().run()}>К</button>
          <button type="button" aria-pressed={active('link')} aria-expanded={linkOpen}
            onclick={toggleLink}>Ссылка</button>
          <button type="button" aria-label="Список" aria-pressed={active('bulletList')}
            onclick={() => editor.chain().focus().toggleBulletList().run()}>Список</button>
          <button type="button" aria-label="Нумерованный список" aria-pressed={active('orderedList')}
            onclick={() => editor.chain().focus().toggleOrderedList().run()}>Нумерованный список</button>
          <button type="button" aria-label="Заголовок" aria-pressed={active('heading')}
            onclick={toggleHeading}>Заголовок</button>
          <button type="button" aria-label="Цитата" aria-pressed={active('blockquote')}
            onclick={() => editor.chain().focus().toggleBlockquote().run()}>Цитата</button>
        </div>
        {#if linkOpen}
          <div class="adm-rich-text__link">
            <label class="zv-field" for={`${uid}-href`}>Адрес ссылки
              <input class="zv-input" id={`${uid}-href`} type="text" bind:value={linkValue} bind:this={linkInput}
                aria-invalid={linkError ? 'true' : undefined} aria-describedby={linkError ? `${uid}-href-error` : undefined}
                onkeydown={linkKey} />
            </label>
            <div class="adm-rich-text__link-actions">
              <button class="zv-btn zv-btn--admin zv-btn--primary" type="button" onclick={applyLink}>Применить</button>
              <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={removeLink}>Убрать</button>
            </div>
            {#if linkError}<span class="adm-field-error" id={`${uid}-href-error`} role="alert">{linkError}</span>{/if}
          </div>
        {/if}
      {/if}
      {#if !mod}<p class="adm-rich-text__status" role="status">Загрузка редактора</p>{/if}
      <div bind:this={host} class="adm-rich-text__host"></div>
    </div>
    {#if error}<span class="adm-field-error" id={`${uid}-error`} role="alert">{error}</span>{/if}
  </div>
{/if}
