import { z } from 'zod';
import type { Catalog } from '@zveno/block-kit/catalog';
import type { BuilderTarget, ModuleDefinition } from '@zveno/module-kit';
import type { DocumentSummary } from './store.ts';

export type Targets = ReadonlyMap<string, BuilderTarget>;

// One public URL segment, shared by the router, samples and preview.
export const sampleSlug = z.string().max(100).regex(/^[\p{L}\p{N}_-]+$/u);

export function collectTargets(modules: readonly ModuleDefinition[]): Targets {
  const targets = new Map<string, BuilderTarget>();
  const paths = new Map<string, string>();
  for (const owner of modules) {
    for (const target of owner.builder?.targets ?? []) {
      const key = owner.name + '/' + target.name;
      if (!/^[a-z][a-z0-9-]*$/.test(target.name)) throw new Error('Invalid builder target: ' + key);
      if (targets.has(key)) throw new Error('Duplicate builder target: ' + key);
      // A single fixed prefix leaves /:locale/... unambiguous in every site language.
      const { path } = target;
      if (!/^\/[a-z][a-z0-9-]*\/:slug$/.test(path) || /^\/(pages|api|admin|themes|media)\//.test(path)) {
        throw new Error(`Invalid builder target path for ${key}: ${path}`);
      }
      if (paths.has(path)) throw new Error(`Duplicate builder target path ${path}: ${paths.get(path)}, ${key}`);
      paths.set(path, key);
      // Route metadata must stay in sync with publicPrefixes even if an owner later edits its config.
      targets.set(key, {
        name: target.name, label: target.label, path,
        samples: locale => target.samples(locale),
        resolve: input => target.resolve(input),
      });
    }
  }
  return targets;
}

// Fastify prefers a parameterized route over a wildcard even when no template has been published.
export function assertTargetPathsAvailable(
  targets: Targets, modules: readonly ModuleDefinition[], locales: readonly string[],
) {
  for (const [key, { path }] of targets) {
    const prefix = path.split('/')[1];
    const reservedBy = locales.includes(prefix) ? 'site locale'
      : modules.find(owner => owner.builder?.reservesPath?.(prefix, locales))?.name;
    if (reservedBy) throw new Error(`Builder target ${key}: path ${path} is reserved by ${reservedBy}`);
  }
}

export function documentCatalog(catalog: Catalog, document?: Pick<DocumentSummary, 'kind' | 'key'>): Catalog {
  const key = document?.kind === 'template' ? document.key : undefined;
  return new Map([...catalog].filter(([, block]) => !block.target || block.target === key));
}
