import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, RunEventSchema, type Answer, type ContractClient } from "@debateai/contract";
import { getDebateBundle } from "../../apps/ui/lib/api.js";
import { debateDetailFromRunProjection } from "../../apps/ui/lib/v3/adapter.js";
import DebatePageClient, * as DebatePageModule from "../../apps/ui/app/debate/[id]/DebatePageClient.js";
import { createLiveRunState } from "../../apps/ui/lib/v3/liveEvents.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import { readNotFoundCalls, resetNotFoundCalls } from "./stubs/next-navigation.js";

const mocks = vi.hoisted(() => ({
  getDebateServer: vi.fn()
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  getDebateServer: mocks.getDebateServer
}));
vi.mock("@/components/AuthGate", () => ({
  AuthGate: ({ children }: { children: (token: string) => React.ReactNode }) => children("t".repeat(43))
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "t".repeat(43) }) }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser" })
}));

/** Every sentence a failed debate can be told in (apps/ui/lib/v3/runFailure.ts). */
const RUN_FAILURE_SENTENCES = Object.entries(homeEnglish)
  .filter(([key]) => key.startsWith("runFailure."))
  .map(([, value]) => value);

/**
 * A sentence as React writes it into server-rendered HTML text: PLAN_ENDED's "didn't" reaches the
 * page as "didn&#x27;t", so a negative check on the plain string could never fail.
 */
function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

const queuedRun = {
  run_ref: "run:queued",
  question_line: "Messi or Ronaldo?",
  state: "QUEUED" as const,
  terminal_reason: null,
  hold_until: null
};

function renderClient(
  debate = debateDetailFromRunProjection(queuedRun),
  error: string | null = null,
  answer: Answer | null = null
): string {
  return renderToStaticMarkup(
    <DebatePageClient
      id={debate.id}
      initialDebate={debate}
      initialAnswer={answer}
      initialError={error}
      initialPending
      storyLocale="en"
      storyCatalog={publicEnglish}
    />
  );
}

