import { Loading } from '@/components/load';
import { currentViewer, openedForAnother, type Session } from '@/components/session';
import { Page, Shell } from '@/components/shell';
import { signedInAs } from './deck/me';
import { useLoad } from '@/lib/use-load';
import { AboutPage } from './pages/about';
import { AccountsPage } from './pages/accounts';
import { AiPage } from './pages/ai';
import { ArrangePage } from './pages/arrange';
import { CategoryPage } from './pages/category';
import { DismissPage } from './pages/dismiss';
import { DossierPage } from './pages/dossier';
import { HomePage } from './pages/home';
import { InCommonPage } from './pages/in-common';
import { LabelPage } from './pages/label';
import { MorePage } from './pages/more';
import { NotificationsPage } from './pages/notifications';
import { OutsidePage } from './pages/outside';
import { PeoplePage } from './pages/people';
import { PickViewerPage } from './pages/pick-viewer';
import RatePage from './pages/rate';
import { SearchPage } from './pages/search';
import { MemberSettingsPage, SettingsPage } from './pages/settings';
import { StartPage } from './pages/start';
import { InvitePage, JoinPage, SetupPage, SignInPage } from './pages/sign-in';
import { StatsPage } from './pages/stats';
import { StatusPage } from './pages/status';
import { SYSTEM_PAGES, SystemPage } from './pages/system';
import { SystemJoinPage } from './pages/system-join';
import TastesPage from './pages/tastes';
import { TitlePage } from './pages/title';
import { TraktReturnPage } from './pages/trakt-return';
import VerdictsPage from './pages/verdicts';
import { WatchPage } from './pages/watch';
import { WelcomePage } from './pages/welcome';
import { TitleViewer } from './title/viewer';

/** The pages that no household's session draws, by address: those seen without one or before all others, and the system admin's. */
const BARE: Record<string, () => React.ReactNode> = {
  '/sign-in': SignInPage,
  '/setup': SetupPage,
  '/invite': InvitePage,
  '/join': JoinPage,
  '/welcome': WelcomePage,
  '/trakt/return': TraktReturnPage,
  ...Object.fromEntries(Object.keys(SYSTEM_PAGES).map((path) => [path, SystemPage])),
  '/system/join': SystemJoinPage,
};

// Why the server refused this page, if it did (`src/auth/access.ts`)
const refused = document.querySelector<HTMLMetaElement>('meta[name=refused]')?.content;

/** The page an address names, for whoever is signed in. Its route and access rule are in `src/`. */
function SignedIn({ path }: { path: string }) {
  const { data: session, failed, reload } = useLoad<Session>('/api/session');
  if (!session) {
    return (
      // No header yet: in a wide window the page starts where it would under one
      <Page className="min-[900px]:pt-20">
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  signedInAs(session);
  const viewer = currentViewer(session, path);
  const [, base, slug] = path.split('/');
  const why = refused ?? (openedForAnother(session, path) ? 'These are another viewer’s pages.' : undefined);
  const page = () => {
    if (why) {
      return (
        <Page>
          <h1>Not your page</h1>
          <p>{why}</p>
        </Page>
      );
    }
    if (path === '/more') return <MorePage session={session} viewer={viewer} />;
    if (path === '/about') return <AboutPage />;
    if (path === '/accounts') return <AccountsPage />;
    if (path === '/dismiss') return <DismissPage session={session} viewer={viewer} />;
    if (path === '/dossier') return <DossierPage session={session} viewer={viewer} />;
    if (path === '/watch') return <WatchPage session={session} slug={viewer?.slug === session.viewer ? undefined : viewer?.slug} />;
    if (path === '/arrange') return <ArrangePage />;
    if (path === '/search') return <SearchPage />;
    if (path === '/start') return <StartPage session={session} />;
    if (path === '/stats') return <StatsPage />;
    if (path === '/status') return <StatusPage />;
    if (path === '/ai') return <AiPage />;
    if (path === '/settings') return session.isAdmin ? <SettingsPage /> : <MemberSettingsPage />;
    if (path === '/label') return <LabelPage />;
    if (path === '/in-common') return <InCommonPage slug={viewer?.slug === session.viewer ? undefined : viewer?.slug} />;
    if (path === '/notifications') return <NotificationsPage session={session} />;
    if (path === '/people') return <PeoplePage />;
    if (base === 'title' && slug) return <TitlePage id={slug} />;
    if (base === 'category' && slug) return <CategoryPage category={slug} />;
    if (base === 'rate' || base === 'tastes') {
      if (!slug) return <PickViewerPage session={session} base={base} />;
      return base === 'rate' ? <RatePage slug={slug} /> : <TastesPage slug={slug} />;
    }
    if (base === 'outside') return slug ? <OutsidePage slug={slug} admin={session.isAdmin} /> : <PickViewerPage session={session} base={base} />;
    if (base === 'verdicts') return slug ? <VerdictsPage slug={slug} theirs={viewer?.account} /> : <PickViewerPage session={session} base={base} />;
    return <HomePage session={session} viewer={viewer} />;
  };
  const answeringFor = viewer?.slug === session.viewer ? undefined : viewer?.name;
  return (
    <Shell session={session} viewer={viewer} path={path}>
      <TitleViewer.Provider value={{ slug: viewer?.slug, answeringFor }}>{page()}</TitleViewer.Provider>
    </Shell>
  );
}

export function App() {
  const path = location.pathname.replace(/(?<=.)\/$/, '');
  const Bare = BARE[path];
  return Bare ? <Bare /> : <SignedIn path={path} />;
}
