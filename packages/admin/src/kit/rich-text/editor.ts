import { Editor, Extension, getSchema } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Node as PMNode } from '@tiptap/pm/model';
import { fromEditorDoc, toEditorDoc } from './convert.ts';
import { richTextExtensions } from './extensions.ts';
import { validateRichText } from '../../../../block-kit/src/rich-text-tree.ts';

// Схема строится один раз на модуль.
let cachedSchema: ReturnType<typeof getSchema> | undefined;
const editorSchema = () => (cachedSchema ??= getSchema(richTextExtensions()));

// aria-readonly следует за editable: setEditable отправляет транзакцию, и атрибуты пересчитываются.
const ReadonlyState = Extension.create({
  name: 'readonlyState',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      props: { attributes: (): Record<string, string> => (editor.isEditable ? {} : { 'aria-readonly': 'true' }) },
    })];
  },
});

export function createRichTextEditor(element: HTMLElement, options: {
  content: unknown;
  editable: boolean;
  onchange: (doc: unknown) => void;
  ontransaction?: () => void;
  labelledby?: string;
}) {
  const editor = new Editor({
    element,
    extensions: [...richTextExtensions(), ReadonlyState],
    // Правила вставки отключены для ссылок (как linkOnPaste: false); остальные расширения без них не нуждаются.
    enablePasteRules: ['bold', 'italic'],
    content: options.content ? toEditorDoc(options.content) : { type: 'doc', content: [{ type: 'paragraph' }] },
    editable: options.editable,
    injectCSS: false,
    editorProps: {
      attributes: {
        class: 'adm-rich-text__content', 'aria-multiline': 'true', role: 'textbox',
        ...(options.labelledby ? { 'aria-labelledby': options.labelledby } : {}),
      },
    },
    // onUpdate срабатывает только на правках пользователя, не при создании.
    onUpdate: ({ editor: current }) => options.onchange(fromEditorDoc(current.getJSON())),
    onTransaction: () => options.ontransaction?.(),
  });
  return {
    editor,
    // Apply history changes without feeding them back into the outer editor.
    replace(content: unknown) {
      const next = toEditorDoc(content);
      if (!editor.state.doc.eq(editor.schema.nodeFromJSON(next))) {
        editor.commands.setContent(next, { emitUpdate: false });
      }
    },
    destroy: () => editor.destroy(),
  };
}

// Проверки лежат здесь, чтобы zod и схема сервера попадали только в динамический фрагмент.
export { isSafeRichTextHref } from '../../../../block-kit/src/rich-text-tree.ts';

// Редактор может загрузить только дерево, которое принимает и сервер, и схема ProseMirror.
export function canEditRichText(value: unknown): boolean {
  if (!value) return true;
  if (!validateRichText(value).ok) return false;
  try {
    PMNode.fromJSON(editorSchema(), toEditorDoc(value)).check();
    return true;
  } catch {
    return false;
  }
}
