// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvestigationReportsSchema, type InvestigationReportVersion, type RunCalls, type RunTotals
} from "../../packages/contract/src/index.js";
import { V4RunTotals } from "../../apps/ui/components/v4/V4Totals.js";
import { forgetRunCalls, readRunCallsOnce, useRunCalls, useRunCallsFollow } from "../../apps/ui/lib/v4/runCalls.js";
import { CATALOG, harness, resetHarness, seededAnswer, settle } from "./v4-debate-harness.js";

const server = vi.hoisted(() => ({
  totals: null as RunTotals | null,
  reads: [] as string[],
  /** While set, a read waits for it; `fail` makes the read fail. */
  hold: null as Promise<void> | null,
  fail: false,
  load: (async () => null) as (runId: string) => Promise<unknown>
}));
vi.mock("../../apps/ui/lib/api.js", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  const contractClient = new Proxy(real.contractClient, {
    get(target, property, receiver) {
      if (property === "readRunCalls") {
        return async (runId: string): Promise<RunCalls> => {
          server.reads.push(runId);
          if (server.hold !== null) await server.hold;
          if (server.fail) throw new Error("READ_FAILED");
          return { run_ref: runId, paths: [], whole: [], ...(server.totals === null ? {} : { totals: server.totals }) };
        };
      }
      return Reflect.get(target, property, receiver) as unknown;
    }
  });
  return { ...real, contractClient };
});
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => ({
  ...(await import("./v4-debate-harness.js")).loadMock(await original()),
  loadInvestigation: (runId: string) => server.load(runId)
}));
vi.mock("@/lib/v4/reportWriting", async (original) => ({ ...(await original()), loadRunPublished: async () => false }));
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => null
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The owner's totals and calls follow a dig that settles while a page is open (apps/ui/lib/v4/runCalls.ts): one read per debate
 * shared by every part that shows it, read again together when the page says a dig settled, the earlier count kept until the
 * new one arrives; the report reads them again when it opens. No reading of its own beyond what the page asks. Made-up counts.
 */
const RUN = "7a000000-0000-4000-8000-000000000001";
const BEFORE: RunTotals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
const AFTER: RunTotals = { ais: 6, calls: 240, searches: 20, pages: 55, digs: 4 };
const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function mount(element: JSX.Element): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(element));
  await settle();
  return host;
}

/** A path's count beside the totals line, reading the same debate. */
function PathCount({ runId }: Readonly<{ runId: string }>) {
  const calls = useRunCalls(runId, true);
  return <span data-probe="">{calls?.totals?.calls ?? "none"}</span>;
}

/** A page with a dig's state as its own word: changing it is a dig settling. */
let settleDig: ((state: string) => void) | null = null;
function FollowingPage({ freshOnOpen = false }: Readonly<{ freshOnOpen?: boolean }>) {
  const [state, setState] = useState("RUNNING");
  settleDig = setState;
  useRunCallsFollow(RUN, `dig-1:${state}`, { freshOnOpen });
  return <><V4RunTotals runId={RUN} ready catalog={CATALOG} locale="en" /><PathCount runId={RUN} /></>;
}

beforeEach(() => {
  vi.useFakeTimers();
  forgetRunCalls();
  server.reads = [];
  server.totals = BEFORE;
  server.hold = null;
  server.fail = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  settleDig = null;
  vi.useRealTimers();
});

describe("the calls read, shared and followed", () => {
  it("is read once for every part that shows it, and again for all of them together when a dig settles", async () => {
    const page = await mount(<FollowingPage />);
    expect(server.reads).toEqual([RUN]);
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("198 AI calls");
    expect(page.querySelector("[data-probe]")?.textContent).toBe("198");
    server.totals = AFTER;
    // The same word again changes nothing.
    await act(async () => settleDig!("RUNNING"));
    await settle();
    expect(server.reads).toEqual([RUN]);
    await act(async () => settleDig!("DONE"));
    await settle();
    expect(server.reads).toEqual([RUN, RUN]);
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("240 AI calls · 20 web searches · 55 pages read · including its 4 digs");
    expect(page.querySelector("[data-probe]")?.textContent).toBe("240");
  });

  it("keeps the earlier count on the page while the new one is read, and when the new read fails", async () => {
    const page = await mount(<FollowingPage />);
    let release: () => void = () => undefined;
    server.hold = new Promise<void>((resolve) => { release = resolve; });
    server.totals = AFTER;
    await act(async () => settleDig!("DONE"));
    await settle();
    expect(server.reads).toEqual([RUN, RUN]);
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("198 AI calls");
    server.fail = true;
    await act(async () => { release(); });
    await settle();
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("198 AI calls");
    // The next dig that settles reads it again, and this time it answers.
    server.hold = null;
    server.fail = false;
    await act(async () => settleDig!("FAILED"));
    await settle();
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("240 AI calls");
  });

  it("reads afresh when a page that shows the totals as of now opens, whatever this visit read before", async () => {
    await readRunCallsOnce(RUN);
    expect(server.reads).toEqual([RUN]);
    server.totals = AFTER;
    const page = await mount(<FollowingPage freshOnOpen />);
    expect(server.reads).toEqual([RUN, RUN]);
    expect(flat(page.querySelector("[data-v4-totals]"))).toContain("240 AI calls");
  });
});

describe("the report", () => {
  const finished = (version: number): InvestigationReportVersion => ({
    report_version: version, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false
  } as InvestigationReportVersion);

  beforeEach(() => {
    resetHarness();
    window.history.replaceState(null, "", "/");
  });

  it("shows the totals as they stand when it opens, though the map read them earlier in this visit", async () => {
    harness.answer = seededAnswer(RUN);
    server.load = async () => InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: RUN, state: "CLOSED",
      digs: 4, versions: [finished(1)], current: 1 });
    // The map page read them before the last dig settled.
    await readRunCallsOnce(RUN);
    server.totals = AFTER;
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const page = await mount(<V4ReportClient id={RUN} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />);
    expect(flat(page.querySelector("#rp-answer [data-v4-totals]"))).toContain("240 AI calls");
  });
});
