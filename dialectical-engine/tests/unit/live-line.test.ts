// What an open page is told the moment it changes: the token, the limits and the loop, on a clock of the test's own and marks held in memory.
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_LINE_EVENTS } from "@debateai/contract";
import { LiveLineEngine, liveSpreadMs, type LiveMarksSource, type LivePeer, type LiveWatch } from "../../apps/api/src/live/engine.js";
import { LIVE_LINE_LIMITS, LiveLineSlots, liveLineLimitsFrom, type LiveLineHolder } from "../../apps/api/src/live/limits.js";
import { createLiveLineAnswer, type LiveLineRequest } from "../../apps/api/src/live/routes.js";
import { livePart, livePartsOf, liveTokenKeyFrom, liveTokenOf, newLiveTokenKey } from "../../apps/api/src/live/token.js";

const KEY = newLiveTokenKey();
const ANA = "account-ana";
const ION = "account-ion";

/** The marks as a map the test writes in, and every read counted. */
function world() {
  const pages = new Map<string, { state: "SHOWN" | "HELD"; mark: string; cards?: string }>();
  const lists = new Map<string, string>();
  const debates = new Map<string, { ownerRef: string; mark: string; publicationRef: string | null }>();
  const sessions = new Map<string, { ownerRef: string }>();
  const reads = { pages: 0, lists: 0, debates: 0, sessions: 0 };
  const broken = { looks: false, sessions: false };
  const asked: { pages: readonly string[]; lists: readonly string[] } = { pages: [], lists: [] };
  const source: LiveMarksSource = {
    publicMarks: async (refs) => {
      reads.pages += 1;
      asked.pages = refs;
      if (broken.looks) throw Object.assign(new Error("away"), { code: "ECONNREFUSED" });
      return refs.flatMap((publicationRef) => { const row = pages.get(publicationRef); return row === undefined ? [] : [{ publicationRef, cards: "none", ...row }]; });
    },
    ownMarks: async (owners) => {
      reads.lists += 1;
      asked.lists = owners;
      if (broken.looks) throw new Error("away");
      return new Map(owners.map((owner) => [owner, lists.get(owner) ?? "empty"]));
    },
    debateMarks: async (pairs) => {
      reads.debates += 1;
      if (broken.looks) throw new Error("away");
      return pairs.flatMap(({ ownerRef, runId }) => {
        const row = debates.get(runId);
        return row === undefined || row.ownerRef !== ownerRef ? [] : [{ ownerRef, runId, publicationRef: row.publicationRef, mark: row.mark }];
      });
    },
    sessions: async (hashes) => {
      reads.sessions += 1;
      if (broken.sessions) throw new Error("away");
      return new Map(hashes.flatMap((hash) => { const row = sessions.get(hash); return row === undefined ? [] : [[hash, row] as const]; }));
    }
  };
  return { pages, lists, debates, sessions, reads, broken, asked, source };
}

type Reader = { text: string; ended: boolean; cut: boolean; waiting: number };
const readerOf = (): Readonly<{ reader: Reader; peer: LivePeer }> => {
  const reader: Reader = { text: "", ended: false, cut: false, waiting: 0 };
  return { reader, peer: { write: (text) => { reader.text += text; }, end: () => { reader.ended = true; }, destroy: () => { reader.cut = true; },
    waitingBytes: () => reader.waiting } };
};
const eventsOf = (text: string): readonly string[] => [...text.matchAll(/^event: (.+)$/gmu)].map((match) => match[1]!);
const lastToken = (text: string): string => [...text.matchAll(/^id: (.*)$/gmu)].at(-1)![1]!;

let engines: LiveLineEngine[] = [];
beforeEach(() => { vi.useFakeTimers(); engines = []; });
afterEach(() => { for (const engine of engines) engine.close(); vi.useRealTimers(); });

