import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AnswerIndex } from "@debateai/contract";
import { DebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { debateSummariesFromIndex } from "../../apps/ui/lib/v3/adapter.js";

const mixedIndex: AnswerIndex = {
  items: [{
    answer_id: "answer:served",
    run_ref: "run:served",
    answer_version: 1,
    question_line: "The served debate",
    verdict_state: "CONTESTED",
    abstention: null,
    serve_state: "COMPOSED",
    staleness_state: "FRESH",
    builds_on_previous: false,
    created_at_sequence: 20
  }],
  open_runs: [
    {
      run_ref: "run:generating",
      question_line: "The generating debate",
      state: "RUNNING",
      terminal_reason: null,
      created_at_sequence: 30
    },
    {
      run_ref: "run:failed",
      question_line: "The failed debate",
      state: "FAILED",
      terminal_reason: "RUN_SETUP_FAILED:WORK_QUEUE",
      created_at_sequence: 25
    },
    {
      run_ref: "run:served",
      question_line: "The served debate",
      state: "SETTLED",
      terminal_reason: null,
      created_at_sequence: 20
    }
  ],
  limit: 50,
  offset: 0,
  total: 3
};

describe("BUG-03 home debates buffer", () => {
  it("renders generating and failed runs as honest linked entries without duplicating a served run", () => {
    const debates = debateSummariesFromIndex(mixedIndex);
    const html = renderToStaticMarkup(<DebatesBuffer debates={debates} />);

    expect(debates.map((debate) => debate.id)).toEqual([
      "run:generating",
      "run:failed",
      "answer:served"
    ]);
    // The cards take their outline's place at once: rising in from nothing, they made its white cards go out and come back.
    expect(html).toContain('<ul class="cards two">');
    // Rows open the V4 page, addressed by the run.
    expect(html).toContain('href="/debates/run%3Agenerating"');
    expect(html).toContain("The generating debate");
    expect(html).toContain("Generating");
    expect(html).toContain('href="/debates/run%3Afailed"');
    // A served row's own id is its answer's; its V4 page is still addressed by the run. No row opens the classic view.
    expect(html).toContain('href="/debates/run%3Aserved"');
    expect(html).not.toContain('href="/debate/');
    expect(html).not.toContain("answer%3Aserved");
    // The row says what happened in plain words; the stored code is for operators only.
    expect(html).toContain("Something went wrong on our side before this debate began. Please ask again.");
    expect(html).not.toContain("RUN_SETUP_FAILED");
    expect(html).not.toContain("WORK_QUEUE");
    const failedDebate = debates.find((debate) => debate.id === "run:failed");
    expect(failedDebate).toMatchObject({ status: "failed" });
    const failedCardHtml = renderToStaticMarkup(<DebatesBuffer debates={[failedDebate!]} />);
    // The redesign (20-lists-report.js, Library): the card's state line (kit.state) in its "went wrong" look.
    expect(failedCardHtml).toContain('class="state bad" data-state="failed"');
    expect(failedCardHtml).toContain("Failed");
    expect(failedCardHtml).not.toContain("Generating");
    expect(html.match(/The served debate/g)).toHaveLength(1);
    // MUT-BUG03-RENDER-GENERATING-AS-DONE: the status assertion turns RED.
    // MUT-BUG03-OMIT-GENERATING: the link/topic assertions turn RED.
    // MUT-BUG04-RENDER-FAILED-AS-GENERATING: the failed card's own status/chrome assertions turn RED.
    // MUT-BUG03-UI-SERVED-DUPLICATE: the single occurrence assertion turns RED.
  });
});
