import type { JSONContent } from '@tiptap/core';
import { RICH_TEXT_LIMITS } from '../../../../block-kit/src/rich-text-tree.ts';

const inlineTypes = new Set(['text', 'hardBreak']);

// Ключи собираются в порядке демо-данных: type, content, attrs, text, marks.
// Текст длиннее лимита сервера режется на соседние узлы с тем же оформлением; пару суррогатов не рвём.
function splitText(text: string): string[] {
  const limit = RICH_TEXT_LIMITS.text;
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = limit;
    const unit = rest.charCodeAt(cut - 1);
    if (unit >= 0xd800 && unit <= 0xdbff) cut -= 1;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  parts.push(rest);
  return parts;
}

function cleanAll(nodes: JSONContent[]): Record<string, unknown>[] {
  return nodes.flatMap((node) => {
    const one = clean(node);
    if (typeof one.text !== 'string' || one.text.length <= RICH_TEXT_LIMITS.text) return [one];
    return splitText(one.text).map((part) => ({ ...one, text: part }));
  });
}

function clean(node: JSONContent): Record<string, unknown> {
  const type = node.type === 'definitionRow' ? 'doc' : node.type;
  const out: Record<string, unknown> = { type };
  if (node.content?.length) out.content = cleanAll(node.content);
  if (node.type === 'heading' && node.attrs?.level != null) out.attrs = { level: node.attrs.level };
  if (typeof node.text === 'string') out.text = node.text;
  if (node.type === 'text' && node.marks?.length) {
    out.marks = node.marks.map((mark) => (mark.type === 'link'
      ? { type: 'link', attrs: { href: mark.attrs?.href } }
      : { type: mark.type }));
  }
  return out;
}

export function fromEditorDoc(json: JSONContent): unknown {
  return clean(json);
}

const isInline = (node: JSONContent) => inlineTypes.has(node.type ?? '');

function walkChildren(children: unknown[], parent: string | undefined): JSONContent[] {
  const out: JSONContent[] = [];
  for (const raw of children) {
    const item = (raw ?? {}) as JSONContent;
    // doc внутри doc: содержимое поднимается в родителя.
    if (parent === 'doc' && item.type === 'doc') {
      out.push(...walkChildren(Array.isArray(item.content) ? item.content : [], 'doc'));
    } else {
      out.push(walk(item, parent));
    }
  }
  if (parent !== 'listItem' && parent !== 'blockquote') return out;
  // Текст прямо в пункте списка или цитате оборачивается в абзац.
  const wrapped: JSONContent[] = [];
  let run: JSONContent[] | null = null;
  for (const child of out) {
    if (!isInline(child)) {
      run = null;
      wrapped.push(child);
    } else if (run) {
      run.push(child);
    } else {
      run = [child];
      wrapped.push({ type: 'paragraph', content: run });
    }
  }
  return wrapped;
}

function walk(item: JSONContent, parent: string | undefined): JSONContent {
  const type = parent === 'definitionList' && item.type === 'doc' ? 'definitionRow' : item.type;
  if (!Array.isArray(item.content)) return { ...item, type };
  return { ...item, type, content: walkChildren(item.content, type) };
}

export function toEditorDoc(stored: unknown): JSONContent {
  const doc = walk((stored ?? {}) as JSONContent, undefined);
  if (!doc.content?.length) return { ...doc, type: 'doc', content: [{ type: 'paragraph' }] };
  return doc;
}
