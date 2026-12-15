/**
 * Times of a `..` range in the table search. Both helpers take the zone the calendars show
 * times in (undefined: the device zone), so FROM and TO are read in one clock.
 */

/**
 * Start of the range as shown on the TO step: "Dec 15, 14:00 UTC-8".
 * @param {string|null} iso
 * @param {string} [locale]
 * @param {string} [timeZone] IANA zone; undefined for the device zone
 * @returns {string} "" when there is no valid start
 */
export function formatRangeStart(iso, locale, timeZone) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale || undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    timeZone, timeZoneName: "short",
  });
}

/**
 * First day the TO calendar may offer: the day of the start in that zone.
 * @param {string|null} iso
 * @param {string} [timeZone] IANA zone; undefined for the device zone
 * @returns {string|null} "YYYY-MM-DD", or null when there is no valid start
 */
export function rangeEndMinDay(iso, timeZone) {
  const ts = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(ts)) return null;
  // en-CA formats a date as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {timeZone, year: "numeric", month: "2-digit", day: "2-digit"})
    .format(new Date(ts));
}
