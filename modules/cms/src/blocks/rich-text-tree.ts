// Без zod: этот файл попадает и в клиентский фрагмент редактора (zod пробует new Function, а CSP это запрещает).
import { isSafeMailto } from '../../../../packages/theme-kit/src/index.ts';
import { isSafeBlockUrl } from './safe-url.ts';

export const RICH_TEXT_LIMITS = { depth: 32, nodes: 5000, text: 10000 } as const;

const MAX_MARKS = 3;
const inline = new Set(['text', 'hardBreak']);
// Stored content may also hold shapes the renderer already handles: a doc inside
// a doc, and inline children directly in listItem/blockquote (not mixed with blocks).
// They are accepted when validating stored content; the editor emits the canonical form.
export const RICH_TEXT_CHILDREN: Record<string, Set<string>> = {
  doc: new Set(['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'definitionList']),
  paragraph: inline,
  heading: inline,
  bulletList: new Set(['listItem']),
  orderedList: new Set(['listItem']),
  listItem: new Set(['paragraph', 'bulletList', 'orderedList', ...inline]),
  blockquote: new Set(['paragraph', 'heading', 'bulletList', 'orderedList', ...inline]),
  definitionList: new Set(['definitionRow']),
  definitionRow: new Set(['definitionTerm', 'definitionDescription']),
  definitionTerm: inline,
  definitionDescription: inline,
};

export function isSafeRichTextHref(value: string): boolean {
  if (isSafeMailto(value)) return true;
  return isSafeBlockUrl(value);
}

type Failure = { ok: false; path: string; message: string };
const fail = (path: (string | number)[], message: string): Failure => ({ ok: false, path: path.join('.'), message });

export function validateRichText(value: unknown) {
  let count = 0;
  const node = (raw: unknown, path: (string | number)[], parent: string | null, depth: number): Failure | null => {
    if (depth > RICH_TEXT_LIMITS.depth) return fail(path, 'Слишком глубокая вложенность текста.');
    if (++count > RICH_TEXT_LIMITS.nodes) return fail(path, 'Текст слишком большой.');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(path, 'Неверная структура текста.');
    const item = raw as Record<string, unknown>;
    // Строка списка определений хранится с типом doc (так в демо-данных).
    // definitionRow is a renderer-internal name for a stored `doc` row, never a stored type.
    if (item.type === 'definitionRow') return fail([...path, 'type'], 'Неизвестный элемент текста.');
    const type = parent === 'definitionList' && item.type === 'doc' ? 'definitionRow' : item.type;
    if (typeof type !== 'string') return fail([...path, 'type'], 'Неизвестный элемент текста.');
    if (parent === null ? type !== 'doc' : !RICH_TEXT_CHILDREN[parent]?.has(type)) {
      return fail([...path, 'type'], 'Неизвестный элемент текста.');
    }
    const allowedKeys = type === 'text' ? ['type', 'text', 'marks']
      : type === 'hardBreak' ? ['type']
        : type === 'heading' ? ['type', 'attrs', 'content']
          : ['type', 'content'];
    if (Object.keys(item).some((key) => !allowedKeys.includes(key))) {
      const key = Object.keys(item).find((k) => !allowedKeys.includes(k))!;
      return fail(key === 'attrs' ? [...path, 'attrs'] : path, 'Недопустимые свойства элемента текста.');
    }
    if (type === 'heading') {
      const attrs = item.attrs as Record<string, unknown> | undefined;
      if (!attrs || Object.keys(attrs).some((key) => key !== 'level')) return fail([...path, 'attrs'], 'Недопустимые свойства заголовка.');
      if (attrs.level !== 2 && attrs.level !== 3) return fail([...path, 'attrs', 'level'], 'Заголовок второго или третьего уровня.');
    }
    if (type === 'text') {
      if (typeof item.text !== 'string') return fail([...path, 'text'], 'Неверный текст.');
      if (item.text.length > RICH_TEXT_LIMITS.text) return fail([...path, 'text'], 'Слишком длинный фрагмент текста.');
      if (item.marks !== undefined) {
        if (!Array.isArray(item.marks)) return fail([...path, 'marks'], 'Неверное оформление текста.');
        if (item.marks.length > MAX_MARKS) return fail([...path, 'marks'], 'Слишком много оформлений у фрагмента текста.');
        const seen = new Set<unknown>();
        for (const [index, mark] of item.marks.entries()) {
          const markPath = [...path, 'marks', index];
          const m = mark as Record<string, unknown>;
          if (!m || typeof m !== 'object') return fail(markPath, 'Неверное оформление текста.');
          if (seen.has(m.type)) return fail([...markPath, 'type'], 'Оформление повторяется.');
          seen.add(m.type);
          if (m.type === 'bold' || m.type === 'italic') {
            if (Object.keys(m).some((key) => key !== 'type')) return fail(markPath, 'Недопустимые свойства оформления.');
            continue;
          }
          if (m.type !== 'link') return fail([...markPath, 'type'], 'Неизвестное оформление текста.');
          const attrs = m.attrs as Record<string, unknown> | undefined;
          if (Object.keys(m).some((key) => key !== 'type' && key !== 'attrs')) return fail(markPath, 'Недопустимые свойства ссылки.');
          if (!attrs || Object.keys(attrs).some((key) => key !== 'href')) return fail([...markPath, 'attrs'], 'Недопустимые свойства ссылки.');
          if (typeof attrs.href !== 'string' || !isSafeRichTextHref(attrs.href)) {
            return fail([...markPath, 'attrs', 'href'], 'Ссылка: http, https, mailto или адрес сайта.');
          }
        }
      }
      return null;
    }
    if (type === 'hardBreak') return null;
    if (item.content === undefined) return null;
    if (!Array.isArray(item.content)) return fail([...path, 'content'], 'Неверная структура текста.');
    const mixed = type === 'listItem' || type === 'blockquote';
    const isInline = (child: unknown) => inline.has((child as { type?: string } | null)?.type as string);
    for (const [index, child] of item.content.entries()) {
      if (mixed && isInline(child) !== isInline(item.content[0])) {
        return fail([...path, 'content', index, 'type'], 'Нельзя смешивать текст и блоки в одном элементе.');
      }
      const failure = node(child, [...path, 'content', index], type, depth + 1);
      if (failure) return failure;
    }
    return null;
  };
  return node(value, [], null, 0) ?? { ok: true as const };
}
