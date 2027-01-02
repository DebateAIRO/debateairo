import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { STORY_FIXTURE_ANSWER } from "../../apps/ui/lib/v3/storyFixture.js";

/*
 * The owner's report page as its page's server reads it (the screen flicker check, 1 Jan 2027). The report is in the page the server
 * sends, so what may be in that page is pinned here: only what the reader's own session can read, by the same owner-only routes the
 * browser uses, and only once both gates are answered (a valid session, no age check owed, nothing to accept). In every other case
 * the page carries nothing of the debate and the browser asks itself. Made-up texts only.
 */

const mocks = vi.hoisted(() => ({
  token: "t".repeat(43) as string | null,
  made: [] as unknown[][],
  client: {
    readSession: vi.fn(), readAgeConfirmation: vi.fn(), getLegalStatus: vi.fn(), readRun: vi.fn(), readRunAnswer: vi.fn(), readAnswer: vi.fn(),
    readAnswerStory: vi.fn(), readInvestigation: vi.fn(), readAnswerIndex: vi.fn(), readDigLinks: vi.fn(), recordDigLink: vi.fn(),
    readRunCalls: vi.fn(), readRunVisibility: vi.fn()
  }
}));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (...made: unknown[]) => {
    mocks.made.push(made);
    return mocks.client;
  }
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "__Host-debateai-session" && mocks.token !== null ? { value: mocks.token } : undefined) }),
  headers: async () => new Headers({ "user-agent": "report-server-reads-test" })
}));
vi.mock("@/components/v4/V4ReportClient", () => ({ V4ReportClient: () => null }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));

import V4ReportPage from "../../apps/ui/app/debates/[id]/report/page.js";
import type { ReportFirstRead } from "../../apps/ui/lib/v4/reportFirstRead.js";

const RUN = "11111111-1111-4111-8111-111111111111";
type Props = Readonly<{ serverChecks: { legalClear: boolean } | null; firstRead: ReportFirstRead | null }>;
async function render(): Promise<Props> {
  const tree = await V4ReportPage({ params: Promise.resolve({ id: RUN }) }) as ReactElement<{ children: ReactElement<Props>[] }>;
  return tree.props.children[0]!.props;
}
const reads = (): number => Object.values(mocks.client).reduce((sum, method) => sum + method.mock.calls.length, 0);

beforeEach(() => {
  mocks.token = "t".repeat(43);
  mocks.made = [];
  for (const method of Object.values(mocks.client)) method.mockReset();
  const { client } = mocks;
  client.readSession.mockResolvedValue({ asker_id: "someone" });
  client.readAgeConfirmation.mockResolvedValue({ status: "confirmed" });
  client.getLegalStatus.mockResolvedValue({ must_accept: [] });
  client.readRun.mockResolvedValue({ run_ref: RUN, question_line: STORY_FIXTURE_ANSWER.question_line, state: "SETTLED", terminal_reason: null, hold_until: null });
  client.readRunAnswer.mockResolvedValue({ ...STORY_FIXTURE_ANSWER, run_ref: RUN });
  client.readAnswerStory.mockRejectedValue(new Error("no story"));
  client.readInvestigation.mockResolvedValue({ investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null });
  client.readAnswerIndex.mockResolvedValue({ items: [], open_runs: [], total: 0 });
  client.readDigLinks.mockResolvedValue({ parent: null, children: [] });
  client.readRunVisibility.mockResolvedValue({ run_ref: RUN, state: "PRIVATE" });
});
afterEach(() => { vi.useRealTimers(); });

describe("the server's read of the owner's report page", () => {
  it("hands over the gates' checks and the report's first read, asked with this request's own session", async () => {
    const { serverChecks, firstRead } = await render();
    expect(serverChecks).toEqual({ legalClear: true });
    expect(firstRead!.load.runId).toBe(RUN);
    // One client for the request, made from the request's own cookie; it only reads.
    expect(mocks.made).toHaveLength(1);
    expect(mocks.made[0]![1]).toBe(mocks.token);
    expect(mocks.client.recordDigLink).not.toHaveBeenCalled();
    expect(JSON.stringify(firstRead)).not.toContain(mocks.token!);
  });

  it.each([["no session cookie", null], ["a cookie that is no session", "not-a-session"]])("%s: nothing is read, nothing is handed over", async (_name, token) => {
    mocks.token = token;
    expect(await render()).toMatchObject({ serverChecks: null, firstRead: null });
    expect(mocks.made).toHaveLength(0);
    expect(reads()).toBe(0);
  });

  it("somebody else's debate: the server refuses each read of it, and the page carries nothing of it", async () => {
    const refused = new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND");
    for (const name of ["readRun", "readRunAnswer", "readAnswer", "readInvestigation", "readDigLinks", "readRunVisibility"] as const) mocks.client[name].mockRejectedValue(refused);
    expect(await render()).toMatchObject({ serverChecks: { legalClear: true }, firstRead: null });
  });

  it("a gate that still holds the reader: the session refused, the age check owed, a document to accept, or an unread status", async () => {
    mocks.client.readSession.mockRejectedValueOnce(new Error("SESSION_REQUIRED"));
    expect(await render()).toMatchObject({ serverChecks: null, firstRead: null });
    mocks.client.readAgeConfirmation.mockResolvedValueOnce({ status: "required" });
    expect(await render()).toMatchObject({ serverChecks: null, firstRead: null });
    mocks.client.getLegalStatus.mockResolvedValueOnce({ must_accept: [{ kind: "TERMS" }] });
    expect(await render()).toMatchObject({ serverChecks: { legalClear: false }, firstRead: null });
    mocks.client.getLegalStatus.mockRejectedValueOnce(new Error("offline"));
    expect(await render()).toMatchObject({ serverChecks: { legalClear: false }, firstRead: null });
  });

  it("a read that hangs does not hold the page: it is sent without the report after 2.5 s", async () => {
    vi.useFakeTimers();
    mocks.client.readAnswerIndex.mockReturnValue(new Promise(() => undefined));
    let sent: Props | null = null;
    void render().then((props) => { sent = props; });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toBeNull();
    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toMatchObject({ serverChecks: { legalClear: true }, firstRead: null });
  });
});