describe("LOAD-01 real debate-page render", () => {
  beforeEach(() => {
    mocks.getDebateServer.mockReset();
    resetNotFoundCalls();
  });

  it.each(["CLAIMED", "RUNNING"] as const)("renders mocked-transport %s without either answer 404 probe", async (state) => {
    const calls: string[] = [];
    const client = {
      readRun: async () => ({
        run_ref: "run:transport",
        question_line: "How does someone efficiently lose weight?",
        state,
        terminal_reason: null,
        hold_until: null
      }),
      readAnswer: async () => {
        calls.push("answer-404");
        throw new ContractHttpError("NOT_FOUND", 404, "ANSWER_NOT_FOUND");
      },
      readRunAnswer: async () => {
        calls.push("run-answer-404");
        throw new ContractHttpError("NOT_FOUND", 404, "ANSWER_NOT_SERVED");
      }
    } as unknown as ContractClient;

    const bundle = await getDebateBundle("run:transport", "token:test", client);
    expect(bundle.kind).toBe("loading");
    // The redesign's running state line beats with no number (design 15-classic ClassicRunning): progress, not a bar.
    expect(renderClient(bundle.detail)).toContain('data-progress="indeterminate"');
    expect(renderClient(bundle.detail)).not.toContain("Claimed");
    expect(calls).toEqual([]); // MUT-BUG02-RENDER-404-LOOP: probe either absent answer while the run is live -> RED.
  });

  it("renders the served debate after mocked transport advances to SETTLED", async () => {
    const answer = buildFairShapedAnswer();
    const client = {
      readRun: async () => ({
        run_ref: "run:fair-test",
        question_line: answer.question_line,
        state: "SETTLED" as const,
        terminal_reason: null,
        hold_until: null
      }),
      readRunAnswer: async () => answer
    } as unknown as ContractClient;

    const bundle = await getDebateBundle("run:fair-test", "token:test", client);
    expect(bundle.kind).toBe("served");
    if (bundle.kind !== "served") throw new Error("expected served debate");
    const html = renderClient(bundle.detail, null, bundle.answer);
    expect(html).toContain("Should the test question stand?");
    expect(html).not.toContain('data-progress="indeterminate"'); // MUT-BUG02-RENDER-SERVE-FLIP: keep loading after SETTLED -> RED.
  });

  it.each([
    ["QUEUED", "Queued"],
    ["CLAIMED", "Running"],
    ["RUNNING", "Running"]
  ] as const)("renders %s as typed indeterminate truth with no invented progress", (state, label) => {
    const html = renderClient(debateDetailFromRunProjection({ ...queuedRun, state }));
    expect(html).toContain("Messi or Ronaldo?");
    expect(html).toContain(label);
    expect(html).not.toContain("Claimed"); // MUT-BUG02-CLAIMED-LABEL: expose internal CLAIMED to the user -> RED.
    expect(html).not.toContain("Models arguing");
    expect(html).toContain('data-progress="indeterminate"'); // MUT-BUG02-LOADING-BAR: remove the indeterminate running mark -> RED.
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("40%");
  });

  it("T21 renders HOLDING with its honest remaining time and no error banner", () => {
    const holdUntil = new Date(Date.now() + 600_000).toISOString();
    const html = renderClient(debateDetailFromRunProjection({
      ...queuedRun,
      state: "HOLDING",
      hold_until: holdUntil
    }));
    expect(html).toContain("Provider recovery hold");
    expect(html).toContain("10 minutes remaining");
    expect(html).toContain("one final attempt is scheduled");
    // Four groups since the day's-limit sentence was retired (budget spec 2026-09-28 §2.11), a
    // fifth since Part 4: a waiting question whose paid plan ended (part4-scope.md §4.1), a sixth
    // since side-by-side C13 (a choice an upload removed) and a seventh since B15 (a debate an
    // upload set aside).
    expect(RUN_FAILURE_SENTENCES).toHaveLength(7);
    for (const sentence of RUN_FAILURE_SENTENCES) expect(html).not.toContain(escapeText(sentence));
  });

  it("renders a mid-session run.terminal failure as failed with no live progress", () => {
    const createConsumer = (DebatePageModule as unknown as {
      createDebatePageRunEventConsumer?: (...args: never[]) => (event: ReturnType<typeof RunEventSchema.parse>) => void;
    }).createDebatePageRunEventConsumer;
    expect(createConsumer).toBeTypeOf("function");
    let live = createLiveRunState();
    let debate = debateDetailFromRunProjection({ ...queuedRun, state: "RUNNING" });
    let error: string | null = null;
    const consume = createConsumer!({
      runRef: debate.id,
      readLive: () => live,
      writeLive: (next: typeof live) => { live = next; },
      hasAnswer: () => false,
      updateDebate: (update: (current: typeof debate) => typeof debate) => { debate = update(debate); },
      updateSynthesisDraft: vi.fn(),
      writeError: (next: string | null) => { error = next; },
      refresh: vi.fn()
    } as never);
    consume(RunEventSchema.parse({
      event_id: "event:terminal",
      event_type: "run.terminal",
      run_ref: debate.id,
      at_sequence: 1,
      payload: { state: "FAILED", reason: "RUNNER_EXECUTION_FAILED:RUN_CEILING_BELOW_FIRST_CALL" }
    }));
    const html = renderClient(debate, error);
    expect(html).toContain("Failed");
    expect(html).toContain("This debate reached its limit before it could produce an answer.");
    expect(html).not.toContain("RUN_CEILING_BELOW_FIRST_CALL");
    expect(html).not.toContain("RUNNER_EXECUTION_FAILED");
    expect(html).not.toContain("Generating");
    expect(html).not.toContain("data-progress=");
  });

  it("opens a failed debate on its plain sentence, never its code", async () => {
    const failedRun = {
      ...queuedRun,
      run_ref: "run:setup-failed",
      state: "FAILED" as const,
      terminal_reason: "RUN_SETUP_FAILED:DISPATCH"
    };
    mocks.getDebateServer.mockResolvedValue({
      ok: false, kind: "failed", run: failedRun, reason: failedRun.terminal_reason
    });
    const { default: DebatePage } = await import("../../apps/ui/app/debate/[id]/page.js");
    const html = renderToStaticMarkup(await DebatePage({ params: Promise.resolve({ id: "run:setup-failed" }) }));
    // The failed page leads with what happened and says what to do under it (design 15-classic ClassicFailed).
    expect(html).toContain("Something went wrong on our side before this debate began.");
    expect(html).toContain("Please ask again.");
    expect(html).not.toContain("RUN_SETUP_FAILED");
    expect(html).not.toContain("DISPATCH");
  });

  it("behaviorally throws Next notFound for a genuinely nonexistent id", async () => {
    mocks.getDebateServer.mockResolvedValue({ ok: false, kind: "not_found" });
    const { default: DebatePage } = await import("../../apps/ui/app/debate/[id]/page.js");
    await expect(DebatePage({ params: Promise.resolve({ id: "run:missing" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(readNotFoundCalls()).toBe(1);
  });

  it("renders the accepted-run coordinator shell without waiting for the private-content lease", async () => {
    mocks.getDebateServer.mockRejectedValue(new Error("SSR_READ_MUST_NOT_START"));
    const { default: DebatePage } = await import("../../apps/ui/app/debate/[id]/page.js");
    const page = await DebatePage({
      params: Promise.resolve({ id: "run:new" }),
      searchParams: Promise.resolve({ starting: "1" })
    });
    expect(renderToStaticMarkup(page)).toContain("Connecting to the coordinator");
    expect(mocks.getDebateServer).not.toHaveBeenCalled();
  });
});
