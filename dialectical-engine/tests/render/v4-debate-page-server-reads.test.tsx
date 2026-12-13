import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The map page's server reads, with the session cookie, what the browser used to ask one request after another: the session,
 * the one-time age check and the legal status (for the gates), and the debate's first read (its run, its answer, the story).
 * They go out side by side; the legal status is never read while the age check is owed, as on the home page. A finished
 * debate's read is handed to the page; a running one, a failed read or no cookie hands over nothing.
 */

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (failure: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (failure: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const mocks = vi.hoisted(() => ({
  token: "t".repeat(43) as string | null,
  headers: { "user-agent": "map-page-server-reads-test" } as Record<string, string>,
  client: {
    readSession: vi.fn(),
    readAgeConfirmation: vi.fn(),
    getLegalStatus: vi.fn(),
    readRun: vi.fn(),
    readRunAnswer: vi.fn(),
    readAnswer: vi.fn(),
    readAnswerStory: vi.fn(),
    readRunCalls: vi.fn()
  }
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => mocks.client
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "__Host-debateai-session" && mocks.token !== null ? { value: mocks.token } : undefined)
  }),
  headers: async () => new Headers(mocks.headers)
}));
vi.mock("@/components/v4/V4DebateClient", () => ({ V4DebateClient: () => null }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));

import V4DebatePage from "../../apps/ui/app/debates/[id]/page.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const ANSWER = { answer_id: "a-1", answer_version: 1, run_ref: RUN_ID } as const;
const STORY = { answer_id: "a-1", status: "READY" } as const;

const TOTALS = { ais: 5, calls: 278, searches: 21, pages: 49, digs: 7, first_searches: 0 } as const;

type PageProps = Readonly<{ serverChecks: unknown; initialLoad: unknown; phoneFirst: unknown; initialTotals: unknown }>;

