import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { describeCatalog, type Catalog } from '../../../packages/block-kit/src/catalog.ts';
import { MAX_BUILDER_DOCUMENT_BYTES, validateDocument, type BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import { ApiError, MAX_DB_INTEGER, type ModuleContext } from '../../../packages/module-kit/src/index.ts';
import { missingDocument, staleDocument, type BuilderStore } from './store.ts';

const integer = z.number().int().positive().max(MAX_DB_INTEGER);
const idParams = z.object({ id: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(integer) });
const pageKey = z.string().max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const emptyDocument: BuilderDocument = { schemaVersion: 1, roots: [] };

// PostgreSQL text rejects NUL and expects valid Unicode.
export const builderTitle = z.string().trim().min(1).max(300)
  .refine((value) => !/[\u0000\uD800-\uDFFF]/u.test(value), 'Проверьте символы в заголовке.');
const draftBody = z.strictObject({ expectedRevision: integer, title: builderTitle, document: z.unknown() });
const publishBody = z.strictObject({ expectedRevision: integer });

const issueMessages: Record<string, string> = {
  document_too_large: 'Документ превышает 512 КиБ.',
  invalid_json: 'Проверьте данные документа.',
  invalid_document: 'Неверная структура документа.',
  unsupported_schema_version: 'Эта версия документа не поддерживается.',
  too_deep: 'Слишком много уровней вложенности.',
  too_many_nodes: 'Слишком много блоков.',
  invalid_node: 'Неверная структура блока.',
  invalid_id: 'Неверный идентификатор блока.',
  duplicate_id: 'Идентификатор блока уже используется.',
  invalid_type: 'Неверный тип блока.',
  invalid_version: 'Неверная версия блока.',
  invalid_props: 'Проверьте настройки блока.',
  invalid_children: 'Проверьте вложенные блоки.',
  unexpected_children: 'Этот блок не поддерживает вложенные блоки.',
  unknown_block: 'Этот блок недоступен.',
  migration_failed: 'Не удалось обновить настройки блока.',
};

export function requireValidBuilderDocument(
  input: unknown,
  catalog: Catalog,
  previous = emptyDocument,
): asserts input is BuilderDocument {
  const issues = validateDocument(input, catalog, previous);
  if (issues.length === 0) return;
  const fields: Record<string, string> = {};
  for (const { path, code } of issues) {
    const field = path ? `document.${path}` : 'document';
    fields[field] ??= issueMessages[code] ?? 'Проверьте документ.';
  }
  const oversized = issues.some(({ code }) => code === 'document_too_large');
  throw new ApiError(
    oversized ? 413 : 400,
    'validation_failed',
    oversized ? issueMessages.document_too_large : 'Проверьте заполнение полей.',
    fields,
  );
}

export function registerBuilderApi(app: FastifyInstance, context: ModuleContext, store: BuilderStore, catalog: Catalog) {
  const { auth, site, htmlCache } = context;
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const canEdit = { onRequest: auth.requirePermission('builder.edit') };
  const canPublish = { onRequest: auth.requirePermission('builder.publish') };
  const createBody = z.strictObject({
    kind: z.literal('page'),
    key: pageKey,
    locale: z.enum(site.locales),
    title: builderTitle,
    document: z.unknown(),
  });
  const blocks = describeCatalog(catalog);

  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  async function get(id: number) {
    const record = await store.get(id);
    if (record?.kind !== 'page') throw missingDocument();
    return record;
  }

  async function getDraft(id: number, expectedRevision: number) {
    const record = await get(id);
    if (record.revision !== expectedRevision) throw staleDocument();
    return record;
  }

  routes.get('/catalog', canEdit, async () => ({ blocks, locales: site.locales, defaultLocale: site.defaultLocale }));
  routes.get('/documents', canEdit, async () => ({
    documents: (await store.list()).filter(({ kind }) => kind === 'page'),
  }));
  routes.get('/documents/:id', { ...canEdit, schema: { params: idParams } }, async (request) => get(request.params.id));

  routes.post('/documents', {
    ...canEdit, bodyLimit: MAX_BUILDER_DOCUMENT_BYTES, schema: { body: createBody },
  }, async (request, reply) => {
    const { document, ...input } = request.body;
    requireValidBuilderDocument(document, catalog);
    const created = await store.create({ ...input, document }, request.user!.id);
    return reply.code(201).send(created);
  });

  routes.put('/documents/:id/draft', {
    ...canEdit, bodyLimit: MAX_BUILDER_DOCUMENT_BYTES, schema: { params: idParams, body: draftBody },
  }, async (request) => {
    const { id } = request.params;
    const { expectedRevision, document, title } = request.body;
    const current = await getDraft(id, expectedRevision);
    requireValidBuilderDocument(document, catalog, current.document);
    return store.save(id, expectedRevision, document, title, request.user!.id);
  });

  routes.post('/documents/:id/publish', {
    ...canPublish, schema: { params: idParams, body: publishBody },
  }, async (request) => {
    const { id } = request.params;
    const { expectedRevision } = request.body;
    const current = await getDraft(id, expectedRevision);
    requireValidBuilderDocument(current.document, catalog);
    const published = await store.publish(id, expectedRevision, request.user!.id);
    htmlCache?.invalidate();
    return published;
  });
}
