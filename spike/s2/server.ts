// Spike S2 (T004): throwaway addon, removed once SPEC §11 D9 and D10 are decided.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

type Title = readonly [id: string, name: string, year: string];

const films: readonly Title[] = [
  ['tt0111161', 'The Shawshank Redemption', '1994'],
  ['tt0068646', 'The Godfather', '1972'],
  ['tt0468569', 'The Dark Knight', '2008'],
  ['tt0071562', 'The Godfather Part II', '1974'],
  ['tt0050083', '12 Angry Men', '1957'],
  ['tt0108052', "Schindler's List", '1994'],
  ['tt0167260', 'The Lord of the Rings: The Return of the King', '2003'],
  ['tt0110912', 'Pulp Fiction', '1994'],
  ['tt0120737', 'The Lord of the Rings: The Fellowship of the Ring', '2001'],
  ['tt0060196', 'The Good, the Bad and the Ugly', '1967'],
  ['tt0109830', 'Forrest Gump', '1994'],
  ['tt0137523', 'Fight Club', '1999'],
  ['tt0167261', 'The Lord of the Rings: The Two Towers', '2002'],
  ['tt1375666', 'Inception', '2010'],
  ['tt0080684', 'Star Wars: Episode V - The Empire Strikes Back', '1980'],
  ['tt0133093', 'The Matrix', '1999'],
  ['tt0099685', 'GoodFellas', '1990'],
  ['tt0073486', "One Flew Over the Cuckoo's Nest", '1975'],
  ['tt0816692', 'Interstellar', '2014'],
  ['tt0047478', 'Seven Samurai', '1956'],
  ['tt0102926', 'The Silence of the Lambs', '1991'],
  ['tt0114369', 'Seven', '1995'],
  ['tt0076759', 'Star Wars: Episode IV - A New Hope', '1977'],
  ['tt0120815', 'Saving Private Ryan', '1998'],
  ['tt0317248', 'City of God', '2004'],
  ['tt0118799', 'Life Is Beautiful', '1997'],
  ['tt0120689', 'The Green Mile', '1999'],
  ['tt0103064', 'Terminator 2: Judgment Day', '1991'],
  ['tt0088763', 'Back to the Future', '1985'],
  ['tt0245429', 'Spirited Away', '2003'],
];

const series: readonly Title[] = [
  ['tt0903747', 'Breaking Bad', '2008–2013'],
  ['tt0795176', 'Planet Earth', '2006'],
  ['tt0306414', 'The Wire', '2002–2008'],
  ['tt0141842', 'The Sopranos', '1999–2007'],
  ['tt7366338', 'Chernobyl', '2019'],
  ['tt0185906', 'Band of Brothers', '2001'],
  ['tt5491994', 'Planet Earth II', '2016'],
  ['tt0944947', 'Game of Thrones', '2011–2019'],
  ['tt0417299', 'Avatar: The Last Airbender', '2005–2008'],
  ['tt2395695', 'Cosmos: A Spacetime Odyssey', '2014'],
  ['tt0098904', 'Seinfeld', '1989–1998'],
  ['tt1475582', 'Sherlock', '2010–2017'],
  ['tt2861424', 'Rick and Morty', '2013–'],
  ['tt0303461', 'Firefly', '2002–2003'],
  ['tt0386676', 'The Office', '2005–2013'],
  ['tt1856010', 'House of Cards', '2013–2018'],
  ['tt0052520', 'The Twilight Zone', '1959–1964'],
  ['tt2560140', 'Attack on Titan', '2013–2023'],
  ['tt4574334', 'Stranger Things', '2016–2025'],
  ['tt0475784', 'Westworld', '2016–2022'],
  ['tt2442560', 'Peaky Blinders', '2013–2022'],
  ['tt1520211', 'The Walking Dead', '2010–2022'],
  ['tt0773262', 'Dexter', '2006–2013'],
  ['tt2085059', 'Black Mirror', '2011–'],
  ['tt5753856', 'Dark', '2017–2020'],
  ['tt3032476', 'Better Call Saul', '2015–2022'],
  ['tt0412142', 'House', '2004–2012'],
  ['tt0108778', 'Friends', '1994–2004'],
  ['tt1190634', 'The Boys', '2019–2026'],
  ['tt7660850', 'Succession', '2018–2023'],
];

const token = process.env.SPIKE_TOKEN ?? '';
if (!/^[0-9a-f]{64}$/i.test(token)) throw new Error('SPIKE_TOKEN must be 64 hex characters');
const port = Number(process.env.PORT ?? 8080);
// Moves the first title to the end n times, to time how long clients take to show a change
const rotate = Number(process.env.SPIKE_ROTATE ?? 0);

const metas = (type: 'movie' | 'series', titles: readonly Title[]) =>
  titles.map(([id, name, releaseInfo]) => ({
    id,
    type,
    name,
    releaseInfo,
    poster: `https://images.metahub.space/poster/medium/${id}/img`,
    description: `Stralgo spike reason for ${name}. If you can read this, note where.`,
  }));

const filmMetas = metas('movie', films);
const seriesMetas = metas('series', series);

const catalogs = [
  { type: 'movie', id: 'spike-movies', name: 'Spike Movies', metas: filmMetas },
  { type: 'series', id: 'spike-series', name: 'Spike Series', metas: seriesMetas },
  {
    type: 'movie',
    id: 'spike-mixed',
    name: 'Spike Mixed',
    metas: filmMetas.flatMap((film, i) => [film, ...seriesMetas.slice(i, i + 1)]).slice(0, 30),
  },
];

const manifest = {
  id: 'community.stralgo.spike',
  version: '0.0.1',
  name: 'Stralgo spike',
  description: 'Temporary test rows',
  resources: ['catalog'],
  types: ['movie', 'series'],
  catalogs: catalogs.map(({ type, id, name }) => ({ type, id, name })),
};

const addon = new Hono()
  .use(async (c, next) => {
    await next();
    if (c.res.ok) {
      // SPEC §8.1
      c.header('Cache-Control', 'max-age=900, stale-while-revalidate=3600, stale-if-error=86400');
      c.header('Access-Control-Allow-Origin', '*');
    }
  })
  .get('/manifest.json', (c) => c.json(manifest))
  .get('/catalog/:type/:file{[a-z-]+\\.json}', (c) => {
    const { type, file } = c.req.param();
    const catalog = catalogs.find((x) => x.type === type && `${x.id}.json` === file);
    if (!catalog) return c.body(null, 404);
    const shift = rotate % catalog.metas.length;
    return c.json({ metas: [...catalog.metas.slice(shift), ...catalog.metas.slice(0, shift)] });
  });

const app = new Hono().route(`/${token}`, addon).notFound((c) => c.body(null, 404));

const server = serve({ fetch: app.fetch, port }, (info) => console.log(`Listening on port ${info.port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
