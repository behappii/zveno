import { Node, type JSONContent, type NodeViewRenderer } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { AllSelection, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { StoredBlock } from '../lib/blocks.ts';
import { fromEditorDoc, toEditorDoc } from '../rich-text/convert.ts';
import { canEditRichText } from '../rich-text/editor.ts';
import { richTextExtensions } from '../rich-text/extensions.ts';

// Рамка сохраняет границы соседних текстовых блоков. Внутри действует общая
// схема rich-text. Фотографии и блоки расширений допустимы только в корне.
const PostDocument = Document.extend({
  content: '(postText | postImage | protectedBlock)+',
  addCommands: () => ({
    // В одной статье Ctrl+A выделяет сам текст. Выделение его внешней
    // рамки не позволило бы обернуть абзацы в список или цитату.
    selectAll: () => ({ tr, dispatch }) => {
      const { doc } = tr;
      if (dispatch) tr.setSelection(doc.childCount === 1 && doc.firstChild?.type.name === 'postText'
        ? TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size))
        : new AllSelection(doc));
      return true;
    },
  }),
});
const source = { default: null, rendered: false };
const PostText = Node.create({
  name: 'postText', content: 'block+',
  addAttributes: () => ({ source }),
  renderHTML: () => ['div', { class: 'post-text' }, 0],
});

function protectedNodes(doc: PMNode) {
  return doc.content.content.filter((node) => node.type.name === 'protectedBlock');
}

// atom и isolating не защищают от удаления при выделении всего документа.
export function protectBlocks() {
  return new Plugin({
    filterTransaction: (tr, state) => {
      if (!tr.docChanged) return true;
      const before = protectedNodes(state.doc);
      const after = protectedNodes(tr.doc);
      return before.length === after.length && before.every((node, i) => node.eq(after[i]));
    },
  });
}

const Protected = Node.create({
  name: 'protectedBlock', atom: true, selectable: false, isolating: true,
  addAttributes: () => ({ source, label: { default: '', rendered: false } }),
  renderHTML: ({ node }) => ['div', { class: 'post-protected', contenteditable: 'false' }, node.attrs.label],
  addProseMirrorPlugins: () => [protectBlocks()],
});

export function postExtensions(photoView?: NodeViewRenderer) {
  const Photo = Node.create({
    name: 'postImage', atom: true,
    addAttributes: () => ({ block: { default: null, rendered: false } }),
    renderHTML: ({ node }) => ['figure', {}, String(node.attrs.block.props.caption ?? '')],
    ...(photoView && { addNodeView: () => photoView }),
  });
  return [...richTextExtensions().filter((ext) => ext.name !== 'doc'), PostDocument, PostText, Photo, Protected];
}

function inline(text: unknown): JSONContent[] {
  return typeof text === 'string' && text ? [{ type: 'text', text }] : [];
}

function editablePhoto(value: unknown) {
  if (value === undefined) return true;
  const image = value as { mediaId?: number; alt?: string } | null;
  return image && typeof image.mediaId === 'number' && Number.isSafeInteger(image.mediaId) && image.mediaId > 0
    && (image.alt === undefined || typeof image.alt === 'string');
}

export function postContent(blocks: StoredBlock[]): JSONContent {
  const content = blocks.map(({ type, props, version }, index): JSONContent => {
    if (type === 'rich-text' && version === 1 && canEditRichText(props.doc)
      && (props.heading === undefined || typeof props.heading === 'string')
      && (props.text === undefined || typeof props.text === 'string')) {
      const body = props.doc ? toEditorDoc(props.doc).content! : [{ type: 'paragraph', content: inline(props.text) }];
      if (props.heading) body.unshift({ type: 'heading', attrs: { level: 2 }, content: inline(props.heading) });
      return { type: 'postText', attrs: { source: index }, content: body };
    }
    if (type === 'image' && (version === 1 || version === 2) && editablePhoto(props.image)) {
      return { type: 'postImage', attrs: { block: blocks[index] } };
    }
    return { type: 'protectedBlock', attrs: { source: index, label: `Блок «${type}» v${version} сохранится без изменений.` } };
  });
  if (content.at(-1)?.type !== 'postText') content.push({ type: 'postText', content: [{ type: 'paragraph' }] });
  return { type: 'doc', content };
}

function plain(node: PMNode, name: string) {
  return node.type.name === name && node.content.content.every((part) => part.isText && !part.marks.length);
}

export function readPost(doc: PMNode, initial: PMNode, blocks: StoredBlock[]): StoredBlock[] {
  const result: StoredBlock[] = [];
  const seen = new Set<number>();
  doc.forEach((node) => {
    const index = node.attrs.source;
    const original = blocks[index];
    if (node.type.name === 'postImage') {
      result.push(node.attrs.block);
      return;
    }
    if (node.type.name === 'protectedBlock' || (original && initial.child(index).eq(node))) {
      // Не нормализуем старые формы дерева при правке соседнего текста.
      result.push(original);
      seen.add(index);
      return;
    }
    const parts = [...node.content.content];
    if (!original && parts.length === 1 && plain(parts[0], 'paragraph') && !parts[0].textContent) return;
    const props = { ...original?.props };
    const first = parts[0];
    if (props.heading && !seen.has(index) && plain(first, 'heading') && first.attrs.level === 2) {
      props.heading = parts.shift()!.textContent;
    } else delete props.heading;
    seen.add(index);
    if (!props.doc && typeof props.text === 'string' && parts.length === 1 && plain(parts[0], 'paragraph')) {
      props.text = parts[0].textContent;
    } else {
      if (!props.doc) delete props.text;
      props.doc = fromEditorDoc({ type: 'doc', content: parts.map((part) => part.toJSON()) });
    }
    result.push({ type: 'rich-text', version: 1, props });
  });
  return result;
}

export function insertPhoto(tr: Transaction, block: StoredBlock, replaceAt?: number) {
  closeHistory(tr);
  const { postImage, postText } = tr.doc.type.schema.nodes;
  if (replaceAt !== undefined) return tr.setNodeMarkup(replaceAt, postImage, { block });
  tr.replaceSelectionWith(postImage.create({ block }));
  if (tr.doc.lastChild?.type === postImage) {
    tr.insert(tr.doc.content.size, postText.createAndFill()!);
    tr.setSelection(TextSelection.atEnd(tr.doc));
  }
  return tr.scrollIntoView();
}
