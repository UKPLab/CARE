/**
 * Multilingual names and descriptions of criteria, rubrics, assessments and scoring options.
 *
 * The backend stores an object keyed by language code (`{"en": "Language Quality", "de": "Sprachqualität"}`).
 * In a form every supported language has a string (empty when not translated), so switching the content language
 * never loses text. A name needs text in at least one language (content written in one language only is stored
 * under that language); English is the first fallback for display.
 *
 * The content language of a modal is independent of the interface language. Tables show the interface language
 * and fall back to English.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */
import { localizedText as localized } from "assessment-score";

/** Languages of the content, in the order of the language dropdown. */
export const CONTENT_LANGUAGES = Object.freeze(["en", "de", "fr"]);

/** Language every modal opens with, and the fallback for missing translations. */
export const DEFAULT_CONTENT_LANGUAGE = "en";

/**
 * Form value with one string per supported language.
 *
 * @param {Object|string|null|undefined} stored - Value from the backend (a plain string counts as English)
 * @returns {Object<string, string>}
 */
export function formText(stored) {
  const value = typeof stored === "string" ? { [DEFAULT_CONTENT_LANGUAGE]: stored } : stored ?? {};
  return Object.fromEntries(CONTENT_LANGUAGES.map((language) => [language, typeof value[language] === "string" ? value[language] : ""]));
}

/**
 * Value to send: only the languages with text.
 *
 * @param {Object<string, string>} text - Form value
 * @returns {Object<string, string>}
 */
export function storedText(text) {
  return Object.fromEntries(CONTENT_LANGUAGES
    .filter((language) => typeof text?.[language] === "string" && text[language].trim() !== "")
    .map((language) => [language, text[language]]));
}

/**
 * Text for display with the application's language fallback (platform language, English, first code alphabetically;
 * blank counts as missing): see localizedText of the shared assessment-score module.
 */
export { localized };

/**
 * Languages that have text, for the "translated" marks of the language dropdown.
 *
 * @param {Object<string, string>} text - Form value
 * @returns {string[]}
 */
export function translatedLanguages(text) {
  return CONTENT_LANGUAGES.filter((language) => typeof text?.[language] === "string" && text[language].trim() !== "");
}
