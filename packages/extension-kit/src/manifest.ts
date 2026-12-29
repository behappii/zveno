import { z } from 'zod';

const kind = z.enum(['module', 'plugin', 'theme']);
const name = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const number = /(?:0|[1-9]\d*)/.source;
const prerelease = /(?:0|[1-9]\d*|\d*[A-Za-z-][A-Za-z0-9-]*)/.source;
const semver = `${number}\\.${number}\\.${number}(?:-${prerelease}(?:\\.${prerelease})*)?(?:\\+[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*)?`;
const version = z.string().max(255).regex(new RegExp(`^${semver}$`));
const range = z.string().max(256).regex(new RegExp(`^[~^]?${semver}$`));
const dependencyKey = z.templateLiteral([kind, '/', name]);
// z.record silently skips an own "__proto__" property in parsed JSON.
const dependencies = z.unknown().refine(value =>
  value === null || typeof value !== 'object' || !Object.hasOwn(value, '__proto__'),
).pipe(z.record(dependencyKey, range));

const locale = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const sql = /^migrations\/(\d{4})_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;
const entrypoints = z.strictObject({
  server: z.literal('server/index.js').optional(),
  admin: z.literal('admin/index.js').optional(),
  ssr: z.literal('ssr/index.js').optional(),
});
const reservedDevice = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
const developmentFile = /(?:^|[._-])(?:tests?|specs?|fixtures?|node_modules|config|local)(?:[._-]|$)/i;
const asset = /\.(?:css|txt|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf)$/i;

function isPayloadPath(path: string): boolean {
  if (path.length > 512) return false;
  const parts = path.split('/');
  if (parts.length > 16 || parts.some(part => part.length > 255 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part)
    || part.endsWith('.') || reservedDevice.test(part) || developmentFile.test(part))) return false;
  return path === 'LICENSE' || path === 'THIRD_PARTY_NOTICES' || path === 'theme.json'
    || path === 'server/index.js' || path === 'admin/index.js' || path === 'ssr/index.js'
    || sql.test(path) || (path.startsWith('assets/') && asset.test(path))
    || (path.startsWith('locales/') && path.endsWith('.json') && locale.test(path.slice(8, -5)));
}

export function assertPayloadPath(path: string): void {
  if (!isPayloadPath(path)) throw new Error(`Недопустимый путь файла расширения: ${path}`);
}

const descriptor = z.strictObject({
  formatVersion: z.literal(1), kind, name, version, publisher: name,
  requires: z.strictObject({ core: range, moduleKit: range, admin: range.optional(), ssr: range.optional() }),
  dependencies, optionalDependencies: dependencies,
  capabilities: z.array(z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/)),
  locales: z.array(z.string().regex(locale).refine(code => isPayloadPath(`locales/${code}.json`))),
  entrypoints,
  migrations: z.array(z.strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]*[a-z0-9]$/), path: z.string().regex(sql).refine(isPayloadPath),
  })),
}).superRefine((data, ctx) => {
  const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (data.kind !== 'plugin' && !data.entrypoints.server) issue('entrypoints', 'Требуется server/index.js');
  if (data.entrypoints.admin && !data.requires.admin) issue('requires', 'Требуется версия admin');
  if ((data.kind === 'theme' || data.entrypoints.ssr) && !data.requires.ssr) issue('requires', 'Требуется версия ssr');
  for (const key of ['locales', 'capabilities'] as const) {
    if (new Set(data[key].map(item => item.toLowerCase())).size !== data[key].length) issue(key, 'Повтор значения');
  }
  const self = `${data.kind}/${data.name}`;
  if (Object.hasOwn(data.dependencies, self) || Object.hasOwn(data.optionalDependencies, self)) {
    issue('dependencies', 'Расширение не может зависеть от себя');
  }
  for (const key of Object.keys(data.dependencies)) {
    if (Object.hasOwn(data.optionalDependencies, key)) issue('optionalDependencies', `Повтор зависимости ${key}`);
  }
  let previous = '';
  for (const { id, path } of data.migrations) {
    const sequence = sql.exec(path)?.[1];
    if (!sequence) continue;
    const prefix = `${data.name}-${sequence}`;
    if (sequence <= previous || (id !== prefix && !id.startsWith(`${prefix}-`))) {
      issue('migrations', `Неверный идентификатор или порядок миграции ${id}`);
    }
    previous = sequence;
  }
});

const manifest = descriptor.safeExtend({
  files: z.array(z.strictObject({
    path: z.string().refine(isPayloadPath, { abort: true, message: 'Недопустимый путь файла расширения' }),
    size: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })),
}).superRefine((data, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['files'], message });
  const required = new Set<string>([
    ...Object.values(data.entrypoints).filter(path => path !== undefined),
    ...data.locales.map(code => `locales/${code}.json`),
    ...data.migrations.map(migration => migration.path),
  ]);
  if (data.kind === 'theme') required.add('theme.json');

  // Keep the spelling of each directory, including implicit parents. A file can never be reused.
  const paths = new Map<string, { path: string; directory: boolean }>();
  for (const { path, size } of data.files) {
    let prefix = '';
    for (const part of path.split('/')) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const folded = prefix.toLowerCase();
      const previous = paths.get(folded);
      const directory = prefix !== path;
      if (previous && (!directory || !previous.directory || previous.path !== prefix)) {
        issue(`Конфликт путей: ${previous.path} и ${path}`);
        break;
      }
      paths.set(folded, { path: prefix, directory });
    }
    if (required.delete(path)) {
      if (!size) issue(`Пустой файл: ${path}`);
    } else if (path !== 'LICENSE' && path !== 'THIRD_PARTY_NOTICES' && !path.startsWith('assets/')) {
      issue(`Файл не объявлен в манифесте: ${path}`);
    }
  }
  for (const path of required) issue(`Нет обязательного файла: ${path}`);
});

export type ExtensionDescriptor = z.infer<typeof descriptor>;
export type ExtensionManifest = z.infer<typeof manifest>;

export function parseExtensionDescriptor(raw: unknown): ExtensionDescriptor {
  return descriptor.parse(raw);
}

export function parseExtensionManifest(raw: unknown): ExtensionManifest {
  return manifest.parse(raw);
}
