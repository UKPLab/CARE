"use strict";

/**
 * Footer links (setting `app.footer.links`): JSON `{links, icons}`.
 * - links: up to 5 `{title, url, icon}`, shown in the footer
 * - icons: the admin's uploaded images ("My icons" in the settings), up to 20, kept for reuse
 * A plain array (first version of the setting) is read as `{links: array, icons: []}`.
 *
 * icon is one of
 * - `bi:<name>`   a Bootstrap icon (https://icons.getbootstrap.com)
 * - `care:docs`   CARE's own "DOCS" page icon
 * - `data:image/(png|jpeg|webp|svg+xml);base64,...`  an uploaded image (max. ~50 KB)
 *
 * The same rules live in frontend/src/assets/footerLinks.js (the settings editor and the footer).
 *
 * @author Andrii Nikitin
 */

const MAX_FOOTER_LINKS = 5;
const MAX_CUSTOM_ICONS = 20;
const MAX_TITLE_LENGTH = 60;
const MAX_URL_LENGTH = 500;
/** Base64 length of a ~50 KB image */
const MAX_IMAGE_LENGTH = 70000;

const BOOTSTRAP_ICON = /^bi:[a-z0-9-]{1,60}$/;
const CARE_ICONS = new Set(["care:docs"]);
const IMAGE_ICON = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

/**
 * @param {*} url
 * @returns {boolean} http(s) or mailto only, so no javascript: links end up in the footer
 */
function isAllowedUrl(url) {
    if (typeof url !== "string" || url.length === 0 || url.length > MAX_URL_LENGTH) {
        return false;
    }
    try {
        return ["http:", "https:", "mailto:"].includes(new URL(url).protocol);
    } catch {
        return false;
    }
}

/**
 * @param {*} icon
 * @returns {boolean}
 */
function isAllowedIcon(icon) {
    if (typeof icon !== "string") {
        return false;
    }
    if (icon.startsWith("data:")) {
        return icon.length <= MAX_IMAGE_LENGTH && IMAGE_ICON.test(icon);
    }
    return BOOTSTRAP_ICON.test(icon) || CARE_ICONS.has(icon);
}

/**
 * Reads the setting value and keeps only valid links (at most 5) and uploaded icons (at most 20).
 *
 * @param {string|null} value Stored JSON
 * @returns {{links: Array<{title: string, url: string, icon: string}>, icons: string[], valid: boolean}}
 *   valid is false when the value cannot be read, has too many entries or any invalid entry
 */
function parseFooterLinks(value) {
    let parsed;
    try {
        parsed = JSON.parse(value);
    } catch {
        return {links: [], icons: [], valid: false};
    }
    const raw = Array.isArray(parsed) ? parsed : parsed?.links;
    const rawIcons = Array.isArray(parsed) ? [] : (parsed?.icons ?? []);
    if (!Array.isArray(raw) || !Array.isArray(rawIcons)) {
        return {links: [], icons: [], valid: false};
    }

    const links = [];
    let valid = raw.length <= MAX_FOOTER_LINKS;
    for (const entry of raw.slice(0, MAX_FOOTER_LINKS)) {
        const title = typeof entry?.title === "string" ? entry.title.trim() : "";
        const url = typeof entry?.url === "string" ? entry.url.trim() : "";
        if (!isAllowedUrl(url) || !isAllowedIcon(entry?.icon) || title.length > MAX_TITLE_LENGTH) {
            valid = false;
            continue;
        }
        links.push({title, url, icon: entry.icon});
    }

    const icons = rawIcons.slice(0, MAX_CUSTOM_ICONS)
        .filter((icon) => typeof icon === "string" && icon.startsWith("data:") && isAllowedIcon(icon));
    if (rawIcons.length > MAX_CUSTOM_ICONS || icons.length !== rawIcons.length) {
        valid = false;
    }
    return {links, icons, valid};
}

module.exports = {MAX_FOOTER_LINKS, MAX_CUSTOM_ICONS, parseFooterLinks, isAllowedUrl, isAllowedIcon};
