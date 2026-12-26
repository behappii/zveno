<script lang="ts">
  import { ContextMenu as BitsMenu } from 'bits-ui';
  import MenuItems from './MenuItems.svelte';
  import { focusMenu, type ContextTarget, type MenuAction } from './menu-action.ts';

  let { target, items, onclose, label = 'Действия блока' }: {
    target: ContextTarget | null;
    items: readonly MenuAction[];
    onclose: (restoreFocus?: boolean) => void;
    label?: string;
  } = $props();

  let menu = $state<HTMLDivElement | null>(null);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  // Keep the full-height rows visible around the middle of short landscape windows.
  const side = $derived(viewportHeight < 390 && viewportWidth >= 520 ? 'right' : 'bottom');
  const anchor = $derived.by(() => {
    if (!target) return null;
    const { x, y } = target;
    return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
  });

  function closeOnScroll(event: Event) {
    if (target && !(event.target instanceof Node && menu?.contains(event.target))) onclose();
  }
</script>

<svelte:document onscrollcapture={closeOnScroll} />
<svelte:window bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />

{#key target}
  {#if target}
    <BitsMenu.Root open onOpenChange={(open) => { if (!open) onclose(); }}>
      <BitsMenu.Content class="adm-action-menu context-menu" aria-label={label}
        customAnchor={anchor} strategy="fixed" {side} collisionPadding={4} sticky="always"
        preventScroll={false} preventOverflowTextSelection={false} bind:ref={menu}
        onOpenAutoFocus={(event) => focusMenu(event, menu)}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={() => onclose()}
        onEscapeKeydown={(event) => {
          event.preventDefault();
          onclose(true);
        }}>
        <MenuItems {items} />
      </BitsMenu.Content>
    </BitsMenu.Root>
  {/if}
{/key}

<style>
  :global(.adm-action-menu.context-menu) {
    z-index: 4;
    max-height: min(100dvh - var(--space-8), var(--bits-context-menu-content-available-height, 100dvh));
  }
</style>
