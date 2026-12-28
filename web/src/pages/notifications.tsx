import type { notificationsSchema } from '@schema/notifications';
import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { PushSettings } from '@/components/push';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { ratingText } from '../title/facts';
import { TitleName } from '../title/links';
import { useOpenTitle } from '../title/openable';
import { Visit } from '../who/questions';

type Reply = z.infer<typeof notificationsSchema>;
type Item = Reply['items'][number];
type Props = { item: Item; reply: Reply; slug: string | undefined; aside: ReactNode };

const nameOf = (item: Item) =>
  item.kind === 'question' ? item.question.name : item.kind === 'picks' ? `New in ${item.row}` : 'Some categories have changed';

function Content({ item, reply, slug, aside }: Props) {
  const title = useOpenTitle();
  if (item.kind === 'question') return <Visit reply={{ ...reply, questions: [item.question] }} slug={slug} aside={aside} />;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex gap-4">
        <h2 className="min-w-0 flex-1 break-words">{nameOf(item)}</h2>
        {aside}
      </div>
      {item.kind === 'picks' ? (
        <>
          <p className="text-muted-foreground">On your Stremio home screen now:</p>
          <ul className="flex flex-col">
            {item.titles.map(({ id, name, rating }) => (
              <li key={id} className="flex min-h-11 flex-wrap items-center gap-x-2">
                <TitleName name={name} open={() => title.open(id)} />
                <span className="text-sm text-muted-foreground">{ratingText(rating)}</span>
              </li>
            ))}
          </ul>
          {title.sheet}
        </>
      ) : (
        <>
          <p className="text-muted-foreground">You had answered these.</p>
          <ul className="flex list-disc flex-col gap-2 pl-5">
            {item.changes.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <Button variant="answer" asChild>
            <a href={`/tastes/${slug}`}>Open Tastes</a>
          </Button>
        </>
      )}
    </section>
  );
}

function List({ reply, slug }: { reply: Reply; slug: string | undefined }) {
  const [cleared, setCleared] = useState<string[]>([]);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const top = useRef<HTMLParagraphElement>(null);
  const items = reply.items.filter(({ id }) => !cleared.includes(id));

  useEffect(() => {
    const ids = reply.items.filter(({ read }) => !read).map(({ id }) => id);
    // One that is not saved is new again the next time
    if (ids.length) void postJson('/api/notifications/read', { ids });
  }, [reply]);

  async function clear(item: Item) {
    // Once who watched is answered, the item asks how it was
    const ids = item.kind === 'question' ? [item.id, `how:${item.question.id}`] : [item.id];
    const sent = await postJson('/api/notifications/clear', { ids });
    if (!sent.ok) return setSaid({ text: sent.error, bad: true });
    setCleared((last) => [...last, item.id]);
    setSaid({ text: `Cleared: ${nameOf(item)}.` });
    // The button went with its item
    top.current?.focus();
  }

  return (
    <>
      <p ref={top} tabIndex={-1} className="text-muted-foreground">
        {items.length
          ? 'Clearing an item takes it off this list and answers nothing.'
          : 'Nothing is waiting for you. What you watch and what changes here turns up on this page.'}
      </p>
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      <ul className="flex flex-col gap-6">
        {items.map((item) => (
          <li key={item.id} className="border-t pt-5">
            {!item.read && <p className="mb-1.5 text-sm font-bold text-primary">New</p>}
            <Content
              item={item}
              reply={reply}
              slug={slug}
              aside={
                <Button
                  variant="ghost"
                  size="auto"
                  aria-label={`Clear: ${nameOf(item)}`}
                  className="-mt-2.5 -mr-2.5 size-11 shrink-0 rounded-full text-muted-foreground"
                  onClick={() => void clear(item)}
                >
                  <X aria-hidden="true" className="size-5" />
                </Button>
              }
            />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Takes this server's notifications off the device: what they told of is on the page. */
async function clearShown() {
  // An iPhone's browser has no service worker's notifications outside the installed app
  const registration = await navigator.serviceWorker?.getRegistration('/');
  for (const shown of (await registration?.getNotifications?.()) ?? []) shown.close();
}

/** What is new for whoever is signed in, and what waits for their answer (SPEC §8.3). */
export function NotificationsPage({ session }: { session: Session }) {
  const { data, failed, reload } = useLoad<Reply>('/api/notifications');
  useEffect(() => {
    // One left on the device is cleared at the next visit
    if (data) void clearShown().catch(() => {});
  }, [data]);
  return (
    <Page>
      <h1>Notifications</h1>
      {data ? <List reply={data} slug={session.viewer ?? undefined} /> : <Loading failed={failed} retry={reload} />}
      {data && <PushSettings />}
    </Page>
  );
}
