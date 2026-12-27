import { sendNotification } from 'web-push';
import { afterEach, expect, it, vi } from 'vitest';
import { sendPush } from './push.js';

vi.mock(import('web-push'), async (original) => ({ ...(await original()), sendNotification: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
});

// The library waits for ever for an answer that is cut off, or that trickles in
it('gives up on a push service whose answer never ends', async () => {
  vi.useFakeTimers();
  vi.mocked(sendNotification).mockReturnValue(new Promise(() => {}));
  const device = { endpoint: 'https://fcm.googleapis.com/fcm/send/alex', p256dh: 'p', auth: 'a' };
  const sent = expect(sendPush(device, {}, { publicKey: 'public', privateKey: 'private' })).rejects.toThrow(
    /^the push service did not answer$/,
  );

  await vi.advanceTimersByTimeAsync(10_000);

  await sent;
});
