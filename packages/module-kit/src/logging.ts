type LogMetadata = {
  status?: number;
  oversized?: boolean;
  action?: 'install' | 'remove';
  result?: 'success' | 'denied' | 'failure';
  actorId?: number | null;
  theme?: string | null;
  version?: string | null;
  sha256?: string | null;
};

const approved = new WeakSet<object>();

function record(event: string, metadata: LogMetadata, route?: string | null) {
  const { status, oversized, action, result, actorId, theme, version, sha256 } = metadata;
  const fields = {
    event: /^[a-z][a-z0-9._]{0,63}$/.test(event) ? event : 'framework_log',
    ...(route === undefined ? {} : { route }),
    status: typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    oversized: typeof oversized === 'boolean' ? oversized : undefined,
    action: action === 'install' || action === 'remove' ? action : undefined,
    result: result === 'success' || result === 'denied' || result === 'failure' ? result : undefined,
    actorId: actorId === null || (typeof actorId === 'number' && Number.isSafeInteger(actorId) && actorId > 0) ? actorId : undefined,
    theme: theme === null || (typeof theme === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(theme)) ? theme : undefined,
    version: version === null || (typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9][a-zA-Z0-9.-]*)?$/.test(version)) ? version : undefined,
    sha256: sha256 === null || (typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256)) ? sha256 : undefined,
  };
  approved.add(fields);
  return Object.freeze(fields);
}

/** Use a fixed event name and supply only operational metadata from trusted sources. */
export function logFields(event: string, metadata: LogMetadata = {}) {
  return record(event, metadata);
}

/** The route is the registered template. Fastify attaches the server-generated request ID. */
export function requestLogFields(request: { routeOptions: { url?: string } }, event: string, metadata: LogMetadata = {}) {
  return record(event, metadata, request.routeOptions.url ?? null);
}

export function isApprovedLogRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null && approved.has(value);
}
