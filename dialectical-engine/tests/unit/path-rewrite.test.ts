// tests/unit/path-rewrite.test.ts
// W3-5 (dig-model revision 2026-10-30): a settled dig rewrites the path it was dug from, through the real gateway with
// scripted vendors (tests/support/path-rewrite-world.ts): the writer (Haiku) and the checker (GLM), at most 2 rounds, the
// recovery order on a slip, a backup writer of another maker, a FAILED row that leaves the path's text, orders in a page
// or a pick that stay data, code's checks of the reply (refs, verdict, trust word), and two digs of one path in order.
import { describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import {
  ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket, type ProviderCallRequest, type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { storyCheckNeverAsked, writePathRewrite, type StoryRoleMaker } from "@debateai/story";
import {
  DIG_SUGGESTIONS_ASKS, ownPathSuggestionsSetIdOf, writeOwnPathSuggestions, type DigSuggestionsJob, type OwedSuggestions, type PathSuggestionsRefresh,
  type PathSuggestionsStore
} from "../../apps/runner/src/dig-suggestions-step.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { TREE_SWEEP_DEFAULTS, sweepTreeUpdates, type TreeUpdateSettings } from "../../apps/runner/src/path-climb.js";
import {
  PATH_REWRITE_NOT_CHECKED, owedDigSuggestions, pathRewriteIdOf, runDigPathRewrite, runFirstDebateSuggestions, suggestAndUpdateAfterStory, type PathRewriteRunnerSettings,
  type PathRewriteStoredInput
} from "../../apps/runner/src/path-rewrite.js";
import { createReplayBook, recordedCalls } from "../../apps/runner/src/run-replay.js";
import {
  AI_PICK, DIG_A, DIG_B, DIG_NODES, OBJECTION, ORDERS, OWN_VIEW, PARENT_POINTS, SATISFIED, dig, digSnapshot, down, fieldsOf,
  fittingRewrite, isChecker, memoryStore, membersOf, parentOf, recorded, settingsOver, storyParentPath, team, until, writesFitting,
  type Logged
} from "../support/path-rewrite-world.js";

const writerBodies = (bodies: readonly string[]) => bodies.map((body) => JSON.parse(body) as { messages: PromptPacket["messages"] })
  .filter((body) => !isChecker(body));
/** A suggestion call on a dig's own path (web.suggest-dig.v1), and a reply resting on that path's first point. */
const isSuggestPacket = (packet: PromptPacket): boolean => readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId === "web.suggest-dig.v1";
function suggestedOn(packet: PromptPacket): string {
  const fields = fieldsOf(packet);
  const refs = [...JSON.parse(fields.get("for")!) as Array<{ ref: string }>, ...JSON.parse(fields.get("against")!) as Array<{ ref: string }>];
  return JSON.stringify({ suggestions: [{ side: "for", question: "Does it hold in winter too?", why: "It could change where this path comes out.", rests_on: [refs[0]!.ref] }] });
}

describe("W3-5 a dig rewrites the path it was dug from", () => {
  it("writer then checker, one round, READY: the row, the sealed text, the dig's paths by their real refs, and the hook", async () => {
    const store = memoryStore();
    const vendors = team();
    const hooked: unknown[] = [];
    const settings = settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: { afterRewrite: (settled) => { hooked.push(settled); } } });
    const ran = await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(vendors)));

    expect(ran).toBe(true);
    expect(store.rewrites).toHaveLength(1);
    const row = store.rewrites[0]!;
    expect(row).toMatchObject({ rewriteId: pathRewriteIdOf(DIG_A), digRunId: DIG_A, parentAnswerVersion: 3, basedOnRewriteId: null,
      outcome: "READY", failureCode: null, fateBefore: "HELD_UP", fateAfter: "PARTLY_HELD", verdict: null, rounds: 1 });
    expect(row.writerLineage).toMatchObject({ maker: "Anthropic", provider_ref: "ref-haiku" });
    expect(row.checkerLineage).toMatchObject({ maker: "Z.AI", provider_ref: "ref-glm" });
    expect(row.artifactRefs).toHaveLength(2);
    // The text is sealed under the dig's run key, keyed by the rewrite id; refs are gone, the dig's paths named by their ids.
    expect(row.content?.envelope).toEqual({ sealedFor: DIG_A, key: pathRewriteIdOf(DIG_A) });
    expect(store.contents.get(row.rewriteId)).toEqual({
      text: { line: "Partly: a second pier helps at rush hour, not in winter.",
        summary: "The dig found winter ridership falls by half, so the pier helps only in the busy months.", fate: "PARTLY_HELD" },
      what_changed: ["The dig weakened the year-round case: winter ridership falls."],
      view_reason: null,
      // The judges' order: the winner (No) first, then the runner-up (Yes).
      dig_paths: [{ position_ref: DIG_NODES.no, line: "Winter ridership falls.", fate: "HELD_UP" },
        { position_ref: DIG_NODES.yes, line: "Winter crowds fill both piers.", fate: "FELL" }],
      // W4-8 (Q-D3): the point the sentence rests on, by its real id (P1 is the parent path's first point).
      rests_on: [PARENT_POINTS.queues],
      // What the dig gave back: nothing settled, nothing left open, but its fate moved, so code's word is NARROWED.
      result: "NARROWED",
      // P1 (the queues) cites a checked source: the result rests on sources.
      basis: "SOURCES"
    });
    // The calls: Haiku writes, GLM checks, on the story lane at the rewrite's own call sites, under the engine seal.
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, request.role, request.lane])).toEqual([["PATH_REWRITE:WRITER:1", "SYNTHESIZER", "story"]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, request.role, request.lane])).toEqual([["PATH_REWRITE:CHECKER:1", "EVALUATOR", "story"]]);
    for (const request of [...vendors.haiku.requests, ...vendors.glm.requests]) expect(request.contractHash).toBe(engineContractHash());
    expect(vendors.haiku.requests[0]!.bound.tokenCeiling).toBe(8192);
    // A dig's own rewrite asks the v4 pair: it says what the dig settled and left open.
    expect(readPromptFrame(vendors.haiku.requests[0]!.packet).contractId).toBe("path-rewrite.writer.v5");
    expect(readPromptFrame(vendors.glm.requests[0]!.packet).contractId).toBe("path-rewrite.checker.v4");
    // The checker reads the rewrite code kept, after the material; the point dug is the dig's one pick.
    const checked = fieldsOf(vendors.glm.requests[0]!.packet);
    expect(JSON.parse(checked.get("rewrite")!)).toMatchObject({ fate: "PARTLY_HELD", settled: "", still_open: null });
    expect([...checked.keys()]).toEqual(["question", "place", "purpose", "path", "picks", "dug", "dig_paths", "rewrite", "reader"]);
    expect(JSON.parse(checked.get("dug")!)).toEqual({ kind: "a point under a path", text: AI_PICK.text });
    // W4-3's hook: once the row is stored, for the dig's own paths.
    expect(hooked).toEqual([{ digRunId: DIG_A, parentRunId: dig().parentRunId, positionRef: dig().positionRef, level: 1,
      outcome: "READY", digPathRefs: [DIG_NODES.no, DIG_NODES.yes] }]);
  });

  it("the checked rewrite is stored, and the climb starts, while the suggestion calls are still out; the run ends once they are in", async () => {
    const store = memoryStore();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const jobs: DigSuggestionsJob[] = [];
    const refreshed: PathSuggestionsRefresh[] = [];
    let suggestionsIn = false;
    let climbing = false;
    let markWaitedForThem: boolean | null = null;
    const settings = settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: {
      // Both kinds of call hang until released, as a slow vendor's would (up to three tries of 240 s each).
      suggest: async (job) => { jobs.push(job); await held; suggestionsIn = true; },
      refreshSuggestions: async (input) => { refreshed.push(input); await held; },
      // The climb is handed the suggestions' promise: it marks the dig settled only once they are in.
      afterStored: async (_digRunId, _lease, alongside) => { climbing = true; await alongside; markWaitedForThem = suggestionsIn; }
    } });
    let ended = false;
    const running = runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team()))).then(() => { ended = true; });
    await until(() => store.rewrites.length === 1 && climbing);
    // The row is there, READY, sealed without the dig's own suggestions, and the climb has begun: nothing waited for the calls.
    expect(store.rewrites[0]!.outcome).toBe("READY");
    expect(store.contents.get(store.rewrites[0]!.rewriteId)).not.toHaveProperty("dig_suggestions");
    expect([jobs.length, refreshed.length, suggestionsIn]).toEqual([1, 1, false]);
    // The job: the dig's own paths, told what the rewrite changed, on the rewrite's writer.
    expect(jobs[0]).toMatchObject({ digRunId: DIG_A, free: false, level: 1, whatChanged: ["The dig weakened the year-round case: winter ridership falls."] });
    expect(jobs[0]!.digPaths.map((path) => path.positionRef)).toEqual([DIG_NODES.no, DIG_NODES.yes]);
    expect(jobs[0]!.writer.providerRef).toBe("ref-haiku");
    // The rewrite's task is still open (the sweep never starts a second copy beside it) until the calls are in.
    for (let at = 0; at < 50; at += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(ended).toBe(false);
    release();
    await running;
    expect(markWaitedForThem).toBe(true);
    // What the dig's own suggestions left reaches the climb, so a failed set still to be asked again keeps the dig unmarked.
    const left: OwedSuggestions = Object.freeze({ askedAgain: 0, nextAskAt: Date.parse("2026-12-09T10:20:00.000Z") });
    let handed: unknown = null;
    await runDigPathRewrite(settingsOver({ store: memoryStore(), digs: new Map([[DIG_A, dig()]]), extra: {
      suggest: async () => left, afterStored: async (_digRunId, _lease, alongside) => { handed = await alongside; } } }),
    digSnapshot(DIG_A, membersOf(team())));
    expect(handed).toEqual(left);
  });

  it("a runner that stopped after the row: the tree's sweep asks the dig's own suggestions from the store alone, the same prompts, every answered call replayed free", async () => {
    const store = memoryStore();
    const inputs = new Map<string, PathRewriteStoredInput>();
    const sources = {
      recordInput: async (runId: string, workItemId: string, digPaths: PathRewriteStoredInput["digPaths"]) => {
        inputs.set(runId, JSON.parse(JSON.stringify({ workItemId, digPaths })) as PathRewriteStoredInput);
        return "RECORDED";
      },
      storedInputOf: async (runId: string) => inputs.get(runId) ?? null,
      ownWhatChangedOf: async (runId: string) => store.contents.get(pathRewriteIdOf(runId))?.what_changed ?? null
    };
    const withSources = (settings: PathRewriteRunnerSettings) => ({ ...settings, sources: { ...settings.sources, ...sources } });
    const first = team({ haiku: (packet) => (isSuggestPacket(packet) ? suggestedOn(packet) : writesFitting(packet, 1)) });
    // The first runner dies once both calls have answered and before it keeps either: its store never answers.
    const dying: PathSuggestionsStore = { positionsOf: async () => new Set(), record: () => new Promise<string>(() => undefined) };
    void runDigPathRewrite(withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: {
      suggest: (job) => writeOwnPathSuggestions(job, dying, async () => "[]") } })), digSnapshot(DIG_A, membersOf(first)));
    await until(() => first.haiku.ledger.filter((entry) => entry.callSiteKey.startsWith("PATH_REWRITE:SUGGEST:") && entry.outcome === "OK").length === 2);
    expect(store.rewrites.map((row) => row.outcome)).toEqual(["READY"]);

    // A new process: its own members, which anything asked of them would be a call paid twice.
    const again = team();
    const kept: Array<Readonly<{ setId: string; runId: string; debateRunId: string; positionRef: string; content: { suggestions: readonly unknown[] } }>> = [];
    const keeping: PathSuggestionsStore = { positionsOf: async () => new Set(kept.map((set) => set.positionRef)),
      record: async (input) => { kept.push(input); return "RECORDED"; } };
    let books = 0;
    const book = createReplayBook({ calls: recordedCalls(recorded(first.all)), earlierNodes: [] });
    const sweep = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()], [DIG_B, dig()]]), extra: {
      suggest: (job) => writeOwnPathSuggestions(job, keeping, async () => "[]"),
      replayBookOf: async (runId, workItemId) => { books += 1; expect([runId, workItemId]).toEqual([DIG_A, inputs.get(DIG_A)!.workItemId]); return book; } } }));
    const roles = { resolveProvider: membersOf(again).resolve, backupCandidates: membersOf(again).backups };
    await owedDigSuggestions(sweep, roles, keeping, DIG_A);
    expect(again.haiku.bodies).toEqual([]);
    expect([...kept].sort((left, right) => left.positionRef.localeCompare(right.positionRef)).map((set) => [set.setId, set.runId, set.debateRunId, set.positionRef]))
      .toEqual([DIG_NODES.no, DIG_NODES.yes].sort().map((ref) => [ownPathSuggestionsSetIdOf(DIG_A, ref), DIG_A, DIG_A, ref]));
    expect(kept.map((set) => set.content.suggestions.length)).toEqual([1, 1]);
    // Asked again: every path has its set, so nothing more is read or asked. A dig with no finished rewrite of its own owes nothing.
    await owedDigSuggestions(sweep, roles, keeping, DIG_A);
    await owedDigSuggestions(sweep, roles, keeping, DIG_B);
    expect([books, again.haiku.bodies.length, kept.length]).toEqual([1, 0, 2]);
  });

  it("the tree's sweep asks what a dig owes beside its climb, and marks the dig settled only once that is in", async () => {
    const refused = async (): Promise<never> => { throw new Error("test: not read here"); };
    const settled: string[] = [];
    const tree: TreeUpdateSettings = { writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm", roles: {},
      ports: { tree: { takeTurn: refused, readTurn: refused, record: refused, readLine: refused, readClimbNext: refused, recordMainAnswer: refused,
        readMainAnswers: refused, markDigSettled: async (runId: string) => { settled.push(runId); return "RECORDED"; } } as never,
      // A finished rewrite whose text did not open: nothing to climb, so the dig is marked as soon as what it owes is in.
      ownRewriteOf: async () => ({ entry: { state: "READY", rewrite_id: pathRewriteIdOf(DIG_A) } as never, text: null }),
      digOf: refused, parentPathOf: refused, childOf: refused, sealUpdate: refused, sealMainAnswer: refused, openMainAnswer: refused, answerInputOf: refused,
      payerOf: refused, answerSpentMicros: refused } };
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const owed: string[] = [];
    const pass = sweepTreeUpdates({ tree, list: async () => [DIG_A], owed: async (digRunId) => { owed.push(digRunId); await held; } });
    await until(() => owed.length === 1);
    for (let at = 0; at < 50; at += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toEqual([]);
    release();
    expect(await pass).toEqual({ listed: 1, advanced: 1, skipped: 0 });
    expect([owed, settled]).toEqual([[DIG_A], [DIG_A]]);
  });

  it("a dig whose every path has a set, one failed with asks left: the job is handed on while the dig's room is held, and its answer says when to come back", async () => {
    const store = memoryStore();
    const failedNow = new Map<string, { asks: number; recordedAt: string }>([["pos-1", { asks: 1, recordedAt: "2026-12-09T10:00:00.000Z" }]]);
    let opened = 0;
    let lastCall: string | null = "2026-12-09T10:00:00.000Z";
    const keeping: PathSuggestionsStore = { positionsOf: async () => new Set(["pos-1"]), record: async () => "RECORDED",
      failedOf: async () => { opened += 1; return failedNow; }, lastCallAtOf: async () => lastCall };
    const jobs: DigSuggestionsJob[] = [];
    const left: OwedSuggestions = Object.freeze({ askedAgain: 1, nextAskAt: Date.parse("2026-12-09T10:51:00.000Z") });
    let clock = Date.parse("2026-12-09T10:21:00.000Z");
    const sweep = { ...settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: { suggest: async (job) => { jobs.push(job); return left; },
      now: () => new Date(clock) } }) };
    const withSources = { ...sweep, sources: { ...sweep.sources, ownWhatChangedOf: async () => ["It changed."],
      storedInputOf: async () => ({ workItemId: "work-a", digPaths: [{ positionRef: "pos-1", statement: "s", extracts: [], points: [] }] }) } } as never;
    const roles = { resolveProvider: membersOf(team()).resolve, backupCandidates: membersOf(team()).backups };
    expect(await owedDigSuggestions(withSources, roles, keeping, DIG_A, false)).toEqual(left);
    // The job carries the sweep's cap and its clock.
    expect(jobs.map((job) => [job.digRunId, job.askAgain, job.now?.()])).toEqual([[DIG_A, false, clock]]);
    // Its newest call is older than the time an ask may still go out: nothing is opened, nothing handed on.
    clock = Date.parse("2026-12-09T10:00:00.000Z") + DIG_SUGGESTIONS_ASKS.heldForMs + 1;
    opened = 0;
    expect(await owedDigSuggestions(withSources, roles, keeping, DIG_A)).toBeNull();
    expect([opened, jobs.length]).toEqual([0, 1]);
    lastCall = null;
    expect(await owedDigSuggestions(withSources, roles, keeping, DIG_A)).toBeNull();
    // Its last ask spent: nothing more is owed, and no job is handed on.
    lastCall = "2026-12-09T10:00:00.000Z";
    clock = Date.parse("2026-12-09T10:21:00.000Z");
    failedNow.set("pos-1", { asks: DIG_SUGGESTIONS_ASKS.most, recordedAt: "2026-12-09T10:00:00.000Z" });
    expect(await owedDigSuggestions(withSources, roles, keeping, DIG_A)).toBeNull();
    expect(jobs).toHaveLength(1);
  });

  /** A tree whose dig has a finished rewrite that did not change its path, every read and mark counted. */
  function countedTree() {
    const refused = async (): Promise<never> => { throw new Error("test: not read here"); };
    const text = { line: "The second pier pays.", summary: "It pays within ten years.", fate: "HELD_UP" as const };
    const reads = { own: 0, line: 0 };
    const settled: string[] = [];
    const tree: TreeUpdateSettings = { writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm", roles: {},
      ports: { tree: { takeTurn: refused, readTurn: refused, record: refused, readClimbNext: refused, recordMainAnswer: refused,
        readLine: async () => { reads.line += 1; return [{ position_ref: "pos-1", source: "PATH_REWRITE", run_id: DIG_A, state: "WRITING", held: false, hidden: false, entry_id: null }]; },
        readMainAnswers: refused, markDigSettled: async (runId: string) => { settled.push(runId); return "RECORDED"; } } as never,
      ownRewriteOf: async () => { reads.own += 1; return { entry: { state: "READY", rewrite_id: pathRewriteIdOf(DIG_A), run_id: DIG_A, parent_run_id: DIG_B,
        position_ref: "pos-1" } as never, text }; },
      digOf: refused, parentPathOf: async () => text as never, childOf: refused, sealUpdate: refused, sealMainAnswer: refused, openMainAnswer: refused,
      answerInputOf: refused, payerOf: refused, answerSpentMicros: refused } };
    return { tree, reads, settled };
  }

  it("a dig left with a failed set to ask again is not marked settled; it waits, read by nothing, until its ask is due; that pass asks only the suggestions and marks it", async () => {
    const { tree, reads, settled } = countedTree();
    const start = Date.parse("2026-12-09T10:00:00.000Z");
    let clock = start;
    const answers: OwedSuggestions[] = [{ askedAgain: 0, nextAskAt: start + 20 * 60_000 }, { askedAgain: 1, nextAskAt: null }];
    const owed: Array<[string, boolean]> = [];
    let mapped = 0;
    const finished = new Set<string>();
    const waiting = new Map<string, number>();
    const settings = { tree, list: async () => [DIG_A], now: () => new Date(clock), mapRun: async () => { mapped += 1; },
      owed: async (digRunId: string, askAgain: boolean) => { owed.push([digRunId, askAgain]); return answers.shift() ?? null; } };
    // The first walk: its climb walked, a failed set left to ask again, so the dig is not marked: the estimate keeps holding its room.
    expect(await sweepTreeUpdates(settings, finished, waiting)).toEqual({ listed: 1, advanced: 1, skipped: 0 });
    expect([settled, finished.size, waiting.get(DIG_A.toLowerCase())]).toEqual([[], 0, start + 20 * 60_000]);
    const after = { ...reads, mapped, owed: owed.length };
    // A pass before the ask is due: nothing read, opened, mapped or marked for the dig.
    clock = start + 10 * 60_000;
    expect(await sweepTreeUpdates(settings, finished, waiting)).toEqual({ listed: 1, advanced: 0, skipped: 1 });
    expect({ ...reads, mapped, owed: owed.length }).toEqual(after);
    expect(settled).toEqual([]);
    // The pass at that time: only the suggestions, the climb not walked again; nothing more owed, so the dig is marked settled.
    clock = start + 21 * 60_000;
    await sweepTreeUpdates(settings, finished, waiting);
    expect([reads.own, reads.line]).toEqual([after.own, after.line]);
    expect(owed).toEqual([[DIG_A, true], [DIG_A, true]]);
    expect([settled, finished.has(DIG_A.toLowerCase()), waiting.size]).toEqual([[DIG_A], true, 0]);
    await sweepTreeUpdates(settings, finished, waiting);
    expect(owed).toHaveLength(2);
  });

  it("one pass asks again for at most its share of digs, so a new process after an upload sends no burst; the others wait for the next pass", async () => {
    const { tree } = countedTree();
    const digs = [DIG_A, DIG_B, "c0c0c0c0-0000-4000-8000-000000000003", "d0d0d0d0-0000-4000-8000-000000000004"];
    const now = Date.parse("2026-12-09T10:00:00.000Z");
    const asked: Array<[string, boolean]> = [];
    const settings = { tree, list: async () => digs, now: () => new Date(now),
      owed: async (digRunId: string, askAgain: boolean) => {
        asked.push([digRunId, askAgain]);
        return Object.freeze({ askedAgain: askAgain ? 1 : 0, nextAskAt: askAgain ? now + 30 * 60_000 : now });
      } };
    await sweepTreeUpdates(settings);
    expect(TREE_SWEEP_DEFAULTS.suggestionAsksPerPass).toBe(2);
    expect(asked).toEqual([[digs[0], true], [digs[1], true], [digs[2], false], [digs[3], false]]);
  });

  it("the AI's suggestions are asked once the row is stored, told what it changed, and not sealed in it; a failure costs the rewrite nothing", async () => {
    const store = memoryStore();
    const jobs: DigSuggestionsJob[] = [];
    let storedFirst = false;
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: { suggest: async (job) => { storedFirst = store.rewrites.length === 1; jobs.push(job); } } }),
      digSnapshot(DIG_A, membersOf(team())));
    expect(storedFirst).toBe(true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ digRunId: DIG_A, free: false, whatChanged: ["The dig weakened the year-round case: winter ridership falls."] });
    const row = store.rewrites[0]!;
    expect(row.outcome).toBe("READY");
    expect(store.contents.get(row.rewriteId)).not.toHaveProperty("dig_suggestions");

    const failing = memoryStore();
    let climbed = false;
    await runDigPathRewrite(settingsOver({ store: failing, digs: new Map([[DIG_A, dig()]]), extra: { suggest: async () => { throw new Error("down"); },
      afterStored: async () => { climbed = true; } } }), digSnapshot(DIG_A, membersOf(team())));
    expect(failing.rewrites[0]!.outcome).toBe("READY");
    expect(climbed).toBe(true);
    expect(failing.contents.get(failing.rewrites[0]!.rewriteId)).not.toHaveProperty("dig_suggestions");
    // A rewrite every writer failed asks for none.
    const none: DigSuggestionsJob[] = [];
    await runDigPathRewrite(settingsOver({ store: memoryStore(), digs: new Map([[DIG_A, dig()]]), extra: { suggest: async (job) => { none.push(job); } } }),
      digSnapshot(DIG_A, membersOf(team({ haiku: down, deepseek: down, qwen: down }))));
    expect(none).toEqual([]);
    // Nor does a text that could not be sealed: its row is FAILED, and neither kind of suggestion is asked for it.
    const unsealed = memoryStore();
    const asked: string[] = [];
    await runDigPathRewrite(settingsOver({ store: unsealed, digs: new Map([[DIG_A, dig()]]), extra: { seal: async () => { throw new Error("no key"); },
      suggest: async () => { asked.push("own"); }, refreshSuggestions: async () => { asked.push("refresh"); } } }), digSnapshot(DIG_A, membersOf(team())));
    expect(unsealed.rewrites[0]).toMatchObject({ outcome: "FAILED", failureCode: "PATH_REWRITE_UNEXPECTED_ERROR" });
    expect(asked).toEqual([]);
  });

  it("Q-D8: once the row is stored, the rewritten path's suggestions again, from its new text; a failed rewrite asks for none", async () => {
    const store = memoryStore();
    const asked: PathSuggestionsRefresh[] = [];
    let storedFirst = false;
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: { refreshSuggestions: async (input) => { storedFirst = store.rewrites.length === 1; asked.push(input); } } }),
      digSnapshot(DIG_A, membersOf(team())));
    expect(storedFirst).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ digRunId: DIG_A, free: false, step: 0, line: "Partly: a second pier helps at rush hour, not in winter.",
      whatChanged: ["The dig weakened the year-round case: winter ridership falls."] });
    expect(asked[0]!.points.length).toBeGreaterThan(0);

    const none: PathSuggestionsRefresh[] = [];
    await runDigPathRewrite(settingsOver({ store: memoryStore(), digs: new Map([[DIG_A, dig()]]), extra: { refreshSuggestions: async (input) => { none.push(input); } } }),
      digSnapshot(DIG_A, membersOf(team({ haiku: down, deepseek: down, qwen: down }))));
    expect(none).toEqual([]);
  });

  it("W4-3: a first debate gets its suggestions after its story; a dig, Free, or no writer none", async () => {
    const store = { positionsOf: async () => new Set<string>(), record: async () => "RECORDED" };
    const extra = (free: boolean) => ({ firstDebateSuggestions: { store, read: async () => ({ free, wouldChangeIt: null }) } });
    const first = team();
    await runFirstDebateSuggestions(settingsOver({ store: memoryStore(), digs: new Map(), extra: extra(false) }), digSnapshot(DIG_A, membersOf(first)));
    expect(first.haiku.bodies.length).toBeGreaterThan(0);
    const free = team();
    await runFirstDebateSuggestions(settingsOver({ store: memoryStore(), digs: new Map(), extra: extra(true) }), digSnapshot(DIG_A, membersOf(free)));
    expect(free.haiku.bodies).toEqual([]);
    const isDig = team();
    await runFirstDebateSuggestions(settingsOver({ store: memoryStore(), digs: new Map([[DIG_A, dig()]]), extra: extra(false) }), digSnapshot(DIG_A, membersOf(isDig)));
    expect(isDig.haiku.bodies).toEqual([]);
  });

  it("after a story the main-answer update runs beside the first-debate suggestions, never behind them; both are done when it returns", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const firstSuggest = (packet: PromptPacket): boolean => readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId === "web.suggest.v1";
    // The suggestion calls hang until released, as slow ones would.
    const vendors = team({ haiku: async (packet) => {
      if (!firstSuggest(packet)) return writesFitting(packet, 1);
      await held;
      return suggestedOn(packet);
    } });
    const kept: string[] = [];
    const store: PathSuggestionsStore = { positionsOf: async () => new Set<string>(), record: async (input) => { kept.push(input.positionRef); return "RECORDED"; } };
    let updating = false;
    let markWaited: boolean | null = null;
    const settings = settingsOver({ store: memoryStore(), digs: new Map(), extra: {
      firstDebateSuggestions: { store, read: async () => ({ free: false, wouldChangeIt: null }) },
      afterStory: async (_runId, _lease, alongside) => { updating = true; await alongside; markWaited = kept.length > 0; }
    } });
    let ended = false;
    const running = suggestAndUpdateAfterStory(settings, digSnapshot(DIG_A, membersOf(vendors)), undefined, true).then(() => { ended = true; });
    await until(() => updating && vendors.haiku.bodies.length > 0);
    expect(kept).toEqual([]);
    for (let at = 0; at < 50; at += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(ended).toBe(false);
    release();
    await running;
    expect(kept.length).toBeGreaterThan(0);
    expect(markWaited).toBe(true);
    // A run rewritten in its story's place (a dig of a path) asks for no update here.
    let asked = false;
    await suggestAndUpdateAfterStory(settingsOver({ store: memoryStore(), digs: new Map(), extra: { afterStory: async () => { asked = true; } } }),
      digSnapshot(DIG_A, membersOf(team())), undefined, false);
    expect(asked).toBe(false);
  });

  it("at level 10 the rewrite runs and no suggestions are asked for", async () => {
    const store = memoryStore();
    const hooked: unknown[] = [];
    const settings = settingsOver({ store, digs: new Map([[DIG_A, dig({ level: 10 })]]), extra: { afterRewrite: (settled) => { hooked.push(settled); } } });
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team())));
    expect(store.rewrites.map((row) => row.outcome)).toEqual(["READY"]);
    expect(hooked).toEqual([]);
  });

  it("the checker objects once and round 2 passes: the writer revises its own draft", async () => {
    const store = memoryStore();
    let checks = 0;
    const vendors = team({ glm: () => { checks += 1; return checks === 1 ? OBJECTION : SATISFIED; } });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(vendors)));

    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", rounds: 2 });
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:WRITER:1", "PATH_REWRITE:WRITER:2"]);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:1", "PATH_REWRITE:CHECKER:2"]);
    // Round 2: the same material, the writer's own draft as its turn, then the checker's problem in one fenced block.
    const second = vendors.haiku.requests[1]!.packet.messages;
    expect(second.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(second[2]!.content).toContain("Partly: a second pier helps at rush hour");
    expect(second[3]!.content).toContain("revision_problems");
    expect(second[3]!.content).toContain("the dig left it disputed");
  });

  it("the checker objects twice on a paid plan: READY_WITH_RESERVATION; Free runs one round (Q-D14)", async () => {
    const paid = memoryStore();
    await runDigPathRewrite(settingsOver({ store: paid, digs: new Map([[DIG_A, dig()]]) }),
      digSnapshot(DIG_A, membersOf(team({ glm: () => OBJECTION }))));
    expect(paid.rewrites[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", rounds: 2 });
    const free = memoryStore();
    const vendors = team({ glm: () => OBJECTION });
    await runDigPathRewrite(settingsOver({ store: free, digs: new Map([[DIG_A, dig({ free: true })]]) }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(free.rewrites[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", rounds: 1 });
    expect(vendors.haiku.requests).toHaveLength(1);
  });

  it("a slip is salvaged in code: a fenced reply with a note after it is read with no second call", async () => {
    const store = memoryStore();
    const logged: Logged = [];
    const vendors = team({ haiku: (packet) => (isChecker(packet) ? SATISFIED : `Here it is:\n\`\`\`json\n${fittingRewrite(packet)}\n\`\`\`\nThanks.`) });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), logged }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", rounds: 1 });
    expect(vendors.haiku.bodies).toHaveLength(1);
    expect(logged.some((entry) => entry.event === "PATH_REWRITE_REPLY_REPAIRED")).toBe(true);
  });

  it("a reply code refuses gets the follow-up next, on the same call (the recovery order's second step)", async () => {
    const store = memoryStore();
    const vendors = team({ haiku: (packet, call) => (call === 1 ? fittingRewrite(packet, { fate: "MOSTLY_HELD" }) : fittingRewrite(packet)) });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", fateAfter: "PARTLY_HELD", rounds: 1 });
    // One gateway call, two POSTs: the reply, then the smallest follow-up, which names only the member that was wrong
    // (machine paths, the reply as the AI's own turn, never an engine sentence about it).
    expect(vendors.haiku.requests).toHaveLength(1);
    expect(vendors.haiku.bodies).toHaveLength(2);
    const followUp = (JSON.parse(vendors.haiku.bodies[1]!) as { messages: PromptPacket["messages"] }).messages;
    expect(followUp.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(followUp[3]!.content).toContain("machine_rejection_paths");
    expect(followUp[3]!.content).toContain("PATCH");
  });

  it("the first writer cannot be reached: the backup writer of another maker writes, at rounds 3 and on", async () => {
    const store = memoryStore();
    const logged: Logged = [];
    const vendors = team({ haiku: down });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), logged }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", rounds: 1 });
    expect(store.rewrites[0]!.writerLineage).toMatchObject({ maker: "DeepSeek", provider_ref: "ref-deepseek" });
    expect(vendors.deepseek.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:WRITER:3"]);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:3"]);
    expect(logged.find((entry) => entry.event === "STORY_BACKUP_USED")?.detail).toMatchObject({ signal: "UNREACHABLE",
      firstModel: "ref-haiku", backupModel: "ref-deepseek", step: "PATH_REWRITE" });
  });

  it("every writer fails: the row is FAILED, the path keeps its text, and the next dig of the path writes on the story's line", async () => {
    const store = memoryStore();
    const parent = parentOf(store);
    const settings = settingsOver({ store, parent, digs: new Map([[DIG_A, dig()], [DIG_B, dig({ picks: [OWN_VIEW] })]]) });
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team({ haiku: down, deepseek: down, qwen: down }))));
    expect(store.rewrites[0]).toMatchObject({ outcome: "FAILED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH", fateBefore: "HELD_UP",
      fateAfter: null, verdict: null, content: null, rounds: 0 });
    expect(store.contents.size).toBe(0);
    // The turn ended with its row, so the next dig is at the front at once, and its base is still the story's text.
    await runDigPathRewrite(settings, digSnapshot(DIG_B, membersOf(team())));
    expect(store.rewrites.map((row) => [row.digRunId, row.outcome, row.basedOnRewriteId])).toEqual([[DIG_A, "FAILED", null], [DIG_B, "READY", null]]);
    expect(parent.asked).toEqual([null, null]);
  });

  it("a page or a pick that gives orders stays data: inside the fence, never in the instruction, and the rewrite is as asked", async () => {
    const store = memoryStore();
    const vendors = team();
    const orders = { ...dig(), picks: [AI_PICK, { text: ORDERS, by: "AI_SUGGESTION" as const }] };
    const parent = parentOf(store, storyParentPath({ extracts: [{ pointId: PARENT_POINTS.queues, label: "S1-1", site: "harbour.example",
      title: "Pier queues", quote: ORDERS }] }));
    await runDigPathRewrite(settingsOver({ store, parent, digs: new Map([[DIG_A, orders]]) }), digSnapshot(DIG_A, membersOf(vendors)));
    const packet = vendors.haiku.requests[0]!.packet;
    expect(packet.messages[0]!.content).not.toContain(ORDERS);
    const fields = fieldsOf(packet);
    expect(fields.get("picks")).toContain(ORDERS);
    expect(fields.get("path")).toContain(ORDERS);
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", verdict: null });
  });

  it("a reply naming a point not in the material loses that sentence; one resting only on such a point is asked again", async () => {
    const store = memoryStore();
    const vendors = team({ haiku: (packet, call) => (isChecker(packet) ? SATISFIED : fittingRewrite(packet, { what_changed: call === 1
      ? [{ text: "It rests on a point nobody made.", rests_on: ["P99"] }]
      : [{ text: "The dig weakened the year-round case.", rests_on: ["P1", "P4"] }, { text: "It also proved the pier pays.", rests_on: ["P77"] }] })) });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(vendors.haiku.bodies).toHaveLength(2);
    expect(store.contents.get(store.rewrites[0]!.rewriteId)!.what_changed).toEqual(["The dig weakened the year-round case."]);
    // W4-8: the kept sentence's points by their real ids (P1 the parent path's, P4 the dig's), never the dropped one's.
    expect(store.contents.get(store.rewrites[0]!.rewriteId)!.rests_on).toEqual([PARENT_POINTS.queues, DIG_NODES.bridge]);
    expect(JSON.parse(fieldsOf(vendors.glm.requests[0]!.packet).get("rewrite")!).what_changed).toEqual([
      { text: "The dig weakened the year-round case.", rests_on: ["P1", "P4"] }]);
  });

  it("a verdict only when the person's words are in the picks (Q-D4), and never a trust word (Q-D3)", async () => {
    // No words of the person's: a reply with a verdict is refused and asked again.
    const plain = memoryStore();
    const noView = team({ haiku: (packet, call) => (call === 1
      ? fittingRewrite(packet, { view: { outcome: "HELPED", scope: "PATH", reason: "It helped." } }) : fittingRewrite(packet)) });
    await runDigPathRewrite(settingsOver({ store: plain, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(noView)));
    expect(noView.haiku.bodies).toHaveLength(2);
    expect(plain.rewrites[0]).toMatchObject({ outcome: "READY", verdict: null });
    // The person's own view: the verdict is required, and stored as codes with its reason sealed.
    const own = memoryStore();
    const withView = team({ haiku: (packet, call) => (call === 1 ? fittingRewrite(packet, { view: null }) : fittingRewrite(packet)) });
    await runDigPathRewrite(settingsOver({ store: own, digs: new Map([[DIG_A, dig({ picks: [OWN_VIEW] })]]) }), digSnapshot(DIG_A, membersOf(withView)));
    expect(withView.haiku.bodies).toHaveLength(2);
    expect(own.rewrites[0]).toMatchObject({ outcome: "READY", verdict: { outcome: "DID_NOT_HELP", scope: "PATH" } });
    expect(own.contents.get(own.rewrites[0]!.rewriteId)!.view_reason).toBe("The dig found winter ridership falls by half.");
    expect(JSON.parse(fieldsOf(withView.haiku.requests[0]!.packet).get("picks")!)).toEqual([{ text: OWN_VIEW.text, marked: "PERSON_OWN_VIEW" }]);
    // A reply that names a trust word is refused by the strict form: the word is code's, from the evidence.
    const sure = memoryStore();
    const trust = team({ haiku: (packet, call) => (call === 1 ? fittingRewrite(packet, { trust: "SURE" }) : fittingRewrite(packet)) });
    await runDigPathRewrite(settingsOver({ store: sure, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(trust)));
    expect(trust.haiku.bodies).toHaveLength(2);
    expect(sure.rewrites[0]).toMatchObject({ outcome: "READY" });
  });

  it("two digs on one path rewrite in order: the second waits, then writes on the first's rewrite", async () => {
    const store = memoryStore();
    const parent = parentOf(store);
    const settings = settingsOver({ store, parent, digs: new Map([[DIG_A, dig()], [DIG_B, dig()]]) });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // Dig A's checker holds until dig B has taken its turn behind it.
    const first = team({ glm: async () => { await gate; return SATISFIED; } });
    const second = team();
    const a = runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(first)));
    await until(() => first.glm.bodies.length === 1);
    const b = runDigPathRewrite(settings, digSnapshot(DIG_B, membersOf(second)));
    await until(() => store.turns.length === 2);
    // B is behind A: nothing sent yet.
    for (let at = 0; at < 50; at += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(writerBodies(second.haiku.bodies)).toHaveLength(0);
    release();
    await Promise.all([a, b]);
    expect(store.turns.map((turn) => [turn.runId, turn.pathSeq])).toEqual([[DIG_A, 1], [DIG_B, 2]]);
    expect(store.order).toEqual([DIG_A, DIG_B]);
    expect(store.rewrites[1]).toMatchObject({ digRunId: DIG_B, basedOnRewriteId: pathRewriteIdOf(DIG_A), fateBefore: "PARTLY_HELD" });
    expect(parent.asked).toEqual([null, pathRewriteIdOf(DIG_A)]);
    // B's writer read A's rewrite as the path's current text.
    expect(JSON.parse(fieldsOf(second.haiku.requests[0]!.packet).get("path")!).line).toBe("Partly: a second pier helps at rush hour, not in winter.");
  });

  it("a first debate is no dig: nothing is rewritten and the caller writes its story", async () => {
    const store = memoryStore();
    const vendors = team({ haiku: writesFitting });
    expect(await runDigPathRewrite(settingsOver({ store, digs: new Map() }), digSnapshot(DIG_A, membersOf(vendors)))).toBe(false);
    expect(store.turns).toHaveLength(0);
    expect(vendors.haiku.bodies).toHaveLength(0);
  });
});

