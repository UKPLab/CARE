const TranslatableError = require("../../utils/TranslatableError");
const Service = require("../Service.js");
const Socket = require("../Socket.js");
const fs = require("fs");
const path = require("path");
const UPLOAD_PATH = `${__dirname}/../../../files`;

/**
 * BackgroundTaskService - manages background tasks and status
 * @class
 * @author Manu Sundar Raj Nandyal, Dennis Zyska
 * @classdesc A service to handle background tasks such as preprocessing documents.
 * @extends Service
 */
module.exports = class BackgroundTaskService extends Service {
    constructor(server) {
        super(server, {
            cmdTypes: [
                "getBackgroundTask",
                "startPreprocessing",
                "cancelPreprocessing",
                "confirmCompletion",
                "setResult",
                "subscribeBackgroundTaskUpdates",
                "unsubscribeBackgroundTaskUpdates"
            ],
            resTypes: [
                "backgroundTaskUpdate"
            ]
        });

        this.backgroundTask = {};
        this.requestIds = [];
        this.preprocessItems = [];
        this.subscriptionClients = [];
    }

    /**
     * Overwrite method to handle incoming commands
     * @param client
     * @param {string} command
     * @param {object} data
     */
    async command(client, command, data) {
        switch (command) {
            case "getBackgroundTask":
                return await this.getBackgroundTask(client);
            case "startPreprocessing":
                return await this.startPreprocessing(client, data);
            case "cancelPreprocessing":
                return await this.cancelPreprocessing(client);
            case "confirmCompletion":
                return await this.confirmCompletion(client);
            case "subscribeBackgroundTaskUpdates":
                this.subscriptionClients.push(client);
                return;
            case "unsubscribeBackgroundTaskUpdates":
                this.subscriptionClients = this.subscriptionClients.filter(c => c !== client);
                return;
            default:
                return await super.command(client, command, data);
        }
    }

    /**
     * Get the current background task status and send it to the requesting client
     * @param {object} client - The client requesting the background task status
     */
    async getBackgroundTask(client) {
        this.send(client, "backgroundTaskUpdate", this.backgroundTask);
    }

    /**
     * Clean up subscription when client disconnects
     * @param {object} client - The client that disconnected
     */
    async disconnectClient(client) {
        this.subscriptionClients = this.subscriptionClients.filter(c => c !== client);
        await super.disconnectClient(client);
    }

    /**
     * Start preprocessing of submissions by orchestrating the preprocessing workflow
     * @param {object} client - The client initiating the preprocessing
     * @param {object} preprocessingData - Contains skillName, skillParameterMappings, baseFileParameter, and baseFiles
     * @param {string} preprocessingData.skillName - The skill to apply
     * @param {object} preprocessingData.skillParameterMappings - Parameter mappings with table and fileIds
     * @param {string} preprocessingData.baseFileParameter - The base file parameter name
     * @param {object} preprocessingData.baseFiles - Base file selections for validation
     * @returns {object} Contains count of processed items
     * @throws {Error} When validation fails or user lacks permissions
     */
    async startPreprocessing(client, preprocessingData) {
        const documentSocket = this.server.availSockets[client.socket.id]?.DocumentSocket;
        if (!documentSocket) {
            this.server.logger.error("No DocumentSocket found for client");
            throw new TranslatableError("errors.backgroundTask.noDocumentSocketForClient");
        }

        if (!preprocessingData || !preprocessingData.skillName || !preprocessingData.skillParameterMappings) {
            throw new TranslatableError("errors.backgroundTask.invalidPreprocessRequest");
        }

        if (!(await documentSocket.isAdmin())) {
            throw new TranslatableError("errors.permission.noPreprocessSubmissionPermission");
        }

        const activePreprocess = this.backgroundTask.preprocess;
        if (activePreprocess && !activePreprocess.cancelled && !activePreprocess.completed) {
            throw new TranslatableError("errors.backgroundTask.alreadyRunning");
        }

        await this.initializePreprocessingState();

        await this.prepareProcessingItems(preprocessingData);

        for (const item of this.preprocessItems) {

            if (this.backgroundTask.preprocess && this.backgroundTask.preprocess.cancelled) {
                break;
            }

            try {
                const nlpInput = await this.prepareNlpInput(item);

                if (!nlpInput || Object.keys(nlpInput).length === 0) {
                    const message = `No valid NLP input prepared for item ${item.requestId}`;
                    if (preprocessingData.failOnItemError) {
                        this.recordPreprocessingError(message, item);
                    }
                    this.server.logger.error(message);
                    continue;
                }

                item.nlpInput = nlpInput;
                await this.sendNlpRequest(documentSocket, item);

                const nlpResult = await this.waitForNlpResult(item.requestId);

                if (!this.backgroundTask.preprocess.cancelled && nlpResult) {
                    await this.saveNlpResult(documentSocket, item, nlpResult);
                } else if (!nlpResult) {
                    this.server.logger.warn(`Timeout: No NLP result received for request ${item.requestId}`);
                }

            } catch (err) {
                if (preprocessingData.failOnItemError) {
                    this.recordPreprocessingError(err.message || String(err), item);
                }
                this.sendAll("backgroundTaskUpdate", this.backgroundTask);
                this.server.logger.error(`Error processing item ${item.requestId}: ${err.message}`, err);
            }

            if (this.backgroundTask.preprocess && this.backgroundTask.preprocess.requests) {
                delete this.backgroundTask.preprocess.requests[item.requestId];
                if (this.backgroundTask.preprocess.currentRequestId === item.requestId) {
                    this.backgroundTask.preprocess.currentRequestId = null;
                }
                this.sendAll("backgroundTaskUpdate", this.backgroundTask);
            }
        }

        if (!Object.keys(this.backgroundTask.preprocess.requests).length) {
            this.backgroundTask.preprocess.currentRequestId = null;
            // Only set completed if not cancelled - cancelled processes should clear state immediately
            if (!this.backgroundTask.preprocess.cancelled) {
                this.backgroundTask.preprocess.completed = true;
            } else {
                delete this.backgroundTask.preprocess;
            }
        }
        this.sendAll("backgroundTaskUpdate", this.backgroundTask);

        const errors = this.backgroundTask.preprocess?.errors || [];
        if (preprocessingData.failOnItemError && errors.length) {
            throw new Error(errors.map((err) => err.message).join("; "));
        }

        return {count: this.preprocessItems.length};
    }

    /**
     * Initialize the preprocessing state and notify clients
     */
    async initializePreprocessingState() {
        this.requestIds = [];
        this.preprocessItems = [];

        const nlpTimeout = await this.server.db.models['setting'].get("service.nlp.timeout");

        this.backgroundTask.preprocess = {
            cancelled: false,
            completed: false,
            requests: {},
            currentSubmissionsCount: 0,
            currentRequestId: null,
            batchStartTime: Date.now(),
            errors: [],  // Track all errors that occurred
            nlpTimeout
        };
        this.sendAll("backgroundTaskUpdate", this.backgroundTask);
    }

    /**
     * Record one preprocessing item error without duplicating the same request/message pair.
     *
     * @param {string} message Error message to display in preprocessing state
     * @param {Object} item Preprocessing item metadata
     */
    recordPreprocessingError(message, item = {}) {
        if (!this.backgroundTask.preprocess) return;
        const existing = this.backgroundTask.preprocess.errors || [];
        const alreadyRecorded = existing.some((err) => err.requestId === item.requestId && err.message === message);
        if (alreadyRecorded) return;

        existing.push({
            message,
            requestId: item.requestId,
            submissionId: item.submissionId,
            documentId: item.documentId,
            timestamp: Date.now()
        });
        this.backgroundTask.preprocess.errors = existing;
    }

    /**
     * Prepare the list of items to be processed based on the new generalized data structure
     * @param {object} preprocessingData - The preprocessing data from ApplySkillModal
     * @param {string} preprocessingData.skillName - The skill name to apply
     * @param {object} preprocessingData.skillParameterMappings - Parameter mappings with table and fileIds
     * @param {string} preprocessingData.baseFileParameter - The base file parameter name
     * @param {object} preprocessingData.baseFiles - Base file selections for validation
     */
    async prepareProcessingItems(preprocessingData) {
        const {skillName, skillParameterMappings, baseFileParameter, baseFiles} = preprocessingData;

        if (!skillParameterMappings) {
            throw new TranslatableError("errors.submission.noSkillParameterMappings");
        }

        this.preprocessItems = [];
        this.requestIds = [];

        const parameterNames = Object.keys(skillParameterMappings);
        const parameterValues = parameterNames.map(paramName =>
            skillParameterMappings[paramName].fileIds.map(fileId => ({
                paramName,
                fileId,
                table: skillParameterMappings[paramName].table
            }))
        );

        const combinations = this.getCartesianProduct(parameterValues);

        for (const combination of combinations) {
            const requestId = this.server.uuidv4 ? this.server.uuidv4() : require('uuid').v4();
            this.requestIds.push(requestId);

            const baseParamData = combination.find(c => c.paramName === baseFileParameter);
            const baseFileId = baseParamData ? baseParamData.fileId : null;
            const baseFileTable = baseParamData ? baseParamData.table : null;

            const item = {
                requestId,
                skillName,
                combination,
                baseFileParameter,
                baseFiles,
                submissionId: baseFileTable === 'submission' ? baseFileId : null,
                documentId: baseFileTable === 'document' ? baseFileId : null
            };

            this.preprocessItems.push(item);
            this.backgroundTask.preprocess.requests[requestId] = {
                combination: combination.map(c => `${c.paramName}:${c.fileId}`).join(','),
                skillName,
                submissionId: item.submissionId,
                documentId: item.documentId,
                startTime: null
            };
        }

        this.backgroundTask.preprocess.currentSubmissionsCount = this.preprocessItems.length;
        this.sendAll("backgroundTaskUpdate", this.backgroundTask);
    }

    /**
     * Compute the Cartesian product of arrays
     * @param {Array<Array>} arrays - An array of arrays to compute the product of
     * @returns {Array<Array>} The Cartesian product as an array of arrays
     */
    getCartesianProduct(arrays) {
        return arrays.reduce((acc, curr) => {
            const result = [];
            acc.forEach(accItem => {
                curr.forEach(currItem => {
                    result.push([...accItem, currItem]);
                });
            });
            return result;
        }, [[]]);
    }

    /**
     * Prepare NLP input for a single processing item
     * @param {object} item - The processing item
     * @returns {object} The prepared NLP input data
     */
    async prepareNlpInput(item) {
        const {combination} = item;
        const nlpInput = {};

        for (const paramData of combination) {
            const {paramName, fileId, table} = paramData;

            switch (table) {
                case "submission":
                    nlpInput[paramName] = {
                        type: "serviceReplacement",
                        input: {
                            submissionId: fileId,
                            type: "submission"
                        }
                    }
                    break;
                case "document":
                    nlpInput[paramName] = {
                        type: "serviceReplacement",
                        input: {
                            documentId: fileId,
                            type: "document"
                        }
                    }
                    break;
                case "configuration":
                    nlpInput[paramName] = {
                        type: "serviceReplacement",
                        input: {
                            configurationId: fileId,
                            type: "configuration"
                        }
                    }
                    break;
                case "assessment":
                    // an assessment version: rubrics and criteria with their occurrence keys
                    nlpInput[paramName] = {
                        type: "serviceReplacement",
                        input: {
                            assessmentId: fileId,
                            type: "assessmentVersion"
                        }
                    }
                    break;
                default:
                    this.server.logger.warn(`Unknown type: ${table} for parameter: ${paramName}`);
            }
        }

        return nlpInput;
    }

    /**
     * Send an NLP request for a preprocessing item
     * @param {object} documentSocket - The document socket for the client
     * @param {object} item - The preprocessing item containing request details
     */
    async sendNlpRequest(documentSocket, item) {
        if (this.server.services['NLPService']) {
            this.backgroundTask.preprocess.requests[item.requestId].startTime = Date.now();
            this.backgroundTask.preprocess.currentRequestId = item.requestId;
            this.sendAll("backgroundTaskUpdate", this.backgroundTask);
            this.server.services['NLPService'].backgroundRequest(documentSocket, {
                id: item.requestId,
                name: item.skillName,
                data: item.nlpInput,
                clientId: 0
            });
        }
    }

    /**
     * Wait for NLP result until a result is received or preprocessing is cancelled
     * If a result is not received, it continues to wait indefinitely until cancelled
     * @param {string} requestId - The request id to wait for
     * @param {number} intervalMs - Polling interval in milliseconds (default: 200ms)
     * @returns {Promise<object|null>} The NLP result or null if cancelled/timeout
     */
    async waitForNlpResult(requestId, intervalMs = 200) {
        const start = Date.now(); // TODO: This can be used to show the start time of the request
        return await new Promise((resolve, reject) => {
            const interval = setInterval(() => {
                if (this.backgroundTask.preprocess && this.backgroundTask.preprocess.cancelled) {
                    clearInterval(interval);
                    resolve(null);
                    return;
                }
                const result = this.backgroundTask?.preprocess?.nlpResult;
                if (result && result.id === requestId) {
                    clearInterval(interval);
                    delete this.backgroundTask.preprocess.nlpResult;
                    resolve(result);
                }
                const error = this.backgroundTask?.preprocess?.nlpError;
                if (error) {
                    clearInterval(interval);
                    delete this.backgroundTask.preprocess.nlpError;
                    reject(error.error?.message);
                }

            }, intervalMs);
        });
    }

    /**
     * Save NLP result to the database
     * @param {object} documentSocket - The document socket for the client
     * @param {object} item - The preprocessing item containing file information and skill
     * @param {object} nlpResult - The NLP result data to save
     */
    async saveNlpResult(documentSocket, item, nlpResult) {
        try {
            const {combination, baseFileParameter, baseFiles} = item;

            const baseParamData = combination.find(param => param.paramName === baseFileParameter);
            if (!baseParamData) {
                this.server.logger.error(`Base file parameter '${baseFileParameter}' not found in combination`);
                return;
            }

            const {table, fileId} = baseParamData;
            let baseFileToSave = null;

            if (table === 'submission') {
                const submission = await this.server.db.models['submission'].findByPk(fileId, {raw: true});
                if (!submission) {
                    this.server.logger.error(`Submission ${fileId} not found`);
                    return;
                }

                if (!submission.validationConfigurationId || !baseFiles || !baseFiles[submission.validationConfigurationId]) {
                    this.server.logger.warn(`Submission ${fileId} does not have a valid validation configuration id or base file mapping`);
                    return;
                }

                const baseFileType = baseFiles[submission.validationConfigurationId];

                const docTypeKey = `DOC_TYPE_${baseFileType.toUpperCase()}`;
                const docTypeValue = this.server.db.models['document'].docTypes[docTypeKey];

                if (docTypeKey in this.server.db.models['document'].docTypes) {
                    const doc = await this.server.db.models['document'].findOne({
                        where: {
                            submissionId: fileId,
                            type: docTypeValue
                        },
                        raw: true
                    });
                    baseFileToSave = doc ? doc.id : null;
                } else {
                    this.server.logger.warn(`Unknown document type: ${baseFileType} (looking for ${docTypeKey})`);
                    return;
                }
            } else if (table === 'document') {
                baseFileToSave = fileId;
            } else {
                this.server.logger.warn(`Unsupported base table type for saving results: ${table}`);
                return;
            }

            if (!baseFileToSave) {
                this.server.logger.warn(`No valid document found to save results for request ${item.requestId}`);
                return;
            }

            const resultData = nlpResult.data || {};

            await Promise.all(
                Object.keys(resultData).map(key =>
                    this.server.db.models['document_data'].upsertData({
                        userId: documentSocket.userId,
                        documentId: baseFileToSave,
                        studySessionId: null,
                        studyStepId: null,
                        key: `nlpRequest_${item.skillName}_${key}`,
                        value: resultData[key]
                    }, {})
                )
            );
        } catch (saveErr) {
            this.server.logger.error(`Error saving NLP results for request ${item.requestId}: ${saveErr.message}`, saveErr);
        }
    }

    /**
     * Cancel preprocessing by setting the cancelled flag to true and clearing all requests
     * @param {object} client - The client requesting cancellation
     * @returns {string} Success message
     * @throws {Error} When user lacks admin rights or no active preprocessing
     */
    async cancelPreprocessing(client) {
        const documentSocket = this.server.availSockets[client.socket.id]?.DocumentSocket;
        if (!documentSocket || !(await documentSocket.isAdmin())) {
            throw new TranslatableError("errors.submission.missingAdminRights");
        }
        if (!this.backgroundTask.preprocess) {
            throw new TranslatableError("errors.submission.noActivePreprocessing");
        }

        this.backgroundTask.preprocess.cancelled = true;
        this.backgroundTask.preprocess.requests = {};
        this.backgroundTask.preprocess.currentSubmissionsCount = 0;
        this.sendAll("backgroundTaskUpdate", this.backgroundTask);

        return "Preprocessing cancelled successfully.";
    }

    /**
     * Confirm completion by clearing the preprocess state after admin reviews results
     * @param {object} client - The client requesting confirmation
     * @returns {string} Success message
     * @throws {Error} When user lacks admin rights or no completed preprocessing
     */
    async confirmCompletion(client) {
        const preprocess = this.backgroundTask.preprocess;
        if (!preprocess?.completed) {
            throw new TranslatableError("errors.backgroundTask.noCompletedPreprocessing");
        }

        const documentSocket = this.server.availSockets[client.socket.id]?.DocumentSocket;
        if (!(documentSocket && await Socket.prototype.isAdmin.call(documentSocket))) {
            throw new TranslatableError("errors.backgroundTask.confirmCompletionMissingAdminRights");
        }

        delete this.backgroundTask.preprocess;
        this.sendAll("backgroundTaskUpdate", this.backgroundTask);

        return "Preprocessing completion confirmed.";
    }

    /**
     * Handles incoming results from the NLP and updates backgroundTask.preprocess
     * @param state
     * @param {object} data - The data forwarded by the NLPService
     */
    async setResult(data) {
        if (this.backgroundTask.preprocess && this.backgroundTask.preprocess.requests && !this.backgroundTask.preprocess.cancelled) {
            if (data) {
                this.backgroundTask.preprocess.nlpResult = {...data};
            } else {
                this.logger.error("setResult command received without result data.");
            }
        }
    }

    /**
     * Handles error logging for the service
     * @param {object} data - The error data forwarded by the NLPService
     */
    async setError(data) {
        if (this.backgroundTask.preprocess && this.backgroundTask.preprocess.requests && !this.backgroundTask.preprocess.cancelled) {
            if (data) {
                // Set current error for waitForNlpResult to catch
                this.backgroundTask.preprocess.nlpError = {...data};
                
                // Also add to persistent errors array with context
                const currentRequestId = this.backgroundTask.preprocess.currentRequestId;
                const currentRequest = currentRequestId ? this.backgroundTask.preprocess.requests[currentRequestId] : null;
                
                this.backgroundTask.preprocess.errors.push({
                    message: data.error?.key || data.error?.message || "errors.server.unknownError",
                    params: data.error?.params,
                    requestId: currentRequestId,
                    submissionId: currentRequest?.submissionId,
                    documentId: currentRequest?.documentId,
                    timestamp: Date.now()
                });
                
                this.sendAll("backgroundTaskUpdate", this.backgroundTask);
            } else {
                this.logger.error("setResult command received without result data.");
            }
        }
    }

    /**
     * Send data to all subscribed clients
     * @param {string} type The type of data that is being sent
     * @param {object} data The data to send
     */
    async sendAll(type, data) {
        for (const client of this.subscriptionClients) {
            try {
                client.socket.emit("serviceRefresh", {service: this.constructor.name, type: type, data: data});
            } catch (err) {
                this.server.logger.error(`Error sending data to client ${client.socket.id}: ${err.message}`, err);
                // Remove client from subscription list on error
                this.subscriptionClients = this.subscriptionClients.filter(c => c !== client);
            }
        }
    }

}