import type { BlockField } from '../../../../block-kit/src/types.ts';

export type BlockFieldInfo = BlockField;

export function editableField(type: string) {
  return ['text', 'textarea', 'url', 'boolean', 'select', 'image', 'group', 'richText'].includes(type);
}

export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return [...list];
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

export function removeItem<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, position) => position !== index);
}

export function errorsFor(errors: Record<string, string>, prefix: string): Record<string, string> {
  const result: Record<string, string> = {};
  const head = `${prefix}.`;
  for (const key of Object.keys(errors)) {
    if (key.startsWith(head)) result[key.slice(head.length)] = errors[key];
  }
  return result;
}

// Сервер сообщает об ошибке rich-text по пути внутри дерева (`doc.content.0.type`): поле показывает первую.
export function errorForField(errors: Record<string, string>, name: string): string | null {
  if (errors[name] !== undefined) return errors[name];
  const head = `${name}.`;
  const key = Object.keys(errors).find((candidate) => candidate.startsWith(head));
  return key === undefined ? null : errors[key];
}

export function richTextSummary(doc: unknown, limit = 160): string {
  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const value = node as { text?: unknown; content?: unknown };
    if (typeof value.text === 'string') parts.push(value.text);
    if (Array.isArray(value.content)) value.content.forEach(walk);
  };
  walk(doc);
  const text = parts.join('').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

let groupCounter = 0;
// Ключи элементов группы живут только в редакторе и в сохраняемые данные не попадают.
export function reconcileKeys(keys: readonly string[], length: number): string[] {
  const result = keys.slice(0, length);
  while (result.length < length) result.push(`g${++groupCounter}`);
  return result;
}
