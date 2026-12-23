import "file-saver"; // DO NOT delete this import, required for window.saveAs to work
import { i18n } from '@/i18n.js';

// Detects key-like messages such as "errors.server.notFound".
// This prevents missing translation keys from being shown as raw text,
// while still allowing legacy plain text backend messages to pass through.
const looksLikeI18nKey = (str) =>
    typeof str === 'string' &&
    /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(str);

/**
 * Translates a value when it is a known i18n key; otherwise returns it unchanged.
 * Use for DB seed strings and metadata that may be either an i18n key
 * or user-entered plain text.
 *
 * @param {*} value String to translate, or any other value passed through as-is.
 * @param {Object} [params={}] Values for placeholders in the translated text, e.g. { name: "Anna" } when the string is "Hello {name}".
 * @returns {*} Translated string, the original string if no key exists, or the input unchanged when not a string.
 */
export function translateMaybeKey(value, params = {}) {
    if (typeof value !== 'string') {
        return value;
    }
    if (i18n.global.te(value)) {
        return i18n.global.t(value, params);
    }
    return value;
}

/**
 * Resolves a user-facing message from an API/socket response.
 * Prefers structured i18n payloads ({ key, params }) over legacy plain-text messages.
 *
 * @param {Object|null|undefined} response API response object.
 * @param {string} [response.key] i18n key to translate.
 * @param {Object} [response.params] Interpolation values for response.key or response.message.
 * @param {string} [response.message] Legacy plain text or i18n key string.
 * @param {string} [fallbackKey='errors.server.unknownError'] Key used when translation is missing or response is empty.
 * @returns {string} Localized message for display (toast, modal, etc.).
 */
export function resolveApiMessage(response, fallbackKey = 'errors.server.unknownError') {
    const fallbackMessage = i18n.global.t(fallbackKey);

    if (response && response.key) {
        if (i18n.global.te(response.key)) {
            return i18n.global.t(response.key, response.params || {});
        }

        console.warn('[i18n] Missing API key:', response.key, response);
        return fallbackMessage;
    }

    if (response && response.message) {
        if (i18n.global.te(response.message)) {
            return i18n.global.t(response.message, response.params || {});
        }

        if (looksLikeI18nKey(response.message)) {
            console.warn('[i18n] Missing message key:', response.message, response);
            return fallbackMessage;
        }

        console.warn('[i18n] Legacy plain API message:', response.message, response);
        return response.message;
    }

    console.warn('[i18n] Empty API response message:', response);
    return fallbackMessage;
}

/**
 * Returns the active vue-i18n locale code (e.g. "en", "de").
 *
 * @returns {string|undefined}
 */
function getCurrentLocale() {
    const locale = i18n?.global?.locale;
    if (typeof locale === "string") {
        return locale;
    }
    return locale?.value;
}

/**
 * Turns a date from the API/UI into a real Date object.
 * Returns null if the value is empty or not a valid date (e.g. null, "", "not-a-date").
 *
 * @param {*} value A Date, ISO string (e.g. "2026-05-29T12:00:00Z"), or timestamp number.
 * @returns {Date|null} Usable Date, or null when there is nothing to format.
 */
