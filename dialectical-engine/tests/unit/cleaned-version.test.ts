import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEAN_CALLS, askCleanCall, cleanAisFor, digCheckCallValue, nextCleanStep, prepareCleanedVersion, type CleanAi, type CleanAnswer, type CleanInput, type CleanPlace, type CleanSend, type CleanedVersion
} from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
import { cleanInputOf, inventedDebate, inventedIds, type InventedDebate } from "../../tools/clean-trial/invented.js";
import { isProposal, materialOf, standInAi, standInReply, type StandInAnswers } from "../../tools/clean-trial/stand-in.js";
import { missesOf, publicTextsOf } from "../../tools/clean-trial/written.js";

/** The cleaned version from the first call to the finished places, on invented debates and stand-ins: no AI is asked. */
const MARIA = inventedDebate("tenant-en");
const base = (over: Partial<InventedDebate>): InventedDebate => ({ ...MARIA, ...over });
const done = async (debate: InventedDebate, ais: readonly CleanAi[] = [standInAi("one", debate.stand_in, debate.language), standInAi("two", debate.stand_in, debate.language)], input: CleanInput = cleanInputOf(debate)) => {
  const run = await prepareCleanedVersion(input, ais);
  if (run.kind !== "DONE") throw new Error(`waiting: ${run.codes.join(",")}`);
  return run;
};
const at = (version: CleanedVersion, pointer: string): CleanPlace | undefined => version.places.find((place) => place.pointer === pointer);
const answering = (company: string, reply: (packet: PromptPacket) => Readonly<Record<string, unknown>> | CleanSend, sent: PromptPacket[] = []): CleanAi => ({ company, send: (packet) => {
  sent.push(packet);
  const given = reply(packet);
  return Promise.resolve("ok" in given ? given as CleanSend : { ok: true, text: JSON.stringify({ call: digCheckCallValue(packet), ...given }) });
} });
const by = (answers: StandInAnswers, language = "en") => (packet: PromptPacket) => standInReply(answers, packet, language);
const refsOf = (packet: PromptPacket): readonly string[] => (materialOf(packet).would_be_public as readonly { ref: string }[]).map((one) => one.ref);

describe("Maria's debate", () => {
  it("becomes the version the owner described, and nothing else on the page changes", async () => {
    const input = cleanInputOf(MARIA);
    const { version } = await done(MARIA);
    expect(version.outcome).toBe("READY");
    expect(version.places.map((place) => [place.pointer, place.reason, place.action === "REWRITTEN" ? place.after : place.action])).toEqual([
      ["/question", "PRIVATE_PERSON", "Should my sister, who works in a pharmacy, sue her landlord?"],
      ["/answer/nodes/0/claim", "SAME_DETAIL", "The tenant has a written contract, so the deposit of 1,200 euros can be claimed back."],
      ["/story_short/summary", "SAME_DETAIL", "The tenant is in a strong position, but a written request should come first."]]);
    const touched = new Set(version.places.map((place) => place.ref));
    for (const text of input.page.texts.filter((one) => !touched.has(one.ref))) expect(publicTextsOf(input, version)).toContain(text.text);
  });
});

describe("every invented debate, on the stand-in", () => {
  it.each(inventedIds())("%s: does what its file expects, within the calls a refused debate may take", async (id) => {
    const debate = inventedDebate(id);
    const input = cleanInputOf(debate);
    const run = await done(debate);
    expect(missesOf(debate, input, run)).toEqual([]);
    expect(run.version.calls).toBe(run.answers.size);
    expect(run.version.calls).toBeLessThanOrEqual(CLEAN_CALLS.most);
    // Two calls or more whenever there is a version to show: one proposes, another reads it.
    if (run.version.outcome === "READY") expect(run.version.calls).toBeGreaterThanOrEqual(2);
    // Nothing to read again when there is none.
    else expect(run.version.calls).toBe(1);
  });
});

