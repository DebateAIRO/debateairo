/**
 * "Every AI call" of one debate (migration 0236, with what each call wrote to the prompt cache from 0238) on the Team page: under
 * "One debate" on the AI cost tab (/admin/team?tab=cost), and from "This debate's calls" on a row of the AI problems tab
 * (/admin/team?tab=problems). Practice data: every count, amount, time and AI name is made up.
 *
 * The mock's first seeded debate (11111111-…), asked by its own id, its dig's (a7000000-…-0002) or its public page's
 * (f1000000-…), holds 530 calls: a few that show each way a call can end and be sent, then many plain ones, so "Show the next"
 * and the 500-call page can be seen. The public debate the AI problems tab names (a7000000-…-0003) holds a handful. Any other id
 * answers 404 NOT_FOUND, as the API does.
 */
const DEBATE = "11111111-1111-4111-8111-111111111111";
const DIG = "a7000000-0000-4000-8000-000000000002";
const PUBLIC_RUN = "a7000000-0000-4000-8000-000000000003";
const PUBLIC = "f1000000-0000-4000-8000-000000000001";
const PAGE_ROWS = 500;
const HOUR = 3_600_000;
const START = Date.now() - 20 * HOUR;
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();
const reply = (n: number) => `a7100000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Call = Record<string, unknown> & { sequence: number; kind: string | null };

function call(sequence: number, seconds: number, overrides: Record<string, unknown> = {}): Call {
  return {
    sequence, run_id: DEBATE, started_at: at(seconds), finished_at: at(seconds + 40), step: "JUDGE:defender", name: "Debate: support points",
    words: "points that support a position", site: `JUDGE:defender:root0:r${String(sequence)}:p0`, model: "practice:writer-q", level: "none", outcome: "OK",
    kind: null, second_send: false, backup: false, repair: false, input_tokens: 4_400, output_tokens: 550, thinking_tokens: 0, cached_tokens: 2_200,
    cache_write_tokens: 1_100, limit: 8_192, charge_micros: 22, reply_ref: reply(sequence), ...overrides
  };
}

/** The first debate's calls, in the order they ended. */
function debateCalls(): Call[] {
  const shown: Call[] = [
    call(1, 0, { step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", site: "JUDGE:root:0:seat:main", outcome: "TIMED_OUT",
      kind: "NO_ANSWER", input_tokens: null, output_tokens: null, thinking_tokens: null, cached_tokens: null, cache_write_tokens: null, limit: null,
      charge_micros: null, reply_ref: null }),
    call(2, 60, { step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", site: "JUDGE:root:0:seat:runnerUp", model: "practice:checker-g",
      level: "high", backup: true, thinking_tokens: 1_024, cached_tokens: 0, cache_write_tokens: 3_300, charge_micros: 99 }),
    call(3, 120, { step: "JUDGE:defender", site: "JUDGE:defender:root0:r0:p0", outcome: "FAILED", kind: "FORM_REFUSED" }),
    call(4, 150, { step: "REPAIR:STRUCTURE", name: "Repair: reply form", words: null, site: "REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0",
      model: "practice:repair-h", level: null, repair: true, charge_micros: 11 }),
    call(5, 300, { run_id: DIG, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:1",
      outcome: "FAILED", kind: "CUT_OFF", output_tokens: 16_384, limit: 16_384, charge_micros: 66 }),
    call(6, 360, { run_id: DIG, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:1",
      second_send: true, limit: 24_576, charge_micros: 77 }),
    call(7, 420, { step: "STORY:CHECKER", name: "Story: check", words: "checking the story", site: "STORY:CHECKER:1:BACKUP", model: "practice:checker-q",
      kind: "BACKUP_ASKED", backup: true, charge_micros: 44 })
  ];
  for (let sequence = 8; sequence <= 530; sequence += 1) shown.push(call(sequence, 600 + sequence * 5));
  return shown;
}

/** The public debate's calls. */
function publicCalls(): Call[] {
  return [
    call(1, 0, { run_id: PUBLIC_RUN, step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", site: "JUDGE:root:0:seat:main",
      outcome: "TIMED_OUT", kind: "NO_ANSWER", input_tokens: null, output_tokens: null, thinking_tokens: null, cached_tokens: null,
      cache_write_tokens: null, limit: null, charge_micros: null, reply_ref: null }),
    call(2, 60, { run_id: PUBLIC_RUN, step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", site: "JUDGE:root:0:seat:runnerUp",
      backup: true, reply_ref: reply(902) }),
    call(3, 120, { run_id: PUBLIC_RUN, reply_ref: reply(903) })
  ];
}

/**
 * One page of a debate's calls, as GET /v1/admin/ai-calls/{ref} answers the Owner: the next 500 after `after` (a call's sequence),
 * or the calls with a problem alone. Null for an id the mock does not know; a page's start that is no call of it answers null too.
 */
export function aiCallsPage(ref: string, after: number | null, problems: boolean) {
  const root = ref === DEBATE || ref === DIG || ref === PUBLIC ? DEBATE : ref === PUBLIC_RUN ? PUBLIC_RUN : null;
  if (root === null) return null;
  const every = root === DEBATE ? debateCalls() : publicCalls();
  const runs = root === DEBATE
    ? [{ run_id: DEBATE, parent_run_id: null, started_at: at(-600), public_dig: false }, { run_id: DIG, parent_run_id: DEBATE, started_at: at(240), public_dig: true }]
    : [{ run_id: PUBLIC_RUN, parent_run_id: null, started_at: at(-600), public_dig: false }];
  const matching = every.filter((row) => !problems || row.kind !== null);
  const start = after === null ? 0 : matching.findIndex((row) => row.sequence === after) + 1;
  if (start === 0 && after !== null) return null;
  const rows = matching.slice(start, start + PAGE_ROWS);
  const more = start + PAGE_ROWS < matching.length;
  return {
    root_run_id: root, runs, calls: every.length, problems: every.filter((row) => row.kind !== null).length, only_problems: problems, rows,
    next: more ? rows.at(-1)!.sequence : null, reading: true, money: true as const
  };
}
