import { escapeHtml, type RenderResult, type TemplateProps } from '../../../packages/theme-kit/src/index.ts';
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, SITE_AUTH_TEMPLATE, siteAuthStyles } from './auth-contract.ts';

export type AccountAction = 'login' | 'register';
type AccountFieldName = 'email' | 'password';
export type AccountErrors = Partial<Record<AccountFieldName, string>>;

export function accountCopy(locale: string) {
  const ru = /^ru(?:-|$)/i.test(locale);
  return {
    login: ru ? 'Вход' : 'Sign in',
    register: ru ? 'Регистрация' : 'Create an account',
    account: ru ? 'Учётная запись' : 'Your account',
    email: ru ? 'Электронная почта' : 'Email address',
    password: ru ? 'Пароль' : 'Password',
    passwordHint: ru ? `От ${PASSWORD_MIN_LENGTH} до ${PASSWORD_MAX_LENGTH} символов.` : `Use ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`,
    passwordInvalid: ru ? `Введите пароль длиной до ${PASSWORD_MAX_LENGTH} символов.` : `Enter a password of up to ${PASSWORD_MAX_LENGTH} characters.`,
    emailInvalid: ru ? 'Введите действительный адрес электронной почты.' : 'Enter a valid email address.',
    emailTaken: ru ? 'Этот адрес уже зарегистрирован.' : 'An account already uses this email address.',
    invalidLogin: ru ? 'Неверная почта или пароль.' : 'Incorrect email address or password.',
    rateLimited: ru ? 'Слишком много попыток. Повторите позже.' : 'Too many attempts. Try again later.',
    signIn: ru ? 'Войти' : 'Sign in',
    signUp: ru ? 'Зарегистрироваться' : 'Create account',
    signOut: ru ? 'Выйти' : 'Sign out',
    session: ru ? 'Вы вошли как' : 'You are signed in as',
    boards: ru ? 'Перейти к доскам' : 'Go to boards',
    errorTitle: ru ? 'Не удалось обработать запрос' : 'Unable to process the request',
    retry: ru ? 'Открыть форму' : 'Open the form',
    rejected: ru ? 'Откройте форму и повторите попытку.' : 'Open the form and try again.',
    tooLarge: ru ? 'Отправленные данные превышают допустимый размер.' : 'The submitted data exceeds the size limit.',
    unavailable: ru ? 'Вход и регистрация временно недоступны. Повторите позже.' : 'Sign-in and registration are temporarily unavailable. Try again later.',
  };
}

type AccountField = {
  name: AccountFieldName;
  label: string;
  type: 'email' | 'password';
  autocomplete: 'username' | 'new-password' | 'current-password';
  maxlength: number;
  minlength?: number;
  value?: string;
  error?: string;
  hint?: string;
};

export type AccountPage = {
  title: string;
  notice?: string;
  link?: { href: string; label: string };
  form?: {
    action: string;
    csrfToken?: string;
    submit: string;
    fields?: AccountField[];
  };
  session?: { email: string; label: string };
};

export type VisitorAuthTemplateProps = TemplateProps & { account?: AccountPage };

export function credentialFields(copy: ReturnType<typeof accountCopy>, action: AccountAction, email: string, errors: AccountErrors) {
  const registering = action === 'register';
  return [
    { name: 'email', label: copy.email, type: 'email', autocomplete: 'username', maxlength: EMAIL_MAX_LENGTH,
      value: email, error: errors.email },
    { name: 'password', label: copy.password, type: 'password', autocomplete: registering ? 'new-password' : 'current-password',
      maxlength: PASSWORD_MAX_LENGTH, minlength: registering ? PASSWORD_MIN_LENGTH : undefined,
      error: errors.password, hint: registering && !errors.password ? copy.passwordHint : undefined },
  ] satisfies AccountField[];
}

export function renderAccountFallback(page: AccountPage, siteName: string): RenderResult {
  const attributes = (field: AccountField) =>
    `class="zv-input" id="account-${field.name}" name="${field.name}" type="${field.type}" autocomplete="${field.autocomplete}" maxlength="${field.maxlength}" required`
    + (field.minlength ? ` minlength="${field.minlength}"` : '')
    + (field.value !== undefined ? ` value="${escapeHtml(field.value)}"` : '')
    + (field.error ? ` aria-invalid="true" aria-describedby="account-${field.name}-error"`
      : field.hint ? ` aria-describedby="account-${field.name}-hint"` : '');

  const { form, session, notice, link } = page;
  const fields = form?.fields?.map((field) => `<div><label class="zv-field" for="account-${field.name}">${escapeHtml(field.label)}<input ${attributes(field)}></label>`
    + (field.error ? `<p class="account-error t-small" id="account-${field.name}-error">${escapeHtml(field.error)}</p>` : '')
    + (field.hint ? `<p class="account-hint t-small" id="account-${field.name}-hint">${escapeHtml(field.hint)}</p>` : '')
    + '</div>').join('') ?? '';
  return {
    head: '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">'
      + `<title>${escapeHtml(page.title)} · ${escapeHtml(siteName)}</title>`
      + siteAuthStyles.map((href) => `<link rel="stylesheet" href="${href}">`).join(''),
    body: `<main id="content" class="zv-site visitor-auth" data-template="${SITE_AUTH_TEMPLATE}"><h1 class="t-h2">${escapeHtml(page.title)}</h1>`
      + (session ? `<p>${escapeHtml(session.label)} <strong>${escapeHtml(session.email)}</strong></p>` : '')
      + (notice ? `<p class="account-error" role="alert">${escapeHtml(notice)}</p>` : '')
      + (form ? `<form class="account-form" method="post" action="${escapeHtml(form.action)}">`
        + (form.csrfToken ? `<input type="hidden" name="csrfToken" value="${escapeHtml(form.csrfToken)}">` : '')
        + `${fields}<button class="zv-btn ${session ? 'zv-btn--secondary' : 'zv-btn--primary'}" type="submit">${escapeHtml(form.submit)}</button></form>` : '')
      + (link ? `<a class="zv-link" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>` : '')
      + '</main>',
  };
}
