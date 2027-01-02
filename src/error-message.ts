import { DrizzleQueryError } from 'drizzle-orm';

const secretName = /(^|_)(KEY|TOKEN|SECRET|PASSWORD|URL)(_|$)/;

function secrets(): string[] {
  // A shorter value, such as Vite's BASE_URL of "/", is no secret, and replacing it would garble the text
  const values = Object.entries(process.env).flatMap(([name, value]) =>
    value && value.length >= 8 && secretName.test(name) ? [value] : [],
  );
  const password = URL.parse(process.env.DATABASE_URL ?? '')?.password;
  if (password) values.push(decodeURIComponent(password));
  return values.flatMap((value) => [value, encodeURIComponent(value)]).sort((a, b) => b.length - a.length);
}

const redact = (text: string): string =>
  secrets()
    .reduce((redacted, secret) => redacted.replaceAll(secret, '<redacted>'), text)
    .replace(/\bpostgres(ql)?:\/\/\S+/gi, '<redacted>')
    .replace(/:\/\/[^\s/@]+@/g, '://<redacted>@')
    // The shape of an addon token: those of invited households are in no variable (SPEC §10.5)
    .replace(/[0-9a-f]{64}/gi, '<redacted>');

/** An error's message and those of its causes, safe to log and store: no secrets and no query parameters. */
export function errorMessage(error: unknown): string {
  const messages: string[] = [];
  let current = error;
  while (current !== undefined && current !== null) {
    const message =
      current instanceof DrizzleQueryError
        ? `Failed query: ${current.query}`
        : current instanceof Error
          ? current.message
          : String(current);
    if (messages.some((earlier) => earlier.includes(message))) break;
    messages.push(message);
    current = current instanceof Error ? current.cause : undefined;
  }
  return redact(messages.join(': '));
}
