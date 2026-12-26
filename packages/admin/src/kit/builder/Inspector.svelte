<script lang="ts">
  import BlockFields from '../block-fields/BlockFields.svelte';
  import DropdownMenu from '../primitives/DropdownMenu.svelte';
  import type { MenuAction } from '../primitives/menu-action.ts';
  import type { CatalogItem } from '../../../../block-kit/src/catalog.ts';
  import type { BuilderNode } from '../../../../block-kit/src/document.ts';
  import type { BuilderStyle } from '../../../../block-kit/src/layout.ts';

  let {
    node, block, locale, flat, disabled, visible, errors, actions, canChangeSubtree, columnsLimited, onfield, onstyle, onblur,
  }: {
    node: BuilderNode | undefined;
    block: CatalogItem | undefined;
    locale: string;
    flat: boolean;
    disabled: boolean;
    visible: boolean;
    errors: Record<string, string>;
    actions: readonly MenuAction[];
    canChangeSubtree: boolean;
    columnsLimited: boolean;
    onfield: (props: Record<string, unknown>, group?: string) => void;
    onstyle: (style: BuilderStyle) => void;
    onblur: () => void;
  } = $props();

  const editable = $derived(Boolean(node && block?.version === node.version));
  let heading: HTMLHeadingElement;
  let menu = $state<DropdownMenu>();

  export function focusActions() {
    if (menu) menu.focusTrigger();
    else heading.focus();
  }

  const styleFields = [
    { key: 'gap', label: 'Расстояние между блоками', options: { none: 'Нет', sm: 'Малое', md: 'Среднее', lg: 'Большое' } },
    { key: 'align', label: 'Выравнивание текста', options: { start: 'По началу строки', center: 'По центру', end: 'По концу строки' } },
    { key: 'tone', label: 'Фон', options: { base: 'Основной', muted: 'Приглушённый', accent: 'Акцентный' } },
  ] as const;

  function chooseStyle(key: keyof BuilderStyle, option: string) {
    const style = { ...node?.style };
    if (option) Object.assign(style, { [key]: option });
    else delete style[key];
    onstyle(style);
  }
</script>

<section class="inspector" aria-labelledby="builder-properties">
  <h2 class="t-admin-h2" id="builder-properties" bind:this={heading} tabindex="-1">Свойства блока</h2>
  {#if node}
    {#key node.id}
      <div class="block-title">
        <h3>{block?.label ?? node.type}</h3>
        {#if visible}
          <div class="block-menu">
            <DropdownMenu bind:this={menu} label="Действия блока" items={actions} />
          </div>
        {/if}
      </div>
      {#if !editable}
        <p class="adm-notice">
          {block ? `Версия ${node.version} недоступна для редактирования.` : 'Модуль этого блока недоступен.'}
          Настройки блока сохранятся в черновике.
        </p>
      {:else if block?.fields.length}
        <div class="fields" onfocusout={onblur}>
          <BlockFields fields={block.fields} values={node.props} {errors} {disabled} {locale} onchange={onfield} />
        </div>
      {/if}
      {#if editable && !flat}
        <fieldset class="fields style-fields">
          <legend class="t-admin-label">Оформление</legend>
          {#each styleFields as { key, label, options } (key)}
            {#if key !== 'gap' || block?.container}
              <label class="zv-field">{label}
                <select class="zv-input" value={node.style?.[key] ?? ''} {disabled}
                  onchange={(event) => chooseStyle(key, event.currentTarget.value)}>
                  <option value="">По теме</option>
                  {#each Object.entries(options) as [value, name] (value)}
                    <option {value}>{name}</option>
                  {/each}
                </select>
              </label>
            {/if}
          {/each}
        </fieldset>
      {/if}
      {#if errors['']}
        <p class="adm-error" role="alert">{errors['']}</p>
      {/if}
      {#if !canChangeSubtree}
        <p class="adm-notice">Для удаления нужны модули, которые поддерживают все блоки в этой части страницы.</p>
      {:else if columnsLimited}
        <p class="adm-notice">Группа колонок должна содержать от двух до четырёх столбцов.</p>
      {/if}
    {/key}
  {:else}
    <p class="adm-notice">Выберите блок на холсте или в списке.</p>
  {/if}
</section>

<style>
  .inspector, .fields {
    display: grid;
    gap: var(--space-12);
    min-width: 0;
  }

  .inspector {
    padding: var(--space-12);
  }

  h2, h3 { margin: 0; }
  h2:focus-visible { outline: var(--focus-width) solid var(--focus); outline-offset: var(--focus-width); }
  h3 { font-size: 15px; overflow-wrap: anywhere; }

  .block-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-4);
    border-block: 1px solid var(--line-faint);
  }
  .block-menu { margin-inline-start: auto; }

  .fields :global(.zv-block__grid) {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-12);
    padding: 0;
  }

  .fields :global(.adm-group), .fields :global(.adm-group__item), .fields :global(.zv-field) {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .fields :global(.adm-group__item .zv-block__grid) { padding: var(--space-8); }
  .fields :global(.adm-group__head), .fields :global(.zv-block__format) { flex-wrap: wrap; }
  .fields :global(.zv-pick), .fields :global(.zv-btn) { white-space: normal; height: auto; min-height: var(--control-admin); }

  .fields :global(.zv-input) {
    min-width: 0;
    width: 100%;
  }

  .style-fields {
    margin: 0;
    padding: var(--space-8) 0 0;
    border: 0;
  }

</style>
