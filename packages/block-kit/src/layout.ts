export const MAX_NODES = 200;
export const MAX_DEPTH = 8;

export const builderStyleValues = {
  gap: ['none', 'sm', 'md', 'lg'],
  align: ['start', 'center', 'end'],
  tone: ['base', 'muted', 'accent'],
} as const;

export type BuilderStyle = { [K in keyof typeof builderStyleValues]?: typeof builderStyleValues[K][number] };

export function isBuilderStyle(value: unknown): value is BuilderStyle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).every(([key, option]) =>
    Object.hasOwn(builderStyleValues, key)
      && (builderStyleValues[key as keyof BuilderStyle] as readonly unknown[]).includes(option));
}

export function isLayoutBlock(type: string): type is 'builder/section' | 'builder/columns' | 'builder/column' {
  return type === 'builder/section' || type === 'builder/columns' || type === 'builder/column';
}

export function allowsChildType(parent: string | undefined, child: string): boolean {
  return (parent === 'builder/columns') === (child === 'builder/column');
}

export function layoutChildCountIssue(type: string, count: number, container: boolean) {
  if (type === 'builder/columns' && (count < 2 || count > 4)) return 'invalid_column_count';
  if (count > 0 && !container) return 'unexpected_children';
}