function engineOn(source: LiveMarksSource, more: Partial<ConstructorParameters<typeof LiveLineEngine>[0]> = {}): Readonly<{ engine: LiveLineEngine;
  journal: { event: string; detail: Readonly<Record<string, unknown>> }[] }> {
  const journal: { event: string; detail: Readonly<Record<string, unknown>> }[] = [];
  const engine = new LiveLineEngine({ source, key: KEY, random: () => 0, log: (event, detail) => { journal.push({ event, detail }); }, ...more });
  engines.push(engine);
  return { engine, journal };
}
async function openLine(engine: LiveLineEngine, watch: LiveWatch, presented?: string, sessionTokenHash: string | null = null) {
  const view = await engine.look(watch);
  const { reader, peer } = readerOf();
  const line = engine.attach({ watch, view, presented, peer, sessionTokenHash });
  return { reader, line, view, header: engine.opening(view, presented).token };
}
/** An account's own debate, served by its read for as long as `served` says so. */
const ownDebate = (ownerRef: string, runId: string, served: () => Promise<string | null> = async () => runId, askedId = runId): LiveWatch => ({ ownerRef, runId, askedId, served });
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe("the token", () => {
  it("is the same for the same mark under one secret, another for another mark, thing, kind or secret, and says neither", () => {
    const key = liveTokenKeyFrom(Buffer.alloc(32, 7));
    const same = liveTokenKeyFrom(Buffer.alloc(32, 7));
    const part = livePart(key, "p", "debate-1", "mark-1");
    expect(livePart(same, "p", "debate-1", "mark-1")).toBe(part);
    const others = [livePart(key, "p", "debate-1", "mark-2"), livePart(key, "p", "debate-2", "mark-1"), livePart(key, "d", "debate-1", "mark-1"),
      livePart(liveTokenKeyFrom(Buffer.alloc(32, 8)), "p", "debate-1", "mark-1")];
    expect(new Set([part, ...others]).size).toBe(5);
    expect(part).toMatch(/^p[A-Za-z0-9_-]{22}$/u);
    expect(() => liveTokenKeyFrom(Buffer.alloc(16))).toThrow("LIVE_TOKEN_KEY_ROOT_INVALID");
  });

  it("is read back part by part, and what this API could not have written is no part", () => {
    const parts = { d: livePart(KEY, "d", "r", "1"), p: livePart(KEY, "p", "x", "1"), l: livePart(KEY, "l", "o", "1") };
    expect(livePartsOf(liveTokenOf(parts))).toEqual(parts);
    expect(livePartsOf(`${parts.p}.x${"a".repeat(22)}.nonsense`)).toEqual({ p: parts.p });
    for (const wrong of [undefined, null, 7, "", "17", ["p"], `p${"a".repeat(23)}`, `${parts.p}\r\nx: y`, `p${"a".repeat(22)}.`.repeat(20)]) expect(livePartsOf(wrong)).toEqual({});
  });
});

