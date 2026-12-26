<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { editableField } from '../block-fields/fields.ts';
  import type { EditorCommands, History, Width } from './commands.ts';
  import type { BuilderNode } from '../../../../block-kit/src/document.ts';
  import { allowsChildType, type BuilderStyle } from '../../../../block-kit/src/layout.ts';
  import type { CatalogItem } from '../../../../block-kit/src/catalog.ts';
  import Canvas, { type InlineText } from './Canvas.svelte';
  import Inspector from './Inspector.svelte';
  import Layers from './Layers.svelte';
  import Library from './Library.svelte';
  import { isContainer, locate, subtreeIds, type Destination } from './commands.ts';
  import type { DraggedBlock, DropPlacement } from './drag.ts';

  let {
    editor, history, catalog, endpoint, title, locale, width, disabled, errors, flat = false, slug, data, samples, showPreview = true,
    oninlinedirty,
  }: {
    editor: EditorCommands;
    history: History;
    catalog: readonly CatalogItem[];
    endpoint: string;
    title: string;
    locale: string;
    width: Width;
    disabled: boolean;
    errors?: Record<string, string>;
    flat?: boolean;
    slug?: string;
    data?: Record<string, unknown>;
    samples?: Snippet;
    showPreview?: boolean;
    oninlinedirty?: (dirty: boolean) => void;
  } = $props();

  let insertion = $state<Destination | null>(null);
  let library = $state<Library>();
  let layers = $state<Layers>();

  const blocks = $derived(new Map(catalog.map((item) => [item.key, item])));
  const roots = $derived(history.document.roots);
  const selected = $derived(history.selectedId ? locate(roots, history.selectedId) : undefined);
  const position = $derived(selected ? selected.siblings.indexOf(selected.node) : -1);
  const cannotEditSelection = $derived(blockedByAncestor(selected?.parentId));
  const canChangeSelection = $derived(Boolean(selected && editor.canChangeSubtree(selected.node.id)));
  const selectionInColumns = $derived(selected?.parentId
    ? locate(roots, selected.parentId)?.node.type === 'builder/columns' : false);
  const canRemoveSelection = $derived(Boolean(selected && canChangeSelection
    && (!selectionInColumns || selected.siblings.length > 2)));
  const canDuplicateSelection = $derived(Boolean(selected && canChangeSelection
    && (!selectionInColumns || selected.siblings.length < 4)));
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
    if (editor.command({ kind: 'insert', node, ...destination })) insertion = null;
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

  function move(delta: -1 | 1) {
    if (!selected || disabled || cannotEditSelection) return;
    const to = position + delta;
    if (to < 0 || to >= selected.siblings.length) return;
    const id = selected.node.id;
    const beforeId = selected.siblings[delta < 0 ? to : to + 1]?.id;
    moveTo(id, { parentId: selected.parentId, beforeId });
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

  function duplicate() {
    if (!selected || disabled || !canDuplicateSelection) return;
    const ids = subtreeIds(selected.node).map(() => crypto.randomUUID());
    if (editor.command({ kind: 'duplicate', id: selected.node.id, ids })) void focusNode(ids[0]);
  }

  function remove() {
    if (!selected || disabled || !canRemoveSelection) return;
    const parent = selected.parentId ? locate(roots, selected.parentId)?.node : undefined;
    const next = selected.siblings[position + 1] ?? selected.siblings[position - 1] ?? parent;
    if (!editor.command({ kind: 'remove', id: selected.node.id })) return;
    if (next) {
      editor.select(next.id);
      void focusNode(next.id);
    } else {
      library?.focusSearch();
    }
  }
</script>

<div class="editor">
  <div class="workspace">
    <div class="tools">
      <Library blocks={libraryBlocks} {insertionLabel} {disabled} bind:this={library}
        onadd={addFromLibrary} oncancel={() => { insertion = null; }} />
      <Layers {roots} selectedId={history.selectedId} beforeId={insertion?.beforeId} bind:this={layers}
        {disabled} {labelFor} {canAppend} onselect={(id) => editor.select(id)} oninsert={openLibrary}
        ondropblock={dropBlock} onmove={moveTo} oncanmove={canMoveTo} />
    </div>
    <div class="preview">
      {@render samples?.()}
      {#if showPreview}
        {#key slug}
          <Canvas {endpoint} document={history.document} {title} {slug} {data} {width} {disabled}
            selectedId={history.selectedId} labelFor={previewLabel} onselect={(id) => { if (locate(roots, id)) editor.select(id); }}
            onfirst={() => openLibrary()} ondropblock={dropBlock} canAppend={canAppendTo}
            {inlineText} ontext={saveInlineText} {oninlinedirty} />
        {/key}
      {/if}
    </div>
    <div class="properties">
      <Inspector {locale} {flat} node={selected?.node} block={selected && blocks.get(selected.node.type)} errors={selectedErrors}
        disabled={disabled || cannotEditSelection} canMoveUp={position > 0}
        canMoveDown={Boolean(selected && position < selected.siblings.length - 1)}
        canChangeSubtree={canChangeSelection} canRemove={canRemoveSelection} canDuplicate={canDuplicateSelection}
        onfield={editField} onstyle={editStyle}
        onblur={() => editor.endEdit()} onmove={move} onduplicate={duplicate} onremove={remove} />
    </div>
  </div>
</div>

<style>
  .editor {
    container: editor / inline-size;
    min-width: 0;
  }

  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-12);
    align-items: start;
  }

  .tools, .properties {
    border: 1px solid var(--line);
    border-radius: var(--radius-button);
    background: var(--bg);
    min-width: 0;
  }

  .preview { display: grid; min-width: 0; gap: var(--space-12); }

  @container editor (width >= 630px) {
    .workspace { grid-template-columns: 188px minmax(0, 1fr); }
    .properties { grid-column: 2; }
  }

  @container editor (width >= 915px) {
    .workspace { grid-template-columns: minmax(184px, 1fr) minmax(420px, 3.8fr) minmax(220px, 1.15fr); }
    .properties { grid-column: auto; }
  }
</style>
