/** Who is signed in, which an answer is kept with until it is sent (SPEC §8.3). Set before any page is drawn. */
export type Me = { username: string; viewer: string | null };

let me: Me | undefined;
export const signedInAs = (who: Me | undefined) => void (me = who);
export const whoIsSignedIn = () => me;
