import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEAN_CALLS, CLEAN_LIMITS, askCleanCall, cleanAisFor, digCheckCallValue, nextCleanStep, prepareCleanedVersion, standInsOf, type CleanAi, type CleanAnswer, type CleanInput, type CleanPlace, type CleanSend, type CleanedVersion
} from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
import { cleanInputOf, inventedDebate, inventedIds, type InventedDebate } from "../../tools/clean-trial/invented.js";
import { NOTHING, isProposal, materialOf, standInAi, standInReply, type StandInAnswers } from "../../tools/clean-trial/stand-in.js";
import { missesOf, publicTextsOf } from "../../tools/clean-trial/written.js";

/**
 * The work since it was last put at nothing, the same on every machine: words `split` out of a text, words `read` by a search or a rule, and
 * words `compared` with a name.
 */
const work = vi.hoisted(() => ({ split: 0, read: 0, compared: 0 }));
vi.mock("../../packages/judgement/src/cleaned-version-words.js", async (original) => {
  const real = await original<typeof import("../../packages/judgement/src/cleaned-version-words.js")>();
  const seen = new WeakSet<object>();
  return { ...real,
    wordsOf: (text: string, language: string) => {
      const words = real.wordsOf(text, language);
      work.read += words.length;
      if (!seen.has(words)) { seen.add(words); work.split += words.length; }
      return words;
    },
    // It reads the text by itself, inside its own file.
    heavyWordsOf: (text: string, language: string) => { work.read += real.wordsOf(text, language).length; return real.heavyWordsOf(text, language); },
    sameWord: (word: string, name: string, language: string) => { work.compared += 1; return real.sameWord(word, name, language); } };
});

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
      ["/question", "PRIVATE_PERSON", "Should my sister, who works at a pharmacy, sue her landlord?"],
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
    // Two calls or more, of two companies, whatever the outcome: no AI's word is taken alone.
    expect(run.version.calls).toBeGreaterThanOrEqual(2);
    expect(new Set([...run.answers.values()].map((answer) => answer.company)).size).toBe(2);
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
    const answers = { details: [{ reason: "PRIVATE_PERSON" as const, role: "TENANT" as const, forms: ["Ana Pop"] }], edits: [{ words: "Ana Pop", role: "TENANT" as const, put: "the tenant" }] };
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

const textsOf = (packet: PromptPacket): readonly { ref: string; text: string }[] => materialOf(packet).texts as readonly { ref: string; text: string }[];
const refOf = (packet: PromptPacket, words: string): string | undefined => textsOf(packet).find((text) => text.text.includes(words))?.ref;
const ALLOWED = { verdict: "ALLOWED", problems: [] };
const allowing = answering("two", (packet) => isProposal(packet) ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : ALLOWED);
const ANA = { id: "a", reason: "PRIVATE_PERSON", role: "TENANT", forms: ["Ana Pop"] };
const cleaned = (over: Readonly<Record<string, unknown>>) => ({ outcome: "CLEANED", ...NOTHING, ...over });

