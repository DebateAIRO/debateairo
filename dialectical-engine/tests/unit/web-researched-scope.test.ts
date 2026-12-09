import { describe, expect, it } from "vitest";
import { webResearchedCallSiteRole, webResearchedReadAllCallSiteKey, webResearchedReadTopCallSiteKey } from "@debateai/judgement";
import {
  PREVIEW_CODE_STEP_LEVELS, previewCallTierOf, previewFinalWriterRoleOf, previewModelRow, previewReservationNanoUsd, previewThinkingStepOf
} from "@debateai/providers";
import { PATH_REWRITE_POLICY } from "@debateai/register";
import { storyCallScopeAgrees } from "../../apps/runner/src/index.js";
import { webResearchedCallOf, webResearchedSubjectOf } from "../../apps/runner/src/web-researched.js";

/* W4-4: "Add to researched"'s readers run on the story lane with their one role, at the web readers' low thinking steps. A web reader's site on another lane is refused. */
describe("the readers' sites of Add to researched", () => {
  const top = webResearchedReadTopCallSiteKey(2);
  const one = webResearchedReadAllCallSiteKey();
  it("the story lane takes them, as a judge's calls, and no other lane or role", () => {
    for (const key of [top, webResearchedReadTopCallSiteKey(3), one]) {
      expect(webResearchedCallSiteRole(key)).toBe("JUDGE");
      expect(storyCallScopeAgrees({ lane: "story", callSiteKey: key, role: "JUDGE" })).toBe(true);
      expect(storyCallScopeAgrees({ lane: "served", callSiteKey: key, role: "JUDGE" })).toBe(false);
      expect(storyCallScopeAgrees({ lane: "story", callSiteKey: key, role: "SYNTHESIZER" })).toBe(false);
    }
    expect(webResearchedCallSiteRole("WEB_RESEARCHED:read-top:4")).toBeNull();
    expect(webResearchedCallSiteRole("WEB:read-top:0:2")).toBeNull();
  });
  it("they think at the web readers' steps", () => {
    expect(previewThinkingStepOf({ callSiteKey: top, lane: "story" })).toBe("web_reader_top");
    expect(previewThinkingStepOf({ callSiteKey: one, lane: "story" })).toBe("web_reader");
  });
});

/*
 * What the added page's reader 1 holds before its call and how hard it thinks. The page is added after the debate, outside any
 * Start, so no estimate before Start counts it: the person's press is admitted by the quota check (web-researched-route.test.ts:
 * Free and a quota waiting for its reset are refused before anything runs), and each call is the page's run's own, on the story
 * lane, never walled once started. Before each call the gate holds the body and the row's whole standard answer.
 */
describe("the added page's reader 1: its call, its level, what the gate holds", () => {
  const call = webResearchedCallOf({ runId: "33333333-3333-4333-8333-333333333333", pageId: "page-1", contractHash: "c".repeat(64) });
  const request = { ...call, callSiteKey: webResearchedReadAllCallSiteKey(), providerRef: "preview:claude-haiku-5-5" };

  it("a judge's STANDARD call on the story lane at the rewrite writer's bound (8,192 out), never a final writer's", () => {
    expect([call.lane, call.role]).toEqual(["story", "JUDGE"]);
    expect(call.bound).toEqual(PATH_REWRITE_POLICY.writerBound);
    expect(call.bound.tokenCeiling).toBe(8_192);
    expect(call.subjectItemId).toBe(webResearchedSubjectOf(call.runId, "page-1"));
    expect(previewCallTierOf(request)).toBe("STANDARD");
    expect(previewFinalWriterRoleOf(request)).toBeNull();
  });

  it("thinks at web_reader, low, whoever reads it (reader 1 or its backup: one key)", () => {
    expect(previewThinkingStepOf(request)).toBe("web_reader");
    expect(PREVIEW_CODE_STEP_LEVELS.web_reader).toBe("low");
  });

  it("the gate holds the body and 2,048 at the row's input price and the row's whole standard answer, for reader 1 and its backup", () => {
    for (const model of ["claude-haiku-5-5", "zai-org/GLM-5.3-Flash"]) {
      const row = previewModelRow(model)!;
      expect(row.outputBound).toBe(32_768);
      expect(previewReservationNanoUsd(row, 10_000)).toBe(12_048n * row.inputNanoUsdPerToken + 32_768n * row.outputNanoUsdPerToken);
    }
  });
});
