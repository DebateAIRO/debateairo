// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProjection } from "../../packages/contract/src/index.js";
import { V4Rail } from "../../apps/ui/components/v4/V4Rail.js";
import { ReportSteps } from "../../apps/ui/components/v4/V4ReportHeader.js";
import { V4Steps, type V4StepId, type V4StepsShape } from "../../apps/ui/components/v4/V4Steps.js";
import { CATALOG, digPart, harness, mountMap, page, resetHarness, seededAnswer, unmountMap } from "./v4-debate-harness.js";

/*
 * V4 screen review (owner's picks, 3 Nov 2026, OWNER-PICKS-2026-11-03.md):
 *   journey-f18  one rail on every page: "Your question · What we'll look into · The map · Your report"; on a phone, small
 *                dots in the pinned top, next to the breadcrumb.
 *   read-f25     the same small four-step marker on every screen, the current step marked; dig pages show all four steps.
 *   ask-f6       "classic view" at most once on a V4 page; the map's pages now offer none at all, the header's account
 *                menu included (every debate on the main site is a V4 one).
 */
const seen = vi.hoisted(() => ({ headerLinks: [] as Array<string | null> }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", () => ({
  V4Header: ({ children, classicHref = null }: { children?: ReactNode; classicHref?: string | null }) => {
    seen.headerLinks.push(classicHref);
    return <header className="v4StandInHeader">{children}</header>;
  }
}));
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

const NAMES = ["Your question", "What we'll look into", "The map", "Your report"];

function drawn(element: React.ReactElement): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
}
const steps = (shape: V4StepsShape, current: V4StepId, hrefs?: Partial<Record<V4StepId, string>>) =>
  drawn(<V4Steps current={current} shape={shape} {...(hrefs === undefined ? {} : { hrefs })} catalog={CATALOG} />);

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  seen.headerLinks.length = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("the one step marker (V4Steps)", () => {
  it("names the same four steps in every shape, the record's words", () => {
    expect(CATALOG["v4.rail.stepRead"]).toBe("What we'll look into");
    for (const shape of ["line", "dots"] as const) {
      expect([...steps(shape, "map").querySelectorAll(".a4StepsName")].map((name) => name.textContent), shape).toEqual(NAMES);
    }
    // The map's old rail shapes ("list", "marks") went with the redesign: the map draws the same line at its top.
  });

  it("marks the step the person is on, ticks the ones behind, and links only the steps it is given", () => {
    const report = steps("line", "report", { map: "/v4/debate/run-1" });
    const here = report.querySelectorAll("[aria-current=step]");
    expect(here).toHaveLength(1);
    expect(here[0]!.textContent).toBe("Your report");
    expect([...report.querySelectorAll(".a4StepsStep")].map((step) => step.className.split(" ")[1])).toEqual(
      ["a4StepsDone", "a4StepsDone", "a4StepsDone", "a4StepsHere"]);
    const links = [...report.querySelectorAll("a")];
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["The map", "/v4/debate/run-1"]]);
    // A step given a link while the person is on it stays plain.
    expect(steps("line", "map", { map: "/v4/debate/run-1" }).querySelector("a")).toBeNull();
    const first = steps("line", "question");
    expect(first.querySelector("[aria-current=step]")!.textContent).toBe("Your question");
    expect([...first.querySelectorAll(".a4StepsAhead")]).toHaveLength(3);
  });

  it("the line and the dots carry their own name; nothing in them moves", () => {
    for (const shape of ["line", "dots"] as const) {
      const nav = steps(shape, "question").querySelector("nav")!;
      expect(nav.getAttribute("aria-label")).toBe(CATALOG["v4.rail.label"]);
      expect(nav.className).toBe(`a4Steps a4Steps-${shape}`);
      expect(nav.querySelectorAll(".a4StepsDot[aria-hidden=true]")).toHaveLength(4);
    }
  });
});

