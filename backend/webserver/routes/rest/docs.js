'use strict';

const swaggerUi = require('swagger-ui-express');
const {getOpenApiJson} = require('../../rest/openapi');
const {isApiTokensEnabled} = require('../../utils/apiTokenAuth');
const {restErrorBody} = require('../../middleware/restErrorText');

const API_TOKENS_SETTING = 'system.auth.apiTokens.enabled';
const DOCS_SETTING = 'system.auth.apiTokens.docsEnabled';

/**
 * Whether the API description may be shown: API keys are on and the documentation setting is on.
 * Read on every request, with the short-lived copies bearerAuth uses (cleared when a setting is saved).
 *
 * @param {Server} server main server instance
 * @returns {Promise<boolean>}
 */
async function docsEnabled(server) {
    const settings = server.db.models['setting'];
    return isApiTokensEnabled(await settings.getCached(API_TOKENS_SETTING))
        && isApiTokensEnabled(await settings.getCached(DOCS_SETTING));
}

/**
 * Answer 404 (as for an unknown REST path) while the documentation is off.
 *
 * @param {Server} server main server instance
 * @returns {Function} express middleware
 */
function requireDocsEnabled(server) {
    return async function (req, res, next) {
        try {
            if (await docsEnabled(server)) {
                return next();
            }
            return res.status(404).json(restErrorBody('errors.rest.routeNotFound'));
        } catch (err) {
            server.logger.error('REST docs setting check failed: ' + err);
            return res.status(500).json(restErrorBody('errors.server.unknownError'));
        }
    };
}

/**
 * The API description without login: GET /rest/v1/openapi.json (the bundled OpenAPI document, see
 * rest/openapi/) and the Swagger UI page at /rest/docs. Both answer 404 while API keys or the
 * setting system.auth.apiTokens.docsEnabled are off.
 *
 * Registered before the /rest/v1 middleware in routes/rest/index.js, so the JSON route needs no
 * Bearer key and is neither rate-limited nor written to the API key activity log. /rest/docs is
 * outside /rest/v1 and never passes that middleware.
 *
 * The document is built and serialised here, at startup, so its YAML files are read once and no
 * request waits for them. A document that cannot be built is logged and answered 500 per request.
 *
 * @param {Server} server main server instance
 */
function registerRestDocsRoutes(server) {
    const gate = requireDocsEnabled(server);

    try {
        getOpenApiJson();
    } catch (err) {
        server.logger.error('REST OpenAPI document could not be built: ' + err);
    }

    server.app.get('/rest/v1/openapi.json', gate, (req, res) => {
        try {
            return res.status(200).type('application/json').send(getOpenApiJson());
        } catch (err) {
            server.logger.error('REST OpenAPI document could not be built: ' + err);
            return res.status(500).json(restErrorBody('errors.server.unknownError'));
        }
    });

    const options = {
        customSiteTitle: 'CARE REST API',
        swaggerOptions: {
            // Relative to /rest/docs/. Set here, so a ?url= in the page address cannot load another document.
            url: '../v1/openapi.json',
            // The key typed into "Authorize" is kept only until the tab is closed or reloaded.
            persistAuthorization: false,
        },
    };
    // serveFiles (not serve) keeps this page's init script to itself.
    const files = swaggerUi.serveFiles(null, options);
    const page = swaggerUi.setup(null, options);
    server.app.use('/rest/docs', gate, (req, res, next) => {
        // The page loads its files relative to /rest/docs/, so /rest/docs (no slash) is redirected there.
        if (req.originalUrl.split('?')[0] === '/rest/docs') {
            return res.redirect(301, 'docs/');
        }
        return next();
    }, files, page);
}

module.exports = {registerRestDocsRoutes, docsEnabled};
