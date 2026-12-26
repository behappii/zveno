import { z } from 'zod';
import { validateRichText } from './rich-text-tree.ts';

export { RICH_TEXT_LIMITS, isSafeRichTextHref, validateRichText } from './rich-text-tree.ts';

export const richTextSchema = z.unknown().superRefine((value, context) => {
  const result = validateRichText(value);
  if (!result.ok) {
    context.addIssue({
      code: 'custom',
      message: result.message,
      path: result.path ? result.path.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [],
    });
  }
});
