import type { FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import type { ModuleDefinition, RealtimeChannel, RealtimeServices } from '../../../module-kit/src/index.ts';
import { requestLogFields } from '../../../module-kit/src/logging.ts';
import { z } from 'zod';

export const MAX_MESSAGE_BYTES = 4 * 1024;
const MAX_PENDING_BYTES = 64 * 1024;
const MAX_SUBSCRIPTIONS = 16;

const channelName = '[a-z][a-z0-9-]*';
const shortChannel = new RegExp(`^${channelName}$`);
const fullChannel = new RegExp(`^${channelName}\\.${channelName}$`);
const messageShape = z.strictObject({
  op: z.enum(['subscribe', 'unsubscribe']),
  channel: z.string().min(1),
  key: z.string().min(1),
});
type ClientMessage = z.infer<typeof messageShape>;
type Subject = Pick<ClientMessage, 'channel' | 'key'>;
type ServerMessage =
  | (Subject & { op: 'subscribed' | 'unsubscribed' | 'revoked' })
  | (Subject & { op: 'changed'; version: number })
  | { op: 'error'; code: 'invalid_message' | 'forbidden' | 'limit' };

type Subscription = Subject & { id: string };
type Job = { bytes: number; work: () => void | Promise<void>; done: () => void };

function subjectId(channel: string, key: string): string {
  return JSON.stringify([channel, key]);
}

function decode(message: string): ClientMessage | null {
  try {
    const result = messageShape.safeParse(JSON.parse(message));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

class Peer {
  readonly subscriptions = new Map<string, Subscription>();
  private jobs: Job[] = [];
  private pendingBytes = 0;
  private currentJob?: Job;
  private active = true;
  private pongSeen = true;

  constructor(
    readonly socket: WebSocket,
    readonly request: FastifyRequest,
    private readonly remove: () => void,
  ) {
    socket.on('pong', () => { this.pongSeen = true; });
    socket.once('close', () => this.detach());
  }

  get open(): boolean {
    return this.active && this.socket.readyState === this.socket.OPEN;
  }

  private detach() {
    if (!this.active) return;
    this.active = false;
    this.remove();
    this.currentJob?.done();
    for (const job of this.jobs) job.done();
    this.jobs = [];
  }

  heartbeat(): boolean {
    if (!this.open) return false;
    if (!this.pongSeen || this.socket.bufferedAmount > MAX_PENDING_BYTES) {
      this.detach();
      this.socket.terminate();
      return false;
    }
    this.pongSeen = false;
    this.socket.ping();
    return true;
  }

  send(message: ServerMessage) {
    if (!this.open) return;
    const payload = JSON.stringify(message);
    if (this.socket.bufferedAmount + Buffer.byteLength(payload) > MAX_PENDING_BYTES) {
      this.detach();
      this.socket.terminate();
      return;
    }
    this.socket.send(payload);
  }

  enqueue(bytes: number, work: Job['work']): Promise<void> {
    if (!this.open) return Promise.resolve();
    // Учитываем и короткие/пустые команды, у которых всё равно есть накладные расходы.
    const size = Math.max(bytes, 64);
    if (this.pendingBytes + size > MAX_PENDING_BYTES) {
      this.detach();
      this.socket.terminate();
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.pendingBytes += size;
      this.jobs.push({ bytes: size, work, done });
      if (!this.currentJob) void this.drain();
    });
  }

  private async drain() {
    while (this.open && this.jobs.length) {
      const job = this.jobs.shift()!;
      this.currentJob = job;
      try {
        await job.work();
      } catch {
        this.request.log.warn(requestLogFields(this.request, 'realtime_operation_failed'));
        this.detach();
        this.socket.terminate();
      } finally {
        this.pendingBytes -= job.bytes;
        this.currentJob = undefined;
        job.done();
      }
    }
  }
}

export class RealtimeSubscriptions {
  private readonly channels = new Map<string, RealtimeChannel>();
  private readonly peers = new Set<Peer>();
  private readonly listeners = new Map<string, Set<Peer>>();

  constructor(modules: readonly ModuleDefinition[]) {
    for (const module of modules) {
      for (const [channel, definition] of Object.entries(module.realtime ?? {})) {
        const name = `${module.name}.${channel}`;
        if (!fullChannel.test(name) || typeof definition?.authorize !== 'function') {
          throw new Error(`Invalid realtime channel: ${name}`);
        }
        this.channels.set(name, definition);
      }
    }
  }

  get enabled(): boolean {
    return this.channels.size > 0;
  }

  forModule(moduleName: string): RealtimeServices {
    return {
      publish: async (name, key, version) => {
        const channel = `${moduleName}.${name}`;
        if (!shortChannel.test(name) || !this.channels.has(channel) || typeof key !== 'string'
          || !key || Buffer.byteLength(key) > MAX_MESSAGE_BYTES || !Number.isSafeInteger(version) || version < 1) {
          throw new Error('Invalid realtime publication');
        }
        const id = subjectId(channel, key);
        const recipients = this.listeners.get(id);
        if (!recipients) return;
        const message = { op: 'changed' as const, channel, key, version };
        const bytes = Buffer.byteLength(id);
        await Promise.all([...recipients].map((peer) => {
          const subscription = peer.subscriptions.get(id)!;
          return peer.enqueue(bytes, async () => {
            if (await this.recheck(peer, subscription)) peer.send(message);
          });
        }));
      },
    };
  }

  connect(socket: WebSocket, request: FastifyRequest) {
    const peer = new Peer(socket, request, () => {
      for (const subscription of peer.subscriptions.values()) this.remove(peer, subscription);
      this.peers.delete(peer);
    });
    this.peers.add(peer);
    socket.on('message', (raw, binary) => {
      const data = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      void peer.enqueue(data.length, () => this.onMessage(peer, binary ? null : decode(data.toString('utf8'))));
    });
  }

  heartbeat() {
    for (const peer of this.peers) {
      if (!peer.heartbeat() || peer.subscriptions.size === 0) continue;
      const subscriptions = [...peer.subscriptions.values()];
      void peer.enqueue(64 * subscriptions.length, async () => {
        for (const subscription of subscriptions) await this.recheck(peer, subscription);
      });
    }
  }

  private async authorized(peer: Peer, subject: Subject): Promise<boolean> {
    const channel = this.channels.get(subject.channel);
    if (!channel) return false;
    try {
      return await channel.authorize(peer.request, subject.key) === true;
    } catch {
      peer.request.log.warn(requestLogFields(peer.request, 'realtime_authorization_failed'));
      return false;
    }
  }

  private async onMessage(peer: Peer, message: ClientMessage | null) {
    if (!message) return peer.send({ op: 'error', code: 'invalid_message' });
    const { op, channel, key } = message;
    const id = subjectId(channel, key);
    const existing = peer.subscriptions.get(id);
    if (op === 'unsubscribe') {
      if (existing) this.remove(peer, existing);
      return peer.send({ op: 'unsubscribed', channel, key });
    }
    if (!await this.authorized(peer, message)) {
      if (existing) return this.revoke(peer, existing);
      return peer.send({ op: 'error', code: 'forbidden' });
    }
    if (!peer.open) return;
    if (!existing) {
      if (peer.subscriptions.size >= MAX_SUBSCRIPTIONS) return peer.send({ op: 'error', code: 'limit' });
      const recipients = this.listeners.get(id) ?? new Set<Peer>();
      recipients.add(peer);
      this.listeners.set(id, recipients);
      peer.subscriptions.set(id, { id, channel, key });
    }
    peer.send({ op: 'subscribed', channel, key });
  }

  private async recheck(peer: Peer, subscription: Subscription): Promise<boolean> {
    if (!peer.open || peer.subscriptions.get(subscription.id) !== subscription) return false;
    const allowed = await this.authorized(peer, subscription);
    if (!peer.open || peer.subscriptions.get(subscription.id) !== subscription) return false;
    if (allowed) return true;
    this.revoke(peer, subscription);
    return false;
  }

  private revoke(peer: Peer, subscription: Subscription) {
    const { channel, key } = subscription;
    this.remove(peer, subscription);
    peer.send({ op: 'revoked', channel, key });
  }

  private remove(peer: Peer, subscription: Subscription) {
    peer.subscriptions.delete(subscription.id);
    const recipients = this.listeners.get(subscription.id);
    recipients?.delete(peer);
    if (recipients?.size === 0) this.listeners.delete(subscription.id);
  }
}
