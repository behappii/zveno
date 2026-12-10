import websocket from '@fastify/websocket';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../../../module-kit/src/index.ts';
import { MAX_MESSAGE_BYTES, type RealtimeSubscriptions } from './subscriptions.ts';

const PATH = '/_site/realtime';
const HEARTBEAT_MS = 30_000;
const CLOSE_GRACE_MS = 1_000;
const MAX_CONNECTIONS = 512;
const MAX_CONNECTIONS_PER_IP = 16;

let activeConnections = 0;
const connectionsByIp = new Map<string, number>();

function reserveConnection(request: FastifyRequest) {
  const ip = request.ip;
  const count = connectionsByIp.get(ip) ?? 0;
  if (activeConnections >= MAX_CONNECTIONS || count >= MAX_CONNECTIONS_PER_IP) {
    throw new ApiError(429, 'limit', 'Достигнут предел соединений.');
  }
  activeConnections++;
  connectionsByIp.set(ip, count + 1);
  request.raw.socket.once('close', () => {
    activeConnections--;
    const remaining = (connectionsByIp.get(ip) ?? 1) - 1;
    if (remaining === 0) connectionsByIp.delete(ip);
    else connectionsByIp.set(ip, remaining);
  });
}

function hasExactOrigin(request: FastifyRequest, expected: string): boolean {
  if (request.headers.origin !== expected) return false;
  const raw = request.raw.rawHeaders;
  let count = 0;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index].toLowerCase() === 'origin') count++;
  }
  return count === 1;
}

export async function registerRealtimeAdapter(app: FastifyInstance, subscriptions: RealtimeSubscriptions) {
  if (!subscriptions.enabled) return;
  let timer: ReturnType<typeof setInterval> | undefined;
  await app.register(websocket, {
    options: { maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false },
    errorHandler(error, socket, request) {
      // Не доверяем сообщению исключения: оно может содержать входные данные.
      const code = (error as NodeJS.ErrnoException).code;
      request.log.warn({ oversized: code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' }, 'realtime socket failed');
      if (socket.readyState === socket.OPEN) socket.close(1011);
    },
    preClose(done) {
      clearInterval(timer);
      const server = this.websocketServer;
      for (const socket of server.clients) socket.close(1001);
      const deadline = setTimeout(() => {
        for (const socket of server.clients) socket.terminate();
      }, CLOSE_GRACE_MS);
      deadline.unref();
      server.close((error) => {
        clearTimeout(deadline);
        done(error);
      });
    },
  });
  app.addHook('onReady', async () => {
    timer = setInterval(() => subscriptions.heartbeat(), HEARTBEAT_MS);
    timer.unref();
  });
  // Адаптер перехватывает upgrade для всех маршрутов Fastify.
  app.addHook('onRequest', async (request, reply) => {
    if (request.ws && request.routeOptions.url !== PATH) await reply.code(404).send();
  });
}

export function registerRealtimeRoute(app: FastifyInstance, subscriptions: RealtimeSubscriptions, origin: string) {
  if (!subscriptions.enabled) return;
  app.get(PATH, {
    websocket: true,
    async preHandler(request) {
      if (!request.ws) return;
      if (!hasExactOrigin(request, origin)) {
        throw new ApiError(403, 'forbidden', 'Недопустимый источник соединения.');
      }
      reserveConnection(request);
    },
  }, (socket, request) => subscriptions.connect(socket, request));
}
