/** The calendar day of the instant in the time zone, as `YYYY-MM-DD`. */
export const dayIn = (timeZone: string, instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** That day at UTC midnight: the date the engine takes (SPEC §6.6). */
export const localDate = (timeZone: string, instant: Date) => new Date(`${dayIn(timeZone, instant)}T00:00:00Z`);