function toValidDate(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

// Date.prototype.toLocale*String builds a new Intl.DateTimeFormat on every call, which is slow
// (the table formats every date cell on each render; ~2 % of all main-thread time in a
// throttled trace). One cached formatter per kind + locale + options instead. The defaults below
// reproduce what toLocaleString / toLocaleDateString / toLocaleTimeString add when the options
// name no date or time field (ECMA-402 ToDateTimeOptions), so the output stays identical.
const DATE_FIELDS = ["weekday", "year", "month", "day"];
const TIME_FIELDS = ["dayPeriod", "hour", "minute", "second", "fractionalSecondDigits"];
const DATE_DEFAULTS = {year: "numeric", month: "numeric", day: "numeric"};
const TIME_DEFAULTS = {hour: "numeric", minute: "numeric", second: "numeric"};
const formatterCache = new Map();

function withDefaults(kind, options) {
    // toLocaleDateString rejects timeStyle, toLocaleTimeString rejects dateStyle: keep that error.
    if (kind === "date" && options.timeStyle) return null;
    if (kind === "time" && options.dateStyle) return null;
    if (options.dateStyle || options.timeStyle) return options;
    const hasDate = DATE_FIELDS.some((k) => options[k] !== undefined);
    const hasTime = TIME_FIELDS.some((k) => options[k] !== undefined);
    if (kind === "date") return hasDate ? options : {...options, ...DATE_DEFAULTS};
    if (kind === "time") return hasTime ? options : {...options, ...TIME_DEFAULTS};
    return hasDate || hasTime ? options : {...options, ...DATE_DEFAULTS, ...TIME_DEFAULTS};
}

function cachedFormatter(kind, locale, options) {
    const key = `${kind}|${locale ?? ""}|${JSON.stringify(options)}`;
    let formatter = formatterCache.get(key);
    if (!formatter) {
        try {
            const resolved = withDefaults(kind, options);
            formatter = resolved ? new Intl.DateTimeFormat(locale, resolved) : null;
        } catch {
            formatter = null; // invalid locale / options: fall back to the uncached call
        }
        if (formatterCache.size > 200) formatterCache.clear();
        formatterCache.set(key, formatter);
    }
    return formatter;
}

function formatWith(kind, date, options) {
    const locale = getCurrentLocale();
    const formatter = cachedFormatter(kind, locale, options || {});
    if (formatter) return formatter.format(date);
    if (kind === "date") return date.toLocaleDateString(locale, options);
    if (kind === "time") return date.toLocaleTimeString(locale, options);
    return date.toLocaleString(locale, options);
}

/**
 * Formats a date using the current app locale (date only, no time).
 *
 * @param {*} value Date, ISO string, or timestamp.
 * @param {Intl.DateTimeFormatOptions} [options={}] Options passed to Date.prototype.toLocaleDateString.
 * @returns {string} Formatted date, or "" when value is invalid or empty.
 */
export function formatLocalizedDate(value, options = {}) {
    const date = toValidDate(value);
    if (!date) return "";
    return formatWith("date", date, options);
}

/**
 * Formats a time using the current app locale (time only, no date).
 *
 * @param {*} value Date, ISO string, or timestamp.
 * @param {Intl.DateTimeFormatOptions} [options={}] Options passed to Date.prototype.toLocaleTimeString.
 * @returns {string} Formatted time, or "" when value is invalid or empty.
 */
export function formatLocalizedTime(value, options = {}) {
    const date = toValidDate(value);
    if (!date) return "";
    return formatWith("time", date, options);
}

/**
 * Formats a date and time using the current app locale.
 *
 * @param {*} value Date, ISO string, or timestamp.
 * @param {Intl.DateTimeFormatOptions} [options={}] Options passed to Date.prototype.toLocaleString.
 * @returns {string} Formatted date-time, or "" when value is invalid or empty.
 */
export function formatLocalizedDateTime(value, options = {}) {
    const date = toValidDate(value);
    if (!date) return "";
    return formatWith("any", date, options);
}

/**
 * Escape text for safe insertion as HTML text nodes / innerHTML fragments, e.g. a user-chosen name
 * inside a message that is rendered with v-html. Objects are JSON-stringified, null/undefined become "".
 *
 * @param {*} value the value to escape
 * @returns {string} the escaped text
 */
export function escapeHtml(value) {
  if (value === undefined || value === null) {
    return "";
  }
  let raw;
  if (typeof value === "object") {
    try {
      raw = JSON.stringify(value);
    } catch (_error) {
      raw = "";
    }
  } else {
    raw = String(value);
  }
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Returns a copy of the object, for which only the provided attributes by keys are included (whitelisting).
 * src: https://stackoverflow.com/questions/17781472/how-to-get-a-subset-of-a-javascript-objects-properties
 *
 * @param obj the object to be reduced (remains unchanged)
 * @param keys the keys to be included
 * @returns {Object}
 */
export function pickObjectAttributeSubset(obj, keys) {
    return Object.fromEntries(keys.filter(key => key in obj).map(key => [key, obj[key]]));
}

/**
 * Returns a copy of the object, for which only the attributes are included, which do not match any of the keys
 * (blacklisting).
 * src: https://stackoverflow.com/questions/17781472/how-to-get-a-subset-of-a-javascript-objects-properties
 *
 * @param obj the object to be reduced (remains unchagned)
 * @param keys the keys to NOT be included
 * @returns {Object}
 */
export function omitObjectAttributeSubset(obj, keys) {
    return Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key)));
}