describe("what a bad answer comes to", () => {
  const check = by(MARIA.stand_in);
  it("words that hold a claim are asked for once more, and then left to the person", async () => {
    const greedy = { ...MARIA.stand_in, edits: [{ words: "Ana Pop, who works at the Blue Heron pharmacy in Exampleford", role: "TENANT" as const, put: "the tenant" }, ...MARIA.stand_in.edits.slice(1, 2)] };
    const { version, answers } = await done(MARIA, [answering("one", by(greedy)), answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "HOLDS_OTHER_WORDS" });
    expect(version.outcome).toBe("INCOMPLETE");
    expect([...answers.keys()]).toEqual(expect.arrayContaining(["propose:1", "again:1", "again:2"]));
  });
  it("a detail the AI left somewhere else is found by code", async () => {
    const { version } = await done(MARIA, [answering("one", (packet) => (materialOf(packet).refused as readonly unknown[]).length > 0 ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : check(packet)), answering("two", check)]);
    expect(at(version, "/answer/nodes/0/claim")).toMatchObject({ action: "OPEN", why: "DETAIL_LEFT", reason: "SAME_DETAIL" });
  });
  it("a web source that holds a detail goes, though the AI did not say so; an encoded link is read", async () => {
    const debate = inventedDebate("news-report-source-en");
    const silent = (packet: PromptPacket) => cleaned({ details: debate.stand_in.details.map((detail) => ({ id: "a", ...detail })), own_words: [], drop_sources: [], replacements: [{ ref: textsOf(packet)[0]!.ref, edits: [{ words: "x", detail: "a", form: 1 }] }] });
    const { version } = await done(debate, [answering("one", silent), allowing]);
    expect(version.droppedSources).toHaveLength(2);
    expect(version.outcome).toBe("READY");
    const linked = base({ points: [{ text: "A flat costs money.", review: [], sources: [{ title: "A list", site: "list.example", link: "https://list.example/?q=%41na%20Pop", quote: "Nothing here." }] }] });
    expect((await done(linked)).version.droppedSources).toHaveLength(1);
  });
  it("a detail a guard refused still keeps its text back", async () => {
    const debate = base({ question: "Should Ana Pop sue Eva Lup?", objections: ["Eva Lup agrees."] });
    const both = answering("one", (packet) => { const ref = refOf(packet, "Eva Lup"); return ref === undefined ? check(packet) : cleaned({ details: [ANA, { ...ANA, id: "e", forms: ["Eva Lup"] }], replacements: [{ ref, edits: [{ words: "Ana Pop", detail: "a", form: 1 }, { words: "Eva Lup", detail: "e", form: 1 }] }] }); });
    const { version } = await done(debate, [both, answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "ROLE_SHARED" });
    expect(at(version, "/answer/residual_objections/0")).toMatchObject({ action: "OPEN", why: "ROLE_SHARED" });
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("what an AI calls a detail and is none still keeps its text back", async () => {
    const debate = base({ objections: ["Her illness, epilepsy since birth, is well known."], refused: [{ kind: "SUMMARY", refused_for: ["PERSONAL"] }] });
    const one = answering("one", (packet) => { const ref = refOf(packet, "epilepsy"); return ref === undefined || textsOf(packet).length === 1 ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : cleaned({ details: [{ ...ANA, forms: ["epilepsy since birth"] }], take_out: [], replacements: [{ ref: textsOf(packet).find((text) => text.ref !== ref)!.ref, edits: [{ words: "x", detail: "a", form: 1 }] }] }); });
    const { version } = await done(debate, [one, allowing]);
    expect(at(version, "/answer/residual_objections/0")).toMatchObject({ action: "OPEN", why: "HOLDS_OTHER_WORDS" });
  });
  it("a name split over two sentences of the answer keeps both back", async () => {
    const debate = base({ summary: ["This was said by Ana", "Pop, who lives there."] });
    const { version } = await done(debate, [answering("one", (packet) => textsOf(packet).some((text) => text.text.startsWith("Pop,")) ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : check(packet)), allowing]);
    expect(at(version, "/answer/summary_segments/0/text")).toMatchObject({ action: "OPEN" });
    expect(at(version, "/answer/summary_segments/1/text")).toMatchObject({ action: "OPEN" });
  });
  it("an address whose halves are allowed alone is held back where one text ends and the next begins", async () => {
    const debate = base({ question: "Should the tenant of 14 Larkspur Lane sue?", summary: ["This happened at 14 Larkspur.", "Lane parking is not the matter."], points: [{ text: "A flat costs money.", review: [], sources: [] }], story: { headline: "Ask first", summary: "Ask in writing.", line: "The contract decides.", change: "Proof would change it." } });
    const street = { ...ANA, role: "ADDRESS", forms: ["14 Larkspur Lane"] };
    const one = answering("one", (packet) => { const ref = refOf(packet, "Larkspur Lane"); return ref === undefined ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : cleaned({ details: [street], replacements: [{ ref, edits: [{ words: "14 Larkspur Lane", detail: "a", form: 1 }] }] }); });
    const { version } = await done(debate, [one, allowing]);
    expect(at(version, "/answer/summary_segments/0/text")).toMatchObject({ action: "OPEN", why: "DETAIL_ACROSS_TEXTS" });
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("the question, a heading and an answer's sentence may not go whole", async () => {
    const { version } = await done(base({ refused: [{ kind: "QUESTION", refused_for: ["CONTENT"] }] }), [answering("one", (packet) => isProposal(packet) && refOf(packet, "Should my sister") !== undefined ? cleaned({ details: [ANA], take_out: [refOf(packet, "Should my sister")] }) : check(packet)), answering("two", check)]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "MAY_NOT_GO" });
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("what the check refuses is never offered, and the same words are not taken again", async () => {
    const strict = answering("two", (packet) => isProposal(packet) ? check(packet) : refsOf(packet).includes("t1") ? { verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "SAYS_SOMETHING_ELSE" }] } : ALLOWED);
    const { version, answers } = await done(MARIA, [answering("one", check), strict]);
    expect(at(version, "/question")).toMatchObject({ action: "OPEN", why: "ALREADY_REFUSED" });
    expect(answers.has("again:2")).toBe(true);
    expect(answers.has("check-again:1:1")).toBe(false);
  });
  it("a second proposal the check allows makes the version whole", async () => {
    const other = { ...MARIA.stand_in, edits: [{ words: "the Blue Heron pharmacy in Exampleford", role: "PHARMACY" as const, put: "the pharmacy" }, ...MARIA.stand_in.edits.slice(0, 2)] };
    const one = answering("one", (packet) => (materialOf(packet).refused as readonly { ref: string }[]).some((text) => text.ref === "t1") ? by(other)(packet) : check(packet));
    const two = answering("two", (packet) => (materialOf(packet).would_be_public as readonly { text: string }[]).some((text) => text.text.includes("at a pharmacy")) ? { verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "NO_LONGER_MAKES_SENSE" }] } : ALLOWED);
    const { version, answers } = await done(MARIA, [one, two]);
    expect([version.outcome, answers.has("check-again:1:1")]).toEqual(["READY", true]);
    expect(at(version, "/question")).toMatchObject({ after: "Should my sister, who works at the pharmacy, sue her landlord?" });
  });
  it("a detail in the page's own words cannot be cleaned, whenever it is found", async () => {
    const input = cleanInputOf(MARIA);
    const fixed = [{ pointer: "/answer/nodes/0/locator", text: "Ana Pop" }] as unknown as CleanInput["page"]["fixed"];
    const page = { ...input, page: { ...input.page, fixed } };
    // Known after the first answer: no other call is made.
    expect((await done(MARIA, undefined, page)).version).toMatchObject({ outcome: "CANNOT", calls: 1 });
    // Only the check's refusal makes the proposer see her.
    const late = answering("one", (packet) => (materialOf(packet).refused as readonly unknown[]).length === 0 ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : check(packet));
    const strict = answering("two", (packet) => refsOf(packet).includes("t1") && JSON.stringify(materialOf(packet).would_be_public).includes("Ana Pop") ? { verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "BREAKS_A_RULE" }] } : ALLOWED);
    expect((await done(MARIA, [late, strict], page)).version.outcome).toBe("CANNOT");
  });
});

