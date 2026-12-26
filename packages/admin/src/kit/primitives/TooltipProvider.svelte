<script lang="ts" module>
  export const tooltipProvider = Symbol('Zveno TooltipProvider');
</script>

<script lang="ts">
  import { Tooltip as BitsTooltip } from 'bits-ui';
  import { setContext, type Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
  setContext(tooltipProvider, true);
</script>

<BitsTooltip.Provider delayDuration={350} ignoreNonKeyboardFocus>
  {@render children()}
</BitsTooltip.Provider>
