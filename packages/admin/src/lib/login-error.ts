import { ApiFailure } from './api.ts';
import { plural } from './format.ts';

// Текст под формой входа по ответу сервера.
export function loginErrorMessage(failure: unknown): string {
  if (!(failure instanceof ApiFailure)) return 'Не удалось войти. Повторите попытку.';
  if (failure.status === 429) {
    const minutes = Math.max(1, Math.ceil((failure.retryAfter ?? 60) / 60));
    return `Слишком много попыток. Повторите через ${plural(minutes, ['минуту', 'минуты', 'минут'])}`;
  }
  if (failure.code === 'csrf_failed') {
    return 'Админка открыта по адресу, который сервер не ожидает. '
      + 'Откройте её по адресу, заданному в настройке PUBLIC_ORIGIN '
      + '(127.0.0.1 и localhost — разные адреса).';
  }
  if (failure.status === 400) return 'Введите почту и пароль.';
  return failure.message;
}
