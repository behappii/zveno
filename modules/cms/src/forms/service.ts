import { z } from 'zod';
import { FormValidationError, type FormErrors, type FormSubmissionInput, type FormSubmissionStore } from './types.ts';

const emailSchema = z.email();
function validText(value: string): boolean { return !value.includes('\0') && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value); }
export function createFormService(options: { store: FormSubmissionStore; locales: readonly string[] }) {
  return {
    async submit(input: FormSubmissionInput): Promise<{ id: number }> {
      if (input.formKey !== 'contact' || !options.locales.includes(input.locale) || typeof input.nonceHash !== 'string' || input.nonceHash.length !== 64 || !/^[a-f0-9]{64}$/.test(input.nonceHash)) throw new Error('Invalid contact metadata');
      const ru = input.locale === 'ru';
      const fields: FormErrors = {};
      const value = { ...input };
      for (const field of ['name', 'email', 'message'] as const) {
        const raw = input[field];
        value[field] = typeof raw === 'string' ? (field === 'message' ? raw.replace(/\r\n?/g, '\n') : raw).trim() : '';
        const max = field === 'name' ? 100 : field === 'email' ? 320 : 5000;
        const length = Array.from(value[field]).length;
        if (typeof raw !== 'string' || !validText(raw) || length < 1 || length > max) {
          fields[field] = ru ? `Введите от 1 до ${max} символов.` : `Enter between 1 and ${max} characters.`;
        }
      }
      if (!fields.email && !emailSchema.safeParse(value.email).success) fields.email = ru ? 'Введите корректный email.' : 'Enter a valid email address.';
      if (Object.keys(fields).length) throw new FormValidationError(fields);
      return options.store.insertOnce(value);
    },
  };
}
