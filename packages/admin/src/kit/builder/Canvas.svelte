<script module lang="ts">
  export type InlineText = { text: string; multiline: boolean; maxLength?: number };
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { EmptyState, api } from '../index';
  import type { ContextTarget } from '../primitives/menu-action.ts';
  import type { BuilderDocument } from '../../../../block-kit/src/document.ts';
  import { acceptsDrag, droppedBlock, dropPlacement, startDrag, type DraggedBlock, type DropPlacement } from './drag.ts';
  import { createPreviewRequester } from './preview.ts';
  import type { Width } from './commands.ts';

  let {
    endpoint, document, title, slug, data, width, selectedId, disabled, labelFor, onselect, onfirst, ondropblock,
    canAppend, inlineText, ontext, oninlinedirty, oncontext, oncontextclose, previewLocale,
  }: {
    endpoint: string;
    document: BuilderDocument;
    title: string;
    slug?: string;
    previewLocale?: string;
    data?: Record<string, unknown>;
    width: Width;
    selectedId: string | null;
    disabled: boolean;
    labelFor: (id: string) => string;
    onselect: (id: string) => void;
    onfirst: () => void;
    ondropblock: (block: DraggedBlock, targetId: string, placement: DropPlacement) => void;
    canAppend: (id: string) => boolean;
    inlineText: (id: string) => InlineText | undefined;
    ontext: (id: string, value: string) => boolean;
    oninlinedirty?: (dirty: boolean) => void;
    oncontext?: (target: ContextTarget) => void;
    oncontextclose?: () => void;
  } = $props();

  const selector = '[data-builder-id]';
  let html = $state('');
  let error = $state('');
  let pending = $state(false);
  let retry = $state(0);
  let frame = $state<HTMLIFrameElement>();
  let firstBlock = $state<HTMLButtonElement>();
  let cleanFrame: (() => void) | undefined;
  let scroll = { x: 0, y: 0 };
  let savedFocus: string | null = null;
  let requestedFocus: { id: string; document: BuilderDocument; controller: AbortController } | undefined;
  let editing: {
    id: string;
    node: HTMLElement;
    surface: HTMLElement;
    field: HTMLInputElement | HTMLTextAreaElement;
  } | undefined;
  let deferredHtml: string | undefined;

  function showHtml(next: string) {
    if (editing) {
      deferredHtml = next;
      return;
    }
    if (next === html) return;
    const currentWindow = frame?.contentWindow;
    if (currentWindow && frame?.contentDocument?.URL === 'about:srcdoc') {
      scroll = { x: currentWindow.scrollX, y: currentWindow.scrollY };
      savedFocus = frame.ownerDocument.activeElement === frame
        ? frame.contentDocument.activeElement?.getAttribute('data-builder-id') ?? null : null;
    }
    html = next;
  }

  const preview = createPreviewRequester((input) => api.post<{ html: string }>(endpoint, input), (result) => {
    pending = result.pending;
    error = result.error ?? '';
    if (result.error) cancelFocusRequest();
    if (slug && result.error) showHtml('');
    if (result.html !== undefined) showHtml(result.html);
  });

  $effect(() => {
    retry;
    endpoint;
    if (!document.roots.length) {
      html = '';
      return;
    }
    const input = { document, title, slug, data, locale: previewLocale };
    pending = true;
    const timer = setTimeout(() => { void preview.request(input); }, 250);
    return () => {
      clearTimeout(timer);
      preview.invalidate();
    };
  });

  function selectInFrame(inner: Document, id: string | null) {
    for (const element of inner.querySelectorAll(selector)) {
      const selected = id === element.getAttribute('data-builder-id');
      element.toggleAttribute('data-builder-selected', selected);
      if (element !== editing?.node) element.setAttribute('aria-pressed', String(selected));
    }
  }

  function nodeAt(event: Event) {
    // Events come from the iframe's realm.
    const element = event.target as Element | null;
    return element?.closest?.<HTMLElement>(selector) ?? null;
  }

  export function focusNode(id: string) {
    frame?.contentDocument?.querySelector<HTMLElement>(`[data-builder-id="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
  }

  function canRestoreFocus(element: HTMLElement) {
    const outer = element.ownerDocument;
    return outer.activeElement === outer.body || outer.activeElement === element;
  }

  function cancelFocusRequest() {
    requestedFocus?.controller.abort();
    requestedFocus = undefined;
  }

  export function focusAfterAction(id?: string) {
    cancelFocusRequest();
    if (!id) {
      if (firstBlock && canRestoreFocus(firstBlock)) firstBlock.focus({ preventScroll: true });
      return;
    }
    if (selectedId !== id || !frame || !canRestoreFocus(frame)) return;
    focusNode(id);

    // The action may change the block's position in the next iframe document.
    const controller = new AbortController();
    requestedFocus = { id, document, controller };
    const cancelOnInteraction = { capture: true, signal: controller.signal };
    for (const owner of [frame.ownerDocument, frame.contentDocument]) {
      owner?.addEventListener('focusin', cancelFocusRequest, cancelOnInteraction);
      owner?.addEventListener('pointerdown', cancelFocusRequest, cancelOnInteraction);
    }
  }

  function openContext(node: HTMLElement, x: number, y: number) {
    const id = node.dataset.builderId;
    const inner = frame?.contentWindow;
    if (!id || !frame || !inner?.innerWidth || !inner.innerHeight || !oncontext) return;
    const box = frame.getBoundingClientRect();
    node.focus({ preventScroll: true });
    oncontext({
      id, x: box.left + x * box.width / inner.innerWidth, y: box.top + y * box.height / inner.innerHeight,
    });
  }

  function finishInlineEdit(save: boolean, restoreFocus: boolean) {
    if (!editing) return;
    const { id, node, surface, field } = editing;
    editing = undefined;
    const changed = save && ontext(id, field.value);
    oninlinedirty?.(false);
    field.remove();
    surface.classList.remove('zv-builder-inline-source');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', labelFor(id));
    node.setAttribute('aria-pressed', String(id === selectedId));
    if (restoreFocus) node.focus({ preventScroll: true });

    const previous = deferredHtml;
    deferredHtml = undefined;
    if (changed) preview.invalidate();
    else if (previous !== undefined) showHtml(previous);
  }

  function startInlineEdit(node: HTMLElement, pointer?: MouseEvent) {
    const id = node.dataset.builderId;
    const input = id && inlineText(id);
    if (disabled || editing || !id || !input) return false;
    const surface = node.querySelector<HTMLElement>(input.multiline ? ':scope > p' : ':scope > h2');
    if (!surface) return false;
    const inner = node.ownerDocument;
    const caret = pointer && inner.caretPositionFromPoint?.(pointer.clientX, pointer.clientY);
    const offset = caret && surface.contains(caret.offsetNode) ? caret.offset : input.text.length;
    const field = input.multiline ? inner.createElement('textarea') : inner.createElement('input');
    if ('rows' in field) field.rows = Math.max(3, Math.min(12, input.text.split('\n').length));
    else field.type = 'text';
    field.className = 'zv-builder-inline-editor';
    field.setAttribute('aria-label', labelFor(id));
    field.setAttribute('aria-description', input.multiline
      ? 'Enter сохраняет текст. Shift+Enter добавляет строку. Escape отменяет правку.'
      : 'Enter сохраняет заголовок. Escape отменяет правку.');
    if (input.maxLength !== undefined) field.maxLength = input.maxLength;
    field.value = input.text;
    field.addEventListener('input', () => oninlinedirty?.(field.value !== input.text));
    let composing = false;
    field.addEventListener('compositionstart', () => { composing = true; });
    field.addEventListener('compositionend', () => { composing = false; });
    const keyboardTarget: HTMLElement = field;
    keyboardTarget.addEventListener('keydown', (event) => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' || (event.key === 'Enter' && (!input.multiline || !event.shiftKey))) {
        event.preventDefault();
        finishInlineEdit(event.key === 'Enter', true);
      }
    });
    field.addEventListener('blur', () => {
      if (editing?.field === field) finishInlineEdit(true, false);
    });

    editing = { id, node, surface, field };
    node.draggable = false;
    node.removeAttribute('role');
    node.removeAttribute('aria-label');
    node.removeAttribute('aria-pressed');
    onselect(id);
    surface.after(field);
    surface.classList.add('zv-builder-inline-source');
    field.focus({ preventScroll: true });
    field.setSelectionRange(offset, offset);
    return true;
  }

  function attachFrame() {
    cleanFrame?.();
    const inner = frame?.contentDocument;
    if (!inner || inner.URL !== 'about:srcdoc') return;

    const request = requestedFocus;
    const revealFocus = request?.document === document && request.id === selectedId;
    const focusId = revealFocus ? request.id : savedFocus;
    cancelFocusRequest();

    for (const control of inner.querySelectorAll('a, button, input, select, textarea, [tabindex], [contenteditable]')) {
      control.setAttribute('tabindex', '-1');
    }
    let focus: HTMLElement | undefined;
    for (const node of inner.querySelectorAll<HTMLElement>(selector)) {
      const id = node.dataset.builderId ?? '';
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      node.setAttribute('aria-label', labelFor(id));
      const shortcuts = [inlineText(id) && 'Enter', oncontext && 'Shift+F10 ContextMenu'].filter(Boolean).join(' ');
      if (shortcuts) node.setAttribute('aria-keyshortcuts', shortcuts);
      if (id === focusId) focus = node;
    }
    selectInFrame(inner, selectedId);

    const events = new AbortController();
    const capture = { capture: true, signal: events.signal };
    cleanFrame = () => events.abort();
    const stop = (event: Event) => event.preventDefault();

    inner.addEventListener('click', (event) => {
      if (event.target === editing?.field) return;
      stop(event);
      const target = nodeAt(event);
      const id = target?.dataset.builderId;
      if (id) {
        target.focus({ preventScroll: true });
        onselect(id);
      }
    }, capture);
    inner.addEventListener('dblclick', (event) => {
      const target = nodeAt(event);
      if (target && startInlineEdit(target, event)) stop(event);
    }, capture);
    inner.addEventListener('auxclick', stop, capture);
    inner.addEventListener('contextmenu', (event) => {
      if (event.target === editing?.field) return;
      stop(event);
      const target = nodeAt(event);
      if (target && (event as PointerEvent).pointerType !== 'touch') openContext(target, event.clientX, event.clientY);
      else oncontextclose?.();
    }, capture);
    inner.addEventListener('scroll', () => oncontextclose?.(), capture);
    inner.addEventListener('submit', stop, capture);
    inner.addEventListener('keydown', (event) => {
      if (event.target === editing?.field) return;
      const target = nodeAt(event);
      const id = target?.dataset.builderId;
      if (!target || !id) return;
      if (oncontext && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
        stop(event);
        const box = target.getBoundingClientRect();
        openContext(target, Math.max(0, box.left), Math.min(inner.defaultView?.innerHeight ?? box.bottom, box.bottom));
      } else if (event.key === 'Enter' || event.key === ' ') {
        stop(event);
        if (event.key !== 'Enter' || !startInlineEdit(target)) onselect(id);
      }
    }, capture);

    let dropTarget: HTMLElement | null = null;
    function clearDrop() {
      dropTarget?.removeAttribute('data-builder-drop');
      dropTarget = null;
    }

    inner.addEventListener('dragstart', (event) => {
      const id = nodeAt(event)?.dataset.builderId;
      if (disabled || editing || !id) { stop(event); return; }
      startDrag(event, { id });
    }, capture);
    inner.addEventListener('pointerdown', (event) => {
      if (event.button !== 2) oncontextclose?.();
      const node = nodeAt(event);
      if (node) node.draggable = !disabled && !editing;
    }, capture);
    inner.addEventListener('dragover', (event) => {
      const target = nodeAt(event);
      const id = target?.dataset.builderId;
      if (!target || !id || editing || disabled || !acceptsDrag(event)) return;
      if (target !== dropTarget) clearDrop();
      dropTarget = target;
      target.dataset.builderDrop = dropPlacement(event, target, canAppend(id));
    }, capture);
    inner.addEventListener('dragleave', clearDrop, capture);
    inner.addEventListener('dragend', clearDrop, capture);
    inner.addEventListener('drop', (event) => {
      if (event.target === editing?.field) return;
      // Dropping an external file or link must not navigate the preview.
      stop(event);
      const block = !disabled && droppedBlock(event);
      const id = dropTarget?.dataset.builderId;
      const placement = dropTarget?.dataset.builderDrop;
      if (block && id && (placement === 'before' || placement === 'after' || placement === 'inside')) {
        ondropblock(block, id, placement);
      }
      clearDrop();
    }, capture);

    frame?.contentWindow?.scrollTo(scroll.x, scroll.y);
    if (focus && frame && canRestoreFocus(frame)) {
      focus.focus({ preventScroll: true });
      if (revealFocus) focus.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    savedFocus = null;
  }

  $effect(() => {
    // Track selection even when the frame still holds the initial about:blank document.
    const id = selectedId;
    const inner = frame?.contentDocument;
    if (inner?.URL === 'about:srcdoc') selectInFrame(inner, id);
  });

  onDestroy(() => {
    if (editing) oninlinedirty?.(false);
    cleanFrame?.();
    cancelFocusRequest();
    preview.invalidate();
  });
</script>

<section class="canvas" aria-labelledby="builder-canvas">
  <h2 class="adm-visually-hidden" id="builder-canvas">Холст</h2>
  <span class="adm-visually-hidden" role="status">{pending && document.roots.length ? 'Обновляем предпросмотр…' : ''}</span>
  {#if error && document.roots.length}
    <div class="preview-error">
      <p class="adm-error" role="alert">{error}</p>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => retry++}>Обновить предпросмотр</button>
    </div>
  {/if}
  {#if !document.roots.length}
    <div class="empty">
      <EmptyState title="Начните с первого блока" text="Выберите блок из библиотеки, чтобы увидеть его в теме сайта.">
        <button bind:this={firstBlock} class="zv-btn zv-btn--admin zv-btn--secondary" type="button"
          disabled={disabled} onclick={onfirst}>Добавить блок</button>
      </EmptyState>
    </div>
  {:else}
    <div class="canvas-scroll" onscroll={() => oncontextclose?.()}>
      {#if html}
        <iframe bind:this={frame} data-width={width} title="Предпросмотр страницы"
          srcdoc={html} sandbox="allow-same-origin" onload={attachFrame}></iframe>
      {/if}
    </div>
  {/if}
</section>

<style>
  .canvas {
    min-width: 0;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    background: var(--bg);
  }

  .preview-error {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-12);
    border-bottom: 1px solid var(--line);
  }

  .empty {
    display: grid;
    align-content: safe center;
    flex: 1;
    overflow: auto;
    padding: var(--space-12);
  }

  .canvas-scroll {
    display: flex;
    flex: 1;
    min-height: 0;
    justify-content: safe center;
    overflow: auto;
    container: preview / inline-size;
    background: var(--line-soft);
  }

  iframe {
    --preview-zoom: 1;
    display: block;
    box-sizing: content-box;
    border: 0;
    flex: none;
    width: 100%;
    height: 100%;
    zoom: var(--preview-zoom);
    background: var(--bg);
  }

  iframe[data-width="390"] { width: 390px; }
  iframe[data-width="768"] { width: 768px; }
  iframe[data-width="1280"] { width: 1280px; }

  @container preview (width < 1280px) {
    iframe[data-width="1280"] { --preview-zoom: 0.8; }
  }

  @container preview (width < 1024px) {
    iframe[data-width="1280"] { --preview-zoom: 0.6; }
  }

  @container preview (width < 768px) {
    iframe[data-width="1280"] { --preview-zoom: 0.5; }
    iframe[data-width="768"] { --preview-zoom: 0.8; }
  }

  @container preview (width < 640px) {
    iframe[data-width="1280"] { --preview-zoom: 0.4; }
    iframe[data-width="768"] { --preview-zoom: 0.65; }
  }

  @container preview (width < 510px) {
    iframe[data-width="1280"] { --preview-zoom: 0.35; }
    iframe[data-width="768"] { --preview-zoom: 0.58; }
  }

  @container preview (width < 448px) {
    iframe[data-width="1280"] { --preview-zoom: 0.3; }
    iframe[data-width="768"] { --preview-zoom: 0.5; }
  }

  @container preview (width < 384px) {
    iframe[data-width="1280"] { --preview-zoom: 0.25; }
    iframe[data-width="768"] { --preview-zoom: 0.4; }
  }

  @container preview (width < 390px) {
    iframe[data-width="390"] { --preview-zoom: 0.8; }
  }

  @container preview (width < 312px) {
    iframe[data-width="390"] { --preview-zoom: 0.6; }
  }
</style>
