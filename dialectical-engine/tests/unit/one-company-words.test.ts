/*
 * A debate with one company's AIs, in Romanian: ten lines a person meets there are not left in English, and each keeps the placeholders of its
 * English line. The words themselves are the owner's to change: this file pins none.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const catalogue = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages", language, "v4.json"), "utf8")) as Record<string, string>;
const english = catalogue("en");
const romanian = catalogue("ro");

const KEYS = [
  "v4.oneCompany.ask.title", "v4.oneCompany.ask.start", "v4.oneCompany.ask.later", "v4.oneCompany.trust", "v4.failure.oneCompanyAtPickup",
  "v4.digFailed.reason.oneCompanyAtPickup", "v4.paths.dotsNoteOneCompany", "v4.paths.lookingPanelOneCompany", "v4.public.wordsMeanOneCompany",
  "v4.totals.ais.oneCompany"
];
/** Every placeholder and tag of a line, each as often as it stands there. */
const marks = (line: string): string[] => (line.match(/\{[^{}]*\}|<[^<>]*>/gu) ?? []).sort();

describe("the words of a debate with one company's AIs", () => {
  it("none of the ten lines is still English in Romanian, and each keeps its placeholders", () => {
    expect(KEYS.filter((key) => !english[key]?.trim())).toEqual([]);
    expect(KEYS.filter((key) => !romanian[key]?.trim() || romanian[key] === english[key])).toEqual([]);
    for (const key of KEYS) expect(marks(romanian[key]!), key).toEqual(marks(english[key]!));
  });
});
