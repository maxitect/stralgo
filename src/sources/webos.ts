import { createSocket } from 'node:dgram';
import { connect as connectPlain, type Socket } from 'node:net';
import { connect as connectTls, TLSSocket } from 'node:tls';
import WebSocket from 'ws';
import { z } from 'zod';
import { tvEndpoint } from './home-network.js';

/** The least that opening an app takes, asked for as LG's own Connect SDK does: with no signature. */
const REGISTRATION = {
  forcePairing: false,
  pairingType: 'PROMPT',
  manifest: { manifestVersion: 1, appVersion: '1.0', permissions: ['LAUNCH', 'READ_INSTALLED_APPS', 'READ_NETWORK_STATE'] },
};
const MAX_MESSAGE = 4 * 1024 * 1024;

const messageSchema = z.object({
  id: z.string(),
  type: z.string(),
  error: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});
const registeredSchema = z.object({ 'client-key': z.string().min(1).max(1000) });
const refusedSchema = z.object({ returnValue: z.literal(false), errorText: z.string().optional() });
const appsSchema = z.object({ apps: z.array(z.object({ id: z.string().min(1), title: z.string().optional() })) });
const networkSchema = z.object({ macAddress: z.string().regex(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i) });
const infoSchema = z.object({ wiredInfo: networkSchema.optional().catch(undefined), wifiInfo: networkSchema.optional().catch(undefined) });

/**
 * Why a TV did not do it. `unreached`: nothing there, silent, or no TV. `unpaired`: it shows another certificate, or
 * does not know the key. `refused`: it said no, in its own words.
 */
export class TvError extends Error {
  constructor(
    readonly reason: 'unreached' | 'unpaired' | 'refused',
    readonly said?: string,
  ) {
    super(`TV ${reason}`);
  }
}

function understood<T>(schema: z.ZodType<T>, payload: unknown): T {
  const { data, success } = schema.safeParse(payload);
  if (!success) throw new TvError('refused', 'an answer of an unknown form');
  return data;
}

type Message = z.infer<typeof messageSchema>;
type Listener = { hear: (message: Message) => void; fail: (error: TvError) => void };

/** A connection to a TV, which ends by itself at its time limit. Everything still unanswered then fails. */
class TvConnection {
  private readonly listeners = new Map<string, Listener>();
  private closed = false;
  private timer: NodeJS.Timeout;
  private count = 0;

  constructor(
    private readonly socket: WebSocket,
    /** SHA-256 of the certificate it showed. Null on the port without TLS. */
    readonly certificate: string | null,
    until: number,
  ) {
    this.timer = setTimeout(() => this.close(), Math.max(0, until - Date.now()));
    socket.on('message', (data) => this.hear(String(data)));
    // `close` follows
    socket.on('error', () => {});
    socket.on('close', () => {
      this.closed = true;
      clearTimeout(this.timer);
      for (const { fail } of this.listeners.values()) fail(new TvError('unreached'));
      this.listeners.clear();
    });
  }

  keepUntil(until: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), Math.max(0, until - Date.now()));
  }

  private hear(text: string) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return;
    }
    const message = messageSchema.safeParse(json).data;
    if (message) this.listeners.get(message.id)?.hear(message);
  }

  private ask<T>(message: object, answer: (message: Message) => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new TvError('unreached'));
      const id = `stralgo_${++this.count}`;
      const settle = (act: () => void) => {
        this.listeners.delete(id);
        act();
      };
      this.listeners.set(id, {
        fail: reject,
        hear: (heard) => {
          try {
            const found = answer(heard);
            if (found !== undefined) settle(() => resolve(found));
          } catch (error) {
            settle(() => reject(error as Error));
          }
        },
      });
      // One that fails closes the connection, which answers
      this.socket.send(JSON.stringify({ ...message, id }), () => {});
    });
  }

  /** Presents the key of a pairing. A TV that asks its question again has forgotten it. */
  async signIn(key: string): Promise<void> {
    await this.ask({ type: 'register', payload: { ...REGISTRATION, 'client-key': key } }, ({ type }) => {
      if (type === 'registered') return true;
      throw new TvError('unpaired');
    });
  }

  /** Has the TV ask whether to allow this, and waits for the remote until `until`. */
  async pair(asked: () => void, until: number): Promise<string> {
    return this.ask({ type: 'register', payload: REGISTRATION }, ({ type, payload }) => {
      if (type === 'registered') return understood(registeredSchema, payload)['client-key'];
      if (type === 'error') throw new TvError('refused');
      this.keepUntil(until);
      asked();
      return undefined;
    });
  }

  private request<T>(uri: string, reply: z.ZodType<T>, payload: object = {}): Promise<T> {
    return this.ask({ type: 'request', uri, payload }, (message) => {
      const refused = refusedSchema.safeParse(message.payload).data;
      if (message.type === 'error' || refused) throw new TvError('refused', message.error ?? refused?.errorText);
      return understood(reply, message.payload ?? {});
    });
  }

  /** The id of Stremio's app, from the TV's own list. */
  async findStremio(): Promise<string | undefined> {
    const { apps } = await this.request('ssap://com.webos.applicationManager/listApps', appsSchema);
    const named = (test: (name: string) => boolean) => apps.find(({ id, title }) => test(title ?? '') || test(id))?.id;
    return named((name) => name.toLowerCase() === 'stremio') ?? named((name) => /stremio/i.test(name));
  }

  /** What a wake-up packet must name. */
  async macs() {
    const { wiredInfo, wifiInfo } = await this.request('ssap://com.webos.service.connectionmanager/getinfo', infoSchema);
    return { wiredMac: wiredInfo?.macAddress ?? null, wifiMac: wifiInfo?.macAddress ?? null };
  }

  /** Opens an app, at a title where one is given. The TV does not say what the app made of the title. */
  async launch(id: string, title?: TvTitle): Promise<void> {
    await this.request('ssap://system.launcher/launch', z.object({}), { id, ...(title && titlePayload(title)) });
  }

  close() {
    this.socket.terminate();
  }
}

