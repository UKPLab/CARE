// The socket handlers below use injected models. Avoid initializing a database on import.
jest.mock("../../db", () => ({}));
// Socket.js and app.js load sequelize and uuid (ESM-only) under jest; the handlers only need the class shape.
jest.mock("../../webserver/Socket.js", () => class Socket {});
jest.mock("uuid", () => ({v4: () => "00000000-0000-4000-8000-000000000000"}));
jest.mock("sequelize", () => ({col: jest.fn(), Op: {}, Sequelize: {}}));

const AppSocket = require("../../webserver/sockets/app");
const SettingSocket = require("../../webserver/sockets/setting");

test("saving a system setting refreshes each live recipient with only their personal overrides", async () => {
    const preference = {key: "github.starPrompt.dismissed", value: "true"};
    const globalSetting = {key: "app.name", value: "CARE"};
    const guestSetting = {key: "app.login.guest", value: "true"};
    const publicOptions = {emit: jest.fn()};
    const calls = [];
    const models = {
        setting: {
            set: jest.fn(),
            getAll: jest.fn(async () => [globalSetting, guestSetting]),
        },
        user_setting: {
            getAllByKey: async (_key, id) => {
                if (id === 3) {
                    throw new Error("query failed");
                }
                return id === 1 ? [preference] : [];
            },
        },
    };
    function recipient(userId) {
        return Object.assign(Object.create(AppSocket.prototype), {
            userId, models, logger: {error: jest.fn()},
            socket: {emit: jest.fn(() => calls.push(`appSettings:${userId}`))},
        });
    }
    const admin = recipient(1);
    const participant = recipient(2);
    const failing = recipient(3);
    const stale = recipient(4);
    const context = {
        models,
        isAdmin: async () => true,
        emit: jest.fn(() => calls.push("settingData")),
        getDashboardSettingsPayload: async () => [],
        io: {of: jest.fn(() => publicOptions), sockets: {sockets: new Map([["a", {}], ["c", {}], ["d", {}], ["b", {}]])}},
        server: {
            availSockets: {
                a: {AppSocket: admin},
                b: {AppSocket: participant},
                c: {AppSocket: failing},
                d: {DocumentSocket: {}}, // synthetic entry without an AppSocket
                e: {AppSocket: stale}, // disconnected socket that is still in availSockets
            },
        },
    };
    const transaction = {afterCommit: jest.fn()};
    await SettingSocket.prototype.saveSettings.call(context, [{...globalSetting, type: "string"}], {transaction});
    expect(publicOptions.emit).not.toHaveBeenCalled();
    const [notify] = transaction.afterCommit.mock.calls[0];
    await notify();

    expect(calls[0]).toBe("settingData");
    expect(context.io.of).toHaveBeenCalledWith('/login-options');
    expect(publicOptions.emit).toHaveBeenCalledWith('guestLogin', true);
    expect(admin.socket.emit).toHaveBeenCalledWith("appSettings", {
        "app.name": "CARE", "github.starPrompt.dismissed": "true", "app.login.guest": "true",
    });
    expect(participant.socket.emit).toHaveBeenCalledWith("appSettings", {"app.name": "CARE", "app.login.guest": "true"});
    expect(failing.socket.emit).not.toHaveBeenCalled();
    expect(failing.logger.error).toHaveBeenCalled();
    expect(stale.socket.emit).not.toHaveBeenCalled();
    // Global settings are loaded once for all recipients.
    expect(models.setting.getAll).toHaveBeenCalledTimes(1);

    // Saving a disabled value updates open login pages after commit as well.
    guestSetting.value = 'false';
    await notify();
    expect(publicOptions.emit).toHaveBeenLastCalledWith('guestLogin', false);
});
