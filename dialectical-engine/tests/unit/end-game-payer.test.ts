// tests/unit/end-game-payer.test.ts
// Who pays for a reply of an end game that our reader refused: the site, when an AI wrote a whole reply with a text in it and a rule of ours refused
// it; the person, when the reply was empty, cut off, not in our form at all or in another language. Asked of the reader itself, over the gateway's
// own calls, and of the charge. Data made up; no network and no database.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CostEnvelopeGuard, PostgresModelSpendStore, type ModelSpendEntry, type ModelSpendStore } from "@debateai/budget";
import { OpenAICompatibleProviderGateway, buildFramedRepairPrompt, schemaFailureLocator, type ContentClassification, type ProviderCallRequest, type ProviderLedgerInput } from "@debateai/providers";
import { END_GAME_REFUSAL_PAYERS, REPORT_REPLY_ISSUES, refusalPayerOf } from "@debateai/story";
import { framedFixture } from "../support/framed-packet.js";

const wholeWith = (codes: readonly string[]) => ({ codes, holdsText: true, isWhole: true });

describe("one function decides who pays for a refused reply", () => {
  it("has a payer for every code the schema library, the reader's own rules and the decoding can name", () => {
    const own = [...new Set([...readFileSync(new URL("../../packages/story/src/end-game.ts", import.meta.url), "utf8").matchAll(/issueAt\(([A-Za-z_.]+)/gu)].map((match) => match[1]!))].sort();
    // A new rule of the reader's shows here first: give its code a payer, then add its name to this list.
    expect(own).toEqual(["FORM_BROKEN", "REPORT_REPLY_ISSUES.refInProse", "REPORT_REPLY_ISSUES.unknownRef"]);
    const codes = [...Object.values(z.ZodIssueCode), "SCHEMA_FAILED", REPORT_REPLY_ISSUES.refInProse, REPORT_REPLY_ISSUES.unknownRef,
      "TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE", "TEXT_NOT_IN_QUESTION_LANGUAGE", "PARSE_FAILED"];
    expect(Object.keys(END_GAME_REFUSAL_PAYERS).sort()).toEqual([...new Set(codes)].sort());
  });

  it("the site pays for a rule of ours on a whole reply with a text; nothing else is proven to be our fault", () => {
    // The AI's own faults, by name: every other code of the table is a rule of ours.
    expect(Object.keys(END_GAME_REFUSAL_PAYERS).filter((code) => END_GAME_REFUSAL_PAYERS[code] === "PERSON").sort()).toEqual(["PARSE_FAILED", "TEXT_NOT_IN_QUESTION_LANGUAGE"]);
    for (const [code, payer] of Object.entries(END_GAME_REFUSAL_PAYERS)) {
      expect(refusalPayerOf(wholeWith([code])), code).toBe(payer);
      expect(refusalPayerOf({ ...wholeWith([code]), holdsText: false }), code).toBe("PERSON");
      expect(refusalPayerOf({ ...wholeWith([code]), isWhole: false }), code).toBe("PERSON");
    }
    expect(refusalPayerOf(wholeWith(["invalid_type", "SCHEMA_FAILED"]))).toBe("SITE");
    expect(refusalPayerOf(wholeWith(["invalid_type", "TEXT_NOT_IN_QUESTION_LANGUAGE"]))).toBe("PERSON");
    // A code nobody has judged yet, and a refusal that names none.
    for (const codes of [["A_RULE_OF_TOMORROW"], ["SCHEMA_FAILED", "A_RULE_OF_TOMORROW"], ["toString"], []]) expect(refusalPayerOf(wholeWith(codes))).toBe("PERSON");
  });
});

/* ----------------------------------------------------------------- the charge */

const RUN = "00000000-0000-4000-8000-00000000d001";
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** One answer in the wire's own form. */
const answer = (content: string, finish = "stop") => new Response(JSON.stringify({ id: "call", model: "fixture/model",
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ message: { content }, finish_reason: finish }] }));

