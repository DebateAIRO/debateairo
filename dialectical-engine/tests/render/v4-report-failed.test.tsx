// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProjection } from "../../packages/contract/src/index.js";
import { CATALOG, harness, resetHarness, settle } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
// ask-d6 A had the report row end in the V4 account button (the old V4AccountMenu, deleted with the redesign). The redesign
// (22-report.js): the app's one top bar holds the account menu (its round button, `button.av`), so the report draws none.
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * Owner review 3 Nov 2026 (map-f30): the report page of a debate that did not finish has no map to go back to. It says
 * there is no report and links back to the debate's own page ("Back to your question"), where "Ask this again" is; the
 * header's back link says the same. A debate still running keeps "Back to the map".
 * Owner 5 Nov: the classic view is in the account menu only (question 12 B). The level ruling: a debate keeps its own level,
 * which every page reads from the server, so no link of the report's carries a ?level= (the 9 Nov follow-up), the way back
 * included; "Ask a new question" carries none either (a new question picks its own level).
 */

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mountReport(runId: string): Promise<HTMLDivElement> {
  const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />));
  await settle();
  return host;
}

function links(name: string): string[] {
  return [...(host?.querySelectorAll("a") ?? [])].filter((link) => link.textContent?.trim() === name).map((link) => link.getAttribute("href") ?? "");
}

/** The report's own way back (t4 report track; the redesign: the side column's first part): its words and address. */
function headerBack(): { text: string; href: string } | null {
  const back = host?.querySelector<HTMLAnchorElement>("a[data-report-back]");
  return back === null || back === undefined ? null
    : { text: back.textContent?.trim() ?? "", href: back.getAttribute("href") ?? "" };
}

function run(runId: string, state: RunProjection["state"]): RunProjection {
  return { run_ref: runId, question_line: "Will AI tutors replace homework help?", state,
    terminal_reason: state === "FAILED" ? "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM" : null, hold_until: null };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

describe("the report page of a debate that did not finish (map-f30)", () => {
  it("links back to the debate's own page, in the header and under the line", async () => {
    const runId = crypto.randomUUID();
    harness.run = run(runId, "FAILED");
    await mountReport(runId);
    expect(host!.textContent).toContain(CATALOG["v4.report.failed"]);
    // In the side column (the redesign's way back, first in reading order) and under the line.
    // Opened at ?level=background (the harness's address): the way back carries no level.
    expect(links(CATALOG["v4.report.backToQuestion"]!)).toEqual([`/v4/debate/${runId}`, `/v4/debate/${runId}`]);
    expect(headerBack()).toEqual({ text: CATALOG["v4.report.backToQuestion"], href: `/v4/debate/${runId}` });
    expect(links(CATALOG["v4.report.backToMap"]!)).toEqual([]);
    // report-f10 (t4 report track): Ask a new question; no classic view, on the page or in the account menu.
    expect(links(CATALOG["v4.debate.askNew"]!)).toEqual(["/v4"]);
    expect(links(CATALOG["v4.common.classicView"]!)).toEqual([]);
    expect(host!.querySelector(`a[href="/debate/${runId}"]`)).toBeNull();
    expect(host!.querySelector("button.av, [role=menu]")).toBeNull();
  });

  it("a debate still running keeps 'Back to the map'", async () => {
    const runId = crypto.randomUUID();
    harness.run = run(runId, "RUNNING");
    await mountReport(runId);
    expect(host!.textContent).toContain(CATALOG["v4.report.notReady"]);
    expect(links(CATALOG["v4.report.backToMap"]!)).toEqual([`/v4/debate/${runId}`, `/v4/debate/${runId}`]);
    expect(headerBack()?.text).toBe(CATALOG["v4.report.backToMap"]);
    expect(links(CATALOG["v4.report.backToQuestion"]!)).toEqual([]);
    // No foot link under the line, and no classic view in the account menu either.
    expect(links(CATALOG["v4.common.classicView"]!)).toEqual([]);
    expect(host!.querySelector(`a[href="/debate/${runId}"]`)).toBeNull();
    expect(host!.querySelector("button.av, [role=menu]")).toBeNull();
  });
});
