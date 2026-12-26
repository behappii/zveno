<script lang="ts">
  import BlockFields from '../block-fields/BlockFields.svelte';
  import type { CatalogItem } from '../../../../block-kit/src/catalog.ts';
  import type { BuilderNode } from '../../../../block-kit/src/document.ts';
  import type { BuilderStyle } from '../../../../block-kit/src/layout.ts';
  import up from '../../../../../design/icons/chevron-up.svg';
  import down from '../../../../../design/icons/chevron-down.svg';

  let {
    node, block, locale, flat, disabled, errors, canMoveUp, canMoveDown, canChangeSubtree, canRemove, canDuplicate,
    onfield, onstyle, onblur, onmove, onduplicate, onremove,
  }: {
    node: BuilderNode | undefined;
    block: CatalogItem | undefined;
    locale: string;
    flat: boolean;
    disabled: boolean;
    errors: Record<string, string>;
    canMoveUp: boolean;
    canMoveDown: boolean;
    canChangeSubtree: boolean;
    canRemove: boolean;
    canDuplicate: boolean;
    onfield: (props: Record<string, unknown>, group?: string) => void;
    onstyle: (style: BuilderStyle) => void;
    onblur: () => void;
    onmove: (delta: -1 | 1) => void;
    onduplicate: () => void;
    onremove: () => void;
  } = $props();

  const editable = $derived(Boolean(node && block?.version === node.version));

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
  <h2 class="t-admin-h2" id="builder-properties">Свойства блока</h2>
  {#if node}
    {#key node.id}
      <div class="block-title">
        <h3>{block?.label ?? node.type}</h3>
        <div class="zv-block__tools" role="group" aria-label="Перемещение блока">
          <button type="button" class="zv-icon-btn" aria-label="Переместить блок выше" disabled={disabled || !canMoveUp}
            onclick={() => onmove(-1)}><img src={up} alt="" width="18" height="18" /></button>
          <button type="button" class="zv-icon-btn" aria-label="Переместить блок ниже" disabled={disabled || !canMoveDown}
            onclick={() => onmove(1)}><img src={down} alt="" width="18" height="18" /></button>
        </div>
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
      <div class="actions">
        {#if canChangeSubtree}
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={disabled || !canDuplicate}
            onclick={onduplicate}>Дублировать</button>
        {/if}
        <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={disabled || !canRemove}
          aria-describedby={!canChangeSubtree ? 'builder-remove-unavailable' : undefined} onclick={onremove}>Удалить</button>
        {#if !canChangeSubtree}
          <p class="adm-notice" id="builder-remove-unavailable">Для удаления нужны модули, которые поддерживают все блоки в этой части страницы.</p>
        {:else if !canRemove || !canDuplicate}
          <p class="adm-notice">Группа колонок должна содержать от двух до четырёх столбцов.</p>
        {/if}
      </div>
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
  h3 { font-size: 15px; overflow-wrap: anywhere; }

  .block-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    border-block: 1px solid var(--line-faint);
  }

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

  .actions p { flex-basis: 100%; }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
    border-top: 1px solid var(--line-faint);
    padding-top: var(--space-12);
  }
</style>
