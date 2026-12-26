<script lang="ts">
  import { byParent, listTerms, taxonomyLabel, termError } from './lib/terms';
  import type { EntryTermsContext, TaxonomyInfo, TermInfo } from './lib/types';

  let { taxonomies, type, locale, termIds, disabled, error, setTermIds }: EntryTermsContext = $props();

  const applicable = $derived(taxonomies.filter(({ contentTypes }) => contentTypes.includes(type)));
  let groups = $state<{ taxonomy: TaxonomyInfo; items: TermInfo[] }[] | null>(null);
  let failure = $state('');

  $effect(() => {
    const scope = locale;
    groups = null;
    failure = '';
    if (!scope || !applicable.length) return;
    let current = true;
    Promise.all(applicable.map(async (taxonomy) => ({ taxonomy, items: await listTerms(taxonomy.name, scope) })))
      .then((items) => { if (current) groups = items; })
      .catch((error) => { if (current) failure = termError(error); });
    return () => { current = false; };
  });

  function toggle(id: number, checked: boolean) {
    setTermIds(checked ? [...termIds, id].sort((a, b) => a - b) : termIds.filter((value) => value !== id));
  }
</script>

{#snippet options(children: Map<number | null, TermInfo[]>, parent: number | null)}
  {#if children.has(parent)}
    <ul class="adm-term-tree">
      {#each children.get(parent) ?? [] as term (term.id)}
        <li>
          <label class="zv-check">
            <input type="checkbox" checked={termIds.includes(term.id)} {disabled}
              onchange={(event) => toggle(term.id, event.currentTarget.checked)} />
            {term.name}
          </label>
          {@render options(children, term.id)}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#if applicable.length}
  <section class="zv-panel" aria-label="Термины записи">
    <div class="zv-panel__head"><h2>Термины</h2></div>
    {#if error}<p class="adm-error" role="alert">{error}</p>{/if}
    {#if failure}
      <p class="adm-error" role="alert">{failure}</p>
    {:else if !groups}
      <p class="zv-count" role="status">Загрузка</p>
    {:else}
      {#each groups as { taxonomy, items } (taxonomy.name)}
        <fieldset class="adm-term-options">
          <legend>{taxonomyLabel(taxonomy.name)}</legend>
          {#if items.length}
            {@render options(byParent(items), null)}
          {:else}
            <p class="zv-count">Пока нет терминов.</p>
          {/if}
        </fieldset>
      {/each}
    {/if}
  </section>
{/if}
