/**
 * The platform's "today": Africa/Addis_Ababa is UTC+3 all year (no DST), so a
 * fixed offset is correct and cheaper than a timezone library.
 */
export const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1_000;

/** UTC instant at which the Addis-Ababa calendar day containing `now` starts. */
export function startOfDayAddis(now: Date): Date {
  const shifted = now.getTime() + ADDIS_OFFSET_MS;
  const dayStart = Math.floor(shifted / 86_400_000) * 86_400_000;
  return new Date(dayStart - ADDIS_OFFSET_MS);
}

/** Formats an instant as the Addis-Ababa calendar date `YYYY-MM-DD`. */
export function formatAddisDate(date: Date): string {
  const d = new Date(date.getTime() + ADDIS_OFFSET_MS);
  const year = d.getUTCFullYear().toString().padStart(4, '0');
  const month = (d.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = d.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}
