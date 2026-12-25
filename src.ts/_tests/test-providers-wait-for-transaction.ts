import assert from "assert";

import { AbstractProvider, isError, ZeroHash } from "../index.js";
import type { TransactionReceipt } from "../index.js";


describe("waitForTransaction initial block lookup", function() {
    for (const timeout of [ undefined, 1000 ]) {
        it("propagates a failed lookup " + (timeout ? "with": "without") + " a timeout", async function() {
            const provider = new AbstractProvider();
            const failure = new Error("block lookup failed");
            provider._perform = async () => { throw failure; };

            await assert.rejects(provider.waitForTransaction(ZeroHash, 1, timeout), (error) => error === failure);
            assert.equal(await provider.listenerCount("block"), 0);
        });
    }

    it("keeps the timeout if the lookup fails afterwards", async function() {
        const provider = new AbstractProvider();
        let fail!: (error: Error) => void;
        const lookup = new Promise<number>((_, reject) => { fail = reject; });
        provider.getBlockNumber = () => lookup;

        await assert.rejects(provider.waitForTransaction(ZeroHash, 1, 10), (error) => isError(error, "TIMEOUT"));
        fail(new Error("late failure"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(await provider.listenerCount("block"), 0);
    });

    it("returns an already confirmed receipt", async function() {
        const provider = new AbstractProvider();
        const receipt = <TransactionReceipt>{ blockNumber: 10 };
        provider.getBlockNumber = async () => 11;
        provider.getTransactionReceipt = async () => receipt;

        assert.strictEqual(await provider.waitForTransaction(ZeroHash, 2, 1000), receipt);
    });

    it("skips the block lookup with zero confirmations", async function() {
        const provider = new AbstractProvider();
        provider.getBlockNumber = async () => { throw new Error("unexpected lookup"); };
        provider.getTransactionReceipt = async () => null;

        assert.strictEqual(await provider.waitForTransaction(ZeroHash, 0), null);
    });
});
