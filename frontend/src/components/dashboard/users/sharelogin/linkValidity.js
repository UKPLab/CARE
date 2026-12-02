/**
 * Expiry of a password setup link: either a preset duration ({hours}) or an exact date the admin picked ({expiresAt}).
 * Only one of the two is set. The backend accepts 1 hour to one semester (180 days) from when the links are shared.
 */
export const MAX_LINK_VALIDITY_HOURS = 180 * 24;

/** Quick choices shown as buttons: 1 hour, 1 day, 2 days, 3 days, 7 days, 14 days, 6 months. */
export const LINK_VALIDITY_PRESETS = [1, 24, 2 * 24, 3 * 24, 7 * 24, 14 * 24, MAX_LINK_VALIDITY_HOURS];

/** Expiry the form starts with: the 2-day preset. */
export const DEFAULT_LINK_EXPIRY = Object.freeze({ hours: 48, expiresAt: null });

const HOUR_MS = 3600000;

/**
 * @param {{hours: ?number, expiresAt: ?string}} expiry
 * @param {number} [now] Current time in ms, for tests
 * @returns {boolean} Whether the backend accepts this expiry
 */
export function isValidLinkExpiry(expiry, now = Date.now()) {
  if (expiry?.expiresAt) {
    const hoursAway = (new Date(expiry.expiresAt).getTime() - now) / HOUR_MS;
    return hoursAway >= 1 && hoursAway <= MAX_LINK_VALIDITY_HOURS;
  }
  const hours = expiry?.hours;
  return Number.isInteger(hours) && hours >= 1 && hours <= MAX_LINK_VALIDITY_HOURS;
}

/**
 * When a preset would end if the links were shared now, to the minute like the date picker.
 *
 * @param {number} hours
 * @param {number} [now] Current time in ms, for tests
 * @returns {string} ISO date
 */
export function presetExpiryDate(hours, now = Date.now()) {
  const date = new Date(now + hours * HOUR_MS);
  date.setSeconds(0, 0);
  return date.toISOString();
}

/**
 * Fields to send to the backend for this expiry.
 *
 * @param {{hours: ?number, expiresAt: ?string}} expiry
 * @returns {{expiryHours: number}|{expiresAt: string}}
 */
export function linkExpiryPayload(expiry) {
  return expiry.expiresAt ? { expiresAt: expiry.expiresAt } : { expiryHours: expiry.hours };
}

/**
 * @param {string|Date} value
 * @returns {string} Local date and time as yyyy/mm/dd HH:mm
 */
export function formatExpiryDate(value) {
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Human-readable label for a preset duration: the maximum as "6 months", whole days as days ("1 day", "2 days"),
 * anything else in hours.
 *
 * @param {number} hours
 * @param {Function} t vue-i18n translate function
 * @returns {string}
 */
export function linkValidityLabel(hours, t) {
  if (hours === 1) {
    return t("users.shareLogin.oneHour");
  }
  if (hours === 24) {
    return t("users.shareLogin.oneDay");
  }
  if (hours === MAX_LINK_VALIDITY_HOURS) {
    return t("users.shareLogin.sixMonths");
  }
  return hours % 24 === 0
    ? t("users.shareLogin.days", { count: hours / 24 })
    : t("users.shareLogin.hours", { count: hours });
}

/**
 * Human-readable label for an expiry: the preset's duration, or "until yyyy/mm/dd HH:mm" for a picked date.
 *
 * @param {{hours: ?number, expiresAt: ?string}} expiry
 * @param {Function} t vue-i18n translate function
 * @returns {string}
 */
export function linkExpiryLabel(expiry, t) {
  return expiry.expiresAt
    ? t("users.shareLogin.untilDate", { date: formatExpiryDate(expiry.expiresAt) })
    : linkValidityLabel(expiry.hours, t);
}
