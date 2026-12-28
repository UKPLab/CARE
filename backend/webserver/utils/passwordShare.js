'use strict';

/**
 * Sharing login details with users: link expiry rules and wording, setup-link and initial-password
 * emails, and the Moodle feedback text. Tokens and links themselves come from auth/utils.js.
 */

const { issuePasswordLink } = require('../auth/utils');
const { getEmailContent, getEmailFallbackContent } = require('../../utils/helper/email');

/** Longest link validity an admin can pick: one semester, counted as 180 days. */
const MAX_SETUP_LINK_HOURS = 180 * 24;

/**
 * Check that a password setup link validity is a whole number of hours within the allowed range.
 *
 * @param {*} hours Value sent by the client
 * @returns {boolean}
 */
function isValidSetupLinkHours(hours) {
    return Number.isInteger(hours) && hours >= 1 && hours <= MAX_SETUP_LINK_HOURS;
}

/**
 * Format a preset duration for message text, e.g. "12 hours", "1 day", "3 days" or "6 months".
 * Matches the labels of the admin's preset buttons.
 *
 * @param {number} hours
 * @returns {string}
 */
function formatLinkValidity(hours) {
    if (hours === MAX_SETUP_LINK_HOURS) {
        return '6 months';
    }
    if (hours % 24 === 0) {
        const days = hours / 24;
        return days === 1 ? '1 day' : `${days} days`;
    }
    return hours === 1 ? '1 hour' : `${hours} hours`;
}

/**
 * Format an expiry moment for message text as "yyyy/mm/dd HH:mm" in the server's time zone,
 * followed by the zone name, e.g. "2026/12/03 14:00 (GMT+1)".
 *
 * @param {number} time Expiry as milliseconds since epoch
 * @returns {string}
 */
function formatExpiryDate(time) {
    const date = new Date(time);
    const pad = (n) => String(n).padStart(2, '0');
    const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
        .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
    const text = `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return zone ? `${text} (${zone})` : text;
}

/**
 * Work out when a password setup link expires, from either a preset duration or an exact date the admin picked.
 *
 * @param {Object} choice Values sent by the client
 * @param {number} [choice.expiryHours] Preset duration in whole hours
 * @param {string} [choice.expiresAt] Exact expiry date (ISO string); used instead of expiryHours when set
 * @param {number} [now] Current time in ms, for tests
 * @returns {{hours: number, validity: string}|null} Hours until expiry and the wording for messages ("for 2 days" for a preset,
 *   "until 2026/12/24 18:30 (GMT+1)" for a picked date), or null if missing or out of range (1 hour to 180 days)
 */
function resolveLinkExpiry({ expiryHours, expiresAt } = {}, now = Date.now()) {
    if (expiresAt !== undefined && expiresAt !== null) {
        const time = new Date(expiresAt).getTime();
        if (Number.isNaN(time)) {
            return null;
        }
        const hours = (time - now) / 3600000;
        if (hours < 1 || hours > MAX_SETUP_LINK_HOURS) {
            return null;
        }
        return { hours, validity: `until ${formatExpiryDate(time)}` };
    }
    if (isValidSetupLinkHours(expiryHours)) {
        return { hours: expiryHours, validity: `for ${formatLinkValidity(expiryHours)}` };
    }
    return null;
}

/**
 * Email a user an existing link to set their password.
 *
 * @param {Server} server Main server instance
 * @param {Object} user User row; needs id, email and userName
 * @param {Object} mail
 * @param {string} mail.link Link to set the password
 * @param {string} mail.baseUrl Base URL of the app, for templates
 * @param {number} mail.expiryHours How long the link stays valid
 * @param {string} mail.settingKey Template setting key, e.g. "email.template.passwordReset"
 * @param {string} mail.fallbackKey Fallback file name in files/email-fallbacks, e.g. "passwordReset"
 * @param {Object} [mail.context] Extra template/fallback values
 * @returns {Promise<void>}
 * @throws {Error} If sending the mail fails
 */
async function mailPasswordLink(server, user, { link, baseUrl, expiryHours, settingKey, fallbackKey, context = {} }) {
    const content = await getEmailContent(settingKey, fallbackKey, {
        userId: user.id,
        userName: user.userName,
        baseUrl,
        link,
        tokenExpiry: expiryHours,
        ...context,
    }, server.db.models, server.logger);

    await server.sendMail(user.email, content.subject, content.body, { isHtml: content.isHtml });
}

/**
 * Issue a new password token for a user and email them a link to set their password.
 * Replaces any token the user had before, so older links stop working.
 *
 * @param {Server} server Main server instance
 * @param {Object} user User row; needs id, email and userName
 * @param {Object} mail Same as mailPasswordLink, without link and baseUrl
 * @returns {Promise<void>}
 * @throws {Error} If storing the token or sending the mail fails
 */
async function sendPasswordLinkMail(server, user, mail) {
    const { link, baseUrl } = await issuePasswordLink(server, user, mail.expiryHours);
    await mailPasswordLink(server, user, { ...mail, link, baseUrl });
}

/**
 * Email a user their stored initial password in plain text.
 * Always uses the fallback text: email templates can't show a password placeholder.
 *
 * @param {Server} server Main server instance
 * @param {Object} user User row; needs email, userName and initialPassword
 * @returns {Promise<void>}
 * @throws {Error} If reading the fallback or sending the mail fails
 */
async function sendInitialPasswordMail(server, user) {
    const baseUrl = await server.db.models['setting'].get('system.baseUrl') || 'localhost:3000';
    const content = await getEmailFallbackContent('accountPassword', {
        userName: user.userName,
        password: user.initialPassword,
        link: `http://${baseUrl}/login`,
    });
    await server.sendMail(user.email, content.subject, content.body, { isHtml: false });
}

