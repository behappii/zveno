import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PublicServices, RequiredTemplate, SiteContext } from '@zveno/module-kit';
import { boundedProbe } from '../readiness.ts';
import type { LoadedTheme } from '../theme-loader.ts';
import { probePublicServices } from './probe.ts';

async function digest(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Keep the bytes of the running bundle authoritative. If a volume is restored,
// accept identical files even when their timestamps and inode numbers change.
async function fileCheck(path: string) {
  let last = await lstat(path, { bigint: true });
  if (!last.isFile()) throw new Error('Expected a regular theme file');
  const expected = await digest(path);
  let matches = true;
  return async () => {
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile() || stat.size !== last.size) return false;
    if (stat.ctimeNs !== last.ctimeNs || stat.ino !== last.ino || stat.dev !== last.dev) {
      matches = await digest(path) === expected;
      last = stat;
    }
    return matches;
  };
}

function renderCheck(probe: () => Promise<void>) {
  let nextRender = 0;
  return async () => {
    // The endpoint is public. Reuse a successful render for at most a second,
    // scoped to this loaded theme, without caching file or database availability.
    const now = performance.now();
    if (now >= nextRender) {
      await probe();
      nextRender = now + 1_000;
    }
    return true;
  };
}

export async function createThemeReadiness(theme: LoadedTheme, probe: () => Promise<void>) {
  const dir = dirname(theme.assetsDir);
  const checks = await Promise.all([
    join(dir, 'theme.json'), join(dir, 'server/index.js'), ...(theme.ssrFiles ?? []),
  ].map(fileCheck));
  const files = async () => (await Promise.all(checks.map(check => check()))).every(Boolean);
  function newProbe() {
    const render = renderCheck(probe);
    return boundedProbe(async () => await files() && await render());
  }
  // Activation can recover a renderer whose previous probe never settled.
  // Keep the original file digests across activations of this loaded bundle.
  return { files, ready: newProbe(), reset() { this.ready = newProbe(); } };
}

export function createPublicReadiness(
  services: PublicServices | undefined, required: readonly RequiredTemplate[], site: SiteContext,
) {
  if (!services) return async () => false;
  const render = renderCheck(() => probePublicServices(services, required, site));
  return boundedProbe(async () => {
    if (required.some(({ name }) => services.supports?.(name) === false)) return false;
    return render();
  });
}
