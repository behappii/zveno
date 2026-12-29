/// <reference types="vite/client" />

// Svelte 5 remounts a changed component. Keep DOM references only during the
// update, including the short wait for a form that loads its data on mount.
type Field = HTMLInputElement | HTMLTextAreaElement;
const edited = new WeakSet<Field>();

function uniqueFields() {
  const fields = new Map<string, Field | null>();
  for (const field of document.querySelectorAll<Field>('input, textarea')) {
    if (!/^(text|textarea|email|search|tel|url)$/.test(field.type)
      || /one-time-code|cc-|password|secret|token/i.test([field.autocomplete, field.id, field.name].join(' '))) continue;
    const label = field.getAttribute('aria-label') || field.getAttribute('aria-labelledby')
      || Array.from(field.labels ?? [], label => label.textContent?.trim()).join(' ');
    if (!field.id && !field.name && !label) continue;
    const scope = field.closest('dialog, [aria-label][role="form"], section[aria-label], [data-zveno-island]');
    const form = field.form;
    const key = [scope?.tagName, scope?.id, scope?.getAttribute('aria-label'), scope?.getAttribute('data-zveno-island'),
      form?.tagName, form?.id, form?.name, form?.getAttribute('aria-label'), form?.getAttribute('action'),
      field.type, field.id, field.name, label].join('\0');
    // Repeated anonymous fields cannot safely be matched by position.
    fields.set(key, fields.has(key) ? null : field);
  }
  return fields;
}

let pending: { cancel(): void; restore(): void } | undefined;

function capture() {
  const url = location.href;
  const previous = [...uniqueFields()].filter((pair): pair is [string, Field] =>
    !!pair[1] && (edited.has(pair[1]) || pair[1] === document.activeElement));
  if (!previous.length) return;
  const focused = previous.find(([, field]) => field === document.activeElement)?.[1];
  const controller = new AbortController();
  const observer = new MutationObserver(restore);
  const timeout = setTimeout(cancel, 5000);
  function cancel() {
    clearTimeout(timeout);
    controller.abort();
    observer.disconnect();
    pending = undefined;
  }
  for (const event of ['input', 'popstate', 'hashchange', 'pagehide']) {
    window.addEventListener(event, cancel, { signal: controller.signal, capture: true });
  }
  function restore() {
    if (location.href !== url || document.querySelector('[role="alert"]')) return cancel();
    const removed = previous.filter(([, field]) => !field.isConnected);
    if (!removed.length) return cancel();
    const current = uniqueFields();
    if (removed.some(([key]) => !current.has(key))) {
      observer.observe(document.body, { childList: true, subtree: true });
      return;
    }
    cancel();
    for (const [key, field] of removed) {
      const next = current.get(key);
      if (!next || next.disabled || next.readOnly || edited.has(next) || location.href !== url) continue;
      if (edited.has(field)) {
        edited.add(next);
        if (next.value !== field.value) {
          next.value = field.value;
          next.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      if (field === focused && document.activeElement === document.body) {
        next.focus({ preventScroll: true });
        if (field.selectionStart !== null) next.setSelectionRange(field.selectionStart, field.selectionEnd);
      }
    }
  }
  return { cancel, restore };
}

document.addEventListener('input', ({ target }) => {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) edited.add(target);
}, true);
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', () => {
    pending?.cancel();
    pending = capture();
  });
  import.meta.hot.on('vite:error', () => pending?.cancel());
  import.meta.hot.on('vite:afterUpdate', () => pending?.restore());
}

export {};
