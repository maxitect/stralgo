import tmdb from '../assets/tmdb.svg';

/** The notices TMDB and IMDb ask for, in the words they give, and TMDB's logo (SPEC §10.9). */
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
  </>
);
