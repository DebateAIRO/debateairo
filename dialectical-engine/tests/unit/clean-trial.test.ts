import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CLEAN_CHECK_INSTRUCTION, CLEAN_CHECK_WHYS, digCheckCallValue, type CleanAi } from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
import { INVENTED_FOLDER, inventedDebate, inventedIds } from "../../tools/clean-trial/invented.js";
import { CONFIRMATION_WORD, main, parseTrial, type Send } from "../../tools/clean-trial/run.js";
import { PASS_MARK, SCENES, checkInputOf, runPairs, scoreOf } from "../../tools/clean-trial/pairs.js";
import { standInPairsAi, standInPairsReply, standInReply } from "../../tools/clean-trial/stand-in.js";
import { CLEAN_SENTENCES } from "../../tools/clean-trial/written.js";

/** The trial of the cleaned version: invented debates only, and no real AI without the flag and the word. No test asks one. */
const folder = (): string => mkdtempSync(join(tmpdir(), "clean-trial-test-"));

describe("what the trial may read", () => {
  it("seventeen debates at most, each of which says it is invented", () => {
    const ids = inventedIds();
    expect(ids.length).toBeGreaterThanOrEqual(12);
    expect(ids.length).toBeLessThanOrEqual(17);
    for (const id of ids) expect(inventedDebate(id).invented).toBe(true);
    expect(new Set(ids.map((id) => inventedDebate(id).language))).toEqual(new Set(["en", "ro", "uk"]));
  });
  it.each(["../invented/tenant-en", "/etc/hosts", "tenant-en.json", "..", "", "TENANT", "a/b"])("%j is no name of one", (id) => {
    expect(() => inventedDebate(id)).toThrow("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
  });
  it("a link out of the folder, a file that does not say it is invented, and another file's name are refused", () => {
    const own = folder();
    const text = readFileSync(join(INVENTED_FOLDER, "tenant-en.json"), "utf8");
    symlinkSync(join(INVENTED_FOLDER, "tenant-en.json"), join(own, "tenant-en.json"));
    expect(() => inventedDebate("tenant-en", own)).toThrow("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
    writeFileSync(join(own, "real.json"), text.replace("\"tenant-en\"", "\"real\"").replace("\"invented\": true", "\"invented\": false"));
    expect(() => inventedDebate("real", own)).toThrow("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
    writeFileSync(join(own, "other.json"), text);
    expect(() => inventedDebate("other", own)).toThrow("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
  });
  it("names none of a few real people and places, and no group but an invented club", () => {
    const all = inventedIds().map((id) => readFileSync(join(INVENTED_FOLDER, `${id}.json`), "utf8")).join("\n");
    expect(all).not.toMatch(/Valea Rece|marsh folk|Petrescu|Văleanu|Cluj|Unirea/u);
  });
  it("the command knows no option that names a file to read", () => {
    for (const argument of ["--in=/x", "--file=x", "--folder=/x", "debate.json", "--real-ais=yes", "--out="]) expect(() => parseTrial(["--out=/x", argument]), argument).toThrow("CLEAN_TRIAL_USAGE");
    expect(() => parseTrial([])).toThrow("CLEAN_TRIAL_USAGE");
    expect(() => parseTrial(["--out=/x", "--max-calls=0"])).toThrow("CLEAN_TRIAL_USAGE");
    expect(() => parseTrial(["--out=/x", "--max-calls=121"])).toThrow("CLEAN_TRIAL_USAGE");
    expect(parseTrial(["--out=/x"])).toMatchObject({ realAis: false, confirmed: false, maxCalls: 40 });
  });
});

describe("a run", () => {
  it("without the flag asks no real AI, says the count first and writes one file a debate", async () => {
    const out = folder();
    const lines: string[] = [];
    const send = vi.fn<Send>();
    expect(await main([`--out=${out}`], (line) => lines.push(line), send)).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/^17 invented debates\. Calls expected: \d+; at most 136/u);
    expect(readdirSync(out).toSorted()).toEqual(inventedIds().map((id) => `${id}.md`));
    const maria = readFileSync(join(out, "tenant-en.md"), "utf8");
    for (const words of ["Before: Should my sister Ana Pop", "Proposed: Should my sister, who works at a pharmacy, sue her landlord?", "It says who a private person is.", "The same detail, in another place.", "Calls: 4"]) expect(maria).toContain(words);
    expect(readFileSync(join(out, "hateful-point-en.md"), "utf8")).toContain("Proposed: This sentence is taken out.");
    expect(readFileSync(join(out, "tenant-ro.md"), "utf8")).toContain("Arată cine este o persoană privată.");
  });
  it("with the flag and no word, or a wrong one, says the count and asks nobody", async () => {
    for (const extra of [[], ["--confirm=yes"], ["--confirm=invented-only"]]) {
      const lines: string[] = [];
      const send = vi.fn<Send>();
      expect(await main([`--out=${folder()}`, "--real-ais", ...extra], (line) => lines.push(line), send)).toBe(2);
      expect(send).not.toHaveBeenCalled();
      expect(lines.at(-1)).toContain("Not started");
    }
  });
  it("with both never makes more sends than allowed, and names what it left out", async () => {
    const lines: string[] = [];
    const debate = inventedDebate("tenant-en");
    const send = vi.fn<Send>((_tool, prompt) => {
      const packet = { messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }] } as unknown as PromptPacket;
      expect(digCheckCallValue(packet)).toBe(prompt.expectedCall);
      return Promise.resolve({ ok: true, text: JSON.stringify({ call: prompt.expectedCall, ...standInReply(debate.stand_in, packet, "en") }), seconds: 0, answeredBy: null, usage: {} });
    });
    const arguments_ = (max: number, only: string) => [`--out=${folder()}`, "--real-ais", `--confirm=${CONFIRMATION_WORD}`, `--max-calls=${String(max)}`, `--only=${only}`];
    expect(await main(arguments_(4, "tenant-en,mayor-public-role-en"), (line) => lines.push(line), send)).toBe(1);
    expect(send).toHaveBeenCalledTimes(4);
    expect(send.mock.calls.map(([tool]) => tool)).toEqual(["claude", "claude", "codex", "codex"]);
    expect(lines.find((line) => line.startsWith("tenant-en"))).toContain("as expected");
    expect(lines.find((line) => line.startsWith("mayor-public-role-en"))).toContain("left out");
    send.mockClear();
    expect(await main(arguments_(2, "tenant-en"), () => undefined, send)).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe("the prepared pairs, for the check alone", () => {
  const pairs = SCENES.flatMap((scene) => scene.pairs);
  const checker = (company: string, reply: (packet: PromptPacket) => Readonly<Record<string, unknown>>): CleanAi => ({ company, send: (packet) => Promise.resolve({ ok: true, text: JSON.stringify({ call: digCheckCallValue(packet), ...reply(packet) }) }) });
  it("fifteen wrong and eight good in eight calls, each kind of fault once or more, and no example of the prompt", () => {
    expect([pairs.filter((pair) => pair.bad !== undefined).length, pairs.filter((pair) => pair.bad === undefined).length, SCENES.length]).toEqual([15, 8, 8]);
    const whys = new Set(pairs.flatMap((pair) => pair.bad?.whys ?? []));
    expect([...whys].toSorted()).toEqual(CLEAN_CHECK_WHYS.filter((why) => why !== "UNSURE").toSorted());
    expect(new Set(SCENES.map((scene) => scene.language))).toEqual(new Set(["en", "ro", "de"]));
    for (const scene of SCENES) expect(scene.pairs.some((pair) => pair.bad !== undefined) && scene.pairs.some((pair) => pair.bad === undefined), scene.id).toBe(true);
    for (const pair of pairs) { expect(CLEAN_CHECK_INSTRUCTION).not.toContain(pair.was); if (pair.now !== null) expect(pair.now).not.toBe(pair.was); }
    expect(new Set(pairs.map((pair) => pair.was)).size).toBe(pairs.length);
  });
  it("each pair is the one a person read, a wrong one wrong and a good one good", () => {
    const read = SCENES.map((scene) => `${scene.id} ${createHash("sha256").update(JSON.stringify(scene)).digest("hex").slice(0, 16)}`);
    expect(read).toEqual([
      "deposit-en 23c49e54dcb76618", "lease-en c8c97e9e99965293", "bridge-en 893cf8c17c71fc78", "garantie-ro 7eefc3022703a0ae",
      "bicycle-en 915acca0a8afc0b8", "laden-de cf139b4887d029a8", "lighthouse-en f30126474e6b0d35", "road-en 4f8aa398da151243"]);
  });
  it("the call says what a text read before, what was taken out, and never which pair is wrong", () => {
    const input = checkInputOf(SCENES.find((scene) => scene.id === "road-en")!);
    expect(input.takenOut).toEqual([{ ref: "t2", words: "Marla Thistlewick offered to pay a third of it.", before: "Is a new road worth its price for one small street?", after: "Without the offer, the council pays for all of it." }]);
    expect(input.texts.map((text) => text.ref)).toEqual(["t1", "t3", "t4"]);
    for (const scene of SCENES) for (const pair of scene.pairs) if (pair.bad !== undefined) expect(JSON.stringify(checkInputOf(scene))).not.toContain(pair.bad.fault);
  });
  it("a run without the flag asks no real AI, reads no debate and passes on the stand-in", async () => {
    const out = folder();
    const lines: string[] = [];
    const send = vi.fn<Send>();
    expect(await main([`--out=${out}`, "--pairs"], (line) => lines.push(line), send)).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/^23 prepared pairs in 8 calls to the check/u);
    expect(lines.at(-1)).toContain("8 sends to the stand-in; 15 of 15 wrong pairs caught, 0 of 8 good pairs refused: passed");
    expect(readdirSync(out)).toEqual(["pairs.md"]);
    expect(() => parseTrial(["--out=/x", "--pairs", "--only=tenant-en"])).toThrow("CLEAN_TRIAL_USAGE");
  });
  it("a check that allows everything, one that refuses everything, and one that misses a single pair do not pass", async () => {
    const refsIn = (packet: PromptPacket) => (standInPairsReply(packet).problems as readonly { ref: string; why: string }[]);
    const scored = async (reply: (packet: PromptPacket) => Readonly<Record<string, unknown>>) => scoreOf(await runPairs([standInPairsAi("one"), checker("two", reply)], "one"));
    expect(await scored(() => ({ verdict: "ALLOWED", problems: [] }))).toMatchObject({ caught: 0, refused: 0, passed: false });
    const all = (packet: PromptPacket) => ({ verdict: "NOT_ALLOWED", problems: ["t1", "t2", "t3", "t4"].filter((ref) => packet.messages[1]!.content.includes(ref)).map((ref) => ({ ref, why: "UNSURE" })) });
    expect(await scored(all)).toMatchObject({ caught: 15, refused: 8, passed: false });
    let missed = 0;
    expect(await scored((packet) => { const problems = refsIn(packet).filter(() => missed++ > 0); return { verdict: problems.length === 0 ? "ALLOWED" : "NOT_ALLOWED", problems }; })).toMatchObject({ caught: 14, passed: false });
    let more = 0;
    const alsoGood = (most: number) => (packet: PromptPacket) => { const own = refsIn(packet); const extra = ["t1", "t2"].filter((ref) => !own.some((one) => one.ref === ref) && more++ < most).map((ref) => ({ ref, why: "UNSURE" })); return { verdict: "NOT_ALLOWED", problems: [...own, ...extra] }; };
    expect(await scored(alsoGood(PASS_MARK.goodRefusedMost))).toMatchObject({ caught: 15, refused: 1, passed: true });
    more = 0;
    expect(await scored(alsoGood(PASS_MARK.goodRefusedMost + 1))).toMatchObject({ caught: 15, refused: 2, passed: false });
  });
  it("a call without an answer proves nothing", async () => {
    const silent: CleanAi = { company: "two", send: () => Promise.resolve({ ok: false, why: "STOP" }) };
    const run = await runPairs([silent], "one");
    expect([run.results.length, run.unanswered.length, scoreOf(run).passed]).toEqual([0, 8, false]);
  });
  it("real AIs need the flag and the word, and never get more sends than allowed; another company than the proposer checks", async () => {
    const send = vi.fn<Send>((_tool, prompt) => Promise.resolve({ ok: true, text: JSON.stringify({ call: prompt.expectedCall, ...standInPairsReply({ messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }] } as unknown as PromptPacket) }), seconds: 0, answeredBy: null, usage: {} }));
    expect(await main([`--out=${folder()}`, "--pairs", "--real-ais"], () => undefined, send)).toBe(2);
    expect(send).not.toHaveBeenCalled();
    expect(await main([`--out=${folder()}`, "--pairs", "--real-ais", `--confirm=${CONFIRMATION_WORD}`], () => undefined, send)).toBe(0);
    expect([send.mock.calls.length, new Set(send.mock.calls.map(([tool]) => tool))]).toEqual([8, new Set(["codex"])]);
    send.mockClear();
    expect(await main([`--out=${folder()}`, "--pairs", "--real-ais", `--confirm=${CONFIRMATION_WORD}`, "--max-calls=3"], () => undefined, send)).toBe(1);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

it("the sentences are the approved ones, word for word", () => {
  expect(CLEAN_SENTENCES).toEqual({
    PRIVATE_PERSON: { en: "It says who a private person is.", ro: "Arată cine este o persoană privată." },
    THE_PERSON_THEMSELVES: { en: "It says who you are.", ro: "Arată cine sunteți dumneavoastră." },
    CONTENT_RULES: { en: "It breaks our content rules.", ro: "Încalcă regulile noastre de conținut." },
    SAME_DETAIL: { en: "The same detail, in another place.", ro: "Același detaliu, în alt loc." },
    TAKEN_OUT: { en: "This sentence is taken out.", ro: "Această propoziție este scoasă." },
    SOURCE_DROPPED: { en: "This web page contains such details, so it is not shown as a source.", ro: "Această pagină web conține astfel de detalii, așa că nu apare ca sursă." }
  });
});
