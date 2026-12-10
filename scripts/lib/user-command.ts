import { parseArgs } from 'node:util';
import { isRole, roles, type Role } from '../../packages/module-kit/src/index.ts';

export type UserCommand =
  | { action: 'create'; email: string; role: Role }
  | { action: 'password'; email: string }
  | { action: 'role'; email: string; role: Role };

export const userUsage = [
  'Использование:',
  '  cms user create --email <почта> --role <роль>',
  '  cms user password --email <почта>',
  '  cms user role --email <почта> --role <роль>',
  `Роли: ${roles.join(', ')}. Пароль вводится скрыто, в аргументах он не передаётся.`,
].join('\n');

export function parseUserCommand(args: readonly string[]): UserCommand {
  const fail = (reason: string): never => {
    throw new Error(`${reason}\n${userUsage}`);
  };
  const [action, ...rest] = args;
  let values: { email?: string; role?: string };
  try {
    ({ values } = parseArgs({
      args: rest,
      options: { email: { type: 'string' }, role: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    return fail('Неизвестный аргумент.');
  }

  const email = (values.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return fail('Укажите почту: --email <почта>.');

  if (action === 'password') {
    if (values.role !== undefined) return fail('Команда password не принимает --role.');
    return { action, email };
  }
  if (action === 'create' || action === 'role') {
    if (!isRole(values.role)) return fail('Укажите роль: --role <роль>.');
    return { action, email, role: values.role };
  }
  return fail('Неизвестная команда.');
}
