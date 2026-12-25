import assert from "assert";

import { isError, SocketProvider, WebSocketProvider } from "../index.js";
import type { JsonRpcPayload, WebSocketLike } from "../index.js";


function cancelled(method: string): (error: unknown) => boolean {
    return (error) => isError(error, "UNSUPPORTED_OPERATION") && error.operation === method;
}

describe("SocketProvider shutdown", function() {
    it("cancels concurrent unanswered requests on a connected socket", async function() {
        const sent: Array<string> = [ ];
        let written!: () => void;
        const ready = new Promise<void>((resolve) => { written = resolve; });
        const socket: WebSocketLike = {
            readyState: 1, onopen: null, onmessage: null, onerror: null,
            send(text: string) {
                sent.push(JSON.parse(text).method);
                if (sent.length === 2) { written(); }
            },
            close() { }
        };
        const provider = new WebSocketProvider(socket, 1);
        socket.onopen!();
        const methods = [ "eth_blockNumber", "eth_chainId" ];
        const checks = methods.map((method) => assert.rejects(
            provider.send(method, [ ]), cancelled(method)
        ));
        await ready;
        assert.deepEqual(sent, methods);
        await provider.destroy();
        await provider.destroy();
        await Promise.all(checks);
    });

    it("cancels before startup and does not write on a late open", async function() {
        const provider = new SocketProvider(1);
        let writes = 0;
        provider._write = async () => { writes++; };
        const payload: JsonRpcPayload = { id: 1, jsonrpc: "2.0", method: "eth_chainId", params: [ ] };
        const check = assert.rejects(provider._send(payload), cancelled(payload.method));
        provider.destroy();
        await check;
        await assert.rejects(provider._send(payload), cancelled(payload.method));
        provider._start();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(writes, 0);
    });

    it("cancels while the transport is still writing", async function() {
        const provider = new SocketProvider(1);
        let fail!: (error: Error) => void;
        const writing = new Promise<void>((resolve) => {
            provider._write = () => new Promise<void>((_, reject) => {
                fail = reject;
                resolve();
            });
        });
        provider._start();
        const check = assert.rejects(provider.send("eth_blockNumber", [ ]), cancelled("eth_blockNumber"));
        await writing;
        provider.destroy();
        await check;
        fail(new Error("late transport failure"));
    });

    for (const method of [ "eth_subscribe", "eth_unsubscribe" ]) {
        it("handles cancellation of a pending " + method, async function() {
            const provider = new SocketProvider(1);
            let written!: () => void;
            const ready = new Promise<void>((resolve) => { written = resolve; });
            const sent: Array<string> = [ ];
            provider._write = async (text) => {
                const request = JSON.parse(text);
                sent.push(request.method);
                if (request.method === method) {
                    written();
                } else {
                    await provider._processMessage(JSON.stringify({
                        jsonrpc: "2.0", id: request.id, result: "0x1234"
                    }));
                }
            };
            provider._start();
            await provider.on("block", () => { });
            if (method === "eth_unsubscribe") { await provider.off("block"); }
            await ready;
            provider.destroy();
            // Allow cancellation handlers to run before checking for further writes.
            await new Promise((resolve) => setTimeout(resolve, 0));
            assert.deepEqual(sent, method === "eth_subscribe" ?
                [ "eth_subscribe" ]: [ "eth_subscribe", "eth_unsubscribe" ]);
        });
    }

    it("ignores late replies and notifications after shutdown", async function() {
        const provider = new SocketProvider(1);
        let errors = 0;
        provider.destroy();
        provider.emit = async () => { errors++; return false; };
        await provider._processMessage(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }));
        await provider._processMessage(JSON.stringify({
            jsonrpc: "2.0", method: "eth_subscription",
            params: { subscription: "0x1234", result: { number: "0x1" } }
        }));
        assert.equal(errors, 0);
    });

    it("preserves successful responses and transport errors", async function() {
        const provider = new SocketProvider(1);
        const failure = new Error("write failed");
        provider._write = async (text) => {
            const { id, method } = JSON.parse(text);
            if (method === "eth_blockNumber") { throw failure; }
            await provider._processMessage(JSON.stringify({ jsonrpc: "2.0", id, result: "0x1" }));
        };
        provider._start();
        assert.equal(await provider.send("eth_chainId", [ ]), "0x1");
        await assert.rejects(provider.send("eth_blockNumber", [ ]), (error) => error === failure);
        provider.destroy();
    });
});