/**
 * Toggles a value's membership in an array in place: removes it if present, appends it otherwise.
 *
 * @param {Array} array the array to mutate
 * @param {*} value the value to toggle
 */
export function toggleArrayItem(array, value) {
    const idx = array.indexOf(value);
    if (idx >= 0) {
        array.splice(idx, 1);
    } else {
        array.push(value);
    }
}

/**
 * Returns a copy of the first argument object, where the attributes are replaced by the contents of the second
 * argument object, iff the attribute is present in the latter.
 *
 * @param obj_orig object to be copied
 * @param obj_over object to override attributes of the first object
 * @returns {Object}
 */
export function overrideObjectAttributes(obj_orig, obj_over) {
    return Object.fromEntries(Object.entries(obj_orig).map(([key, value]) => [key, key in obj_over ? obj_over[key] : value]));
}

/**
 * Checks whether two arrays are identical.
 * src: https://stackoverflow.com/questions/6229197/how-to-know-if-two-arrays-have-the-same-values/55614659#55614659
 *
 * @param a1
 * @param a2
 * @returns {boolean}
 */
export function arraysContainSameElements(a1, a2) {
    const superSet = {};
    for (const i of a1) {
        const e = i + typeof i;
        superSet[e] = 1;
    }

    for (const i of a2) {
        const e = i + typeof i;
        if (!superSet[e]) {
            return false;
        }
        superSet[e] = 2;
    }

    for (let e in superSet) {
        if (superSet[e] === 1) {
            return false;
        }
    }

    return true;
}

/**
 * Returns a human readable time string representing the time difference between two timestamps. The  string
 * adapts to the magnitude of the difference.
 *
 * @param start
 * @param end
 * @returns {string}
 */
export function getTimeDiffString(start, end) {
    let delta = Math.abs(end - start) / 1000;

    const days = Math.floor(delta / 86400);
    delta -= days * 86400;

    const hours = Math.floor(delta / 3600) % 24;
    delta -= hours * 3600;

    const minutes = Math.floor(delta / 60) % 60;
    delta -= minutes * 60;

    const seconds = Math.floor(delta % 60);

    if (days > 0) {
        return i18n.global.t("common.timeDiff.days", { count: days });
    } else if (hours > 0) {
        return i18n.global.t("common.timeDiff.hoursAndMinutes", { hours, minutes });
    } else if (minutes > 0) {
        return i18n.global.t("common.timeDiff.minutes", { count: minutes });
    } else {
        return i18n.global.t("common.timeDiff.seconds", { count: seconds });
    }
}

/**
 * Whether a document belongs in the user's own document list on the dashboard.
 * Same rule as Document.ownListedFilter on the server.
 * @param doc document row from the store
 * @param userId current user
 * @param projectId current project
 * @returns {boolean}
 */
export function isOwnListedDocument(doc, userId, projectId) {
    return doc.projectId === projectId
        && doc.userId === userId
        && doc.parentDocumentId === null
        && doc.hideInFrontend === false
        && doc.type !== 3
        && doc.type !== 4;
}

const TAG_COLOR_CODES = ["info", "warning", "success", "danger"];

/**
 * Bootstrap colour token for a tag. Unknown values fall back to secondary
 * so a stored colour cannot point the browser at an outside address.
 * @param {string} colorCode
 * @returns {string} CSS color, as a variable reference
 */
export function tagColorVar(colorCode) {
    const color = TAG_COLOR_CODES.includes(colorCode) ? colorCode : "secondary";
    return `var(--bs-${color})`;
}

/**
 * Assignments shown on the dashboard lists (Submissions, Assignments for
 * users who cannot view all, and the Home submissions tile).
 * @param assignment assignment row from the store
 * @param userId current user
 * @returns {boolean}
 */
