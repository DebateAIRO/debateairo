import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import type { PublicPageUpdateRead, PublicReportCopyRead, PublicReviewMaterial } from "@debateai/db";
import { pageCountsCopyOf, pageCountsOf, type PageCounts } from "../../apps/api/src/public-page-counts.js";
import { inWrittenOrder, mergedPublicPage, ownerPublicChangesOf, publicMaterialOf, type AddedPageUpdate, type PublicReviewOverlay } from "../../apps/api/src/public-tree.js";
import { publicReviewPageOf } from "../../apps/api/src/staff/public-review.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The public page reads its copies in the order their texts were written, not the order they reached the page: a copy whose check could not
 * run waits, and a newer one passes it. What the page shows of a path and of the main answer, their counts, the "report older" line, what
 * the next dig reads, the owner's map and the review's own page all follow the same order; rows of a private copy stay on top of the page.
 * Made-up words and ids only.
 */
const { contributions: _c, main_answer_update: _m, reports: _r, ...SNAPSHOT } = PublicDebateSchema.parse(seedPublicDebates()[0]);
const at = (minute: number): string => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const id = (seq: number): string => `f2000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
const row = (seq: number, kind: "PATH" | "MAIN_ANSWER", landed: number, content: unknown): PublicPageUpdateRead => ({ update_seq: seq, update_id: id(seq), kind,
  position_ref: kind === "PATH" ? "added:w" : null, recorded_at: at(landed), contributed_at: kind === "PATH" ? at(0) : null, contributor: kind === "PATH" ? "Steady Lark" : null, content: content as never });
const answer = (text: string, written: number | null, extra: Record<string, unknown> = {}) => ({ v: 1, segments: [text], ...(written === null ? {} : { written_at: at(written) }), ...extra });
const path = (line: string, written: number, extra: Record<string, unknown> = {}) => ({ v: 1, line, summary: `${line} In short.`, fate: "PARTLY_HELD", what_changed: ["It changed."],
  own_rewrite: true, written_at: at(written), on_ref: null, dig_paths: [], ...extra });
const report = (asked: number): PublicReportCopyRead => ({ report_version: 1, requested_at: at(asked), recorded_at: at(asked), writer: "Quiet Heron",
  content: { answer: { segments: ["A report's answer."] }, story: null, sources: [], shortened: false } as never });
const read = (updates: readonly PublicPageUpdateRead[], more: Readonly<{ reports?: readonly PublicReportCopyRead[]; added?: readonly AddedPageUpdate[]; overlay?: PublicReviewOverlay }> = {}): PublicDebate =>
  mergedPublicPage(SNAPSHOT as PublicDebate, { updates, reports: more.reports ?? [], ...more, open: (content) => content }).debate;
const mainOf = (debate: PublicDebate): string | undefined => debate.main_answer_update?.segments[0]?.text;

/** Two versions: the newer reached the page at minute 5, the older only at minute 7. */
const SWAPPED = [row(1, "MAIN_ANSWER", 5, answer("The second version.", 4)), row(2, "MAIN_ANSWER", 7, answer("The first version.", 2))];

describe("the main answer the page shows", () => {
  it("is the newest written one, whatever order the copies reached the page or are listed in", () => {
    expect(mainOf(read(SWAPPED))).toBe("The second version.");
    expect(mainOf(read([...SWAPPED].reverse()))).toBe("The second version.");
    expect(read(SWAPPED).main_answer_update!.updated_at).toBe(at(5));
  });

  it("without the newest (a review took its row off, or it does not open) is the newest one left; a correction lands on the one shown", () => {
    expect(mainOf(read(SWAPPED.slice(1)))).toBe("The first version.");
    expect(mainOf(read([{ ...SWAPPED[0]!, content: "not a copy" as never }, SWAPPED[1]!]))).toBe("The first version.");
    const correction = (seq: number) => ({ piece_kind: "UPDATE" as const, piece_key: id(seq), pointer: "/segments/0", content: { text: "As the team put it." } as never });
    expect(mainOf(read(SWAPPED, { overlay: { changed: true, corrections: [correction(1)] } }))).toBe("As the team put it.");
    expect(mainOf(read(SWAPPED, { overlay: { changed: true, corrections: [correction(2)] } }))).toBe("The second version.");
  });

  it("two written at the same moment: the one that reached the page last; one that names no time counts from when it reached the page", () => {
    expect(mainOf(read([row(1, "MAIN_ANSWER", 5, answer("Earlier on the page.", 4)), row(2, "MAIN_ANSWER", 6, answer("Later on the page.", 4))]))).toBe("Later on the page.");
    expect(mainOf(read([row(2, "MAIN_ANSWER", 6, answer("Later on the page.", 4)), row(1, "MAIN_ANSWER", 5, answer("Earlier on the page.", 4))]))).toBe("Later on the page.");
    for (const unnamed of [answer("No time.", null), { ...answer("No time.", null), written_at: "not a time" }]) {
      expect(mainOf(read([row(1, "MAIN_ANSWER", 5, unnamed), row(2, "MAIN_ANSWER", 6, answer("Written after.", 6))]))).toBe("Written after.");
      expect(mainOf(read([row(1, "MAIN_ANSWER", 3, answer("Written before.", 2)), row(2, "MAIN_ANSWER", 5, unnamed)]))).toBe("No time.");
    }
  });

  it("a private copy's own rows stay on top of the page as it was then, in the order given, whatever their times say", () => {
    const own = (seq: number, text: string): AddedPageUpdate => ({ update: { ...row(seq, "MAIN_ANSWER", 0, null), update_seq: seq }, value: answer(text, 0) });
    expect(mainOf(read(SWAPPED, { added: [own(3, "The copy's own.")] }))).toBe("The copy's own.");
    // Her dig hidden by a review: its rows are not given, and the page's newest one not hidden stands.
    expect(mainOf(read(SWAPPED, { added: [] }))).toBe("The second version.");
  });
});

describe("what follows the main answer shown", () => {
  const ref = "f4000000-0000-4000-8000-0000000000a1";
  const counts = (dig: string, tries: number): PageCounts => pageCountsOf({ publicationRef: ref, digRunId: dig,
    dig: { runIds: ["r"], tries: Array.from({ length: tries }, () => ({ actorRef: "preview:fixture-a", maker: null })), searches: [], readings: [] },
    base: { runIds: ["b"], tries: [], searches: [], readings: [] } });
  it("the page counts are its own copy's, never the older one's that came last", () => {
    const counted = [row(1, "MAIN_ANSWER", 5, answer("The second version.", 4, pageCountsCopyOf(counts("a", 11)))), row(2, "MAIN_ANSWER", 7, answer("The first version.", 2, pageCountsCopyOf(counts("b", 22))))];
    expect(read(counted).calls!.totals!.calls).toBe(11);
  });

  it("the next dig and the report read it as the main answer now", () => {
    expect(publicMaterialOf(read(SWAPPED), { now: new Date(at(9)) }).main_answer!.segments).toEqual(["The second version."]);
  });

  it("a report is older for the version that changed the page, not for an older one that came after it", () => {
    expect(read(SWAPPED, { reports: [report(4)] }).report_older).toBe(true);
    expect(read(SWAPPED, { reports: [report(6)] })).not.toHaveProperty("report_older");
    // In the ordinary order each version changed the page.
    expect(read([row(1, "MAIN_ANSWER", 5, answer("The first version.", 2)), row(2, "MAIN_ANSWER", 7, answer("The second version.", 4))], { reports: [report(6)] }).report_older).toBe(true);
  });
});

describe("a path's newest text", () => {
  const paths = [row(1, "PATH", 1, path("The path as added.", 1)), row(2, "PATH", 5, path("The second climb.", 4, { own_rewrite: false })), row(3, "PATH", 7, path("The first climb.", 2, { own_rewrite: false }))];
  it("is the last written, for the page, the next dig and the owner's map", () => {
    const page = read(paths);
    expect(page.contributions!.map((entry) => entry.line)).toEqual(["The path as added.", "The first climb.", "The second climb."]);
    expect(publicMaterialOf(page, { now: new Date(at(9)) }).paths.find((entry) => entry.ref === "added:w")!.line).toBe("The second climb.");
    expect(ownerPublicChangesOf(page).added_paths[0]!.line).toBe("The second climb.");
  });

  it("the dig that added a card's path is the first written, though its copy reached the page after a later dig's", () => {
    const page = read([row(1, "PATH", 5, path("Dug again.", 4)), row(2, "PATH", 7, path("The path as added.", 2))]);
    expect(page.contributions!.map((entry) => [entry.line, entry.added_path ?? false])).toEqual([["The path as added.", true], ["Dug again.", false]]);
  });

  it("the review's page keeps its rows as they reached the page, each with the text written before it", () => {
    const material = { hidden: true, revision: 1, snapshot: { created_at: at(0), content: { question: "A question?" } }, digs: [], reports: [], corrections: [], log: [],
      updates: paths.map((one) => ({ update_id: one.update_id, update_seq: one.update_seq, dig_run_id: null, kind: one.kind, position_ref: one.position_ref, recorded_at: one.recorded_at,
        content: one.content, off: false, own_dig_removed: false })) } as unknown as PublicReviewMaterial;
    expect(publicReviewPageOf("f1000000-0000-4000-8000-000000000001", material, (content) => content).updates.map((one) => [one.update_seq, one.before]))
      .toEqual([[1, null], [2, "The first climb."], [3, "The path as added."]]);
  });
});

it("puts copies in written order without changing the list it is given", () => {
  const listed = Object.freeze(SWAPPED.map((update) => ({ update, opened: update.content })));
  expect(inWrittenOrder(listed).map(({ update }) => update.update_seq)).toEqual([2, 1]);
  expect(listed.map(({ update }) => update.update_seq)).toEqual([1, 2]);
});
