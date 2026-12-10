import { createDb, createUser, setUserPassword, setUserRole } from '../packages/db/src/index.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { readPassword } from './lib/read-password.ts';
import { parseUserCommand } from './lib/user-command.ts';

export async function runUserCommand(args: readonly string[]) {
  const command = parseUserCommand(args);
  const connection = createDb(readRuntimeEnv().databaseUrl);
  try {
    if (command.action === 'create') {
      const passwordHash = await hashPassword(await readPassword());
      await createUser(connection.db, { email: command.email, role: command.role, passwordHash });
      console.log(`Пользователь ${command.email} создан с ролью ${command.role}.`);
    } else if (command.action === 'password') {
      const passwordHash = await hashPassword(await readPassword());
      if (!await setUserPassword(connection.db, command.email, passwordHash)) {
        throw new Error(`Пользователь ${command.email} не найден.`);
      }
      console.log(`Пароль ${command.email} изменён, прежние сессии завершены.`);
    } else {
      if (!await setUserRole(connection.db, command.email, command.role)) {
        throw new Error(`Пользователь ${command.email} не найден.`);
      }
      console.log(`Роль ${command.email}: ${command.role}.`);
    }
  } finally {
    await connection.close();
  }
}
