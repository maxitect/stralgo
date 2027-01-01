import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { PICKED_ROW } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import { servedType } from '../db/home-rows.js';
import { addPick } from '../db/picks.js';
import { readTvTitle, wellKnownFilm } from '../db/tv-titles.js';
import { hasCertificate, listTvs, readTv, removeTv, renameTv, saveTv, setOpensTitles } from '../db/tvs.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { isHomeAddress } from '../sources/home-network.js';
import { connectTv, reachTv, TvError, type TvTitle, wakeTv } from '../sources/webos.js';
import type { errorSchema } from './schema/accounts.js';
import {
  type openedSchema,
  openSchema,
  type pairingSchema,
  pairSchema,
  renameSchema,
  sawSchema,
  type triedSchema,
  tvSchema,
  type tvsSchema,
} from './schema/tv.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';

type Pairing = z.infer<typeof pairingSchema>['state'];
type Launched = Pick<z.infer<typeof triedSchema>, 'state' | 'app' | 'said'>;
type StoredTv = NonNullable<Awaited<ReturnType<typeof readTv>>>;

const REACH_MS = params.tv_reach_seconds * 1000;

/** Counts what each account did lately. Says whether one more is allowed, and counts it. */
function limiter(most: number) {
  const done = new Map<string, number[]>();
  return (userId: string) => {
    const since = Date.now() - params.tv_limit_minutes * 60_000;
    const lately = (done.get(userId) ?? []).filter((at) => at > since);
    if (lately.length >= most) return false;
    done.set(userId, [...lately, Date.now()]);
    return true;
  };
}

/** Wakes a TV and opens Stremio there, at the title unless it is known that only the app opens. */
async function launch(tv: StoredTv, title: TvTitle | undefined): Promise<Launched> {
  const { key } = tv;
  if (!key) return { state: 'unpaired' };
  // The TV's own words, for the admin. The key has no place in them
  const words = (error: TvError) => error.said?.replaceAll(key, '…').slice(0, 200);
  let connection: Awaited<ReturnType<typeof connectTv>> | undefined;
  try {
    const until = Date.now() + params.tv_open_seconds * 1000;
    await wakeTv(tv);
    connection = await connectTv({ ...tv, key }, { until, tryMs: REACH_MS });
    const app = await connection.findStremio();
    if (!app) return { state: 'missing', said: 'Stremio is not in its list of apps' };
    let said: string | undefined;
    if (title) {
      try {
        await connection.launch(app, title);
        return { state: 'title', app };
      } catch (error) {
        if (!(error instanceof TvError) || error.reason !== 'refused') throw error;
        said = words(error);
      }
    }
    await connection.launch(app);
    return { state: 'app', app, said };
  } catch (error) {
    if (!(error instanceof TvError)) throw error;
    return { state: error.reason === 'refused' ? 'missing' : error.reason, said: words(error) };
  } finally {
    connection?.close();
  }
}