/** The props the page hands to the map's client component. */
async function render(): Promise<PageProps> {
  const tree = await V4DebatePage({ params: Promise.resolve({ id: RUN_ID }), searchParams: Promise.resolve({}) }) as ReactElement<{ children: ReactElement<PageProps>[] }>;
  return tree.props.children[0]!.props;
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

beforeEach(() => {
  mocks.token = "t".repeat(43);
  mocks.headers = { "user-agent": "map-page-server-reads-test" };
  for (const method of Object.values(mocks.client)) method.mockReset();
  mocks.client.readSession.mockResolvedValue({ user: "someone" });
  mocks.client.readAgeConfirmation.mockResolvedValue({ status: "confirmed" });
  mocks.client.getLegalStatus.mockResolvedValue({ must_accept: [] });
  mocks.client.readRun.mockResolvedValue({ state: "SETTLED", reading_level: "background" });
  mocks.client.readRunAnswer.mockResolvedValue(ANSWER);
  mocks.client.readAnswerStory.mockResolvedValue(STORY);
  mocks.client.readRunCalls.mockResolvedValue({ paths: [], totals: TOTALS });
  vi.stubEnv("DIALECTICAL_API_BASE", "http://api.invalid");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the map page's server reads", () => {
  it("reads the session, the age check and the debate side by side, before any of them answers", async () => {
    const session = deferred<unknown>();
    const age = deferred<unknown>();
    const run = deferred<unknown>();
    mocks.client.readSession.mockReturnValue(session.promise);
    mocks.client.readAgeConfirmation.mockReturnValue(age.promise);
    mocks.client.readRun.mockReturnValue(run.promise);
    const page = render();
    await flush();
    expect(mocks.client.readSession).toHaveBeenCalledTimes(1);
    expect(mocks.client.readAgeConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.client.readRun).toHaveBeenCalledWith(RUN_ID);
    // The answer is asked beside the run, before the run has said it is settled.
    expect(mocks.client.readRunAnswer).toHaveBeenCalledWith(RUN_ID);
    expect(mocks.client.readRunAnswer).toHaveBeenCalledTimes(1);
    // The legal status waits for the age check's answer.
    expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
    session.resolve({ user: "someone" });
    age.resolve({ status: "confirmed" });
    run.resolve({ state: "SETTLED" });
    const props = await page;
    expect(mocks.client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(props.serverChecks).toEqual({ legalClear: true });
    expect(props.initialLoad).toMatchObject({ kind: "SERVED", runId: RUN_ID, answer: ANSWER, story: STORY });
  });

  it("never reads the legal status while the age check is owed, and confirms nothing then", async () => {
    mocks.client.readAgeConfirmation.mockResolvedValue({ status: "required" });
    const props = await render();
    expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
    expect(props.serverChecks).toBeNull();
  });

  it("confirms nothing when the session read fails, and says the legal status is not clear when documents are owed", async () => {
    mocks.client.readSession.mockRejectedValue(new Error("SESSION_REQUIRED"));
    expect((await render()).serverChecks).toBeNull();
    mocks.client.readSession.mockResolvedValue({ user: "someone" });
    mocks.client.getLegalStatus.mockResolvedValue({ must_accept: [{ kind: "TERMS", version: "x", sha256: "y" }] });
    expect((await render()).serverChecks).toEqual({ legalClear: false });
    mocks.client.getLegalStatus.mockRejectedValue(new Error("offline"));
    expect((await render()).serverChecks).toEqual({ legalClear: false });
  });

  it("hands over nothing for a running debate or a failed read", async () => {
    mocks.client.readRun.mockResolvedValue({ state: "RUNNING" });
    expect((await render()).initialLoad).toBeNull();
    // A running debate has no answer yet: the read beside the run fails, and that failure is dropped unread.
    mocks.client.readRunAnswer.mockRejectedValue(new Error("NOT_FOUND"));
    expect((await render()).initialLoad).toBeNull();
    mocks.client.readRunAnswer.mockResolvedValue(ANSWER);
    mocks.client.readRun.mockRejectedValue(new Error("offline"));
    expect((await render()).initialLoad).toBeNull();
  });

  it("reads nothing without a session cookie", async () => {
    mocks.token = null;
    const props = await render();
    expect(props.serverChecks).toBeNull();
    expect(props.initialLoad).toBeNull();
    for (const method of Object.values(mocks.client)) expect(method).not.toHaveBeenCalled();
  });

  /*
   * Phone loading (6 Dec 2026): the server draws the map into the page it sends, and has to pick a layout before any
   * screen is measured. It goes by the browser's own word.
   */
  it("tells the page the browser is a phone from the browser's own word: the client hint first, else its description", async () => {
    const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    expect((await render()).phoneFirst).toBe(false);
    mocks.headers = { "user-agent": IPHONE };
    expect((await render()).phoneFirst).toBe(true);
    mocks.headers = { "user-agent": ANDROID };
    expect((await render()).phoneFirst).toBe(true);
    mocks.headers = { "user-agent": IPAD };
    expect((await render()).phoneFirst).toBe(false);
    // A browser that sends the hint is believed over its description (a phone asking for the desktop site).
    mocks.headers = { "user-agent": ANDROID, "sec-ch-ua-mobile": "?0" };
    expect((await render()).phoneFirst).toBe(false);
    mocks.headers = { "user-agent": "something", "sec-ch-ua-mobile": "?1" };
    expect((await render()).phoneFirst).toBe(true);
  });

  /*
   * Phone loading (6 Dec 2026): the totals line ("5 AIs · 278 AI calls · …") is read beside the debate, so it is in the page
   * the server sends and does not arrive later and push the answer down under the reader. It is an extra: it never holds the
   * debate back, and it goes only with a finished debate.
   */
  it("reads the totals beside the debate and hands them over with a finished one", async () => {
    const run = deferred<unknown>();
    mocks.client.readRun.mockReturnValue(run.promise);
    const page = render();
    await flush();
    // Asked before the run has answered: side by side, not after.
    expect(mocks.client.readRunCalls).toHaveBeenCalledWith(RUN_ID);
    run.resolve({ state: "SETTLED" });
    expect((await page).initialTotals).toEqual(TOTALS);
  });

  it("hands over no totals for a running debate, a failed totals read or a read with none", async () => {
    mocks.client.readRun.mockResolvedValue({ state: "RUNNING" });
    expect((await render()).initialTotals).toBeNull();
    mocks.client.readRun.mockResolvedValue({ state: "SETTLED", reading_level: "background" });
    mocks.client.readRunCalls.mockRejectedValue(new Error("offline"));
    const failed = await render();
    expect(failed.initialTotals).toBeNull();
    // The debate itself is handed over all the same.
    expect(failed.initialLoad).toMatchObject({ kind: "SERVED", runId: RUN_ID });
    mocks.client.readRunCalls.mockResolvedValue({ paths: [] });
    expect((await render()).initialTotals).toBeNull();
  });

  it("does not hold the page for a totals read that is slow: the debate goes without them", async () => {
    vi.useFakeTimers();
    try {
      mocks.client.readRunCalls.mockReturnValue(new Promise(() => {}));
      const page = render();
      await vi.advanceTimersByTimeAsync(399);
      let done = false;
      void page.then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      const props = await page;
      expect(props.initialTotals).toBeNull();
      expect(props.initialLoad).toMatchObject({ kind: "SERVED", runId: RUN_ID });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the question the address names, read on the server as the browser reads it", () => {
  const selectionFor = async (query: Record<string, string | string[] | undefined>): Promise<unknown> => {
    const tree = await V4DebatePage({ params: Promise.resolve({ id: RUN_ID }), searchParams: Promise.resolve(query) }) as
      ReactElement<{ children: ReactElement<{ initialSelection: unknown; initialPath?: unknown }>[] }>;
    const props = tree.props.children[0]!.props;
    expect(props.initialPath).toBeUndefined();
    return props.initialSelection;
  };

  it.each([
    ["?path=", { path: "n-renew" }, "path:n-renew"],
    ["?open=", { open: "w" }, "open:w"],
    ["?open= naming a point", { open: "p:n-renew-storage" }, "open:p:n-renew-storage"],
    ["?dig=", { dig: "f6100000-0000-4000-8000-000000000001" }, "dig:f6100000-0000-4000-8000-000000000001"],
    ["no parameter", {}, null],
    ["only the reading level", { level: "plain" }, null],
    ["a repeated parameter (the browser takes the first)", { open: ["w", "o:0"] }, "open:w"],
    ["a malformed path, then an open point (the browser falls through to it)", { path: "bad path", open: "w" }, "open:w"]
  ] as const)("%s", async (_name, query, selection) => {
    expect(await selectionFor(query as Record<string, string | string[]>)).toBe(selection);
  });
});