describe("the limits", () => {
  const visitor = (address: string, debate: string): LiveLineHolder => ({ address, debate, person: null });
  const person = (sessionId: string, ownerRef: string, address = sessionId, debate: string | null = null): LiveLineHolder => ({ address, debate, person: { sessionId, ownerRef } });
  const small = { ...LIVE_LINE_LIMITS, visitors: 5, signedIn: 5, perAddress: 3, perSession: 2, perAccount: 3, perDebate: 4, debates: 2 };

  it("refuses each kind at its own limit, counts nothing for a refusal, and gives a place back once", () => {
    const slots = new LiveLineSlots(small);
    const open = (holder: LiveLineHolder) => { const place = slots.open(holder); if (typeof place === "string") throw new Error(place); return place; };
    const home = [open(visitor("home", "a")), open(visitor("home", "a")), open(visitor("home", "a"))];
    expect(slots.open(visitor("home", "b"))).toBe("ADDRESS");
    open(visitor("other", "a"));
    expect(slots.open(visitor("third", "a"))).toBe("DEBATE");
    open(visitor("third", "b"));
    expect(slots.open(visitor("fourth", "b"))).toBe("VISITORS");
    const first = open(person("s1", "ana"));
    open(person("s1", "ana"));
    expect(slots.open(person("s1", "ana"))).toBe("SESSION");
    open(person("s2", "ana"));
    expect(slots.open(person("s3", "ana"))).toBe("ACCOUNT");
    open(person("s4", "ion"));
    open(person("s5", "eva"));
    expect(slots.open(person("s6", "dan"))).toBe("SIGNED_IN");
    expect(slots.held()).toMatchObject({ visitors: 5, signedIn: 5 });
    first.release();
    first.release();
    expect(slots.held()).toMatchObject({ visitors: 5, signedIn: 4 });
    for (const place of home) place.release();
    expect(slots.held()).toMatchObject({ visitors: 2 });
  });

  it("holds no name once every place is given back, and its debates are free again", () => {
    const slots = new LiveLineSlots(small);
    const places = ["a", "b"].map((debate) => slots.open(visitor(debate, debate)));
    expect(slots.open(visitor("c", "c"))).toBe("DEBATES");
    for (const place of places) if (typeof place !== "string") place.release();
    expect(slots.held()).toEqual({ visitors: 0, signedIn: 0, names: 0 });
    expect(typeof slots.open(visitor("c", "c"))).toBe("object");
  });

  it("whatever visitors use up, a signed-in person's line, opening and look keep their room, on the same debate and behind the same address", () => {
    const limits = { ...small, perAddress: 2, perDebate: 2, debates: 2, openingsPerAddress: 1, looksPerAddress: 1 };
    const slots = new LiveLineSlots(limits);
    for (const debate of ["a", "b"]) expect(typeof slots.open(visitor("office", debate))).toBe("object");
    expect(slots.open(visitor("office", "a"))).toBe("ADDRESS");
    expect(typeof slots.open(visitor("elsewhere", "a"))).toBe("object");
    expect(slots.open(visitor("third", "a"))).toBe("DEBATE");
    expect(slots.open(visitor("third", "c"))).toBe("DEBATES");
    expect([slots.ask("OPENINGS", "VISITORS", "office", 0), slots.ask("LOOKS", "VISITORS", "office", 0)]).toEqual([null, null]);
    expect(slots.ask("OPENINGS", "VISITORS", "office", 0)).not.toBeNull();
    expect(slots.ask("LOOKS", "VISITORS", "office", 0)).not.toBeNull();
    // The member: the debate the visitors filled, and one of their own that no visitor watches.
    expect(typeof slots.open(person("s1", "ana", "office", "a"))).toBe("object");
    expect(typeof slots.open(person("s2", "ion", "office", "own"))).toBe("object");
    expect([slots.ask("OPENINGS", "SIGNED_IN", "office", 0), slots.ask("LOOKS", "SIGNED_IN", "office", 0)]).toEqual([null, null]);
    // And their own limits hold for them.
    expect(slots.open(person("s3", "eva", "office", "a"))).toBe("ADDRESS");
    expect(slots.open(person("s3", "eva", "home", "other"))).toBe("DEBATES");
  });

  it("counts openings and slow looks of one address apart, in a window, and says how long is left", () => {
    const slots = new LiveLineSlots({ ...small, openingsPerAddress: 2, looksPerAddress: 1, windowSeconds: 10 });
    const ask = (what: "OPENINGS" | "LOOKS", address: string, now: number) => slots.ask(what, "VISITORS", address, now);
    expect([ask("OPENINGS", "home", 1_000), ask("OPENINGS", "home", 2_000), ask("OPENINGS", "home", 3_000)]).toEqual([null, null, 8_000]);
    expect([ask("LOOKS", "home", 3_000), ask("LOOKS", "home", 3_000), ask("OPENINGS", "other", 3_000)]).toEqual([null, 8_000, null]);
    expect(ask("OPENINGS", "home", 11_000)).toBeNull();
    // An office of two hundred open pages without a line, each looking once a minute, is within the default.
    expect(LIVE_LINE_LIMITS.looksPerAddress).toBeGreaterThanOrEqual(200 * LIVE_LINE_LIMITS.windowSeconds / 60);
  });

  it("are the operator's to change, one or all, and a wrong one is refused at the start", () => {
    expect(liveLineLimitsFrom(undefined)).toEqual(LIVE_LINE_LIMITS);
    expect(liveLineLimitsFrom(" ")).toEqual(LIVE_LINE_LIMITS);
    expect(liveLineLimitsFrom('{"visitors":0,"perAddress":40}')).toEqual({ ...LIVE_LINE_LIMITS, visitors: 0, perAddress: 40 });
    for (const wrong of ["{", "[]", "7", '{"visitors":-1}', '{"visitors":"9"}', '{"visitor":9}', '{"visitors":1.5}', '{"windowSeconds":0}', '{"visitors":null}'])
      expect(() => liveLineLimitsFrom(wrong), wrong).toThrow("LIVE_LINE_LIMITS_INVALID");
    // 0 closes the lines to that kind.
    expect(new LiveLineSlots(liveLineLimitsFrom('{"visitors":0}')).open(visitor("a", "a"))).toBe("VISITORS");
  });
});