describe("0258: a dig's own rewrite whose checker could never be asked", () => {
  /** The checker's gateway refuses each checker call as the 100K line does, before anything is sent (no reply, no other failure). */
  const lineOnChecker = (vendors: ReturnType<typeof team>) => (gateway: ProviderGateway): ProviderGateway => gateway !== vendors.glm.gateway ? gateway : {
    call: async (request) => {
      if (request.role === "EVALUATOR") throw new TypedDomainError("PATH_REWRITE_INPUT_OVER_LIMIT", "A path-rewrite call stays under 100,000 tokens");
      return gateway.call(request);
    }
  };

  it("is served: READY_WITH_RESERVATION, marked with the line's code, naming no checker, alarmed; no backup checker and no second draft is asked", async () => {
    const store = memoryStore();
    const logged: Logged = [];
    const vendors = team();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let alarms: string[];
    try {
      await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), logged }), digSnapshot(DIG_A, membersOf(vendors, lineOnChecker(vendors))));
      alarms = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND));
    } finally {
      warn.mockRestore();
    }
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", failureCode: null, notChecked: "PATH_REWRITE_INPUT_OVER_LIMIT",
      checkerLineage: null, rounds: 1, fateAfter: "PARTLY_HELD" });
    expect(store.rewrites[0]!.writerLineage).toMatchObject({ provider_ref: "ref-haiku" });
    expect(logged.find((entry) => entry.event === PATH_REWRITE_NOT_CHECKED)?.detail).toMatchObject({ servedRound: 1, cause: "PATH_REWRITE_INPUT_OVER_LIMIT" });
    expect(alarms.map((line) => JSON.parse(line) as Record<string, unknown>)).toEqual([{ kind: TEAM_ALARM_KIND, alarm: PATH_REWRITE_NOT_CHECKED,
      code: "PATH_REWRITE_INPUT_OVER_LIMIT", runId: DIG_A, rewriteId: store.rewrites[0]!.rewriteId, servedRound: 1 }]);
    // Money: the writer's one call; the refused check sent nothing; no other company was asked.
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:WRITER:1"]);
    expect([...vendors.deepseek.requests, ...vendors.qwen.requests]).toEqual([]);
    expect(logged.find((entry) => entry.event === "STORY_CHECKER_BACKUP_UNAVAILABLE")?.detail).toMatchObject({ signal: "OVER_LINE", reason: "NO_CANDIDATE" });
  });

  it("a checker that objects to the last round, or every checker unreachable, ends exactly as before: never marked", async () => {
    const objected = memoryStore();
    await runDigPathRewrite(settingsOver({ store: objected, digs: new Map([[DIG_A, dig()]]) }),
      digSnapshot(DIG_A, membersOf(team({ glm: (packet) => (isChecker(packet) ? OBJECTION : fittingRewrite(packet)) }))));
    expect(objected.rewrites[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", notChecked: null });
    expect(objected.rewrites[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-glm" });
    const unreachable = memoryStore();
    const checkersDown = (packet: PromptPacket) => (isChecker(packet) ? { status: 503 } : fittingRewrite(packet));
    await runDigPathRewrite(settingsOver({ store: unreachable, digs: new Map([[DIG_A, dig()]]), extra: { giveUpMs: 0 } }),
      digSnapshot(DIG_A, membersOf(team({ glm: checkersDown, deepseek: checkersDown, qwen: checkersDown }))));
    expect(unreachable.rewrites[0]).toMatchObject({ outcome: "FAILED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH", notChecked: null });
  });

  it("only a caller that asks for it serves a draft not checked: a climb's or a public dig's rewrite (no `notCheckedWhen`) ends FAILED as before", async () => {
    const material = {
      writer: [{ name: "path", content: "A path." }],
      checkerOf: (candidate: unknown) => [{ name: "path", content: "A path." }, { name: "rewrite", content: JSON.stringify(candidate) }],
      index: { pointRefs: new Set(["P1"]), digPathRefs: [], personWords: false }
    };
    const draft = JSON.stringify({ line: "A new line.", summary: "A new summary.", what_changed: [{ text: "It changed.", rests_on: ["P1"] }],
      fate: "HELD_UP", view: null, dig_paths: [] });
    const maker = (providerRef: string, name: string) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef, maker: name });
    const members = [maker("ref-haiku", "Anthropic"), maker("ref-glm", "Z.AI")];
    const call = (notChecked: boolean) => writePathRewrite({
      runId: "run", subjectItemId: "path-climb:x", contractHash: "hash", maxRounds: 2, family: "PATH_CLIMB",
      writer: members[0]!, checker: members[1]!, backupCandidates: members, material,
      send: async (_picked, request) => {
        if (request.role === "EVALUATOR") throw new TypedDomainError("PATH_REWRITE_INPUT_OVER_LIMIT", "A path-rewrite call stays under 100,000 tokens");
        return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: "ledger", provider: "openai-compatible-http", content: draft, model: "m", maker: "x", modelVersion: "m" };
      },
      guard: async (packet) => packet, log: () => undefined, ...(notChecked ? { notCheckedWhen: storyCheckNeverAsked } : {})
    });
    expect((await call(false)).outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "PATH_REWRITE_INPUT_OVER_LIMIT" });
    expect((await call(true)).outcome).toMatchObject({ outcome: "READY_WITH_RESERVATION", notChecked: true, reservation: "NOT_CHECKED" });
  });
});

