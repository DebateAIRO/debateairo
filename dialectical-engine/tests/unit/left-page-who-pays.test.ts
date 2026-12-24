import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AskClarifyChargeEntry } from "@debateai/budget";
import { createAskClarify } from "../../apps/api/src/ask-clarify.js";
import { publicDigStartDecision } from "../../apps/api/src/question-check/typed-texts.js";
import { digBriefLineHashes, digBriefSlotsOf, signDigBriefWords, startStepKeyFrom } from "../../apps/api/src/start-step/signing.js";

const KEY = startStepKeyFrom(randomBytes(32));
const NOW = new Date("2026-12-24T20:00:00.000Z");
const AT = { ownerScope: "server:ana", parentRunId: "11111111-1111-4111-8111-111111111111", place: "w" };
const PAGE = "f1000000-0000-4000-8000-000000000001";
const LINES = { goal: "Which of my own private notes matters?", notes: ["A private note."], answers: [], candidates: ["Private path one", "Private path two"], reviewed: false, pageMark: null };

describe("a brief kept in the tab, written from the private answer while the page stood still", () => {
  it("vouches for nothing of a public dig: no line, no slot, no candidate", () => {
    const ref = signDigBriefWords(KEY, { ...AT, publicationRef: null }, [LINES.goal, ...LINES.notes], NOW, LINES);
    expect(digBriefLineHashes(KEY, { ...AT, publicationRef: PAGE }, ref, NOW)).toBeNull();
    expect(digBriefSlotsOf(KEY, { ...AT, publicationRef: PAGE }, ref, NOW)).toBeNull();
    expect(digBriefSlotsOf(KEY, { ...AT, publicationRef: null }, ref, NOW)).not.toBeNull();
  });
  it("its candidates sent as paths are never 'nothing typed', so the one check reads the dig", () => {
    const base = { picks: [], pageSuggestions: new Map<string, string | null>(), purposeLinesSent: false, startCheckSent: false, cardPlace: "w",
      members: { decisionScope: "x", tierProvenanceRef: "x", steeringPresets: [], steeringAnnotations: [] }, judgeTyped: 0 };
    expect(publicDigStartDecision({ ...base, questionIsServers: false, startPathsSent: true, startPathsOfBrief: false, paths: [] as never }).nothingTyped).toBe(false);
  });
});

describe("who pays for the questions when the person left while they were written", () => {
  const world = () => {
    const charges: AskClarifyChargeEntry[] = [];
    let site = 0;
    let answer: (text: string) => void = () => undefined;
    let asked = 0;
    const port = createAskClarify({ limits: { perHour: 11, perDay: 22 }, recordSite: async () => { site += 1; }, reserve: async () => undefined,
      record: async (entry) => { charges.push(entry); }, clock: () => NOW, report: () => undefined,
      transportFor: (onUsage) => async () => {
        asked += 1;
        const text = await new Promise<string>((resolve) => { answer = resolve; });
        await onUsage({ inputTokens: 100, outputTokens: 50, projected: false });
        return text;
      } });
    return { port, charges, site: () => site, asked: () => asked, answer: () => { answer(JSON.stringify({ questions: [], purpose: { text: "What for?", answers: ["A", "B"] } })); } };
  };
  it("the next person's listening never hears, buys or pays for the first one's reading", async () => {
    const { port, charges, asked, answer } = world();
    const mine = port.read("ana", "Should I sell the house?", null, { tryRef: null });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    const theirs = await port.joined!("ion", "Should I sell the house?").catch(() => null);
    expect(theirs === null || theirs.source === "NONE").toBe(true);
    answer();
    await mine;
    expect(asked()).toBe(1);
    expect(charges.every((entry) => entry.ownerRef === "ana")).toBe(true);
    expect(charges).toHaveLength(1);
  });
});