describe("the loop", () => {
  it("tells the lines whose marks moved, only them, with a word and a token and nothing else", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.pages.set("b", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source);
    const a = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    const b = await openLine(engine, { ownerRef: null, publicationRef: "b" });
    expect(a.reader.text).toBe(`: open\n\nid: ${a.header}\n\n`);
    await pass(6_000);
    expect(eventsOf(a.reader.text)).toEqual([]);
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    const before = a.reader.text;
    await pass(2_000);
    const token = liveTokenOf({ p: livePart(KEY, "p", "a", "2"), c: livePart(KEY, "c", "a", "none") });
    expect(a.reader.text.slice(before.length)).toBe(`event: PAGE\nid: ${token}\ndata: {"spread_ms":0}\n\n`);
    expect(eventsOf(b.reader.text)).toEqual([]);
    await pass(10_000);
    expect(eventsOf(a.reader.text)).toEqual(["PAGE"]);
  });

  it("tells a signed-in page of its debate, its public page and the list, each with the token up to there", async () => {
    const w = world();
    w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: "a" });
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.lists.set(ANA, "1");
    const { engine } = engineOn(w.source);
    const { reader } = await openLine(engine, ownDebate(ANA, "run"));
    w.debates.set("run", { ownerRef: ANA, mark: "2", publicationRef: "a" });
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    w.lists.set(ANA, "2");
    const before = reader.text.length;
    await pass(2_000);
    const part = { d: (mark: string) => livePart(KEY, "d", "run", mark), p: (mark: string) => livePart(KEY, "p", "a", mark), l: (mark: string) => livePart(KEY, "l", ANA, mark) };
    const cards = livePart(KEY, "c", "a", "none");
    expect(reader.text.slice(before)).toBe([
      `event: DEBATE\nid: ${part.d("2")}.${part.p("1")}.${cards}.${part.l("1")}`, `event: PAGE\nid: ${part.d("2")}.${part.p("2")}.${cards}.${part.l("1")}`,
      `event: LIST\nid: ${part.d("2")}.${part.p("2")}.${cards}.${part.l("2")}`].map((frame) => `${frame}\ndata: {"spread_ms":0}\n\n`).join(""));
  });

  it("an own debate that becomes public or private says so once, and its public page is watched from then on", async () => {
    const w = world();
    w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: null });
    const { engine } = engineOn(w.source);
    const { reader } = await openLine(engine, ownDebate(ANA, "run"));
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.debates.set("run", { ownerRef: ANA, mark: "2", publicationRef: "a" });
    await pass(2_000);
    expect(eventsOf(reader.text)).toEqual(["DEBATE"]);
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    await pass(2_000);
    expect(eventsOf(reader.text)).toEqual(["DEBATE", "PAGE"]);
    w.debates.set("run", { ownerRef: ANA, mark: "3", publicationRef: null });
    await pass(2_000);
    expect(eventsOf(reader.text)).toEqual(["DEBATE", "PAGE", "DEBATE"]);
    expect(reader.ended).toBe(false);
  });

  it("an own debate that moved is told with the read's decision: refused, replaced, failed or never answered ends the line after DEBATE; nothing is asked while nothing moves", async () => {
    const answers: ReadonlyArray<readonly [string, () => Promise<string | null>, boolean]> = [["served", async () => "run", false], ["refused", async () => null, true],
      ["replaced by a newer run", async () => "newer", true], ["failed", async () => { throw Object.assign(new Error("away"), { code: "ECONNREFUSED" }); }, true]];
    for (const [what, answer, ends] of answers) {
      const w = world();
      w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: null });
      const { engine, journal } = engineOn(w.source);
      const served = vi.fn(answer);
      const { reader } = await openLine(engine, ownDebate(ANA, "run", served));
      await pass(10_000);
      expect(served, what).not.toHaveBeenCalled();
      w.debates.set("run", { ownerRef: ANA, mark: "2", publicationRef: null });
      await pass(2_000);
      expect([what, eventsOf(reader.text), reader.ended, served.mock.calls.length]).toEqual([what, ["DEBATE"], ends, 1]);
      expect(journal.filter((row) => row.event === "api.live_lines.look_failed").map((row) => row.detail)).toEqual(what === "failed" ? [{ what: "DEBATE", code: "ECONNREFUSED" }] : []);
      engine.close();
    }
    const w = world();
    w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: null });
    const { engine } = engineOn(w.source);
    const { reader } = await openLine(engine, ownDebate(ANA, "run", () => new Promise(() => undefined)));
    const list = await openLine(engine, { ownerRef: ANA });
    w.debates.set("run", { ownerRef: ANA, mark: "2", publicationRef: null });
    w.lists.set(ANA, "2");
    await pass(4_000);
    // Awaited: this line says nothing yet, and nobody else waits for it.
    expect([eventsOf(reader.text), eventsOf(list.reader.text)]).toEqual([[], ["LIST"]]);
    await pass(10_000);
    expect([eventsOf(reader.text), reader.ended, list.reader.ended]).toEqual([["DEBATE", "LIST"], true, false]);
  });

  it("asks the decision once for all the lines of one account on one debate, a few debates at once, and tells later what moved while it was awaited", async () => {
    const w = world();
    const waiting: (() => void)[] = [];
    let running = 0;
    let most = 0;
    const served = vi.fn((runId: string) => new Promise<string>((resolve) => { running += 1; most = Math.max(most, running); waiting.push(() => { running -= 1; resolve(runId); }); }));
    const { engine } = engineOn(w.source);
    const lines = [];
    for (let debate = 0; debate < 6; debate += 1) {
      w.debates.set(`r${debate}`, { ownerRef: ANA, mark: "1", publicationRef: null });
      for (let tab = 0; tab < 3; tab += 1) lines.push(await openLine(engine, ownDebate(ANA, `r${debate}`, () => served(`r${debate}`))));
    }
    for (let debate = 0; debate < 6; debate += 1) w.debates.set(`r${debate}`, { ownerRef: ANA, mark: "2", publicationRef: null });
    await pass(2_000);
    expect([served.mock.calls.length, most]).toEqual([4, 4]);
    w.debates.set("r0", { ownerRef: ANA, mark: "3", publicationRef: null });
    await pass(2_000);
    expect(served).toHaveBeenCalledTimes(4);
    while (waiting.length > 0) { waiting.shift()!(); await pass(0); }
    expect([served.mock.calls.length, most]).toEqual([6, 4]);
    expect(lines.map(({ reader }) => eventsOf(reader.text))).toEqual(lines.map(() => ["DEBATE"]));
    await pass(2_000);
    while (waiting.length > 0) { waiting.shift()!(); await pass(0); }
    expect(served).toHaveBeenCalledTimes(7);
    expect(lines.map(({ reader }) => eventsOf(reader.text).length)).toEqual(lines.map((_, index) => index < 3 ? 2 : 1));
  });

  it("a public debate that is gone is told as any change, and a visitor's line then ends; a member's stays for the list", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source);
    const visitor = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    const member = await openLine(engine, { ownerRef: ANA, publicationRef: "a" });
    w.pages.set("a", { state: "HELD", mark: "HELD" });
    await pass(2_000);
    expect([eventsOf(visitor.reader.text), visitor.reader.ended]).toEqual([["PAGE"], false]);
    w.pages.delete("a");
    await pass(2_000);
    expect([eventsOf(visitor.reader.text), visitor.reader.ended]).toEqual([["PAGE", "PAGE"], true]);
    w.lists.set(ANA, "2");
    await pass(2_000);
    expect([eventsOf(member.reader.text), member.reader.ended]).toEqual([["PAGE", "PAGE", "LIST"], false]);
  });

  it("is told at the opening what moved since the token it brings, and nothing for a part it did not bring", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.lists.set(ANA, "1");
    const { engine } = engineOn(w.source);
    const token = await engine.publicToken("a", 500);
    expect(token).toBe(liveTokenOf({ p: livePart(KEY, "p", "a", "1"), c: livePart(KEY, "c", "a", "none") }));
    const calm = await openLine(engine, { ownerRef: ANA, publicationRef: "a" }, token!);
    expect(eventsOf(calm.reader.text)).toEqual([]);
    const known = lastToken(calm.reader.text);
    calm.line.leave();
    // Asleep: two things move, and the page comes back with what it knew, to another process that holds the same secret.
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    w.lists.set(ANA, "2");
    const { engine: other } = engineOn(w.source);
    const back = await openLine(other, { ownerRef: ANA, publicationRef: "a" }, known);
    expect(eventsOf(back.reader.text)).toEqual(["PAGE", "LIST"]);
    // The first token is still the page's own, so a line cut before the frames loses nothing; the last one holds everything.
    expect(back.header).toBe(known);
    expect(lastToken(back.reader.text)).toBe(liveTokenOf(back.view.parts));
    expect(eventsOf((await openLine(other, { ownerRef: ANA, publicationRef: "a" }, "made.up")).reader.text)).toEqual([]);
  });

  it("a card taken or freed is told by itself (CARDS), to the lines on that debate alone, whoever they are and whichever page they are on", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.pages.set("b", { state: "SHOWN", mark: "1" });
    w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: "a" });
    const { engine } = engineOn(w.source);
    const reading = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    const own = await openLine(engine, ownDebate(ANA, "run"));
    const other = await openLine(engine, { ownerRef: null, publicationRef: "b" });
    w.pages.set("a", { state: "SHOWN", mark: "1", cards: "one held" });
    await pass(2_000);
    expect([reading, own, other].map((line) => eventsOf(line.reader.text))).toEqual([["CARDS"], ["CARDS"], []]);
    expect(lastToken(reading.reader.text)).toBe(liveTokenOf({ p: livePart(KEY, "p", "a", "1"), c: livePart(KEY, "c", "a", "one held") }));
    // The card's path lands: both move, and each is told once.
    w.pages.set("a", { state: "SHOWN", mark: "2", cards: "none" });
    await pass(2_000);
    expect(eventsOf(reading.reader.text)).toEqual(["CARDS", "PAGE", "CARDS"]);
    await pass(10_000);
    expect(eventsOf(reading.reader.text)).toHaveLength(3);
  });

  it("a page back with a token of a release that told no cards is not told of cards it did not ask about, and is from then on", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1", cards: "one held" });
    const { engine } = engineOn(w.source);
    const back = await openLine(engine, { ownerRef: null, publicationRef: "a" }, livePart(KEY, "p", "a", "1"));
    expect(eventsOf(back.reader.text)).toEqual([]);
    w.pages.set("a", { state: "SHOWN", mark: "1", cards: "none" });
    await pass(2_000);
    expect(eventsOf(back.reader.text)).toEqual(["CARDS"]);
  });

  it("costs the same few reads however many lines are open", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source);
    await Promise.all(Array.from({ length: 500 }, () => openLine(engine, { ownerRef: null, publicationRef: "a" })));
    // Openings that come together share their looks.
    expect(w.reads.pages).toBeLessThanOrEqual(2);
    w.reads.pages = 0;
    await pass(20_000);
    expect([w.reads.pages, w.asked.pages]).toEqual([10, ["a"]]);
    expect([w.reads.lists, w.reads.debates, w.reads.sessions]).toEqual([0, 0, 0]);
  });

  it("looks as nobody's request: what the opener's own request carries never reaches the marks' reads", async () => {
    const request = new AsyncLocalStorage<string>();
    const { source, pages } = world();
    pages.set("a", { state: "SHOWN", mark: "1" });
    const seen: (string | undefined)[] = [];
    const { engine } = engineOn({ ...source, publicMarks: async (refs) => { seen.push(request.getStore()); return source.publicMarks(refs); } });
    await request.run("ana's request", () => openLine(engine, { ownerRef: null, publicationRef: "a" }));
    await pass(4_000);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(new Set(seen)).toEqual(new Set([undefined]));
  });

  it("asks the read's decision as the request that opens the line, and as nobody's request once the line is open", async () => {
    const request = new AsyncLocalStorage<string>();
    const w = world();
    w.debates.set("run", { ownerRef: ANA, mark: "1", publicationRef: null });
    const seen: (string | undefined)[] = [];
    const decision = async () => { await Promise.resolve(); seen.push(request.getStore()); return "run"; };
    const { engine } = engineOn(w.source);
    expect(await request.run("ana's request", () => engine.served(decision))).toBe("run");
    await request.run("ana's request", () => openLine(engine, ownDebate(ANA, "run", decision)));
    w.debates.set("run", { ownerRef: ANA, mark: "2", publicationRef: null });
    await pass(2_000);
    expect(seen).toEqual(["ana's request", undefined]);
  });

  it("reads nothing while no line is open, and starts again with the next one", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source);
    const first = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    first.line.leave();
    await pass(4_000);
    w.reads.pages = 0;
    await pass(60_000);
    expect(w.reads.pages).toBe(0);
    const second = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    await pass(2_000);
    expect(eventsOf(second.reader.text)).toEqual(["PAGE"]);
  });

  it("keeps the lines while looks fail or hang, still gives signs of life, and tells afterwards what moved", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine, journal } = engineOn(w.source);
    const { reader } = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    w.broken.looks = true;
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    await pass(30_000);
    expect([reader.ended, eventsOf(reader.text)]).toEqual([false, []]);
    expect(reader.text.split(": keep-alive\n\n").length - 1).toBeGreaterThanOrEqual(1);
    // One line of the journal a minute, with a code and nothing of the debate.
    expect(journal.filter((one) => one.event === "api.live_lines.look_failed")).toEqual([{ event: "api.live_lines.look_failed", detail: { what: "LOOK", code: "ECONNREFUSED" } }]);
    const refused = engine.look({ ownerRef: null, publicationRef: "a" }).catch((error: unknown) => String(error));
    await pass(0);
    expect(await refused).toContain("LIVE_LINE_UNAVAILABLE");
    expect(await engine.publicToken("a", 500)).toBeNull();
    w.broken.looks = false;
    await pass(2_000);
    expect(eventsOf(reader.text)).toEqual(["PAGE"]);
  });

  it("a look that hangs never holds an opening, a page's read or the signs of life", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    let hang = false;
    const { engine } = engineOn({ ...w.source, publicMarks: (refs) => hang ? new Promise(() => undefined) : w.source.publicMarks(refs) });
    const { reader } = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    hang = true;
    await pass(2_000);
    const token = engine.publicToken("a", 500);
    const opening = engine.look({ ownerRef: null, publicationRef: "a" }).catch((error: unknown) => String(error));
    await pass(500);
    expect(await token).toBeNull();
    await pass(5_000);
    expect(await opening).toContain("LIVE_LINE_UNAVAILABLE");
    await pass(20_000);
    expect(reader.text).toContain(": keep-alive");
  });

  it("gives a sign of life at least every 17 s, and ends cleanly at the end of its life", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source, { timing: { lifeMs: 120_000 } });
    const { reader } = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    await pass(110_000);
    expect(reader.text.split(": keep-alive\n\n").length - 1).toBe(6);
    expect(reader.ended).toBe(false);
    await pass(10_000);
    expect([reader.ended, engine.lines]).toEqual([true, 0]);
  });

  it("ends every line when this process gives its traffic up, and opens no more", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    let draining = false;
    const { engine } = engineOn(w.source, { draining: () => draining });
    const { reader } = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    draining = true;
    await pass(2_000);
    expect([reader.ended, eventsOf(reader.text), engine.closed()]).toEqual([true, [], true]);
  });

  it("cuts a reader who takes nothing, and only that one", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    const { engine } = engineOn(w.source);
    const slow = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    const quick = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    slow.reader.waiting = 65 * 1_024;
    await pass(2_000);
    expect([slow.reader.cut, quick.reader.cut, engine.lines]).toEqual([true, false, 1]);
  });

  it("checks the sign-ins every 15 s in one read, and ends the lines of one that is over or is another account's", async () => {
    const w = world();
    for (const [hash, ownerRef] of [["h1", ANA], ["h2", ION], ["h3", ION]] as const) w.sessions.set(hash, { ownerRef });
    const { engine } = engineOn(w.source);
    const ana = await openLine(engine, { ownerRef: ANA }, undefined, "h1");
    const ion = await openLine(engine, { ownerRef: ION }, undefined, "h2");
    const wrong = await openLine(engine, { ownerRef: ANA }, undefined, "h3");
    await pass(14_000);
    expect(w.reads.sessions).toBe(0);
    w.sessions.delete("h1");
    await pass(3_000);
    expect(w.reads.sessions).toBe(1);
    expect([ana.reader.ended, ion.reader.ended, wrong.reader.ended]).toEqual([true, false, true]);
  });

  it("while sign-ins cannot be checked the lines stay a minute, then the signed-in ones end and a visitor's stays", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.sessions.set("h1", { ownerRef: ANA });
    const { engine } = engineOn(w.source);
    const ana = await openLine(engine, { ownerRef: ANA }, undefined, "h1");
    const visitor = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    w.broken.sessions = true;
    await pass(50_000);
    expect(ana.reader.ended).toBe(false);
    await pass(14_000);
    expect([ana.reader.ended, visitor.reader.ended]).toEqual([true, false]);
  });

  it("while the site holds public reads back, no public debate is there", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    let held = false;
    const { engine } = engineOn(w.source, { publicReadsHeld: () => held });
    const { reader } = await openLine(engine, { ownerRef: null, publicationRef: "a" });
    held = true;
    expect(await engine.publicToken("a", 500)).toBeNull();
    await pass(2_000);
    expect([eventsOf(reader.text), reader.ended]).toEqual([["PAGE"], true]);
  });

  it("asks a crowd to spread its reads, in a few steps that do not tell its size", async () => {
    expect([1, 5, 6, 20, 21, 60, 61, 200, 201, 5_000].map(liveSpreadMs)).toEqual([0, 0, 1_000, 1_000, 3_000, 3_000, 10_000, 10_000, 30_000, 30_000]);
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.lists.set(ANA, "1");
    const { engine } = engineOn(w.source);
    const lines = await Promise.all(Array.from({ length: 30 }, () => openLine(engine, { ownerRef: ANA, publicationRef: "a" })));
    w.pages.set("a", { state: "SHOWN", mark: "2" });
    w.lists.set(ANA, "2");
    await pass(2_000);
    expect([...lines[0]!.reader.text.matchAll(/^event: (.+)\nid: .+\ndata: (.+)$/gmu)].map((match) => [match[1], match[2]]))
      .toEqual([["PAGE", '{"spread_ms":3000}'], ["LIST", '{"spread_ms":0}']]);
  });

  it("writes only totals in the journal, and never an event the contract does not name", async () => {
    const w = world();
    w.pages.set("a", { state: "SHOWN", mark: "1" });
    w.sessions.set("h1", { ownerRef: ANA });
    const { engine, journal } = engineOn(w.source);
    await openLine(engine, { ownerRef: null, publicationRef: "a" });
    await openLine(engine, { ownerRef: ANA, publicationRef: "a" }, undefined, "h1");
    await pass(9 * 60_000);
    expect(journal).toEqual([{ event: "api.live_lines.open", detail: { visitors: 1, signedIn: 1 } }]);
    expect(LIVE_LINE_EVENTS).toEqual(["PAGE", "CARDS", "DEBATE", "LIST"]);
  });
});