/** How login details can be shared: the stored initial password, or a link to set a password. */
const SHARE_MODES = ['password', 'link'];

/**
 * Keep only whole-number user ids, without duplicates.
 *
 * @param {*} userIds Value sent by the client
 * @returns {number[]}
 */
function normalizeUserIds(userIds) {
    return Array.isArray(userIds) ? [...new Set(userIds.filter(Number.isInteger))] : [];
}

/**
 * Build the Moodle assignment feedback that shares each user's login details.
 * Users without an external ID (not from Moodle) or, in password mode, without a stored
 * initial password are reported instead of posted.
 *
 * @param {Server} server Main server instance
 * @param {number[]} userIds Requested user ids, in order
 * @param {Object[]} users User rows found for those ids
 * @param {Object} share
 * @param {'password'|'link'} share.mode What to post
 * @param {{hours: number, validity: string}} [share.expiry] Link expiry from resolveLinkExpiry, needed for mode "link"
 * @returns {Promise<{feedback: Array<{extId: string, text: string}>, sent: number[], failed: Array<{userId: number, message: string}>}>}
 */
async function buildMoodleLoginFeedback(server, userIds, users, { mode, expiry }) {
    const usersById = new Map(users.map((user) => [user.id, user]));
    const feedback = [];
    const sent = [];
    const failed = [];

    for (const userId of userIds) {
        const user = usersById.get(userId);
        if (!user) {
            failed.push({ userId, message: 'errors.users.userNotFound' });
        } else if (user.extId === null || user.extId === undefined || String(user.extId).trim() === '') {
            failed.push({ userId, message: 'errors.users.userHasNoExternalId' });
        } else if (mode === 'password') {
            if (!user.initialPassword) {
                failed.push({ userId, message: 'errors.users.userHasNoInitialPassword' });
            } else {
                feedback.push({ extId: user.extId, text: `Username: ${user.userName}\nPassword: ${user.initialPassword}` });
                sent.push(userId);
            }
        } else {
            try {
                const { link } = await issuePasswordLink(server, user, expiry.hours);
                feedback.push({
                    extId: user.extId,
                    text: `Username: ${user.userName}\nSet your password here: ${link}\nThis link is valid ${expiry.validity}.`,
                });
                sent.push(userId);
            } catch (error) {
                server.logger.error(`Failed to create password link for user ${userId}: ${error.message}`);
                failed.push({ userId, message: 'errors.users.failedToCreatePasswordLink' });
            }
        }
    }

    return { feedback, sent, failed };
}

module.exports = {
    SHARE_MODES,
    buildMoodleLoginFeedback,
    formatExpiryDate,
    formatLinkValidity,
    isValidSetupLinkHours,
    mailPasswordLink,
    normalizeUserIds,
    resolveLinkExpiry,
    sendInitialPasswordMail,
    sendPasswordLinkMail,
};
