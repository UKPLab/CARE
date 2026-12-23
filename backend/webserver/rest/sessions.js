'use strict';

/**
 * Study sessions: list, start, finish, copy, delete, for /rest/v1/sessions and /rest/v1/studies/:idOrHash/sessions.
 *
 * REST-only: the dashboard keeps using its socket methods, which these functions mirror where noted
 * ("Mirrors …"). Called by the routes in routes/rest/.
 */

const TranslatableError = require("../../utils/TranslatableError");
const {canOf} = require('../utils/restHelpers');
const {getEmailContent} = require('../../utils/helper/email');
const {userCanViewStudy, userCanManageStudy} = require('./studies');
const {listableUsers, loadUsersByIds} = require('./users');

const SESSION_FIELDS = ['id', 'hash', 'studyId', 'userId', 'studyStepId', 'numberSteps', 'start', 'end', 'createdAt'];

/**
 * The session fields REST returns.
 *
 * @param {Object} session the study session row
 * @returns {Object} the public fields
 */
function publicSession(session) {
    return Object.fromEntries(SESSION_FIELDS.map((key) => [key, session[key] ?? null]));
}

/**
 * Sessions of one study, or the caller's own sessions when no study is given.
 * Someone who may see the study (userCanViewStudy) gets all its sessions. A participant with at least
 * one session in the study gets only their own. Anyone else is refused, like GET /studies/:idOrHash.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object} [data.study] the study row
 * @param {Object} options the REST options (models, can)
 * @returns {Promise<Array<Object>>} the sessions
 * @throws {TranslatableError} errors.rest.studyNoAccess when the caller may not see the study and has no session in it
 */
async function listStudySessions({userId, study}, options) {
    const models = options.models;
    if (!study) {
        return (await models['study_session'].getAllByKey('userId', userId)).map(publicSession);
    }
    const sessions = await models['study_session'].getAllByKey('studyId', study.id);
    if (await userCanViewStudy(canOf(options), userId, study)) {
        return sessions.map(publicSession);
    }
    const own = sessions.filter((session) => session.userId === userId);
    if (own.length === 0) {
        throw new TranslatableError('errors.rest.studyNoAccess');
    }
    return own.map(publicSession);
}

/**
 * One session: the caller's own, or any session of a study the caller may see.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object|null} data.session the study session row
 * @param {Object} options the REST options (models, can)
 * @returns {Promise<Object|null>} the session, or null when it does not exist
 * @throws {TranslatableError} errors.rest.sessionNoAccess
 */
async function getStudySession({userId, session}, options) {
    if (!session) {
        return null;
    }
    if (session.userId !== userId) {
        const study = await options.models['study'].getById(session.studyId);
        if (!(await userCanViewStudy(canOf(options), userId, study))) {
            throw new TranslatableError('errors.rest.sessionNoAccess');
        }
    }
    return publicSession(session);
}

/**
 * Soft-delete a session of a study the caller created, or any with studies.fullAccess on the token.
 * Mirrors the delete action of StudySessionTable.vue (appDataUpdate with deleted on study_session).
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object} data.session the study session row
 * @param {Object} options the REST options (models, transaction, can)
 * @returns {Promise<boolean>} true
 * @throws {TranslatableError} errors.rest.sessionNoAccess
 */
async function deleteStudySession({userId, session}, options) {
    const study = await options.models['study'].getById(session.studyId, {transaction: options.transaction});
    if (!(await userCanManageStudy(canOf(options), userId, study))) {
        throw new TranslatableError('errors.rest.sessionNoAccess');
    }
    await options.models['study_session'].deleteById(session.id, {transaction: options.transaction});
    return true;
}

/**
 * Load one of the caller's own sessions and lock its row until the transaction ends. A second start
 * or finish of the same session waits here, then sees the first one's start or end time, so the
 * time is set once and only one email goes out.
 *
 * @param {Object} models the database models
 * @param {number} userId the token owner's user id
 * @param {number} sessionId the study session id
 * @param {Object} transaction the Sequelize transaction
 * @returns {Promise<Object>} the session
 * @throws {TranslatableError} errors.rest.sessionNotFound or errors.rest.sessionNoAccess
 */
async function loadOwnSession(models, userId, sessionId, transaction) {
    const session = await models['study_session'].getById(sessionId, {transaction, lock: transaction.LOCK.UPDATE});
    if (!session) {
        throw new TranslatableError('errors.rest.sessionNotFound');
    }
    if (session.userId !== userId) {
        throw new TranslatableError('errors.rest.sessionNoAccess');
    }
    return session;
}

