"use strict";

const { Op } = require("sequelize");
const TranslatableError = require("../../TranslatableError");
const { QUEUE_STATUS } = require("../../triggerQueueStatus.js");
const { getTriggerWithCatalog } = require("./context.js");

const QUEUE_TABLE = "trigger_queue";
const NLP_HANDLER = "nlp_preprocess";
// All workers use this PostgreSQL advisory lock before claiming the singleton NLP service.
const NLP_CLAIM_LOCK_ID = 73190421;

/**
 * Converts a Date or non-empty timestamp string to an ISO-8601 string, or null.
 *
 * @param {Date|string|null|undefined} value Raw timestamp value.
 * @returns {string|null}
 */
function toIsoTimestamp(value) {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    return typeof value === "string" && value ? value : null;
}

/**
 * Returns a copy of a queue configuration with one attempt recorded in `attempts`.
 *
 * @param {Object|null|undefined} configuration Existing queue configuration JSONB.
 * @param {Object} entry Attempt record ({ attempt, status, startedAt, completedAt, errorMessage }).
 * @returns {Object}
 */
function recordAttemptHistory(configuration, entry) {
    const base = configuration && typeof configuration === "object" ? configuration : {};
    const existing = Array.isArray(base.attempts) ? base.attempts : [];
    const attempt = Number(entry?.attempt);
    if (!Number.isInteger(attempt) || attempt < 1) {
        return { ...base, attempts: existing };
    }

    const normalized = {
        attempt,
        status: entry.status,
        startedAt: toIsoTimestamp(entry.startedAt),
        completedAt: toIsoTimestamp(entry.completedAt),
        errorMessage: entry.errorMessage ?? null,
    };
    const filtered = existing.filter((item) => Number(item?.attempt) !== attempt);
    filtered.push(normalized);
    filtered.sort((a, b) => Number(a.attempt) - Number(b.attempt));
    return {
        ...base,
        attempts: filtered,
    };
}

/**
 * Backfills the current attempt into `configuration.attempts` when it has not been recorded yet.
 *
 * @param {Object} item Trigger queue item row.
 * @returns {Object|null} Updated configuration object, or null when no backfill is needed.
 */
function ensurePreviousAttemptRecorded(item) {
    const previousAttempt = Number(item.attemptCount || 0);
    const recordedAttempts = Array.isArray(item.configuration?.attempts)
        ? item.configuration.attempts
        : [];
    if (
        previousAttempt > 0
        && !recordedAttempts.some((entry) => Number(entry?.attempt) === previousAttempt)
    ) {
        return recordAttemptHistory(item.configuration, {
            attempt: previousAttempt,
            status: item.status,
            startedAt: item.startedAt,
            completedAt: item.completedAt,
            errorMessage: item.errorMessage ?? null,
        });
    }
    return null;
}

/**
 * Counts how many retries have been used since the most recent completed attempt.
 *
 * @param {Object} item Trigger queue item row.
 * @returns {number}
 */
function countRetriesUsed(item) {
    const attemptCount = Number(item.attemptCount || 0);
    const recordedAttempts = Array.isArray(item.configuration?.attempts)
        ? item.configuration.attempts
        : [];
    const lastCompletedAttempt = recordedAttempts.reduce((max, entry) => {
        if (entry?.status === QUEUE_STATUS.COMPLETED) {
            return Math.max(max, Number(entry.attempt || 0));
        }
        return max;
    }, 0);
    const attemptsSinceCompletion = Math.max(0, attemptCount - lastCompletedAttempt);
    return Math.max(0, attemptsSinceCompletion - 1);
}

/**
 * Creates a pending queue item for one matched trigger.
 *
 * @param {Object} server CARE server.
 * @param {Object} trigger Matched trigger.
 * @param {Object} context Resolved event context.
 * @param {Object} options Runtime options.
 * @returns {Promise<Object>}
 */
async function createQueueItem(server, trigger, context, options = {}) {
    return await server.db.models[QUEUE_TABLE].add({
        triggerId: trigger.id,
        status: QUEUE_STATUS.PENDING,
        userId: trigger.userId,
        configuration: {
            event: context,
            action: trigger.configuration?.action || {},
            handler: trigger.action?.configuration?.handler || null,
            attempts: [],
        },
        errorMessage: null,
        attemptCount: 0,
        startedAt: null,
        completedAt: null,
    }, { transaction: options.transaction });
}

/**
 * Loads a queue item by id.
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @param {Object} options Runtime options.
 * @returns {Promise<Object|undefined>}
 */
async function getQueueItem(server, queueItemId, options = {}) {
    return await server.db.models[QUEUE_TABLE].getById(
        queueItemId,
        { transaction: options.transaction }
    );
}

