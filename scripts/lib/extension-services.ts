import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { packageKey } from '@zveno/extension-kit';
import { planReleaseChange, type ChangeContext, type Prepared } from './extension-lifecycle.ts';
import { readOperatorCatalog, stageCandidate } from './operator-catalog.ts';

function deployConnection(databaseUrl: string) {
  let url: URL;
  try { url = new URL(databaseUrl); }
  catch { throw new Error('Invalid deployment database URL'); }
  if ((url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') ||
    url.username !== 'zveno_owner' || url.pathname !== '/zveno' || url.search || url.hash) {
    throw new Error('Deployment release services require an explicit zveno_owner connection to zveno without URL options');
  }
  // Compose gives the operator a passwordless URL and a separate PGPASSWORD.
  // The child has a minimal environment, so give its connection the password here.
  if (!url.password) {
    const password = process.env.PGPASSWORD;
    if (!password) throw new Error('Missing deployment operator password');
    url.password = encodeURIComponent(password);
  }
  return url.href;
}

/**
 * Private operator entry, after backup and drain. No process arguments, files
 * or environment variables come from a web request. The service is privileged
 * code: only the explicit grant for that exact signed archive can authorize it.
 */
export async function runReleaseServices(
  ctx: ChangeContext, approved: Prepared, options: { databaseUrl: string; deploy?: boolean; operationId?: string },
) {
  const plan = await planReleaseChange(ctx, approved.request);
  if (plan.digest !== approved.digest) throw new Error('Release approval changed');
  if (!plan.pending.length && !plan.tasks.length) return;
  const pkg = plan.packages.find(pkg => pkg.enabled && packageKey(pkg) === plan.request.key);
  if (!pkg) throw new Error('No approved migration target');
  const url = options.deploy ? deployConnection(options.databaseUrl) : options.databaseUrl;
  await stageCandidate(await readOperatorCatalog(ctx.dir), pkg.sha256, ctx.root);

  // The trusted bootstrap never participates in this protocol. Pass the
  // migration connection by IPC only. Package output must not enter the log.
  const child = spawn(process.execPath, [
    '--no-env-file', '--no-install', join(import.meta.dirname, '..', 'extension-service.ts'),
  ], {
    env: { NODE_ENV: 'production', NODE_PATH: resolve(import.meta.dirname, '../../node_modules'), PATH: process.env.PATH },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    detached: process.platform !== 'win32',
  });
  const { name, locales, defaultLocale } = ctx.site;
  await new Promise<void>((ok, fail) => {
    let acknowledged = false;
    const rejected = () => fail(new Error('Release service failed. Check the approved package and the migration journal.'));
    const timer = setTimeout(() => {
      if (process.platform !== 'win32' && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); return; }
        catch { /* No live group. */ }
      }
      child.kill('SIGKILL');
    }, 300_000);
    child.once('error', () => { clearTimeout(timer); rejected(); });
    child.on('message', value => { if (value === 'applied') acknowledged = true; });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0 && acknowledged) ok();
      else rejected();
    });
    child.send({
      url, deploy: options.deploy === true,
      site: { name, locales, defaultLocale }, dir: ctx.dir, root: ctx.root,
      request: plan.request, digest: plan.digest, operationId: options.operationId,
    });
  });
  // An early return, crash or stale service report cannot publish a release.
  const final = await planReleaseChange(ctx, plan.request);
  if (final.pending.length || final.tasks.length || final.compositionDigest !== plan.compositionDigest) {
    throw new Error('Release changed or service work is incomplete');
  }
}
