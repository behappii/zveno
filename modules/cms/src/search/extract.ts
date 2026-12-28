import type { Block } from '../entries/store.ts';
import { cmsStoredKeys } from '../blocks/aliases.ts';
import { RICH_TEXT_CHILDREN, RICH_TEXT_LIMITS } from '../blocks/rich-text-tree.ts';

const fields: Record<string, readonly string[]> = {
  hero: ['eyebrow', 'title', 'text', 'primaryLabel', 'secondaryLabel'],
  cards: ['eyebrow', 'title', 'intro'],
  cta: ['title', 'text', 'label', 'secondaryLabel'],
  image: ['alt', 'caption', 'placeholder'],
  'rich-text': ['heading'],
};
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

function treeText(doc: unknown): string {
  let visited = 0;
  const walk = (raw: unknown, parent: string | null, depth: number): string => {
    if (depth > RICH_TEXT_LIMITS.depth || ++visited > RICH_TEXT_LIMITS.nodes) return '';
    const node = object(raw);
    if (!node || node.type === 'definitionRow') return '';
    const type = parent === 'definitionList' && node.type === 'doc' ? 'definitionRow' : node.type;
    if (typeof type !== 'string' || (parent === null ? type !== 'doc' : !RICH_TEXT_CHILDREN[parent]?.has(type))) return '';
    if (type === 'text') return typeof node.text === 'string' && node.text.length <= RICH_TEXT_LIMITS.text ? node.text : '';
    if (type === 'hardBreak') return ' ';
    if (!Array.isArray(node.content)) return '';
    if (type === 'listItem' || type === 'blockquote') {
      const isInline = (child: unknown) => ['text', 'hardBreak'].includes(object(child)?.type as string);
      const firstInline = isInline(node.content[0]);
      // Match validateRichText: a mixed subtree is malformed as a whole;
      // discard it without dropping valid siblings in the surrounding doc.
      if (node.content.some((child) => isInline(child) !== firstInline)) return '';
    }
    let text = '';
    for (const child of node.content) {
      if (visited >= RICH_TEXT_LIMITS.nodes) break;
      text += walk(child, type, depth + 1);
    }
    return ` ${text} `;
  };
  return walk(doc, null, 0);
}

export function extractSearchText(blocks: readonly Block[]): string {
  const parts: string[] = [];
  const add = (props: Record<string, unknown>, names: readonly string[]) => {
    for (const name of names) if (typeof props[name] === 'string') parts.push(props[name]);
  };
  for (const block of blocks) {
    if (!block) continue;
    const type = cmsStoredKeys.get(block.type) ?? block.type;
    if (block.version !== 1 && !(type === 'image' && block.version === 2)) continue;
    const props = object(block.props);
    if (!props || !Object.hasOwn(fields, type)) continue;
    add(props, fields[type]);
    if (type === 'cards' && Array.isArray(props.items)) {
      for (const raw of props.items) { const item = object(raw); if (item) add(item, ['label', 'title', 'text']); }
    }
    if (type === 'rich-text') {
      if (Object.hasOwn(props, 'doc')) parts.push(treeText(props.doc));
      else add(props, ['text']);
    }
  }
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
}