/** Opening a title on a TV of the household (SPEC §8.3), under `/api/tv`. The one place a request calls a TV. */
export function tvApi() {
  const mayOpen = limiter(params.tv_opens);
  const mayPair = limiter(params.tv_pairings);
  /** The one pairing under way, or how it ended, for the session that began it. */
  let pairing: { sessionId: string; state: Pairing } | undefined;
  /** The TVs something is being opened on. */
  const busy = new Set<number>();

  const refuse = (c: Context, error: string, status: 400 | 403 | 409 | 429) =>
    c.json({ error } satisfies z.infer<typeof errorSchema>, status);
  const tooMany = (c: Context) => refuse(c, 'That was a lot in a short time. Wait a few minutes and try again.', 429);
  const inUse = (c: Context) => refuse(c, 'Something is being opened on that TV. Try again in a moment.', 409);

  /** One at a time on each TV. */
  const alone = async (tv: StoredTv, title: TvTitle | undefined) => {
    busy.add(tv.id);
    try {
      return await launch(tv, title);
    } finally {
      busy.delete(tv.id);
    }
  };

  /** Reaches the address, and gives once the TV asks, or once it is known that nothing does. */
  async function pair(db: HouseholdDb, one: NonNullable<typeof pairing>, address: string, name: string): Promise<void> {
    // Nothing there, something else there and nobody answering take the same time, so that the page is no tool for
    // looking around the network
    const both = new Promise((resolve) => setTimeout(resolve, 2 * REACH_MS));
    let connection: Awaited<ReturnType<typeof reachTv>>;
    try {
      connection = await reachTv(address, REACH_MS, await hasCertificate(db, address));
    } catch {
      await both;
      one.state = 'unreached';
      return;
    }
    let asked = false;
    await new Promise<void>((shown) => {
      const finish = async () => {
        try {
          const key = await connection.pair(() => {
            asked = true;
            one.state = 'asking';
            shown();
          }, Date.now() + params.tv_pair_seconds * 1000);
          connection.keepUntil(Date.now() + 2 * REACH_MS);
          // Only what waking it needs
          const macs = await connection.macs().catch(() => ({ wiredMac: null, wifiMac: null }));
          await saveTv(db, name, { address, certificate: connection.certificate, key, ...macs });
          one.state = 'paired';
        } catch (error) {
          if (!(error instanceof TvError)) console.error(`Cannot store the TV: ${errorMessage(error)}`);
          if (error instanceof TvError && error.reason === 'refused') one.state = 'refused';
          else if (asked) one.state = 'unanswered';
          else {
            await both;
            one.state = 'unreached';
          }
        } finally {
          connection.close();
          shown();
        }
      };
      void finish();
    });
  }

  return new Hono<AccessEnv>()
    // The server calls into the home it stands in, which is the first household's. Another has no TV here to name
    .use(async (c, next) => {
      if (c.req.method === 'POST' && c.var.db.household !== FIRST_HOUSEHOLD) return refuse(c, 'TVs cannot be paired on this server.', 403);
      await next();
    })
    .get('/', async (c) => {
      const { isAdmin } = c.var.principal;
      const found = await listTvs(c.var.db);
      return c.json({
        offered: c.var.db.household === FIRST_HOUSEHOLD,
        tvs: found.map(({ id, name, ...rest }) => ({ id, name, ...(isAdmin && rest) })),
      } satisfies z.infer<typeof tvsSchema>);
    })
    .post('/pair', async (c) => {
      const parsed = pairSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return refuse(c, 'Give the TV a name of up to 60 characters, and its address.', 400);
      const { address, name } = parsed.data;
      if (!isHomeAddress(address)) {
        return refuse(c, 'That is no address of a TV in a home network. It is four numbers, such as 192.168.1.20.', 400);
      }
      const { userId, sessionId } = c.var.principal;
      if (pairing?.state === 'asking') return refuse(c, 'A TV is being paired. Answer it, or wait a minute.', 409);
      if (!mayPair(userId)) return tooMany(c);
      const one = { sessionId, state: 'asking' as Pairing };
      pairing = one;
      await pair(c.var.db, one, address, name);
      return c.json({ state: one.state } satisfies z.infer<typeof pairingSchema>);
    })
    .post('/pair/check', (c) => {
      if (pairing?.sessionId !== c.var.principal.sessionId) return refuse(c, 'No TV is being paired. Start again.', 409);
      return c.json({ state: pairing.state } satisfies z.infer<typeof pairingSchema>);
    })
    .post('/rename', async (c) => {
      const parsed = renameSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return refuse(c, 'Give the TV a name of up to 60 characters.', 400);
      return c.body(null, (await renameTv(c.var.db, parsed.data.tv, parsed.data.name)) ? 204 : 404);
    })
    .post('/remove', async (c) => {
      const parsed = tvSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      await removeTv(c.var.db, parsed.data.tv);
      return c.body(null, 204);
    })
    .post('/try', async (c) => {
      const parsed = tvSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const tv = await readTv(c.var.db, parsed.data.tv);
      if (!tv) return c.body(null, 404);
      const film = await wellKnownFilm();
      if (!film) return refuse(c, 'There is no film to try it with yet. Run the first jobs.', 409);
      if (busy.has(tv.id)) return inUse(c);
      if (!mayPair(c.var.principal.userId)) return tooMany(c);
      const tried = await alone(tv, film);
      return c.json({ ...tried, title: film.name } satisfies z.infer<typeof triedSchema>);
    })
    .post('/saw', async (c) => {
      const parsed = sawSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      return c.body(null, (await setOpensTitles(c.var.db, parsed.data.tv, parsed.data.title)) ? 204 : 404);
    })
    .post('/open', async (c) => {
      const parsed = openSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { userId } = c.var.principal;
      const [tv, title] = await Promise.all([readTv(c.var.db, parsed.data.tv), readTvTitle(parsed.data.title)]);
      if (!tv || !title) return c.body(null, 404);
      if (busy.has(tv.id)) return inUse(c);
      if (!mayOpen(userId)) return tooMany(c);
      const { state } = await alone(tv, tv.opensTitles === false ? undefined : title);
      const sure = !!tv.opensTitles;
      // Stremio is open, and may show its home: there the title is the first thing (SPEC §8.3)
      let row: string | undefined;
      if ((state === 'app' || (state === 'title' && !sure)) && (await servedType(c.var.db, c.var.config, PICKED_ROW))) {
        await addPick(c.var.db, title.id, userId);
        row = c.var.config.rows.picked;
      }
      return c.json({ state, sure, row } satisfies z.infer<typeof openedSchema>);
    });
}