/**
 * Mirrors StudySessionSocket.sendSessionStartEmail and sendSessionFinishEmail, merged into one.
 *
 * @param {string} kind 'sessionStart' or 'sessionFinish'
 * @param {Object} session the study session row
 * @param {Object} options the REST options (models, server, logger)
 * @returns {Promise<void>}
 */
async function sendSessionEmail(kind, session, options) {
    const models = options.models;
    const study = await models['study'].getById(session.studyId);
    if (!study || !study.enableEmailNotifications || (kind === 'sessionFinish' && study.closed)) {
        return;
    }
    const owner = await models['user'].getById(study.userId);
    if (!owner || !owner.email) {
        options.logger.warn(`Cannot send ${kind} email: user ${study.userId} has no email`);
        return;
    }
    const baseUrl = await models['setting'].get('system.baseUrl') || 'localhost:3000';
    const context = {
        userId: study.userId,
        creatorId: study.userId,
        studyId: study.id,
        studySessionId: session.id,
        studySessionHash: session.hash,
        baseUrl,
    };
    if (kind === 'sessionFinish') {
        context.reviewLink = `http://${baseUrl}/review/${session.hash}`;
    }
    const content = await getEmailContent(`email.template.${kind}`, kind, context, models, options.logger);
    await options.server.sendMail(owner.email, content.subject, content.body, {isHtml: content.isHtml});
}

/**
 * Send the session email once the transaction has committed. Failures are logged.
 *
 * @param {string} kind 'sessionStart' or 'sessionFinish'
 * @param {Object} session the study session row
 * @param {Object} options the REST options (transaction, logger)
 * @returns {void}
 */
function emailAfterCommit(kind, session, options) {
    options.transaction.afterCommit(() => sendSessionEmail(kind, session, options)
        .catch((error) => options.logger.error(`Failed to send ${kind} email: ` + error)));
}

/**
 * Throw when no session of the study may start: a template, a closed study, or one whose start date
 * is still ahead. Checked here, not left to the model: its beforeCreate skips the check for new
 * sessions (parentStudySessionId is undefined there, not null), and its closed check also needs the
 * end date to have passed. The dashboard only hides the Start button; a script has no button.
 *
 * @param {Object|null} study the study row
 * @returns {void}
 * @throws {TranslatableError} errors.rest.studyNotEditable, errors.studies.studyClosed, or errors.studies.studyNotStarted
 */
function assertStudyCanStartSessions(study) {
    if (!study || study.template) {
        throw new TranslatableError('errors.rest.studyNotEditable');
    }
    if (study.closed) {
        throw new TranslatableError('errors.studies.studyClosed');
    }
    if (study.start !== null && study.start !== undefined && new Date() < new Date(study.start)) {
        throw new TranslatableError('errors.studies.studyNotStarted');
    }
}

/**
 * Start a new session in a study for the caller, or start one of their sessions that has not started.
 * Same result as studySessionStart.
 * Mirrors StudySessionSocket.startStudySession (studySessionStart). Differs: own sessions only; an
 * existing session gets the same study checks as a new one, a finished one is refused, and one that
 * already started comes back unchanged (its start time is kept), also when two starts arrive at once
 * (the row is locked). The session limits are not checked for an existing session, since it is
 * already counted.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {Object} [data.study] the study to start a new session in
 * @param {number} [data.sessionId] the own session to start instead
 * @param {Object} options the REST options (models, transaction, logger)
 * @returns {Promise<Object>} the session
 * @throws {TranslatableError} when the study cannot start sessions, the session is finished, or a limit is reached
 */
async function startStudySession({userId, study, sessionId}, options) {
    const models = options.models;
    const transaction = options.transaction;
    if (sessionId != null) {
        const existing = await loadOwnSession(models, userId, sessionId, transaction);
        if (existing.end) {
            throw new TranslatableError('errors.studies.studySession.alreadyFinished');
        }
        assertStudyCanStartSessions(await models['study'].getById(existing.studyId, {transaction}));
        if (existing.start != null) {
            return publicSession(existing);
        }
        const session = await models['study_session'].updateById(existing.id, {start: Date.now()}, {transaction});
        emailAfterCommit('sessionStart', session, options);
        return publicSession(session);
    }
    assertStudyCanStartSessions(study);
    await models['study_session'].checkSessionAvailability(study.id, userId, {transaction});
    const session = await models['study_session'].add({studyId: study.id, userId, start: Date.now()}, {transaction});
    emailAfterCommit('sessionStart', session, options);
    return publicSession(session);
}

