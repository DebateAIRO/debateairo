// tests/integration/debate-deletion-runner.test.ts
// Nothing is bought for a debate after its person pressed Delete (0294): the shipped gateway on real PostgreSQL in front of a local stand-in
// that counts what is sent. What was already sent ends, is recorded and counted; no try after it and no further call or search starts.
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { WebSearchCostSeam } from "@debateai/budget";
import { createPostgresProviderGateway } from "@debateai/runner";
import { assertNotLeaving, withLeavingStopSearch } from "../../apps/runner/src/leaving-stop.js";
import { DeletionWorld, SOURCE, type Person } from "../support/debate-deletion-world.js";
import { framedFixturePacket } from "../support/framed-packet.js";

let world: DeletionWorld;
let ana: Person;
let server: Server;
let endpoint: string;
let sent: ServerResponse[] = [];
let arrived: () => void = () => undefined;

beforeAll(async () => {
  world = await DeletionWorld.start(import.meta.url);
  ana = await world.person("ana");
  server = createServer((incoming, response) => { incoming.resume(); incoming.on("end", () => { sent.push(response); arrived(); }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the stand-in did not bind");
  endpoint = `http://127.0.0.1:${address.port}/v1`;
}, 600_000);
afterAll(async () => { server?.closeAllConnections(); await new Promise<void>((resolve) => { server.close(() => { resolve(); }); }); await world?.stop(); });
beforeEach(() => { sent = []; });

const call = (runId: string) => createPostgresProviderGateway(world.database.pool, { endpoint, model: "stand-in/model", maker: "maker:1" }).call({
  runId, subjectItemId: "node:leaving", callSiteKey: "JUDGE", role: "JUDGE", lane: "served", bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 60_000 },
  contractHash: "contract:leaving", providerRef: "provider:stand-in", packet: framedFixturePacket(`leaving ${randomUUID()}`)
});
const answer = (response: ServerResponse) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ id: `call-${randomUUID()}`, model: "stand-in/model", usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
    choices: [{ message: { content: "{\"ok\":true}" }, finish_reason: "stop" }] }));
};
/** One call, sent and not answered yet. */
const inFlight = async (runId: string) => {
  const here = new Promise<void>((resolve) => { arrived = resolve; });
  const outcome = call(runId).then(() => "ANSWERED", (error: unknown) => (error as { code?: string }).code ?? String(error));
  await Promise.race([here, outcome.then((said) => { throw new Error(`the call never left: ${said}`); })]);
  return { ended: outcome };
};
const recorded = async (runId: string) => Number((await world.database.pool.query("SELECT count(*) AS n FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'", [runId])).rows[0]!.n);

describe("nothing is bought after the press", () => {
  it("a call that was on its way ends, is recorded and counted, and is the last one; the debate goes when it has ended", async () => {
    const run = await world.debate("Should the harbour close at night?", ana);
    const dig = await world.dig(run, "Its dig", ana);
    const [ofDebate, ofDig] = [await inFlight(run), await inFlight(dig)];
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKING");
    for (const response of sent) answer(response);
    expect([await ofDebate.ended, await ofDig.ended]).toEqual(["ANSWERED", "ANSWERED"]);
    expect([await recorded(run), await recorded(dig)]).toEqual([1, 1]);
    for (const one of [run, dig]) await expect(call(one)).rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(sent).toHaveLength(2);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    // What was paid stays counted after the debate is gone, and nothing can be bought for it any more.
    expect([await recorded(run), await recorded(dig)]).toEqual([1, 1]);
    await expect(call(run)).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
    expect(sent).toHaveLength(2);
  }, 120_000);

  it("a call that failed on its way is not tried again", async () => {
    const run = await world.debate("Should the harbour open earlier?", ana);
    const outcome = await inFlight(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    sent[0]!.statusCode = 503;
    sent[0]!.end("busy");
    expect(await outcome.ended).toBe("RUNNER_CLAIM_LOST");
    expect(sent).toHaveLength(1);
  }, 120_000);

  it("another debate of the same person goes on", async () => {
    const [gone, stays] = [await world.debate("One that goes", ana), await world.debate("One that stays", ana)];
    expect(await world.press(ana, gone)).toBe("KEPT");
    const outcome = await inFlight(stays);
    answer(sent[0]!);
    expect(await outcome.ended).toBe("ANSWERED");
  }, 120_000);

  it("no web search is sent, and work beside the debate finds it gone", async () => {
    const run = await world.debate("Should the harbour have a bridge?", ana);
    let released = 0;
    const seam = withLeavingStopSearch({ assertSearchAllowed: async () => undefined, recordSearch: async () => undefined, releaseInFlight: () => { released += 1; } } as unknown as WebSearchCostSeam,
      run, world.database.pool);
    await expect(seam.assertSearchAllowed()).resolves.toBeUndefined();
    await expect(assertNotLeaving(world.database.pool, run, "BESIDE")).resolves.toBeUndefined();
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(released).toBe(0);
    await expect(seam.assertSearchAllowed()).rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(released).toBe(1);
    await expect(assertNotLeaving(world.database.pool, run, "BESIDE")).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
  }, 120_000);
});
