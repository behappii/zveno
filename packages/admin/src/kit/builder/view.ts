import { writable } from 'svelte/store';
import type { Width } from './commands.ts';

type Side = 'left' | 'right';
const closed = { left: false, right: false };

export function createView() {
  let desktop = { left: true, right: true };
  const { subscribe, update } = writable({ ...desktop, compact: false, width: 'auto' as Width });

  function toggle(side: Side, open?: boolean) {
    update(view => ({
      ...view,
      ...(view.compact ? closed : {}),
      [side]: open ?? !view[side],
    }));
  }

  return {
    subscribe,
    toggle,
    showLibrary: () => toggle('left', true),
    closeDrawer: () => update(view => view.compact ? { ...view, ...closed } : view),
    setWidth: (width: Width) => update(view => ({ ...view, width })),
    setCompact(compact: boolean) {
      update(view => {
        if (view.compact === compact) return view;
        if (compact) desktop = { left: view.left, right: view.right };
        return { ...view, compact, ...(compact ? closed : desktop) };
      });
    },
  };
}

export type EditorView = ReturnType<typeof createView>;
