"use strict";

const TranslatableError = require("../../utils/TranslatableError");
const Socket = require("../Socket");

/** Legacy assessment configurations, replaced by versioned assessments; read-only (database trigger configuration_reject_legacy_assessment) */
const LEGACY_ASSESSMENT_TYPE = 0;

/**
 * Handle configuration files through websocket
 *
 * @author Linyin Huang
 * @type {ConfigurationSocket}
 * @class ConfigurationSocket
 */
class ConfigurationSocket extends Socket {
  /**
   * Update configuration content
   *
   * @param {Object} data The data object containing the configuration update
   * @param {number} data.configurationId The ID of the configuration to update
   * @param {Object} data.content The new JSON content for the configuration
   * @param {Object} options Additional configuration parameters
   * @returns {Promise<Object>} The updated configuration
   */
  async updateConfiguration(data, options) {
    const { configurationId, content } = data;

    if (!configurationId) {
      throw new TranslatableError("errors.configuration.idRequiredNoPeriod");
    }

    if (!content) {
      throw new TranslatableError("errors.configuration.contentRequiredNoPeriod");
    }

    // Get the existing configuration
    const existingConfig = await this.models["configuration"].getById(configurationId);

    if (!existingConfig) {
      throw new TranslatableError("errors.configuration.notFound");
    }
    if (existingConfig.type === LEGACY_ASSESSMENT_TYPE) {
      throw new TranslatableError("errors.configuration.legacyAssessment");
    }

    // Check if user has access to update this configuration
    await this.assertWriteAccess("configuration", configurationId, options);

    // Update only the content field
    const updatedConfig = await this.models["configuration"].updateById(
      configurationId,
      { content },
      { transaction: options.transaction }
    );

    return updatedConfig;
  }

  /**
   * Create a configuration entry
   *
   * @param {Object} data The data object containing the configuration info
   * @param {string} data.name The name of the configuration
   * @param {string} data.description The description of the configuration
   * @param {number} data.type The type of the configuration (1='validation', 2='dialogue plan'; 0, the legacy assessment, is refused)
   * @param {Object} data.content The JSON content of the configuration
   * @param {Object} options Additional configuration parameters
   * @returns {Promise<Object>} The created configuration
   */
  async createConfiguration(data, options) {
    if (!(await this.isAdmin())) {
      throw new TranslatableError("errors.configuration.createForOtherUsersDenied");
    }
    if (Number(data.type) === LEGACY_ASSESSMENT_TYPE) {
      throw new TranslatableError("errors.configuration.legacyAssessment");
    }
    const payload = {
      name: data.name,
      description: data.description || "",
      userId: this.userId,
      type: data.type,
      content: data.content,
    };
    const configuration = await this.models["configuration"].add(payload, { transaction: options.transaction });
    return configuration;
  }

  init() {
    this.createSocket("configurationUpdate", this.updateConfiguration, {}, true);
    this.createSocket("configurationAdd", this.createConfiguration, {}, true);
  }
}

module.exports = ConfigurationSocket;