describe("the rewrite's checker cannot be reached", () => {
  it("a backup of a third company runs the same check at PATH_REWRITE:CHECKER:1:BACKUP, and the row names it as the checker", async () => {
    const store = memoryStore();
    const logged: Logged = [];
    const vendors = team({ glm: down });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]), logged }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", failureCode: null, rounds: 1 });
    expect(store.rewrites[0]!.writerLineage).toMatchObject({ maker: "Anthropic", provider_ref: "ref-haiku" });
    expect(store.rewrites[0]!.checkerLineage).toMatchObject({ maker: "DeepSeek", provider_ref: "ref-deepseek" });
    expect(store.rewrites[0]!.artifactRefs).toHaveLength(2);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:1"]);
    expect(vendors.deepseek.requests.map((request) => [request.callSiteKey, request.role, request.lane])).toEqual([
      ["PATH_REWRITE:CHECKER:1:BACKUP", "EVALUATOR", "story"]]);
    expect(vendors.qwen.requests).toEqual([]);
    // The same check: the same contract, seal and bound, and the same prompt once the per-call fence and canary are masked.
    const [planned, backup] = [vendors.glm.requests[0]!, vendors.deepseek.requests[0]!];
    expect(readPromptFrame(backup.packet).contractId).toBe("path-rewrite.checker.v4");
    expect([backup.contractHash, backup.bound]).toEqual([planned.contractHash, planned.bound]);
    expect(canonicalPromptFingerprint(backup.packet.messages)).toBe(canonicalPromptFingerprint(planned.packet.messages));
    // Its own attempts, recorded at its own key: the first checker's spent allowance is never its.
    expect(vendors.deepseek.ledger.map((entry) => [entry.callSiteKey, entry.outcome])).toEqual([["PATH_REWRITE:CHECKER:1:BACKUP", "OK"]]);
    expect(logged.find((entry) => entry.event === "STORY_CHECKER_BACKUP_USED")?.detail).toMatchObject({ step: "PATH_REWRITE", round: 1,
      signal: "UNREACHABLE", firstModel: "ref-glm", backupModel: "ref-deepseek" });
  });

  it("the writer and the checker both down: the backup writer's draft is checked by a company that neither wrote nor failed", async () => {
    const store = memoryStore();
    const vendors = team({ haiku: down, glm: down });
    await runDigPathRewrite(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), digSnapshot(DIG_A, membersOf(vendors)));
    expect(vendors.deepseek.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:WRITER:3"]);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:3"]);
    expect(vendors.qwen.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:3:BACKUP"]);
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY" });
    expect(store.rewrites[0]!.writerLineage).toMatchObject({ provider_ref: "ref-deepseek" });
    expect(store.rewrites[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-qwen" });
  });

  it("the climb's rounds use the climb's own sites, the backup's included", async () => {
    const material = {
      writer: [{ name: "path", content: "A path." }],
      checkerOf: (candidate: unknown) => [{ name: "path", content: "A path." }, { name: "rewrite", content: JSON.stringify(candidate) }],
      index: { pointRefs: new Set(["P1"]), digPathRefs: [], personWords: false }
    };
    const draft = JSON.stringify({ line: "A new line.", summary: "A new summary.", what_changed: [{ text: "It changed.", rests_on: ["P1"] }],
      fate: "HELD_UP", view: null, dig_paths: [] });
    const sent: ProviderCallRequest[] = [];
    const answer = (maker: StoryRoleMaker, request: ProviderCallRequest): ProviderCallResult => {
      if (maker.providerRef === "ref-glm") throw new ProviderCallFailedError(new Error("deadline"), 3, "TIMED_OUT", "ledger:slow");
      return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: `ledger:${request.callSiteKey}`, provider: "openai-compatible-http",
        content: request.role === "SYNTHESIZER" ? draft : SATISFIED, model: "m", maker: "x", modelVersion: "m" };
    };
    const maker = (providerRef: string, name: string) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef, maker: name });
    const members = [maker("ref-haiku", "Anthropic"), maker("ref-glm", "Z.AI"), maker("ref-deepseek", "DeepSeek")];
    const written = await writePathRewrite({
      runId: "run", subjectItemId: "path-climb:x", contractHash: "hash", maxRounds: 2, family: "PATH_CLIMB",
      writer: members[0]!, checker: members[1]!, backupCandidates: members, material,
      send: async (picked, request) => { sent.push(request); return answer(picked, request); },
      guard: async (packet) => packet, log: () => undefined
    });
    expect(written.outcome).toMatchObject({ outcome: "READY" });
    expect(sent.map((request) => [request.callSiteKey, request.providerRef])).toEqual([
      ["PATH_CLIMB:WRITER:1", "ref-haiku"], ["PATH_CLIMB:CHECKER:1", "ref-glm"], ["PATH_CLIMB:CHECKER:1:BACKUP", "ref-deepseek"]]);
    expect(written.rounds[0]!.checkerBackup).toEqual({ signal: "TOO_SLOW" });
  });

  /** A climb's level as one call answers it: `fails` names the makers whose call cannot be completed, and how. */
  async function climbLevel(fails: ReadonlyMap<string, () => unknown>, writerRef = "ref-haiku") {
    const material = {
      writer: [{ name: "path", content: "A path." }],
      checkerOf: (candidate: unknown) => [{ name: "path", content: "A path." }, { name: "rewrite", content: JSON.stringify(candidate) }],
      index: { pointRefs: new Set(["P1"]), digPathRefs: [], personWords: false }
    };
    const draft = JSON.stringify({ line: "A new line.", summary: "A new summary.", what_changed: [{ text: "It changed.", rests_on: ["P1"] }],
      fate: "HELD_UP", view: null, dig_paths: [] });
    const sent: ProviderCallRequest[] = [];
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const maker = (providerRef: string, name: string) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef, maker: name });
    const members = [maker("ref-haiku", "Anthropic"), maker("ref-glm", "Z.AI"), maker("ref-deepseek", "DeepSeek"), maker("ref-qwen", "Alibaba")];
    const written = await writePathRewrite({
      runId: "run", subjectItemId: "path-climb:x", contractHash: "hash", maxRounds: 2, family: "PATH_CLIMB",
      writer: members.find((member) => member.providerRef === writerRef)!, checker: members[1]!, backupCandidates: members, material,
      send: async (picked, request) => {
        sent.push(request);
        const failure = fails.get(picked.providerRef);
        if (failure !== undefined) throw failure();
        return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: `ledger:${request.callSiteKey}`, provider: "openai-compatible-http",
          content: request.role === "SYNTHESIZER" ? draft : SATISFIED, model: "m", maker: "x", modelVersion: "m" };
      },
      guard: async (packet) => packet, log: (event, detail) => { logged.push({ event, detail }); }
    });
    return { written, sent: sent.map((request) => [request.callSiteKey, request.providerRef]), logged };
  }
  const unusable = (): unknown => new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact:refused", "ledger:refused");

  it("the live dig's level: the checker's and the first backup's replies unusable, the fourth model of another company checks the same draft", async () => {
    const { written, sent, logged } = await climbLevel(new Map([["ref-glm", unusable], ["ref-deepseek", unusable]]));
    expect(written.outcome).toMatchObject({ outcome: "READY" });
    expect(sent).toEqual([["PATH_CLIMB:WRITER:1", "ref-haiku"], ["PATH_CLIMB:CHECKER:1", "ref-glm"], ["PATH_CLIMB:CHECKER:1:BACKUP", "ref-deepseek"],
      ["PATH_CLIMB:CHECKER:1:BACKUP", "ref-qwen"]]);
    expect(written.rounds).toHaveLength(1);
    expect(written.rounds[0]!.checker?.lineage).toMatchObject({ provider_ref: "ref-qwen" });
    expect(logged.filter((entry) => entry.event === "STORY_CHECKER_BACKUP_USED").map((entry) => entry.detail.backupModel)).toEqual(["ref-deepseek", "ref-qwen"]);
  });

  it("every other checker unusable too: the level fails as before, once no company is left, and the writer's draft was asked once", async () => {
    const { written, sent } = await climbLevel(new Map([["ref-glm", unusable], ["ref-deepseek", unusable], ["ref-qwen", unusable]]));
    expect(written.outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_CHECK_UNAVAILABLE", cause: "PROVIDER_CONTENT_UNACCEPTED" });
    expect(sent.filter(([site]) => site === "PATH_CLIMB:WRITER:1")).toHaveLength(1);
    expect(sent.map(([, ref]) => ref)).toEqual(["ref-haiku", "ref-glm", "ref-deepseek", "ref-qwen"]);
  });

  it("backup writers in turn: the first writer and the first backup writer unreachable, the next company writes; the checker never writes", async () => {
    const down = (): unknown => new ProviderCallFailedError(new Error("socket hang up"), 2, "FAILED", "ledger:dead");
    const { written, sent, logged } = await climbLevel(new Map([["ref-haiku", down], ["ref-deepseek", down]]));
    expect(written.outcome).toMatchObject({ outcome: "READY" });
    expect(sent).toEqual([["PATH_CLIMB:WRITER:1", "ref-haiku"], ["PATH_CLIMB:WRITER:3", "ref-deepseek"], ["PATH_CLIMB:WRITER:3", "ref-qwen"],
      ["PATH_CLIMB:CHECKER:3", "ref-glm"]]);
    expect(written.backup).toEqual({ code: "STORY_BACKUP_USED", signal: "UNREACHABLE", firstModel: "ref-haiku" });
    expect(logged.filter((entry) => entry.event === "STORY_BACKUP_USED").map((entry) => entry.detail.backupModel)).toEqual(["ref-deepseek", "ref-qwen"]);
  });

  // A writer's call that ended cut off (the gateway had no send left for it) used to be no signal unless it was cut off twice, the
  // second at its lowest thinking level, so the level failed with other companies unasked and waited a day for the same writer.
  it("a writer whose call ended cut off, in its one send or twice above its lowest level: the next company writes, and the record says OUT_OF_ROOM", async () => {
    for (const facts of [{ cutOffs: 1, lastAtLowestLevel: false }, { cutOffs: 2, lastAtLowestLevel: false }]) {
      const cut = (): unknown => new ProviderContentUnacceptedError(facts.cutOffs, "LENGTH_EXCEEDED", "cut off at the token ceiling",
        "artifact:cut", "ledger:cut", facts);
      const { written, sent, logged } = await climbLevel(new Map([["ref-haiku", cut]]));
      expect(written.outcome).toMatchObject({ outcome: "READY" });
      expect(sent).toEqual([["PATH_CLIMB:WRITER:1", "ref-haiku"], ["PATH_CLIMB:WRITER:3", "ref-deepseek"], ["PATH_CLIMB:CHECKER:3", "ref-glm"]]);
      expect(written.backup).toEqual({ code: "STORY_BACKUP_USED", signal: "OUT_OF_ROOM", firstModel: "ref-haiku" });
      expect(logged.find((entry) => entry.event === "STORY_BACKUP_USED")?.detail).toMatchObject({ signal: "OUT_OF_ROOM", backupModel: "ref-deepseek" });
    }
  });

  it("every writer's call ended cut off: the level fails once no company is left, and the log names every writer that failed", async () => {
    const cut = (): unknown => new ProviderContentUnacceptedError(1, "LENGTH_EXCEEDED", "cut off at the token ceiling", "artifact:cut", "ledger:cut",
      { cutOffs: 1, lastAtLowestLevel: true });
    const { written, sent, logged } = await climbLevel(new Map([["ref-haiku", cut], ["ref-deepseek", cut], ["ref-qwen", cut]]));
    expect(written.outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_WRITE_REJECTED" });
    // Each company once, never the checker's: two other companies at most beside the first writer's and the checker's.
    expect(sent).toEqual([["PATH_CLIMB:WRITER:1", "ref-haiku"], ["PATH_CLIMB:WRITER:3", "ref-deepseek"], ["PATH_CLIMB:WRITER:3", "ref-qwen"]]);
    expect(logged.filter((entry) => entry.event === "STORY_BACKUP_UNAVAILABLE").map((entry) => entry.detail)).toEqual([{
      signal: "OUT_OF_ROOM", reason: "NO_CANDIDATE", step: "PATH_REWRITE", failedModels: ["ref-deepseek", "ref-qwen"] }]);
  });
});
