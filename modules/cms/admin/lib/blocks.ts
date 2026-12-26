import type { BlockFieldInfo } from '../../../../packages/admin/src/kit/block-fields/fields.ts';
export {
  errorForField, errorsFor, moveItem, reconcileKeys, removeItem, richTextSummary, type BlockFieldInfo,
} from '../../../../packages/admin/src/kit/block-fields/fields.ts';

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

// Нередактируемые блоки уходят на сервер ровно такими, какими пришли.
export function fromEditorBlocks(list: readonly EditorBlock[]): StoredBlock[] {
  return list.map(({ type, version, props }) => ({ type, version, props }));
}

// Ошибки сервера привязаны к номерам позиций, поэтому после правки списка они устарели.
export function clearBlockErrors(errors: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of Object.keys(errors)) {
    if (key !== 'blocks' && !key.startsWith('blocks.')) result[key] = errors[key];
  }
  return result;
}
