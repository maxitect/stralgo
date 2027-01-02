import type { aiFeatureSchema, aiPageSchema } from '@schema/ai';
import { useState } from 'react';
import type { z } from 'zod';
import { ForServer } from '@/components/for-server';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Page } from '@/components/shell';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';

type Feature = z.infer<typeof aiFeatureSchema>;
type Provider = Feature['providers'][number];
type Choice = { on: boolean; provider: Provider['id'] };

const OUTCOMES = { succeeded: 'Worked,', failed: 'Failed,', running: 'Under way since', left_out: 'Left out,' };

/** `api` is where a choice is sent: the household's page, or the system admin's for the categories. */
export function FeatureCard({ feature, reload, api = '/api/ai' }: { feature: Feature; reload: () => Promise<unknown>; api?: string }) {
  const [asking, setAsking] = useState<Choice>();
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const { id, name, on, last, due } = feature;
  const providerOf = (provider: Provider['id']) => feature.providers.find((one) => one.id === provider)!;
  const current = providerOf(feature.provider);

  const send = async (choice: Choice, agreed: boolean) => {
    setSending(true);
    setError(undefined);
    const sent = await postJson(api, { feature: id, ...choice, agreed });
    if (!sent.ok) setError(sent.error);
    await reload();
    setSending(false);
  };
  // One question, and only when the next run could be billed
  const choose = (choice: Choice) => {
    if (choice.on && providerOf(choice.provider).cost) setAsking(choice);
    else void send(choice, false);
  };

  return (
    <section aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 id={`${id}-name`}>{name}</h2>
        <Button
          variant={on ? 'default' : 'answer'}
          role="switch"
          aria-checked={on}
          aria-label={name}
          className="min-w-18 shrink-0"
          disabled={sending || (!on && !!current.missing)}
          onClick={() => choose({ on: !on, provider: current.id })}
        >
          {on ? 'On' : 'Off'}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{feature.about}</p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">Run by</legend>
        {feature.providers.map((provider) => {
          const here = provider.id === current.id;
          return (
            <label
              key={provider.id}
              className={cn(
                'flex min-h-11 items-start gap-3 rounded-md border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring',
                here && 'border-foreground bg-secondary',
              )}
            >
              <input
                type="radio"
                name={`${id}-provider`}
                className="mt-1 size-4 shrink-0 accent-foreground"
                checked={here}
                disabled={sending || (!here && !!provider.missing)}
                onChange={() => choose({ on, provider: provider.id })}
              />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold">{provider.name}</span>
                {provider.about && <span className="text-sm">{provider.about}</span>}
                <span className="text-sm">{provider.limits}</span>
                {provider.missing && (
                  <span className={cn('text-sm break-words', here && on && 'font-bold text-destructive')}>
                    {here ? 'It cannot run' : 'Cannot be chosen'}: {provider.missing}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Limits</dt>
        <dd>{feature.limits}</dd>
        <dt className="text-muted-foreground">Cost</dt>
        <dd>{feature.spent}</dd>
        <dt className="text-muted-foreground">Last run</dt>
        <dd className={last?.outcome === 'failed' ? 'font-bold text-destructive' : undefined}>
          {last ? `${OUTCOMES[last.outcome]} ${last.when}.` : 'None yet.'}
        </dd>
        {due && (
          <>
            <dt className="text-muted-foreground">Next</dt>
            <dd>{due}</dd>
          </>
        )}
      </dl>
      {last?.note && <p className="text-sm">{last.note}</p>}
      {feature.notes.map((note) => (
        <p key={note} className="text-sm text-muted-foreground">
          {note}
        </p>
      ))}
      {error && <Notice bad>{error}</Notice>}

      <AlertDialog open={!!asking} onOpenChange={(open) => !open && setAsking(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Let “{name}” spend money?</AlertDialogTitle>
            <AlertDialogDescription>
              {asking && providerOf(asking.provider).cost} Nothing starts now: this holds from the next run.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => asking && void send(asking, true)}>
              {!on ? 'Switch it on' : `Use ${asking?.provider === 'jev' ? 'Jev' : 'the Claude API'}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export function AiPage() {
  const { data, failed, reload } = useLoad<z.infer<typeof aiPageSchema>>('/api/ai');
  return (
    <Page wide className="min-[900px]:max-w-6xl">
      <h1>AI features</h1>
      <p>
        What an AI model does for you, and who runs it. A choice holds from the next run and starts none. What was
        made stays when you switch something off.
      </p>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <div className="flex flex-col gap-5 min-[900px]:grid min-[900px]:grid-cols-3 min-[900px]:items-start">
          {data.features.map((feature) => (
            <FeatureCard key={feature.id} feature={feature} reload={reload} />
          ))}
          {data.forServer && (
            <section className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4">
              <h2>Categories</h2>
              <ForServer />
            </section>
          )}
        </div>
      )}
    </Page>
  );
}
