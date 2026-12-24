// @vitest-environment jsdom

import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectionFromQuery } from "../../apps/ui/lib/v4/questionAddress.js";
import type { V4Selection } from "../../apps/ui/lib/v4/types.js";
import { CATALOG, resetHarness, seededAnswer, seededStory, stubWidth } from "./v4-debate-harness.js";

/*
 * A reload of a person's own debate page whose address names a question (`?path=`, `?open=`, `?dig=`): the server draws the page with no
 * address of its own to read (the page hands down the question it read from the request's query), the browser then takes that page over
 * (hydration) with the address in its location. Both must open the same question, or React throws the server's page away and draws it
 * again ("Hydration failed because the server rendered HTML didn't match the client"). The page's own code runs; its reads are stand-ins.
 */
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4OwnDebateSession", async () => (await import("./v4-debate-harness.js")).ownDebateSessionMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  resetHarness();
  stubWidth(1600);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

type Drawn = Readonly<{ mismatches: string[]; selected: string | null; panelKind: string | null; serverSelected: string | null }>;

/**
 * Draws the page as the server does (its location holds no query: the server has no address to read), with the selection the server page
 * reads from the same query (`selectionFromQuery`), or, as the page did before, only `initialPath` from `?path=`; then hydrates it with
 * the address in the location. Returns what React reported as a mismatch and which question is selected at the first paint.
 */
async function reload(search: string, serverReads: "QUERY" | "PATH_ONLY"): Promise<Drawn> {
  const runId = crypto.randomUUID();
  const { V4DebateClient } = await import("../../apps/ui/components/v4/V4DebateClient.js");
  const query = Object.fromEntries(new URLSearchParams(search));
  const initialSelection: V4Selection | null = selectionFromQuery(query);
  const path = new URLSearchParams(search).get("path");
  const load = { kind: "SERVED" as const, runId, answer: seededAnswer(runId), story: seededStory(), level: "background" as const };
  const page = (
    <V4DebateClient id={runId} initialLevel="background" catalog={CATALOG} homeCatalog={{}} newDebateCatalog={{}} billingCatalog={{}} locale="en"
      crisisCountryHint={null} initialLoad={load} phoneFirst={false}
      {...(serverReads === "QUERY" ? { initialSelection } : { initialPath: path })} />
  );
  window.history.replaceState(null, "", `/debates/${runId}`);
  const html = renderToString(page);
  host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  const serverSelected = host.querySelector("[aria-current='true']")?.closest("[data-row]")?.getAttribute("data-row")
    ?? host.querySelector(".m4MapSelected [data-row], .m4MapSelected[data-row]")?.getAttribute("data-row") ?? null;
  window.history.replaceState(null, "", `/debates/${runId}${search}`);
  const mismatches: string[] = [];
  const firstPaint: { selected: string | null; panelKind: string | null } = { selected: null, panelKind: null };
  await act(async () => {
    root = hydrateRoot(host!, page, { onRecoverableError: (error) => { mismatches.push(String((error as Error).message ?? error)); } });
  });
  firstPaint.selected = host.querySelector("[aria-current='true'][data-row]")?.getAttribute("data-row") ?? null;
  firstPaint.panelKind = [...(host.querySelector(".m4Panel")?.classList ?? [])].find((name) => name.startsWith("m4Panel-")) ?? null;
  return { mismatches, serverSelected, ...firstPaint };
}

describe("a reload of the map page whose address names a question", () => {
  it.each([
    ["?open=w", "open:w", "m4Panel-open"],
    ["?open=p%3An-renew-storage", "open:p:n-renew-storage", "m4Panel-open"],
    ["?path=n-renew", "path:n-renew", "m4Panel-path"],
    ["", null, "m4Panel-root"]
  ] as const)("%s: the server's page is the browser's first page, no mismatch, that question open from the first paint", async (search, selection, panel) => {
    const drawn = await reload(search, "QUERY");
    expect(drawn.mismatches).toEqual([]);
    expect(drawn.panelKind).toBe(panel);
    if (selection !== null) expect(drawn.selected?.startsWith(selection)).toBe(true);
  });

  it("?dig=: the same question on both sides, no mismatch (a dig the map does not hold yet opens the question on both)", async () => {
    const drawn = await reload("?dig=f6100000-0000-4000-8000-000000000001", "QUERY");
    expect(drawn.mismatches).toEqual([]);
  });

  it("as the page read the address before (only ?path=): an open point's reload is thrown away and drawn again", async () => {
    const drawn = await reload("?open=w", "PATH_ONLY");
    expect(drawn.mismatches.some((message) => /hydrat/iu.test(message))).toBe(true);
  });
});
