import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type ContractClient, type DigBriefRequest, type DigBriefResponse } from "@debateai/contract";
import { createDebate } from "../../apps/ui/lib/api.js";
import { askedDigBoxId, asServersKnowIt, digBoxId, digBoxKey, digPicksKey, dropDigBoxId, publicDigBoxKey, questionIdOf, resetDigBoxIds, saying } from "../../apps/ui/lib/v4/beforeStartId.js";
import { readDigBrief } from "../../apps/ui/lib/v4/digBrief.js";

/*
 * Which question or dig box a call before Start is made for: one id per dig box until its dig starts, said with every call; and a server of
 * a release before, which refuses the word it does not know, is asked again without it, once, for every kind of request.
 */
const ID = "77777777-7777-4777-8777-777777777777";
const Q = "Should the town build a second pier?";
const malformed = () => new ContractHttpError("SERVER_FAILURE", 400, "MALFORMED_REQUEST", "MALFORMED_REQUEST");
afterEach(() => { resetDigBoxIds(); });

describe("a dig box's id", () => {
  it("is made once for a box that asks for something, and is another one after its dig started; each box its own", () => {
    const box = digBoxKey("run-1", "w");
    expect(askedDigBoxId(box)).toBeUndefined();
    const id = digBoxId(box);
    expect(questionIdOf({ id })).toBe(id);
    expect([digBoxId(box), askedDigBoxId(box)]).toEqual([id, id]);
    const others = [digBoxKey("run-1", "o:1"), digBoxKey("run-2", "w"), digPicksKey("run-1"), digPicksKey("run-1", "b2"), publicDigBoxKey("run-1", "w", false), publicDigBoxKey("run-1", "w", true)];
    expect(new Set([id, ...others.map(digBoxId)]).size).toBe(7);
    dropDigBoxId(box);
    expect(askedDigBoxId(box)).toBeUndefined();
    expect(digBoxId(box)).not.toBe(id);
    expect(askedDigBoxId(others[0]!)).toBeDefined();
  });

  it("a question's try is said only when it is an id", () => {
    expect(questionIdOf({ id: ID })).toBe(ID);
    for (const none of [null, undefined, { id: "a word" }, { id: "" }]) expect(questionIdOf(none)).toBeUndefined();
    expect(saying({ a: 1 }, undefined)).toEqual({ a: 1 });
    expect(saying({ a: 1 }, ID)).toEqual({ a: 1, before_start_id: ID });
  });
});

describe("a server of a release before", () => {
  it("each older shape is tried once, only after a refusal of the shape itself; the last answer stands", async () => {
    const sent: object[] = [];
    const strict = async (request: object) => { sent.push(request); if ("c" in request || "b" in request) throw malformed(); return "ok"; };
    expect(await asServersKnowIt<object, string>([{ a: 1, b: 1, c: 1 }, { a: 1, b: 1 }, { a: 1 }], strict)).toBe("ok");
    expect(sent).toEqual([{ a: 1, b: 1, c: 1 }, { a: 1, b: 1 }, { a: 1 }]);
    const same = vi.fn(async () => { throw malformed(); });
    await expect(asServersKnowIt([{ a: 1 }, { a: 1 }], same)).rejects.toThrow();
    expect(same).toHaveBeenCalledTimes(1);
    for (const other of [new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE"), new TypeError("network"),
      new ContractHttpError("SERVER_FAILURE", 400, "DIG_PICKS_ONE_PATH", "DIG_PICKS_ONE_PATH")]) {
      const send = vi.fn(async () => { throw other; });
      await expect(asServersKnowIt<object, never>([{ a: 1, b: 1 }, { a: 1 }], send)).rejects.toBe(other);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it("the brief of a dig box: with its id, then without it, then in the oldest shape", async () => {
    const sent: DigBriefRequest[] = [];
    const request = { parent_run_id: ID, place: "w", reads_words_ref: true as const };
    const knows = (words: readonly string[]) => async (asked: DigBriefRequest): Promise<DigBriefResponse> => {
      sent.push(asked);
      if (Object.keys(asked).some((key) => !words.includes(key))) throw malformed();
      return { source: "NONE" };
    };
    await readDigBrief(request, new AbortController().signal, knows(["parent_run_id", "place", "reads_words_ref"]), ID);
    expect(sent).toEqual([{ ...request, before_start_id: ID }, request]);
    sent.length = 0;
    await readDigBrief(request, new AbortController().signal, knows(["parent_run_id", "place"]), ID);
    expect(sent.at(-1)).toEqual({ parent_run_id: ID, place: "w" });
    sent.length = 0;
    await readDigBrief(request, new AbortController().signal, knows(["parent_run_id", "place", "reads_words_ref", "before_start_id"]));
    expect(sent).toEqual([request]);
  });

  it("Start: the id goes last; a server that does not know it gets the same ask without it, its other members kept", async () => {
    const config = { risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "wire", composition_budget_tier: "low",
      as_of: "2026-11-05T10:00:00.000Z", depth: 1, decision_scope: "wire" } as never;
    const sent: Record<string, unknown>[] = [];
    const client = (known: boolean) => ({ submitAsk: async (ask: Record<string, unknown>) => {
      sent.push(ask);
      if (!known && "before_start_id" in ask) throw malformed();
      return { run_ref: "run:wire" };
    } }) as unknown as ContractClient;
    const ask = (known: boolean) => createDebate(Q, config, "test-token", client(known), undefined, undefined, undefined, undefined, { digBriefRef: "a.b", beforeStartId: ID });
    await ask(true);
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0]!).at(-1)).toBe("before_start_id");
    expect(sent[0]).toMatchObject({ before_start_id: ID, dig_brief_ref: "a.b" });
    sent.length = 0;
    await ask(false);
    const { before_start_id: _id, ...unnamed } = sent[0]!;
    void _id;
    expect(sent.slice(1)).toEqual([unnamed]);
    expect(unnamed).toHaveProperty("dig_brief_ref", "a.b");
    // An id that is none is never sent.
    sent.length = 0;
    await expect(createDebate(Q, config, "test-token", client(true), undefined, undefined, undefined, undefined, { beforeStartId: "mine" })).rejects.toThrow();
    expect(sent).toEqual([]);
  });
});
