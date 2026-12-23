import type { PropsWithChildren } from 'hono/jsx';

/** Links are relative, so that no page holds the token (SPEC §10.5). */
export const Layout = ({ title, children }: PropsWithChildren<{ title: string }>) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
    </head>
    <body>
      <nav>
        <a href="./">{title}</a>
      </nav>
      <main>{children}</main>
    </body>
  </html>
);
