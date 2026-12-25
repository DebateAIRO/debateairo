/**
 * The Owner's "AI problems" tab on the Team page (/admin/team?tab=problems): where AI calls go wrong for today, the last 7 or the
 * last 30 days, the latest problem calls and the tasks that ended failed. Practice data: every count and amount is made up, and the
 * AIs are made-up names. Today holds no problem, so the page's empty sentence can be seen too.
 *
 * The debates named are the mock's first seeded debate (11111111-…), its dig (a7000000-…-0002) and the seeded public page
 * (f1000000-…), so the public page's link opens.
 */
const DEBATE = "11111111-1111-4111-8111-111111111111";
const DIG = "a7000000-0000-4000-8000-000000000002";
const PUBLIC_RUN = "a7000000-0000-4000-8000-000000000003";
const PUBLIC = "f1000000-0000-4000-8000-000000000001";
const DAY = 86_400_000;
const at = (offset: number) => new Date(Date.now() - offset * DAY).toISOString();
const dayOf = (offset: number) => at(offset).slice(0, 10);
const ended = (values: Partial<Record<"asked_again" | "repaired" | "backup" | "not_answered" | "unknown", number>>) =>
  ({ asked_again: 0, repaired: 0, backup: 0, not_answered: 0, unknown: 0, ...values });

function lines(scale: number) {
  return [
    { step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", model: "practice:checker-g", kind: "FORM_REFUSED",
      levels: ["high"], count: 3 * scale, sends: 7 * scale, ended: ended({ asked_again: scale, not_answered: 2 * scale }), backup_sends: 0,
      charge_micros: 99 * scale, cut_off: null,
      refused: { issues: [{ code: "too_big", path: "problem", count: 2 * scale }, { code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem", count: scale }], unrecorded: scale } },
    { step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", model: "practice:checker-d", kind: "CUT_OFF",
      levels: ["high"], count: 2 * scale, sends: 6 * scale, ended: ended({ not_answered: 2 * scale }), backup_sends: 2 * scale, charge_micros: 11_000 * scale,
      cut_off: { limit: 8_192, most_thinking: { thinking_tokens: 8_192, limit: 8_192 } }, refused: null },
    { step: "STORY:CHECKER", name: "Story: check", words: "checking the story", model: "practice:checker-q", kind: "BACKUP_ASKED", levels: ["none"], count: scale, sends: 40 * scale,
      ended: ended({ backup: scale }), backup_sends: scale, charge_micros: 44 * scale, cut_off: null, refused: null },
    { step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", model: "practice:writer-q", kind: "NO_ANSWER", levels: ["none"], count: 4 * scale, sends: 90 * scale,
      ended: ended({ backup: 3 * scale, asked_again: scale }), backup_sends: 0, charge_micros: 0, cut_off: null, refused: null },
    { step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", model: "practice:writer-q", kind: "CUT_OFF", levels: ["none"], count: scale, sends: 12 * scale,
      ended: ended({ backup: scale }), backup_sends: 0, charge_micros: 66 * scale, cut_off: { limit: 16_384, most_thinking: null }, refused: null }
  ];
}

/** Replies that came back in another form than asked, put right and used: no problems. */
function rescued(scale: number) {
  return [
    { step: "ENDGAME:ATTACK", name: "Main answer: attack", words: "attacking the main answer, to find where it would fail", model: "practice:checker-g", kind: "RESCUED",
      levels: ["high"], count: 5 * scale, sends: 12 * scale, issues: [{ code: "LINE_COPY_MATCHED", count: 4 * scale }, { code: "MARK_IN_TEXT_TOLD", count: 2 * scale }] },
    { step: "STORY:CHECKER", name: "Story: check", words: "checking the story", model: "practice:checker-q", kind: "RESCUED", levels: ["none"], count: scale, sends: 40 * scale,
      issues: [{ code: "INNER_QUOTE", count: scale }] }
  ];
}

function row(offset: number, overrides: Record<string, unknown>) {
  return {
    at: at(offset), run_id: DEBATE, root_run_id: DEBATE, started_at: at(offset + 0.1), plan_tier: "premium", publication_ref: null,
    step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", site: "INVESTIGATION_REPORT:ANSWER_CHECK:1",
    model: "practice:checker-g", level: "high", kind: "FORM_REFUSED", backup: false, issues: [{ code: "too_big", path: "problem" }],
    input_tokens: 15_400, output_tokens: 2_200, thinking_tokens: 2_048, limit: 32_768, charge_micros: 33, ended: "NOT_ANSWERED",
    reply_ref: "a7000000-0000-4000-8000-000000000010", ...overrides
  };
}

/** The span of the last `days` days. Today holds no problem; the longer spans hold more. */
export function aiProblemsPage(days: number) {
  const scale = days === 30 ? 4 : 1;
  const empty = days === 1;
  const shown = empty ? [] : lines(scale);
  return {
    days, from: dayOf(days - 1), to: dayOf(0), sends: (empty ? 120 : 1_400) * scale, problems: empty ? 0 : 11 * scale, lines_total: shown.length, lines: shown, rescued: empty ? [] : rescued(scale), reading: true, money: true as const,
    latest: empty ? [] : [
      row(0.2, {}),
      row(0.21, { model: "practice:checker-d", kind: "CUT_OFF", backup: true, issues: null, site: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP",
        thinking_tokens: 8_192, limit: 8_192, output_tokens: 8_192, charge_micros: 5_500 }),
      row(0.5, { run_id: DIG, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:1", model: "practice:writer-q",
        level: "none", kind: "CUT_OFF", issues: null, thinking_tokens: null, limit: 16_384, ended: "BACKUP", reply_ref: null }),
      row(1.5, { run_id: PUBLIC_RUN, root_run_id: PUBLIC_RUN, publication_ref: PUBLIC, plan_tier: "free", step: "JUDGE:root", name: "Debate: positions", words: "writing the positions",
        site: "JUDGE:root:0:seat:main", model: "practice:writer-q", level: "none", kind: "NO_ANSWER", issues: null, input_tokens: null, output_tokens: null,
        thinking_tokens: null, limit: null, charge_micros: null, ended: "BACKUP", reply_ref: null }),
      row(2.5, { step: "STORY:CHECKER", name: "Story: check", words: "checking the story", site: "STORY:CHECKER:1:BACKUP", model: "practice:checker-q", level: "none",
        kind: "BACKUP_ASKED", backup: true, issues: null, thinking_tokens: 0, limit: 8_192, charge_micros: 44, ended: "BACKUP" })
    ],
    tasks: {
      reports: { count: empty ? 0 : scale, newest: empty ? [] : [{ report_id: "a7000000-0000-4000-8000-000000000020", root_run_id: DEBATE, version: 2,
        failure_code: "STORY_CHECK_UNAVAILABLE", at: at(0.2) }] },
      stories: { count: 0, newest: [] },
      debates: { count: empty ? 0 : 1, newest: empty ? [] : [{ work_item_id: "a7000000-0000-4000-8000-000000000030", run_id: PUBLIC_RUN,
        reason: "RUNNER_EXECUTION_FAILED:PROVIDER", started_at: at(1.6) }] }
    }
  };
}
