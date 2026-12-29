/**
 * Node module hooks that let component tests import the real source files.
 *
 * Compiles Vue single file components, resolves the `@/` alias and replaces the modules named in
 * the `stubs` option. Unlike a script evaluated in the test, this also covers lazy imports.
 *
 * @author Eyad Mohamed
 */
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {compileScript, compileTemplate, parse} from '@vue/compiler-sfc'

const SRC = new URL('../../../src/', import.meta.url)
// The default entry of Bootstrap for Node does not offer its named exports.
const BOOTSTRAP = new URL('./bootstrap.esm.js', `file:///${createRequire(import.meta.url).resolve('bootstrap').replaceAll('\\', '/').replace(/^\//, '')}`).href
let stubs = {}

/** @param {{stubs: Object<string, string>}} data Module source by import specifier */
export function initialize(data) {
    stubs = data.stubs
}

export async function resolve(specifier, context, nextResolve) {
    if (specifier in stubs) {
        return {url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true}
    }
    if (specifier === 'bootstrap') {
        return {url: BOOTSTRAP, format: 'module', shortCircuit: true}
    }
    if (specifier.startsWith('@/')) {
        const url = new URL(specifier.slice(2), SRC)
        return nextResolve(existsSync(fileURLToPath(url)) ? url.href : `${url.href}.js`, context)
    }
    // Packages cannot be resolved from the data URL of a stub
    return nextResolve(specifier, context.parentURL?.startsWith('data:') ? {...context, parentURL: import.meta.url} : context)
}

export async function load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
        return {format: 'module', shortCircuit: true, source: `export default ${await readFile(fileURLToPath(url), 'utf8')}`}
    }
    if (url.includes('/utils/modules/i18n/')) {
        // ES modules in a package that does not declare its type
        return nextLoad(url, {...context, format: 'module'})
    }
    if (url.startsWith(SRC.href) && url.endsWith('.js')) {
        // Vite provides the build variables
        return {format: 'module', shortCircuit: true, source: `import.meta.env = {MODE: 'test'};${await readFile(fileURLToPath(url), 'utf8')}`}
    }
    if (!url.endsWith('.vue')) {
        return nextLoad(url, context)
    }
    const filename = fileURLToPath(url)
    const {descriptor} = parse(await readFile(filename, 'utf8'), {filename})
    const script = compileScript(descriptor, {id: filename, genDefaultAs: 'component'})
    const template = compileTemplate({source: descriptor.template.content, filename, id: filename})
    return {
        format: 'module',
        shortCircuit: true,
        source: `${script.content}\n${template.code}\ncomponent.render = render\nexport default component`,
    }
}
