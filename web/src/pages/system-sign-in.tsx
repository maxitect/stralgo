import { Form, NewPasswordField, UserNameField } from '@/components/fields';
import { Bare, SystemTop } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { go, panel, SignInForm, takeCode } from './sign-in';

/** The system admin's own sign-in, beside a household's (SPEC §8.3). */
export const SystemSignInPage = () => (
  <Bare top={<SystemTop />}>
    <h1>Sign in</h1>
    <p className="text-muted-foreground">For whoever runs this server. It stands beside your household’s own sign-in on this device.</p>
    <SignInForm send={(fields) => go('/api/system/sign-in', fields)} />
  </Bare>
);

let linkCode: string | undefined;

export function SystemJoinPage() {
  const code = (linkCode ??= takeCode());
  return (
    <Bare top={<SystemTop />}>
      <h1>Create the system admin</h1>
      <p className="text-muted-foreground">
        This account runs the server and belongs to no household. It sees no title, answer or name of any, yours included. Choose another
        user name than your own. The link works once.
      </p>
      <Form className={panel} send={(fields) => go('/api/system/join', { ...fields, code })}>
        <UserNameField />
        <NewPasswordField />
        <Button type="submit">Create the account</Button>
      </Form>
    </Bare>
  );
}
