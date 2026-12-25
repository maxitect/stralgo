import { raw } from 'hono/html';
import type { PropsWithChildren } from 'hono/jsx';
import { MAX_PASSWORD, MIN_PASSWORD, USERNAME } from '../auth/limits.js';
import { Footer } from './layout.js';

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 24rem; padding: 0 12px; }
  label { display: block; margin: 12px 0; }
  input, button { box-sizing: border-box; width: 100%; min-height: 48px; font: inherit; }
  footer { font-size: .7rem; opacity: .6; }
  [role=alert] { border: 2px solid #c89200; border-radius: 8px; padding: 8px; }
`;

/** A page seen without a session: a heading, a message and a form. */
const Bare = ({ title, message, children }: PropsWithChildren<{ title: string; message?: string }>) => (
  <>
    {raw('<!doctype html>')}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="referrer" content="same-origin" />
        <meta name="color-scheme" content="light dark" />
        <title>{title}</title>
        <style>{raw(style)}</style>
      </head>
      <body>
        <main>
          <h1>{title}</h1>
          {message && <p role="alert">{message}</p>}
          {children}
        </main>
        <Footer />
      </body>
    </html>
  </>
);

const userName = (value = '') => (
  <label>
    User name
    <input
      name="username"
      autocomplete="username"
      autocapitalize="none"
      autocorrect="off"
      required
      minlength={3}
      maxlength={30}
      pattern={USERNAME.source}
      title="Letters, digits, underscores and single full stops between them"
      value={value}
    />
  </label>
);

export const NewPassword = () => (
  <label>
    Password, {MIN_PASSWORD} characters or more
    <input name="password" type="password" autocomplete="new-password" required minlength={MIN_PASSWORD} maxlength={MAX_PASSWORD} />
  </label>
);

export const SignInPage = ({ next, message }: { next: string; message?: string }) => (
  <Bare title="Sign in" message={message}>
    <form method="post" action="/sign-in">
      <input type="hidden" name="next" value={next} />
      <label>
        User name
        <input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" required maxlength={30} />
      </label>
      <label>
        Password
        <input name="password" type="password" autocomplete="current-password" required maxlength={MAX_PASSWORD} />
      </label>
      <button>Sign in</button>
    </form>
  </Bare>
);

export const SetupPage = ({ message }: { message?: string }) => (
  <Bare title="Create the admin account" message={message}>
    <p>The code is in the log of the app, written when it started.</p>
    <form method="post" action="/setup">
      <label>
        One-time code
        <input name="code" autocomplete="off" autocapitalize="none" autocorrect="off" required maxlength={40} />
      </label>
      {userName()}
      <NewPassword />
      <button>Create</button>
    </form>
  </Bare>
);

// The code travels after `#`, which no browser sends, so that it reaches no log and no proxy
const readCode = `
  const field = document.querySelector('[name=code]');
  if (location.hash) {
    field.value = location.hash.slice(1);
    history.replaceState(null, '', location.pathname);
  }
`;

export const InvitePage = ({ code = '', message }: { code?: string; message?: string }) => (
  <Bare title="Create your account" message={message}>
    <form method="post" action="/invite">
      <input type="hidden" name="code" value={code} />
      {userName()}
      <NewPassword />
      <button>Create</button>
    </form>
    <script>{raw(readCode)}</script>
  </Bare>
);
