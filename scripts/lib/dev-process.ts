import { spawn } from 'node:child_process';

type DevStep = {
  env: NodeJS.ProcessEnv;
  step: string;
  ipc?: boolean;
  signal: AbortSignal;
  graceMs?: number;
};

// Keep each command in its own group. A linked module may register a close hook
// that never returns, so a stopped group has a bounded time to exit gracefully.
export function devProcess(command: string, args: string[], { env, step, ipc, signal, graceMs = 5000 }: DevStep) {
  signal.throwIfAborted();
  const detached = process.platform !== 'win32';
  const child = spawn(command, args, {
    stdio: ipc ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit', env, detached,
  });
  let timer: NodeJS.Timeout | undefined;
  let exited = false;
  function kill(name: NodeJS.Signals) {
    if (exited) return;
    if (detached && child.pid) {
      try { process.kill(-child.pid, name); return; }
      catch { /* The group may already have exited. */ }
    }
    child.kill(name);
  }
  function stop() {
    if (timer || exited) return;
    timer = setTimeout(() => kill('SIGKILL'), graceMs);
    kill('SIGTERM');
  }
  signal.addEventListener('abort', stop, { once: true });
  const finished = new Promise<void>((ok, fail) => {
    child.once('error', () => fail(new Error('Could not start ' + step + '.')));
    child.once('exit', (code, reason) => {
      // The leader may exit first or fail during startup. Only its owned
      // process group can still hold descendants after this point.
      if (detached && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch { /* No surviving group. */ }
      }
      if (timer || code === 0) ok();
      else fail(new Error(step + ' failed (' + (code ?? reason) + ').'));
    });
  }).finally(() => {
    exited = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  });
  return { child, stop, finished };
}
