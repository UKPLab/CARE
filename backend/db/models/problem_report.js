'use strict';
const fs = require("fs");
const path = require("path");
const MetaModel = require("../MetaModel.js");
const {Op} = require("sequelize");

const ATTACHMENT_PATH = path.join(__dirname, "..", "..", "..", "files", "problem_reports");
const ATTACHMENT_ID_PATTERN = /^[0-9a-f]{32}$/;
const ATTACHMENT_EXT_PATTERN = /^[a-z0-9]{1,10}$/;

/**
 * Problem report submitted from the floating Report button.
 *
 * Deliberately not an autoTable: reports are read and written only through
 * ProblemReportSocket, which lets every user submit, only administrators read,
 * and keeps generic appDataUpdate writes away from this table.
 *
 * @author Akash Gundapuneni
 */
module.exports = (sequelize, DataTypes) => {
    class ProblemReport extends MetaModel {
        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            ProblemReport.belongsTo(models["user"], {
                foreignKey: "userId",
                as: "user",
            });
        }

        /**
         * Find a user's report created from the same opened form (duplicate submit protection).
         *
         * @param {number} userId Reporter
         * @param {string} clientRequestId Client-generated form id
         * @param {Object} [options={}] Sequelize options (transaction)
         * @returns {Promise<Object|null>}
         */
        static async getByClientRequestId(userId, clientRequestId, options = {}) {
            return await this.findOne({
                where: {userId, clientRequestId},
                raw: true,
                transaction: options.transaction,
            });
        }

        /**
         * Count a user's reports created since the given time.
         *
         * @param {number} userId Reporter
         * @param {Date} since Start of the window
         * @param {Object} [options={}] Sequelize options (transaction)
         * @returns {Promise<number>}
         */
        static async countSince(userId, since, options = {}) {
            return await this.count({
                where: {userId, deleted: false, createdAt: {[Op.gte]: since}},
                transaction: options.transaction,
            });
        }

        /**
         * One page of non-deleted reports, newest first.
         *
         * @param {number} page Zero-based page
         * @param {number} limit Page size
         * @returns {Promise<{rows: Object[], count: number}>}
         */
        static async getPage(page, limit) {
            return await this.findAndCountAll({
                where: {deleted: false},
                order: [["createdAt", "DESC"], ["id", "DESC"]],
                limit,
                offset: page * limit,
                raw: true,
            });
        }

        /**
         * Export reports by decreasing ID so concurrent inserts cannot shift pages.
         * @param {number|null} beforeId Exclusive cursor, or null for the first page.
         * @param {number} limit Page size.
         * @returns {Promise<{rows: Object[], nextCursor: number|null}>} Rows and continuation.
         */
        static async getExportPage(beforeId, limit) {
            const rows = await this.findAll({
                where: {deleted: false, ...(beforeId === null ? {} : {id: {[Op.lt]: beforeId}})},
                order: [["id", "DESC"]],
                limit: limit + 1,
                raw: true,
            });
            const page = rows.slice(0, limit);
            return {rows: page, nextCursor: rows.length > limit ? page[page.length - 1].id : null};
        }

        /**
         * Lock and permanently destroy a non-deleted report inside a transaction,
         * returning its stored attachment metadata for post-commit file cleanup.
         *
         * @param {number} id Report id
         * @param {Object} [options={}] Sequelize options (transaction)
         * @returns {Promise<Object[]|null>} Attachment entries, or null when not found
         */
        static async destroyWithAttachments(id, options = {}) {
            const queryOptions = {where: {id, deleted: false}, transaction: options.transaction};
            if (options.transaction?.LOCK?.UPDATE) {
                queryOptions.lock = options.transaction.LOCK.UPDATE;
            }
            const report = await this.findOne(queryOptions);
            if (!report) {
                return null;
            }
            const attachments = Array.isArray(report.attachments) ? report.attachments : [];
            await report.destroy({transaction: options.transaction, skipAttachmentCleanup: true});
            return attachments;
        }

        /**
         * Resolve a stored attachment entry to its path under files/problem_reports.
         *
         * @param {Object} attachment Attachment metadata ({id, extension})
         * @returns {string|null} Absolute file path, or null when metadata is invalid
         */
        static attachmentFilePath(attachment) {
            if (!attachment || typeof attachment.id !== "string" || typeof attachment.extension !== "string") {
                return null;
            }
            if (!ATTACHMENT_ID_PATTERN.test(attachment.id) || !ATTACHMENT_EXT_PATTERN.test(attachment.extension)) {
                return null;
            }
            return path.join(ATTACHMENT_PATH, `${attachment.id}.${attachment.extension}`);
        }

        /**
         * Remove stored attachment files from disk. Missing files are ignored.
         *
         * @param {Object[]} attachments Attachment metadata entries
         * @param {Object|null} [logger=null] Optional logger for unexpected fs errors
         * @returns {Promise<void>}
         */
        static async deleteAttachmentFiles(attachments, logger = null) {
            const paths = (Array.isArray(attachments) ? attachments : [])
                .map((attachment) => this.attachmentFilePath(attachment))
                .filter(Boolean);
            if (paths.length === 0) return;
            const results = await Promise.allSettled(paths.map((filePath) => fs.promises.rm(filePath, {force: true})));
            results.forEach((result, index) => {
                if (result.status === "rejected" && logger) {
                    logger.warn(`Failed to remove problem report attachment ${path.basename(paths[index])}: ${result.reason?.code || result.reason?.message}`);
                }
            });
        }
    }

    ProblemReport.init({
        userId: DataTypes.INTEGER,
        clientRequestId: DataTypes.STRING,
        problemTypes: DataTypes.JSONB,
        blocked: DataTypes.BOOLEAN,
        frequency: DataTypes.STRING,
        description: DataTypes.TEXT,
        context: DataTypes.JSONB,
        diagnostics: DataTypes.JSONB,
        activity: DataTypes.JSONB,
        databaseHealth: DataTypes.JSONB,
        attachments: DataTypes.JSONB,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: 'problem_report',
        tableName: 'problem_report',
        hooks: {
            afterDestroy: async (report, options) => {
                if (options?.skipAttachmentCleanup) return;
                const attachments = Array.isArray(report?.attachments) ? report.attachments : [];
                if (attachments.length === 0) return;
                const cleanup = () => ProblemReport.deleteAttachmentFiles(attachments);
                if (options?.transaction) {
                    options.transaction.afterCommit(cleanup);
                } else {
                    await cleanup();
                }
            },
        },
    });
    ProblemReport.ATTACHMENT_PATH = ATTACHMENT_PATH;
    ProblemReport.ATTACHMENT_ID_PATTERN = ATTACHMENT_ID_PATTERN;
    return ProblemReport;
};
