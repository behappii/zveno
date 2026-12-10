<script lang="ts">
  export let name: string;
</script>

<span class="feature-icon" aria-hidden="true">
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {#if name === 'document'}
      <path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" />
    {:else if name === 'layers'}
      <path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" />
    {:else if name === 'globe'}
      <circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c3 3 3 15 0 18" /><path d="M12 3c-3 3-3 15 0 18" />
    {:else if name === 'server'}
      <path d="M4 5h16v6H4z" /><path d="M4 13h16v6H4z" /><path d="M8 8h.01" /><path d="M8 16h.01" />
    {:else}
      <path d="M13 3L5 14h6l-1 7 8-11h-6l1-7z" />
    {/if}
  </svg>
</span>
