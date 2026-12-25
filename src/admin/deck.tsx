import { readFileSync } from 'node:fs';
import { raw } from 'hono/html';
import type { Child, PropsWithChildren } from 'hono/jsx';
import { Footer } from './layout.js';

// Inline, so that a page is one request. The build copies the files beside this one (Dockerfile)
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const core = read('./deck.client.js');

export const rateScript = read('./rate.client.js');
export const tastesScript = read('./tastes.client.js');

const style = `
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html { touch-action: manipulation; }
  body { font: 16px/1.3 system-ui, sans-serif; margin: 0 auto; max-width: 30rem; height: 100vh; height: 100dvh;
    display: flex; flex-direction: column; gap: 8px; padding: 8px 12px calc(8px + env(safe-area-inset-bottom));
    overflow: hidden; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }
  footer { font-size: .7rem; line-height: 1.2; text-align: center; opacity: .6; }
  footer p { margin: 0; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  h1 { font-size: 1.1rem; margin: 0; }
  #count { font-weight: 600; white-space: nowrap; }
  button, select { font: inherit; color: inherit; background: none; border: 2px solid #8888; border-radius: 10px; }
  nav { display: flex; gap: 6px; }
  nav button { flex: 1; min-height: 40px; padding: 0 4px; }
  nav a { align-self: center; font-size: .9rem; color: inherit; }
  nav button[aria-pressed=true] { background: #1a6fd4; border-color: #1a6fd4; color: #fff; }
  main { flex: 1; min-height: 0; display: flex; flex-direction: column; position: relative; text-align: center; }
  #poster { flex: 1; min-height: 0; position: relative; }
  #poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  #name { font-size: 1.1rem; margin: 6px 0 0; }
  #name, #meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #meta { margin: 0; opacity: .75; font-size: .9rem; }
  #status { position: absolute; top: 0; left: 0; right: 0; background: #8a1c1c; color: #fff; border-radius: 10px;
    padding: 8px; z-index: 1; }
  #status button { border-color: #fff; min-height: 36px; padding: 0 12px; margin-left: 8px; }
  #answers button { min-height: 62px; width: 100%; padding: 4px; line-height: 1.2; }
  #answers small { display: block; font-size: .7rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; opacity: .8; }
  #answers { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  #answers .favourite { grid-column: 1 / -1; min-height: 48px; border-color: #c89200; margin-bottom: 14px; }
  .yes { background: #1d7a3a33 !important; border-color: #1d7a3a !important; }
  .no { background: #a3262633 !important; border-color: #a32626 !important; }
  #answers .quiet { min-height: 48px; }
  button:active:enabled { filter: brightness(1.5); }
  button:disabled { opacity: .25; }
  .sheet { position: fixed; inset: 0; background: Canvas; overflow-y: auto; padding: 12px; z-index: 2; }
  .sheet button { min-height: 44px; width: 100%; }
  .sheet ul { list-style: none; padding: 0; }
  .sheet li { border-top: 1px solid #8886; padding: 8px 0; display: flex; gap: 8px; align-items: center; }
  .sheet li span { flex: 1; min-width: 0; }
  .sheet select { min-height: 44px; max-width: 55%; }
`;

export const Answer = ({ value, small, label, tone }: { value: string; small?: string; label: string; tone?: string }) => (
  <button type="button" data-answer={value} class={tone}>
    {small && (
      <>
        <small>{small}</small>{' '}
      </>
    )}
    {label}
  </button>
);

export type Initial = { slug: string; now: number; answered: number; questions: unknown[] };

type Props = PropsWithChildren<{
  title: string;
  heading: string;
  initial: Initial;
  /** The tabs, the first shown first. */
  lists: readonly { id: string; label: string }[];
  /** The page's own script, run after the shared one. */
  script: string;
  extraStyle?: string;
  extraNav?: Child;
  sheets?: Child;
}>;

/** A page that asks one viewer about one card at a time (SPEC §8.3). `children` are the answer buttons. */
export function DeckPage({ title, heading, initial, lists, script, extraStyle = '', extraNav, sheets, children }: Props) {
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          {/* No address leaves for a poster host, and a request of this site still says where it is from */}
          <meta name="referrer" content="same-origin" />
          <meta name="color-scheme" content="light dark" />
          <title>{title}</title>
          <style>{raw(style + extraStyle)}</style>
        </head>
        <body>
          <header>
            <h1>{heading}</h1>
            <span id="count">{initial.answered} answered</span>
          </header>
          <nav>
            {lists.map(({ id, label }, index) => (
              <button type="button" data-list={id} aria-pressed={index === 0 ? 'true' : 'false'}>
                {label}
              </button>
            ))}
            {extraNav}
            <button type="button" id="open-history">
              My answers
            </button>
            <a href="/">Home</a>
          </nav>
          <main>
            <div id="status" role="alert" hidden />
            <div id="poster" />
            <h2 id="name">Loading…</h2>
            <p id="meta">&nbsp;</p>
          </main>
          <div id="answers">
            {children}
            <button type="button" class="quiet" id="undo" disabled>
              Undo
            </button>
          </div>
          <div id="history" class="sheet" hidden>
            <button type="button" id="close-history">
              Back to the questions
            </button>
            <ul />
          </div>
          {sheets}
          <Footer />
          <script type="application/json" id="initial">
            {raw(JSON.stringify(initial).replaceAll('<', '\\u003c'))}
          </script>
          <script>{raw(`${core}\n${script}`)}</script>
        </body>
      </html>
    </>
  );
}
