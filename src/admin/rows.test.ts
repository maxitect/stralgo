import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { recommendationItems, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
const app = createApp({ token, config });
const page = async () => {
  const response = await app.request(`/${token}/admin/rows`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  const html = await response.text();
  expect(html).not.toContain(token);
  return html;
};

const item = (rowId: string, rank: number, titleId: string) => ({
  rowId,
  rank,
  titleId,
  reason: `Reason ${titleId}`,
  score: 0.5,
  taste: 0.25,
  quality: 0.125,
  freshness: 0.05,
  intent: 0,
  curator: 0,
  people: 0.02,
  decay: -0.01,
});

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(config);
  await db
    .insert(titles)
    .values([1, 2, 3].map((n) => ({ imdbId: `tt990000${n}`, name: `Film ${n}`, type: 'movie' as const })));
});

describe('admin rows page', () => {
  it('says that there is no run yet', async () => {
    expect(await page()).toContain('No run yet');
  });

  it('shows each row of the latest run, in home-board order, with every component', async () => {
    const runs = await db
      .insert(recommendationRuns)
      .values([{ engine: 'hybrid', outcome: 'succeeded' }, { engine: 'hybrid', outcome: 'succeeded' }])
      .returning();
    await db.insert(recommendationItems).values([
      { ...item('for-alex-movie', 1, 'tt9900001'), runId: runs[0]!.id, reason: 'Old reason' },
      { ...item('because', 1, 'tt9900001'), runId: runs[1]!.id },
      { ...item('for-us-movie', 1, 'tt9900002'), runId: runs[1]!.id },
      { ...item('for-sam-movie', 1, 'tt9900003'), runId: runs[1]!.id },
    ]);
    const html = await page();
    expect([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1])).toEqual([
      'For Us: films',
      'For Sam: films',
      'Because You Watched',
    ]);
    for (const component of ['taste', 'quality', 'freshness', 'intent', 'curator', 'people', 'decay']) {
      expect(html).toContain(`<dt>${component}</dt>`);
    }
    expect(html).toContain('<strong>Film 2</strong> · score 0.500');
    expect(html).toContain('Reason tt9900002');
    expect(html).toContain('-0.010');
    const because = html.slice(html.indexOf('Because You Watched'));
    expect(because).toContain('similarity 0.500');
    expect(because).not.toContain('<dt>');
    expect(html).not.toContain('Old reason');
  });

  it('answers 404 with a wrong token', async () => {
    expect((await app.request(`/${'c'.repeat(64)}/admin/rows`)).status).toBe(404);
  });
});
