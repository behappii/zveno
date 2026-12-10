import { ApiFailure } from './api.ts';

// Выход подтверждён, если запрос удался (204) или сервер говорит,
// что сессии уже нет (401). Любая другая ошибка — выход не состоялся.
export function isSignOutConfirmed(failure: unknown): boolean {
  return failure instanceof ApiFailure && failure.status === 401;
}
