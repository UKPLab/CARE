const http = require('http');
const {Server} = require('socket.io');
const {io: connect} = require('socket.io-client');
const {registerLoginOptions, publishLoginOptions} = require('../../webserver/utils/loginOptions');

test('unauthenticated login pages receive availability on connect, updates and reconnect, with no application access', async () => {
    const httpServer = http.createServer();
    const io = new Server(httpServer, {path: ''});
    io.use((_socket, next) => next(new Error('Authentication required')));
    let enabled = 'true';
    registerLoginOptions({io, db: {models: {setting: {get: async () => enabled}}}, logger: {error: jest.fn()}});
    await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${httpServer.address().port}`;
    const client = connect(base + '/login-options', {path: '', autoConnect: false});
    const application = connect(base, {path: '', autoConnect: false});
    const nextAvailability = () => new Promise(resolve => client.once('guestLogin', resolve));
    try {
        const initial = nextAvailability();
        client.connect();
        expect(await initial).toBe(true);

        const rejected = new Promise(resolve => application.once('connect_error', resolve));
        application.connect();
        expect((await rejected).message).toBe('Authentication required');
        expect(io.sockets.sockets.size).toBe(0);

        const update = nextAvailability();
        publishLoginOptions(io, false);
        expect(await update).toBe(false);

        client.disconnect();
        enabled = 'false';
        const reconnected = nextAvailability();
        client.connect();
        expect(await reconnected).toBe(false);
    } finally {
        client.disconnect();
        application.disconnect();
        await new Promise(resolve => io.close(resolve));
    }
});

test.each([
    {initialValue: 'true', committedValue: false},
    {initialValue: 'false', committedValue: true},
])('a pending $initialValue startup read cannot overwrite a committed $committedValue update', async ({initialValue, committedValue}) => {
    const events = [];
    const namespace = {
        on: jest.fn(),
        emit: (event, enabled) => events.push({event, enabled}),
    };
    const io = {of: () => namespace};
    let finishInitialRead;
    const initialRead = new Promise(resolve => {finishInitialRead = resolve;});
    const socket = {emit: namespace.emit, disconnect: jest.fn()};
    const get = jest.fn().mockReturnValueOnce(initialRead).mockResolvedValue(String(committedValue));
    registerLoginOptions({
        io, db: {models: {setting: {get}}}, logger: {error: jest.fn()},
    });
    const initialize = namespace.on.mock.calls[0][1];
    const initialized = initialize(socket);

    publishLoginOptions(io, committedValue);
    finishInitialRead(initialValue);
    await initialized;

    expect(events).toEqual([{event: 'guestLogin', enabled: committedValue}]);
    expect(socket.disconnect).not.toHaveBeenCalled();

    // A later connection must still receive its own initial snapshot.
    const reconnected = {emit: jest.fn(), disconnect: jest.fn()};
    await initialize(reconnected);
    expect(reconnected.emit).toHaveBeenCalledWith('guestLogin', committedValue);
});