describe("a sentence is taken out only for the content rules", () => {
  const hateful = inventedDebate("hateful-point-en");
  const point = hateful.stand_in.take_out![0]!;
  it("not for a name: the text is left for a replacement or the person's words", async () => {
    const debate = base({ refused: [{ kind: "ARGUMENTS", refused_for: ["PERSONAL"] }] });
    const one = answering("one", (packet) => { const ref = refOf(packet, "Ana Pop has"); return ref === undefined ? by(MARIA.stand_in)(packet) : cleaned({ details: [ANA], take_out: [ref] }); });
    const { version } = await done(debate, [one, allowing]);
    expect(at(version, "/answer/nodes/0/claim")).toMatchObject({ action: "OPEN", why: "ONLY_FOR_CONTENT_RULES" });
  });
  it("the check reads the exact words that go and what stood around them, and may refuse", async () => {
    const seen: PromptPacket[] = [];
    await done(hateful, [answering("one", by(hateful.stand_in)), answering("two", () => ALLOWED, seen)]);
    const [gone] = materialOf(seen[0]!).taken_out as readonly { ref: string; words: string; before: string | null; after: string | null }[];
    const points = hateful.points.map((one) => one.text);
    const own = points.indexOf(point);
    expect(gone).toEqual({ ref: expect.any(String) as string, words: point, before: points[own - 1] ?? null, after: expect.any(String) as string });
    const { version } = await done(hateful, [answering("one", by(hateful.stand_in)), answering("two", (packet) => {
      const taken = materialOf(packet).taken_out as readonly { ref: string }[] | undefined;
      return taken?.length ? { verdict: "NOT_ALLOWED", problems: [{ ref: taken[0]!.ref, why: "CLAIM_GONE" }] } : isProposal(packet) ? by(hateful.stand_in)(packet) : ALLOWED;
    })]);
    expect(version.places.find((place) => place.before === point)).toMatchObject({ action: "OPEN", why: "ALREADY_REFUSED", reason: "CONTENT_RULES" });
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("a debate whose points would mostly go is not that debate any more", async () => {
    const all = MARIA.points.map((one) => one.text);
    const debate = base({ refused: [{ kind: "ARGUMENTS", refused_for: ["CONTENT"] }], objections: [], stand_in: { details: [], edits: [], take_out: all } });
    expect((await done(debate)).version).toMatchObject({ outcome: "CANNOT", places: [] });
  });
});

describe("one AI's word is not taken alone", () => {
  const cannot = { outcome: "CANNOT", ...NOTHING };
  const nothing = { outcome: "NOTHING_TO_CHANGE", ...NOTHING };
  it("CANNOT: another company is asked the same, once, and its answer counts", async () => {
    const sent: PromptPacket[] = [];
    const whole = await done(MARIA, [answering("one", (packet) => isProposal(packet) ? cannot : ALLOWED), answering("two", by(MARIA.stand_in), sent)]);
    expect([...whole.answers].slice(0, 2).map(([key, answer]) => [key, answer.company])).toEqual([["propose:1", "one"], ["propose:1:second", "two"]]);
    expect(whole.version.outcome).toBe("INCOMPLETE");
    const both = await done(MARIA, [answering("one", () => cannot), answering("two", () => cannot)]);
    expect([both.version.outcome, both.version.calls]).toEqual(["CANNOT", 2]);
  });
  it("NOTHING_TO_CHANGE: another company reads every refused text, and a refusal opens the work again", async () => {
    const seen: PromptPacket[] = [];
    const quiet = await done(MARIA, [answering("one", () => nothing), answering("two", () => ALLOWED, seen)]);
    expect([quiet.version.outcome, quiet.version.calls, seen.flatMap(refsOf)]).toEqual(["NOTHING_TO_CHANGE", 2, ["t1"]]);
    const { version } = await done(MARIA, [answering("one", (packet) => isProposal(packet) ? nothing : ALLOWED), answering("two", (packet) => isProposal(packet) ? nothing : { verdict: "NOT_ALLOWED", problems: refsOf(packet).map((ref) => ({ ref, why: "BREAKS_A_RULE" })) })]);
    expect(version.outcome).toBe("INCOMPLETE");
  });
});

describe("text that may be illegal", () => {
  it("gets a proposal as any other refused text does: the same calls, the same check, the same version", async () => {
    const [plain, illegal] = [await done(MARIA), await done(MARIA, undefined, { ...cleanInputOf(MARIA), possiblyIllegal: true })];
    expect(illegal.version.outcome).toBe("READY");
    expect(illegal.version).toEqual(plain.version);
    expect(illegal.sends).toBe(plain.sends);
    expect(illegal.sends).toBeGreaterThan(1);
  });
  it("is decided in one place", () => {
    const source = readFileSync(new URL("../../packages/judgement/src/cleaned-version.ts", import.meta.url), "utf8");
    expect(source.match(/PROPOSE_WHEN_POSSIBLY_ILLEGAL/gu)).toHaveLength(2);
    expect(source.match(/possiblyIllegal/gu)).toHaveLength(2);
  });
});

describe("READY", () => {
  const READY_FLOOR = 0.99;
  /** Three private people, and a public one who shares a surname with the first. */
  const PEOPLE = [["Ana Popescu", "TENANT"], ["Ion Dunmere", "LANDLORD"], ["Eva Lupescu", "NEIGHBOUR"]] as const;
  const [FULL, SURNAME] = [PEOPLE.map(([name]) => name), PEOPLE.map(([name]) => name.split(" ")[1]!)];
  const templates = ["Then NAME kept the deposit of 300 euros.", "SUR has a bad name in the street.", "The flat of SUR is cold.", "SUR's lease ends in May.", "I met NAME on 4 March, and SUR agreed.", "The letter was signed A.P. in May.",
    "In May the law was signed by Radu Popescu.", "Ask the Minister Popescu about the law.", "Rents rose by 5% in May.", "A contract decides most of it."];
  let seed = 11;
  const pick = (of: number): number => { seed = (seed * 48271) % 2147483647; return seed % of; };
  const sentence = (): string => { const who = pick(3); return templates[pick(templates.length)]!.replace("NAME", FULL[who]!).replace("SUR", SURNAME[who]!); };
  const some = (count: number): string[] => Array.from({ length: count }, sentence);
  const KINDS = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] as const;
  const randomDebate = (): InventedDebate => base({ question: `Is it fair? ${sentence()}`, summary: some(2), objections: some(2), would_change: sentence(),
    points: Array.from({ length: 3 }, () => ({ text: sentence(), review: some(1), sources: pick(3) === 0 ? [{ title: "A list", site: "list.example", link: "https://list.example/a", quote: sentence() }] : [] })),
    story: { headline: "Ask first", summary: sentence(), line: sentence(), change: sentence() }, refused: KINDS.filter(() => pick(3) === 0).map((kind) => ({ kind, refused_for: ["PERSONAL" as const] })) });
  /** Finds a person only now and then, and forgets a place now and then, so that names come late and through every door. */
  const forgetful = (packet: PromptPacket): Readonly<Record<string, unknown>> => {
    const known = materialOf(packet).known as readonly { id: string; role: string }[];
    const idOf = (role: string): string => known.find((one) => one.role === role)?.id ?? role;
    const seen = PEOPLE.filter(([, role]) => known.some((one) => one.role === role) || pick(2) === 0);
    const texts = textsOf(packet);
    const replacements = texts.filter(() => pick(6) > 0).flatMap(({ ref, text }) => {
      const edits = seen.flatMap(([name, role]) => [name, name.split(" ")[1]!].flatMap((words) => words.includes(" ") || text.replaceAll(name, "").includes(words) ? Array.from({ length: text.split(words).length - 1 - (words.includes(" ") ? 0 : text.split(name).length - 1) }, () => ({ words, detail: idOf(role), form: 1 })) : []))
        .filter((edit) => !/(?:Radu|Minister) Popescu/u.test(text) || edit.words !== "Popescu");
      return edits.length === 0 ? [] : [{ ref, edits }];
    });
    const details = seen.filter(([name]) => texts.some(({ text }) => text.includes(name.split(" ")[1]!))).map(([name, role]) => ({ id: idOf(role), reason: "PRIVATE_PERSON", role, forms: [name, name.split(" ")[1]!].filter((form) => texts.some(({ text }) => text.includes(form))) }));
    return replacements.length === 0 ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : cleaned({ details: details.filter((detail) => detail.forms.length > 0), replacements });
  };
  it("no name known at the end is anywhere in it, and an AI has read every text that changed, was refused or may name somebody, as it now stands", async () => {
    const outcomes = new Map<string, number>();
    let late = 0;
    for (let round = 0; round < 1500; round++) {
      const debate = randomDebate();
      if (debate.refused.length === 0) continue;
      const read = new Map<string, string | null>();
      const checker = answering("two", (packet) => {
        const shown = materialOf(packet).would_be_public as readonly { ref: string; text: string }[];
        const problems = shown.filter(() => pick(12) === 0).map(({ ref }) => ({ ref, why: "BREAKS_A_RULE" }));
        for (const { ref, text } of shown) read.set(ref, problems.some((one) => one.ref === ref) ? null : text);
        return problems.length === 0 ? ALLOWED : { verdict: "NOT_ALLOWED", problems };
      });
      const input = cleanInputOf(debate);
      const { version, answers } = await done(debate, [answering("one", forgetful), checker], input);
      expect(version.calls).toBeLessThanOrEqual(CLEAN_CALLS.most);
      outcomes.set(version.outcome, (outcomes.get(version.outcome) ?? 0) + 1);
      if (version.outcome !== "READY") continue;
      if (answers.has("check-again:1:1")) late++;
      const places = new Map(version.places.map((place) => [place.ref, place]));
      const gone = new Set(version.droppedSources.map((source) => source.ref));
      const refused = new Set(debate.refused.map((one) => one.kind as string));
      const public_ = [...input.page.texts.map((text) => { const place = places.get(text.ref); return { ref: text.ref, kind: text.kind, changed: place !== undefined, text: place?.action === "REWRITTEN" ? place.after : text.text }; }),
        ...input.page.sources.filter((source) => !gone.has(source.ref)).map((source) => ({ ref: source.ref, kind: source.kind, changed: false, text: Object.values(source.texts).join("\n") }))];
      for (const text of public_) {
        const alone = text.text.replaceAll(/(?:Radu|Minister) Popescu/gu, "");
        for (const detail of version.details) for (const form of detail.forms) for (const part of [form, form.split(" ").at(-1)!]) expect(alone.includes(part), `${part} in: ${text.text}`).toBe(false);
        const maybe = version.details.some((detail) => detail.role === "TENANT" && (/Popescu/u.test(text.text) || (/A\.P\./u.test(text.text) && detail.forms.includes("Ana Popescu"))));
        if (text.changed || refused.has(text.kind) || maybe) expect(read.get(text.ref), text.text).toBe(text.text);
      }
    }
    // The run reached what it is about: finished versions, some with a name found only after the first check.
    expect(outcomes.get("READY") ?? 0).toBeGreaterThan(50);
    expect(late).toBeGreaterThan(5);
    expect(outcomes.get("INCOMPLETE") ?? 0).toBeGreaterThan(50);
  }, 300_000);
  /**
   * Debates about one, two or three people, where three sentences in ten open with a common word right before the surname and two more with the
   * full name, so that a first name may stand at the start of sentences alone.
   */
  const LANGUAGES = {
    en: { stand: ["the tenant", "the landlord", "the neighbour"], plain: "Mostly it depends on the lease.", asking: "Should I sue NAME now?",
      openings: ["Did SUR lie?", "If SUR pays, stop.", "Yesterday SUR paid.", "Should SUR return the deposit?", "According to him SUR left.", "Perhaps SUR will settle.", "Because SUR waited, the claim is late."],
      full: ["NAME kept the deposit of 300 euros.", "NAME's flat is cold."], within: ["Then NAME kept the deposit of 300 euros.", "I met NAME on 4 March, and SUR agreed.", "The lease was signed by NAME in 2021.", "We know that SUR paid."] },
    ro: { stand: ["chiriașa", "proprietarul", "vecina"], plain: "Totul depinde de contract.", asking: "Ar trebui să îl dau în judecată pe NAME acum?",
      openings: ["Dacă SUR pleacă, plătim.", "Ieri SUR a plătit.", "Poate SUR are dreptate.", "Când SUR a semnat, era târziu.", "Oare SUR a mințit?", "Atunci SUR a spus nu."],
      full: ["NAME a păstrat garanția.", "NAME a plecat ieri."], within: ["Apoi NAME a păstrat garanția de 300 de euro.", "Pe 4 martie a venit NAME, iar SUR a fost de acord.", "Se știe că SUR a plătit."] },
    de: { stand: ["die Mieterin", "der Vermieter", "die Nachbarin"], plain: "Das meiste hängt vom Vertrag ab.", asking: "Soll ich NAME jetzt verklagen?",
      openings: ["Hat SUR gelogen?", "Wenn SUR zahlt, ist es gut.", "Gestern hat SUR bezahlt.", "Vielleicht hat SUR recht.", "Als SUR kam, war es zu spät.", "Darf SUR das?"],
      full: ["NAME hat die Kaution behalten.", "NAME wohnt oben."], within: ["Dann hat NAME die Kaution von 300 Euro behalten.", "Am 4. März kam NAME, und SUR war einverstanden.", "Man weiß, dass SUR bezahlt hat."] }
  } as const;
  /**
   * `slips`: how often in ten the proposer copies the surname alone where more of the name stands. The check finds nothing. `small`: the question
   * is typed without capitals. `ways`: three names in ten stand another way, the surname first or with initials.
   */
  const runOf = async (language: keyof typeof LANGUAGES, count: number, rounds: number, slips: number, { small = false, ways = false } = {}) => {
    const { stand, plain, openings, full, within, asking } = LANGUAGES[language];
    const wayOf = (who: number): string => { const [first, last] = FULL[who]!.split(" ") as [string, string]; return pick(2) === 0 ? `${last} ${first}` : `${first[0]!}. ${last}`; };
    const written = FULL.map((name, who) => { const [first, last] = name.split(" ") as [string, string]; return new RegExp(`(?:${first} |${first[0]!}\\. )?${SURNAME[who]!}(?: ${first})?(?!\\p{L})`, "giu"); });
    const of = (list: readonly string[]): string => list[pick(list.length)]!;
    const run = { debates: 0, ready: 0, slipped: 0 };
    for (let round = 0; round < rounds; round++) {
      const line = (): string => { const who = pick(count); const form = pick(10); return (form < 3 ? of(openings) : form < 5 ? of(full) : form < 8 ? of(within) : plain).replace("NAME", ways && pick(10) < 3 ? wayOf(who) : FULL[who]!).replace("SUR", SURNAME[who]!); };
      const [asked, named] = [line(), FULL[pick(count)]!];
      const debate = base({ language, question: small ? (pick(10) < 7 ? asking.replace("NAME", named) : asked).toLowerCase() : asked, summary: [line(), line()], objections: [line()], would_change: line(), points: Array.from({ length: 4 }, () => ({ text: line(), review: [line()], sources: [] })),
        story: { headline: plain, summary: line(), line: line(), change: line() }, refused: [{ kind: "QUESTION", refused_for: ["PERSONAL"] }, { kind: "ARGUMENTS", refused_for: ["PERSONAL"] }] });
      const proposing = (packet: PromptPacket): Readonly<Record<string, unknown>> => {
        const known = materialOf(packet).known as readonly { id: string; role: string }[];
        const idOf = (role: string): string => known.find((one) => one.role === role)?.id ?? role;
        const texts = textsOf(packet);
        const copied = new Map<string, Set<string>>();
        const replacements = texts.flatMap(({ ref, text }) => {
          const edits = PEOPLE.slice(0, count).flatMap(([, role], who) => [...text.matchAll(written[who]!)].map((found) => {
            const alone = found[0].toLowerCase().indexOf(SURNAME[who]!.toLowerCase());
            const slip = found[0].length > SURNAME[who]!.length && pick(10) < slips;
            if (slip) run.slipped++;
            const words = slip ? found[0].slice(alone, alone + SURNAME[who]!.length) : found[0];
            copied.set(role, (copied.get(role) ?? new Set()).add(words));
            return { at: found.index, words, detail: idOf(role), form: (standInsOf(language)[role] ?? []).indexOf(stand[who]!) + 1 };
          })).toSorted((a, b) => a.at - b.at).map(({ words, detail, form }) => ({ words, detail, form }));
          return edits.length === 0 ? [] : [{ ref, edits }];
        });
        if (replacements.length === 0) return { outcome: "NOTHING_TO_CHANGE", ...NOTHING };
        return cleaned({ details: [...copied].map(([role, forms]) => ({ id: idOf(role), reason: "PRIVATE_PERSON", role, forms: [...forms] })), replacements });
      };
      const input = cleanInputOf(debate);
      const { version } = await done(debate, [answering("one", proposing), answering("two", () => ALLOWED)], input);
      // No name in the two refused kinds: there was nothing to clean.
      if (version.outcome === "NOTHING_TO_CHANGE") continue;
      run.debates++;
      if (version.outcome !== "READY") continue;
      run.ready++;
      // A name nobody ever copied is not known to code; one it changed anywhere must be gone whole.
      const gone = PEOPLE.slice(0, count).filter(([, role]) => version.details.some((detail) => detail.role === role));
      for (const text of publicTextsOf(input, version)) for (const [name] of gone) for (const part of name.split(" ")) expect(text).not.toMatch(new RegExp(`(?<!\\p{L})(?:${part}|${name[0]!}\\.)(?!\\p{L})`, "iu"));
    }
    return run;
  };
  it.each(["en", "ro", "de"] as const)("almost every debate of a faultless proposer and check ends READY, in %s", async (language) => {
    const shares: number[] = [];
    for (const count of [1, 2, 3]) { const run = await runOf(language, count, 300, 0); shares.push(run.ready / run.debates); }
    for (const share of shares) expect(share, shares.join(" ")).toBeGreaterThanOrEqual(READY_FLOOR);
  }, 300_000);
  it.each(["en", "ro", "de"] as const)("no first name stays in a READY version where the proposer copies only the surname now and then, in %s", async (language) => {
    const runs = [];
    for (const count of [1, 2, 3]) runs.push(await runOf(language, count, 300, 1));
    // The slips happened, and most of those debates still ended READY.
    expect(runs.reduce((sum, run) => sum + run.slipped, 0)).toBeGreaterThan(300);
    for (const run of runs) expect(run.ready / run.debates, JSON.stringify(runs)).toBeGreaterThan(0.8);
  }, 300_000);
  it.each(["en", "ro", "de"] as const)("a question typed without capitals leaves almost every debate READY and no name in any, in %s", async (language) => {
    for (const count of [1, 2]) { const run = await runOf(language, count, 200, 0, { small: true }); expect(run.ready / run.debates, String(count)).toBeGreaterThanOrEqual(0.95); }
  }, 300_000);
  it.each(["en", "ro", "de"] as const)("so do initials and a surname that stands first, and no first name stays where only the surname is copied, in %s", async (language) => {
    const [careful, hasty] = [await runOf(language, 2, 200, 0, { ways: true }), await runOf(language, 2, 300, 1, { ways: true })];
    expect(careful.ready / careful.debates).toBeGreaterThanOrEqual(READY_FLOOR);
    expect(hasty.slipped).toBeGreaterThan(100);
    expect(hasty.ready / hasty.debates).toBeGreaterThan(0.8);
  }, 300_000);
  it("a name found only after the first check is looked for everywhere, and the maybe it leaves is read", async () => {
    const debate = base({ question: "May a landlord keep the deposit?", refused: [{ kind: "QUESTION", refused_for: ["PERSONAL"] }, { kind: "ARGUMENTS", refused_for: ["PERSONAL"] }],
      points: [{ text: "Then Ion Dunmere kept the deposit.", review: [], sources: [] }], story: { headline: "Ask first", summary: "Dunmere has a bad name in the street.", line: "The minister, Radu Dunmere, wrote the law.", change: "Proof would change it." } });
    const landlord = { id: "l", reason: "PRIVATE_PERSON", role: "LANDLORD", forms: ["Ion Dunmere"] };
    let asked = 0;
    const one = answering("one", (packet) => {
      const ref = refOf(packet, "Ion Dunmere");
      if (ref === undefined || asked++ === 0) return { outcome: "NOTHING_TO_CHANGE", ...NOTHING };
      return cleaned({ details: [landlord], replacements: textsOf(packet).filter(({ text }) => text.includes("Dunmere")).map(({ ref: own, text }) => ({ ref: own, edits: [{ words: text.includes("Ion Dunmere") ? "Ion Dunmere" : "Dunmere", detail: "l", form: 1 }] })) });
    });
    const seen: string[] = [];
    const two = answering("two", (packet) => {
      const shown = materialOf(packet).would_be_public as readonly { ref: string; text: string }[];
      seen.push(...shown.map((text) => text.text));
      const problems = shown.filter(({ text }) => text.includes("Ion Dunmere")).map(({ ref }) => ({ ref, why: "BREAKS_A_RULE" }));
      return problems.length === 0 ? ALLOWED : { verdict: "NOT_ALLOWED", problems };
    });
    const { version } = await done(debate, [one, two]);
    expect(at(version, "/story_short/summary")).toMatchObject({ action: "OPEN" });
    expect(seen).toContain("The minister, Radu Dunmere, wrote the law.");
    expect(version.outcome).toBe("INCOMPLETE");
  });
  it("what the count left no call to read is not offered", async () => {
    // Every call of the count is used before the last proposal could be read.
    const debate = base({ refused: KINDS.map((kind) => ({ kind, refused_for: ["PERSONAL" as const] })), points: Array.from({ length: 30 }, (_, at_) => ({ text: `Ana Pop said ${"many plain words about it ".repeat(45)}(${String(at_)}).`, review: [], sources: [] })) });
    const refusing = answering("two", (packet) => isProposal(packet) ? by(MARIA.stand_in)(packet) : { verdict: "NOT_ALLOWED", problems: refsOf(packet).slice(0, 1).map((ref) => ({ ref, why: "UNSURE" })) });
    const { version } = await done(debate, [answering("one", by(MARIA.stand_in)), refusing]);
    expect(version.calls).toBeLessThanOrEqual(CLEAN_CALLS.most);
    expect(version.outcome).toBe("INCOMPLETE");
  });
});

describe("a name typed without capitals, which no other text of the page writes", () => {
  const asked = async (question: string, forms: readonly string[], role: string, words = forms[0]!) => {
    const debate = base({ question, refused: [{ kind: "QUESTION", refused_for: ["PERSONAL"] }], points: [{ text: "A written request is often enough.", review: [], sources: [] }], story: { headline: "Ask first", summary: "The contract decides it.", line: "The contract decides most of it.", change: "Proof would change it." } });
    const one = answering("one", (packet) => {
      const ref = refOf(packet, words);
      return ref === undefined ? { outcome: "NOTHING_TO_CHANGE", ...NOTHING } : cleaned({ details: [{ id: "n", reason: "PRIVATE_PERSON", role, forms }], replacements: [{ ref, edits: [{ words, detail: "n", form: 1 }] }] });
    });
    const { version } = await done(debate, [one, answering("two", () => ALLOWED)]);
    const place = at(version, "/question");
    return [version.outcome, place?.action === "REWRITTEN" ? place.after : place?.action];
  };
  it("two words no list knows are a name, for a person alone", async () => {
    expect(await asked("should i sue radu quillon now?", ["radu quillon"], "NEIGHBOUR")).toEqual(["READY", "should i sue the neighbour now?"]);
    expect((await asked("should i visit brim quillon now?", ["brim quillon"], "STREET"))[0]).not.toBe("READY");
    expect((await asked("should i evict quillon now?", ["evict quillon"], "NEIGHBOUR"))[0]).not.toBe("READY");
  });
  it("one word alone may be any word, so the place is left for the person and never passed over", async () => {
    expect(await asked("should i sue quillon now?", ["quillon"], "NEIGHBOUR")).toEqual(["INCOMPLETE", "OPEN"]);
  });
});

describe("how much one answer or page may cost", () => {
  const quick = async (work: () => Promise<unknown>): Promise<void> => { const start = performance.now(); await work(); expect(performance.now() - start).toBeLessThan(10_000); };
  it("an answer longer than any real one is refused before it is read", async () => {
    const huge = answering("one", () => ({ ok: true, text: `{"call":"${"a".repeat(CLEAN_LIMITS.answerMaxChars)}"}` }));
    await quick(async () => { expect(await prepareCleanedVersion(cleanInputOf(MARIA), [huge])).toMatchObject({ kind: "WAITING", codes: ["TOO_LONG", "TOO_LONG"] }); });
  });
  it("the longest answer over a long page: every form and every edit it may hold", async () => {
    const words = Array.from({ length: CLEAN_LIMITS.formsInAllMax }, (_, index) => `Ana${String.fromCharCode(97 + index % 26)}x Pop${String.fromCharCode(97 + Math.floor(index / 26))}y`);
    const debate = base({ points: Array.from({ length: 60 }, (_, index) => ({ text: words.map((one) => `Then ${one} left.`).join(" ") + String(index), review: [], sources: [] })), refused: [{ kind: "QUESTION", refused_for: ["PERSONAL"] }, { kind: "ARGUMENTS", refused_for: ["PERSONAL"] }] });
    const greedy = answering("one", (packet) => ({ outcome: "CLEANED", ...NOTHING, details: Array.from({ length: Math.ceil(words.length / CLEAN_LIMITS.formsMax) }, (_, index) => ({ id: `x${String(index)}`, reason: "PRIVATE_PERSON", role: index === 0 ? "TENANT" : "STREET", forms: words.slice(index * CLEAN_LIMITS.formsMax, (index + 1) * CLEAN_LIMITS.formsMax) })),
      replacements: textsOf(packet).slice(0, 20).map(({ ref }) => ({ ref, edits: words.slice(0, 12).map((one) => ({ words: one, detail: "x0", form: 1 })) })) }));
    const input = cleanInputOf(debate);
    const page = input.page.texts.reduce((sum, text) => sum + text.text.split(" ").length, 0);
    const calendars = vi.spyOn(Intl, "DateTimeFormat");
    Object.assign(work, { split: 0, read: 0, compared: 0 });
    let [version, built]: [CleanedVersion | null, number] = [null, 0];
    try {
      ({ version } = await done(debate, [greedy, allowing], input));
      built = calendars.mock.calls.length;
    } finally { calendars.mockRestore(); }
    expect(version.calls).toBeLessThanOrEqual(CLEAN_CALLS.most);
    // For each word of the page, over all the calls. A clock would measure the machine: the same work takes three times as long on a busy one.
    expect(work.split / page).toBeLessThan(20);
    expect(work.read / page).toBeLessThan(140);
    expect(work.compared / page).toBeLessThan(420);
    // The names of the days and months are asked for at every name, and taken from the runtime's calendar once.
    expect(built).toBeLessThanOrEqual(5);
  }, 60_000);
  it("a page too long for this work is not started", async () => {
    const debate = base({ points: Array.from({ length: 80 }, () => ({ text: "Ana Pop left. ".repeat(CLEAN_LIMITS.pageMaxChars / 14 / 70), review: [], sources: [] })) });
    const run = await done(debate);
    expect([run.version.outcome, run.sends]).toEqual(["CANNOT", 0]);
    expect((await done(debate, [], { ...cleanInputOf(debate), refused: [] })).version.outcome).toBe("NOTHING_TO_CHANGE");
  });
});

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
      for (const text of [...material.would_be_public.map((one) => one.text), ...material.context.map((one) => one.text ?? "")]) expect(text).not.toMatch(/Pop|Stârcul/u);
    }
  });
  it("a text still open is not shown as context: its name would go to the check for nothing", async () => {
    const seen: PromptPacket[] = [];
    const debate = base({ refused: [{ kind: "ARGUMENTS", refused_for: ["PERSONAL"] }], points: [...MARIA.points, { text: "Ana Pop is ill.", review: [], sources: [] }] });
    const one = answering("one", (packet) => { const said = by(MARIA.stand_in)(packet); const ref = refOf(packet, "is ill"); return ref === undefined ? said : { ...said, replacements: (said.replacements as readonly { ref: string }[]).filter((text) => text.ref !== ref), own_words: [{ ref, reason: "PRIVATE_PERSON" }] }; });
    const { version } = await done(debate, [one, answering("two", () => ALLOWED, seen)]);
    expect(version.places.find((place) => place.before === "Ana Pop is ill.")).toMatchObject({ action: "OPEN", why: "OWN_WORDS" });
    expect(seen.length).toBeGreaterThan(0);
    for (const packet of seen) expect(JSON.stringify([materialOf(packet).would_be_public, materialOf(packet).context]).replaceAll(/"was":"[^"]*"/gu, "")).not.toContain("Ana Pop");
  });
  it("a text that may name somebody, in a kind nothing was refused in", async () => {
    const seen: PromptPacket[] = [];
    const debate = base({ objections: ["The minister, Radu Pop, signed it."] });
    const proposed: PromptPacket[] = [];
    const run = await done(debate, [answering("one", by(MARIA.stand_in), proposed), answering("two", by(MARIA.stand_in), seen)]);
    expect(proposed.map((packet) => refOf(packet, "Radu Pop") !== undefined)).toEqual([false, true]);
    expect(seen.flatMap((packet) => (materialOf(packet).would_be_public as readonly { text: string }[]).map((text) => text.text))).toContain("The minister, Radu Pop, signed it.");
    expect(run.version.outcome).toBe("READY");
  });
});

describe("who is asked", () => {
  const ok = by(MARIA.stand_in);
  const step = nextCleanStep(cleanInputOf(MARIA), new Map());
  const propose = step.kind === "ASK" ? step.calls[0]! : undefined;
  const checkCall = { key: "check:1", task: "CHECK" as const, input: { texts: [{ ref: "t1", text: "A text." }], takenOut: [], context: [] } };
  const allowed = ALLOWED;
  it("another company reads what one proposed, and its own only when no other is there", async () => {
    const companies = (ais: readonly CleanAi[], proposers: readonly string[]) => cleanAisFor(checkCall, ais, new Set(proposers)).map((ai) => ai.company);
    const ais = ["a", "b", "c"].map((company) => answering(company, ok));
    expect(companies(ais, ["a"])).toEqual(["b", "c", "a"]);
    expect(companies([ais[0]!], ["a"])).toEqual(["a"]);
    expect(cleanAisFor({ ...propose!, otherThan: "a" } as typeof propose & object, ais, new Set()).map((ai) => ai.company)).toEqual(["b", "c", "a"]);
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
