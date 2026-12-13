// tests/unit/answers-private-copy-digs.test.ts
// Migration 0265: a dig kept on the person's private copy of a public debate has a run of its own, which the person's list (GET
// /v1/answers) would otherwise draw as a debate of its own. Each row whose run is such a dig names the public debate it belongs to
// (`private_copy_of`), read once for the whole page, only while the site offers private copies; a read that fails leaves every row as
// today. Over stand-ins for the list's own read and 0265's read; made-up texts only.
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { AnswerIndexSchema, AnswerSummarySchema, OpenRunSummarySchema, type AnswerIndex } from "@debateai/contract";
import { privateCopyDigsOf, type PrivateCopyPorts } from "../../apps/api/src/private-copy.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const PERSON = testHttpIdentity("answers-private-copy-digs-person");
const QUESTION = "11111111-1111-4111-8111-111111111111";
const COPY_DIG = "22222222-2222-4222-8222-222222222222";
const COPY_DIG_RUNNING = "33333333-3333-4333-8333-333333333333";
const PUBLIC_REF = "44444444-4444-4444-8444-444444444444";

const answerRow = (runRef: string, seq: number, question: string) => ({
  answer_id: `aaaa${runRef.slice(4)}`, run_ref: runRef, answer_version: 1, question_line: question, verdict_state: null, abstention: null,
  serve_state: "COMPOSED" as const, staleness_state: "FRESH" as const, builds_on_previous: false, created_at_sequence: seq
});
const INDEX: AnswerIndex = AnswerIndexSchema.parse({
  items: [answerRow(COPY_DIG, 6, "Would winter ridership fill it?"), answerRow(QUESTION, 5, "Should Harbour Town build a second ferry pier?")],
  open_runs: [{ run_ref: COPY_DIG_RUNNING, question_line: "Would tourists keep it full?", state: "RUNNING", terminal_reason: null, created_at_sequence: 7 }],
  limit: 20, offset: 0, total: 3
});

type Read = (ownerRef: string, runIds: readonly string[]) => Promise<ReadonlyMap<string, string> | null>;
function apiOver(input: Readonly<{ offered: boolean; read?: Read; reads: (readonly string[])[] }>) {
  const application = { readAnswerIndex: async () => INDEX } as unknown as AskApplication;
  const read: Read = input.read ?? (async () => new Map([[COPY_DIG, PUBLIC_REF], [COPY_DIG_RUNNING, PUBLIC_REF]]));
  const privateCopy = { offered: input.offered, pool: {} as never, digOfRun: async () => null,
    copies: { readOwnCopyDigs: async (ownerRef: string, runIds: readonly string[]) => { input.reads.push(runIds); return read(ownerRef, runIds); } },
    readPublicDebate: async () => null, readPublicDebateAsOf: async () => null, isUnderReview: async () => false } as unknown as PrivateCopyPorts;
  return buildApi({ application, sessions: testSessionApplication([PERSON]), allowedOrigin: TEST_APP_ORIGIN, privateCopy });
}
const list = async (api: ReturnType<typeof apiOver>) => {
  const reply = await api.inject({ method: "GET", url: "/v1/answers?limit=20&offset=0", headers: testSessionHeaders(PERSON) });
  expect(reply.statusCode).toBe(200);
  return AnswerIndexSchema.parse(reply.json());
};

describe("GET /v1/answers names the private copy a dig belongs to (0265)", () => {
  it("while copies are offered: one read for the whole page, each copy's dig names its public debate, every other row as today", async () => {
    const reads: (readonly string[])[] = [];
    const shown = await list(apiOver({ offered: true, reads }));
    expect(reads).toEqual([[COPY_DIG, QUESTION, COPY_DIG_RUNNING]]);
    expect(shown.items.map((row) => [row.run_ref, row.private_copy_of])).toEqual([[COPY_DIG, PUBLIC_REF], [QUESTION, undefined]]);
    expect(shown.open_runs.map((row) => [row.run_ref, row.private_copy_of])).toEqual([[COPY_DIG_RUNNING, PUBLIC_REF]]);
    expect(Object.keys(shown.items[1]!)).not.toContain("private_copy_of");
  });

  it("while copies are not offered: nothing is read, and the answer is today's to the byte", async () => {
    const reads: (readonly string[])[] = [];
    const reply = await apiOver({ offered: false, reads }).inject({ method: "GET", url: "/v1/answers?limit=20&offset=0", headers: testSessionHeaders(PERSON) });
    expect(reads).toEqual([]);
    expect(reply.body).not.toContain("private_copy_of");
    expect(reply.json()).toEqual(JSON.parse(JSON.stringify(INDEX)));
  });

  it("a read that fails, or answers as for another person, leaves every row without the mark and logs a code", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const read of [async () => { throw new Error("HELD_COPY_INVALID"); }, async () => null] as Read[]) {
        const shown = await list(apiOver({ offered: true, reads: [], read }));
        expect([...shown.items, ...shown.open_runs].some((row) => row.private_copy_of !== undefined)).toBe(false);
      }
      const lines = logged.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("api.answers.private_copy_digs_unread"));
      expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
        { event: "api.answers.private_copy_digs_unread", code: "HELD_COPY_INVALID" },
        { event: "api.answers.private_copy_digs_unread", code: "PRIVATE_COPY_DIGS_NOT_OWNER" }]);
    } finally {
      logged.mockRestore();
    }
  });

  it("a page past the read's bound, or an empty one, asks nothing", async () => {
    const reads: (readonly string[])[] = [];
    const ports = { offered: true, copies: { readOwnCopyDigs: async (_owner: string, runIds: readonly string[]) => { reads.push(runIds); return new Map(); } } } as unknown as PrivateCopyPorts;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await privateCopyDigsOf(ports, PERSON.authenticated.ownerRef, [])).toEqual(new Map());
      // Past the bound nothing is read, and the answer says so (null), so the list can still find a hidden dig row by row.
      expect(await privateCopyDigsOf(ports, PERSON.authenticated.ownerRef, Array.from({ length: 1001 }, () => QUESTION))).toBeNull();
      expect(await privateCopyDigsOf(undefined, PERSON.authenticated.ownerRef, [QUESTION])).toEqual(new Map());
    } finally {
      logged.mockRestore();
    }
    expect(reads).toEqual([]);
  });

  it("the member is a public reference, optional and last, on a served row and on an open one", () => {
    for (const schema of [AnswerSummarySchema, OpenRunSummarySchema]) {
      const keys = Object.keys((schema as unknown as { shape: Record<string, unknown> }).shape);
      expect(keys.at(-1)).toBe("private_copy_of");
    }
    expect(AnswerSummarySchema.safeParse({ ...answerRow(COPY_DIG, 1, "q"), private_copy_of: "not-a-reference" }).success).toBe(false);
  });
});
