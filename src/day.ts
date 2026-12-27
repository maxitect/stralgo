/** The calendar day of the instant in the time zone, as `YYYY-MM-DD`. */
export const dayIn = (timeZone: string, instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** That day at UTC midnight: the date the engine takes (SPEC §6.6). */
export const localDate = (timeZone: string, instant: Date) => new Date(`${dayIn(timeZone, instant)}T00:00:00Z`);

/** Whether `then` is so close before `now` that a change of the clock made since, or just before, may have told them apart. */
export const movedSince = (then: Date, now: Date, movedAt: Date | undefined, hours: number) =>
  !!movedAt && movedAt.getTime() > then.getTime() - hours * 3_600_000 && now.getTime() - then.getTime() < hours * 3_600_000;

/** The same calendar day in the zone, or, where the zone was changed, as good as (SPEC §10.4). */
export const sameDayOrMoved = (timeZone: string, then: Date, now: Date, movedAt: Date | undefined, hours: number) =>
  dayIn(timeZone, then) === dayIn(timeZone, now) || movedSince(then, now, movedAt, hours);
