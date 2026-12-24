import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMail } from "@debateai/mail-templates";
import { ContractHttpError, type ContractClient } from "../../packages/contract/src/client.js";
import { createDebate } from "../../apps/ui/lib/api.js";
import { runFailureKind } from "../../apps/ui/lib/v3/runFailure.js";
import { addDig, DIG_STARTED_SHOWN_MS, DIG_UNDO_MS, DIG_WAITS_SHOWN_MS, readDigUndo, resetDigUndo, sendHeldDig, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { askAgainContinuable, ownFailureSentence, reasonSaysNothingUsed } from "../../apps/ui/lib/v4/failedRun.js";
import {
  ASK_ONE_COMPANY_NOTICE_REQUIRED, isOneCompanyAtPickup, isOneCompanyNoticeRequired, ONE_COMPANY_AT_PICKUP, withOneCompanyChoice, type OneCompanyAsk
} from "../../apps/ui/lib/v4/oneCompany.js";
import type { PendingDig } from "../../apps/ui/lib/v4/types.js";
import en from "../../packages/mail-templates/messages/en/mail.json" with { type: "json" };
import fr from "../../packages/mail-templates/messages/fr/mail.json" with { type: "json" };
import ro from "../../packages/mail-templates/messages/ro/mail.json" with { type: "json" };

/*
 * A debate in which only AIs from one company take part, in the parts of the pages that are not drawn: the API's two fixed names, the
 * ask sent again with the notice's sign (on the wire: one member more, nothing else), a dig held for the notice and started anyway, the
 * pickup stop's sentence and the report mail's line. Made-up texts only.
 */
const PICKUP = "When your debate was about to start, only one company's AIs could be reached, so we did not start it. It did not use your quota. Please ask your question again.";

describe("the API's fixed names", () => {
  it("the ask's refusal is 409 ASK_ONE_COMPANY_NOTICE_REQUIRED, and nothing else reads as it", () => {
    const refusal = (status: number, code: string) => new ContractHttpError("UNPROCESSABLE", status, code, code);
    expect(ASK_ONE_COMPANY_NOTICE_REQUIRED).toBe("ASK_ONE_COMPANY_NOTICE_REQUIRED");
    expect(isOneCompanyNoticeRequired(refusal(409, "ASK_ONE_COMPANY_NOTICE_REQUIRED"))).toBe(true);
    expect(isOneCompanyNoticeRequired(refusal(403, "ASK_ONE_COMPANY_NOTICE_REQUIRED"))).toBe(false);
    expect(isOneCompanyNoticeRequired(refusal(409, "ASK_SETTINGS_CHANGED"))).toBe(false);
    expect(isOneCompanyNoticeRequired(new Error("ASK_ONE_COMPANY_NOTICE_REQUIRED"))).toBe(false);
  });

  it("the pickup stop is RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP, as written or wrapped by the runner; it stays a set-aside", () => {
    expect(ONE_COMPANY_AT_PICKUP).toBe("RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP");
    for (const reason of [ONE_COMPANY_AT_PICKUP, ` ${ONE_COMPANY_AT_PICKUP} `, `RUNNER_EXECUTION_FAILED:${ONE_COMPANY_AT_PICKUP}`]) {
      expect(isOneCompanyAtPickup(reason), reason).toBe(true);
      expect(runFailureKind(reason), reason).toBe("SET_ASIDE");
      // Its own sentence says it did not use the quota, so no second quota line is added.
      expect(reasonSaysNothingUsed(reason), reason).toBe(true);
    }
    for (const reason of [null, undefined, "", "RUN_SET_ASIDE:BACKSTOP", "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", `${ONE_COMPANY_AT_PICKUP}:X`]) {
      expect(isOneCompanyAtPickup(reason), String(reason)).toBe(false);
    }
  });

  it("a pickup stop is never continued from the ask page's \"again\", even if a read says continuable", () => {
    const failed = { run_ref: "r1", question_line: "Should Harbour Town light the pier at night?", state: "FAILED", hold_until: null, continuable: true } as const;
    expect(askAgainContinuable({ ...failed, terminal_reason: ONE_COMPANY_AT_PICKUP }, {})).toBe(false);
    expect(askAgainContinuable({ ...failed, terminal_reason: `RUNNER_EXECUTION_FAILED:${ONE_COMPANY_AT_PICKUP}` }, {})).toBe(false);
    expect(askAgainContinuable({ ...failed, terminal_reason: "RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED" }, {})).toBe(true);
  });

  it("the pickup stop's own sentence comes from the V4 words; any other cause, or words without it, keeps the shared one", () => {
    const words = { "v4.failure.oneCompanyAtPickup": PICKUP };
    expect(ownFailureSentence(ONE_COMPANY_AT_PICKUP, words)).toBe(PICKUP);
    expect(ownFailureSentence("RUN_SET_ASIDE:BACKSTOP", words)).toBeNull();
    expect(ownFailureSentence(ONE_COMPANY_AT_PICKUP, {})).toBeNull();
  });
});

describe("the same ask with the notice's sign", () => {
  const config = {
    risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "wire", composition_budget_tier: "low",
    as_of: "2026-12-21T10:00:00.000Z", depth: 1, decision_scope: "one company wire"
  } as never;
  const wire = () => {
    const submitAsk = vi.fn(async (_ask: Record<string, unknown>) => ({ run_ref: "run:wire" }));
    return { submitAsk, client: { submitAsk } as unknown as ContractClient };
  };

  it("the choice made on the notice keeps every argument and adds its sign to the lane, Start's lane kept last", () => {
    const client = {} as ContractClient;
    const bare: Parameters<typeof createDebate> = ["Q?", config, "cookie"];
    expect(withOneCompanyChoice(bare, false)).toEqual(["Q?", config, "cookie", undefined, undefined, undefined, undefined, { oneCompanyNotice: true }]);
    expect(withOneCompanyChoice(bare, true)).toEqual(["Q?", config, "cookie", undefined, undefined, undefined, undefined, { waitForOthers: true }]);
    const full: Parameters<typeof createDebate> = ["Q?", config, "cookie", client, { siteLanguage: "en" } as never, undefined, { answers: [] } as never,
      { freePublicNotice: true }, { startCheck: { ref: "chk" } } as never];
    const noticed = withOneCompanyChoice(full, false);
    expect(noticed.slice(0, 7)).toEqual(full.slice(0, 7));
    expect(noticed[3]).toBe(client);
    expect(noticed[7]).toEqual({ freePublicNotice: true, oneCompanyNotice: true });
    expect(noticed[8]).toBe(full[8]);
    const waits = withOneCompanyChoice(full, true);
    expect(waits[7]).toEqual({ freePublicNotice: true, waitForOthers: true });
    expect(waits[8]).toBe(full[8]);
  });

  it("on the wire: the same body, with one_company_notice: true its only difference", async () => {
    const plain = wire();
    await createDebate("Should Harbour Town light the pier at night?", config, "test-token", plain.client, undefined, undefined, undefined, { freePublicNotice: true });
    const noticed = wire();
    const held: OneCompanyAsk = { args: ["Should Harbour Town light the pier at night?", config, "test-token", noticed.client, undefined, undefined, undefined,
      { freePublicNotice: true }] };
    await createDebate(...withOneCompanyChoice(held.args, false));
    const before = plain.submitAsk.mock.calls[0]![0];
    const after = noticed.submitAsk.mock.calls[0]![0];
    expect(before).not.toHaveProperty("one_company_notice");
    expect(after.one_company_notice).toBe(true);
    const { one_company_notice: _sign, ...rest } = after;
    expect(rest).toEqual(before);
    // "Wait for the others": the same body again, with only `wait_for_others: true`, and never the sign to start with one.
    await createDebate(...withOneCompanyChoice(held.args, true));
    const { wait_for_others: waits, ...same } = noticed.submitAsk.mock.calls[1]![0];
    expect(waits).toBe(true);
    expect(same).toEqual(before);
  });
});

describe("a dig held for the notice, started anyway (lib/v4/digUndo.ts)", () => {
  const HELD: OneCompanyAsk = { args: ["A dig's question", {} as never, "cookie"] };
  const dig = (): PendingDig => ({ target: { kind: "path", path: { id: "p1", line: "A path" } } as never, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS });
  beforeEach(() => {
    vi.useFakeTimers();
    resetDigUndo();
  });
  afterEach(() => {
    resetDigUndo();
    vi.useRealTimers();
  });

  it("the note keeps the held ask; Start sends the same dig again carrying it, and only that note", async () => {
    const sent: PendingDig[] = [];
    const answers: DigUndoResult[] = [
      { kind: "REFUSED", message: "If you dig now, AIs from one company will write this dig, and an AI from the same company will check it, unless one from another company can be reached again.", oneCompany: HELD },
      { kind: "STARTED", childRunId: "c1", startedAt: "2026-12-21T10:00:00.000Z" }
    ];
    const id = addDig({ parentRunId: "r1", runIds: [], dig: dig(), sharePercent: null, showMode: false, failedLine: "x",
      send: async (pending) => { sent.push(pending); return answers.shift()!; } });
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 10);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.oneCompany).toBeUndefined();
    expect(readDigUndo()[0]).toMatchObject({ id, phase: "REFUSED", result: { kind: "REFUSED", oneCompany: HELD } });
    sendHeldDig(id, "START");
    expect(readDigUndo()[0]!.phase).toBe("SENDING");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0], oneCompany: HELD });
    expect(readDigUndo()[0]).toMatchObject({ phase: "STARTED", result: { kind: "STARTED", childRunId: "c1" } });
    // A note that holds no such ask is never sent again from here.
    sendHeldDig(id, "START");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toHaveLength(2);
  });

  it("\"Wait for the others\" sends the same dig again with that choice; the note says it waits, for longer than a started one stays", async () => {
    const sent: PendingDig[] = [];
    const answers: DigUndoResult[] = [
      { kind: "REFUSED", message: "Held.", oneCompany: HELD },
      { kind: "STARTED", childRunId: "c1", startedAt: "2026-12-21T10:00:00.000Z", waitsForAis: "ONE_COMPANY" }
    ];
    const id = addDig({ parentRunId: "r1", runIds: [], dig: dig(), sharePercent: null, showMode: false, failedLine: "x",
      send: async (pending) => { sent.push(pending); return answers.shift()!; } });
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 10);
    sendHeldDig(id, "WAIT");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent[1]).toEqual({ ...sent[0], oneCompany: HELD, waitForOthers: true });
    expect(readDigUndo()[0]).toMatchObject({ phase: "STARTED", result: { waitsForAis: "ONE_COMPANY" } });
    await vi.advanceTimersByTimeAsync(DIG_STARTED_SHOWN_MS + 100);
    expect(readDigUndo()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(DIG_WAITS_SHOWN_MS);
    expect(readDigUndo()).toHaveLength(0);
  });

  it("a plain refusal is not sent again", async () => {
    let sends = 0;
    const id = addDig({ parentRunId: "r1", runIds: [], dig: dig(), sharePercent: null, showMode: false, failedLine: "x",
      send: async () => { sends += 1; return { kind: "REFUSED", message: "No." }; } });
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 10);
    sendHeldDig(id, "START");
    await vi.advanceTimersByTimeAsync(10);
    expect(sends).toBe(1);
    expect(readDigUndo()[0]!.phase).toBe("REFUSED");
  });
});

