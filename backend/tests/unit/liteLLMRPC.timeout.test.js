"use strict";

jest.mock("socket.io-client", () => ({ io: jest.fn() }));
jest.mock("../../utils/logger", () => () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
}));

const LiteLLMRPC = require("../../webserver/rpcs/liteLLMRPC");

function createRpc(settingValue) {
    const getSetting = typeof settingValue === "function"
        ? jest.fn(settingValue)
        : jest.fn(async () => settingValue);
    const rpc = new LiteLLMRPC({
        db: {
            models: {
                setting: { get: getSetting },
            },
        },
    });
    rpc.emit = jest.fn(async () => ({ success: true, data: { choices: [] } }));
    return { rpc, getSetting };
}

describe("LiteLLMRPC timeout setting", () => {
    test("uses rpc.litellm.timeout (seconds) from settings for chatCompletion", async () => {
        const { rpc, getSetting } = createRpc("900");

        await rpc.chatCompletion({
            __requestId: "req-1",
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });

        expect(getSetting).toHaveBeenCalledWith("rpc.litellm.timeout");
        expect(rpc.emit).toHaveBeenCalledWith(
            "chatCompletion",
            expect.objectContaining({ requestId: "req-1", timeoutMs: 900000 }),
            905000
        );
    });

    test.each([null, undefined, "", "0", "-10", "not-a-number"])(
        "falls back to 300000 ms when setting value is invalid (%p)",
        async (rawValue) => {
            const { rpc } = createRpc(rawValue);

            await rpc.chatCompletion({
                __requestId: "req-2",
                model: "gpt-4o",
                messages: [{ role: "user", content: "hi" }],
            });

            expect(rpc.emit).toHaveBeenCalledWith(
                "chatCompletion",
                expect.objectContaining({ timeoutMs: 300000 }),
                305000
            );
        }
    );

    test("caps explicit __timeoutMs override at the configured setting value", async () => {
        const { rpc } = createRpc("600");

        await rpc.chatCompletion({
            __requestId: "req-3",
            __timeoutMs: 900000,
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });

        expect(rpc.emit).toHaveBeenCalledWith(
            "chatCompletion",
            expect.objectContaining({ timeoutMs: 600000 }),
            605000
        );
    });

    test("allows explicit __timeoutMs override shorter than the configured setting", async () => {
        const { rpc } = createRpc("600");

        await rpc.chatCompletion({
            __requestId: "req-4",
            __timeoutMs: 30000,
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });

        expect(rpc.emit).toHaveBeenCalledWith(
            "chatCompletion",
            expect.objectContaining({ timeoutMs: 30000 }),
            35000
        );
    });

    test("falls back to default timeout if reading the setting throws", async () => {
        const { rpc } = createRpc(async () => {
            throw new Error("db unavailable");
        });

        await rpc.chatCompletion({
            __requestId: "req-5",
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });

        expect(rpc.emit).toHaveBeenCalledWith(
            "chatCompletion",
            expect.objectContaining({ timeoutMs: 300000 }),
            305000
        );
    });

    test("clamps excessively large setting values to 3600000 ms (1 hour)", async () => {
        const { rpc } = createRpc("3000000");

        await rpc.chatCompletion({
            __requestId: "req-max",
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });

        expect(rpc.emit).toHaveBeenCalledWith(
            "chatCompletion",
            expect.objectContaining({ timeoutMs: 3600000 }),
            3605000
        );
    });

    test("uses configured timeout for getProviders and getValidModels", async () => {
        const { rpc } = createRpc("300");

        await rpc.getProviders();
        await rpc.getValidModels({ provider: "openai", apiKey: "test" });

        expect(rpc.emit).toHaveBeenNthCalledWith(1, "getProviders", {}, 300000);
        expect(rpc.emit).toHaveBeenNthCalledWith(
            2,
            "getValidModels",
            { provider: "openai", apiKey: "test" },
            300000
        );
    });
});
