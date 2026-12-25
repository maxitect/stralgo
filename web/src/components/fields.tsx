import type { ComponentProps, FormEvent, ReactNode } from 'react';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from './notice';
import { MAX_PASSWORD, MIN_PASSWORD, USERNAME } from '../../../src/auth/limits';

export const Field = ({ label, ...input }: { label: ReactNode } & ComponentProps<typeof Input>) => (
  <Label className="flex-col items-stretch gap-1.5 text-base leading-snug font-semibold">
    {label}
    <Input {...input} />
  </Label>
);

export const UserNameField = () => (
  <Field
    label="User name"
    name="username"
    autoComplete="username"
    autoCapitalize="none"
    autoCorrect="off"
    required
    minLength={3}
    maxLength={30}
    pattern={USERNAME.source}
    title="Letters, digits, underscores and single full stops between them"
  />
);

export const NewPasswordField = () => (
  <Field
    label={`Password, ${MIN_PASSWORD} characters or more`}
    name="password"
    type="password"
    autoComplete="new-password"
    required
    minLength={MIN_PASSWORD}
    maxLength={MAX_PASSWORD}
  />
);

type FormProps = {
  /** What to send the fields of the form to. It answers with the sentence to show when it did not work. */
  send: (fields: Record<string, string>) => Promise<string | undefined>;
  children: ReactNode;
  className?: string;
};

/** A form that shows why it was refused, and cannot be sent twice at once. */
export function Form({ send, children, className = 'flex flex-col gap-3' }: FormProps) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    const refused = await send(Object.fromEntries(new FormData(form)) as Record<string, string>);
    setError(refused);
    setBusy(false);
  };
  return (
    <form onSubmit={(event) => void submit(event)} className={className}>
      {error && <Notice bad>{error}</Notice>}
      <fieldset disabled={busy} className="contents">
        {children}
      </fieldset>
    </form>
  );
}