describe("how many calls", () => {
  it("none for a debate that passes", async () => {
    const run = await done(MARIA, [], { ...cleanInputOf(MARIA), refused: [] });
    expect([run.version.outcome, run.version.calls, run.sends]).toEqual(["NOTHING_TO_CHANGE", 0, 0]);
  });
  it("never more than the most, whatever the AIs answer and however much is refused", async () => {
    const long = Array.from({ length: 40 }, (_, index) => ({ text: `Ana Pop said ${"many plain words about it ".repeat(40)}(${String(index)}).`, review: [`Ana Pop was asked again about point ${String(index)}.`], sources: [] }));
    const debate = base({ points: long, refused: (["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] as const).map((kind) => ({ kind, refused_for: ["PERSONAL" as const] })) });
    const answers = { details: [{ reason: "PRIVATE_PERSON" as const, forms: ["Ana Pop"], stand_in: "the tenant" }], edits: [{ words: "Ana Pop", put: "the tenant" }] };
    let seed = 7;
    const chance = (of: number): boolean => { seed = (seed * 48271) % 2147483647; return seed % of === 0; };
    for (let round = 0; round < 6; round++) {
      const ai = answering("one", (packet) => {
        const honest = by(answers)(packet);
        if (!isProposal(packet)) { const refs = refsOf(packet).filter(() => chance(3)); return refs.length === 0 ? { verdict: "ALLOWED", problems: [] } : { verdict: "NOT_ALLOWED", problems: refs.map((ref) => ({ ref, why: "UNSURE" })) }; }
        return honest.outcome === "CLEANED" && (honest.replacements as readonly object[]).length > 1 && chance(2) ? { ...honest, replacements: (honest.replacements as readonly object[]).slice(1) } : honest;
      });
      const { version } = await done(debate, [ai]);
      expect(version.calls).toBeGreaterThanOrEqual(2);
      expect(version.calls).toBeLessThanOrEqual(CLEAN_CALLS.most);
    }
  });
});

describe("what a bad answer comes to", () => {
  const check = by(MARIA.stand_in);
  const withEdits = (edits: StandInAnswers["edits"], details = MARIA.stand_in.details) => ({ ...MARIA.stand_in, details, edits: [...edits, ...MARIA.stand_in.edits.slice(1)] });
  it("a proposal that changes the claim is asked for once more, and then left to the person", async () => {
    const lying = withEdits([{ words: "my sister Ana Pop, who works at the Unirea pharmacy in Cluj, sue her landlord", put: "my sister, who works in a pharmacy, not sue her landlord" }]);
    const { version, answers } = await done(MARIA, [answering("one", by(lying)), answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "NEGATION_CHANGED" });
    expect(version.outcome).toBe("INCOMPLETE");
    expect([...answers.keys()]).toEqual(expect.arrayContaining(["propose:1", "again:1", "again:2"]));
  });
  it("a detail the AI left somewhere else is found by code", async () => {
    const blind = { ...MARIA.stand_in, edits: MARIA.stand_in.edits.slice(0, 1) };
    const { version } = await done(MARIA, [answering("one", (packet) => (materialOf(packet).refused as readonly unknown[] | undefined)?.length ? { outcome: "NOTHING_TO_CHANGE", details: [], replacements: [], take_out: [], drop_sources: [] } : by(blind)(packet)), answering("two", check)]);
    expect(at(version, "/answer/nodes/0/claim")).toMatchObject({ action: "OPEN", why: "DETAIL_LEFT", reason: "SAME_DETAIL" });
  });
  it("a web source that holds a detail goes, though the AI did not say so", async () => {
    const debate = inventedDebate("news-report-source-en");
    const silent = (packet: PromptPacket) => ({ outcome: "CLEANED", details: debate.stand_in.details, take_out: [], drop_sources: [], replacements: [{ ref: refsOfTexts(packet)[0]!, edits: [{ words: "x", put: "y" }] }] });
    const { version } = await done(debate, [answering("one", silent), answering("two", () => ({ verdict: "ALLOWED", problems: [] }))]);
    expect(version.droppedSources).toHaveLength(2);
    expect(version.outcome).toBe("READY");
  });
  it("a detail a guard refused still keeps its text back", async () => {
    const judging = withEdits([], [{ reason: "PRIVATE_PERSON", forms: ["Ana Pop"], stand_in: "the judge" }]);
    const { version } = await done(MARIA, [answering("one", by({ ...judging, edits: [{ words: "Ana Pop", put: "the judge" }] })), answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "STAND_IN_ADDS_AN_OFFICE" });
  });
  it("the question, a heading and an answer's sentence may not go whole", async () => {
    const { version } = await done(MARIA, [answering("one", (packet) => isProposal(packet) && refsOfTexts(packet).includes("t1") ? { outcome: "CLEANED", details: MARIA.stand_in.details, replacements: [], take_out: ["t1"], drop_sources: [] } : check(packet)), answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN" });
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("a debate whose points would mostly go is not that debate any more", async () => {
    const all = MARIA.points.map((point) => `Ana Pop: ${point.text}`);
    const debate = base({ refused: [{ kind: "ARGUMENTS", refused_for: ["PERSONAL"] }], points: MARIA.points.map((point, index) => ({ ...point, text: all[index]! })), objections: [], stand_in: { ...MARIA.stand_in, take_out: all, edits: [] } });
    expect((await done(debate)).version).toMatchObject({ outcome: "CANNOT", places: [] });
  });
  it("what the check refuses is never offered, and the same words are not taken again", async () => {
    const strict = answering("two", (packet) => refsOf(packet).includes("t1") ? { verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "SAYS_SOMETHING_ELSE" }] } : { verdict: "ALLOWED", problems: [] });
    const { version, answers } = await done(MARIA, [answering("one", check), strict]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "ALREADY_REFUSED" });
    expect(answers.has("again:2")).toBe(true);
    expect(answers.has("check-again:1")).toBe(false);
  });
  it("a second proposal the check allows makes the version whole", async () => {
    const other = { ...MARIA.stand_in, edits: [{ words: "my sister Ana Pop, who works at the Unirea pharmacy in Cluj", put: "my sister, who works at a pharmacy" }, ...MARIA.stand_in.edits.slice(1)] };
    const one = answering("one", (packet) => (materialOf(packet).refused as readonly { ref: string }[] | undefined)?.some((text) => text.ref === "t1") ? by(other)(packet) : check(packet));
    const two = answering("two", (packet) => (materialOf(packet).would_be_public as readonly { text: string }[]).some((text) => text.text.includes("in a pharmacy")) ? { verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "NO_LONGER_MAKES_SENSE" }] } : { verdict: "ALLOWED", problems: [] });
    const { version, answers } = await done(MARIA, [one, two]);
    expect([version.outcome, answers.has("check-again:1")]).toEqual(["READY", true]);
    expect(at(version, "/question")).toMatchObject({ after: "Should my sister, who works at a pharmacy, sue her landlord?" });
  });
  it("a detail in the page's own words cannot be cleaned", async () => {
    const input = cleanInputOf(MARIA);
    const fixed = [{ pointer: "/answer/nodes/0/locator", text: "Ana Pop" }] as unknown as CleanInput["page"]["fixed"];
    expect((await done(MARIA, undefined, { ...input, page: { ...input.page, fixed } })).version.outcome).toBe("CANNOT");
  });
});
const refsOfTexts = (packet: PromptPacket): readonly string[] => (materialOf(packet).texts as readonly { ref: string }[]).map((one) => one.ref);

describe("the check reads what would be public", () => {
  it("every text of the refused kind and every changed one, once, with what it was, and the words taken out are named nowhere else", async () => {
    const debate = inventedDebate("tenant-ro");
    const seen: PromptPacket[] = [];
    const { version } = await done(debate, [answering("one", by(debate.stand_in, "ro")), answering("two", by(debate.stand_in, "ro"), seen)]);
    const input = cleanInputOf(debate);
    const read = seen.flatMap(refsOf);
    expect(new Set(read).size).toBe(read.length);
    expect(new Set(read)).toEqual(new Set([...input.page.texts.filter((text) => ["QUESTION", "ARGUMENTS"].includes(text.kind)).map((text) => text.ref), ...version.places.map((place) => place.ref)]));
    for (const packet of seen) {
      const material = materialOf(packet) as { would_be_public: readonly { ref: string; text: string; was?: string }[]; context: readonly { text?: string }[] };
      for (const text of material.would_be_public) expect(text.was === undefined).toBe(!version.places.some((place) => place.ref === text.ref));
      for (const text of [...material.would_be_public.map((one) => one.text), ...material.context.map((one) => one.text ?? "")]) expect(text).not.toMatch(/Pop|Unirea/u);
    }
  });
});

describe("who is asked", () => {
  const ok = by(MARIA.stand_in);
  const step = nextCleanStep(cleanInputOf(MARIA), new Map());
  const propose = step.kind === "ASK" ? step.calls[0]! : undefined;
  const checkCall = { key: "check:1", task: "CHECK" as const, input: { texts: [{ ref: "t1", text: "A text." }], context: [] } };
  const allowed = { verdict: "ALLOWED", problems: [] };
  it("another company reads what one proposed, and its own only when no other is there", async () => {
    const companies = (ais: readonly CleanAi[], proposers: readonly string[]) => cleanAisFor("CHECK", ais, new Set(proposers)).map((ai) => ai.company);
    const ais = ["a", "b", "c"].map((company) => answering(company, ok));
    expect(companies(ais, ["a"])).toEqual(["b", "c", "a"]);
    expect(companies([ais[0]!], ["a"])).toEqual(["a"]);
    const { answers } = await done(MARIA);
    for (const answer of answers.values()) expect(answer.company).toBe(answer.task === "PROPOSE" ? "one" : "two");
  });
  it("the same AI again with the same bytes, then each other one once", async () => {
    const sent: PromptPacket[] = [];
    const asked: string[] = [];
    const broken = (company: string) => answering(company, () => { asked.push(company); return { nothing: true }; }, sent);
    const result = await askCleanCall(propose!, [broken("a"), broken("b"), broken("c")], new Set());
    expect([asked, result.kind, result.sends]).toEqual([["a", "a", "b", "c"], "UNANSWERED", 4]);
    expect(new Set(sent.map((packet) => JSON.stringify(packet))).size).toBe(1);
    expect(await askCleanCall(propose!, [answering("a", () => ({ ok: false, why: "NO_ANSWER" })), answering("b", ok)], new Set())).toMatchObject({ kind: "ANSWERED", sends: 3, answer: { company: "b" } });
  });
  it("a money stop asks nobody else; a check one vendor declines is never taken to another", async () => {
    const asked: string[] = [];
    const next = answering("b", () => { asked.push("b"); return allowed; });
    const failing = (why: "STOP" | "DECLINED") => answering("a", () => ({ ok: false, why }));
    expect(await askCleanCall(propose!, [failing("STOP"), next], new Set())).toEqual({ kind: "UNANSWERED", sends: 1, codes: ["STOP"] });
    expect(await askCleanCall(checkCall, [failing("DECLINED"), next], new Set())).toEqual({ kind: "UNANSWERED", sends: 1, codes: ["DECLINED"] });
    expect(asked).toEqual([]);
    // A proposal may go to another AI, once each: whatever it says is checked.
    expect(await askCleanCall(propose!, [failing("DECLINED"), answering("b", ok)], new Set())).toMatchObject({ kind: "ANSWERED", sends: 2 });
  });
});

describe("work that waited", () => {
  it("goes on from the answers kept and buys none twice, to the same version", async () => {
    const input = cleanInputOf(MARIA);
    const whole = await done(MARIA);
    let left = 3;
    const failing = (company: string): CleanAi => ({ company, send: async (packet) => left-- > 0 ? standInAi(company, MARIA.stand_in, "en").send(packet) : { ok: false, why: "STOP" } });
    const waiting = await prepareCleanedVersion(input, [failing("one"), failing("two")]);
    expect([waiting.kind, waiting.answers.size]).toEqual(["WAITING", 3]);
    // Kept answers survive being written down and read again.
    const kept = new Map(JSON.parse(JSON.stringify([...waiting.answers])) as [string, CleanAnswer][]);
    const sent: PromptPacket[] = [];
    const rest = await prepareCleanedVersion(input, [answering("one", by(MARIA.stand_in), sent), answering("two", by(MARIA.stand_in), sent)], kept);
    expect(rest.kind === "DONE" && rest.version).toEqual(whole.version);
    expect(sent).toHaveLength(whole.version.calls - 3);
  });
});

describe("what leaves the work", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("nothing is printed, and a failed call says a code and none of the text", async () => {
    const lines: unknown[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, name).mockImplementation((...args) => { lines.push(args); });
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => { lines.push(chunk); return true; });
    await done(MARIA);
    const failed = await prepareCleanedVersion(cleanInputOf(MARIA), [answering("one", () => ({ outcome: "Ana Pop" }))]);
    vi.restoreAllMocks();
    expect(lines).toEqual([]);
    expect(failed).toMatchObject({ kind: "WAITING", codes: ["NO_FORM", "NO_FORM"] });
  });
});
