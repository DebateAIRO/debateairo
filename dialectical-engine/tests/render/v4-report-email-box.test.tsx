// @vitest-environment jsdom

import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvestigationReportsSchema, type InvestigationReports } from "../../packages/contract/src/index.js";
import { CATALOG, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  write: (async () => ({ kind: "FAILED" })) as (runId: string) => Promise<unknown>,
  /** Each press's run id and options, as the page and the strip hand them to writeReport. */
  presses: [] as Array<Readonly<{ runId: string; options: unknown }>>
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => ({
  ...(await import("./v4-debate-harness.js")).loadMock(await original()),
  loadInvestigation: (runId: string) => reports.load(runId),
  writeReport: (runId: string, _client: unknown, options: unknown) => {
    reports.presses.push({ runId, options });
    return reports.write(runId);
  }
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The report by email, on the page: "Email me the report as a PDF when it's ready" where "Write it" is pressed (the map's strip, at
 * the top bar or the phone's pinned bar, which share one component) and beside the report page's own "Write my report" / "Update my
 * report" / "Write it again". Unticked whenever it opens; a real check box with its label, reached by the keyboard before the button;
 * ticked, the press asks for the mail; once the server says it kept the wish, the waiting card says in one line that the report will
 * also be emailed. Made-up texts only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN = "7b000000-0000-4000-8000-000000000001";
const EMAILED = CATALOG["v4.reportWait.emailed"]!;
const BOX = CATALOG["v4.reportStrip.emailMe"]!;
const writing = (runId: string): InvestigationReports => InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-555555555555",
  root_run_id: runId, state: "CLOSED", digs: 0, versions: [{ report_version: 1, closed_at: "2026-11-29T09:00:00.000Z", state: "WRITING", waiting_for_digs: 0 }], current: null });
const none = (runId: string): InvestigationReports =>
  InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: runId, state: "OPEN", digs: 0, versions: [], current: null });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const box = (node: ParentNode) => node.querySelector<HTMLInputElement>("[data-report-email] input[type=checkbox]");

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  reports.presses = [];
  reports.load = async () => null;
  reports.write = async () => ({ kind: "FAILED" });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await unmountMap().catch(() => undefined);
  vi.useRealTimers();
});

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(element));
  await settle();
  return host;
}

describe("the map's strip", () => {
  async function strip(): Promise<HTMLDivElement> {
    const { useReportStart, V4ReportStrip, V4ReportWait } = await import("../../apps/ui/components/v4/V4ReportStrip.js");
    function Bar() {
      const opener = useRef<HTMLButtonElement | null>(null);
      const start = useReportStart({ watch: { rootRunId: RUN, notePress: () => undefined, reread: async () => writing(RUN) },
        runId: RUN, canAsk: true, focusOpener: () => opener.current?.focus() });
      return (
        <div>
          <button ref={opener} type="button" data-opener="" onClick={() => start.open("top")}>{CATALOG["v4.rail.writeReport"]}</button>
          {start.at === null ? null : (
            <V4ReportStrip id="v4-report-strip-top" place="top" hasDigs={false} sharePercent={null} publicLine={false} rootRunId={RUN}
              busy={start.busy} note={start.note} onWrite={start.write} onNotYet={start.notYet}
              emailReport={start.emailReport} onEmailReport={start.setEmailReport} catalog={CATALOG} />
          )}
          <V4ReportWait stage={{ kind: "WRITING", version: 1 }} writingSince={null} slowFrom={null} checkedAt={null} reconnecting={false}
            onTryNow={() => undefined} emailed={start.emailed} catalog={CATALOG} locale="en" />
        </div>
      );
    }
    return mount(<Bar />);
  }
  const open = async (node: HTMLElement) => act(async () => node.querySelector<HTMLButtonElement>("[data-opener]")!.click());
  const write = (node: ParentNode) => [...node.querySelectorAll<HTMLButtonElement>("[data-report-strip] button")].find((button) => button.textContent === CATALOG["v4.reportStrip.write"])!;

  it("shows the box unticked, labelled, before Write it; focus still lands on Write it", async () => {
    const node = await strip();
    await open(node);
    const input = box(node)!;
    expect(input.checked).toBe(false);
    expect(input.closest("label")!.textContent).toBe(BOX);
    expect(document.activeElement).toBe(write(node));
    // The box comes before Write it in the keyboard's order, inside the strip's group.
    expect(input.compareDocumentPosition(write(node)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(input.closest("[role=group]")).toBe(node.querySelector("[data-report-strip]"));
  });

  it("ticked, the press asks for the mail; the server's yes puts the line in the waiting card", async () => {
    reports.write = async () => ({ kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: true });
    const node = await strip();
    await open(node);
    await act(async () => box(node)!.click());
    expect(box(node)!.checked).toBe(true);
    expect(node.querySelector("[data-report-email]")!.className).toContain(" on");
    expect(node.textContent).not.toContain(EMAILED);
    await act(async () => write(node).click());
    await settle();
    expect(reports.presses).toEqual([{ runId: RUN, options: { emailReport: true } }]);
    expect(node.querySelector("[data-report-emailed]")?.textContent).toBe(EMAILED);
  });

  it("unticked, the press asks nothing of mail and the card says nothing of it; Escape on the box closes the strip as Not yet does", async () => {
    reports.write = async () => ({ kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: false });
    const node = await strip();
    await open(node);
    await act(async () => box(node)!.click());
    await act(async () => box(node)!.click());
    await act(async () => write(node).click());
    await settle();
    expect(reports.presses).toEqual([{ runId: RUN, options: { emailReport: false } }]);
    expect(node.querySelector("[data-report-emailed]")).toBeNull();
    // Opened again, the box is unticked; Escape from it closes the strip and focus goes back to the button that opened it.
    await open(node);
    expect(box(node)!.checked).toBe(false);
    act(() => box(node)!.focus());
    await act(async () => box(node)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(node.querySelector("[data-report-strip]")).toBeNull();
    expect(document.activeElement).toBe(node.querySelector("[data-opener]"));
  });
});

describe("the report page", () => {
  async function reportPage(): Promise<HTMLDivElement> {
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    return mount(<V4ReportClient id={RUN} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />);
  }

  it("beside Write my report: the box unticked; ticked, the press asks for the mail and the waiting card says it will be emailed", async () => {
    let read = none(RUN);
    reports.load = async () => read;
    reports.write = async () => { read = writing(RUN); return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: true }; };
    const node = await reportPage();
    const input = box(node)!;
    expect(input.checked).toBe(false);
    const button = node.querySelector<HTMLButtonElement>("[data-report-write]")!;
    expect(input.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => input.click());
    await act(async () => button.click());
    await settle();
    expect(reports.presses).toEqual([{ runId: RUN, options: { emailReport: true } }]);
    expect(node.querySelector("[data-report-status] [data-report-emailed]")?.textContent).toBe(EMAILED);
  });

  it("an unticked press says nothing of mail", async () => {
    let read = none(RUN);
    reports.load = async () => read;
    reports.write = async () => { read = writing(RUN); return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: false }; };
    const node = await reportPage();
    await act(async () => node.querySelector<HTMLButtonElement>("[data-report-write]")!.click());
    await settle();
    expect(reports.presses).toEqual([{ runId: RUN, options: { emailReport: false } }]);
    expect(node.querySelector("[data-report-emailed]")).toBeNull();
  });
});
