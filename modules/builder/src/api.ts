import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { describeCatalog, type Catalog } from '../../../packages/block-kit/src/catalog.ts';
import {
  BuilderDocumentError, MAX_BUILDER_DOCUMENT_BYTES, prepareDocumentForWrite, type BuilderDocument,
} from '../../../packages/block-kit/src/document.ts';
import { ApiError, MAX_DB_INTEGER, type ModuleContext } from '../../../packages/module-kit/src/index.ts';
import { missingDocument, staleDocument, type BuilderStore, type DocumentSummary } from './store.ts';
import { documentCatalog, sampleSlug, type Targets } from './targets.ts';

const integer = z.number().int().positive().max(MAX_DB_INTEGER);
const idParams = z.object({ id: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(integer) });
// The public Fastify route accepts at most 100 characters per parameter.
const pageKey = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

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
  invalid_column_count: 'В группе колонок должно быть от двух до четырёх столбцов.',
  invalid_placement: 'Столбцы можно размещать только в группе колонок.',
  invalid_style: 'Проверьте настройки оформления блока.',
  unknown_block: 'Этот блок недоступен.',
  migration_failed: 'Не удалось обновить настройки блока.',
};

export function requireValidBuilderDocument(
  input: unknown,
  catalog: Catalog,
  previous?: BuilderDocument,
): asserts input is BuilderDocument {
  validatedDocument(input, catalog, previous);
}

function validatedDocument(input: unknown, catalog: Catalog, previous?: BuilderDocument): BuilderDocument {
  try {
    return prepareDocumentForWrite(input, catalog, previous);
  } catch (error) {
    if (!(error instanceof BuilderDocumentError)) throw error;
    const fields: Record<string, string> = {};
    for (const { path, code } of error.issues) {
      const field = path ? `document.${path}` : 'document';
      fields[field] ??= issueMessages[code] ?? 'Проверьте документ.';
    }
    const oversized = error.issues.some(({ code }) => code === 'document_too_large');
    throw new ApiError(
      oversized ? 413 : 400,
      'validation_failed',
      oversized ? issueMessages.document_too_large : 'Проверьте заполнение полей.',
      fields,
    );
  }
}

export function registerBuilderApi(
  app: FastifyInstance, context: ModuleContext, store: BuilderStore, catalog: Catalog, targets: Targets,
) {
  const { auth, site, htmlCache } = context;
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const canEdit = { onRequest: auth.requirePermission('builder.edit') };
  const canPublish = { onRequest: auth.requirePermission('builder.publish') };
  const createBody = z.strictObject({
    kind: z.enum(['page', 'template']),
    key: z.string(),
    locale: z.enum(site.locales),
    title: builderTitle,
    document: z.unknown(),
  }).refine(input => input.kind === 'page' ? pageKey.safeParse(input.key).success : targets.has(input.key), {
    path: ['key'], message: 'Проверьте адрес страницы или выберите доступный шаблон.',
  });
  const blocks = describeCatalog(catalog);
  const descriptions = Array.from(targets, ([key, { label, path }]) => ({ key, label, path }));

  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  function availableDocument({ kind, key, locale }: DocumentSummary) {
    return site.locales.includes(locale) && (kind === 'page' || targets.has(key));
  }

  async function get(id: number) {
    const record = await store.get(id);
    if (!record || !availableDocument(record)) throw missingDocument();
    return record;
  }

  async function getDraft(id: number, expectedRevision: number) {
    const record = await get(id);
    if (record.revision !== expectedRevision) throw staleDocument();
    return record;
  }

  routes.get('/catalog', canEdit, async () => ({
    blocks, targets: descriptions, locales: site.locales, defaultLocale: site.defaultLocale,
  }));
  routes.get('/targets/:module/:name/samples', {
    ...canEdit,
    schema: {
      params: z.object({ module: z.string(), name: z.string() }),
      querystring: z.strictObject({ locale: z.enum(site.locales).default(site.defaultLocale) }),
    },
  }, async ({ params, query }) => {
    const target = targets.get(params.module + '/' + params.name);
    if (!target) throw missingDocument();
    const samples = await target.samples(query.locale);
    return { samples: samples.filter(item => sampleSlug.safeParse(item.slug).success).map(({ slug, label }) => ({ slug, label })) };
  });
  routes.get('/documents', canEdit, async () => ({
    documents: (await store.list()).filter(availableDocument),
  }));
  routes.get('/documents/:id', { ...canEdit, schema: { params: idParams } }, async (request) => {
    const record = await get(request.params.id);
    // Let the inspector use current field names without creating a revision on read.
    const document = validatedDocument(record.document, documentCatalog(catalog, record), record.document);
    return { ...record, document };
  });

  routes.post('/documents', {
    ...canEdit, bodyLimit: MAX_BUILDER_DOCUMENT_BYTES, schema: { body: createBody },
  }, async (request, reply) => {
    const { document: submitted, ...input } = request.body;
    const document = validatedDocument(submitted, documentCatalog(catalog, input));
    const created = await store.create({ ...input, document }, request.user!.id);
    return reply.code(201).send(created);
  });

  routes.put('/documents/:id/draft', {
    ...canEdit, bodyLimit: MAX_BUILDER_DOCUMENT_BYTES, schema: { params: idParams, body: draftBody },
  }, async (request) => {
    const { id } = request.params;
    const { expectedRevision, document: submitted, title } = request.body;
    const current = await getDraft(id, expectedRevision);
    const document = validatedDocument(submitted, documentCatalog(catalog, current), current.document);
    return store.save(id, expectedRevision, document, title, request.user!.id);
  });

  routes.post('/documents/:id/publish', {
    ...canPublish, bodyLimit: MAX_BUILDER_DOCUMENT_BYTES, schema: { params: idParams, body: publishBody },
  }, async (request) => {
    const { id } = request.params;
    const { expectedRevision } = request.body;
    const current = await getDraft(id, expectedRevision);
    requireValidBuilderDocument(current.document, documentCatalog(catalog, current));
    const published = await store.publish(id, expectedRevision, request.user!.id);
    htmlCache?.invalidate();
    return published;
  });
}
