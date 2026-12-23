'use strict';

/**
 * Write the bundled OpenAPI document (webserver/rest/openapi/) to docs/source/_static/openapi.json,
 * the copy the Sphinx docs render. Run after changing any OpenAPI YAML file:
 *
 *   npm run openapi:bundle            write the file
 *   npm run openapi:bundle -- --check exit 1 when the file is out of date (the Jest test checks this too)
 */

const fs = require('fs');
const path = require('path');
const {bundleOpenApiSpec} = require('../webserver/rest/openapi');

const TARGET = path.join(__dirname, '../../docs/source/_static/openapi.json');

/**
 * The file content for a bundled document: two-space JSON with a final newline.
 *
 * @param {Object} spec the OpenAPI document
 * @returns {string} the file text
 */
function bundleText(spec) {
    return JSON.stringify(spec, null, 2) + '\n';
}

if (require.main === module) {
    const text = bundleText(bundleOpenApiSpec());
    const current = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : null;
    if (process.argv.includes('--check')) {
        if (current !== text) {
            console.error(`${path.relative(process.cwd(), TARGET)} is out of date: run npm run openapi:bundle`);
            process.exit(1);
        }
        console.log('OpenAPI bundle is up to date');
    } else {
        fs.mkdirSync(path.dirname(TARGET), {recursive: true});
        fs.writeFileSync(TARGET, text);
        console.log(`Wrote ${path.relative(process.cwd(), TARGET)}`);
    }
}

module.exports = {bundleText, TARGET};