/**
 * Loads pending jobs in FIFO order.
 *
 * @param {Object} server CARE server.
 * @returns {Promise<Array<Object>>}
 */
async function getPendingQueueItems(server) {
    return await server.db.models[QUEUE_TABLE].findAll({
        where: { status: QUEUE_STATUS.PENDING, deleted: false },
        order: [["createdAt", "ASC"], ["id", "ASC"]],
        raw: true,
    });
}

/**
 * Loads running jobs for timeout recovery.
 *
 * @param {Object} server CARE server.
 * @returns {Promise<Array<Object>>}
 */
async function getRunningQueueItems(server) {
    return await server.db.models[QUEUE_TABLE].findAll({
        where: { status: QUEUE_STATUS.RUNNING, deleted: false },
        raw: true,
    });
}

/**
 * Claims a pending item while enforcing per-trigger and global NLP capacity.
 *
 * @param {Object} server CARE server.
 * @param {Object} item Pending queue item.
 * @param {Object|null} trigger Trigger row.
 * @param {string|null} handlerName Persisted action handler.
 * @returns {Promise<Object|null>} Claimed item, or null when another worker claimed it.
 */
async function claimQueueItem(server, item, trigger = null, handlerName = null) {
    return await server.db.sequelize.transaction(async (transaction) => {
        const queueModel = server.db.models[QUEUE_TABLE];

        if (trigger) {
            await server.db.models["trigger"].findOne({
                attributes: ["id"],
                where: { id: trigger.id },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });

            const runningCount = await queueModel.count({
                where: {
                    triggerId: trigger.id,
                    status: QUEUE_STATUS.RUNNING,
                    deleted: false,
                },
                transaction,
            });
            if (runningCount >= Number(trigger.parallelLimit ?? 1)) {
                return null;
            }
        }

        if (handlerName === NLP_HANDLER) {
            await server.db.sequelize.query(
                "SELECT pg_advisory_xact_lock(:lockId)",
                { replacements: { lockId: NLP_CLAIM_LOCK_ID }, transaction }
            );
            const runningNlpJobs = await queueModel.findAll({
                attributes: ["configuration"],
                where: { status: QUEUE_STATUS.RUNNING, deleted: false },
                transaction,
                raw: true,
            });
            if (runningNlpJobs.some((job) => (
                job.configuration?.handler === NLP_HANDLER
            ))) {
                return null;
            }
        }

        const [updatedCount] = await queueModel.update({
            status: QUEUE_STATUS.RUNNING,
            attemptCount: Number(item.attemptCount || 0) + 1,
            startedAt: new Date(),
            completedAt: null,
            errorMessage: null,
        }, {
            where: {
                id: item.id,
                status: QUEUE_STATUS.PENDING,
                deleted: false,
            },
            transaction,
        });

        return updatedCount
            ? await getQueueItem(server, item.id, { transaction })
            : null;
    });
}

/**
 * Completes or fails an item only while it is still running.
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @param {number} attemptCount Claimed attempt number.
 * @param {Object} data Completion fields.
 * @returns {Promise<Object|undefined>} Latest queue item.
 */
async function finishQueueItem(server, queueItemId, attemptCount, data) {
    const current = await getQueueItem(server, queueItemId);
    const updateData = { ...data };
    if (
        current
        && current.status === QUEUE_STATUS.RUNNING
        && Number(current.attemptCount) === Number(attemptCount)
    ) {
        updateData.configuration = recordAttemptHistory(current.configuration, {
            attempt: Number(attemptCount),
            status: data.status,
            startedAt: current.startedAt,
            completedAt: data.completedAt ?? null,
            errorMessage: data.errorMessage ?? null,
        });
    }

    await server.db.models[QUEUE_TABLE].update(updateData, {
        where: {
            id: queueItemId,
            status: QUEUE_STATUS.RUNNING,
            attemptCount,
            deleted: false,
        },
    });
    return await getQueueItem(server, queueItemId);
}

/**
 * Checks whether a queue item was cancelled during execution.
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @returns {Promise<boolean>}
 */
async function isQueueItemCancelled(server, queueItemId) {
    const item = await getQueueItem(server, queueItemId);
    return item?.status === QUEUE_STATUS.CANCELLED;
}

/**
 * Requeues a failed or cancelled job when retry limits allow it (or when overridden manually).
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @param {Object} [options={}] Runtime options.
 * @param {boolean} [options.ignoreMaxRetries=false] Allow manual admin retries past `trigger.maxRetries`.
 * @returns {Promise<Object>}
 * @throws {Error} If the item cannot be retried.
 */
