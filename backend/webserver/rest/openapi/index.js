'use strict';

/**
 * The OpenAPI description of /rest/v1, kept as YAML files in this folder and bundled into one
 * object here (see README.md):
 * - index.yaml: openapi version, info, servers, global security, tags;
 * - components/*.yaml: shared schemas, responses, parameters, headers, security schemes, each file
 *   holding component sections directly (schemas:, responses:, ...);
 * - paths/<area>.yaml: `paths:` of one route file in routes/rest/, plus optional `components:` used
 *   only by that area.
 * Everything is merged into one document, so `$ref`s are written as `#/components/...`.
 * A key defined twice (a component, or the same method of a path) is an error, never a silent override.
 * Every operation's description gets a generated "Key rights" line from x-care-rights (keyRights.js).
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const {addKeyRightsLines} = require('./keyRights');

const ROOT = __dirname;
const COMPONENTS_DIR = path.join(ROOT, 'components');
const PATHS_DIR = path.join(ROOT, 'paths');
const PATH_FILE_KEYS = ['paths', 'components'];

/**
 * Parse one YAML file. js-yaml refuses a key repeated inside one file.
 *
 * @param {string} file absolute path
 * @returns {Object} the parsed object, {} for an empty file
 */
function readYaml(file) {
    const data = yaml.load(fs.readFileSync(file, 'utf8'), {filename: file});
    if (data === null || data === undefined) {
        return {};
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(`OpenAPI: ${path.relative(ROOT, file)} must hold a mapping`);
    }
    return data;
}

/**
 * The YAML files of a folder, sorted, so the bundle is the same on every machine.
 *
 * @param {string} dir absolute folder path
 * @returns {string[]} absolute file paths
 */
function yamlFiles(dir) {
    if (!fs.existsSync(dir)) {
        return [];
    }
    return fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort().map((name) => path.join(dir, name));
}

/**
 * Copy the keys of source into target; a key already in target is an error.
 *
 * @param {Object} target the bundle part
 * @param {Object} source the file part
 * @param {string} where the bundle location, for the message
 * @param {string} file the source file, for the message
 */
function mergeUnique(target, source, where, file) {
    for (const [key, value] of Object.entries(source || {})) {
        if (Object.prototype.hasOwnProperty.call(target, key)) {
            throw new Error(`OpenAPI: ${where}.${key} is defined twice (again in ${path.relative(ROOT, file)})`);
        }
        target[key] = value;
    }
}

/**
 * Merge component sections (schemas, responses, ...) into the bundle's components.
 *
 * @param {Object} components the bundle's components
 * @param {Object} sections the file's sections
 * @param {string} file the source file, for messages
 */
function mergeComponents(components, sections, file) {
    for (const [section, entries] of Object.entries(sections || {})) {
        if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
            throw new Error(`OpenAPI: components.${section} in ${path.relative(ROOT, file)} must be a mapping`);
        }
        components[section] = components[section] || {};
        mergeUnique(components[section], entries, `components.${section}`, file);
    }
}

/**
 * Read every file of the spec, unmerged: for tests that need to know which file holds what.
 *
 * @returns {{index: Object, components: Array<{file: string, data: Object}>, paths: Array<{area: string, file: string, data: Object}>}}
 */
function readOpenApiParts() {
    return {
        index: readYaml(path.join(ROOT, 'index.yaml')),
        components: yamlFiles(COMPONENTS_DIR).map((file) => ({file, data: readYaml(file)})),
        paths: yamlFiles(PATHS_DIR).map((file) => ({
            area: path.basename(file).replace(/\.ya?ml$/, ''),
            file,
            data: readYaml(file),
        })),
    };
}

/**
 * Bundle index.yaml, components/*.yaml, and paths/*.yaml into one OpenAPI document.
 *
 * @returns {Object} the OpenAPI document
 * @throws {Error} when a file is not valid YAML, or a key is defined twice
 */
function bundleOpenApiSpec() {
    const parts = readOpenApiParts();
    const spec = {...parts.index, paths: {...(parts.index.paths || {})}, components: {}};
    mergeComponents(spec.components, parts.index.components, path.join(ROOT, 'index.yaml'));
    for (const {file, data} of parts.components) {
        mergeComponents(spec.components, data, file);
    }
    for (const {file, data} of parts.paths) {
        const unknown = Object.keys(data).filter((key) => !PATH_FILE_KEYS.includes(key));
        if (unknown.length > 0) {
            throw new Error(`OpenAPI: ${path.relative(ROOT, file)} may only hold paths and components, not ${unknown.join(', ')}`);
        }
        for (const [route, item] of Object.entries(data.paths || {})) {
            spec.paths[route] = spec.paths[route] || {};
            mergeUnique(spec.paths[route], item, `paths.${route}`, file);
        }
        mergeComponents(spec.components, data.components, file);
    }
    addKeyRightsLines(spec.paths);
    return spec;
}

let cached = null;
let cachedJson = null;

/**
 * The bundled document, read once per process (the files do not change while CARE runs).
 *
 * @returns {Object} the OpenAPI document
 * @throws {Error} when the document cannot be built (see bundleOpenApiSpec); tried again on the next call
 */
function getOpenApiSpec() {
    if (!cached) {
        cached = bundleOpenApiSpec();
    }
    return cached;
}

/**
 * The bundled document as JSON text, serialised once per process, so GET /rest/v1/openapi.json
 * (open without a key) does not stringify the whole document on every request.
 *
 * @returns {string} the OpenAPI document as compact JSON
 * @throws {Error} when the document cannot be built (see bundleOpenApiSpec); tried again on the next call
 */
function getOpenApiJson() {
    if (cachedJson === null) {
        cachedJson = JSON.stringify(getOpenApiSpec());
    }
    return cachedJson;
}

module.exports = {bundleOpenApiSpec, getOpenApiSpec, getOpenApiJson, readOpenApiParts};
