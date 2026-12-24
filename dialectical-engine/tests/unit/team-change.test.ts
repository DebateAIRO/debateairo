import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import { changedByOurTeam } from "../../apps/ui/lib/v4/teamChange.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/** What makes an open public page draw a new version at once: our team changed a text the page shows. Never a dig, however much it moves. */
const reviewed = (debate: PublicDebate): PublicDebate => ({ ...debate, changed_after_review: true });
const seeded = (): PublicDebate => PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!));
type Contribution = NonNullable<PublicDebate["contributions"]>[number];
type Report = NonNullable<PublicDebate["reports"]>[number];
const dig = (digit: string, line: string): Contribution => ({ position_ref: "p-fares", contributor: "blue-heron", contributed_on: "2026-12-20", line, summary: "What it found.", fate: "SURVIVED",
  what_changed: [], update_ref: `00000000-0000-4000-8000-00000000000${digit}`, own_rewrite: true, on_ref: null }) as Contribution;
const answer = (at: string, text: string): Pick<PublicDebate, "main_answer_update"> => ({ main_answer_update: { updated_at: at, segments: [{ text }] } });
const report = (version: number, title: string): Report => ({ report_version: version, written_at: "2026-12-20T10:00:00.000Z", writer: null, answer: { title }, story: null, sources: [], shortened: false }) as unknown as Report;

const base = seeded();
const shown = reviewed({ ...base, contributions: [dig("1", "Fares fall."), dig("2", "Trams fill up.")], reports: [report(1, "Buses")], ...answer("2026-12-20T10:00:00.000Z", "Free in towns.") });

describe("a text our team changed", () => {
  it("the first change is told by the page's own mark, whatever it was", () => {
    expect(changedByOurTeam(base, reviewed(base))).toBe(true);
  });
  it.each<[string, PublicDebate]>([
    ["the question", { ...shown, question: "Another question?" }],
    ["the first answer", { ...shown, answer: { ...shown.answer, reversal_point: "Another turning point." } }],
    ["a dig's text", { ...shown, contributions: [dig("1", "Fares fall."), dig("2", "Trams are fuller.")] }],
    ["a dig taken out", { ...shown, contributions: [dig("1", "Fares fall.")] }],
    ["every dig taken out", { ...shown, contributions: undefined }],
    ["the newest main answer", { ...shown, ...answer("2026-12-20T10:00:00.000Z", "Free in some towns.") }],
    ["the newest main answer taken out", { ...shown, main_answer_update: undefined }],
    ["the main answer back to an earlier one", { ...shown, ...answer("2026-12-19T10:00:00.000Z", "Free.") }],
    ["a report's text", { ...shown, reports: [report(1, "Trams")] }],
    ["a report taken out", { ...shown, reports: undefined }],
    ["one text, while a new dig landed too", { ...shown, contributions: [dig("1", "Fares drop."), dig("2", "Trams fill up."), dig("3", "Bikes too.")] }]
  ])("%s", (_what, next) => {
    expect(changedByOurTeam(shown, next)).toBe(true);
  });
});

describe("anything else", () => {
  it.each<[string, PublicDebate]>([
    ["the same page", structuredClone(shown)],
    ["a new dig with a new main answer and a new report", { ...shown, contributions: [...shown.contributions!, dig("3", "Bikes too.")], reports: [...shown.reports!, report(2, "All of it")],
      ...answer("2026-12-21T10:00:00.000Z", "Free nearly everywhere.") }],
    ["an upvote", { ...shown, vote_count: 12 }],
    ["an author who deleted their account", { ...shown, author_name_gone: true, contributions: shown.contributions!.map((one) => ({ ...one, contributor: null })) }]
  ])("%s", (_what, next) => {
    expect(changedByOurTeam(shown, next)).toBe(false);
  });
  it("a path a dig wrote again no longer says what it had settled", () => {
    const paths = reviewed(publicReadsDebate());
    const settled = { ...paths, branches: { ...paths.branches!, paths: paths.branches!.paths.map((path) => ({ ...path, settled: "Rests nine days" })) } } as PublicDebate;
    expect(changedByOurTeam(settled, paths)).toBe(false);
  });
  it("on a page our team never changed, nothing is", () => {
    expect(changedByOurTeam(base, { ...base, question: "Another question?" })).toBe(false);
  });
});
