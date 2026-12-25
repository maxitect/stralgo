import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { signInAddress } from '@/lib/api';
import { type Outbox, outboxStatus } from './outbox';

/** What is wrong with saving, and what to do about it. */
export function Status({ outbox }: { outbox: Outbox }) {
  const { text, action } = outboxStatus(outbox);
  if (!text) return null;
  return (
    <Notice
      bad
      action={
        action && (
          <Button
            variant="answer"
            className="shrink-0"
            onClick={() => (action === 'signIn' ? location.assign(signInAddress()) : void outbox.pump())}
          >
            {action === 'signIn' ? 'Sign in' : 'Retry now'}
          </Button>
        )
      }
    >
      {text}
    </Notice>
  );
}