export type TvTitle = { id: string; type: 'movie' | 'series' };

/** The address that opens a title in Stremio's other apps, both as `contentId` and as the app's `params`. */
function titlePayload({ id, type }: TvTitle) {
  // As web/src/lib/stremio-links.ts: a film has one video, which the address names
  const link = `stremio:///detail/${type}/${id}${type === 'movie' ? `/${id}` : ''}`;
  return { contentId: link, params: { contentTarget: link, type, id } };
}

/** Connects to a TV's port, and gives what it is. Nothing is sent before `expected`, the pinned certificate, is seen. */
async function dial(address: string, service: 'secure' | 'plain', expected: string | undefined, until: number): Promise<TvConnection> {
  const { host, port } = tvEndpoint(address, service);
  // Its certificate is its own and names nothing: it is compared with the one it was paired with
  const socket: Socket = service === 'secure' ? connectTls({ host, port, rejectUnauthorized: false }) : connectPlain({ host, port });
  const timer = setTimeout(() => socket.destroy(), Math.max(0, until - Date.now()));
  const failed = new Promise<never>((_, reject) => {
    socket.on('error', () => reject(new TvError('unreached')));
    socket.on('close', () => reject(new TvError('unreached')));
  });
  failed.catch(() => {});
  try {
    await Promise.race([new Promise((resolve) => socket.once(service === 'secure' ? 'secureConnect' : 'connect', resolve)), failed]);
    const certificate = socket instanceof TLSSocket ? socket.getPeerCertificate().fingerprint256 : null;
    if (certificate === undefined || socket.remoteAddress !== host) throw new TvError('unreached');
    if (expected && certificate !== expected) throw new TvError('unpaired');
    const ws = new WebSocket(`${service === 'secure' ? 'wss' : 'ws'}://${host}:${port}/`, {
      createConnection: () => socket,
      maxPayload: MAX_MESSAGE,
      perMessageDeflate: false,
    });
    // Also where what answers is no WebSocket. The socket's own `close` tells
    ws.on('error', () => socket.destroy());
    await Promise.race([new Promise((resolve) => ws.once('open', resolve)), failed]);
    return new TvConnection(ws, certificate, until);
  } catch (error) {
    socket.destroy();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Connects to a TV to pair it: on the port with TLS, or on the older one unless `tlsOnly`. */
export async function reachTv(address: string, limitMs: number, tlsOnly: boolean): Promise<TvConnection> {
  try {
    return await dial(address, 'secure', undefined, Date.now() + limitMs);
  } catch (error) {
    if (tlsOnly) throw error;
    return dial(address, 'plain', undefined, Date.now() + limitMs);
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Connects to a paired TV and presents its key, trying again until `until` while it wakes. One paired with a
 * certificate is never called on the port without: the key would go out in the clear.
 */
export async function connectTv(
  { address, certificate, key }: { address: string; certificate: string | null; key: string },
  { until, tryMs }: { until: number; tryMs: number },
): Promise<TvConnection> {
  for (;;) {
    try {
      const connection = await dial(address, certificate ? 'secure' : 'plain', certificate ?? undefined, Math.min(until, Date.now() + tryMs));
      connection.keepUntil(until);
      try {
        await connection.signIn(key);
        return connection;
      } catch (error) {
        connection.close();
        throw error;
      }
    } catch (error) {
      if (!(error instanceof TvError) || error.reason !== 'unreached' || Date.now() + 500 >= until) throw error;
      await pause(500);
    }
  }
}

/** Sends a wake-up packet for each of a paired TV's network cards, to its address alone. A TV that is on ignores it. */
export async function wakeTv({ address, wiredMac, wifiMac }: { address: string; wiredMac: string | null; wifiMac: string | null }) {
  const { host, port } = tvEndpoint(address, 'wake');
  const socket = createSocket('udp4');
  socket.on('error', () => {});
  await Promise.all(
    [wiredMac, wifiMac].filter((mac) => mac !== null).map((mac) => {
      const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array<Buffer>(16).fill(Buffer.from(mac.replaceAll(':', ''), 'hex'))]);
      // Some get lost. Whether one arrived shows in whether the TV answers
      return Promise.all([1, 2, 3].map(() => new Promise<void>((resolve) => socket.send(packet, port, host, () => resolve()))));
    }),
  );
  socket.close();
}
