/** Calendar dates expire at midnight in each schedule's IANA timezone. */
export function meetingCalendarDate(timezone: string, instant: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(instant);
  const part = (name: string) => parts.find(value => value.type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function meetingIsUnexpired(validUntil: string | null, timezone: string, instant: Date = new Date()): boolean {
  try { return !validUntil || validUntil >= meetingCalendarDate(timezone, instant); }
  catch { return false; } // Invalid legacy timezone data stays out of public lists.
}