describe("an opening", () => {
  /** One opening straight on the answer, with a reply that only notes what is sent. */
  async function ask(engine: LiveLineEngine, slots: LiveLineSlots, more: Partial<LiveLineRequest>) {
    const sent: { status: number; body: unknown } = { status: 200, body: undefined };
    const reply = { status: (code: number) => { sent.status = code; return reply; }, headers: () => reply, send: (body: unknown) => { sent.body = body; return reply; } };
    await createLiveLineAnswer({ engine, slots, readSession: async () => null })({ route: "GET /v1/live", request: { headers: {} } as never, reply: reply as never, address: "home",
      person: { sessionId: "s1", ownerRef: ANA, tokenHash: "hash" }, debate: "r1", once: false, watch: async () => ownDebate(ANA, "r1"), missing: "RUN_NOT_FOUND", headers: {}, ...more });
    return sent;
  }

  it("of a debate that went between the check of its reader and the look is the same nothing, and keeps no place", async () => {
    const { source, debates } = world();
    const { engine } = engineOn(source);
    const slots = new LiveLineSlots();
    // The reader's check passed (there is something to watch), and the look then finds no such debate of this account.
    expect(await ask(engine, slots, {})).toEqual({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    debates.set("r1", { ownerRef: ION, mark: "1", publicationRef: null });
    expect(await ask(engine, slots, { once: true })).toEqual({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    expect(slots.held().names).toBe(0);
  });

  it("of an own debate asks its read's decision after the look; one that cannot be made is a failure of ours, never a debate that is not there", async () => {
    const { source, debates } = world();
    const { engine, journal } = engineOn(source);
    const slots = new LiveLineSlots();
    debates.set("r1", { ownerRef: ANA, mark: "1", publicationRef: null });
    const with_ = (served: () => Promise<string | null>) => ask(engine, slots, { once: true, watch: async () => ownDebate(ANA, "r1", served) });
    expect((await with_(async () => "r1")).status).toBe(200);
    for (const refused of [null, "r2"]) expect(await with_(async () => refused)).toEqual({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    expect((await with_(async () => { throw new Error("away"); })).status).toBe(503);
    expect((await ask(engine, slots, { watch: async () => { throw new Error("away"); } })).status).toBe(503);
    expect(journal.map((row) => row.detail)).toEqual([{ what: "DEBATE", code: "UNKNOWN" }]);
    expect(slots.held().names).toBe(0);
  });

  it("over a limit or a budget asks nothing: neither who may see the debate nor its marks", async () => {
    const { source, reads } = world();
    const { engine } = engineOn(source);
    const watch = vi.fn(async () => ({ ownerRef: ANA }));
    for (const slots of [new LiveLineSlots({ ...LIVE_LINE_LIMITS, perAddress: 0 }), new LiveLineSlots({ ...LIVE_LINE_LIMITS, openingsPerAddress: 0 })]) {
      expect(await ask(engine, slots, { watch })).toEqual({ status: 429, body: { error: "LIVE_LINES_LIMITED", message: "LIVE_LINES_LIMITED" } });
      expect(slots.held().names).toBe(0);
    }
    expect(watch).not.toHaveBeenCalled();
    expect(reads).toEqual({ pages: 0, lists: 0, debates: 0, sessions: 0 });
  });
});
