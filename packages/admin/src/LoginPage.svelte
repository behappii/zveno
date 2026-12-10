<script lang="ts">
  import markUrl from '../../../design/zveno-mark.svg';
  import { Field, api, session, type Session } from './kit/index';
  import { loginErrorMessage } from './lib/login-error';

  let email = $state('');
  let password = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = null;
    try {
      session.set(await api.post<Session>('/api/auth/login', { email, password }));
    } catch (failure) {
      error = loginErrorMessage(failure);
    } finally {
      busy = false;
    }
  }
</script>

<main class="adm-login">
  <form class="adm-login__panel" onsubmit={submit} novalidate>
    <div class="zv-logo">
      <img src={markUrl} width="34" height="34" alt="" />
      <span class="zv-logo__word">Zveno</span>
    </div>
    <h1 class="t-admin-h2 adm-login__title">Вход в админку</h1>
    <Field label="Почта" type="email" autocomplete="email" bind:value={email} />
    <Field label="Пароль" type="password" autocomplete="current-password" bind:value={password} />
    {#if error}<p class="adm-error" role="alert">{error}</p>{/if}
    <button class="zv-btn zv-btn--admin zv-btn--primary" type="submit" disabled={busy}>Войти</button>
  </form>
</main>
