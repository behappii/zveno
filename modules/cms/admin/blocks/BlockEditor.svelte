<script lang="ts">
  import { tick } from 'svelte';
  import { focusControl } from '../lib/focus';
  import { errorsFor, moveItem, newBlock, removeItem, type BlockInfo, type EditorBlock } from '../lib/blocks';
  import { blockTone } from '../lib/labels';
  import BlockFields from './BlockFields.svelte';
  import Icon from './Icon.svelte';

  let { blocks = $bindable(), infos, errors = {}, disabled = false, locale = '', onchange }: {
    blocks: EditorBlock[]; infos: BlockInfo[]; errors?: Record<string, string>; disabled?: boolean; locale?: string;
    onchange?: () => void;
  } = $props();

  let choosing = $state(false);
  let confirming = $state<string | null>(null);
  let root: HTMLElement | undefined;
  const refocus = (key: string, acts: string[]) => tick().then(() => focusControl(root ?? null, key, acts));
  const update = (next: EditorBlock[]) => { blocks = next; onchange?.(); };
  function move(index: number, delta: -1 | 1) {
    const key = blocks[index].key;
    update(moveItem(blocks, index, delta));
    refocus(key, delta < 0 ? ['up', 'down'] : ['down', 'up']);
  }
  function askRemove(key: string) {
    confirming = key;
    tick().then(() => root?.querySelector<HTMLButtonElement>(`[data-key="${key}"] [data-act="confirm"]`)?.focus());
  }
  function remove(index: number) {
    confirming = null;
    const list = removeItem(blocks, index);
    update(list);
    const next = list[index]?.key;
    tick().then(() => {
      if (next && focusControl(root ?? null, next, ['up', 'down', 'remove'])) return;
      root?.querySelector<HTMLButtonElement>('[data-act="add"]')?.focus();
    });
  }
  const infoOf = (type: string) => infos.find((info) => info.name === type);
  const hasErrors = (index: number) => Object.keys(errors).some((key) => key === `blocks.${index}` || key.startsWith(`blocks.${index}.`));
</script>

<section class="adm-stack" aria-label="Блоки записи" bind:this={root}>
  {#each blocks as block, index (block.key)}
    {@const info = infoOf(block.type)}
    <section class="zv-block" class:zv-block--selected={hasErrors(index)} aria-label={`Блок ${info?.label ?? block.type}`} data-key={block.key}>
      <div class="zv-block__head" data-head>
        <div class="zv-block__title">
          <span class={`zv-chip zv-chip--${blockTone(block.type)}`}>{info?.label ?? block.type}</span>
          {#if !block.editable}Только просмотр: блок неизвестной или более новой версии{/if}
        </div>
        {#if !disabled}
          <div class="zv-block__tools">
            <button class="zv-icon-btn" type="button" aria-label="Переместить блок выше" data-act="up" disabled={index === 0}
              onclick={() => move(index, -1)}><Icon name="up" /></button>
            <button class="zv-icon-btn" type="button" aria-label="Переместить блок ниже" data-act="down" disabled={index === blocks.length - 1}
              onclick={() => move(index, 1)}><Icon name="down" /></button>
            <button class="zv-icon-btn" type="button" aria-label="Удалить блок" data-act="remove"
              onclick={() => askRemove(block.key)}><Icon name="close" /></button>
          </div>
        {/if}
      </div>
      {#if confirming === block.key}
        <div class="adm-actions adm-block-confirm">
          <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" data-act="confirm"
            onclick={() => remove(index)}>Удалить блок</button>
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { confirming = null; }}>Отмена</button>
        </div>
      {/if}
      {#if errors[`blocks.${index}`]}<p class="adm-error" role="alert">{errors[`blocks.${index}`]}</p>{/if}
      {#if block.editable && info}
        <BlockFields fields={info.fields} values={block.props} {disabled} {locale}
          errors={errorsFor(errors, `blocks.${index}.props`)}
          onchange={(next) => update(blocks.map((item) => (item.key === block.key ? { ...item, props: next } : item)))} />
      {/if}
    </section>
  {/each}

  {#if !disabled}
    {#if choosing}
      <div class="adm-block-types" role="group" aria-label="Тип нового блока">
        {#each infos as info (info.name)}
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button"
            onclick={() => { update([...blocks, newBlock(info)]); choosing = false; }}>{info.label}</button>
        {/each}
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { choosing = false; }}>Отмена</button>
      </div>
    {:else}
      <button class="zv-btn zv-btn--add" type="button" data-act="add" onclick={() => { choosing = true; }}>+ Добавить блок</button>
    {/if}
  {/if}
</section>
