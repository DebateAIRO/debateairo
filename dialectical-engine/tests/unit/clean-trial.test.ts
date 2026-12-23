import { mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { digCheckCallValue } from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
import { INVENTED_FOLDER, inventedDebate, inventedIds } from "../../tools/clean-trial/invented.js";
import { CONFIRMATION_WORD, main, parseTrial, type Send } from "../../tools/clean-trial/run.js";
import { standInReply } from "../../tools/clean-trial/stand-in.js";
import { CLEAN_SENTENCES } from "../../tools/clean-trial/written.js";

/** The trial of the cleaned version: invented debates only, and no real AI without the flag and the word. No test asks one. */
const folder = (): string => mkdtempSync(join(tmpdir(), "clean-trial-test-"));

describe("what the trial may read", () => {
  it("fifteen debates at most, each of which says it is invented", () => {
    const ids = inventedIds();
    expect(ids.length).toBeGreaterThanOrEqual(12);
    expect(ids.length).toBeLessThanOrEqual(15);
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
  it("names no real people, group or place the reviewers found, and no group but an invented club", () => {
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
    expect(lines[0]).toMatch(/^15 invented debates\. Calls expected: \d+; at most 120/u);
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
