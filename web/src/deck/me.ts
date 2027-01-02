/** Who is signed in, which an answer is kept with until it is sent (SPEC §8.3). Set before any page is drawn. */
/** `household`: that of an invited one, in the words of the session. */
export type Me = { username: string; viewer: string | null; household?: string };

let me: Me | undefined;
export const signedInAs = (who: Me | undefined) => void (me = who);
export const whoIsSignedIn = () => me;
