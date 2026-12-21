const {spawn, spawnSync} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
const net = require('node:net');
const {runtime, localEnvironment} = require('./run-context.cjs');

const root = path.resolve(__dirname, '..');
const backend = path.join(root, 'backend');
const frontendURL = 'http://127.0.0.1:13000';
const backendURL = 'http://127.0.0.1:13001';
const container = `care-e2e-${process.pid}-${randomBytes(4).toString('hex')}`;
const children = [];
let stopping = false;

fs.mkdirSync(runtime, {recursive: true});
const statusPath = path.join(runtime, 'server-status.json');
const status = {frontendURL, backendURL, container, migrations: 'not started', cleanedUp: false};
const recordStatus = () => fs.writeFileSync(statusPath, JSON.stringify(status, null, 2));

const env = {
    ...localEnvironment(),
    NODE_ENV: 'test',
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_CAREDB: 'care_e2e',
    POSTGRES_TESTDB: 'care_e2e',
    CONTENT_SERVER_PORT: '13001',
    ADMIN_EMAIL: 'admin@care-e2e.test',
    ADMIN_PWD: process.env.CARE_E2E_ADMIN_PASSWORD,
    GUEST_EMAIL: 'participant@care-e2e.test',
    GUEST_PWD: process.env.CARE_E2E_PARTICIPANT_PASSWORD,
    SESSION_SECRET: process.env.CARE_E2E_SESSION_SECRET,
    DEV_SKIP_WIZARD: 'true',
    SERVICE_NLP_ENABLED: 'false',
    DISABLE_LOGGING: 'true',
    LOGGING_PATH: path.join(runtime, 'logs'),
    ADDITIONAL_CORS_ORIGINS: frontendURL,
    VITE_APP_SERVER_URL: backendURL,
    VITE_APP_WEBSOCKET_URL: backendURL,
    VITE_APP_TITLE: 'CARE E2E',
    APP_LINK_PROJECT: frontendURL,
    APP_LINK_FEEDBACK: frontendURL,
    SERVICE_NLP_URL: backendURL,
    LOGGING_LEVEL: 'error',
    ...Object.fromEntries(['PDF', 'MOODLE', 'LITELLM', 'TEST'].flatMap(name => [
        [`RPC_${name}_HOST`, '127.0.0.1'], [`RPC_${name}_PORT`, '13001'],
    ])),
};

/** Run a setup command without invoking a shell or forwarding credentials. */
function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {env, stdio: 'ignore', ...options});
        child.once('error', reject);
        child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
    });
}

/** Keep only the migration name and redacted error lines; discard raw output. */
function migrate() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath,
            [path.join(backend, 'node_modules/sequelize-cli/lib/sequelize'), 'db:migrate'], {
                cwd: path.join(backend, 'db'), env, stdio: ['ignore', 'pipe', 'pipe'],
            });
        let output = '';
        const collect = data => { output = (output + data).slice(-262144); };
        child.stdout.on('data', collect);
        child.stderr.on('data', collect);
        child.once('error', () => reject(new Error('Could not start migrations')));
        child.once('exit', code => {
            if (code === 0) return resolve();
            let safeOutput = output.replace(/\u001b\[[0-9;]*m/g, '');
            for (const [name, value] of Object.entries(env)) {
                if (/PASSWORD|PWD|SECRET|EMAIL/.test(name) && value) {
                    safeOutput = safeOutput.split(value).join('<redacted>');
                }
            }
            safeOutput = safeOutput.replace(/[a-f0-9]{24,}/gi, '<redacted>');
            const migrations = [...safeOutput.matchAll(/== ([\w-]+): migrating/g)];
            const errors = safeOutput.split(/\r?\n/).filter(line =>
                /^(?:ERROR|Error|TypeError|SyntaxError|ReferenceError|Sequelize\w*Error):/.test(line));
            status.migrationDiagnostic = {
                lastMigration: migrations.at(-1)?.[1] || null,
                exitCode: code,
                error: errors.join('\n') || safeOutput.trim().split(/\r?\n/).slice(-8).join('\n'),
            };
            reject(new Error('Migrations failed'));
        });
    });
}

/** Stop only this run's processes and its disposable database, including on failure. */
async function stop(code = 0) {
    if (stopping) {
        return;
    }
    stopping = true;
    await Promise.all(children.map(child => new Promise(resolve => {
        if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
        }
        child.once('exit', resolve);
        child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
        timer.unref();
        child.once('exit', () => clearTimeout(timer));
    })));
    const cleanup = spawnSync('docker', ['rm', '-f', '-v', container], {stdio: 'ignore', timeout: 10_000});
    status.cleanedUp = cleanup.status === 0;
    recordStatus();
    process.exit(code);
}

process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());

