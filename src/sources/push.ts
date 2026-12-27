import { sendNotification, WebPushError } from 'web-push';

// Who a push service writes to about this server's messages (RFC 8292). Apple refuses a made-up address
const CONTACT = 'https://github.com/maxitect/stralgo';
// A phone that is switched off gets it when it is on again, within a day
const KEPT_SECONDS = 86_400;
const TIMEOUT_MS = 10_000;

export type PushKeys = { publicKey: string; privateKey: string };
type Device = { endpoint: string; p256dh: string; auth: string };

/**
 * Sends one message to one device, encrypted for it. `gone`: its push service no longer knows the address. Any other
 * failure throws with the status alone, since the address opens the device to whoever reads it.
 */
export async function sendPush({ endpoint, p256dh, auth }: Device, message: object, keys: PushKeys): Promise<'sent' | 'gone'> {
  try {
    await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(message), {
      vapidDetails: { subject: CONTACT, ...keys },
      TTL: KEPT_SECONDS,
      timeout: TIMEOUT_MS,
    });
    return 'sent';
  } catch (error) {
    // No cause is passed on: the library's error holds the address
    /* eslint-disable preserve-caught-error */
    if (!(error instanceof WebPushError)) throw new Error('the push service did not answer');
    if (error.statusCode === 404 || error.statusCode === 410) return 'gone';
    throw new Error(`the push service answered ${error.statusCode}`);
    /* eslint-enable preserve-caught-error */
  }
}
