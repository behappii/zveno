<script lang="ts">
  import { SITE_AUTH_TEMPLATE, siteAuthStyles } from '../src/auth-contract';
  import type { VisitorAuthTemplateProps } from '../src/public-view';

  export let props: VisitorAuthTemplateProps;
  $: account = props.account;
</script>

<svelte:head>
  <meta name="robots" content="noindex,nofollow" />
  {#each siteAuthStyles as href}
    <link rel="stylesheet" {href} />
  {/each}
</svelte:head>

{#if account}
  <section class="visitor-auth" data-template={SITE_AUTH_TEMPLATE}>
    <h1 class="t-h2">{account.title}</h1>
    {#if account.session}
      <p>{account.session.label} <strong>{account.session.email}</strong></p>
    {/if}
    {#if account.notice}
      <p class="account-error" role="alert">{account.notice}</p>
    {/if}
    {#if account.form}
      <form class="account-form" method="post" action={account.form.action}>
        {#if account.form.csrfToken}
          <input type="hidden" name="csrfToken" value={account.form.csrfToken} />
        {/if}
        {#each account.form.fields ?? [] as field}
          <div>
            <label class="zv-field" for="account-{field.name}">
              {field.label}
              <input class="zv-input" id="account-{field.name}" name={field.name} type={field.type}
                autocomplete={field.autocomplete} minlength={field.minlength} maxlength={field.maxlength}
                value={field.value} required aria-invalid={field.error ? true : undefined}
                aria-describedby={field.error ? `account-${field.name}-error` : field.hint ? `account-${field.name}-hint` : undefined} />
            </label>
            {#if field.error}
              <p class="account-error t-small" id="account-{field.name}-error">{field.error}</p>
            {/if}
            {#if field.hint}
              <p class="account-hint t-small" id="account-{field.name}-hint">{field.hint}</p>
            {/if}
          </div>
        {/each}
        <button class="zv-btn {account.session ? 'zv-btn--secondary' : 'zv-btn--primary'}" type="submit">{account.form.submit}</button>
      </form>
    {/if}
    {#if account.link}
      <a class="zv-link" href={account.link.href}>{account.link.label}</a>
    {/if}
  </section>
{/if}
