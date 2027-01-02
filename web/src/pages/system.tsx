import { Backups } from '../system/backups';
import { Frame, type PageProps } from '../system/frame';
import { Households } from '../system/households';
import { Jobs } from '../system/jobs';
import { Overview } from '../system/overview';
import { Results } from '../system/results';
import { Settings } from '../system/settings';

/** The system admin's pages by address (SPEC §8.3). Their routes and the rule for them are in `src/`. */
export const SYSTEM_PAGES: Record<string, (props: PageProps) => React.ReactNode> = {
  '/system': Overview,
  '/system/households': Households,
  '/system/results': Results,
  '/system/jobs': Jobs,
  '/system/backups': Backups,
  '/system/settings': Settings,
};

export function SystemPage() {
  const path = location.pathname.replace(/\/$/, '');
  return <Frame path={path} Page={SYSTEM_PAGES[path]!} />;
}
