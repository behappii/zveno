export type MenuAction = { id: string; label: string; disabled: boolean; run: () => void };
export type ContextTarget = { id: string; x: number; y: number };

export function focusMenu(event: Event, menu: HTMLElement | null) {
  event.preventDefault();
  const firstItem = menu?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
  (firstItem ?? menu)?.focus({ preventScroll: true });
}
