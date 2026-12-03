import { describe, expect, it } from "vitest";
import { AnswerContributionSchema, InvestigationReportVersionSchema, OwnPublicDebateSchema, RunVisibilitySchema, type AnswerContribution } from "@debateai/contract";
import type { OwnDigRefusal } from "@debateai/db";
import { mergedReason, reasonOfRecord, reasonOfRefusal, reasonOfRunnerCheck, withRefusals } from "../../apps/api/src/refusal-reasons.js";

/*
 * Migration 0206: the codes a check kept, told to their own person as a reason. The publication check's record names the content rules by 1 and
 * 2 and the personal-details rule by 3; its ground is what it told a paid press (a ground of the content rule covers a doubt naming no rule).
 * The runner's own dig check names one reason. Never any text. Made-up ids only.
 */
const DIG = "d6000000-0000-4000-8000-000000000001";
const OTHER_DIG = "d6000000-0000-4000-8000-000000000002";
const PUBLIC_REF = "f6000000-0000-4000-8000-000000000001";
const row = (part: OwnDigRefusal["part"], codes: Partial<OwnDigRefusal>, dig = DIG): OwnDigRefusal =>
  ({ dig_run_id: dig, part, reason: null, outcome: null, rules: null, ground: null, ...codes });
const contribution = (state: AnswerContribution["state"]): AnswerContribution => ({ public_ref: PUBLIC_REF, state, rewrite: null });

