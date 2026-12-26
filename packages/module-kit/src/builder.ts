import type { ZodType } from 'zod';
import type { ModuleDefinition } from './index.ts';
import type { BlockDefinition } from '../../block-kit/src/types.ts';

export type Props = Record<string, unknown>;

// Targets expose only public records. Resolve checks visibility on every request, including preview.
export type BuilderTarget = {
  name: string;
  label: string;
  path: string;
  samples: (locale: string) => Promise<{ slug: string; label: string }[]>;
  resolve: (input: { slug: string; locale: string }) => Promise<Props | null>;
};

export type BuilderBlock = BlockDefinition & {
  category: string;
  container?: boolean;
  target?: string;
  queryKeys?: readonly string[];
  // Политику форматированного текста задаёт модуль. Без схемы значения richText запрещены.
  richText?: ZodType;
  load?: (input: {
    props: Props;
    locale: string;
    record?: Readonly<Props>;
    query: Readonly<Record<string, string>>;
  }) => Promise<Props>;
};

export type BuilderDefinition = {
  // Opt in to extra routes or editor pages only when composed with withBuilder.
  activate?: (owner: ModuleDefinition) => ModuleDefinition;
  // Protect a wildcard handler's public paths. The prefix is the first segment without slashes.
  reservesPath?: (prefix: string, locales: readonly string[]) => boolean;
  blocks?: readonly BuilderBlock[];
  targets?: readonly BuilderTarget[];
};
