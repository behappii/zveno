<script lang="ts" module>
  let counter = 0;
</script>

<script lang="ts">
  type Option = { value: string; label: string };

  let {
    label,
    value = $bindable(),
    type = 'text',
    error = null,
    options = [],
    disabled = false,
    autocomplete = 'off',
    onedit,
    onvalue,
  }: {
    label: string;
    value: string | boolean;
    type?: 'text' | 'email' | 'password' | 'textarea' | 'select' | 'boolean';
    error?: string | null;
    options?: Option[];
    disabled?: boolean;
    autocomplete?: 'email' | 'current-password' | 'off';
    onedit?: () => void;
    onvalue?: (value: string | boolean) => void;
  } = $props();

  const errorId = `adm-field-error-${++counter}`;

  function edit(next: string | boolean) {
    value = next;
    onedit?.();
    onvalue?.(next);
  }
</script>

{#if type === 'boolean'}
  <label class="zv-check">
    <input
      type="checkbox"
      checked={value === true}
      {disabled}
      onchange={(event) => edit(event.currentTarget.checked)}
    />
    {label}
  </label>
{:else}
  <div class="adm-field">
    <label class="zv-field">
      {label}
      {#if type === 'textarea'}
        <textarea
          class="zv-input adm-textarea"
          rows="4"
          value={String(value ?? '')}
          {disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          oninput={(event) => edit(event.currentTarget.value)}
        ></textarea>
      {:else if type === 'select'}
        <select
          aria-label={label}
          class="zv-input"
          value={String(value ?? '')}
          {disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          onchange={(event) => edit(event.currentTarget.value)}
        >
          {#each options as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      {:else}
        <input
          class="zv-input"
          {type}
          value={String(value ?? '')}
          {disabled}
          {autocomplete}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          oninput={(event) => edit(event.currentTarget.value)}
        />
      {/if}
    </label>
    {#if error}<span class="adm-field-error" id={errorId} role="alert">{error}</span>{/if}
  </div>
{/if}
