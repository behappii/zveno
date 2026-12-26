import { get } from 'svelte/store';
import { createApiClient } from '../lib/api.ts';
import { session, type Session } from '../lib/session.ts';

export { ApiFailure } from '../lib/api.ts';
export { plural, relativeDate } from '../lib/format.ts';
export { canLeave, link, location, navigate, navigateUnguarded, setNavigationGuard } from '../lib/location.ts';
export { can, session, type Session } from '../lib/session.ts';

export const api = createApiClient({
  fetch: (input, init) => fetch(input, init),
  getCsrfToken: () => get(session)?.csrfToken ?? null,
  onUnauthenticated: () => session.set(null),
});

// Восстанавливает сессию по cookie при открытии админки.
export async function bootSession(): Promise<void> {
  try {
    session.set(await api.get<Session>('/api/auth/session'));
  } catch {
    session.set(null);
  }
}

export { default as EmptyState } from './EmptyState.svelte';
export { default as Field } from './Field.svelte';
export { default as Segmented } from './Segmented.svelte';
export { default as Tabs } from './Tabs.svelte';
export { default as Toolbar } from './Toolbar.svelte';
export { default as MediaGrid } from './MediaGrid.svelte';
export { default as MediaPicker } from './MediaPicker.svelte';
export { default as MediaUpload } from './MediaUpload.svelte';
export { default as Popover } from './primitives/Popover.svelte';
export { default as Tooltip } from './primitives/Tooltip.svelte';
export { default as TooltipProvider } from './primitives/TooltipProvider.svelte';
export { default as DropdownMenu } from './primitives/DropdownMenu.svelte';
export { default as ContextMenu } from './primitives/ContextMenu.svelte';
export type { ContextTarget, MenuAction } from './primitives/menu-action.ts';
export { defaultAlt, formatSize, mediaCaption, thumbnailUrl, type MediaItem } from '../lib/media.ts';
