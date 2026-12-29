import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import type { RevisionSnapshot } from '../../modules/cms/src/revisions/types.ts';
import { createUser, type Database } from '../../packages/db/src/index.ts';
import { runMigrations } from '../../packages/db/src/migrate.ts';
import { createApp } from '../../packages/kernel/src/index.ts';
import { hashPassword } from '../../packages/kernel/src/auth/passwords.ts';
import type { MediaView } from '../../packages/kernel/src/media/service.ts';
import { DiskStorage } from '../../packages/kernel/src/storage/disk.ts';
import type { LogoValue } from '../../packages/kernel/src/themes/settings.ts';
import { buildSiteTheme } from '../../scripts/lib/build-site-assets.ts';
import { assertEmptyDatabase, openTransferDatabase } from '../../scripts/lib/site-transfer/database.ts';
import { siteConfig } from '../../site.config.ts';
import { htmlToken } from './cms-forms-http.ts';
import { jpeg } from './images.ts';
import { multipart } from './multipart.ts';

const origin = 'http://example.test';
export const legacySite = {
  ...siteConfig,
  modules: [createCmsModule({ contact: { enabled: true, consent: {
    ru: { text: 'Тестовое согласие', privacyUrl: '/blog/legacy-release' },
    en: { text: 'Fixture consent', privacyUrl: '/en/blog/legacy-release' },
  } } })],
};

export async function openLegacySite(db: Database, root: string, builtinDir?: string) {
  const { app } = await createApp(legacySite, {
    database: { db, close: async () => {} },
    storage: new DiskStorage(join(root, 'uploads')),
    themes: { root: join(root, 'themes'), builtinDir, allowCodeInstall: builtinDir !== undefined },
    adminDir: null,
    islandsDir: join(root, 'islands'),
    logger: false,
    env: { publicOrigin: origin, production: false, trustProxy: false, requestTokenSecret: randomBytes(32).toString('hex') },
  });
  return app;
}

type Entry = Pick<RevisionSnapshot, 'blocks'> & { id: number; updatedAt: string };

