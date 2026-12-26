import { Node, mergeAttributes, type Extensions } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import Blockquote from '@tiptap/extension-blockquote';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import { UndoRedo } from '@tiptap/extensions';
import { isSafeRichTextHref } from '../../../../block-kit/src/rich-text-tree.ts';

const DefinitionList = Node.create({
  name: 'definitionList',
  group: 'block',
  content: 'definitionRow+',
  parseHTML: () => [{ tag: 'dl' }],
  renderHTML: ({ HTMLAttributes }) => ['dl', mergeAttributes(HTMLAttributes), 0],
});
const DefinitionRow = Node.create({
  name: 'definitionRow',
  content: 'definitionTerm definitionDescription',
  parseHTML: () => [{ tag: 'div[data-definition-row]' }],
  renderHTML: () => ['div', { 'data-definition-row': '' }, 0],
});
const DefinitionTerm = Node.create({
  name: 'definitionTerm',
  content: 'inline*',
  defining: true,
  parseHTML: () => [{ tag: 'dt' }],
  renderHTML: () => ['dt', 0],
});
const DefinitionDescription = Node.create({
  name: 'definitionDescription',
  content: 'inline*',
  defining: true,
  parseHTML: () => [{ tag: 'dd' }],
  renderHTML: () => ['dd', 0],
});

// Содержимое узлов уже, чем у Tiptap по умолчанию (blockquote: block+, listItem: paragraph block*):
// всё, что допускает редактор, обязано проходить серверную схему (RICH_TEXT_CHILDREN).
// Проверяется тестом на расхождение схем.
const StrictBlockquote = Blockquote.extend({ content: '(paragraph | heading | bulletList | orderedList)+' });
const StrictListItem = ListItem.extend({ content: 'paragraph (paragraph | bulletList | orderedList)*' });

export function richTextExtensions(): Extensions {
  return [
    Document, Paragraph, Text, HardBreak, StrictBlockquote, Bold, Italic, UndoRedo,
    Heading.configure({ levels: [2, 3] }),
    BulletList, OrderedList, StrictListItem,
    Link.configure({
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      HTMLAttributes: { target: null, rel: null, class: null },
      isAllowedUri: (url) => isSafeRichTextHref(url),
    }),
    DefinitionList, DefinitionRow, DefinitionTerm, DefinitionDescription,
  ];
}
