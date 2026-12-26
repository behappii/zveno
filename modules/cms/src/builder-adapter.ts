import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import type { StoredBlock } from './blocks/registry.ts';

const prefix = 'cms/';

// IDs live only in this editing session. Do not migrate blocks or look them up
// here: even a disabled provider's data has to survive a change of editor.
export function toCanvas(blocks: readonly StoredBlock[]): BuilderDocument {
  return {
    schemaVersion: 1,
    roots: blocks.map(({ type, version, props }) => ({
      id: crypto.randomUUID(), type: prefix + type, version, props: structuredClone(props),
    })),
  };
}

export function fromCanvas(document: BuilderDocument): StoredBlock[] {
  if (document.schemaVersion !== 1 || Object.keys(document).some((key) => key !== 'schemaVersion' && key !== 'roots')) {
    throw new Error('Формат документа не поддерживается в CMS.');
  }
  return document.roots.map(({ id: _id, type, version, props, ...extra }) => {
    if (!type.startsWith(prefix) || type === prefix || Object.keys(extra).length) {
      throw new Error('Для записи CMS подходят только плоские блоки CMS без стилей.');
    }
    return { type: type.slice(prefix.length), version, props };
  });
}
