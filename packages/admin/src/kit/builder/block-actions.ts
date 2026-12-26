import type { BuilderNode } from '../../../../block-kit/src/document.ts';
import { layoutChildCountIssue } from '../../../../block-kit/src/layout.ts';
import type { MenuAction } from '../primitives/menu-action.ts';
import { locate, subtreeIds, type Command, type EditorCommands, type History } from './commands.ts';

type Position = NonNullable<ReturnType<typeof locate>>;

export function columnLimits(roots: BuilderNode[], { parentId, siblings }: Position) {
  const inColumns = parentId !== undefined && locate(roots, parentId)?.node.type === 'builder/columns';
  return {
    remove: inColumns && Boolean(layoutChildCountIssue('builder/columns', siblings.length - 1, true)),
    duplicate: inColumns && Boolean(layoutChildCountIssue('builder/columns', siblings.length + 1, true)),
  };
}

export function blockActions(id: string, { history, editor, disabled, focus }: {
  history: History;
  editor: EditorCommands;
  disabled: () => boolean;
  focus: (id?: string) => void;
}): MenuAction[] {
  const target = locate(history.document.roots, id);
  if (!target) return [];
  const { node, siblings, parentId } = target;
  const position = siblings.indexOf(node);
  const limits = columnLimits(history.document.roots, target);
  const locked = disabled();
  const canChange = editor.canChangeSubtree(id);

  function action(key: string, label: string, allowed: boolean, run: () => void): MenuAction {
    return {
      id: key, label, disabled: locked || !allowed,
      run() {
        if (locked || !allowed || disabled()) return;
        const current = editor.getHistory();
        if (current.selectedId !== id) return;
        const found = locate(current.document.roots, id);
        // A changed sibling order can make an open menu's move destination stale.
        if (found?.node !== node || found.siblings !== siblings || found.parentId !== parentId) return;
        run();
      },
    };
  }

  function move(delta: -1 | 1, key: string, label: string) {
    const to = position + delta;
    const beforeId = siblings[delta < 0 ? to : to + 1]?.id;
    const command: Command = { kind: 'move', id, parentId, beforeId };
    return action(key, label, to >= 0 && to < siblings.length && editor.canApply(command), () => {
      if (editor.command(command)) focus(id);
    });
  }

  return [
    move(-1, 'move-up', 'Переместить блок выше'),
    move(1, 'move-down', 'Переместить блок ниже'),
    action('duplicate', 'Дублировать', canChange && !limits.duplicate, () => {
      const ids = subtreeIds(node).map(() => crypto.randomUUID());
      if (editor.command({ kind: 'duplicate', id, ids })) focus(ids[0]);
    }),
    action('remove', 'Удалить', canChange && !limits.remove, () => {
      if (!editor.command({ kind: 'remove', id })) return;
      const next = siblings[position + 1]?.id ?? siblings[position - 1]?.id ?? parentId;
      if (next) editor.select(next);
      focus(next);
    }),
  ];
}
