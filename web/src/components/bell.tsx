import type { unreadSchema } from '@schema/notifications';
import { Bell as Icon } from 'lucide-react';
import type { z } from 'zod';
import { useLoad } from '@/lib/use-load';

// The margins keep the header as high as it was
const Link = ({ unread, here }: { unread: number; here?: boolean }) => (
  <a
    href="/notifications"
    aria-current={here ? 'page' : undefined}
    aria-label={unread ? `Notifications, ${unread} not read` : 'Notifications'}
    className="relative -my-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-full aria-[current=page]:bg-secondary"
  >
    <Icon aria-hidden="true" className="size-6" />
    {unread > 0 && (
      <span
        aria-hidden="true"
        className="absolute top-0.5 right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground"
      >
        {unread > 99 ? '99+' : unread}
      </span>
    )}
  </a>
);

function Counted() {
  const { data } = useLoad<z.infer<typeof unreadSchema>>('/api/notifications/unread');
  return <Link unread={data?.unread ?? 0} />;
}

/** The way to the notification centre, with how much there is new. On the centre itself everything is being read. */
export const Bell = ({ here }: { here: boolean }) => (here ? <Link unread={0} here /> : <Counted />);