describe("the report mail (S11)", () => {
  const params = { reportUrl: "https://example.org/debates/r1/report", pdfLanguage: "false", pdfTooLarge: "false" };
  const S11 = "Only AIs from one company took part in this debate.";

  it("says S11 in small print right before the AI-written line when the flag is true; without it, or false, the mail is as before", () => {
    expect((en as Record<string, string>)["mail.reportReady.oneCompany"]).toBe(S11);
    const plain = renderMail("REPORT_READY", "en", params);
    const fact = renderMail("REPORT_READY", "en", { ...params, oneCompany: "true" });
    expect(plain.text).not.toContain(S11);
    expect(renderMail("REPORT_READY", "en", { ...params, oneCompany: "false" })).toEqual(plain);
    const aiWritten = (en as Record<string, string>)["mail.reportReady.aiWritten"]!;
    expect(fact.text).toContain(`${S11}\n\n${aiWritten}`);
    expect(fact.text.replace(`${S11}\n\n`, "")).toBe(plain.text);
    expect(fact.html).toContain(S11);
    expect(fact.subject).toBe(plain.subject);
    // Every other language says it in its own words, Romanian in the owner's.
    for (const [language, own] of [["ro", (ro as Record<string, string>)["mail.reportReady.oneCompany"]!], ["fr", (fr as Record<string, string>)["mail.reportReady.oneCompany"]!]] as const) {
      const mail = renderMail("REPORT_READY", language, { ...params, oneCompany: "true" }).text;
      expect(own, language).not.toBe(S11);
      expect(mail, language).toContain(own);
      expect(mail, language).not.toContain(S11);
    }
  });
});
