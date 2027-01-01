import { expect, it } from 'vitest';
import { countPlayerEvent, playerEventDays } from './player-events.js';
import { playerEventCounts } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

it('counts the events of a day by kind, and gives the last days that had any, the latest first', async () => {
  for (const [day, action] of [
    ['2026-06-01', 'start'],
    ['2026-06-02', 'start'],
    ['2026-06-02', 'start'],
    ['2026-06-02', 'stop'],
    ['2026-06-15', 'pause'],
  ] as const) {
    await countPlayerEvent(db, { day, action });
  }
  expect(await playerEventDays(db, '2026-06-15', 14)).toEqual([
    { day: '2026-06-15', start: 0, pause: 1, stop: 0 },
    { day: '2026-06-02', start: 2, pause: 0, stop: 1 },
  ]);
});

it.each([
  [{ day: '2026-06-01', action: 'start', events: 0 } as const, '23514'],
  [{ day: '2026-06-01', action: 'stop', events: 1 } as const, '23505'],
])('rejects %j', async (row, code) => {
  await db.insert(playerEventCounts).values({ day: '2026-06-01', action: 'stop', events: 1 });
  await expect(db.insert(playerEventCounts).values(row)).rejects.toMatchObject({ cause: { code } });
});
