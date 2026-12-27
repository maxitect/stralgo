import type { pushStateSchema } from '@schema/notifications';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { InstallSteps } from '@/components/install';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type State = z.infer<typeof pushStateSchema>;
type Said = { text: string; bad?: boolean };

// An iPhone has this only in the app on its Home Screen
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const WHEN: { when: State['when']; label: string }[] = [
  { when: 'next_morning', label: 'The next morning' },
  { when: 'right_after', label: 'Right after we finish' },
];

const subscriptionHere = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();

/** Why it could not be switched on, or nothing when it was. Asks for permission at once: a phone allows that only on a tap. */
async function switchOn(key: string): Promise<string | undefined> {
  if ((await Notification.requestPermission()) !== 'granted') {
    return 'Notifications are blocked. Allow them for this app in your phone’s or browser’s settings.';
  }
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made with an earlier key would be kept, and nothing would reach it
  await (await pushManager.getSubscription())?.unsubscribe();
  const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const sent = await postJson('/api/notifications/push', subscription.toJSON());
  if (sent.ok) return undefined;
  await subscription.unsubscribe();
  return sent.error;
}

function Choices({ state, serverKey, subscribed }: { state: State; serverKey: string; subscribed: boolean }) {
  const [on, setOn] = useState(state.on && subscribed && Notification.permission === 'granted');
  const [when, setWhen] = useState(state.when);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>();

  async function act(what: () => Promise<Said | undefined>) {
    setBusy(true);
    setSaid(undefined);
    setSaid(await what().catch(() => ({ text: 'This browser could not do that. Try again.', bad: true })));
    setBusy(false);
  }

  const turnOn = () =>
    act(async () => {
      const refused = await switchOn(serverKey);
      if (refused) return { text: refused, bad: true };
      setOn(true);
      return { text: 'This device will be notified.' };
    });

  const turnOff = () =>
    act(async () => {
      const sent = await postJson('/api/notifications/push/off');
      if (!sent.ok) return { text: sent.error, bad: true };
      setOn(false);
      await (await subscriptionHere())?.unsubscribe();
      return { text: 'This device will not be notified.' };
    });

  const choose = (chosen: State['when']) =>
    act(async () => {
      const sent = await postJson('/api/notifications/push/when', { when: chosen });
      if (!sent.ok) return { text: sent.error, bad: true };
      setWhen(chosen);
      return undefined;
    });

  return (
    <>
      <p className="text-muted-foreground">
        {!on
          ? 'Get a notification on this device when something new waits here. It names no title.'
          : when === 'right_after'
            ? 'This device is notified each time you finish a film or a series, and in the morning of anything else new.'
            : 'This device is notified when something new waits here, once a day at most.'}
      </p>
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      {on && (
        <fieldset className="flex flex-col gap-2" disabled={busy}>
          <legend className="mb-2 font-semibold">When, on all your devices</legend>
          <div className="grid grid-cols-2 gap-2">
            {WHEN.map((one) => (
              <Button key={one.when} variant="answer" aria-pressed={when === one.when} onClick={() => void choose(one.when)}>
                {one.label}
              </Button>
            ))}
          </div>
          {when === 'right_after' && (
            <p className="text-sm text-muted-foreground">
              Some apps do not say when you finish. What they play, you hear of the next morning.
            </p>
          )}
        </fieldset>
      )}
      <Button variant="answer" disabled={busy} onClick={() => void (on ? turnOff() : turnOn())}>
        {on ? 'Stop notifying this device' : 'Notify me on this device'}
      </Button>
    </>
  );
}

function Device({ state, serverKey }: { state: State; serverKey: string }) {
  const [subscribed, setSubscribed] = useState<boolean>();
  useEffect(() => {
    void subscriptionHere()
      .catch(() => null)
      .then((found) => setSubscribed(!!found));
  }, []);
  return subscribed === undefined ? null : <Choices state={state} serverKey={serverKey} subscribed={subscribed} />;
}

/** Switches notifications on and off for this device (SPEC §8.3). A server with no keys shows nothing. */
export function PushSettings() {
  const { data } = useLoad<State>('/api/notifications/push');
  if (!data?.key) return null;
  return (
    <section aria-labelledby="push-heading" className="flex flex-col gap-3 border-t pt-5">
      <h2 id="push-heading">On your phone</h2>
      {supported() ? (
        <Device state={data} serverKey={data.key} />
      ) : (
        <>
          <p className="text-muted-foreground">
            This browser cannot notify you. On an iPhone, add stralgo to the Home Screen and open it from there.
          </p>
          <InstallSteps />
        </>
      )}
    </section>
  );
}
