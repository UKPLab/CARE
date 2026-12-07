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
export function enrichTriggerLogRow(item, { triggersById, submissionsById, assignmentsById, usersById, flagByValue, deletedTriggerLabel }) {
  const row = { ...item };
  const eventContext = item.configuration?.event || {};
  const trigger = triggersById[item.triggerId];
  row.triggerName = trigger ? trigger.name : deletedTriggerLabel;

  const submissionId = item.submissionId ?? eventContext.submissionId ?? null;
  const submission = submissionId != null ? submissionsById[submissionId] : null;
  row.submissionId = submissionId;

  const assignmentId = submission?.assignmentId ?? item.submissionAssignmentId ?? eventContext.assignmentId ?? null;
  const assignment = assignmentId != null ? assignmentsById[assignmentId] : null;
  row.assignmentId = assignmentId;
  row.assignmentName = assignment?.name
    || eventContext.assignmentName
    || (assignmentId != null ? `#${assignmentId}` : "-");

  const submitterId = submission?.userId ?? item.submissionUserId ?? eventContext.userId ?? null;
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
