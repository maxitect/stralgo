import type { aboutSchema } from '@schema/experiments';
import type { z } from 'zod';
import { Notices } from '@/components/notices';
import { SourceLine } from '@/components/source-line';
import { Page } from '@/components/shell';
import { useLoad } from '@/lib/use-load';

/** What the licence of TabPFN asks to be shown where a server runs it. */
function PriorLabs() {
  return (
    <p className="text-sm">
      Built with PriorLabs-TabPFN, under the{' '}
      <a className="underline" href="https://huggingface.co/Prior-Labs/TabPFN-v2-clf/blob/main/LICENSE.txt" rel="noreferrer">
        Prior Labs License
      </a>
      .
    </p>
  );
}

export function AboutPage() {
  const { data } = useLoad<z.infer<typeof aboutSchema>>('/api/about');
  return (
    <Page>
      <h1>About</h1>
      <p className="text-muted-foreground">What these pages know about films and series comes from others.</p>
      <Notices />
      {data?.tabpfn && <PriorLabs />}
      {data && <p className="text-sm">Version {data.version}</p>}
      {data && <SourceLine url={data.source} />}
      <p className="text-sm text-muted-foreground">Not affiliated with Stremio, TMDB, IMDb, Trakt or the Wikimedia Foundation.</p>
    </Page>
  );
}