/** One gateway call whose replies are `replies`, on a real money seam over a store in memory: what was charged and what the site took over. */
async function charged(replies: readonly Response[], classifyContent: NonNullable<ProviderCallRequest["classifyContent"]>,
  waive: "KEEP" | "FAIL" | "NONE" = "KEEP") {
  const rows: ModelSpendEntry[] = [];
  const waived: string[] = [];
  /** What the run had spent, without what the site took over, as each attempt was admitted. */
  const seen: number[] = [];
  const store: ModelSpendStore = {
    recordSpend: async (entry) => { rows.push(entry); },
    readRunSpentMicros: async () => {
      const spent = rows.filter((row) => !waived.includes(row.attemptId!)).reduce((sum, row) => sum + row.chargeMicros, 0);
      seen.push(spent);
      return spent;
    },
    readRunStorySpentMicros: async () => 0, readDaySpentMicros: async () => 0, admitNewRun: async () => ({ admitted: true, committedMicros: 0 }),
    ...(waive === "NONE" ? {} : { waiveCall: async (runId: string, attemptId: string) => {
      if (waive === "FAIL") throw Object.assign(new Error("gone"), { code: "57P01" });
      expect([runId, rows.at(-1)?.attemptId]).toEqual([RUN, attemptId]);
      waived.push(attemptId);
    } })
  };
  const seam = new CostEnvelopeGuard({ store, policy: { perRunCeilingMicros: 1_000_000_000, dailyCeilingMicros: 10_000_000_000 } })
    .providerSeam({ runId: RUN, price: PRICE, requireReportedUsage: true, phase: "SERVE" });
  const ledger: ProviderLedgerInput[] = [];
  const framed = framedFixture("payer");
  let sent = 0;
  const gateway = new OpenAICompatibleProviderGateway({ endpoint: "http://fixture/v1", model: "fixture/model", maker: "fixture",
    fetchImplementation: async () => replies[sent++]!, sleepImplementation: async () => undefined, persistRawArtifact: async (artifact) => artifact.artifactId,
    appendLedgerEntry: async (entry) => { ledger.push(entry); return `ledger:${String(ledger.length)}`; }, assertNoOpenWriteTransaction: () => undefined });
  const outcome = await gateway.call({ runId: RUN, subjectItemId: "item", callSiteKey: "ENDGAME:ATTACK:1", role: "EVALUATOR", lane: "served",
    bound: { maxAttempts: replies.length, tokenCeiling: 64, deadlineMs: 5_000 }, contractHash: "contract", providerRef: "provider", packet: framed.packet,
    costEnvelope: seam, classifyContent, buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)) }).then(() => "ANSWERED", () => "REFUSED");
  return { outcome, rows, seen, whose: ledger.map((entry) => `${entry.outcome} ${waived.includes(entry.attemptId!) ? "SITE" : "PERSON"}`) };
}

describe("the charge of a refused reply", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const ours: ContentClassification = { parseStatus: "SCHEMA_FAILED", parseError: "[]", sitePays: true };
  const theirs: ContentClassification = { parseStatus: "SCHEMA_FAILED", parseError: "[]" };
  const read = (content: string): ContentClassification => (content.includes("ours") ? ours : content.includes("theirs") ? theirs : { parseStatus: "PARSED", parseError: null });

  it("each attempt is charged once; only the one our rule refused goes to the site, before the next is admitted", async () => {
    const mixed = await charged([answer("ours"), answer("theirs"), answer("good")], read);
    expect(mixed).toMatchObject({ outcome: "ANSWERED", whose: ["FAILED SITE", "FAILED PERSON", "OK PERSON"], seen: [0, 0, 15] });
    expect(mixed.rows.map((row) => row.chargeMicros)).toEqual([15, 15, 15]);
    expect(await charged([answer("ours"), answer("ours")], read)).toMatchObject({ outcome: "REFUSED", whose: ["FAILED SITE", "FAILED SITE"] });
  });

  it("a hand-over that cannot be written alarms the team and never costs the call; a store without one leaves the charge the person's", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await charged([answer("ours"), answer("good")], read, "FAIL")).toMatchObject({ outcome: "ANSWERED", whose: ["FAILED PERSON", "OK PERSON"] });
    expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as object)).toEqual([{ kind: "DEBATEAI_TEAM_ALARM", alarm: "CALL_WAIVER_NOT_WRITTEN", code: "57P01", runId: RUN, attempts: 1 }]);
    expect(await charged([answer("ours"), answer("good")], read, "NONE")).toMatchObject({ outcome: "ANSWERED", whose: ["FAILED PERSON", "OK PERSON"] });
  });

  it("a whole answer given in place of a patch is judged as the whole answer; a patch that cannot be read is the person's", async () => {
    const broken = "{\"found\":\"The base burns.\",\"why\":null}";
    const issue = JSON.stringify([{ code: "custom", path: ["why"], message: "SCHEMA_FAILED" }]);
    const patched = (whole: ContentClassification) => (content: string): ContentClassification =>
      (content === broken ? { parseStatus: "SCHEMA_FAILED", parseError: issue, sitePays: true } : content.includes("again") ? whole : { parseStatus: "PARSED", parseError: null });
    const again = "{\"found\":\"again\",\"why\":null}";
    expect((await charged([answer(broken), answer(again)], patched(ours))).whose).toEqual(["FAILED SITE", "FAILED SITE"]);
    expect((await charged([answer(broken), answer(again)], patched(theirs))).whose).toEqual(["FAILED SITE", "FAILED PERSON"]);
    expect((await charged([answer(broken), answer("{}")], patched(ours))).whose).toEqual(["FAILED SITE", "FAILED PERSON"]);
  });

  it("the store hands the attempt over by the ledger's own call waiver", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    await new PostgresModelSpendStore({ query } as never).waiveCall(RUN, "00000000-0000-4000-8000-00000000d002");
    expect(query.mock.calls).toEqual([["SELECT ledger.record_call_waiver($1::uuid, $2::uuid[])", [RUN, ["00000000-0000-4000-8000-00000000d002"]]]]);
  });
});
