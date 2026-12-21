// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebateResultSchema, InvestigationReportsSchema, type DebateResult, type InvestigationReports } from "../../packages/contract/src/index.js";
import { reportVersionBody } from "../../tools/v4-mock-api/rewrite-seed.js";
import { RESULT_SCENES } from "../../tools/v4-mock-api/seed.js";
import { CATALOG, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  /** The question's language the page's read carries (undefined: none). */
  language: undefined as string | undefined
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const base = (await import("./v4-debate-harness.js")).loadMock(await original());
  return {
    ...base,
    loadV4: async (id: string) => {
      const served = await base.loadV4(id);
      if (served.kind !== "SERVED") return served;
      return { ...served, ...(reports.language === undefined ? {} : { language: reports.language }) };
    },
    loadInvestigation: (runId: string) => reports.load(runId)
  };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * Intent first, part 3b, Task 3 (plan decisions 1, 3, 7 and 9): the owner's report page prints the result frozen in the report's version
 * in its cover, under the question and above the short answer, open (no fold on a report), its AI text marked with the debate's language and read in its direction. A version
 * without a result draws the page it drew before. The versions are the mock's own (tools/v4-mock-api: the recipe and the Hebrew loaf have a
 * finished report that carries the result). Made-up words only.
 */
const RECIPE = RESULT_SCENES.find((scene) => scene.key === "RECIPE")!;
const HEBREW = RESULT_SCENES.find((scene) => scene.key === "HEBREW")!;

function investigation(runId: string, result: DebateResult | null): InvestigationReports {
  const at = "2026-12-20T18:40:00.000Z";
  return InvestigationReportsSchema.parse({
    investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state: "CLOSED", digs: 0, current: 1,
    versions: [reportVersionBody({ version: 1, closedAt: at, writtenAt: at, ...(result === null ? {} : { result }) })]
  });
}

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
async function unmountReport(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}
const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** React's own ids differ from one mount to the next; the run id is the test's. */
const still = (markup: string, runId: string): string => markup.replaceAll(runId, "RUN").replace(/«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/gu, "ID");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T09:00:00.000Z"));
  resetHarness();
  reports.language = undefined;
  reports.load = async () => null;
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await unmountReport();
  await unmountMap().catch(() => undefined);
  vi.useRealTimers();
});

describe("the report page prints the result first", () => {
  it("the version's result stands in the cover, under the question and above the short answer, open", async () => {
    const runId = crypto.randomUUID();
    const result = DebateResultSchema.parse(RECIPE.result);
    reports.load = vi.fn(async () => investigation(runId, result));
    const node = await mountReport(runId);
    const body = node.querySelector("[data-report-version-body]")!;
    const blocks = body.querySelectorAll("section.m4Result");
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.querySelector("h2")!.textContent).toBe(CATALOG["v4.result.heading"]);
    expect(block.querySelector("h2 button")).toBeNull();
    expect([...block.querySelectorAll("h3.m4ResultPartTitle")].map((h3) => h3.textContent)).toEqual(result.parts.map((part) => part.heading));
    expect(block.querySelector(".m4ResultBasis")!.textContent).toBe("Builds on: A home panettone, step by step and flourguild.example");
    // Fix round 1 (spec §5, "directly under the question, above the story"; the PDF's order): the question, the result, the short answer.
    const cover = body.querySelector("section#rp-answer .rp-cov")!;
    expect(block.closest(".rp-cov")).toBe(cover);
    expect(follows(body.querySelector("#v4-report-title")!, block)).toBe(true);
    expect(follows(block, cover.querySelector(".rp-covH")!)).toBe(true);
    expect(follows(block, body.querySelector("[data-report-answer-text]")!)).toBe(true);
    // It is the cover's own part, between the question's row and the short answer's: the totals and the actions stay below the short answer.
    expect(block.previousElementSibling!.classList.contains("rp-covTop")).toBe(true);
    expect(block.nextElementSibling!.querySelector(".rp-covH")).not.toBeNull();
    // The run read names no language here, so the page takes the story's (English): the AI text is marked with it and reads left to right.
    const line = block.querySelector("li.m4ResultLine")!;
    expect(line.getAttribute("data-ai-generated")).toBe("true");
    expect(line.getAttribute("lang")).toBe("en");
    expect(line.getAttribute("dir")).toBe("ltr");
  });

  it("Hebrew: every line in the debate's language, read right to left, `500 g` one left-to-right piece", async () => {
    const runId = crypto.randomUUID();
    reports.language = "he";
    reports.load = vi.fn(async () => investigation(runId, DebateResultSchema.parse(HEBREW.result)));
    const block = (await mountReport(runId)).querySelector("section.m4Result")!;
    const lines = [...block.querySelectorAll("li.m4ResultLine")];
    expect(lines.length).toBe(HEBREW.result.parts.flatMap((part) => part.lines).length);
    for (const line of lines) {
      expect(line.getAttribute("lang")).toBe("he");
      expect(line.getAttribute("dir")).toBe("rtl");
    }
    expect(lines[0]!.textContent).toBe("500 g קמח");
    expect([...lines[0]!.querySelectorAll("bdi[dir=ltr]")].map((piece) => piece.textContent)).toEqual(["500 g"]);
    // The site's own labels are not the AI's.
    expect(block.querySelector("h2")!.getAttribute("lang")).toBeNull();
  });

  it("a version without a result shows no block, and the page is the same but for the block", async () => {
    const runId = "aaaa3131-3131-4131-8131-313131313131";
    reports.load = vi.fn(async () => investigation(runId, null));
    const plain = await mountReport(runId);
    expect(plain.querySelector("section.m4Result")).toBeNull();
    const without = still(plain.innerHTML, runId);
    await unmountReport();
    resetHarness();
    reports.load = vi.fn(async () => investigation(runId, DebateResultSchema.parse(RECIPE.result)));
    const shown = await mountReport(runId);
    shown.querySelector("section.m4Result")!.remove();
    expect(still(shown.innerHTML, runId)).toBe(without);
  });
});
