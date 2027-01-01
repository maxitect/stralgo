import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { saveChoice } from '../db/ai-settings.js';
import { addDossierVersion, readDossiers } from '../db/dossiers.js';
import { curatorRuns, jobRequests, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { dossierPageSchema, dossierSavedSchema } from './schema/dossier.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

/** Configures the viewers and gives each subject a draft. */
async function household(configured: (typeof alex)[], settings: object = {}) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', ...settings });
  await ensureViewers(db, config);
  const ids: (number | null)[] = (await db.select().from(viewers)).map(({ id }) => id);
  for (const viewerId of configured.length > 1 ? [...ids, null] : ids) {
    await addDossierVersion(db, { viewerId, body: `Draft for ${viewerId ?? 'all'}`, note: 'Drafted', source: 'draft' });
  }
  const app = signedInApp({ token, config });
  const send = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return {
    get: async () => {
      const response = await app.request('/api/dossier');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('same-origin');
      const text = await response.text();
      expect(text).not.toContain(token);
      return dossierPageSchema.parse(JSON.parse(text));
    },
    post: (fields: object) => send('/api/dossier', { viewer: 'alex', base: 1, note: '', ...fields }),
    send,
    app,
  };
}

const subjects = ({ subjects }: ReturnType<typeof dossierPageSchema.parse>) => subjects.map(({ slug }) => slug);
const missed = async (response: Response) => dossierSavedSchema.parse(await response.json()).missed;
const stored = async () => (await readDossiers(db)).map(({ version, body, source }) => ({ version, body, source }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('GET /api/dossier', () => {
  it('has one subject for each viewer and one for the household', async () => {
    const page = await household([alex, sam]);
    const found = await page.get();

    expect(subjects(found)).toEqual(['alex', 'sam', '']);
    expect(found.subjects[2]!.name).toBe('Alex and Sam');
    expect(found.subjects[0]!.versions).toMatchObject([{ version: 1, source: 'draft', note: 'Drafted' }]);
    expect((await page.app.request('/dossier')).status).toBe(200);
  });

  it('has one subject for one viewer', async () => {
    expect(subjects(await (await household([alex])).get())).toEqual(['alex']);
  });

  it('has a subject with no draft', async () => {
    const config = configSchema.parse({ viewers: [alex], region: 'GB' });
    await ensureViewers(db, config);
    const response = await signedInApp({ token, config }).request('/api/dossier');

    expect(dossierPageSchema.parse(await response.json()).subjects).toMatchObject([{ slug: 'alex', versions: [] }]);
  });
});

describe('POST /api/dossier', () => {
  it('appends a manual version, with its line ends and note tidied', async () => {
    const page = await household([alex]);
    const response = await page.post({ body: 'No <script>alert(1)</script>\r\nMore', note: '  Hard\nnoes ' });

    expect(response.status).toBe(200);
    expect(await missed(response)).toBeNull();
    expect(await stored()).toMatchObject([
      { version: 2, source: 'manual', body: 'No <script>alert(1)</script>\nMore' },
      { version: 1, source: 'draft' },
    ]);
    expect((await page.get()).subjects[0]!.versions[0]!.note).toBe('Hard noes');
  });

  it('takes an edit with no note', async () => {
    const page = await household([alex]);
    const response = await page.send('/api/dossier', { viewer: 'alex', base: 1, body: 'Changed' });

    expect(response.status).toBe(200);
    expect((await readDossiers(db))[0]).toMatchObject({ version: 2, note: '' });
  });

  it('saves the shared dossier', async () => {
    const page = await household([alex, sam]);

    expect((await page.post({ viewer: '', body: 'Together' })).status).toBe(200);
    expect((await readDossiers(db)).filter(({ viewerId }) => viewerId === null).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('keeps both of two edits made from one version, and says so to the later', async () => {
    const page = await household([alex]);
    const responses = await Promise.all([page.post({ body: 'First' }), page.post({ body: 'Second' })]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect((await stored()).map(({ body }) => body).slice(0, 2).sort()).toEqual(['First', 'Second']);
    const told = await Promise.all(responses.map(missed));
    expect(told.sort()).toEqual([2, null]);
  });

  it('writes nothing for an unchanged body, so that it cannot undo a later save', async () => {
    const page = await household([alex]);
    const [draft] = await stored();
    await page.post({ body: 'Corrected' });
    const response = await page.post({ body: draft!.body });

    expect(response.status).toBe(200);
    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('writes one version for a double tap on Save, and blames nobody', async () => {
    const page = await household([alex]);
    const responses = await Promise.all([page.post({ body: 'Changed' }), page.post({ body: 'Changed' })]);

    expect(await Promise.all(responses.map(missed))).toEqual([null, null]);
    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('sees no edit in a curator text that only its line ends and outer space tell apart', async () => {
    const page = await household([alex]);
    const [{ viewerId }] = (await readDossiers(db)) as [Awaited<ReturnType<typeof readDossiers>>[number]];
    // A curator version names its run and says what changed
    const at = new Date();
    const [run] = await db
      .insert(curatorRuns)
      .values({ startedAt: at, finishedAt: at, status: 'succeeded', raw: '' })
      .returning();
    const body = '\nOne\r\nTwo\n';
    await addDossierVersion(db, { viewerId, body, note: 'Revised.', source: 'curator', curatorRunId: run!.id });
    await page.post({ base: 2, body: 'One\r\nTwo\r\n' });

    expect((await stored()).map(({ version }) => version)).toEqual([2, 1]);
  });

  it('counts a line end once and an emoji twice, as a textarea does', async () => {
    const page = await household([alex]);
    const lines = (count: number) => `${'😀'.repeat(params.dossier_max_chars / 2 - count)}${'\r\nx'.repeat(count)}`;

    expect((await page.post({ body: lines(100) })).status).toBe(200);
    expect((await stored())[0]!.body).toHaveLength(params.dossier_max_chars);
    expect((await page.post({ body: `${lines(100)}x` })).status).toBe(400);
  });

  it.each([
    ['empty', ' \r\n '],
    ['over the cap', 'x'.repeat(params.dossier_max_chars + 1)],
  ])('refuses a body that is %s, and says so', async (_, body) => {
    const page = await household([alex]);
    const response = await page.post({ body });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('Not saved') });
    expect(await stored()).toHaveLength(1);
  });

  it.each([
    ['an unknown viewer', { viewer: 'kim' }],
    ['a shared dossier with one viewer', { viewer: '' }],
    ['a version that does not exist', { base: 7 }],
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
    const [{ viewerId }] = (await readDossiers(db)) as [Awaited<ReturnType<typeof readDossiers>>[number]];
    await addDossierVersion(db, { viewerId, body: 'Written meanwhile', note: '', source: 'manual' });
    const response = await page.post({ body: `Draft for ${viewerId}`, notes: ' Only together\r\n' });

    expect(response.status).toBe(200);
    expect((await readDossiers(db))[0]).toMatchObject({ version: 3, body: 'Written meanwhile', householdNotes: 'Only together' });
    expect((await page.get()).subjects[0]!.versions[0]!.notes).toBe('Only together');
  });

  it('keeps the notes when only the text is edited, also when none are sent', async () => {
    const page = await household([alex]);
    await page.post({ body: 'First', notes: 'Only together' });
    await page.post({ base: 2, body: 'Second' });

    expect((await readDossiers(db))[0]).toMatchObject({ version: 3, body: 'Second', householdNotes: 'Only together' });
  });

  it('refuses notes over the cap', async () => {
    const page = await household([alex]);
    const response = await page.post({ body: 'Changed', notes: 'x'.repeat(params.dossier_notes_max_chars + 1) });

    expect(response.status).toBe(400);
    expect(await stored()).toHaveLength(1);
  });

  const ask = (page: Awaited<ReturnType<typeof household>>) => page.send('/api/dossier/refresh', { viewer: 'alex' });

  it('says that the refresh is off, and asks for nothing', async () => {
    const page = await household([alex]);
    expect((await page.get()).refresh).toBe('off');
    expect((await ask(page)).status).toBe(204);
    expect(await db.select().from(jobRequests)).toEqual([]);
  });

  it('stores one request for two taps when on, and says that it waits', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'a-key');
    const page = await household([alex], { dossierRefresh: { enabled: true } });
    expect(await page.get()).toMatchObject({ refresh: 'on', subjects: [{ waiting: false, askedToday: false, last: null }] });

    expect((await ask(page)).status).toBe(204);
    await ask(page);

    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: 'dossier-refresh', argument: 'alex' }]);
    expect((await page.get()).subjects[0]!.waiting).toBe(true);
    vi.unstubAllEnvs();
  });

  it('leaves the request to the script on the server once that is chosen in the app', async () => {
    const page = await household([alex]);
    await saveChoice(db, { feature: 'dossier_refresh', enabled: true, provider: 'host' });
    expect((await ask(page)).status).toBe(204);
    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: 'dossier-refresh:ask', argument: 'alex' }]);
    expect((await page.get()).subjects[0]!.waiting).toBe(true);
  });
});
