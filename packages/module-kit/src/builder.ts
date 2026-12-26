import type { ZodType } from 'zod';
import type { BlockDefinition } from '../../block-kit/src/types.ts';

export type Props = Record<string, unknown>;

export type BuilderBlock = BlockDefinition & {
  category: string;
  container?: boolean;
  // Политику форматированного текста задаёт модуль. Без схемы значения richText запрещены.
  richText?: ZodType;
  load?: (input: { props: Props; locale: string }) => Promise<Props>;
};

export type BuilderDefinition = {
  blocks?: readonly BuilderBlock[];
};
