import assert from "node:assert/strict";
import { describe, it } from "node:test";
import JSZip from "jszip";
import Papa from "papaparse";
import { reportsArchive, reportsCsv, MISSING_ATTACHMENTS_FILE } from "../../src/assets/problemReportExport.js";

const t = (key) => key;
const FILES_COLUMN = "problemReport.admin.attachmentFiles";
const COUNT_COLUMN = "problemReport.summary.attachments";

/**
 * Parse the CSV stored in an export archive.
 * @param {JSZip} zip Loaded archive.
 * @returns {Promise<Object[]>} Rows keyed by header.
 */
async function csvRows(zip) {
    const csv = await zip.file("problem-reports.csv").async("string");
    return Papa.parse(csv.replace(/^﻿/, ""), { header: true, skipEmptyLines: true }).data;
}

describe("problem report archive with failing attachments", () => {
    it("keeps exporting after a failed attachment and lists only archived paths in the CSV", async () => {
        const reports = [
            { id: 7, description: "First", attachments: [{ id: "a", name: "ok.png" }, { id: "b", name: "gone.png" }] },
            { id: 6, description: "Second", attachments: [{ id: "c", name: "video.mp4" }] },
        ];
        const calls = [];
        const { archive, missing } = await reportsArchive(reports, t, async (request) => {
            calls.push(request.attachmentId);
            if (request.attachmentId === "b") throw new Error("Attachment not found");
            return { file: new TextEncoder().encode(request.attachmentId) };
        });

        // Every attachment is still requested once; the failure does not stop later ones.
        assert.deepEqual(calls, ["a", "b", "c"]);
        assert.deepEqual(missing, [{
            reportId: 7, attachmentId: "b", path: "attachments/report-7/2-gone.png", reason: "Attachment not found",
        }]);

        const zip = await JSZip.loadAsync(archive);
        const rows = await csvRows(zip);
        const listed = rows.flatMap((row) => row[FILES_COLUMN].split("\n").filter(Boolean));
        assert.deepEqual(listed, ["attachments/report-7/1-ok.png", "attachments/report-6/1-video.mp4"]);
        for (const path of listed) {
            assert.ok(zip.file(path), `${path} is referenced in the CSV but missing from the ZIP`);
        }
        assert.equal(zip.file("attachments/report-7/2-gone.png"), null);
        // The count column still shows how many attachments the report has.
        assert.equal(rows[0][COUNT_COLUMN], "2");

        const listing = await zip.file(MISSING_ATTACHMENTS_FILE).async("string");
        const lines = listing.trim().split("\n");
        assert.equal(lines.length, 2);
        assert.deepEqual(lines[1].split("\t"), ["7", "b", "attachments/report-7/2-gone.png", "Attachment not found"]);
    });

    it("treats an empty response as missing and keeps reasons on one line", async () => {
        const { archive, missing } = await reportsArchive(
            [{ id: 1, attachments: [{ id: "x", name: "x.png" }, { id: "y", name: "y.png" }] }],
            t,
            async ({ attachmentId }) => {
                if (attachmentId === "x") return {};
                throw new Error("line one\nline\ttwo");
            },
        );
        assert.equal(missing.length, 2);
        const zip = await JSZip.loadAsync(archive);
        const lines = (await zip.file(MISSING_ATTACHMENTS_FILE).async("string")).trim().split("\n");
        assert.equal(lines.length, 3);
        assert.equal(lines[2].split("\t")[3], "line one line two");
        assert.equal((await csvRows(zip))[0][FILES_COLUMN], "");
    });

    it("CSV without missing paths lists every attachment", () => {
        const rows = Papa.parse(reportsCsv([{ id: 3, attachments: [{ id: "a", name: "a.png" }] }], t), { header: true }).data;
        assert.equal(rows[0][FILES_COLUMN], "attachments/report-3/1-a.png");
    });
});
