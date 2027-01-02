import { Form, NewPasswordField, UserNameField } from '@/components/fields';
import { Bare } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { go, panel, takeCode } from './sign-in';

let linkCode: string | undefined;

const top = (
  <header className="px-4 py-3 text-lg font-extrabold min-[900px]:mx-auto min-[900px]:flex min-[900px]:h-20 min-[900px]:w-full min-[900px]:max-w-6xl min-[900px]:shrink-0 min-[900px]:items-center min-[900px]:px-8">
    System
  </header>
);

/** The page of the link that makes the system admin's account (SPEC §8.3). */
export function SystemJoinPage() {
  const code = (linkCode ??= takeCode());
  return (
    <Bare top={top}>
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
