// For tests alone: what stands for an LG TV, on 127.0.0.1. The build leaves this file out. Its answers follow lgtv2
// 2.1.3 and LG's Connect SDK
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createPlain } from 'node:http';
import { createServer as createSecure } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WebSocket, WebSocketServer } from 'ws';

export type Heard = { id: string; type: string; uri?: string; payload?: Record<string, unknown> };

/** A certificate of its own, made anew each time. */
export function makeCertificate() {
  const folder = mkdtempSync(join(tmpdir(), 'stralgo-test-tv-'));
  try {
    const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
    const options = ['-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Stand-in TV', '-keyout', key, '-out', cert];
    execFileSync('openssl', ['req', ...options], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export const TV_KEY = 'stand-in-tv-key-0987654321';

export async function startTv(certificate?: ReturnType<typeof makeCertificate>) {
  const tv = {
    /** What somebody does with the remote when it asks. */
    remote: 'yes' as 'yes' | 'no' | 'nothing',
    /** Takes connections and says nothing. */
    silent: false,
    /** `app`: refuses to open a title, and opens the app. */
    opens: 'title' as 'title' | 'app' | 'nothing',
    apps: [
      { id: 'com.example.other', title: 'Other' },
      { id: 'com.example.stremio-on-tv', title: 'Stremio' },
    ],
    keys: new Set<string>(),
    heard: [] as Heard[],
    connections: 0,
    packets: [] as Buffer[],
    port: 0,
    wakePort: 0,
    stop: () => Promise.resolve(),
  };
  const server = certificate ? createSecure(certificate) : createPlain();
  const sockets = new WebSocketServer({ server });
  server.on('connection', () => (tv.connections += 1));

  sockets.on('connection', (socket: WebSocket) => {
    let known = false;
    socket.on('error', () => {});
    socket.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as Heard;
      tv.heard.push(message);
      if (tv.silent) return;
      const { id, type, uri, payload } = message;
      const say = (kind: string, body: object, error?: string) => socket.send(JSON.stringify({ type: kind, id, error, payload: body }));
      if (type === 'register') {
        const key = payload?.['client-key'];
        if (typeof key === 'string' && tv.keys.has(key)) {
          known = true;
          return say('registered', { 'client-key': key });
        }
        say('response', { pairingType: 'PROMPT', returnValue: true });
        if (tv.remote === 'yes') {
          known = true;
          tv.keys.add(TV_KEY);
          say('registered', { 'client-key': TV_KEY });
        }
        if (tv.remote === 'no') say('error', {}, '403 User denied access');
        return;
      }
      if (!known) return say('error', {}, '401 insufficient permissions');
      if (uri === 'ssap://com.webos.applicationManager/listApps') return say('response', { returnValue: true, apps: tv.apps });
      if (uri === 'ssap://com.webos.service.connectionmanager/getinfo') {
        return say('response', { returnValue: true, wiredInfo: { macAddress: '02:00:00:00:00:0A' }, wifiInfo: { macAddress: '02:00:00:00:00:0b' } });
      }
      if (uri === 'ssap://system.launcher/launch') {
        const refuses = tv.opens === 'nothing' || (tv.opens === 'app' && 'contentId' in payload!);
        if (refuses) return say('response', { returnValue: false, errorCode: -1000, errorText: `cannot launch, asked with ${TV_KEY}` });
        return say('response', { returnValue: true, id: payload!.id, sessionId: 'c3RhbmQtaW4=' });
      }
      say('error', {}, '404 no such service or method');
    });
  });

  const wake = createSocket('udp4');
  wake.on('message', (packet) => tv.packets.push(packet));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => wake.bind(0, '127.0.0.1', resolve));
  tv.port = (server.address() as AddressInfo).port;
  tv.wakePort = wake.address().port;
  let stopped = false;
  tv.stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const socket of sockets.clients) socket.terminate();
    wake.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return tv;
}
