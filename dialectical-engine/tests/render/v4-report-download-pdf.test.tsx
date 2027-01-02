// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion } from "../../packages/contract/src/index.js";
import type { ShareWho } from "../../apps/ui/lib/v4/publicState.js";
import { CATALOG, resetHarness, settle } from "./v4-debate-harness.js";

/*
 * UX review finding 40, "Expose Download PDF where readers expect it" (owner, 16 Dec 2026: design B, "only the newest"). On the report's
 * cover, under its headline: "Download PDF" for the newest finished version only, then Share (who can see the report) and More (Print,
 * Copy private link). The button comes back at the end of the report. Until a finished version is shown, Share and More stand in the
 * side column. Made-up texts only.
 */

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  who: (async () => ({ kind: "PRIVATE", mayPublish: false, stage: null })) as (runId: string) => Promise<unknown>,
  language: undefined as string | undefined
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const base = (await import("./v4-debate-harness.js")).loadMock(await original());
  return {
    ...base,
    loadV4: async (id: string) => {
      const served = await base.loadV4(id);
      return served.kind !== "SERVED" || reports.language === undefined ? served : { ...served, language: reports.language };
    },
    loadInvestigation: (runId: string) => reports.load(runId)
  };
});
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => null,
  readShareWho: (runId: string) => reports.who(runId)
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const word = (key: string) => CATALOG[key]!;
const finished = (version: number): InvestigationReportVersion => ({
  report_version: version, closed_at: "2026-10-30T09:00:00.000Z", state: "READY", written_at: `2026-10-3${version - 1}T10:00:00.000Z`,
  answer: { segments: [`The made-up answer of version ${version}.`] },
  story: { short_answer: `Made-up headline ${version}.`, what_would_change: "A made-up line.", how_it_went: [], still_open: [] },
  sources: [], shortened: false
} as InvestigationReportVersion);
const writing = (version: number): InvestigationReportVersion =>
  ({ report_version: version, closed_at: "2026-10-31T09:00:00.000Z", state: "WRITING", waiting_for_digs: 0 });
const investigation = (runId: string, versions: InvestigationReportVersion[]): InvestigationReports => InvestigationReportsSchema.parse({
  investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state: "CLOSED", digs: 0, versions,
  current: versions.filter((version) => version.state === "READY").at(-1)?.report_version ?? null
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function mount(versions: InvestigationReportVersion[]): Promise<Readonly<{ node: HTMLDivElement; runId: string }>> {
  const runId = crypto.randomUUID();
  reports.load = async () => investigation(runId, versions);
  const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />));
  await settle();
  return { node: host, runId };
}
async function press(button: HTMLElement): Promise<void> {
  await act(async () => button.click());
  await settle();
}
const flat = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const keys = (node: ParentNode) => [...node.querySelectorAll<HTMLButtonElement>("[data-report-pdf]")];
const shareButton = (node: ParentNode) => node.querySelector<HTMLButtonElement>("[data-report-share-button]")!;
const moreButton = (node: ParentNode) => node.querySelector<HTMLButtonElement>("[data-report-more-button]")!;

