import type { SiteConfig } from '@zveno/module-kit';

export function sourceOutput() {
  return process.env.NODE_ENV === 'development' && process.env.ZVENO_DEV_MODULES === '1'
    ? process.env.ZVENO_DEV_OUTPUT || 'dist' : 'dist';
}

// Only the Dev launcher supplies a private snapshot to its child processes.
// All children in a build see the same composition, even during a link edit.
export function devLinks(): readonly { name: string; directory: string }[] {
  return process.env.NODE_ENV === 'development' && process.env.ZVENO_DEV_MODULES === '1'
    ? JSON.parse(process.env.ZVENO_DEV_LINKS || '[]') : [];
}

export async function sourceSite(site: SiteConfig) {
  const links = devLinks();
  if (!links.length) return site;
  const { withDevModules, readLinkState } = await import('./module-link.ts');
  if (JSON.stringify(links) !== JSON.stringify(await readLinkState(sourceOutput()))) {
    throw new Error('Module links changed during startup.');
  }
  if (!process.env.ZVENO_DEV_OUTPUT) throw new Error('Missing private development output.');
  return withDevModules(site, links, sourceOutput());
}
