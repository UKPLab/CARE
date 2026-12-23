'use strict';

const {Op} = require('sequelize');
const {getEmailContent} = require('../../utils/helper/email');
const {
    API_TOKENS_VIEW_RIGHT,
    hasOnlyGuestRole,
    isApiTokensEnabled,
    loadExpiryWarningDays,
    userHasRight,
} = require('./apiTokenAuth');

/**
 * Expiry warning mails for API keys. Once a day, every key that expires within one of the
 * thresholds (system.auth.apiTokens.expiryWarningFirstDays and expiryWarningSecondDays, 7 and 1
 * by default, 0 turns one off) gets one mail to its owner per threshold. api_token.expiryWarnedDays holds the smallest threshold already warned for, so no
 * mail goes out twice, also across restarts and several server processes: the row is claimed with a
 * conditional update before the mail is sent, and released again when sending fails.
 *
 * Configuration (env): API_TOKEN_EXPIRY_INTERVAL_MS (default one day), API_TOKEN_EXPIRY_FIRST_RUN_MS
 * (delay of the first run after start, default one minute). Never started under NODE_ENV=test; tests
 * call runOnce directly.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

let _firstRun = null;
let _timer = null;

/**
 * The text of "days left" in the fallback mail.
 *
 * @param {number} daysLeft whole days left, rounded up
 * @returns {string}
 */
function daysLeftText(daysLeft) {
    return daysLeft <= 1 ? 'in less than a day' : `in ${daysLeft} days`;
}

/**
 * Send the warnings that are due now. Skips keys that are revoked, already expired, or without an
 * expiry; owners who are deleted, have no email address, or may no longer use API keys (they lost
 * the API keys right, or only the guest role is left: their keys do not work anyway); and
 * everything while API keys are off, no threshold is set, or no mail server is configured.
 *
 * @param {Server} server main server instance (uses server.db, server.sendMail, server.mailer, server.logger)
 * @param {Date} [now] the current time
 * @returns {Promise<Object>} {sent, skipped, failed} counts, or {skipped: reason} when nothing ran
 */
async function runOnce(server, now = new Date()) {
    const models = server.db.models;
    if (!isApiTokensEnabled(await models['setting'].get('system.auth.apiTokens.enabled'))) {
        return {skipped: 'disabled'};
    }
    const thresholds = await loadExpiryWarningDays(models);
    if (thresholds.length === 0) {
        return {skipped: 'noThresholds'};
    }
    if (!server.mailer) {
        // Without a mail server sendMail only logs; the keys stay unmarked for when mail is set up.
        return {skipped: 'noMailer'};
    }

    const largest = thresholds[thresholds.length - 1];
    const tokens = await models['api_token'].findAll({
        where: {
            deleted: false,
            expiresAt: {[Op.gt]: now, [Op.lte]: new Date(now.getTime() + largest * DAY_MS)},
        },
        attributes: ['id', 'userId', 'name', 'prefix', 'expiresAt', 'expiryWarnedDays'],
        order: [['expiresAt', 'ASC']],
        raw: true,
    });

    const result = {sent: 0, skipped: 0, failed: 0};
    if (tokens.length === 0) {
        return result;
    }
    const baseUrl = (await models['setting'].get('system.baseUrl')) || 'localhost:3000';
    const owners = await models['user'].findAll({
        where: {id: [...new Set(tokens.map((token) => token.userId))]},
        attributes: ['id', 'userName', 'email', 'deleted'],
        raw: true,
    });
    const ownerById = new Map(owners.map((owner) => [owner.id, owner]));
    const allowedByUser = new Map();

    for (const token of tokens) {
        const left = new Date(token.expiresAt).getTime() - now.getTime();
        // The smallest threshold the key is inside of, e.g. 6 days left with 7 and 1 gives 7.
        const threshold = thresholds.find((days) => left <= days * DAY_MS);
        if (token.expiryWarnedDays !== null && token.expiryWarnedDays <= threshold) {
            continue;
        }
        const owner = ownerById.get(token.userId);
        if (!owner || owner.deleted || !owner.email) {
            result.skipped++;
            continue;
        }
        if (!allowedByUser.has(owner.id)) {
            // The same rule as a Bearer request (loadTokenAccess): admin or the API keys right, not guest-only.
            allowedByUser.set(owner.id, !(await hasOnlyGuestRole(models, owner.id))
                && await userHasRight(models, owner.id, API_TOKENS_VIEW_RIGHT));
        }
        if (!allowedByUser.get(owner.id)) {
            result.skipped++;
            continue;
        }

        // Claim the warning first, so a parallel run (another process) cannot send it as well.
        const [claimed] = await models['api_token'].update({expiryWarnedDays: threshold}, {
            where: {
                id: token.id,
                deleted: false,
                [Op.or]: [{expiryWarnedDays: null}, {expiryWarnedDays: {[Op.gt]: threshold}}],
            },
        });
        if (claimed !== 1) {
            continue;
        }

        try {
            const daysLeft = Math.max(1, Math.ceil(left / DAY_MS));
            const content = await getEmailContent(
                'email.template.apiTokenExpiry',
                'apiTokenExpiry',
                {
                    userId: owner.id,
                    userName: owner.userName,
                    tokenName: token.name,
                    tokenPrefix: token.prefix,
                    // tokenExpiry is the "Email - General" placeholder; here it is the expiry time.
                    tokenExpiry: new Date(token.expiresAt).toUTCString(),
                    daysLeft: daysLeftText(daysLeft),
                    baseUrl,
                    link: `http://${baseUrl}/dashboard/api_tokens`,
                },
                models,
                server.logger
            );
            await server.sendMail(owner.email, content.subject, content.body, {isHtml: content.isHtml});
            result.sent++;
        } catch (err) {
            result.failed++;
            server.logger.error(`API key expiry warning for key ${token.id} failed: ${err}`);
            // Release the claim, so the next run tries again.
            await models['api_token'].update({expiryWarnedDays: token.expiryWarnedDays}, {
                where: {id: token.id, expiryWarnedDays: threshold},
            }).catch((releaseError) => server.logger.error('Failed to release API key expiry warning: ' + releaseError));
        }
    }
    return result;
}

/**
 * Start the daily run (first run shortly after start). Does nothing under NODE_ENV=test or when
 * already running.
 *
 * @param {Server} server main server instance
 */
function start(server) {
    if (process.env.NODE_ENV === 'test' || _timer || _firstRun) {
        return;
    }
    const intervalMs = parseInt(process.env.API_TOKEN_EXPIRY_INTERVAL_MS || String(DAY_MS), 10);
    const firstRunMs = parseInt(process.env.API_TOKEN_EXPIRY_FIRST_RUN_MS || '60000', 10);
    const run = () => runOnce(server).then((result) => {
        if (result.sent || result.failed) {
            server.logger.info(`API key expiry warnings: ${result.sent} sent, ${result.failed} failed`);
        }
    }).catch((err) => server.logger.error('API key expiry warnings failed: ' + err));
    _firstRun = setTimeout(() => {
        _firstRun = null;
        run();
        _timer = setInterval(run, intervalMs);
        _timer.unref?.();
    }, firstRunMs);
    _firstRun.unref?.();
    server.logger.debug(`Started API key expiry warnings (interval ${intervalMs} ms).`);
}

/**
 * Stop the daily run.
 */
function stop() {
    clearTimeout(_firstRun);
    clearInterval(_timer);
    _firstRun = null;
    _timer = null;
}

module.exports = {start, stop, runOnce};