export function isListedAssignment(assignment, userId) {
    return assignment.userId === userId || !assignment.disable;
}

/**
 * Downloads a document as a file.
 * @param content the written content inside of the document
 * @param fileName the name of the file
 * @param fileType the type of the file
 */
export function downloadDocument(content, fileName, fileType = "") {
    let typeSet;
    switch (fileType) {
        case "PDF":
            typeSet = "application/pdf";
            // Ensure fileName ends with .pdf
            fileName = fileName.replace(/\.pdf$/i, "") + ".pdf"; // Remove any trailing .pdf and add .pdf
            break;
        case "html":
            typeSet = "text/html;charset=utf-8";
            break;
        case "json":
            typeSet = "application/json;charset=utf-8";
            break;
        case "csv":
            typeSet = "text/csv;charset=utf-8";
            break;
        case "txt":
        default:
            typeSet = "text/plain;charset=utf-8";
            break;
    }

    const blob = new Blob([content], {type: typeSet});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.setAttribute("href", url);
    anchor.setAttribute("target", "_blank");
    anchor.style.visibility = "hidden";
    anchor.setAttribute("download", fileName);
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
}

/**
 * Navigates back to the dashboard the user came from.
 *
 * If the previous history entry is a dashboard route, the browser goes back to it so that
 * the dashboard keeps its state (tab, scroll position, filters). Otherwise, e.g. when the
 * page was opened directly via a link, the fallback route is pushed instead.
 *
 * @param {Object} router Vue router instance, e.g. this.$router.
 * @param {string} [fallback="/dashboard"] Route to push when there is no dashboard entry to go back to.
 * @returns {Promise<void>}
 */
export async function returnToDashboard(router, fallback = "/dashboard") {
    const back = window.history.state?.back;
    if (typeof back === "string" && back.startsWith("/dashboard")) {
        router.back();
        return;
    }
    await router.push(fallback);
}

/**
 * Sort the data in a graph according to a previous key
 * @param key Key to sort the data
 * @returns {[]}
 */
export const sortGraph = function (key) {
    if (!key) {
        return this;
    }
    const data = this;
    const sorted = [];
    let current = data.find(item => item[key] === null);

    // find next element and add it to the sorted array
    while (current) {
        sorted.push(current);
        current = data.find(item => item[key] === current.id);
    }

    return sorted;
}

/**
 * This function sorts a list of objects according to the provided list of sorters objects.
 * @param arrayToSort list of objects to sort
 * @param sortList list of objects with the keys "type" and "key" to sort the list
 * @returns {[]}
 */
export const sorter = function(arrayToSort, sortList) {
    if (!sortList) {
        return arrayToSort;
    }
    let sortedList = arrayToSort;
    for (let sort of sortList) {
        switch(sort.type) {
            case "graph":
                sortedList = sortGraph.call(sortedList, sort.key);
                break;
            default:
                break;
        }
    }
    return sortedList;

}

/**
 * Returns "#000000" or "#ffffff" depending on which provides better contrast
 * against the given hex background colour, using the W3C relative luminance
 * formula (WCAG 2.x).
 *
 * @param {string} hexColor - A 7-char hex colour string (e.g. "#ffe599")
 * @returns {string} "#000000" or "#ffffff"
 */
export function getContrastColor(hexColor) {
    const hex = (hexColor || "").replace(/^#/, "");
    if (hex.length !== 6) return "#000000";
    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;
    const toLinear = (c) =>
        c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    const luminance =
        0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    return luminance > 0.179 ? "#000000" : "#ffffff";
}

/**
 * Extracts per-page text from a PDF document using PDF.js.
 * pageCount comes from PDF.js numPages.
 *
 * @param {Object} pdfDocument - The PDF.js document object
 * @returns {Promise<Object>} Object with `pages` (string array) and `pageCount` (PDF.js numPages)
 */
export async function extractPdfPages(pdfDocument) {
    const pages = [];
    const pageCount = pdfDocument.numPages || 0;

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
        const page = await pdfDocument.getPage(pageNum);
        const textContent = await page.getTextContent();
        const pageText = textContent.items
            .map(item => item.str)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        pages.push(pageText);
    }
    return { pages, pageCount };
}

