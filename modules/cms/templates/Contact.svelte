<script lang="ts">
  import { safeUrl, type ContactCopy, type TemplateProps } from '../../../packages/theme-kit/src/index';
  import { contactCopy } from './contact-copy';

  export let props: TemplateProps;
  export let copy: ContactCopy | undefined = undefined;
  const fields = ['name', 'email', 'message'] as const;
  $: form = props.form;
  $: strings = copy ?? contactCopy(props.locale);
  $: invalidFields = fields.filter((field) => form?.errors?.[field]);
</script>

<svelte:head>
  <meta name="robots" content="noindex,nofollow" />
  <link rel="stylesheet" href="/cms-assets/tokens.css" />
  <link rel="stylesheet" href="/cms-assets/zveno.css" />
  <link rel="stylesheet" href="/cms-assets/fonts.css" />
  <link rel="stylesheet" href="/cms-assets/contact.css" />
</svelte:head>

{#if form}
  <section class="cms-contact" data-template="cms/contact">
    <h1 class="t-h2">{strings.title}</h1>
    {#if form.sent}<p role="status">{strings.sent}</p>{/if}
    {#if invalidFields.length}
      <section class="cms-contact-summary" aria-labelledby="contact-errors" tabindex="-1">
        <h2 id="contact-errors" class="t-title-card-lg">{strings.summary}</h2>
        <ul>
          {#each invalidFields as field}
            <li><a class="zv-link" href="#contact-{field}">{strings[field]}: {form.errors?.[field]}</a></li>
          {/each}
        </ul>
      </section>
    {/if}
    <form method="post" action={form.action} class="cms-contact-form">
      <input type="hidden" name="token" value={form.token} />
      {#each fields as field}
        {@const error = form.errors?.[field]}
        {@const describedBy = `contact-${field}-hint${error ? ` contact-${field}-error` : ''}`}
        <div class="cms-contact-field">
          <label class="zv-field" for="contact-{field}">
            {strings[field]}
            {#if field === 'message'}
              <textarea class="zv-input" id="contact-{field}" name={field} rows="8" required
                aria-describedby={describedBy} aria-invalid={error ? true : undefined} value={form.values?.[field] ?? ''}></textarea>
            {:else}
              <input class="zv-input" id="contact-{field}" name={field} type={field === 'email' ? 'email' : 'text'}
                autocomplete={field} required aria-describedby={describedBy} aria-invalid={error ? true : undefined} value={form.values?.[field] ?? ''} />
            {/if}
          </label>
          <p class="cms-contact-hint" id="contact-{field}-hint">{strings[`${field}Hint`]}</p>
          {#if error}<p class="cms-contact-error" id="contact-{field}-error">{error}</p>{/if}
        </div>
      {/each}
      <p class="cms-contact-consent">{form.consent.text} <a class="zv-link" href={safeUrl(form.consent.privacyUrl)}>{strings.privacy}</a></p>
      <button type="submit" class="zv-btn zv-btn--primary">{strings.submit}</button>
    </form>
  </section>
{/if}
