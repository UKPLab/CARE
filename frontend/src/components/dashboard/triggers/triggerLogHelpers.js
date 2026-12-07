import { resolveApiMessage, translateMaybeKey } from "@/assets/utils";

/**
 * Formats a submitter for a single table column as "username (<userid>)".
 *
 * @param {Object|null|undefined} user User row from Vuex.
 * @param {number|string|null|undefined} userId Fallback submitter id.
 * @returns {string}
 */
export function formatUserDisplay(user, userId) {
  const resolvedId = user?.id ?? userId;
  if (user?.userName && resolvedId != null) {
    return `${user.userName} (${resolvedId})`;
  }
  if (user?.userName) {
    return user.userName;
  }
  if (resolvedId != null) {
    return `#${resolvedId}`;
  }
  return "-";
}

/**
 * Sorts trigger logs newest-first by createdAt (falling back to startedAt), breaking ties by id DESC.
 *
 * @param {Object} a First log row.
 * @param {Object} b Second log row.
 * @returns {number}
 */
export function compareLogsNewestFirst(a, b) {
  const timeA = new Date(a.createdAt || a.startedAt || 0).getTime() || 0;
  const timeB = new Date(b.createdAt || b.startedAt || 0).getTime() || 0;
  if (timeB !== timeA) {
    return timeB - timeA;
  }
  return Number(b.id || 0) - Number(a.id || 0);
}

/**
 * Translates a persisted trigger error payload (JSON i18n object, i18n key, or plain text).
 *
 * @param {string|null|undefined} value Persisted errorMessage value.
 * @param {string} [fallback=""] Fallback string when value is empty.
 * @returns {string}
 */
export function resolveStoredTriggerError(value, fallback = "") {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (parsed?.key) return resolveApiMessage(parsed);
  } catch (_error) {
    // Legacy trigger failures are stored as plain text or an i18n key.
  }
  return translateMaybeKey(value);
}

/**
 * Enriches one trigger_queue row with trigger, assignment, submitter, status flags, and error text.
 *
 * @param {Object} item Raw trigger_queue row.
 * @param {Object} lookups Lookup maps and translation strings.
 * @returns {Object}
 */
export function enrichTriggerLogRow(item, { triggersById, assignmentsById, usersById, flagByValue, deletedTriggerLabel }) {
  const row = { ...item };
  const eventContext = item.configuration?.event || {};
  const trigger = triggersById[item.triggerId];
  row.triggerName = trigger ? trigger.name : deletedTriggerLabel;

  const assignmentId = eventContext.assignmentId ?? null;
  const assignment = assignmentId != null ? assignmentsById[assignmentId] : null;
  row.assignmentId = assignmentId;
  row.assignmentName = assignment?.name
    || eventContext.assignmentName
    || (assignmentId != null ? `#${assignmentId}` : "-");

  const submitterId = eventContext.userId ?? null;
  const submitter = submitterId != null ? usersById[submitterId] : null;
  row.submitterId = submitterId;
  row.userDisplay = formatUserDisplay(submitter, submitterId);

  const statusFlags = flagByValue[item.status] || [];
  row.canRetry = statusFlags.includes("canRetry");
  row.canRerun = statusFlags.includes("canRerun");
  row.hasError = statusFlags.includes("hasError") || !!item.errorMessage;
  row.canCancel = statusFlags.includes("canCancel");
  row.errorSummary = resolveStoredTriggerError(item.errorMessage);
  row.errorDisplay = row.errorSummary || "-";

  return row;
}

/**
 * Builds newest-first attempt history rows for a trigger_queue entry, combining persisted
 * `configuration.attempts` with an in-progress or legacy current attempt when not yet recorded.
 *
 * @param {Object|null|undefined} item Raw trigger_queue row.
 * @returns {Array<Object>}
 */
export function buildAttemptHistoryRows(item) {
  if (!item) return [];
  const byAttempt = new Map();
  const recorded = Array.isArray(item.configuration?.attempts)
    ? item.configuration.attempts
    : [];

  for (const entry of recorded) {
    const attempt = Number(entry?.attempt);
    if (!Number.isInteger(attempt) || attempt < 1) continue;
    byAttempt.set(attempt, {
      attempt,
      status: entry.status,
      startedAt: entry.startedAt ?? null,
      completedAt: entry.completedAt ?? null,
      errorMessage: entry.errorMessage ?? null,
    });
  }

  const currentAttempt = Number(item.attemptCount || 0);
  if (currentAttempt > 0 && !byAttempt.has(currentAttempt)) {
    byAttempt.set(currentAttempt, {
      attempt: currentAttempt,
      status: item.status,
      startedAt: item.startedAt ?? null,
      completedAt: item.completedAt ?? null,
      errorMessage: item.errorMessage ?? null,
    });
  }

  return [...byAttempt.values()]
    .sort((a, b) => b.attempt - a.attempt)
    .map((entry) => ({
      ...entry,
      errorDisplay: resolveStoredTriggerError(entry.errorMessage, "-"),
    }));
}
