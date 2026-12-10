import { z } from 'zod';
import { ApiError, MAX_DB_INTEGER } from '../../../../packages/module-kit/src/index.ts';
import type { SubmissionAdminStore, SubmissionDetail, SubmissionList, SubmissionListItem } from './types.ts';

const perPage = 20;
const page = z.string().regex(/^[0-9]+$/).transform(Number)
  .refine((value) => Number.isSafeInteger(value) && value > 0 && Number.isSafeInteger((value - 1) * perPage));
const id = z.string().regex(/^[0-9]+$/).transform(Number).pipe(z.number().int().min(1).max(MAX_DB_INTEGER));
const read = z.strictObject({ status: z.literal('read') });

function parseId(input: unknown): number {
  const parsed = id.safeParse(input);
  if (!parsed.success) throw new ApiError(400, 'invalid_submission_id', 'Неверный номер обращения.');
  return parsed.data;
}

function notFound(): ApiError {
  return new ApiError(404, 'not_found', 'Обращение не найдено.');
}

function listItem({ id, formKey, locale, name, status, createdAt }: SubmissionListItem): SubmissionListItem {
  return { id, formKey, locale, name, status, createdAt };
}

function detail(row: SubmissionDetail | null): SubmissionDetail {
  if (!row) throw notFound();
  return { ...listItem(row), email: row.email, message: row.message };
}

export function createSubmissionAdminService({ store, locales }: {
  store: SubmissionAdminStore;
  locales: readonly string[];
}) {
  const query = z.strictObject({
    page: page.optional(),
    formKey: z.literal('contact').optional(),
    locale: z.string().refine((value) => locales.includes(value)).optional(),
    status: z.enum(['new', 'read']).optional(),
  });

  return {
    async list(input: unknown): Promise<SubmissionList> {
      const parsed = query.safeParse(input);
      if (!parsed.success) throw new ApiError(400, 'invalid_submission_query', 'Проверьте фильтры обращений.');
      const { page = 1, ...filters } = parsed.data;
      const { items, total } = await store.list({ page, perPage, ...filters });
      return { items: items.map(listItem), total, page, perPage };
    },
    async get(input: unknown): Promise<SubmissionDetail> {
      return detail(await store.get(parseId(input)));
    },
    async markRead(input: unknown, body: unknown): Promise<SubmissionDetail> {
      const submissionId = parseId(input);
      if (!read.safeParse(body).success) throw new ApiError(422, 'invalid_submission_status', 'Допустим только статус «Прочитано».');
      return detail(await store.markRead(submissionId));
    },
    async remove(input: unknown): Promise<void> {
      if (!await store.remove(parseId(input))) throw notFound();
    },
  };
}
