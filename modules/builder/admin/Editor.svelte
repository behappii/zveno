<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { ApiFailure, api, can, navigate, session, setNavigationGuard } from '../../../packages/admin/src/kit/index';
  import type { BuilderNode } from '../../../packages/block-kit/src/document.ts';
  import { allowsChildType, type BuilderStyle } from '../../../packages/block-kit/src/layout.ts';
  import type { CatalogItem } from '../../../packages/block-kit/src/catalog.ts';
  import type { DocumentRecord } from '../src/store.ts';
  import Canvas, { type InlineText } from './Canvas.svelte';
  import Inspector from './Inspector.svelte';
  import Layers from './Layers.svelte';
  import Library from './Library.svelte';
  import Samples from './Samples.svelte';
  import Toolbar, { type Width } from './Toolbar.svelte';
  import { isContainer, locate, subtreeIds, type Destination } from './commands.ts';
  import type { DraggedBlock, DropPlacement } from './drag.ts';
  import { availableBlocks, catalogPath, documentsPath, editableField, pagesPath, publicPath, type CatalogResponse } from './pages.ts';
  import { createEditorSession, type EditorSession } from './session.ts';

  let { params }: { params: { id: string } } = $props();

  const canEdit = $derived(can($session?.user ?? null, 'builder.edit'));
  const canPublish = $derived(can($session?.user ?? null, 'builder.publish'));
  const endpoint = $derived(`${documentsPath}/${encodeURIComponent(params.id)}`);
  let editor = $state<EditorSession>();
  let catalog = $state<CatalogResponse>();
  let record = $state<DocumentRecord>();
  let slug = $state<string>();
  let loadError = $state('');
  let reloadError = $state('');
  let loadAttempt = $state(0);
  let reloading = $state(false);
  let leaving = $state(false);
  let width = $state<Width>('768');
  let widthChosen = false;
  let insertion = $state<Destination | null>(null);
  let library = $state<Library>();
  let layers = $state<Layers>();

  const blocks = $derived(new Map(catalog?.blocks.map((item) => [item.key, item])));
  const roots = $derived($editor?.history.document.roots ?? []);
  const selected = $derived($editor?.history.selectedId ? locate(roots, $editor.history.selectedId) : undefined);
  const position = $derived(selected ? selected.siblings.indexOf(selected.node) : -1);
  const disabled = $derived(Boolean($editor?.publishing || reloading || leaving || !canEdit));
  const cannotEditSelection = $derived(blockedByAncestor(selected?.parentId));
  const canChangeSelection = $derived(Boolean(selected && editor?.canChangeSubtree(selected.node.id)));
  const selectionInColumns = $derived(selected?.parentId
    ? locate(roots, selected.parentId)?.node.type === 'builder/columns' : false);
  const canRemoveSelection = $derived(Boolean(selected && canChangeSelection
    && (!selectionInColumns || selected.siblings.length > 2)));
  const canDuplicateSelection = $derived(Boolean(selected && canChangeSelection
    && (!selectionInColumns || selected.siblings.length < 4)));
  const selectedErrors = $derived(selected ? errorsAt(selected.path, $editor?.error?.fields) : {});
  const insertionNode = $derived(insertion?.beforeId ? locate(roots, insertion.beforeId)?.node : undefined);
  const insertionParent = $derived(insertion?.parentId ? locate(roots, insertion.parentId)?.node : undefined);
  const insertionLabel = $derived(!insertion ? null
    : insertionNode ? `Перед блоком «${labelFor(insertionNode)}»`
    : insertionParent ? `Внутрь блока «${labelFor(insertionParent)}»` : 'В конец страницы');
  const libraryBlocks = $derived((catalog?.blocks ?? []).filter(({ key }) =>
    allowsChildType(insertionParent?.type, key)));

  function message(cause: unknown) {
    return cause instanceof ApiFailure ? cause.message : 'Не удалось загрузить страницу.';
  }

  $effect(() => {
    if (!canEdit) return;
    loadAttempt;
    const url = endpoint;
    let active = true;
    let current: EditorSession | undefined;
    Promise.all([
      api.get<DocumentRecord>(url),
      api.get<CatalogResponse>(catalogPath),
    ]).then(([document, descriptions]) => {
      if (!active) return;
      descriptions.blocks = availableBlocks(descriptions, document);
      slug = undefined;
      current = createEditorSession(document, {
        save: (input) => api.put<DocumentRecord>(`${url}/draft`, input),
        publish: (expectedRevision) => api.post<DocumentRecord>(`${url}/publish`, { expectedRevision }),
      }, new Map(descriptions.blocks.map((block) => [block.key, block])));
      record = document;
      catalog = descriptions;
      editor = current;
    }).catch((cause) => {
      if (active) loadError = message(cause);
    });
    return () => {
      active = false;
      current?.dispose();
    };
  });

  onMount(() => {
    const narrow = window.matchMedia('(max-width: 720px)');
    const fitViewport = () => {
      if (!widthChosen) width = narrow.matches ? '390' : '768';
    };
    fitViewport();
    narrow.addEventListener('change', fitViewport);
    const dirty = () => editor ? get(editor).dirty : false;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    setNavigationGuard(() => !dirty() || window.confirm('Уйти со страницы и потерять несохранённые изменения?'));
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      leaving = false;
      setNavigationGuard(null);
      narrow.removeEventListener('change', fitViewport);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  });

  async function backToAdmin() {
    if (leaving) return;
    if (editor && $editor?.dirty && !$editor.error) {
      leaving = true;
      const saved = await editor.flush();
      if (!leaving) return; // Страница уже закрыта другим переходом.
      leaving = false;
      if (!saved) return;
    }
    // При повторном выходе после ошибки сработает защита несохранённых правок.
    navigate(pagesPath);
  }

  function labelFor(node: BuilderNode) {
    return blocks.get(node.type)?.label ?? node.type;
  }

  function previewLabel(id: string) {
    const found = locate(roots, id);
    return found ? labelFor(found.node) : 'Блок страницы';
  }

  function errorsAt(path: string, fields: Record<string, string> | undefined) {
    const base = `document.${path}`;
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields ?? {})) {
      if (key === base || key === `${base}.props`) result[''] = value;
      else if (key.startsWith(`${base}.props.`)) result[key.slice(base.length + '.props.'.length)] = value;
    }
    return result;
  }

  function blockedByAncestor(parentId: string | undefined) {
    while (parentId) {
      const parent = locate(roots, parentId);
      if (!parent || !knownVersion(parent.node)) return true;
      parentId = parent.parentId;
    }
    return false;
  }

  function knownVersion(node: BuilderNode) {
    return blocks.get(node.type)?.version === node.version;
  }

  function canAppend(node: BuilderNode) {
    const position = locate(roots, node.id);
    return Boolean(position && !blockedByAncestor(position.parentId) && isContainer(node, blocks));
  }

  function canAppendTo(id: string) {
    const target = locate(roots, id);
    return Boolean(target && canAppend(target.node));
  }

  function initialProps({ fields }: CatalogItem) {
    const result: Record<string, unknown> = {};
    for (const field of fields) {
      if (field.type === 'select') result[field.name] = field.options[0]?.value;
      else if (field.required && field.type === 'boolean') result[field.name] = false;
      else if (field.required && field.type === 'url') result[field.name] = '#';
      else if (field.required && (field.type === 'text' || field.type === 'textarea')) {
        result[field.name] = field.label.slice(0, field.maxLength ?? 300);
      }
    }
    return result;
  }

  function openLibrary(destination: Destination = {}) {
    if (disabled || blockedByAncestor(destination.parentId)) return;
    insertion = destination;
    library?.focusSearch();
  }

  function add(key: string, destination: Destination) {
    if (disabled || blockedByAncestor(destination.parentId)) return;
    const item = blocks.get(key);
    if (!item || item.fields.some((field) => !editableField(field.type))) return;
    const node: BuilderNode = { id: crypto.randomUUID(), type: key, version: item.version, props: initialProps(item) };
    if (key === 'builder/columns') {
      const column = blocks.get('builder/column');
      if (!column) return;
      node.children = Array.from({ length: 2 }, () => ({
        id: crypto.randomUUID(), type: column.key, version: column.version, props: initialProps(column),
      }));
    }
    if (editor?.command({ kind: 'insert', node, ...destination })) insertion = null;
  }

  function addFromLibrary(key: string) {
    add(key, insertion ?? {});
  }

  async function focusNode(id: string) {
    await tick();
    layers?.focusNode(id);
  }

  function moveTo(id: string, destination: Destination) {
    if (disabled || !locate(roots, id)) return;
    editor?.command({ kind: 'move', id, ...destination });
    void focusNode(id);
  }

  function canMoveTo(id: string, destination: Destination) {
    return Boolean(!disabled && editor?.canApply({ kind: 'move', id, ...destination }));
  }

  function dropBlock(block: DraggedBlock, targetId?: string, placement: DropPlacement = 'before') {
    if (disabled) return;
    const target = targetId ? locate(roots, targetId) : undefined;
    if (targetId && !target) return;
    const destination: Destination = placement === 'inside'
      ? { parentId: targetId }
      : {
        parentId: target?.parentId,
        beforeId: target && placement === 'after' ? target.siblings[target.siblings.indexOf(target.node) + 1]?.id : targetId,
      };
    if ('type' in block) add(block.type, destination);
    else moveTo(block.id, destination);
  }

  function move(delta: -1 | 1) {
    if (!selected || disabled || cannotEditSelection) return;
    const to = position + delta;
    if (to < 0 || to >= selected.siblings.length) return;
    const id = selected.node.id;
    const beforeId = selected.siblings[delta < 0 ? to : to + 1]?.id;
    moveTo(id, { parentId: selected.parentId, beforeId });
  }

  function editField(name: string, value: string | boolean, grouped: boolean) {
    if (!selected || disabled || cannotEditSelection) return;
    updateField(selected.node, name, value, grouped);
  }

  function updateField(node: BuilderNode, name: string, value: string | boolean, grouped = false) {
    const field = blocks.get(node.type)?.fields.find((candidate) => candidate.name === name);
    if (!field) return false;
    const props = { ...node.props };
    if (value === '' && !field.required) delete props[name];
    else props[name] = value;
    return editor?.command({ kind: 'update', id: node.id, props }, grouped ? `${node.id}:${name}` : undefined) ?? false;
  }

  function inlineText(id: string): InlineText | undefined {
    const target = locate(roots, id);
    if (!target || !knownVersion(target.node) || blockedByAncestor(target.parentId)) return;
    const { type, props } = target.node;
    if (type !== 'builder/heading' && type !== 'builder/text') return;
    const field = blocks.get(type)?.fields.find((field) => field.name === 'text');
    if (field?.type !== 'text' && field?.type !== 'textarea') return;
    return { text: typeof props.text === 'string' ? props.text : '', multiline: field.type === 'textarea', maxLength: field.maxLength };
  }

  function saveInlineText(id: string, value: string) {
    if (disabled || !inlineText(id)) return false;
    const target = locate(roots, id);
    return target ? updateField(target.node, 'text', value) : false;
  }

  function editStyle(style: BuilderStyle) {
    if (!selected || disabled || cannotEditSelection) return;
    editor?.command({ kind: 'style', id: selected.node.id, style });
  }

  function duplicate() {
    if (!selected || disabled || !canDuplicateSelection) return;
    const ids = subtreeIds(selected.node).map(() => crypto.randomUUID());
    if (editor?.command({ kind: 'duplicate', id: selected.node.id, ids })) void focusNode(ids[0]);
  }

  function remove() {
    if (!selected || disabled || !canRemoveSelection) return;
    const parent = selected.parentId ? locate(roots, selected.parentId)?.node : undefined;
    const next = selected.siblings[position + 1] ?? selected.siblings[position - 1] ?? parent;
    if (!editor?.command({ kind: 'remove', id: selected.node.id })) return;
    if (next) {
      editor?.select(next.id);
      void focusNode(next.id);
    } else {
      library?.focusSearch();
    }
  }

  function download() {
    if (!record || !$editor) return;
    const { kind, key, locale } = record;
    const { title, document } = $editor.history;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ kind, key, locale, title, document }, null, 2)], {
      type: 'application/json',
    }));
    const anchor = window.document.createElement('a');
    anchor.download = `${key}-${locale}.json`;
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function reloadLatest() {
    if (!editor || reloading) return;
    reloading = true;
    reloadError = '';
    try {
      const latest = await api.get<DocumentRecord>(endpoint);
      editor.reload(latest);
      record = latest;
      insertion = null;
    } catch (cause) {
      reloadError = message(cause);
    } finally {
      reloading = false;
    }
  }
