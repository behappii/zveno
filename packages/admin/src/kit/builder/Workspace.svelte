<script lang="ts">
  import { tick } from 'svelte';
  import { editableField } from '../block-fields/fields.ts';
  import ContextMenu from '../primitives/ContextMenu.svelte';
  import type { ContextTarget, MenuAction } from '../primitives/menu-action.ts';
  import { blockActions, columnLimits } from './block-actions.ts';
  import type { EditorView } from './view.ts';
  import type { EditorCommands, History } from './commands.ts';
  import type { BuilderNode } from '../../../../block-kit/src/document.ts';
  import { allowsChildType, type BuilderStyle } from '../../../../block-kit/src/layout.ts';
  import type { CatalogItem } from '../../../../block-kit/src/catalog.ts';
  import Canvas, { type InlineText } from './Canvas.svelte';
  import Inspector from './Inspector.svelte';
  import Layers from './Layers.svelte';
  import Library from './Library.svelte';
  import { isContainer, locate, type Destination } from './commands.ts';
  import type { DraggedBlock, DropPlacement } from './drag.ts';

  let {
    editor, history, catalog, endpoint, title, locale, view, disabled, errors, flat = false, slug, data, showPreview = true,
    oninlinedirty, previewLocale,
  }: {
    editor: EditorCommands;
    history: History;
    catalog: readonly CatalogItem[];
    endpoint: string;
    title: string;
    locale: string;
    view: EditorView;
    disabled: boolean;
    errors?: Record<string, string>;
    flat?: boolean;
    slug?: string;
    data?: Record<string, unknown>;
    showPreview?: boolean;
    previewLocale?: string;
    oninlinedirty?: (dirty: boolean) => void;
  } = $props();

  const drawer = $derived($view.compact && ($view.left || $view.right));
  let insertion = $state<Destination | null>(null);
  let library = $state<Library>();
  let layers = $state<Layers>();
  let inspector = $state<Inspector>();
  let canvas = $state<Canvas>();

  const blocks = $derived(new Map(catalog.map((item) => [item.key, item])));
  const document = $derived(history.document);
  const roots = $derived(document.roots);
  const width = $derived($view.width);
  const preview = $derived({ document, endpoint, slug, data, width, previewLocale });
  let context = $state.raw<{ target: ContextTarget; items: readonly MenuAction[]; preview: typeof preview } | null>(null);
  const activeContext = $derived(context?.preview === preview && showPreview && !drawer
    && context.target.id === history.selectedId ? context : null);
  $effect(() => {
    if (context && !activeContext) context = null;
  });

  const selected = $derived(history.selectedId ? locate(roots, history.selectedId) : undefined);
  const cannotEditSelection = $derived(blockedByAncestor(selected?.parentId));
  const canChangeSelection = $derived(Boolean(selected && editor.canChangeSubtree(selected.node.id)));
  const selectedLimits = $derived(selected && columnLimits(roots, selected));
  const selectedActions = $derived(selected ? actionsFor(selected.node.id) : []);
  const selectedErrors = $derived(selected ? errorsAt(selected.path, errors) : {});
  const insertionNode = $derived(insertion?.beforeId ? locate(roots, insertion.beforeId)?.node : undefined);
  const insertionParent = $derived(insertion?.parentId ? locate(roots, insertion.parentId)?.node : undefined);
  const insertionLabel = $derived(!insertion ? null
    : insertionNode ? `Перед блоком «${labelFor(insertionNode)}»`
    : insertionParent ? `Внутрь блока «${labelFor(insertionParent)}»` : 'В конец страницы');
  const libraryBlocks = $derived(catalog.filter(({ key }) =>
    allowsChildType(insertionParent?.type, key)));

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
    return Boolean(!flat && position && !blockedByAncestor(position.parentId) && isContainer(node, blocks));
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

  async function openLibrary(destination: Destination = {}) {
    if (disabled || blockedByAncestor(destination.parentId)) return;
    insertion = destination;
    view.showLibrary();
    await tick();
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
    if (editor.command({ kind: 'insert', node, ...destination })) {
      insertion = null;
      if ($view.compact) view.closeDrawer();
    }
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
    editor.command({ kind: 'move', id, ...destination });
    void focusNode(id);
  }

  function canMoveTo(id: string, destination: Destination) {
    return Boolean(!disabled && editor.canApply({ kind: 'move', id, ...destination }));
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

  function editField(props: Record<string, unknown>, group?: string) {
    if (!selected || disabled || cannotEditSelection) return;
    const id = selected.node.id;
    editor.command({ kind: 'update', id, props }, group && `${id}:${group}`);
  }

  function updateField(node: BuilderNode, name: string, value: string) {
    const field = blocks.get(node.type)?.fields.find((candidate) => candidate.name === name);
    if (!field) return false;
    const props = { ...node.props };
    if (value === '' && !field.required) delete props[name];
    else props[name] = value;
    return editor.command({ kind: 'update', id: node.id, props });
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
    editor.command({ kind: 'style', id: selected.node.id, style });
  }

  async function focusAfterAction(next?: string) {
    await tick();
    if ($view.right) inspector?.focusActions();
    else if ($view.left) {
      if (next) layers?.focusNode(next);
      else library?.focusSearch();
    } else canvas?.focusAfterAction(next);
  }

  function actionsFor(id: string): MenuAction[] {
    return blockActions(id, { history, editor, disabled: () => disabled, focus: focusAfterAction });
  }

  function openContext(target: ContextTarget) {
    if (!locate(roots, target.id)) {
      void closeContext();
      return;
    }
    editor.select(target.id);
    context = { target, items: actionsFor(target.id), preview };
  }

  async function closeContext(restoreFocus = false) {
    const current = context;
    context = null;
    if (!restoreFocus || !current) return;
    await tick();
    if (!context && current.preview === preview && locate(roots, current.target.id)) canvas?.focusNode(current.target.id);
  }
</script>

<ContextMenu target={activeContext?.target ?? null} items={activeContext?.items ?? []} onclose={closeContext} />
<div class="workspace" class:compact={$view.compact}>
  {#if drawer}
    <button class="backdrop" type="button" tabindex="-1" aria-label="Закрыть панель" onclick={view.closeDrawer}></button>
  {/if}
  <div class="tools" id="builder-tools" hidden={!$view.left}>
    <Library blocks={libraryBlocks} {insertionLabel} {disabled} bind:this={library}
      onadd={addFromLibrary} oncancel={() => { insertion = null; }} />
    <Layers {roots} selectedId={history.selectedId} beforeId={insertion?.beforeId} bind:this={layers}
      {disabled} {labelFor} {canAppend} onselect={(id) => editor.select(id)} oninsert={openLibrary}
      ondropblock={dropBlock} onmove={moveTo} oncanmove={canMoveTo} />
  </div>
  <div class="preview" inert={drawer}>
    {#if showPreview}
      {#key flat ? null : slug}
        <Canvas bind:this={canvas} {endpoint} {document} {title} {slug} {data} {width} {disabled}
          selectedId={history.selectedId} labelFor={previewLabel} onselect={(id) => { if (locate(roots, id)) editor.select(id); }}
          onfirst={() => openLibrary()} ondropblock={dropBlock} canAppend={canAppendTo}
          {inlineText} ontext={saveInlineText} {oninlinedirty} oncontext={openContext} oncontextclose={closeContext}
          {previewLocale} />
      {/key}
    {:else}
      <p class="adm-notice" role="status">Выберите объект в меню «Предпросмотр», чтобы увидеть шаблон.</p>
    {/if}
  </div>
  <div class="properties" id="builder-inspector" hidden={!$view.right}>
    <Inspector bind:this={inspector} {locale} {flat} visible={$view.right} node={selected?.node}
      block={selected && blocks.get(selected.node.type)} errors={selectedErrors} disabled={disabled || cannotEditSelection}
      actions={selectedActions} canChangeSubtree={canChangeSelection}
      columnsLimited={Boolean(selectedLimits?.remove || selectedLimits?.duplicate)}
      onfield={editField} onstyle={editStyle} onblur={() => editor.endEdit()} />
  </div>
</div>

<style>
  .workspace, .preview {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .workspace { position: relative; }
  .preview { flex-direction: column; }
  .preview p { margin: auto; padding: var(--space-12); }
  .tools, .properties {
    flex: none;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--bg);
    box-sizing: border-box;
  }
  .tools { width: clamp(220px, 18vw, 280px); border-right: 1px solid var(--line); }
  .properties { width: clamp(260px, 21vw, 340px); border-left: 1px solid var(--line); }
  .compact .tools, .compact .properties {
    position: absolute;
    inset-block: 0;
    width: min(340px, 100% - var(--control-admin));
    z-index: 2;
  }
  .compact .tools { left: 0; }
  .compact .properties { right: 0; }
  .backdrop {
    position: absolute;
    inset: 0;
    z-index: 1;
    background: var(--ink);
    opacity: 0.25;
    border: 0;
    cursor: pointer;
  }
</style>
