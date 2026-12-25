import type { PropsWithChildren } from 'hono/jsx';

/** The notices TMDB and IMDb ask for wherever their data is shown (SPEC §10.9). */
export const Footer = () => (
  <footer>
    <p>
      <small>This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</small>
      <br />
      <small>Information courtesy of IMDb (https://www.imdb.com). Used with permission.</small>
    </p>
  </footer>
);

/** The pages with a session (SPEC §8.3). The household ones are linked for the admin alone. */
export const Layout = ({ title, labelled, admin, children }: PropsWithChildren<{ title: string; labelled: boolean; admin: boolean }>) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      {/* No address leaves for a poster host, and a form of this site still says where it is from */}
      <meta name="referrer" content="same-origin" />
      <title>{title}</title>
    </head>
    <body>
      <nav>
        <a href="/">{title}</a>
        {' · '}
        {admin && (
          <>
            <a href="/rows">Rows</a>
            {' · '}
            <a href="/people">People</a>
            {' · '}
            <a href="/stats">Stats</a>
            {' · '}
            {labelled && (
              <>
                <a href="/label">Label</a>
                {' · '}
              </>
            )}
            <a href="/accounts">Accounts</a>
            {' · '}
          </>
        )}
        <a href="/dossier">Dossier</a>
        {' · '}
        <a href="/dismiss">Dismiss</a>
      </nav>
      <main>{children}</main>
      <Footer />
    </body>
  </html>
);
