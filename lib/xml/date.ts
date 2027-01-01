import type { Problem } from './address.js';

const NOT_A_DATE: Problem = { problem: 'must be a date, such as 2026-12-01' };

const DAY_LENGTH = 'YYYY-MM-DD'.length;
const SHORT = /^\d{4}(?:-\d\d(?:-\d\d)?)?$/;
const DATE_TIME =
  /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?) ?(Z|[+-]\d\d(?::?\d\d)?)?$/;
const OFFSET = /^([+-]\d\d):?(\d\d)?$/;
const HTTP = /^[A-Z][a-z]{2}, (\d\d) [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/;

function toISO(date: string): string | undefined {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/** Takes `2026`, `2026-12` or `2026-12-01`. JavaScript reads February 30 as March 2. */
function isOnCalendar(date: string): boolean {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime()) || date.startsWith('0000')) return false;
  return (
    date.length < DAY_LENGTH ||
    parsed.getUTCDate() === Number(date.slice(-'DD'.length))
  );
}

function fromDateTime(day: string, time: string, zone?: string) {
  if (!isOnCalendar(day)) return undefined;
  if (zone === undefined) return toISO(`${day}T${time}`);
  const offset = zone.replace(
    OFFSET,
    (_, hours: string, minutes = '00') => `${hours}:${minutes}`
  );
  const date = `${day}T${time}${offset}`;
  return Number.isNaN(Date.parse(date)) ? undefined : date;
}

/** The one rule for dates. Returns a W3C date. */
export function parseDate(value: unknown): string | Problem {
  const given =
    typeof value === 'object' &&
    value !== null &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
      ? (value.toJSON() as unknown)
      : value;
  if (typeof given !== 'string') return NOT_A_DATE;
  if (SHORT.test(given)) return isOnCalendar(given) ? given : NOT_A_DATE;

  const http = HTTP.exec(given);
  if (http) {
    const date = toISO(given);
    const day = date?.slice(DAY_LENGTH - http[1].length, DAY_LENGTH);
    return date !== undefined && day === http[1] ? date : NOT_A_DATE;
  }
  // Temporal.ZonedDateTime adds [Europe/Paris]
  const bracket = given.endsWith(']') ? given.indexOf('[') : -1;
  const parts = DATE_TIME.exec(bracket > 0 ? given.slice(0, bracket) : given);
  if (!parts) return NOT_A_DATE;
  const [, day, time, zone] = parts;
  return fromDateTime(day, time, zone) ?? NOT_A_DATE;
}

const DAY = 24 * 60 * 60 * 1000;
const NEWS_AGE = 2 * DAY;

/** Whether a date that `parseDate` returned is too old for Google News. */
export function isOldNews(date: string): boolean {
  const end = Date.parse(date) + (date.includes('T') ? 0 : DAY);
  return end < Date.now() - NEWS_AGE;
}
