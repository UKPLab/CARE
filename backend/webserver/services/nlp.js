const {io: io_client} = require("socket.io-client");
const Service = require("../Service.js");
const fs = require("fs").promises;
const path = require("path");
const yaml = require('js-yaml')
const {assessmentVersionContent} = require("../../utils/helper/assessmentPromptContent.js");


/**
 * Hold connection and data for external NLP service
 *
 * @class
 * @author Dennis Zyska, Nils Dycke, Marina Sakharova
 * @classdesc A service that connects to an external NLP service via socket.io.
 * @extends Service
 */
module.exports = class NLPService extends Service {
    constructor(server) {
        super(server, {
            cmdTypes: [
                "skillGetAll",
                "skillGetConfig"
            ],
            resTypes: [
                "skillUpdate",
                "skillConfig",
                "skillResults"
            ]
        });

        this.retryDelay = 10000; //default delay between connection attempts

        this.skills = [];
        this.timer = null;

        this.nlpSocket = null;
    }

    /**
     * Overwrite the init method to connect to the NLP service
     */
    async init() {
        if (await this.server.db.models['setting'].get("service.nlp.enabled") === "false") {
            this.logger.info("NLP is deactivated! Change service.nlp.enabled setting in the DB.");
            if (await this.server.db.models['setting'].get("service.nlp.test.fallback") === "true") {
                await this.loadFallbacks();
            }
            return;
        }

        // load settings from db
        this.retryDelay = await this.server.db.models['setting'].get("service.nlp.retryDelay");
        this.url = await this.server.db.models['setting'].get("service.nlp.url");
        this.token = await this.server.db.models['setting'].get("service.nlp.token");
        this.timeout = await this.server.db.models['setting'].get("service.nlp.timeout");
        this.fallback = await this.server.db.models['setting'].get("service.nlp.test.fallback");


        // reset
        await this.reset();

        // connect to nlp broker
        this.nlpSocket = await this.connect();

        //setup timer to periodically clean the info cache
        const self = this;
        this.timer = setInterval(() => {
            self.info = null;
        }, 300 * 1000);
    }

    /**
     * Overwrite the destroy method to disconnect from the NLP service
     */
    async reset() {
        if (this.timer) {
            clearInterval(this.timer);
        }
        if (this.nlpSocket) {
            this.nlpSocket.disconnect();
            this.nlpSocket = null;
        }
        this.skills = [];
    }

    /**
     * Connect to the NLP service
     */
    async connect() {
        const self = this;

        const nlpSocket = io_client(this.url,
            {
                auth: {token: this.token},
                reconnection: true,
                timeout: this.timeout,
            }
        );

        // Handle connection errors
        nlpSocket.on("connect_error", async () => {
            if (self.fallback === "true") {
                await self.loadFallbacks();
                self.sendAll("skillUpdate", self.skills);
            }
            setTimeout(() => {
                if (nlpSocket) {
                    nlpSocket.connect();
                }
            }, self.retryDelay);

        });

        // Handle reconnection attempts
        nlpSocket.on("reconnection_attempt", () => {
            self.logger.error("Broker Reconnection attempt...");
        });

        // establishing a connection
        nlpSocket.on("connect", function () {
            self.logger.info(`Connection to NLP server established: ${self.nlpSocket.connected}`);

            // if connection established, get information about the NLP Service
            self.skills = [];
            self.nlpSocket.emit("skillGetAll");
        });

        // deal with broken connection
        nlpSocket.on("disconnect", async () => {
            self.logger.error(`Connection to NLP server disrupted: ${!self.nlpSocket.connected}`);
            if (self.fallback === "true") {
                await self.loadFallbacks();
                self.sendAll("skillUpdate", self.skills);
            }
        });

        // receives a list of objects, where each indicates a skill name and the number of nodes that provide it
        // we store this information in the this.skills attribute to keep track of available skills.
        nlpSocket.on("skillUpdate", async (data) => {
            // update cache with deep copy of data
            const skills = JSON.parse(JSON.stringify(data));
            self.#updateSkillCache(skills);

            // Broker may connect with zero live nodes — fall back to local SDF skills.
            if (self.skills.length === 0 && self.fallback === "true") {
                await self.loadFallbacks();
            } else {
                // check for configs for skills without them
                self.skills.filter(s => !self.#hasConfig(s))
                    .map(s => nlpSocket.emit("skillGetConfig", {name: s.name}));
            }

            self.sendAll("skillUpdate", self.skills);
        });

        nlpSocket.on("skillConfig", (data) => {
            // update config for skill
            self.#updateSkillConfigCache(data);
        });

        nlpSocket.on("skillResults", (data) => {
            if (data.clientId === 0) {
                delete data.clientId;
                this.server.services['BackgroundTaskService'].setResult(data);
            } else {
                const client = self.getClient(data.clientId);
                delete data.clientId;
                if (client) {
                    self.send(client, "skillResults", data);
                }
            }
        });

        nlpSocket.on("error", (data) => {
            if ('clientId' in data && data.clientId === 0) {
                delete data.clientId;
                this.server.services['BackgroundTaskService'].setError(data);
            }
            this.logger.error("The error happened in the nlp service", data)
        });

        nlpSocket.connect();
        return nlpSocket;
    }

    /**
     * Send client the current skill list
     * @param client
     * @param data
     */
    async connectClient(client, data) {
        // Broker can be connected yet still have no skills; load SDF fallbacks so
        // clients (SkillSelector) receive NLP skills alongside AI hooks.
        if (this.skills.length === 0 && this.fallback === "true") {
            await this.loadFallbacks();
        }
        await this.send(client, "skillUpdate", this.skills);
        await super.connectClient(client, data);
    }

    /**
     * Update the skill cache
     * @param updatedSkills
     */
    #updateSkillCache(updatedSkills) {
        const upSkills = updatedSkills.map(s => s.name);

        // discard prior entries on update
        this.skills = this.skills.filter(e => !upSkills.includes(e.name));

        // add new skills or add updated skill, as long as they have connected nodes.
        // this implicitly discards skills with no connected nodes, because they were erased in the prior step
        this.skills = this.skills.concat(updatedSkills.filter(s => s.nodes > 0));
    }

    /**
     * Update the skill cache with a configuraiton for a skill
     * @param config the config for a skill to be updated
     */
    #updateSkillConfigCache(config) {
        const skillToUpdate = config.name;

        this.skills = this.skills.map(s => {
            if (s.name === skillToUpdate) { // replace config for matching skills (leave nodes untouched)
                s.config = config;
                return s;
            } else { //leave unchanged, if skill does not match config
                return s;
            }
        });
    }


    /**
     * Returns true, if the given skill has non-trivial (name, nodes always given) config.
     *
     * @param skill
     * @returns {boolean}
     */
    #hasConfig(skill) {
        return "config" in skill && Object.entries(skill.config).length > 0;
    }

    /**
     * Overwrite the destroy method to disconnect from the NLP service
     */
    async close() {
        await this.reset();
    }

    /**
     * Overwrite method to handle incoming commands
     * @param client
     * @param {string} command
     * @param {object} data
     */
    async command(client, command, data) {
        if (command === "skillGetAll") {
            // send all skills with config
            await this.send(client, "skillUpdate", this.skills.filter(s => this.#hasConfig(s)));
        } else if (command === "skillGetConfig") {
            // check for skill with config to send
            const skill = this.skills.find(n => this.#hasConfig(n) && n.name === data.name);
            await this.send(client, "skillConfig", skill ? skill.config : null);
        } else {
            await super.command(client, command, data);
        }
    }

    /**
     * Handles service replacement logic based on the provided input specification.
     *
     * Depending on `inputSpec.type`, this function transforms or replaces
     * the associated service object and returns the processed result.
     *
     * Supported types:
     *  - "submission": Returns a transformed submission object.
     *  - "document":   Returns a transformed document object.
     *
     * @async
     * @param {Object} inputSpec - The specification describing the service input.
     * @param {string} inputSpec.type - The type of service input ("submission", "document", ...).
     * @returns {Promise<Object>} A promise resolving to the processed output for the given type.
     */
    async serviceReplacement(inputSpec) {
        try {
            switch (inputSpec.type) {
                case 'submission':
                    return await this.server.db.models['submission'].loadSubmissionForNlpRequest(inputSpec.submissionId);
                case 'document':
                    return await this.server.db.models['document'].loadDocumentForNlpRequest(inputSpec.documentId);
                case 'configuration':
                    const config = await this.server.db.models['configuration'].findByPk(inputSpec.configurationId, {raw: true});
                    if (typeof config.content === 'string') {
                        return JSON.parse(config.content);
                    }
                    return config.content;
                case 'assessmentVersion':
                    // the version's rubrics and criteria with their occurrence keys (versioned assessments)
                    return await assessmentVersionContent(this.server.db.models, inputSpec.assessmentId);
            }
        } catch (e) {
            this.logger.error(e);
        }
    }


    /**
     * Shared logic for handling skill requests
     * @param client
     * @param data
     * @param {boolean} setClientId if true, the clientId is not set in data, but taken from the client
     */
    async _handleSkillRequest(client, data, setClientId = false) {

        if ('data' in data) {
            const entries = Object.entries(data["data"]);

            const processedEntries = await Promise.all(
                entries.map(async ([key, value]) => {
                    if (value?.type === "serviceReplacement") {
                        return [key, await this.serviceReplacement(value.input)];
                    }
                    return [key, value];
                })
            );

            data["data"] = Object.fromEntries(processedEntries);
        }

        if (this.nlpSocket && this.nlpSocket.connected) {
            if (!(setClientId && "clientId" in data)) {
                data["clientId"] = client.socket.id;
            }
            this.nlpSocket.emit("skillRequest", data);
        } else if (this.skills && this.skills.find(s => this.#hasConfig(s) && s.name === data.name)) {
            this.logger.info(`The request for skill ${data.name} is sent to the fallback nlp service`);
            await this.send(client, "skillResults", {
                id: data.id,
                data: this.skills.find(s => this.#hasConfig(s) && s.name === data.name).config.output.example,
                fallback: true
            });
        }
    }

    /**
     * Overwrite method to handle incoming requests.
     * Forwards skill requests to the NLP broker.
     * @param client
     * @param data
     * @return {Promise<void>}
     */
    async request(client, data) {
        await this._handleSkillRequest(client, data, false);
    }


    /**
     * Overwrite method to handle incoming background requests
     * @param client
     * @param data
     * @return {Promise<void>}
     */
    async backgroundRequest(client, data) {
        await this._handleSkillRequest(client, data, true);
    }

    /**
     * Load fallbacks for skills if service is not available
     * @return {Promise<*>}
     */
    async loadFallbacks() {
        const dir = path.resolve(__dirname, "../../../files/sdf");
        try {
            const files = (await fs.readdir(dir)).filter((file) => file.endsWith(".yaml"));
            const skills = [];
            for (const file of files) {
                try {
                    const data = await fs.readFile(path.join(dir, file), "utf8");
                    const skill = yaml.load(data);
                    if (skill?.name) {
                        skills.push({config: skill, nodes: 1, fallback: true, name: skill.name});
                    }
                } catch (err) {
                    this.logger.error(err);
                }
            }
            this.skills = skills;
        } catch (err) {
            this.logger.error(err);
            this.skills = [];
        }
    }

}