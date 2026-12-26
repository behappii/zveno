import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor, getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import type { StoredBlock } from '../modules/cms/admin/lib/blocks.ts';
import {
  insertPhoto, postContent, postExtensions, protectBlocks, readPost,
} from '../modules/cms/admin/post/document.ts';
import { validateRichText } from '../packages/block-kit/src/rich-text-tree.ts';

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const rich = (text: string): StoredBlock => ({
  type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [paragraph(text)] } },
});
const photo: StoredBlock = {
  type: 'image', version: 2, props: { image: { mediaId: 7, alt: 'Лес' }, caption: 'Сентябрь' },
};

function load(blocks: StoredBlock[]) {
  const schema = getSchema(postExtensions());
  const doc = schema.nodeFromJSON(postContent(blocks));
  doc.check();
  const state = EditorState.create({ doc, plugins: [protectBlocks(), history()] });
  return { state, read: (current: EditorState) => readPost(current.doc, doc, blocks) };
}

test('a single post document round-trips adjacent text blocks, legacy shapes, images and extensions', () => {
  const blocks = [
    rich('До'), { type: 'rich-text', version: 1, props: { heading: 'Итоги', text: 'Текст' } },
    { type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [{ type: 'blockquote', content: [{ type: 'text', text: 'Цитата' }] }] } } },
    photo, { type: 'image', version: 1, props: { src: '/before.png', alt: 'Старая' } },
    { type: 'hero', version: 1, props: { title: 'Виджет' } },
    { type: 'image', version: 9, props: { image: { mediaId: 99 }, layout: 'special' } },
    { ...rich('После'), version: 99 }, { type: 'external/section', version: 2, props: { extra: [{ a: 1 }] } },
  ];
  const { state, read } = load(blocks);
  assert.deepEqual(read(state), blocks);
  assert.equal(state.doc.textContent, 'ДоИтогиТекстЦитата');
  assert.deepEqual(read(state.apply(state.tr.insertText('С', 2))), [rich('СДо'), ...blocks.slice(1)]);
});

test('unsupported blocks and unsafe rich text survive selection deletion and replacement', () => {
  const unsafe = { type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href: 'javascript:1' } }] }] };
  const blocks = [rich('До'), { type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [unsafe] } } }, rich('После')];
  const { state, read } = load(blocks);
  assert.equal(state.doc.child(1).type.name, 'protectedBlock');
  assert.deepEqual(read(state.apply(state.tr.delete(0, state.doc.content.size))), blocks);
  assert.deepEqual(read(state.apply(state.tr.insertText('Текст', 2, state.doc.content.size - 2))), blocks);
});

test('legacy headings and plain paragraphs stay editable, formatting converts text to the CMS tree', () => {
  const block = { type: 'rich-text', version: 1, props: { heading: 'Тема', text: 'Два' } };
  const { state, read } = load([block]);
  assert.deepEqual(read(state.apply(state.tr.insertText('!', 6).insertText('!', 12))), [
    { ...block, props: { heading: 'Тема!', text: 'Два!' } },
  ]);
  const [formatted] = read(state.apply(state.tr.addMark(8, 11, state.schema.marks.bold.create())));
  assert.equal(formatted.props.heading, 'Тема');
  assert.equal(validateRichText(formatted.props.doc).ok, true);
  assert.deepEqual(formatted.props.doc, { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Два', marks: [{ type: 'bold' }] }] },
  ] });
});

test('image splits text at the cursor and can be replaced and undone without changing surrounding blocks', () => {
  const initial = [rich('ЛевоПраво')];
  const { state, read } = load(initial);
  const inserted = state.apply(insertPhoto(state.tr.setSelection(TextSelection.create(state.doc, 6)), photo));
  inserted.doc.check();
  const split = [rich('Лево'), photo, rich('Право')];
  assert.deepEqual(read(inserted), split);
  const replacement = { ...photo, props: { image: { mediaId: 8 }, caption: 'Осень' } };
  const changed = inserted.apply(insertPhoto(inserted.tr, replacement, inserted.doc.child(0).nodeSize));
  assert.deepEqual(read(changed), [split[0], replacement, split[2]]);
  assert.ok(undo(changed, (tr) => assert.deepEqual(read(changed.apply(tr)), split)));
  assert.ok(undo(inserted, (tr) => assert.deepEqual(read(inserted.apply(tr)), initial)));
});

test('empty posts and posts ending with an image have a place to type without storing a blank block', () => {
  for (const blocks of [[], [photo], [rich('Текст')]]) {
    const { state, read } = load(blocks);
    assert.deepEqual(read(state), blocks);
    const inserted = state.apply(insertPhoto(state.tr.setSelection(TextSelection.atEnd(state.doc)), photo));
    assert.deepEqual(read(inserted), [...blocks, photo]);
    assert.deepEqual(read(inserted.apply(inserted.tr.insertText('Далее'))), [...blocks, photo, rich('Далее')]);
  }
});

test('Tiptap formats the selected post using only the CMS schema and rejects unsafe links', () => {
  const blocks = [rich('Раздел')];
  const editor = new Editor({ element: null, extensions: postExtensions(), content: postContent(blocks) });
  const initial = editor.state.doc;
  try {
    assert.ok(editor.commands.selectAll());
    assert.equal(editor.commands.setLink({ href: 'javascript:alert(1)' }), false);
    assert.ok(editor.commands.setLink({ href: '/page' }));
    assert.ok(editor.commands.setHeading({ level: 3 }));
    assert.ok(editor.commands.setParagraph());
    assert.ok(editor.commands.toggleBulletList());
    assert.ok(editor.commands.toggleOrderedList());
    assert.ok(editor.commands.toggleOrderedList());
    assert.ok(editor.commands.toggleBlockquote());
    const [result] = readPost(editor.state.doc, initial, blocks);
    assert.equal(validateRichText(result.props.doc).ok, true);
    assert.deepEqual(result.props.doc, { type: 'doc', content: [{ type: 'blockquote', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Раздел', marks: [{ type: 'link', attrs: { href: '/page' } }] }] },
    ] }] });
  } finally {
    editor.destroy();
  }
});

test('formatting across a soft line break keeps the CMS document valid', () => {
  const blocks = [rich('Раздел')];
  const editor = new Editor({ element: null, extensions: postExtensions(), content: postContent(blocks) });
  const initial = editor.state.doc;
  try {
    editor.chain().setTextSelection(4).setHardBreak().selectAll().toggleBold().run();
    const [result] = readPost(editor.state.doc, initial, blocks);
    assert.equal(validateRichText(result.props.doc).ok, true);
    assert.deepEqual(result.props.doc, { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Ра', marks: [{ type: 'bold' }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'здел', marks: [{ type: 'bold' }] },
    ] }] });
  } finally {
    editor.destroy();
  }
});

test('protected nodes cannot be rewritten and invalid photo data stays outside the editable image node', () => {
  const block = { type: 'cards', version: 1, props: { heading: 'Сохранить', cards: [{ text: 'Текст' }] } };
  const broken = { type: 'image', version: 2, props: { image: { mediaId: 'legacy' } } };
  const { state, read } = load([block, broken]);
  const changed = state.apply(state.tr.setNodeMarkup(0, undefined, { source: 0, label: 'Другое' }));
  assert.deepEqual(read(changed), [block, broken]);
  assert.equal(state.doc.child(1).type.name, 'protectedBlock');
});
