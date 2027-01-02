import type { nextSchema } from '@schema/accounts';
import type { z } from 'zod';
import { Field, Form, NewPasswordField, UserNameField } from '@/components/fields';
import { Bare } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { MAX_PASSWORD } from '../../../src/auth/limits';

/** Sends the form and follows where the server says to go, with a page load that leaves nothing of this one. */
export const go = async (path: string, fields: Record<string, string>) => {
  const sent = await postJson<z.infer<typeof nextSchema>>(path, fields);
  if (!sent.ok) return sent.error;
  location.assign(sent.data.next);
  return undefined;
};

export const panel = 'flex flex-col gap-3 rounded-lg border bg-card p-4';

export const SignInForm = ({ send }: Pick<React.ComponentProps<typeof Form>, 'send'>) => (
  <Form className={panel} send={send}>
    <Field label="User name" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" required maxLength={30} />
    <Field label="Password" name="password" type="password" autoComplete="current-password" required maxLength={MAX_PASSWORD} />
    <Button type="submit">Sign in</Button>
  </Form>
);

export function SignInPage() {
  const asked = new URLSearchParams(location.search);
  const next = asked.get('next') ?? '/';
  if (asked.has('left')) {
    return (
      <Bare>
        <h1>Everything is deleted</h1>
        <p>Nothing of your household is left here but the copies in the server’s weekly backups, which are gone after about 8 weeks.</p>
        <p className="text-muted-foreground">
          In Stremio, take the addon out. In your Stremio account you can also sign out every device, which ends whatever a key
          could still do. You can close this page.
        </p>
      </Bare>
    );
  }
  return (
    <Bare>
      <h1>Sign in</h1>
      <p className="text-muted-foreground">Ask whoever runs this for an invite if you have no account.</p>
      <SignInForm send={(fields) => go('/api/sign-in', { ...fields, next })} />
    </Bare>
  );
}

export function SetupPage() {
  return (
    <Bare>
      <h1>Create the admin account</h1>
      <p className="text-muted-foreground">
        The one-time code is in the log of the app, written when it started, so that only you can claim it.
      </p>
      <Form className={panel} send={(fields) => go('/api/setup', fields)}>
        <Field
          label="One-time code"
          name="code"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          required
          maxLength={40}
        />
        <UserNameField />
        <NewPasswordField />
        <Button type="submit">Create account</Button>
      </Form>
    </Bare>
  );
}

// The code travels after `#`, which no browser sends, so that it reaches no log and no proxy
export const takeCode = () => {
  const code = location.hash.slice(1);
  if (code) history.replaceState(null, '', location.pathname);
  return code;
};
let inviteCode: string | undefined;

export function InvitePage() {
  const code = (inviteCode ??= takeCode());
  return (
    <Bare>
      <h1>Create your account</h1>
      <p className="text-muted-foreground">Choose a user name and password. The link works once.</p>
      <Form className={panel} send={(fields) => go('/api/invite', { ...fields, code })}>
        <UserNameField />
        <NewPasswordField />
        <Button type="submit">Create my account</Button>
      </Form>
      <a href="/sign-in" className="inline-flex min-h-11 items-center self-start underline underline-offset-3">
        I have an account
      </a>
    </Bare>
  );
}

let joinCode: string | undefined;

/** The page of the link that makes a household of one's own (SPEC §8.3). */
export function JoinPage() {
  const code = (joinCode ??= takeCode());
  return (
    <Bare>
      <h1>Create your account</h1>
      <p className="text-muted-foreground">
        You will be the admin of your household here. The next page says what is kept, who can read it and how to leave, before
        anything is connected. The link works once.
      </p>
      <Form className={panel} send={(fields) => go('/api/join', { ...fields, code })}>
        <UserNameField />
        <NewPasswordField />
        <Button type="submit">Create my account</Button>
      </Form>
    </Bare>
  );
}
