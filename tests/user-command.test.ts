import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUserCommand } from '../scripts/lib/user-command.ts';

test('parses user commands', () => {
  assert.deepEqual(parseUserCommand(['create', '--email', ' Ann@Zveno.Local', '--role', 'editor']), {
    action: 'create', email: 'ann@zveno.local', role: 'editor',
  });
  assert.deepEqual(parseUserCommand(['password', '--email', 'ann@zveno.local']), {
    action: 'password', email: 'ann@zveno.local',
  });
  assert.deepEqual(parseUserCommand(['role', '--email', 'ann@zveno.local', '--role', 'admin']), {
    action: 'role', email: 'ann@zveno.local', role: 'admin',
  });
});

test('rejects incomplete or unknown commands with usage text', () => {
  for (const args of [
    [],
    ['delete', '--email', 'ann@zveno.local'],
    ['create', '--email', 'ann@zveno.local'],
    ['create', '--role', 'admin'],
    ['create', '--email', 'not-an-email', '--role', 'admin'],
    ['create', '--email', 'ann@zveno.local', '--role', 'root'],
    ['role', '--email', 'ann@zveno.local'],
    ['password'],
    ['password', '--email', 'ann@zveno.local', '--password', 'secret'],
  ]) {
    assert.throws(() => parseUserCommand(args), /cms user create/, JSON.stringify(args));
  }
});