/** Each GET of the PDF, answered by hand; HEAD (may it be made?) answers `head`. */
const gets: Array<(response: Response) => void> = [];
const addresses: string[] = [];
function answerPdf(head = 200): void {
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "HEAD") return Promise.resolve(new Response(null, { status: head }));
    // The page reads other things too (the totals): only the PDF is counted here.
    if (!String(url).endsWith("/report/pdf")) return Promise.resolve(new Response(null, { status: 404 }));
    addresses.push(String(url));
    return new Promise<Response>((done) => { gets.push(done); });
  }));
}
const pdf = () => new Response("%PDF-", { status: 200, headers: { "content-type": "application/pdf", "content-disposition": "attachment; filename=\"report.pdf\"" } });

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  gets.length = 0;
  addresses.length = 0;
  reports.language = undefined;
  reports.who = async () => ({ kind: "PRIVATE", mayPublish: false, stage: null }) satisfies ShareWho;
  Object.assign(URL, { createObjectURL: () => "blob:made-up", revokeObjectURL: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  answerPdf();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Download PDF stands on the report's cover", () => {
  it("under the headline, named without a version, and again at the end; the side column keeps no Share", async () => {
    const { node } = await mount([finished(1), finished(2)]);
    const [cover, end] = keys(node);
    expect(keys(node)).toHaveLength(2);
    expect(cover!.closest(".rp-cov")).not.toBeNull();
    expect(node.querySelector(".rp-covH")!.compareDocumentPosition(cover!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cover!.getAttribute("aria-label")).toBe("Download PDF");
    expect(flat(end!.closest("[data-report-take]"))).toContain(word("v4.report.keep"));
    expect(node.querySelector(".rp-aside [data-report-share]")).toBeNull();
    // The choice V asked out of the menu is in neither list.
    await press(shareButton(node));
    expect(node.querySelector("[data-share=pdf]")).toBeNull();
    expect(node.textContent).not.toContain("Download version");
  });

  it("only the newest version: an earlier one keeps Share and More, and no Download PDF anywhere", async () => {
    const { node } = await mount([finished(1), finished(2)]);
    await press(node.querySelector<HTMLButtonElement>("[data-report-version='1']")!);
    expect(flat(node.querySelector(".rp-covH"))).toBe("Made-up headline 1.");
    expect(keys(node)).toHaveLength(0);
    expect(node.querySelector("[data-report-take]")).toBeNull();
    expect(shareButton(node).closest(".rp-cov")).not.toBeNull();
    expect(moreButton(node)).not.toBeNull();
  });

  it("one press makes one PDF: both buttons wait, a second press sends nothing, then they say it is saved and come back", async () => {
    const { node, runId } = await mount([finished(1)]);
    await press(keys(node)[0]!);
    for (const key of keys(node)) {
      expect(key.getAttribute("aria-busy")).toBe("true");
      expect(key.getAttribute("aria-disabled")).toBe("true");
      // Never natively disabled: the pressed button keeps its focus.
      expect(key.disabled).toBe(false);
      await press(key);
    }
    expect(addresses).toEqual([`/debates/${runId}/report/pdf`]);
    expect(flat(node.querySelector("[data-report-share-status]"))).toBe(word("v4.report.pdfMaking"));
    await act(async () => gets[0]!(pdf()));
    await settle();
    expect(keys(node).map((key) => key.dataset.reportPdf)).toEqual(["SAVED", "SAVED"]);
    expect(flat(node.querySelector("[data-report-share-status]"))).toBe(word("v4.report.pdfSaved"));
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(keys(node).map((key) => key.dataset.reportPdf)).toEqual(["IDLE", "IDLE"]);
  });

  it("a PDF that cannot be made says so beside both buttons, with Try again", async () => {
    const { node } = await mount([finished(1)]);
    await press(keys(node)[1]!);
    await act(async () => gets[0]!(new Response("busy", { status: 429 })));
    await settle();
    const failed = [...node.querySelectorAll<HTMLElement>("[data-report-pdf-failed]")];
    expect(failed).toHaveLength(2);
    expect(failed[1]!.closest("[data-report-take]")).not.toBeNull();
    expect(flat(failed[1])).toContain(word("v4.report.pdfFailed"));
    await press(failed[1]!.querySelector("button")!);
    expect(addresses).toHaveLength(2);
    // Try again went with the line: focus is on the button it stood beside.
    expect(document.activeElement).toBe(keys(node)[1]);
  });

  it("a language the PDF cannot print: no button, and the plain line", async () => {
    answerPdf(404);
    const { node } = await mount([finished(1)]);
    expect(keys(node)).toHaveLength(0);
    expect(node.textContent).toContain(word("v4.investigation.pdfUnavailable"));
  });

  it("while the first version is written: Share and More in the side column, and where the PDF will be", async () => {
    let { node } = await mount([writing(1)]);
    expect(keys(node)).toHaveLength(0);
    expect(shareButton(node).closest(".rp-aside")).not.toBeNull();
    expect(flat(node.querySelector("[data-report-pdf-soon]"))).toBe(word("v4.report.pdfSoon"));
    await act(async () => root?.unmount());
    host?.remove();
    // A language the PDF cannot print is promised none.
    reports.language = "ar";
    ({ node } = await mount([writing(1)]));
    expect(node.querySelector("[data-report-pdf-soon]")).toBeNull();
  });
});

describe("Share says who can see the report", () => {
  it("a private debate: only you, send the PDF, and Make public only where the server offers it", async () => {
    reports.who = async () => ({ kind: "PRIVATE", mayPublish: true, stage: null }) satisfies ShareWho;
    let { node, runId } = await mount([finished(1)]);
    await press(shareButton(node));
    let panel = node.querySelector<HTMLElement>("[data-report-who]")!;
    expect(panel.dataset.reportWho).toBe("PRIVATE");
    for (const key of ["v4.report.who", "v4.report.whoYou", "v4.report.whoYouNote", "v4.report.sendPdf", "v4.report.orPublic"]) expect(flat(panel)).toContain(word(key));
    // The map's page has the whole flow (its warnings and its security check).
    expect(panel.querySelector("a")!.getAttribute("href")).toBe(`/debates/${runId}`);
    expect(node.querySelector("[data-share=copy]")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    reports.who = async () => ({ kind: "PRIVATE", mayPublish: false, stage: null }) satisfies ShareWho;
    ({ node } = await mount([finished(1)]));
    await press(shareButton(node));
    panel = node.querySelector<HTMLElement>("[data-report-who]")!;
    expect(panel.querySelector("a")).toBeNull();
    expect(flat(panel)).not.toContain(word("v4.report.orPublic"));
  });

  it("a public debate: anyone, with its page's link to copy", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    reports.who = async () => ({ kind: "PUBLIC", publicRef: PUBLIC_REF }) satisfies ShareWho;
    const { node } = await mount([finished(1)]);
    await press(shareButton(node));
    const panel = node.querySelector<HTMLElement>("[data-report-who]")!;
    expect(flat(panel)).toContain(word("v4.report.whoAnyoneNote"));
    expect(flat(panel)).not.toContain(word("v4.report.whoYou"));
    await press(panel.querySelector<HTMLButtonElement>("[data-share=copy]")!);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/public/debate/${PUBLIC_REF}`);
    expect(flat(node.querySelector("[data-report-share-status]"))).toBe(word("v4.report.linkCopied"));
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("a read that fails never says only you: it says it could not check", async () => {
    reports.who = async () => ({ kind: "UNKNOWN" }) satisfies ShareWho;
    const { node } = await mount([finished(1)]);
    await press(shareButton(node));
    expect(flat(node.querySelector("[data-report-who]"))).toBe(word("v4.makePublic.readFailed"));
  });

  it("More holds Print and the owner-only link, which says only you can open it", async () => {
    const { node } = await mount([finished(1)]);
    await press(moreButton(node));
    const list = [...node.querySelectorAll<HTMLButtonElement>("[data-report-more] [data-share]")];
    expect(list.map((item) => item.dataset.share)).toEqual(["print", "private-link"]);
    expect(flat(list[1])).toContain(word("v4.report.copyPrivate"));
    expect(flat(list[1])).toContain(word("v4.report.onlyYou"));
  });
});

describe("what the visibility read says of who can see it", () => {
  // The real read: the page above is given a made-up one.
  const real = () => vi.importActual<typeof import("../../apps/ui/lib/v4/publicState.js")>("../../apps/ui/lib/v4/publicState.js");
  it("public with its page, private with whether it may be published, and unknown when it cannot be read", async () => {
    const { readShareWho } = await real();
    const read = (visibility: unknown) => readShareWho("r", { readRunVisibility: async () => visibility } as never);
    expect(await read({ state: "PUBLISHED", public_ref: PUBLIC_REF })).toEqual({ kind: "PUBLIC", publicRef: PUBLIC_REF });
    expect(await read({ state: "PRIVATE", public_ref: null, may_publish: true })).toEqual({ kind: "PRIVATE", mayPublish: true, stage: null });
    expect(await read({ state: "PRIVATE", public_ref: null, public_stage: "WILL_BE_PUBLIC" }))
      .toEqual({ kind: "PRIVATE", mayPublish: false, stage: { kind: "WILL_BE_PUBLIC" } });
    // Published with no page to name is not private.
    expect(await read({ state: "PUBLISHED", public_ref: null })).toEqual({ kind: "UNKNOWN" });
    expect(await readShareWho("r", { readRunVisibility: async () => { throw new Error("down"); } } as never)).toEqual({ kind: "UNKNOWN" });
  });
});

describe("the menus stay on a phone's screen", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/22-report.css"), "utf8");
  it("on a phone the versions stand under the cover, so the download is on the first screen; elsewhere in the side column", async () => {
    // The screen flicker check (1 Jan 2027): the list is drawn in both places and the sheet shows one by the screen's width. A hook
    // that asked the browser its width put the list in the side column until the page's script ran, so on a phone it stood above
    // the cover first and the cover then jumped up; what the browser says of its width no longer moves anything.
    const phone = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined };
    vi.stubGlobal("matchMedia", () => phone);
    const { node } = await mount([finished(1), finished(2)]);
    const side = node.querySelectorAll("[data-report-versions]");
    const under = node.querySelectorAll("[data-report-versions-cover]");
    expect(side).toHaveLength(1);
    expect(under).toHaveLength(1);
    expect(side[0]!.closest(".rp-aside .rp-versBox.rp-versWide")).not.toBeNull();
    expect(under[0]!.closest(".rp-versBox.rp-versPhone")).not.toBeNull();
    expect(under[0]!.closest(".rp-aside")).toBeNull();
    expect(node.querySelector(".rp-cov")!.compareDocumentPosition(under[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Each is a list of its own for a screen reader (one is hidden at any width): its own heading names it.
    expect(under[0]!.getAttribute("aria-labelledby")).not.toBe(side[0]!.getAttribute("aria-labelledby"));
    expect(node.querySelector(`#${under[0]!.getAttribute("aria-labelledby")}`)!.textContent).toBe(CATALOG["v4.investigation.versions"]);
    // A press on either shows that version.
    await press(under[0]!.querySelector<HTMLButtonElement>("[data-report-version-cover='1']")!);
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("1");
    expect(css).toMatch(/\.rp-versPhone\{display:none\}/u);
    expect(css).toMatch(/@media \(max-width:759px\)\{\s*\.rp-versWide\{display:none\}\s*\.rp-versPhone\{display:block;margin-top:22px\}\s*\}/u);
  });

  it("on a phone a list is held to the row it is in, at both edges, not to its button", () => {
    const phone = css.slice(css.lastIndexOf("/* the report's menus on a phone"));
    expect(phone).toMatch(/\.rp-acts\{position:relative\}/u);
    expect(phone).toMatch(/\.rp-share\{position:static\}/u);
    expect(phone).toMatch(/\.rp-shareList\{[^}]*inset-inline:0/u);
  });
});
