/**
 * File name of an exported assessment definition (see backend utils/helper/assessmentDefinition.js for the format).
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

/**
 * `assessment-<name>-v<version>.json`, the name reduced to letters, digits and dashes.
 *
 * @param {{title?: string, assessment?: {versionNumber?: number}}} document - Definition document
 * @returns {string}
 */
export function definitionFileName(document) {
  const slug = String(document?.title ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "definition";
  const version = document?.assessment?.versionNumber;
  return `assessment-${slug}${version ? `-v${version}` : ""}.json`;
}
