// Shared instances are supplied by the production host, including the SDK's ApiError.
export const platform = new Set([
  '@zveno/block-kit/catalog', '@zveno/block-kit/define', '@zveno/block-kit/document', '@zveno/block-kit/images',
  '@zveno/block-kit/registry', '@zveno/block-kit/rich-text', '@zveno/block-kit/rich-text-tree',
  '@zveno/db', '@zveno/db/schema', '@zveno/design', '@zveno/module-kit', '@zveno/module-kit/logging', '@zveno/theme-kit',
  'drizzle-orm', 'drizzle-orm/pg-core', 'parse5', 'zod',
]);
