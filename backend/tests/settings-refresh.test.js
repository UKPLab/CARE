// The socket handlers below use injected models. Avoid initializing a database on import.
jest.mock("../db", () => ({}));

const AppSocket = require("../webserver/sockets/app");
const SettingSocket = require("../webserver/sockets/setting");

test("saving a system setting refreshes each recipient with only their personal overrides", async () => {
    const preference = {key: "github.starPrompt.dismissed", value: "true"};
    const globalSetting = {key: "app.name", value: "CARE"};
    const models = {
        setting: {set: jest.fn(), getAll: async () => [globalSetting]},
        user_setting: {getAllByKey: async (_key, id) => id === 1 ? [preference] : []},
    };
    function recipient(userId) {
        return Object.assign(Object.create(AppSocket.prototype), {
            userId, models, socket: {emit: jest.fn()},
        });
    }
    const admin = recipient(1);
    const participant = recipient(2);
    const context = {
        models, isAdmin: async () => true, emit: jest.fn(), getDashboardSettingsPayload: async () => [],
        server: {availSockets: {a: {AppSocket: admin}, b: {AppSocket: participant}}},
    };
    const transaction = {afterCommit: jest.fn()};
    await SettingSocket.prototype.saveSettings.call(context, [{...globalSetting, type: "string"}], {transaction});
    const [notify] = transaction.afterCommit.mock.calls[0];
    await notify();

    expect(admin.socket.emit).toHaveBeenCalledWith("appSettings", {
        "app.name": "CARE", "github.starPrompt.dismissed": "true",
    });
    expect(participant.socket.emit).toHaveBeenCalledWith("appSettings", {"app.name": "CARE"});
});
