<script lang="ts" module>
  let instances = 0;
</script>

<script lang="ts">
  import { Field } from '../../../../packages/admin/src/kit/index';
  import { tick } from 'svelte';
  import { focusControl } from '../lib/focus';
  import { errorForField, errorsFor, moveItem, reconcileKeys, removeItem, type BlockFieldInfo } from '../lib/blocks';
  import BlockFields from './BlockFields.svelte';
  import Icon from './Icon.svelte';
  import ImageField from './ImageField.svelte';
  import RichTextField from './RichTextField.svelte';

  let { fields, values, errors = {}, disabled = false, locale = '', onchange }: {
    fields: BlockFieldInfo[];
    values: Record<string, unknown>;
    errors?: Record<string, string>;
    disabled?: boolean;
    locale?: string;
    onchange: (values: Record<string, unknown>) => void;
  } = $props();

  const text = (name: string) => (typeof values[name] === 'string' ? (values[name] as string) : '');
  const items = (name: string) =>
    (Array.isArray(values[name]) ? (values[name] as Record<string, unknown>[]) : []);
  const setValue = (name: string, value: unknown) => onchange({ ...values, [name]: value });
  const setItem = (name: string, index: number, next: Record<string, unknown>) =>
    setValue(name, items(name).map((item, position) => (position === index ? next : item)));
  // Не реактивный объект: ключи создаются при первом показе и затем меняются только обработчиками.
  const uid = `adm-group-error-${++instances}`;
  const groupKeys: Record<string, string[]> = {};
  let root: HTMLElement | undefined;
  const keysOf = (name: string) => {
    groupKeys[name] = reconcileKeys(groupKeys[name] ?? [], items(name).length);
    return groupKeys[name];
  };
  function moveGroupItem(name: string, index: number, delta: -1 | 1) {
    const key = keysOf(name)[index];
    groupKeys[name] = moveItem(keysOf(name), index, delta);
    setValue(name, moveItem(items(name), index, delta));
    tick().then(() => focusControl(root ?? null, key, delta < 0 ? ['up', 'down'] : ['down', 'up']));
  }
  function removeGroupItem(name: string, index: number) {
    groupKeys[name] = removeItem(keysOf(name), index);
    setValue(name, removeItem(items(name), index));
    const next = groupKeys[name][index] ?? groupKeys[name][index - 1];
    tick().then(() => {
      if (next !== undefined && focusControl(root ?? null, next, ['up', 'down', 'remove'])) return;
      root?.querySelector<HTMLButtonElement>(`[data-add="${name}"]`)?.focus();
    });
  }
  function addGroupItem(name: string) {
    groupKeys[name] = [...keysOf(name), reconcileKeys([], 1)[0]];
    setValue(name, [...items(name), {}]);
  }
  const options = (field: BlockFieldInfo) => [
    ...(field.required ? [] : [{ value: '', label: 'Не выбрано' }]),
    ...(field.options ?? []),
  ];
</script>

<div class="zv-block__grid" bind:this={root}>
  {#each fields as field (field.name)}
    {#if field.type === 'group'}
      <fieldset class="adm-group" aria-describedby={errors[field.name] ? `${uid}-${field.name}` : undefined}>
        <legend class="t-admin-label">{field.label}</legend>
        {#each items(field.name) as item, index (keysOf(field.name)[index])}
          {@const label = `${field.itemLabel ?? 'Элемент'} ${index + 1}`}
          <section class="adm-group__item" aria-label={label} data-key={keysOf(field.name)[index]}>
            <div class="adm-group__head" data-head>
              <span class="zv-count">{label}</span>
              {#if !disabled}
                <span class="zv-block__tools">
                  <button class="zv-icon-btn" type="button" aria-label="Переместить элемент выше" data-act="up" disabled={index === 0}
                    onclick={() => moveGroupItem(field.name, index, -1)}><Icon name="up" /></button>
                  <button class="zv-icon-btn" type="button" aria-label="Переместить элемент ниже" data-act="down"
                    disabled={index === items(field.name).length - 1}
                    onclick={() => moveGroupItem(field.name, index, 1)}><Icon name="down" /></button>
                  <button class="zv-icon-btn" type="button" aria-label="Удалить элемент" data-act="remove"
                    onclick={() => removeGroupItem(field.name, index)}><Icon name="close" /></button>
                </span>
              {/if}
            </div>
            <BlockFields fields={field.fields ?? []} values={item} {disabled} {locale}
              errors={errorsFor(errors, `${field.name}.${index}`)}
              onchange={(next) => setItem(field.name, index, next)} />
          </section>
        {/each}
        {#if errors[field.name]}<span class="adm-field-error" id={`${uid}-${field.name}`} role="alert">{errors[field.name]}</span>{/if}
        {#if !disabled && items(field.name).length < (field.max ?? 100)}
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" data-add={field.name}
            onclick={() => addGroupItem(field.name)}>Добавить элемент</button>
        {/if}
      </fieldset>
    {:else if field.type === 'boolean'}
      <Field label={field.label} type="boolean" value={values[field.name] === true} {disabled}
        error={errors[field.name] ?? null} onvalue={(next) => setValue(field.name, next)} />
    {:else if field.type === 'select'}
      <Field label={field.label} type="select" value={text(field.name)} options={options(field)} {disabled}
        error={errors[field.name] ?? null} onvalue={(next) => setValue(field.name, next)} />
    {:else if field.type === 'textarea'}
      <Field label={field.label} type="textarea" value={text(field.name)} {disabled}
        error={errors[field.name] ?? null} onvalue={(next) => setValue(field.name, next)} />
    {:else if field.type === 'richText'}
      <RichTextField label={field.label} value={values[field.name]} {disabled}
        error={errorForField(errors, field.name)} onchange={(next) => setValue(field.name, next)} />
    {:else if field.type === 'image'}
      <ImageField label={field.label} value={values[field.name]} {locale} {disabled}
        error={errors[field.name] ?? null}
        onchange={(next) => {
          const { [field.name]: _removed, ...rest } = values;
          onchange(next === undefined ? rest : { ...rest, [field.name]: next });
        }} />
    {:else}
      <Field label={field.label} value={text(field.name)} {disabled}
        error={errors[field.name] ?? null} onvalue={(next) => setValue(field.name, next)} />
    {/if}
  {/each}
</div>