</script>

{#snippet backButton()}
  <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary"
    disabled={leaving || reloading || $editor?.publishing} onclick={backToAdmin}>
    <span aria-hidden="true">←&nbsp;</span>Назад в админку
  </button>
{/snippet}

{#if !canEdit}
  <div class="adm-actions">{@render backButton()}</div>
  <p class="adm-error" role="alert">У вас нет доступа к страницам конструктора.</p>
{:else if loadError}
  <p class="adm-error" role="alert">{loadError}</p>
  <div class="adm-actions">
    {@render backButton()}
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { loadError = ''; loadAttempt++; }}>
      Повторить
    </button>
  </div>
{:else if editor && $editor && record && catalog}
  <div class="editor">
    <Toolbar {backButton} title={$editor.history.title} titleError={$editor.error?.fields?.title}
      locale={record.locale} url={publicPath(record, catalog, slug)} state={$editor.state} dirty={$editor.dirty}
      revision={$editor.revision} publishedRevision={$editor.publishedRevision} publishing={$editor.publishing}
      {disabled} {canPublish} {width} canUndo={Boolean($editor.history.past.length)} canRedo={Boolean($editor.history.future.length)}
      onwidth={(value) => { widthChosen = true; width = value; }} ontitle={(title) => editor?.rename(title)} onblur={() => editor?.endEdit()}
      onundo={() => editor?.undo()} onredo={() => editor?.redo()} onsave={() => { void editor?.flush(); }}
      onpublish={() => { if (canPublish) void editor?.publish(); }} />

    {#if $editor.error || reloadError}
      <section class="error-card" aria-label="Ошибка сохранения или публикации">
        <p class="adm-error" role="alert">{reloadError || $editor.error?.message}</p>
        {#if $editor.state === 'conflict'}
          <p class="adm-notice">Скачайте свой черновик, чтобы сохранить правки, перед загрузкой актуальной версии.</p>
          <div class="adm-actions">
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={download}>Скачать локальный JSON</button>
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={reloading} onclick={reloadLatest}>
              {reloading ? 'Загружаем версию…' : 'Загрузить актуальную версию'}
            </button>
          </div>
        {:else if $editor.error?.fields}
          <ul class="error-list">
            {#each Array.from(new Set(Object.values($editor.error.fields))) as error (error)}
              <li>{error}</li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    <div class="workspace">
      <div class="tools">
        <Library blocks={libraryBlocks} {insertionLabel} {disabled} bind:this={library}
          onadd={addFromLibrary} oncancel={() => { insertion = null; }} />
        <Layers {roots} selectedId={$editor.history.selectedId} beforeId={insertion?.beforeId} bind:this={layers}
          {disabled} {labelFor} {canAppend} onselect={(id) => editor?.select(id)} oninsert={openLibrary}
          ondropblock={dropBlock} onmove={moveTo} oncanmove={canMoveTo} />
      </div>
      <div class="preview">
        {#if record.kind === 'template'}
          <Samples target={record.key} locale={record.locale} bind:slug />
        {/if}
        {#if record.kind === 'page' || slug}
          {#key slug}
            <Canvas endpoint={`${endpoint}/preview`} document={$editor.history.document} title={$editor.history.title} {slug} {width} {disabled}
              selectedId={$editor.history.selectedId} labelFor={previewLabel} onselect={(id) => { if (locate(roots, id)) editor?.select(id); }}
              onfirst={() => openLibrary()} ondropblock={dropBlock} canAppend={canAppendTo}
              {inlineText} ontext={saveInlineText} />
          {/key}
        {/if}
      </div>
      <div class="properties">
        <Inspector node={selected?.node} block={selected && blocks.get(selected.node.type)} errors={selectedErrors}
          disabled={disabled || cannotEditSelection} canMoveUp={position > 0}
          canMoveDown={Boolean(selected && position < selected.siblings.length - 1)}
          canChangeSubtree={canChangeSelection} canRemove={canRemoveSelection} canDuplicate={canDuplicateSelection}
          onfield={editField} onstyle={editStyle}
          onblur={() => editor?.endEdit()} onmove={move} onduplicate={duplicate} onremove={remove} />
      </div>
    </div>
  </div>
{:else}
  <div class="adm-actions">{@render backButton()}</div>
  <p class="adm-notice" role="status">Загружаем страницу…</p>
{/if}

<style>
  .editor {
    container: editor / inline-size;
    display: grid;
    gap: var(--space-12);
  }

  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-12);
    align-items: start;
  }

  .tools, .properties, .error-card {
    border: 1px solid var(--line);
    border-radius: var(--radius-button);
    background: var(--bg);
    min-width: 0;
  }

  .preview { display: grid; min-width: 0; gap: var(--space-12); }

  .error-card {
    display: grid;
    gap: var(--space-8);
    padding: var(--space-12);
    overflow-wrap: anywhere;
  }

  .error-list { margin: 0; }

  @container editor (width >= 630px) {
    .workspace { grid-template-columns: 188px minmax(0, 1fr); }
    .properties { grid-column: 2; }
  }

  @container editor (width >= 915px) {
    .workspace { grid-template-columns: minmax(184px, 1fr) minmax(420px, 3.8fr) minmax(220px, 1.15fr); }
    .properties { grid-column: auto; }
  }
</style>
