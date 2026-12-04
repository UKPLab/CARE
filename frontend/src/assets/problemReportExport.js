import Papa from "papaparse";
import JSZip from "jszip";
import { choiceLabel } from "./problemReport.js";

/**
 * Fetch reports in descending ID order without shifting offsets during new submissions.
 * @param {Function} fetchPage Fetches {rows, nextCursor} for {beforeId, limit}.
 * @returns {Promise<Object[]>} Reports present along the cursor traversal.
 * @throws {Error} When any page request fails.
 */
export async function collectReports(fetchPage) {
    const limit = 100;
    const reports = [];
    let beforeId = null;
    do {
        const result = await fetchPage({ beforeId, limit });
        reports.push(...result.rows);
        beforeId = result.nextCursor;
    } while (beforeId !== null);
    return reports;
}

/**
 * @param {Object} report Owning report.
 * @param {Object} attachment Attachment with its server-normalized name.
 * @param {number} index Zero-based position within the report.
 * @returns {string} Unique relative ZIP path also used in the CSV.
 */
function attachmentPath(report, attachment, index) {
    const name = (attachment.name || "attachment").replace(/[^\p{L}\p{N}._-]/gu, "_").replace(/^\.+/, "_");
    return `attachments/report-${report.id}/${index + 1}-${name}`;
}

/** Name of the archive entry listing attachments that could not be downloaded. */
export const MISSING_ATTACHMENTS_FILE = "missing_attachments.txt";

/**
 * List the attachments left out of the archive, one tab-separated line each.
 * @param {Object[]} missing Entries with reportId, attachmentId, path and reason.
 * @returns {string} Plain-text listing with a header line.
 */
function missingAttachmentsText(missing) {
    const clean = (value) => String(value ?? "").replace(/[\t\r\n]+/g, " ");
    const lines = missing.map((entry) => [entry.reportId, entry.attachmentId, entry.path, entry.reason].map(clean).join("\t"));
    return ["reportId\tattachmentId\tpath\treason", ...lines].join("\n") + "\n";
}

/**
 * Keep the CSV and its referenced attachments together in one archive.
 * Attachments are fetched one at a time; one that cannot be downloaded is
 * skipped and listed in missing_attachments.txt instead of cancelling the export.
 * Its path is left out of the CSV so every listed path exists in the ZIP.
 * @param {Object[]} reports Reports to export.
 * @param {Function} t Translation function.
 * @param {Function} fetchAttachment Fetches binary file data by report/attachment ID.
 * @returns {Promise<{archive: Uint8Array, missing: Object[]}>} ZIP bytes and the skipped
 *   attachments ({reportId, attachmentId, path, reason}).
 * @throws {Error} When the archive itself cannot be generated.
 */
export async function reportsArchive(reports, t, fetchAttachment) {
    const zip = new JSZip();
    const missing = [];
    for (const report of reports) {
        for (const [index, attachment] of (report.attachments || []).entries()) {
            const path = attachmentPath(report, attachment, index);
            try {
                const data = await fetchAttachment({ reportId: report.id, attachmentId: attachment.id });
                if (data?.file === undefined || data?.file === null) {
                    throw new Error("Empty attachment response");
                }
                zip.file(path, data.file);
            } catch (error) {
                missing.push({ reportId: report.id, attachmentId: attachment.id, path, reason: error?.message || String(error) });
            }
        }
    }
    zip.file("problem-reports.csv", "\uFEFF" + reportsCsv(reports, t, new Set(missing.map((entry) => entry.path))));
    if (missing.length > 0) {
        zip.file(MISSING_ATTACHMENTS_FILE, missingAttachmentsText(missing));
    }
    return { archive: await zip.generateAsync({ type: "uint8array" }), missing };
}

/**
 * Export list fields with full descriptions and spreadsheet-safe CSV quoting.
 * @param {Object[]} reports Reports to export.
 * @param {Function} t Translation function.
 * @param {Set<string>} [missingPaths] Archive paths of attachments that were not downloaded;
 *   they are left out of the attachment files column (the attachment count stays the stored total).
 * @returns {string} CSV with headers, including attachment paths.
 */
export function reportsCsv(reports, t, missingPaths = new Set()) {
    const fields = [
        t('problemReport.admin.columns.id'), t('problemReport.summary.reportedAt'),
        t('problemReport.summary.submittedAt'), t('problemReport.admin.columns.reporter'),
        t('problemReport.summary.problemTypes'), t('problemReport.summary.blocked'),
        t('problemReport.summary.frequency'), t('problemReport.summary.page'),
        t('problemReport.summary.description'), t('problemReport.summary.attachments'),
        t('problemReport.admin.attachmentFiles'),
    ];
    const data = reports.map((report) => [
        report.id, report.context?.reportedAt || report.createdAt, report.createdAt,
        report.creator_name || report.userId,
        (report.problemTypes || []).map((type) => choiceLabel(t, "problemTypes", type)).join(", "),
        report.blocked === null || report.blocked === undefined ? "" : t(report.blocked ? 'problemReport.form.yes' : 'problemReport.form.no'),
        report.frequency ? choiceLabel(t, "frequencies", report.frequency) : "",
        report.context?.page || "", report.description, (report.attachments || []).length,
        (report.attachments || []).map((attachment, index) => attachmentPath(report, attachment, index))
            .filter((path) => !missingPaths.has(path)).join("\n"),
    ]);
    return Papa.unparse({ fields, data }, { escapeFormulae: true });
}
