import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerIndexSchema, type AnswerIndex } from "@debateai/contract";
import { DebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { debateSummariesFromIndex } from "../../apps/ui/lib/v3/adapter.js";

/*
 * Migration 0237 on the owner's own list: a debate whose Publish waits for its checks says so on its card, and one whose wait ended
 * without publishing says "Not published" until the owner opens the debate's page, which says why. Other cards say nothing more.
 */

const V4 = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const row = (id: string, publishWait?: "WAITING" | "NOT_PUBLISHED") => ({
  answer_id: `answer:${id}`, run_ref: `run:${id}`, answer_version: 1, question_line: `The ${id} debate`, verdict_state: "CONTESTED" as const,
  abstention: null, serve_state: "COMPOSED" as const, staleness_state: "FRESH" as const, builds_on_previous: false, created_at_sequence: 20,
  ...(publishWait === undefined ? {} : { publish_wait: publishWait })
});
const index: AnswerIndex = AnswerIndexSchema.parse({
  items: [row("waiting", "WAITING"), row("ended", "NOT_PUBLISHED"), row("quiet")], open_runs: [], limit: 50, offset: 0, total: 3
});

describe("the owner's list marks a Publish that waits, and one that ended without publishing", () => {
  it("carries the mark from the list's read to the card, in the page's words", () => {
    const debates = debateSummariesFromIndex(index);
    expect(debates.map((debate) => debate.publish_wait)).toEqual(["WAITING", "NOT_PUBLISHED", undefined]);
    const html = renderToStaticMarkup(<DebatesBuffer debates={debates} cardWords={V4} />);
    expect(html).toContain(`data-library-publish-wait="WAITING">${V4["v4.listPublish.WAITING"]}</span>`);
    expect(html).toContain(`data-library-publish-wait="NOT_PUBLISHED">${V4["v4.listPublish.NOT_PUBLISHED"]}</span>`);
    expect(html.match(/data-library-publish-wait=/gu)).toHaveLength(2);
  });

  it("the list's schema takes only the two marks", () => {
    expect(AnswerIndexSchema.safeParse({ ...index, items: [{ ...row("odd"), publish_wait: "REFUSED" }] }).success).toBe(false);
  });
});
