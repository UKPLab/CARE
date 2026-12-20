/**
 * Footer links (setting `app.footer.links`): JSON `{links, icons}`.
 * - links: up to 5 `{title, url, icon}`, shown in the footer
 * - icons: the admin's uploaded images ("My icons"), up to 20, kept for reuse
 * A plain array (first version of the setting) is read as `{links: array, icons: []}`.
 *
 * icon is one of
 * - `bi:<name>`   a Bootstrap icon
 * - `care:docs`   CARE's own "DOCS" page icon (drawn in FooterLinkIcon.vue)
 * - `data:image/(png|jpeg|webp|svg+xml);base64,...`  an uploaded image
 *
 * Same rules as backend/utils/helper/footerLinks.js, which checks them again on save
 * and before the links are sent to the page.
 *
 * @author Andrii Nikitin
 */

export const MAX_FOOTER_LINKS = 5;
export const MAX_CUSTOM_ICONS = 20;
export const MAX_TITLE_LENGTH = 60;
export const MAX_URL_LENGTH = 500;
/** Upload limit of a custom icon, in bytes */
export const MAX_ICON_BYTES = 50 * 1024;
export const ICON_UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

const link = (title, url, icon) => ({title, url, icon});

/**
 * The footer as it was before it became a setting (also the migration's default).
 * The titles are stored data (names of the linked services), not interface text; AppFooter
 * translates "Documentation" and "Website" while they are unchanged.
 */
export const DEFAULT_FOOTER_LINKS = Object.freeze([
  link("Discord", "https://care.ukp.informatik.tu-darmstadt.de/discord", "bi:discord"),
  link("GitHub", "https://github.com/UKPLab/CARE", "bi:github"),
  link("Documentation", "https://ukplab.github.io/CARE/main/", "care:docs"),
  link("Website", "https://care.ukp.informatik.tu-darmstadt.de/", "bi:globe2"),
]);

/**
 * Logos of well-known sites, shown first in the "Standard" icon list (all are Bootstrap icons).
 * CARE's own "DOCS" icon leads the list.
 */
export const BRAND_ICONS = Object.freeze([
  "care:docs",
  ...[
    "github", "gitlab", "git", "discord", "slack", "microsoft-teams", "youtube", "linkedin", "twitter-x",
    "mastodon", "bluesky", "threads", "facebook", "instagram", "telegram", "whatsapp", "signal", "reddit",
    "stack-overflow", "medium", "substack", "wikipedia", "google", "apple", "microsoft", "twitch", "tiktok",
    "spotify", "vimeo", "dropbox", "behance", "dribbble", "pinterest", "paypal", "globe2", "envelope",
  ].map((name) => "bi:" + name),
]);

const BOOTSTRAP_ICON = /^bi:[a-z0-9-]{1,60}$/;
const IMAGE_ICON = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

/**
 * @param {string} url
 * @returns {boolean} http(s) or mailto only
 */
export function isAllowedUrl(url) {
  if (typeof url !== "string" || !url || url.length > MAX_URL_LENGTH) return false;
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(url).protocol);
  } catch (_error) {
    return false;
  }
}

/**
 * @param {string} icon
 * @returns {boolean}
 */
export function isAllowedIcon(icon) {
  if (typeof icon !== "string") return false;
  if (icon.startsWith("data:")) return IMAGE_ICON.test(icon);
  return BOOTSTRAP_ICON.test(icon) || icon === "care:docs";
}

/** @returns {"bootstrap"|"care"|"image"|null} */
export function iconKind(icon) {
  if (typeof icon !== "string") return null;
  if (icon.startsWith("bi:")) return "bootstrap";
  if (icon.startsWith("care:")) return "care";
  if (icon.startsWith("data:image/")) return "image";
  return null;
}

/** "bi:github" → "github" */
export function bootstrapIconName(icon) {
  return iconKind(icon) === "bootstrap" ? icon.slice(3) : null;
}

/**
 * Parses the stored setting. Unreadable → null (caller decides on a fallback).
 * @param {string|Object|Array|null} value
 * @returns {{links: Array<{title: string, url: string, icon: string}>, icons: string[]}|null}
 */
export function parseFooterSetting(value) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch (_error) {
      return null;
    }
  }
  const links = parseFooterLinks(Array.isArray(parsed) ? parsed : parsed?.links);
  if (!links) return null;
  const icons = Array.isArray(parsed?.icons) ? parsed.icons.filter((icon) => typeof icon === "string") : [];
  return {links, icons};
}

/**
 * Normalises a list of links (already parsed JSON). Not a list → null.
 * @param {Array|null} raw
 * @returns {Array<{title: string, url: string, icon: string}>|null}
 */
export function parseFooterLinks(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.map((entry) => ({
    title: typeof entry?.title === "string" ? entry.title : "",
    url: typeof entry?.url === "string" ? entry.url : "",
    icon: typeof entry?.icon === "string" ? entry.icon : "",
  }));
}

/**
 * Problems of one link, as i18n keys under settings.footerLinks.errors (empty when fine).
 * @param {{title: string, url: string, icon: string}} link
 * @returns {string[]}
 */
export function linkErrors(link) {
  const errors = [];
  if (!isAllowedUrl(link.url.trim())) errors.push("url");
  if (!isAllowedIcon(link.icon)) errors.push("icon");
  if (link.title.trim().length > MAX_TITLE_LENGTH) errors.push("title");
  return errors;
}