function start(command, args, options) {
    const child = spawn(command, args, {env, stdio: ['ignore', 'ignore', 'pipe'], ...options});
    let diagnostic = '';
    child.stderr.on('data', data => { diagnostic = (diagnostic + data).slice(-16384); });
    children.push(child);
    child.once('error', error => {
        console.error(error);
        stop(1);
    });
    child.once('exit', code => {
        if (!stopping) {
            for (const [name, value] of Object.entries(env)) {
                if (/PASSWORD|PWD|SECRET|EMAIL/.test(name) && value) {
                    diagnostic = diagnostic.split(value).join('<redacted>');
                }
            }
            status.serviceFailure = {
                service: path.basename(options.cwd),
                exitCode: code,
                errorType: diagnostic.match(/name: '(\w+)'/)?.[1] || null,
                postgresCode: diagnostic.match(/code: '([A-Z0-9]{5})'/)?.[1] || null,
                missingRelation: diagnostic.match(/relation "(\w+)" does not exist/)?.[1] || null,
                moduleLoadError: /ERR_REQUIRE_ESM|Cannot find module/.test(diagnostic),
            };
            recordStatus();
            console.error(`E2E service stopped unexpectedly (${code}); raw application logging is disabled`);
            stop(1);
        }
    });
    return child;
}

async function main() {
    // Fail on occupied test ports before creating any resources. Do not reuse servers.
    for (const port of [13000, 13001]) {
        await new Promise((resolve, reject) => {
            const probe = net.createServer();
            probe.once('error', () => reject(new Error(`E2E port ${port} is unavailable`)));
            probe.listen(port, '127.0.0.1', () => probe.close(resolve));
        });
    }
    recordStatus();
    await run('docker', ['image', 'inspect', 'postgres:18-alpine']);
    await run('docker', ['run', '--pull=never', '--detach', '--name', container,
        '--publish', '127.0.0.1::5432',
        '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', '--env', 'POSTGRES_DB=care_e2e',
        'postgres:18-alpine']);
    const port = spawnSync('docker', ['inspect', '--format',
        '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}', container], {encoding: 'utf8'});
    if (port.status !== 0 || !/^\d+$/.test(port.stdout.trim())) {
        throw new Error('Could not determine disposable PostgreSQL port');
    }
    env.POSTGRES_PORT = port.stdout.trim();
    status.database = {host: env.POSTGRES_HOST, port: env.POSTGRES_PORT, name: env.POSTGRES_TESTDB, environment: env.NODE_ENV};
    recordStatus();
    const deadline = Date.now() + 30_000;
    while (spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], {stdio: 'ignore'}).status !== 0) {
        if (Date.now() > deadline) {
            throw new Error('Disposable PostgreSQL did not become ready');
        }
        await wait(250);
    }

    try {
        await migrate();
        status.migrations = 'passed';
        recordStatus();
    } catch (error) {
        status.migrations = 'failed (raw output suppressed)';
        recordStatus();
        throw error;
    }

    Object.assign(process.env, env);
    const db = require(path.join(backend, 'db'));
    try {
        // CARE starts both session sync calls without awaiting them. Prepare the
        // same table in the disposable fixture before the first readiness request.
        const {DataTypes} = require(path.join(backend, 'node_modules/sequelize'));
        await db.sequelize.define('Session', {
            sid: {type: DataTypes.STRING, primaryKey: true},
            userId: DataTypes.STRING,
            expires: DataTypes.DATE,
            data: DataTypes.TEXT,
        }).sync();
        status.sessionTable = 'prepared';
        recordStatus();
        await require(path.join(backend, 'webserver/utils/devAdmin')).setupDevAdmin({
            db, logger: {info() {}, warn() {}, error() {}},
        });
        if (!(await db.models.user.getUsersByRole('admin')).length) {
            throw new Error('Could not create fixture administrator');
        }
        await db.models.setting.set('app.config.consent.enabled', 'false');
        await db.models.setting.set('app.register.emailVerification', 'false');
        await db.models.setting.set('system.mailService.enabled', 'false');
        const participant = await db.models.user.getByKey('userName', 'guest');
        const tagName = 'E2E highlight';
        await db.models.tag.add({
            name: tagName, description: 'Browser persistence test', colorCode: 'info',
            userId: participant.id, tagSetId: Number(await db.models.setting.get('tags.tagSet.default')),
            public: false, deleted: false,
        });
        fs.writeFileSync(path.join(runtime, 'fixture.json'), JSON.stringify({
            tagName,
            documentHash: '8852a746-360e-4c31-add2-4d1c75bfb96d',
        }), {mode: 0o600});
    } finally {
        await db.sequelize.close();
    }

    start(process.execPath, ['index.js'], {cwd: backend});
    const serverDeadline = Date.now() + 30_000;
    while (true) {
        try {
            const response = await fetch(`${backendURL}/auth/check`, {signal: AbortSignal.timeout(1000)});
            if (response.ok) {
                break;
            }
        } catch {
            // Wait for the real backend's HTTP readiness, not a fixed startup delay.
        }
        if (Date.now() > serverDeadline) {
            throw new Error('E2E backend did not become ready');
        }
        await wait(250);
    }
    start(process.execPath, [path.join(root, 'frontend/node_modules/vite/bin/vite.js'),
        '--config', path.join(__dirname, 'vite.config.js'),
        '--host', '127.0.0.1', '--port', '13000', '--strictPort'], {
        cwd: path.join(root, 'frontend'), env: {...env, NODE_ENV: 'development'},
    });
    status.ready = true;
    recordStatus();
    console.log(`E2E frontend: ${frontendURL}; sanitized status: ${statusPath}`);
}

main().catch(error => {
    console.error('E2E setup failed; raw diagnostics suppressed to protect disposable credentials');
    stop(1);
});
