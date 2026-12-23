const Socket = require("../Socket.js");
const TranslatableError = require("../../utils/TranslatableError");
const {statsWindow} = require("../../utils/helper/queryTableStats.js");

/**
 * Handle logs through websocket
 *
 * @author Dennis Zyska
 * @type {LoggerSocket}
 * @class LoggerSocket
 */
class LoggerSocket extends Socket {

    /**
     * Log a message received from the client, if frontend logging is enabled via environment variables
     *
     * @socketEvent log
     * @param {Object} data The log entry payload.
     * @param {string} data.level The log level (e.g., 'info', 'warn', 'error').
     * @param {string} data.message The primary message to be logged.
     * @param {Object} data.meta Optional metadata to include with the log entry.
     * @param {Object} options Additional configuration parameters.
     * @returns {Promise<void>} A promise that resolves (with no value) once the log attempt is complete.
     */
    async log(data, options) {
        if (process.env.LOGGING_ALLOW_FRONTEND === 'true') {
            if (data.meta) {
                this.logger.log(data.level, data.message, data.meta);
            } else {
                this.logger.log(data.level, data.message);
            }
        }
    }

    /**
     * Get log messages. 
     * 
     * This operation is restricted to users with administrator privileges.
     *
     * @socketEvent logGetAll
     * @param data The log entry selection criteria
     * @param data.filter An object defining filters for the log entries (e.g., by level or source).
     * @param data.order An array specifying the order of the results.
     * @param data.limit The maximum number of log entries to return.
     * @param data.page Log entry page
     * @param options Additional configuration parameters.
     * @returns Promise<void>} A promise that resolves (with no value) once the logs have been sent to the client, or immediately if the user is not an admin.
     */
    async getAllLogs(data, options) {
        if (await this.isAdmin()) {
            this.socket.emit("logAll", await this.updateCreatorName(await this.models['log'].getLogs(data)));
        }
    }

    /**
     * Statistics of a log table for the rows its dashboard table shows: the same search chips and
     * free text (Socket#resolveQueryTableScope). A closed time range (`..`) also gets the previous
     * period of the same length, for the change shown on the counts. Shared by the Logs and API
     * logs statistics; the model counts (getStats).
     *
     * @param {string} table autoTable with a static getStats
     * @param {string} timeKey filter key of its time chip
     * @param {Object} data
     * @param {Object} [data.query] the table query: { search, columnFilters }
     * @param {string} [data.timeZone] IANA time zone of the viewer for hour / day buckets
     * @returns {Promise<Object>} see the model's getStats
     */
    async getTableStats(table, timeKey, data) {
        const raw = data?.query && typeof data.query === "object" ? data.query : {};
        const columnFilters = raw.columnFilters && typeof raw.columnFilters === "object" && !Array.isArray(raw.columnFilters)
            ? raw.columnFilters
            : {};
        const query = {
            search: typeof raw.search === "string" ? raw.search : "",
            columnFilters,
        };
        const scope = await this.resolveQueryTableScope({table, query});
        const window = statsWindow(columnFilters[timeKey]);

        let previousWhere = null;
        if (window.closed) {
            const length = window.to.getTime() - window.from.getTime();
            const previousFrom = new Date(window.from.getTime() - length);
            const previousQuery = {
                ...query,
                columnFilters: {
                    ...columnFilters,
                    [timeKey]: {operator: "..", value: [previousFrom.toISOString(), window.from.toISOString()]},
                },
            };
            previousWhere = (await this.resolveQueryTableScope({table, query: previousQuery})).where;
        }

        return this.models[table].getStats({
            where: scope.where,
            previousWhere,
            from: window.from,
            to: window.to,
            timeZone: data?.timeZone,
        });
    }

    /**
     * Statistics of the Logs dashboard for the rows its table shows. Restricted to
     * administrators, like the log table.
     *
     * @socketEvent logStatsGet
     * @param {Object} data
     * @param {Object} [data.query] the table query: { search, columnFilters }
     * @param {string} [data.timeZone] IANA time zone of the viewer for hour / day buckets
     * @returns {Promise<Object>} see Log.getStats
     * @throws {TranslatableError} when the user is not an administrator
     */
    async getLogStats(data) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.permission.noPermissionToAccesData");
        }
        return this.getTableStats("log", "timestamp", data);
    }

    /**
     * Statistics of the API logs dashboard (requests made with API keys) for the rows its table
     * shows. Restricted to administrators, like the page.
     *
     * @socketEvent apiRequestLogStatsGet
     * @param {Object} data
     * @param {Object} [data.query] the table query: { search, columnFilters }
     * @param {string} [data.timeZone] IANA time zone of the viewer for hour / day buckets
     * @returns {Promise<Object>} see ApiRequestLog.getStats
     * @throws {TranslatableError} when the user is not an administrator
     */
    async getApiRequestLogStats(data) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.permission.noPermissionToAccesData");
        }
        return this.getTableStats("api_request_log", "createdAt", data);
    }

    init() {
        this.createSocket("log", this.log, {}, false);
        this.createSocket("logStatsGet", this.getLogStats, {}, false);
        this.createSocket("apiRequestLogStatsGet", this.getApiRequestLogStats, {}, false);
        this.createSocket("logGetAll", this.getAllLogs, {}, false);
    }
}

module.exports = LoggerSocket;