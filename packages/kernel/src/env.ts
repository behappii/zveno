import { validateRequestTokenSecret } from './http/signed-token.ts';
import { isIP } from 'node:net';

export type RuntimeEnv = {
  requestTokenSecret?: string;
  databaseUrl: string;
  host: string;
  port: number;
  publicOrigin: string;
  themesDir: string;
  builtinThemeDir?: string;
  themePin?: 'builtin';
  themeCodeInstall: boolean;
  trustProxy: false | number | string[];
  production: boolean;
  htmlCache: boolean;
  storage:
    | { kind: 'disk'; uploadsDir: string }
    | {
      kind: 's3';
      bucket: string;
      region: string;
      endpoint?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      forcePathStyle: boolean;
      publicUrl: string;
    };
  mediaMaxBytes: number;
};

const wildcardHosts = new Set(['0.0.0.0', '::', '[::]']);

const trustProxyHelp = 'TRUST_PROXY принимает число доверенных прокси-серверов (hop, например 1) '
  + 'или список IP-адресов и CIDR-диапазонов через запятую (10.0.0.1,192.168.0.0/16); '
  + '0 или пусто — выключено. Значение true отклоняется: безусловное доверие позволяет '
  + 'клиенту самому выбрать свой IP через X-Forwarded-For и обойти ограничение попыток входа.';

function isProxyAddress(value: string): boolean {
  const [address, prefix, ...rest] = value.split('/');
  if (rest.length > 0 || !address) return false;
  const version = isIP(address);
  if (version === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

function readTrustProxy(value: string | undefined): false | number | string[] {
  if (value === undefined || value === '' || value === '0' || value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (value !== 'true') {
    const list = value.split(',').map((item) => item.trim());
    if (list.every(isProxyAddress)) return list;
  }
  throw new Error(`Неверное значение TRUST_PROXY="${value}". ${trustProxyHelp}`);
}

function readFlag(name: string, value: string | undefined): boolean {
  if (value === undefined || value === '' || value === '0' || value === 'false') return false;
  if (value === '1' || value === 'true') return true;
  throw new Error(`${name} must be 0, 1, true or false`);
}

export function readStorage(env: NodeJS.ProcessEnv): RuntimeEnv['storage'] {
  const kind = env.STORAGE || 'disk';
  if (kind === 'disk') return { kind, uploadsDir: env.UPLOADS_DIR || 'uploads' };
  if (kind !== 's3') throw new Error('STORAGE must be disk or s3');
  const raw = env.MEDIA_PUBLIC_URL;
  if (!raw) throw new Error('MEDIA_PUBLIC_URL is required when STORAGE=s3');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('MEDIA_PUBLIC_URL must be an http(s) URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('MEDIA_PUBLIC_URL must be an http(s) URL');
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('MEDIA_PUBLIC_URL must not contain credentials, a query string or a fragment');
  }
  if (!env.S3_BUCKET || !env.S3_REGION) throw new Error('S3_BUCKET and S3_REGION are required when STORAGE=s3');
  if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
    throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together');
  }
  return {
    kind,
    bucket: env.S3_BUCKET,
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT || undefined,
    accessKeyId: env.S3_ACCESS_KEY_ID || undefined,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY || undefined,
    forcePathStyle: readFlag('S3_FORCE_PATH_STYLE', env.S3_FORCE_PATH_STYLE),
    publicUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''),
  };
}

export function readRuntimeEnv(env: NodeJS.ProcessEnv = process.env): RuntimeEnv {
  const databaseUrl = env.DATABASE_URL ?? 'postgres://zveno@127.0.0.1:5432/zveno';
  const parsed = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://');
  }

  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  const host = env.HOST ?? '127.0.0.1';

  if (!env.PUBLIC_ORIGIN && wildcardHosts.has(host)) {
    throw new Error(
      `HOST=${host} не задаёт адрес для браузера: укажите PUBLIC_ORIGIN — адрес, `
      + 'по которому люди открывают сайт и админку (например, https://example.com).',
    );
  }
  const publicOrigin = env.PUBLIC_ORIGIN || `http://${host}:${port}`;
  let origin: URL;
  try {
    origin = new URL(publicOrigin);
  } catch {
    throw new Error('PUBLIC_ORIGIN must be an origin like https://example.com');
  }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== publicOrigin) {
    throw new Error('PUBLIC_ORIGIN must be an origin like https://example.com, without path or trailing slash');
  }

  const rawMax = env.MEDIA_MAX_BYTES || String(20 * 1024 * 1024);
  const mediaMaxBytes = /^\d+$/.test(rawMax) ? Number(rawMax) : 0;
  if (!Number.isSafeInteger(mediaMaxBytes) || mediaMaxBytes < 1) {
    throw new Error('MEDIA_MAX_BYTES must be a positive integer');
  }
  const storage = readStorage(env);
  const themeCodeInstall = readFlag('THEME_CODE_INSTALL', env.THEME_CODE_INSTALL);
  const themePin = env.THEME_PIN || undefined;
  if (themePin !== undefined && themePin !== 'builtin') throw new Error('THEME_PIN must be empty or builtin');
  if (themePin && !env.BUILTIN_THEME_DIR) throw new Error('THEME_PIN=builtin requires BUILTIN_THEME_DIR');
  if (themePin && themeCodeInstall) throw new Error('THEME_CODE_INSTALL must be off with THEME_PIN');
  const requestTokenSecret = env.REQUEST_TOKEN_SECRET || undefined;
  if (requestTokenSecret) validateRequestTokenSecret(requestTokenSecret);

  return {
    ...(requestTokenSecret ? { requestTokenSecret } : {}),
    databaseUrl,
    host,
    port,
    publicOrigin,
    themesDir: env.THEMES_DIR || 'themes',
    ...(env.BUILTIN_THEME_DIR ? { builtinThemeDir: env.BUILTIN_THEME_DIR } : {}),
    ...(themePin ? { themePin } : {}),
    themeCodeInstall,
    trustProxy: readTrustProxy(env.TRUST_PROXY),
    production: env.NODE_ENV === 'production',
    htmlCache: readFlag('HTML_CACHE', env.HTML_CACHE),
    storage,
    mediaMaxBytes,
  };
}
