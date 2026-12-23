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

/** Links are relative, so that no page holds the token (SPEC §10.5). */
export const Layout = ({ title, labelled, children }: PropsWithChildren<{ title: string; labelled: boolean }>) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      {/* A poster host must never see the page's address, which holds the token */}
      <meta name="referrer" content="no-referrer" />
      <title>{title}</title>
    </head>
    <body>
      <nav>
        <a href="./">{title}</a>
        {' · '}
        <a href="rows">Rows</a>
        {' · '}
        <a href="people">People</a>
        {' · '}
        <a href="stats">Stats</a>
        {labelled && (
          <>
            {' · '}
            <a href="label">Label</a>
          </>
        )}
        {' · '}
        <a href="dossier">Dossier</a>
        {' · '}
        <a href="dismiss">Dismiss</a>
      </nav>
      <main>{children}</main>
      <Footer />
    </body>
  </html>
);
