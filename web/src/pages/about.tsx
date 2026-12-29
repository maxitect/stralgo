import { Notices } from '@/components/notices';
import { Page } from '@/components/shell';

export const AboutPage = () => (
  <Page>
    <h1>About</h1>
    <p className="text-muted-foreground">What these pages know about films and series comes from others.</p>
    <Notices />
    <p className="text-sm text-muted-foreground">Not affiliated with Stremio, TMDB, IMDb, Trakt or the Wikimedia Foundation.</p>
  </Page>
);
