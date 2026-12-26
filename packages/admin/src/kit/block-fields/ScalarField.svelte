<script lang="ts">
  import Field from '../Field.svelte';

  let { field, value, disabled = false, error = null, onvalue }: {
    field: {
      type: string;
      label: string;
      required?: boolean;
      options?: readonly { value: string; label: string }[];
    };
    value: unknown;
    disabled?: boolean;
    error?: string | null;
    onvalue: (value: string | boolean) => void;
  } = $props();

  const type = $derived(
    field.type === 'boolean' || field.type === 'textarea' || field.type === 'select' ? field.type : 'text',
  );
  const fieldValue = $derived(type === 'boolean' ? value === true : typeof value === 'string' ? value : '');
  const options = $derived(type === 'select' ? [
    ...(field.required ? [] : [{ value: '', label: 'Не выбрано' }]),
    ...(field.options ?? []),
  ] : []);
</script>

<Field label={field.label} {type} value={fieldValue} {options} {disabled} {error} {onvalue} />
