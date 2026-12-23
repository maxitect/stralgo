/** The calendar day of the instant in the time zone, as `YYYY-MM-DD`. */
export const dayIn = (timeZone: string, instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** The instant moved to that day, for the engine, which reads the day of a date in UTC. */
export const localDate = (timeZone: string, instant: Date) =>
  new Date(`${dayIn(timeZone, instant)}T${instant.toISOString().slice(11)}`);
