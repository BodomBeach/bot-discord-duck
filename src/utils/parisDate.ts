const parisFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: 'numeric' });

/**
 * Current year and month (1-12) in Europe/Paris, whatever the server time zone.
 */
export function getParisDate(now: Date = new Date()): { year: number; month: number } {
  const parts = parisFormat.formatToParts(now);
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return { year: part('year'), month: part('month') };
}
