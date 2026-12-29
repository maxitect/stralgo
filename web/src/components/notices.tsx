import tmdb from '../assets/tmdb.svg';

/** The notices TMDB, IMDb and Trakt ask for, in the words they give, TMDB's logo, and what Wikipedia's licence asks (SPEC §10.9). */
export const Notices = () => (
  <>
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2>Films, series and people</h2>
      <img src={tmdb} alt="TMDB" width={273} height={36} className="h-auto w-40" />
      <p>This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
    </section>
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2>Ratings</h2>
      <p>Information courtesy of IMDb (https://www.imdb.com). Used with permission.</p>
    </section>
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2>What was watched elsewhere</h2>
      <p>stralgo uses Trakt but is not endorsed or certified by Trakt.</p>
    </section>
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2>Narrower genres</h2>
      <p>
        From <a href="https://www.wikidata.org" rel="noreferrer" target="_blank">Wikidata</a>, under{' '}
        <a href="https://creativecommons.org/publicdomain/zero/1.0/" rel="noreferrer" target="_blank">CC0</a>, and from the categories of the articles on{' '}
        <a href="https://en.wikipedia.org" rel="noreferrer" target="_blank">Wikipedia</a>, by its contributors, under{' '}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noreferrer" target="_blank">CC BY-SA 4.0</a>. Most are left out.
      </p>
    </section>
  </>
);