async function retryQueueItem(server, queueItemId, options = {}) {
    const item = await getQueueItem(server, queueItemId, options);
    if (!item) {
        throw new TranslatableError("errors.triggers.queueItemNotFound");
    }

    const retryableStatuses = [QUEUE_STATUS.FAILED, QUEUE_STATUS.CANCELLED];
    if (!retryableStatuses.includes(item.status)) {
        throw new TranslatableError("errors.triggers.retryInvalidStatus");
    }

    const trigger = await getTriggerWithCatalog(server, item.triggerId, options);
    if (!trigger) {
        throw new TranslatableError("errors.triggers.associatedRuleNotFound");
    }

    if (!options.ignoreMaxRetries) {
        const retriesUsed = countRetriesUsed(item);
        if (retriesUsed >= Number(trigger.maxRetries || 0)) {
            throw new TranslatableError("errors.triggers.maxRetriesReached");
        }
    }

    const updatePayload = {
        status: QUEUE_STATUS.PENDING,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
    };
    const backfilledConfig = ensurePreviousAttemptRecorded(item);
    if (backfilledConfig) {
        updatePayload.configuration = backfilledConfig;
    }

    const [updatedCount] = await server.db.models[QUEUE_TABLE].update(updatePayload, {
        where: { id: item.id, status: { [Op.in]: retryableStatuses } },
        transaction: options.transaction,
    });
    if (!updatedCount) {
        throw new TranslatableError("errors.triggers.alreadyRetrying");
    }

    return await getQueueItem(server, item.id, options);
}

/**
 * Requeues a completed queue item in place while preserving its attempt history.
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @param {Object} options Runtime options.
 * @returns {Promise<Object>}
 * @throws {Error} If the item cannot be rerun.
 */
async function rerunQueueItem(server, queueItemId, options = {}) {
    const item = await getQueueItem(server, queueItemId, options);
    if (!item) {
        throw new TranslatableError("errors.triggers.queueItemNotFound");
    }
    if (item.status !== QUEUE_STATUS.COMPLETED) {
        throw new TranslatableError("errors.triggers.rerunInvalidStatus");
    }

    const trigger = await getTriggerWithCatalog(server, item.triggerId, options);
    if (!trigger) {
        throw new TranslatableError("errors.triggers.associatedRuleNotFound");
    }

    const updatePayload = {
        status: QUEUE_STATUS.PENDING,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
    };
    const backfilledConfig = ensurePreviousAttemptRecorded(item);
    if (backfilledConfig) {
        updatePayload.configuration = backfilledConfig;
    }

    const [updatedCount] = await server.db.models[QUEUE_TABLE].update(updatePayload, {
        where: {
            id: item.id,
            status: QUEUE_STATUS.COMPLETED,
            deleted: false,
        },
        transaction: options.transaction,
    });
    if (!updatedCount) {
        throw new TranslatableError("errors.triggers.rerunInvalidStatus");
    }

    return await getQueueItem(server, item.id, options);
}

/**
 * Cancels a pending or running queue item.
 *
 * @param {Object} server CARE server.
 * @param {number} queueItemId Queue item id.
 * @param {Object} options Runtime options.
 * @returns {Promise<Object>}
 * @throws {Error} If the item cannot be cancelled.
 */
async function cancelQueueItem(server, queueItemId, options = {}) {
    const item = await getQueueItem(server, queueItemId, options);
    if (!item) {
        throw new TranslatableError("errors.triggers.queueItemNotFound");
    }

    const cancellableStatuses = [QUEUE_STATUS.PENDING, QUEUE_STATUS.RUNNING];
    if (!cancellableStatuses.includes(item.status)) {
        throw new TranslatableError("errors.triggers.cancelInvalidStatus");
    }

    const completedAt = new Date();
    const updatePayload = {
        status: QUEUE_STATUS.CANCELLED,
        completedAt,
    };
    if (item.status === QUEUE_STATUS.RUNNING && Number(item.attemptCount || 0) > 0) {
        updatePayload.configuration = recordAttemptHistory(item.configuration, {
            attempt: Number(item.attemptCount),
            status: QUEUE_STATUS.CANCELLED,
            startedAt: item.startedAt,
            completedAt,
            errorMessage: item.errorMessage ?? null,
        });
    }

    const [updatedCount] = await server.db.models[QUEUE_TABLE].update(updatePayload, {
        where: {
            id: queueItemId,
            status: { [Op.in]: cancellableStatuses },
            deleted: false,
        },
        transaction: options.transaction,
    });
    if (!updatedCount) {
        throw new TranslatableError("errors.triggers.noLongerCancellable");
    }

    return await getQueueItem(server, queueItemId, options);
}

module.exports = {
    recordAttemptHistory,
    createQueueItem,
    getQueueItem,
    getPendingQueueItems,
    getRunningQueueItems,
    claimQueueItem,
    finishQueueItem,
    isQueueItemCancelled,
    retryQueueItem,
    rerunQueueItem,
    cancelQueueItem,
};
