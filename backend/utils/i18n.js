/**
 * Backend i18n Utility
 *
 * Loads English translations from the shared i18n module directory
 * and provides translation helpers for backend English output (logs, socket fallbacks, migrations).
 */

const fs = require('fs');
const path = require('path');

let translations = null;

function flattenObject(obj, prefix = '') {
    const result = {};
    for (const key of Object.keys(obj)) {
        const value = obj[key];
        const newKey = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            Object.assign(result, flattenObject(value, newKey));
        } else {
            result[newKey] = value;
        }
    }
    return result;
}

function loadTranslations() {
    if (translations !== null) {
        return translations;
    }

    const i18nDir = path.resolve(__dirname, '../../utils/modules/i18n/en');
    const merged = {};

    try {
        if (!fs.existsSync(i18nDir)) {
            console.error('i18n catalog directory not found:', i18nDir);
            translations = {};
            return translations;
        }

        const files = fs.readdirSync(i18nDir);
        for (const file of files) {
            if (file.endsWith('.json')) {
                const filePath = path.join(i18nDir, file);
                const namespace = file.replace('.json', '');
                const content = fs.readFileSync(filePath, 'utf-8');
                merged[namespace] = JSON.parse(content);
            }
        }

        translations = flattenObject(merged);
    } catch (error) {
        console.error('Failed to load i18n catalog from', i18nDir, error);
        translations = {};
    }

    return translations;
}

function interpolate(text, params = {}) {
    if (!text || typeof text !== 'string') {
        return text;
    }

    return text.replace(/\{(\w+)\}/g, (match, key) => {
        if (Object.prototype.hasOwnProperty.call(params, key)) {
            const value = params[key];
            // translatable parts (e.g. the used-by categories of an assessment deletion) are joined as sentences
            return isTranslatableParts(value)
                ? value.map((part) => translateMaybeKey(part.key, part.params || {})).join('. ')
                : String(value);
        }
        return match;
    });
}

/**
 * Whether a parameter is a list of translatable parts `[{key, params}]`, which a message lists only when they exist
 * (the client translates them the same way, see frontend failureMessage.js).
 *
 * @param {*} value
 * @returns {boolean}
 */
function isTranslatableParts(value) {
    return Array.isArray(value) && value.length > 0
        && value.every((part) => part !== null && typeof part === 'object' && typeof part.key === 'string');
}

/**
 * Checks whether a dot-notation key exists in the English catalog.
 *
 * @param {string} key - e.g. `errors.auth.invalidCredentials`
 * @returns {boolean} `true` when the key is defined in `utils/modules/i18n/en/*.json`
 */
function hasKey(key) {
    const trans = loadTranslations();
    return Object.prototype.hasOwnProperty.call(trans, key);
}

/**
 * Translates a value when it is a known i18n key; otherwise returns it unchanged.
 * Always uses the English catalog (not the user's UI locale).
 *
 * Used for dashboard logs, socket callback legacy ``message`` fields,
 * and migration `down` steps that restore English source text when rolling back rows
 * that store i18n keys in the database.
 *
 * @param {string} value - i18n key or plain English string
 * @param {Object} [params={}] - Optional placeholder values for keys like "Hello {name}"
 * @returns {string|null|undefined} English text when `value` is a known key; otherwise `value` unchanged
 */
function translateMaybeKey(value, params = {}) {
    if (value === undefined || value === null) {
        return value;
    }
    if (hasKey(value)) {
        const trans = loadTranslations();
        return interpolate(trans[value], params);
    }
    return value;
}

module.exports = { hasKey, loadTranslations, translateMaybeKey, isTranslatableParts };