/**
 * Extracts text content from a PDF document using PDF.js (`extractPdfPages` joined with newlines).
 * @param {Object} pdfDocument - The PDF.js document object
 * @returns {Promise<string>} Joined page text, or `''` when there are no pages
 */
export async function extractTextFromPDF(pdfDocument) {
    const { pages } = await extractPdfPages(pdfDocument);
    if (pages.length === 0) {
        return '';
    }
    return pages.join('\n') + '\n';
}

/**
 * Applies a colour theme to the document root and caches it locally so the
 * correct theme is used on first paint before user settings load.
 *
 * @param {string} mode - The theme to apply, "light" or "dark"
 * @returns {void}
 */
export function applyTheme(mode) {
    document.documentElement.setAttribute("data-bs-theme", mode);
    localStorage.setItem("care.theme", mode);
}

/**
 * Shifts a colour towards black or white, whichever gives a visible change.
 * Dark colours are lightened, light colours are darkened, so a hover state is
 * noticeable regardless of the base colour.
 *
 * @param {string} hexColor - The base colour as "#RRGGBB"
 * @param {number} amount - How far to shift, between 0 and 1
 * @returns {string} The shifted colour as "#RRGGBB"
 */
export function shadeColor(hexColor, amount) {
    const hex = (hexColor || "").replace(/^#/, "");
    if (hex.length !== 6) return hexColor;
    const channels = [0, 2, 4].map((i) => parseInt(hex.substring(i, i + 2), 16));
    const isDark = getContrastColor(hexColor) === "#ffffff";
    const shifted = channels.map((c) =>
        isDark ? Math.round(c + (255 - c) * amount) : Math.round(c * (1 - amount))
    );
    return "#" + shifted.map((c) => c.toString(16).padStart(2, "0")).join("");
}

/**
 * Converts a colour to the "r, g, b" channel list CSS needs for
 * rgba(var(--x-rgb), alpha), e.g. Bootstrap's --bs-link-color-rgb.
 *
 * @param {string} hexColor - The colour as "#RRGGBB" or "#RGB"
 * @returns {string|null} The channels as "r, g, b", or null if the value is not a hex colour
 */
export function hexToRgbChannels(hexColor) {
    let hex = (hexColor || "").replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, (c) => c + c);
    if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
    return [0, 2, 4].map((i) => parseInt(hex.substring(i, i + 2), 16)).join(", ");
}

/**
 * Resolves which theme should be shown, preferring the saved user setting, then
 * the locally cached value, then the browser's colour scheme preference.
 *
 * @param {string|null} saved - The saved user setting, or null if not yet loaded
 * @returns {string} "light" or "dark"
 */
export function resolveTheme(saved) {
    const cached = localStorage.getItem("care.theme");
    const osPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    return saved || cached || (osPrefersDark ? "dark" : "light");
}

/**
 * Moves keyboard focus to the header of the next annotation card in the sidebar feed,
 * or the previous one when there is no next card. Used before a card or reply is deleted,
 * so focus is not lost when the focused button disappears.
 * @param {HTMLElement} fromEl - an element inside the annotation card being left
 * @returns {void}
 */
export function focusNextAnnotationCard(fromEl) {
    const card = fromEl && fromEl.closest('li[role="article"]');
    if (!card) return;
    const isCard = (el) => el && el.getAttribute('role') === 'article';
    let target = card.nextElementSibling;
    while (target && !isCard(target)) target = target.nextElementSibling;
    if (!target) {
        target = card.previousElementSibling;
        while (target && !isCard(target)) target = target.previousElementSibling;
    }
    // The chevron is hidden while a card is being edited, so fall back to its first control
    const header = target && (target.querySelector('.card-focusable') || target.querySelector('textarea, button'));
    if (header) header.focus();
}

export { objectsToCSV, objectsToJSON, objectsToYAML, objectsToTXT, getSupportedExportFormats, getSupportedImportFormats, downloadObjectsAs } from './data.js';
