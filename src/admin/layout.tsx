import type { PropsWithChildren } from 'hono/jsx';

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
        {labelled && (
          <>
            {' · '}
            <a href="label">Label</a>
          </>
        )}
        {' · '}
        <a href="dossier">Dossier</a>
      </nav>
      <main>{children}</main>
    </body>
  </html>
);