/**
 * Finish one of the caller's sessions. Same result as studySessionFinish.
 * Mirrors StudySessionSocket.finishStudySession (studySessionFinish). Differs: own sessions only, and a
 * session that has not started cannot be finished.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {number} data.sessionId the study session id
 * @param {Object} options the REST options (models, transaction, logger)
 * @returns {Promise<Object>} the finished session
 * @throws {TranslatableError} when the session has not started, is already finished, or its study is closed
 */
async function finishStudySession({userId, sessionId}, options) {
    const models = options.models;
    const transaction = options.transaction;
    const session = await loadOwnSession(models, userId, sessionId, transaction);
    if (session.end) {
        throw new TranslatableError('errors.studies.studySession.alreadyFinished');
    }
    // The dashboard shows Finish only after Start; a script has no button.
    if (session.start == null) {
        throw new TranslatableError('errors.rest.sessionNotStarted');
    }
    const study = await models['study'].getById(session.studyId, {transaction});
    if (study && study.closed) {
        throw new TranslatableError('errors.studies.studySession.cannotFinishClosedStudy');
    }
    const updated = await models['study_session'].updateById(session.id, {end: Date.now()}, {transaction});
    emailAfterCommit('sessionFinish', updated, options);
    return publicSession(updated);
}

// At most this many user ids per copy request, the same cap as the bulk study ids (MAX_BULK_STUDY_IDS):
// each id is a session row and raises the study's session limit, all in one transaction.
const MAX_SESSION_COPY_USERS = 100;

/**
 * Give copies of a session to other users. Only someone who may manage the study can do this.
 * Raises the study's session limits the same way studySessionCopy does, but only limits above 0.
 * Mirrors StudySessionSocket.copyStudySession (studySessionCopy). Differs: manage right from the token, target users
 * must be users the caller may list, a closed study is refused, a limit of 0 (no limit) is kept instead of turned
 * into a fixed limit, and at most MAX_SESSION_COPY_USERS user ids (duplicates counted) are accepted per call.
 *
 * @param {Object} data
 * @param {number} data.userId the token owner's user id
 * @param {number} data.sessionId the session to copy
 * @param {number[]} data.userIds the users who get a copy
 * @param {Object} options the REST options (models, transaction, can)
 * @returns {Promise<Array<Object>>} the copies
 * @throws {TranslatableError} errors.rest.tooManySessionUserIds, errors.rest.sessionNotFound, errors.rest.sessionNoAccess,
 *   errors.studies.studyClosed, or errors.rest.userNotFound
 */
async function copyStudySession({userId, sessionId, userIds}, options) {
    if (userIds.length > MAX_SESSION_COPY_USERS) {
        throw new TranslatableError('errors.rest.tooManySessionUserIds', {max: MAX_SESSION_COPY_USERS});
    }
    const models = options.models;
    const transaction = options.transaction;
    const source = await models['study_session'].getById(sessionId, {transaction});
    if (!source) {
        throw new TranslatableError('errors.rest.sessionNotFound');
    }
    const study = await models['study'].getById(source.studyId, {transaction});
    if (!(await userCanManageStudy(canOf(options), userId, study))) {
        throw new TranslatableError('errors.rest.sessionNoAccess');
    }
    // A closed study's sessions cannot be started, so a copy there would be a session nobody can use.
    if (study.closed) {
        throw new TranslatableError('errors.studies.studyClosed');
    }
    const targets = [...new Set(userIds)];
    // Only users the caller may list, like the user table the dashboard's copy dialog picks from;
    // an id the caller may not list is answered like one that does not exist.
    await loadUsersByIds(models, targets, transaction, 'errors.rest.userNotFound');
    const listable = await listableUsers(models, targets,
        (roleName) => canOf(options)(`backend.socket.user.getUsers.${roleName}`), transaction);
    const hidden = targets.find((id) => !listable.has(id));
    if (hidden !== undefined) {
        throw new TranslatableError('errors.rest.userNotFound', {id: hidden});
    }
    // Only a set limit is raised: 0 and null mean no limit and stay so.
    const limits = {};
    if (study.limitSessionsPerUser > 0) {
        limits.limitSessionsPerUser = study.limitSessionsPerUser + 1;
    }
    if (study.limitSessions > 0) {
        limits.limitSessions = study.limitSessions + targets.length;
    }
    if (Object.keys(limits).length > 0) {
        await models['study'].updateById(study.id, limits, {transaction});
    }
    const copies = [];
    for (const id of targets) {
        copies.push(await models['study_session'].duplicateStudySession(source.id, {userId: id}, options));
    }
    return copies.map(publicSession);
}

module.exports = {
    MAX_SESSION_COPY_USERS,
    copyStudySession,
    deleteStudySession,
    finishStudySession,
    getStudySession,
    listStudySessions,
    startStudySession,
};
