import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { addDossierVersion, readDossiers } from '../db/dossiers.js';
import { curatorRuns, jobRequests, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

/** Configures the viewers and gives each subject a draft. */
async function household(configured: (typeof alex)[], settings: object = {}) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', ...settings });
  await ensureViewers(config);
  const ids: (number | null)[] = (await db.select().from(viewers)).map(({ id }) => id);
  for (const viewerId of configured.length > 1 ? [...ids, null] : ids) {
    await addDossierVersion({ viewerId, body: `Draft for ${viewerId ?? 'all'}`, note: 'Drafted', source: 'draft' });
  }
  const app = signedInApp({ token, config });
  const url = `/dossier`;
  return {
    get: async (query = '') => {
      const response = await app.request(url + query);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('same-origin');
      const html = await response.text();
      expect(html).not.toContain(token);
      return html;
    },
    post: (fields: Record<string, string>) =>
      app.request(url, { method: 'POST', body: new URLSearchParams({ viewer: 'alex', base: '1', note: '', ...fields }) }),
    app,
  };
}

const sections = (html: string) => [...html.matchAll(/<section id="([^"]+)"/g)].map(([, name]) => name);
const stored = async () => (await readDossiers()).map(({ version, body, source }) => ({ version, body, source }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('GET /admin/dossier', () => {
  it('has one section for each viewer and one for the household', async () => {
    const page = await household([alex, sam]);
    const html = await page.get();

    expect(sections(html)).toEqual(['viewer-alex', 'viewer-sam', 'shared']);
    expect(html).toContain('<h2>Alex and Sam</h2>');
    expect(html).toContain('Version 1 · draft');
    expect(html).toContain('<a href="/dossier">Dossier</a>');
  });

  it('has one section for one viewer', async () => {
    expect(sections(await (await household([alex])).get())).toEqual(['viewer-alex']);
  });

  it('says which subject has no draft', async () => {
    const config = configSchema.parse({ viewers: [alex], region: 'GB' });
    await ensureViewers(config);
    const response = await signedInApp({ token, config }).request(`/dossier`);

    expect(await response.text()).toContain('No draft yet');
  });
});

describe('POST /admin/dossier', () => {
  it('appends a manual version and shows it escaped', async () => {
    const page = await household([alex]);
    const response = await page.post({ body: 'No <script>alert(1)</script>\r\nMore', note: '  Hard\nnoes ' });

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('dossier#viewer-alex');
    expect(await stored()).toMatchObject([
      { version: 2, source: 'manual', body: 'No <script>alert(1)</script>\nMore' },
      { version: 1, source: 'draft' },
    ]);
    const html = await page.get();
    expect(html).toContain('No &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('· Hard noes');
  });

  it('takes an edit with no note', async () => {
    const page = await household([alex]);
    const body = new URLSearchParams({ viewer: 'alex', base: '1', body: 'Changed' });
    const response = await page.app.request(`/dossier`, { method: 'POST', body });

    expect(response.status).toBe(303);
    expect((await readDossiers())[0]).toMatchObject({ version: 2, note: '' });
  });

  it('escapes a note', async () => {
    const page = await household([alex]);
    await page.post({ body: 'Changed', note: '"><script>' });

    expect(await page.get()).not.toContain('<script>');
  });

  it('saves the shared dossier', async () => {
    const page = await household([alex, sam]);
    const response = await page.post({ viewer: '', body: 'Together' });

    expect(response.headers.get('location')).toBe('dossier#shared');
    expect((await readDossiers()).filter(({ viewerId }) => viewerId === null).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('keeps both of two edits made from one version, and says so to the later', async () => {
    const page = await household([alex]);
    const responses = await Promise.all([page.post({ body: 'First' }), page.post({ body: 'Second' })]);

    expect(responses.map(({ status }) => status)).toEqual([303, 303]);
    expect((await stored()).map(({ body }) => body).slice(0, 2).sort()).toEqual(['First', 'Second']);
    const locations = responses.map((response) => response.headers.get('location'));
    expect(locations).toContain('dossier?viewer=alex&missed=2#viewer-alex');
    expect(await page.get('?viewer=alex&missed=2')).toContain('Version 2 was saved while you were editing');
  });

  it('writes nothing for an unchanged body, so that it cannot undo a later save', async () => {
    const page = await household([alex]);
    const [draft] = await stored();
    await page.post({ body: 'Corrected' });
    const response = await page.post({ body: draft!.body });

    expect(response.status).toBe(303);
    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('writes one version for a double tap on Save, and blames nobody', async () => {
    const page = await household([alex]);
    const responses = await Promise.all([page.post({ body: 'Changed' }), page.post({ body: 'Changed' })]);

    expect(responses.map((response) => response.headers.get('location'))).toEqual(Array(2).fill('dossier#viewer-alex'));
    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('sees no edit in a curator text that only its line ends and outer space tell apart', async () => {
    const page = await household([alex]);
    const [{ viewerId }] = (await readDossiers()) as [Awaited<ReturnType<typeof readDossiers>>[number]];
    // A curator version names its run and says what changed
    const at = new Date();
    const [run] = await db
      .insert(curatorRuns)
      .values({ startedAt: at, finishedAt: at, status: 'succeeded', raw: '' })
      .returning();
    const body = '\nOne\r\nTwo\n';
    await addDossierVersion({ viewerId, body, note: 'Revised.', source: 'curator', curatorRunId: run!.id });
    await page.post({ base: '2', body: 'One\r\nTwo\r\n' });

    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('counts a line end once and an emoji twice, as a textarea does', async () => {
    const page = await household([alex]);
    const lines = (count: number) => `${'😀'.repeat(params.dossier_max_chars / 2 - count)}${'\r\nx'.repeat(count)}`;

    expect((await page.post({ body: lines(100) })).status).toBe(303);
    expect((await stored())[0]!.body).toHaveLength(params.dossier_max_chars);
    expect((await page.post({ body: `${lines(100)}x` })).status).toBe(400);
  });

  it.each([
    ['empty', ' \r\n '],
    ['over the cap', 'x'.repeat(params.dossier_max_chars + 1)],
  ])('refuses a body that is %s and keeps the text on the page', async (_, body) => {
    const page = await household([alex]);
    const response = await page.post({ body });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Not saved');
    expect(await stored()).toHaveLength(1);
  });

  it.each([
    ['an unknown viewer', { viewer: 'kim' }],
    ['a shared dossier with one viewer', { viewer: '' }],
    ['a version that does not exist', { base: '7' }],
    ['a note over the cap', { note: 'x'.repeat(params.dossier_note_max_chars + 1) }],
  ])('refuses %s', async (_, fields) => {
    const page = await household([alex]);
    const response = await page.post({ body: 'Changed', ...fields });

    expect(response.status).toBe(400);
    expect(await stored()).toHaveLength(1);
  });
});

describe('household notes and the refresh button', () => {
  it('saves notes alone, and leaves a text the form did not change as it is now', async () => {
    const page = await household([alex]);
    const [{ viewerId }] = (await readDossiers()) as [Awaited<ReturnType<typeof readDossiers>>[number]];
    await addDossierVersion({ viewerId, body: 'Written meanwhile', note: '', source: 'manual' });
    const response = await page.post({ body: `Draft for ${viewerId}`, notes: ' Only together\r\n' });

    expect(response.status).toBe(303);
    expect((await readDossiers())[0]).toMatchObject({ version: 3, body: 'Written meanwhile', householdNotes: 'Only together' });
    expect(await page.get()).toContain('Only together');
  });

  it('keeps the notes when only the text is edited, also from a page without the field', async () => {
    const page = await household([alex]);
    await page.post({ body: 'First', notes: 'Only together' });
    await page.post({ base: '2', body: 'Second' });

    expect((await readDossiers())[0]).toMatchObject({ version: 3, body: 'Second', householdNotes: 'Only together' });
  });

  it('refuses notes over the cap and keeps them on the page', async () => {
    const page = await household([alex]);
    const response = await page.post({ body: 'Changed', notes: 'x'.repeat(params.dossier_notes_max_chars + 1) });

    expect(response.status).toBe(400);
    expect(await stored()).toHaveLength(1);
  });

  const ask = (page: Awaited<ReturnType<typeof household>>) =>
    page.app.request('/dossier/refresh', { method: 'POST', body: new URLSearchParams({ viewer: 'alex' }) });

  it('says that the refresh is off, and asks for nothing', async () => {
    const page = await household([alex]);
    expect(await page.get()).toContain('<button disabled="">Refresh is switched off</button>');
    expect((await ask(page)).status).toBe(303);
    expect(await db.select().from(jobRequests)).toEqual([]);
  });

  it('stores one request for two taps when on, and says that it waits', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'a-key');
    const page = await household([alex], { dossierRefresh: { enabled: true } });
    expect(await page.get()).toContain('<button>Ask for a refresh from all the answers</button>');

    expect((await ask(page)).headers.get('location')).toBe('../dossier#viewer-alex');
    await ask(page);

    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: 'dossier-refresh', argument: 'alex' }]);
    expect(await page.get()).toContain('A refresh is asked for');
    vi.unstubAllEnvs();
  });
});
