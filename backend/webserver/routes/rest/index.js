'use strict';

const {createBearerAuthMiddleware} = require('../../middleware/bearerAuth');
const {createRestRateLimit, createFailedAuthRateLimit} = require('../../middleware/restRateLimit');
const {restErrorText, restBodyErrors} = require('../../middleware/restErrorText');
const {createRestIdempotency} = require('../../middleware/restIdempotency');
const {createRestRequestLog} = require('../../middleware/restRequestLog');
const {registerRestDocumentRoutes} = require('./documents');
const {registerRestStudyRoutes} = require('./studies');
const {registerRestReviewAssignmentRoutes} = require('./reviewAssignments');
const {registerRestUserRoutes} = require('./users');
const {registerRestLookupRoutes} = require('./lookups');
const {registerRestSessionRoutes} = require('./sessions');
const {registerRestSubmissionRoutes} = require('./submissions');
const {registerRestTemplateRoutes} = require('./templates');
const {registerRestAssignmentRoutes} = require('./assignments');
const {registerRestProjectRoutes} = require('./projects');
const {registerRestTagRoutes} = require('./tags');
const {registerRestWorkflowRoutes} = require('./workflows');
const {registerRestConfigurationRoutes} = require('./configurations');
const {registerRestDocsRoutes} = require('./docs');

/**
 * A request body must be JSON, or multipart for the upload routes. Anything else (text/plain, a form)
 * is answered 415 instead of being read as an empty body and blamed on a field.
 *
 * @param {Object} req express request
 * @param {Object} res express response
 * @param {Function} next the next middleware
 * @returns {Object|undefined} the response, or undefined after next()
 */
function requireJsonBody(req, res, next) {
    const hasBody = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (hasBody && !req.is(['application/json', 'multipart/form-data'])) {
        return res.status(415).json({message: 'errors.rest.jsonRequired'});
    }
    return next();
}

/**
 * Register the REST API under /rest/v1: its middleware, every route file, and the JSON 404.
 * Bearer tokens only; the cookie session is not used as identity here.
 *
 * @param {Server} server main server instance
 */
function registerRestRoutes(server) {
    // Before all /rest/v1 middleware: GET /rest/v1/openapi.json needs no key and is neither
    // rate-limited nor logged as an API key request. Also mounts the Swagger UI at /rest/docs.
    registerRestDocsRoutes(server);
    // First, so every error below (auth, rights, rate limit, routes) carries the English text.
    server.app.use('/rest/v1', restErrorText);
    // Right after restErrorText, so the activity log sees every answer with its error key (401, 403, 415, 429 too).
    server.app.use('/rest/v1', createRestRequestLog(server));
    // Before auth, per IP: requests with a bad token are limited before they reach the database.
    server.app.use('/rest/v1', createFailedAuthRateLimit(server));
    server.app.use('/rest/v1', createBearerAuthMiddleware(server));
    server.app.use('/rest/v1', createRestRateLimit(server));
    server.app.use('/rest/v1', requireJsonBody);
    server.app.use('/rest/v1', createRestIdempotency(server));
    registerRestDocumentRoutes(server);
    registerRestStudyRoutes(server);
    registerRestReviewAssignmentRoutes(server);
    registerRestUserRoutes(server);
    registerRestLookupRoutes(server);
    registerRestSessionRoutes(server);
    registerRestSubmissionRoutes(server);
    registerRestTemplateRoutes(server);
    registerRestAssignmentRoutes(server);
    registerRestProjectRoutes(server);
    registerRestTagRoutes(server);
    registerRestWorkflowRoutes(server);
    registerRestConfigurationRoutes(server);
    // An unknown /rest/v1 path ends here as JSON, before the session middleware and the HTML 404.
    server.app.use('/rest/v1', (req, res) => res.status(404).json({message: 'errors.rest.routeNotFound'}));
    // Last: catches broken or oversized JSON from the global body parser for /rest/v1 requests.
    server.app.use('/rest/v1', restBodyErrors);
}

module.exports = registerRestRoutes;
