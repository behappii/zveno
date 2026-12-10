export type BlockFieldInfo = {
  name: string; label: string; type: string; required?: boolean;
  options?: { value: string; label: string }[];
  fields?: BlockFieldInfo[]; min?: number; max?: number; itemLabel?: string;
};
export type BlockInfo = { name: string; label: string; version: number; fields: BlockFieldInfo[] };
export type StoredBlock = { type: string; version: number; props: Record<string, unknown> };
export type EditorBlock = StoredBlock & { key: string; editable: boolean };

let counter = 0;
const nextKey = () => `b${++counter}`;

export function toEditorBlocks(blocks: readonly StoredBlock[], infos: readonly BlockInfo[]): EditorBlock[] {
  return blocks.map((block) => {
    const info = infos.find((candidate) => candidate.name === block.type);
    return { ...block, key: nextKey(), editable: Boolean(info && info.version === block.version) };
  });
}

export function newBlock(info: BlockInfo): EditorBlock {
  return { key: nextKey(), type: info.name, version: info.version, props: {}, editable: true };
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

// Нередактируемые блоки уходят на сервер ровно такими, какими пришли.
export function fromEditorBlocks(list: readonly EditorBlock[]): StoredBlock[] {
  return list.map(({ type, version, props }) => ({ type, version, props }));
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

// Ошибки сервера привязаны к номерам позиций, поэтому после правки списка они устарели.
export function clearBlockErrors(errors: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of Object.keys(errors)) {
    if (key !== 'blocks' && !key.startsWith('blocks.')) result[key] = errors[key];
  }
  return result;
}

// Ключи элементов группы живут только в редакторе и в сохраняемые данные не попадают.
export function reconcileKeys(keys: readonly string[], length: number): string[] {
  const result = keys.slice(0, length);
  while (result.length < length) result.push(nextKey());
  return result;
}
