import type { BuilderBlock } from '../../../packages/module-kit/src/index.ts';
import type { BuilderNode } from '../../../packages/block-kit/src/document.ts';

type Source = { block: BuilderNode; definition: BuilderBlock };

function prefix({ block }: Source) {
  const group = block.props.group;
  return typeof group === 'string' && group ? group + '.' : '';
}

// The loader only gets the names it declared, without the group prefix.
// Forms and links can carry the other groups through a round trip, never arbitrary URL parameters.
export function pageQuery(sources: readonly Source[], raw: unknown) {
  const params = new Map<string, string>();
  if (raw && typeof raw === 'object') {
    for (const source of sources) {
      for (const key of source.definition.queryKeys ?? []) {
        const name = prefix(source) + key;
        if (!Object.hasOwn(raw, name)) continue;
        const value = (raw as Record<string, unknown>)[name];
        if (typeof value === 'string' && value.length <= 512) params.set(name, value);
      }
    }
  }

  return (source: Source) => {
    const group = prefix(source);
    const own = new Map<string, string>();
    const others = new Map(params);
    for (const key of source.definition.queryKeys ?? []) {
      const value = params.get(group + key);
      if (value !== undefined) own.set(key, value);
      others.delete(group + key);
    }
    return {
      query: Object.freeze(Object.fromEntries(own)),
      navigation: { prefix: group, preserved: Object.fromEntries(others) },
    };
  };
}