describe("read-f25: the map's rail shows all four steps, a dig's page too", () => {
  // The redesign (12-map.js): the rail's steps are the design's four steps (kit Steps), the phone sheet's foot.
  it("whether or not a caller still says the dig skipped the second step", () => {
    for (const showReadStep of [undefined, true, false]) {
      const rail = drawn(<V4Rail runId="run-1" level={null} {...(showReadStep === undefined ? {} : { showReadStep })} openLeft={1}
        digs={{ running: 0, done: 0, failed: 0 }} variant="steps" catalog={CATALOG} locale="en" />);
      const names = [...rail.querySelectorAll(".a4StepsName")].map((step) => step.textContent);
      expect(names, String(showReadStep)).toEqual(NAMES);
      expect(rail.querySelectorAll(".a4StepsDone")).toHaveLength(2);
      expect(rail.querySelector("[aria-current=step]")!.textContent).toContain("The map");
      expect(rail.querySelector("a.a4StepsLink")!.getAttribute("href")).toBe("/v4/debate/run-1/report");
    }
  });

  it("on a dig's own page the wide rail lists the four steps, the map marked", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, { dig: digPart(crypto.randomUUID(), 2) });
    await mountMap(1600, runId);
    // The steps sit at the top of the page (12-map.js), on a dig's page too.
    const top = page().querySelector(".m4DebHeadFrame nav.a4Steps-line")!;
    expect([...top.querySelectorAll(".a4StepsStep")]).toHaveLength(4);
    expect(top.querySelector("[aria-current=step]")!.textContent).toContain("The map");
  });

  it("the laptop keeps the four steps and the report's link, at the top of the page as every width", async () => {
    await mountMap(1280);
    const top = page().querySelector(".m4DebHeadFrame nav.a4Steps-line")!;
    expect(top.querySelectorAll(".a4StepsStep")).toHaveLength(4);
    expect(top.querySelector("a.a4StepsLink")!.textContent).toBe("Your report");
  });
});

describe("journey-f18: on a phone, the steps are at the top of the page (12-map.js MapPhone)", () => {
  it("the design's steps, the map marked, the report a link; the breadcrumb's bar draws no second marker", async () => {
    const runId = await mountMap(375);
    const top = page().querySelector(".m4DebHeadFrame nav.a4Steps-line")!;
    expect(top.querySelector("[aria-current=step]")!.textContent).toBe("The map");
    expect(top.querySelector("a")!.getAttribute("href")).toMatch(new RegExp(`^/v4/debate/${runId}/report(?:\\?|$)`, "u"));
    expect(page().querySelectorAll("nav.a4Steps")).toHaveLength(1);
  });
});

describe("the screens before the map (waiting, paused, failed)", () => {
  const run = (runId: string, state: RunProjection["state"]): RunProjection => ({
    run_ref: runId, question_line: "Should countries build new nuclear power?", state,
    terminal_reason: state === "FAILED" ? "RUNNER_FAILED" : null, hold_until: null
  } as RunProjection);
  const classicLinks = (): Element[] => [...page().querySelectorAll("a")].filter((link) => link.textContent === CATALOG["v4.common.classicView"]);

  it("while the question waits, the four steps show at the top with the map marked", async () => {
    const runId = crypto.randomUUID();
    harness.run = run(runId, "RUNNING");
    await mountMap(1600, runId);
    const marker = page().querySelector("nav.a4Steps-line")!;
    expect(page().querySelectorAll("nav.a4Steps")).toHaveLength(1);
    expect(marker.querySelector("[aria-current=step]")!.textContent).toBe("The map");
    expect(marker.querySelector("a")).toBeNull();
  });

  // The page hands its header no classic address (null, the header's "none"), and its screens draw no classic link.
  it("ask-f6: a debate that did not finish offers no classic view, in the header's menu or on its screen", async () => {
    const runId = crypto.randomUUID();
    harness.run = run(runId, "FAILED");
    await mountMap(1600, runId);
    expect(seen.headerLinks.at(-1)).toBeNull();
    expect(classicLinks()).toHaveLength(0);
    // The design's failed screen (12-map.js MapFailed) is the one message alone, with no steps above it.
    expect(page().querySelector("nav.a4Steps")).toBeNull();
  });

  it("the map's header is handed no classic view, and nothing else on the page draws one", async () => {
    const runId = await mountMap(1600);
    expect(seen.headerLinks.at(-1)).toBeNull();
    expect(page().querySelector(`a[href="/debate/${runId}"]`)).toBeNull();
    expect(classicLinks()).toHaveLength(0);
  });
});

describe("the report's steps (journey-f18, read-f25)", () => {
  // The redesign (build/app/screens/22-report.js): the report draws no header row of its own (the app's top bar holds the
  // account menu); the four steps (kit.steps) open its document, "Your report" marked and "The map" a link back to the map.
  it("the four steps, with Your report marked and the map a link (carrying no level)", () => {
    const marker = drawn(<ReportSteps catalog={CATALOG} mapHref="/v4/debate/run-1" />).querySelector("ol.steps")!;
    expect([...marker.querySelectorAll("li")].map((step) => step.textContent)).toEqual(["Your question", "What we'll look into", "The map", "Your report"]);
    expect(marker.querySelector("[aria-current=step]")!.textContent).toBe("Your report");
    expect([...marker.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual(
      [["The map", "/v4/debate/run-1"]]);
  });

  it("a report with no map to go back to links no step", () => {
    const marker = drawn(<ReportSteps catalog={CATALOG} mapHref={null} />);
    expect(marker.querySelector("a")).toBeNull();
    expect(marker.querySelector("[aria-current=step]")!.textContent).toBe("Your report");
  });
});
