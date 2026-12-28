import { LogController, type FastifyBaseLogger, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { isApprovedLogRecord, requestLogFields } from '../../module-kit/src/logging.ts';

// Pino serializes child bindings before calling logMethod. Only Fastify's
// request factory may add a binding. Descendants inherit that same ID.
const requestBindings = new WeakSet<object>();

export const requestLogger: NonNullable<FastifyServerOptions['childLoggerFactory']> = (logger, bindings, options) => {
  const fields = { requestId: bindings.requestId };
  requestBindings.add(fields);
  return logger.child(fields, options);
};

export function restrictChildBindings(logger: FastifyBaseLogger) {
  // Pino also supports appending bindings in place, outside the Fastify logger API.
  if ('setBindings' in logger) Object.defineProperty(logger, 'setBindings', { value: () => {} });
  const child = logger.child;
  logger.child = function (bindings, options) {
    return child.call(this, requestBindings.has(bindings) ? bindings : {}, options);
  };
}

export function serverLogger(logger: FastifyServerOptions['logger']): FastifyServerOptions['logger'] {
  if (logger === false) return false;
  const options = typeof logger === 'object' ? logger : {};
  const log = options.hooks?.logMethod;
  return {
    ...options,
    base: null,
    hooks: {
      ...options.hooks,
      logMethod([data], method, level) {
        // Fastify and its plugins can log URL strings and exception objects outside the request log controller.
        const fields = isApprovedLogRecord(data) ? data : { event: 'framework_log' };
        if (log) log.call(this, [fields], method, level);
        else method.call(this, fields);
      },
    },
  };
}

export class RequestLogController extends LogController {
  constructor() {
    super({ disableRequestLogging: true, requestIdLogLabel: 'requestId' });
  }

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply) {
    const status = reply.statusCode;
    if (error) request.log.error(requestLogFields(request, 'response_failed', { status }));
    else request.log.info(requestLogFields(request, 'request_completed', { status }));
  }

  override streamError(_error: Error, request: FastifyRequest, reply: FastifyReply) {
    request.log.warn(requestLogFields(request, 'response_stream_failed', { status: reply.statusCode }));
  }
}