/** Use a fresh PostgreSQL schema and a fresh directory supplied by the caller. */
export async function createLegacySite({ db, url, root }: { db: Database; url: string; root: string }) {
  const site = legacySite;
  const migrations = [...site.coreMigrations, ...site.modules.flatMap(module => module.migrations ?? [])];
  await runMigrations(migrations, url);
  const defaults = await buildSiteTheme({ directory: 'packages/theme-default', modules: site.modules, outDir: join(root, 'build') });
  const plain = await buildSiteTheme({ directory: 'packages/theme-plain', modules: site.modules, outDir: join(root, 'build') });
  const password = randomBytes(24).toString('hex');
  const passwordHash = await hashPassword(password);
  for (const role of ['admin', 'editor'] as const) {
    await createUser(db, { email: `${role}@example.test`, role, passwordHash });
  }

  // This helper also runs on bf0c5ad, before installation ownership existed.
  // On newer builds approve the test ZIP for one login, then restore the
  // legacy state (no owner and both ordinary source sessions).
  const [capabilities] = await db.execute<{ owner: boolean }>(
    sql`SELECT to_regclass('extension_site') IS NOT NULL AS owner`,
  );
  if (capabilities.owner) {
    await db.execute(sql`UPDATE extension_site SET owner_id = (SELECT id FROM users WHERE role = 'admin'),
      owner_role = 'admin', epoch = gen_random_uuid(), actor_id = 'fixture'`);
  }
  const app = await openLegacySite(db, root, defaults.output);
  try {
    async function request(options: InjectOptions, status: number) {
      const response = await app.inject(options);
      assert.equal(response.statusCode, status, `${options.method ?? 'GET'} ${options.url}: ${response.body}`);
      return response;
    }
    async function login(role: 'admin' | 'editor') {
      const response = await request({ method: 'POST', url: '/api/auth/login', headers: { origin },
        payload: { email: `${role}@example.test`, password } }, 200);
      const session = response.cookies.find(({ name }) => name === 'zveno_session');
      assert.ok(session);
      return { origin, cookie: `zveno_session=${session.value}`, 'x-csrf-token': response.json<{ csrfToken: string }>().csrfToken };
    }
    let admin = await login('admin');
    const editor = await login('editor');
    async function upload(url: string, headers: typeof admin, filename: string, type: string, data: Buffer) {
      const { payload, contentType } = multipart([{ name: 'file', filename, type, data }]);
      return request({ method: 'POST', url, headers: { ...headers, 'content-type': contentType }, payload }, 201);
    }
    async function writeEntry(method: 'POST' | 'PATCH', path: string, payload: object, status: number) {
      const response = await request({ method, url: `/api/cms/entries${path}`, headers: editor, payload }, status);
      return response.json<Entry>();
    }
    const publish = ({ id, updatedAt }: Entry) => writeEntry('POST', `/${id}/publish`, { expectedUpdatedAt: updatedAt }, 200);

    const image = await upload('/api/media', editor, 'legacy-cover.jpg', 'image/jpeg', await jpeg(640, 480));
    const [{ id: imageId }] = image.json<{ created: MediaView[] }>().created;
    await upload('/api/themes', admin, 'plain.zip', 'application/zip', await readFile(plain.archive));
    if (capabilities.owner) {
      await db.execute(sql`UPDATE extension_site SET owner_id = NULL, owner_role = NULL,
        epoch = gen_random_uuid(), actor_id = 'fixture'`);
      admin = await login('admin');
    }
    const svg = await upload('/api/themes/plain/logo', admin, 'legacy-logo.svg', 'image/svg+xml', Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="24" viewBox="0 0 40 24"><rect width="40" height="24" fill="#245681"/></svg>',
    ));
    const { logo, url: svgUrl } = svg.json<{ logo: LogoValue; url: string }>();
    await request({ method: 'PUT', url: '/api/themes/plain/settings', headers: admin, payload: { values: { logo } } }, 200);
    await request({ method: 'PUT', url: '/api/themes/default/settings', headers: admin,
      payload: { values: { logo: { kind: 'media', id: imageId } } } }, 200);
    await request({ method: 'POST', url: '/api/themes/plain/activate', headers: admin }, 200);

    const initial = await publish(await writeEntry('POST', '', {
      type: 'post', locale: 'ru', slug: 'legacy-release-v0', title: 'Контрольная публикация',
      data: { imageMediaId: imageId },
    }, 201));
    const translation = await writeEntry('POST', `/${initial.id}/translations`, { locale: 'en', slug: 'legacy-release' }, 201);
    const en = await publish(await writeEntry('PATCH', `/${translation.id}`, {
      expectedUpdatedAt: translation.updatedAt, title: 'Legacy publication', data: { imageMediaId: imageId },
    }, 200));
    // The CMS accepts existing opaque blocks, but will not create an unrecognized version through its editor.
    const blocks = [...initial.blocks, { type: 'rich-text', version: 99, props: { fixture: ['retain', { version: 99 }] } }];
    await db.execute(sql`UPDATE entries SET blocks = ${JSON.stringify(blocks)}::jsonb WHERE id = ${initial.id}`);
    const current = await publish(await writeEntry('PATCH', `/${initial.id}`, {
      expectedUpdatedAt: initial.updatedAt, slug: 'legacy-release',
    }, 200));
    await writeEntry('PATCH', `/${current.id}`, { expectedUpdatedAt: current.updatedAt, title: 'Рабочая правка' }, 200);
    const draft = await writeEntry('POST', '', { type: 'post', locale: 'ru', slug: 'legacy-draft', title: 'Черновик' }, 201);

    for (const [locale, prefix] of [['ru', ''], ['en', '/en']]) {
      const contact = await request({ url: `${prefix}/contact` }, 200);
      const payload = new URLSearchParams({ name: 'Fixture Visitor', email: `${locale}-visitor@example.test`,
        message: `Legacy contact submission (${locale})`, token: htmlToken(contact.body) }).toString();
      await request({ method: 'POST', url: `${prefix}/forms/contact`, payload,
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' } }, 303);
    }
    return { admin, editor, ruId: current.id, enId: en.id, draftId: draft.id, imageId, svgUrl };
  } finally {
    await app.close();
  }
}

// Reproduce a v1 backup from bf0c5ad by copying this helper into that checkout.
// Install Bun 1.5.0, locked dependencies and PostgreSQL 17 tools as in docs/SITE_TRANSFER.ru.md.
// Set TEST_DATABASE_URL to a dedicated empty PostgreSQL 17 database, with public as its current schema.
// From the checkout root run `bun --no-env-file tests/helpers/legacy-site.ts`.
// Set legacy_root to the final printed path, then run in the same checkout:
// DATABASE_URL="$TEST_DATABASE_URL" STORAGE=disk UPLOADS_DIR="$legacy_root/uploads" \
//   THEMES_DIR="$legacy_root/themes" BUILTIN_THEME_DIR= THEME_PIN= \
//   bun --no-env-file run cms export "$legacy_root/v1"
// The v1 transfer format omits sessions; `test:cms-db` checks them in the source installation.
if (import.meta.main) {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Specify TEST_DATABASE_URL for a dedicated empty PostgreSQL 17 database.');
  const target = await openTransferDatabase(url);
  try {
    await assertEmptyDatabase(target.client);
    const root = await mkdtemp(join(await realpath(tmpdir()), 'zveno-legacy-'));
    await createLegacySite({ db: target.db, url, root });
    console.log(root);
  } finally {
    await target.close();
  }
}