describe("a check's record as its person is told it", () => {
  it.each([
    ["personal details", { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" }, { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" }],
    ["the content rules", { outcome: "BLOCK", rules: [1], ground: "TERMS" }, { grounds: ["CONTENT"], certainty: "REFUSED_OR_DOUBTED" }],
    ["the content rules, possibly illegal", { outcome: "BLOCK", rules: [2], ground: "TERMS_AND_POSSIBLY_ILLEGAL" }, { grounds: ["CONTENT"], certainty: "REFUSED_OR_DOUBTED" }],
    ["a mix", { outcome: "BLOCK", rules: [1, 3], ground: "TERMS" }, { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" }],
    ["could not confirm personal details", { outcome: "UNSURE", rules: [3], ground: "PERSONAL_DATA" }, { grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" }],
    ["could not confirm, no rule named (the content rule's ground)", { outcome: "UNSURE", rules: [], ground: "TERMS" }, { grounds: ["CONTENT"], certainty: "DOUBTED" }],
    ["a record from before rule 3, BLOCK under rule 1", { outcome: "BLOCK", rules: [1], ground: "TERMS" }, { grounds: ["CONTENT"], certainty: "REFUSED_OR_DOUBTED" }]
  ] as const)("%s", (_label, record, reason) => {
    expect(reasonOfRecord({ ...record, rules: [...record.rules] })).toEqual(reason);
  });

  it("no BLOCK or UNSURE record (none there, or its codes unread) gives no reason", () => {
    expect(reasonOfRecord(null)).toBeUndefined();
    expect(reasonOfRecord({ outcome: null, rules: null, ground: null })).toBeUndefined();
  });

  it("the runner's own check: each of its four reasons", () => {
    expect(reasonOfRunnerCheck("PERSONAL")).toEqual({ grounds: ["PERSONAL_DATA"], certainty: "REFUSED" });
    expect(reasonOfRunnerCheck("CONTENT")).toEqual({ grounds: ["CONTENT"], certainty: "REFUSED" });
    expect(reasonOfRunnerCheck("OFF_TOPIC")).toEqual({ grounds: ["OFF_TOPIC"], certainty: "REFUSED" });
    expect(reasonOfRunnerCheck("UNSURE")).toEqual({ grounds: [], certainty: "DOUBTED" });
    // A refusal row: the runner's reason wins where it gave one, else the publication check's record.
    expect(reasonOfRefusal(row("CONTRIBUTION", { reason: "OFF_TOPIC" }))).toEqual({ grounds: ["OFF_TOPIC"], certainty: "REFUSED" });
    expect(reasonOfRefusal(row("CONTRIBUTION", { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" }))).toEqual({ grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" });
    expect(reasonOfRefusal(row("CONTRIBUTION", {}))).toBeUndefined();
  });

  it("several refusals of one part: every ground named, a doubt only when each was one", () => {
    // A climb's step 1 refused under rule 1 and its step 2 only doubted under rule 3: never "found" personal details.
    expect(mergedReason([reasonOfRecord({ outcome: "BLOCK", rules: [1], ground: "TERMS" }), reasonOfRecord({ outcome: "UNSURE", rules: [3], ground: "PERSONAL_DATA" })]))
      .toEqual({ grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" });
    expect(mergedReason([{ grounds: ["CONTENT"], certainty: "DOUBTED" }, { grounds: ["PERSONAL_DATA"], certainty: "REFUSED" }]))
      .toEqual({ grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" });
    expect(mergedReason([{ grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" }, undefined])).toEqual({ grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" });
    expect(mergedReason([{ grounds: ["CONTENT"], certainty: "REFUSED" }, { grounds: ["CONTENT"], certainty: "REFUSED" }])).toEqual({ grounds: ["CONTENT"], certainty: "REFUSED" });
    expect(mergedReason([undefined, undefined])).toBeUndefined();
  });
});

describe("a dig's own contribution with its reasons (the answer read's `contribution`, the digger's alone)", () => {
  it("kept private: why, from this dig's own row only; another dig's rows say nothing here", () => {
    const told = withRefusals(contribution("KEPT_PRIVATE"), DIG, [row("CONTRIBUTION", { reason: "PERSONAL" }), row("CONTRIBUTION", { reason: "OFF_TOPIC" }, OTHER_DIG)]);
    expect(told).toEqual({ ...contribution("KEPT_PRIVATE"), refusal: { grounds: ["PERSONAL_DATA"], certainty: "REFUSED" } });
    expect(AnswerContributionSchema.parse(told)).toEqual(told);
    expect(withRefusals(contribution("KEPT_PRIVATE"), DIG, [row("CONTRIBUTION", { reason: "PERSONAL" }, OTHER_DIG)])).toEqual(contribution("KEPT_PRIVATE"));
  });

  it("on the page: what it changed above itself kept off, once per part, merged; the refusal of the contribution is never said there", () => {
    const told = withRefusals(contribution("ON_THE_PAGE"), DIG, [
      row("PATH", { outcome: "UNSURE", rules: [3], ground: "PERSONAL_DATA" }), row("PATH", { outcome: "BLOCK", rules: [1], ground: "TERMS" }), row("MAIN_ANSWER", {})]);
    expect(told).toEqual({ ...contribution("ON_THE_PAGE"), kept_off: [{ part: "PATH", refusal: { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" } }, { part: "MAIN_ANSWER" }] });
    expect(AnswerContributionSchema.parse(told)).toEqual(told);
  });

  it("a state that is neither kept private nor on the page carries nothing, whatever the rows", () => {
    const rows = [row("CONTRIBUTION", { reason: "PERSONAL" }), row("PATH", { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" })];
    for (const state of ["CHECKING", "DELAYED", "NOT_FINISHED", "REMOVED_AFTER_REVIEW", "KEPT_PRIVATE_BY_REVIEW"] as const) {
      expect(withRefusals(contribution(state), DIG, rows), state).toEqual(contribution(state));
    }
  });
});

describe("the contract takes a reason only where it belongs", () => {
  it("beside KEPT_PRIVATE only, each ground once, and only the three grounds", () => {
    const reason = { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" };
    expect(RunVisibilitySchema.safeParse({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE", public_stage_reason: reason }).success).toBe(true);
    expect(RunVisibilitySchema.safeParse({ state: "PRIVATE", public_ref: null, public_stage_reason: reason }).success).toBe(false);
    expect(RunVisibilitySchema.safeParse({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE", public_stage_reason: { grounds: ["NAMES"], certainty: "REFUSED_OR_DOUBTED" } }).success).toBe(false);
    expect(RunVisibilitySchema.safeParse({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE",
      public_stage_reason: { grounds: ["CONTENT", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" } }).success).toBe(false);
    expect(AnswerContributionSchema.safeParse({ ...contribution("ON_THE_PAGE"), refusal: reason }).success).toBe(false);
    expect(AnswerContributionSchema.safeParse({ ...contribution("ON_THE_PAGE"), kept_off: [{ part: "PATH" }, { part: "PATH" }] }).success).toBe(false);
    // No quote, no text: a member the contract does not name is refused.
    expect(AnswerContributionSchema.safeParse({ ...contribution("KEPT_PRIVATE"), refusal: { ...reason, quote: "Strada Lalelelor 4" } }).success).toBe(false);
    expect(InvestigationReportVersionSchema.safeParse({ report_version: 1, closed_at: "2026-12-03T09:00:00.000Z", state: "FAILED",
      written_at: "2026-12-03T09:10:00.000Z", kept_off: true, refusal: reason }).success).toBe(true);
    expect(OwnPublicDebateSchema.safeParse({ run_id: null, kept_off_reports: [{ report_version: 2, refusal: reason }] }).success).toBe(true);
    expect(OwnPublicDebateSchema.safeParse({ run_id: null, kept_off_reports: [] }).success).toBe(false);
  });
});
