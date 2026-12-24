// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { NEW_CODE, websiteServing } from "../support/new-version.js";

/*
 * Two things a page does by itself, together: it follows changes made elsewhere over the tab's line, and after an upload it loads the new
 * version. The line, open for hours, must not hold that load; and a list that draws itself again must not make the page forget that the
 * person is writing, or has something open or selected. The pages, the line and the site's watch are the real ones.
 */
const ROOM = vi.hoisted(() => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 31,
  start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }));
const api = vi.hoisted(() => ({
  runs: [] as unknown[],
  saved: [] as unknown[],
  session: null as unknown as () => Promise<unknown>,
  reads: [] as string[]
}));
const client = vi.hoisted(() => {
  /** The list's read is a request of the page, as on the site, so the site's own watch of requests sees it. */
  const overTheWire = async (answer: () => unknown): Promise<unknown> => { await fetch("/api/v1/answers"); return answer(); };
  const read = (name: string, answer: () => Promise<unknown>) => () => { api.reads.push(name); return answer(); };
  return {
    readSession: read("session", () => api.session()),
    getLegalStatus: async () => ({ must_accept: [] }),
    readAnswerIndex: read("list", async () => overTheWire(() => ({ items: [], open_runs: structuredClone(api.runs), limit: 32, offset: 0, total: api.runs.length }))),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    listSavedQuestions: read("saved", async () => ({ questions: structuredClone(api.saved) })),
    readAskRoom: async () => ROOM,
    clarifyAsk: async () => ({ source: "NONE" })
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/debates" }));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationHref: () => "/", ageConfirmationRequired: async () => false }));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => ReactNode }) => children("cookie-session") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: ({ session }: { session?: string }) => <header data-session={session} /> }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", freePublicNotice: false, room: ROOM, submitting: false, dialogs: null, submit: vi.fn(), refreshRoom: async () => ROOM,
    ensureConsent: async () => true, flagsCrisis: () => false, offerCrisisHelp: () => false, readsAsCrisisNow: () => false })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => client.readSession() }));


const FERRY = "Should our town build a second ferry pier?";
const TRAM = "Should the city fund the tram line?";
const TYPED = "Should the harbour be dredged?";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const run = (n: number, question: string) => ({ run_ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, question_line: question, state: "RUNNING",
  terminal_reason: null, created_at_sequence: n, dug_on_public: false, dug_from: null });

let line: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let web: ReturnType<typeof websiteServing>;
let load: typeof import("../../apps/ui/lib/v3/newVersionLoad.js");
let times: typeof import("../../apps/ui/lib/v4/liveLine.js");
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await pass(0); };
const box = (): HTMLTextAreaElement => host.querySelector("textarea")!;
const linkOf = (question: string): HTMLElement | undefined => [...host.querySelectorAll<HTMLElement>("a")].find((one) => one.textContent?.includes(question));

/** The site's frame around a page; the person's press opened it. */
async function open(page: ReactNode): Promise<void> {
  const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js");
  root = createRoot(host);
  await act(async () => { root!.render(<><NewVersionNote /><main id="main-content">{page}</main></>); });
  document.dispatchEvent(new Event("pointerdown"));
  await flush();
  await pass(times.SETTLE_MS);
  await flush();
  expect(line.openLines).toBe(1);
  (document.activeElement as HTMLElement | null)?.blur();
}
async function openAsk(): Promise<void> {
  const { V4AskClient } = await import("../../apps/ui/components/v4/V4AskClient.js");
  await open(<V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={{}}
    locale="en" crisisCountryHint={null} initialQuestion="" initialLevel="plain" />);
}
async function openMyQuestions(): Promise<void> {
  const { V4AllMaps } = await import("../../apps/ui/components/v4/V4AllMaps.js");
  await open(<V4AllMaps catalog={messages("v4")} newDebateCatalog={messages("newDebate")} locale="en" privateCopyOn={false} />);
}
async function askedElsewhere(): Promise<void> {
  await pass(times.TELL_GAP_MS);
  api.runs = [run(30, TRAM), run(20, FERRY)];
  api.reads = [];
  line.change("LIST");
  await flush();
  expect(api.reads).toContain("list");
  expect(linkOf(TRAM)).toBeDefined();
}
/** After an upload, a read this page cannot understand. */
async function newVersion(): Promise<void> {
  const { announceNewerVersion } = await import("../../apps/ui/lib/v3/releaseWatch.js");
  await act(async () => { announceNewerVersion("UNREADABLE"); });
  await pass(load.WAITING_LOOK_MS * 2);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  window.history.replaceState(null, "", "/debates");
  line = new LiveLineStandIn();
  api.runs = [run(20, FERRY)];
  api.saved = [];
  api.reads = [];
  api.session = async () => ({ asker_id: "ana" });
  vi.spyOn(document, "cookie", "get").mockReturnValue(`__Host-debateai-csrf=${"a".repeat(43)}`);
  web = websiteServing({ code: NEW_CODE });
  const website = globalThis.fetch;
  const wire = liveLineFetch(line, () => true);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/v1/answers") return Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } }));
    return String(input).includes("/v1/live") ? wire(input, init) : website(input, init);
  });
  load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
  times = await import("../../apps/ui/lib/v4/liveLine.js");
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  window.getSelection()?.removeAllRanges();
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(times.LINGER_MS + times.SETTLE_MS);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the new version after an upload, on a page that follows changes", () => {
  it.each([["the ask page", openAsk], ["My questions", openMyQuestions]] as const)("%s: the open line does not hold it, nor does a list that has just drawn itself again", async (_page, opened) => {
    await opened();
    await askedElsewhere();
    await pass(load.QUIET_MS);
    expect(line.openLines).toBe(1);
    expect(web.loads()).toBe(0);
    await newVersion();
    expect(line.openLines).toBe(1);
    expect(web.loads()).toBe(1);
  });

  it("a question being typed beside the lists holds it, however often they draw themselves again, and is never touched", async () => {
    await openAsk();
    const field = box();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, TYPED);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await newVersion();
    await askedElsewhere();
    for (let n = 40; n < 46; n += 1) {
      api.runs = [run(n, `Question number ${n}?`), ...api.runs];
      await pass(times.TELL_GAP_MS);
      line.change("LIST");
      await flush();
    }
    expect(linkOf("Question number 45?")).toBeDefined();
    expect(web.loads()).toBe(0);
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await pass(load.QUIET_MS + load.WAITING_LOOK_MS * 2);
    expect(web.loads()).toBe(1);
  });

  it("a passage selected in the list stays selected as the list draws itself again, and holds it until it is let go", async () => {
    await openAsk();
    window.getSelection()!.selectAllChildren(linkOf(FERRY)!);
    const selected = window.getSelection()!.toString();
    expect(selected).toContain(FERRY);
    await newVersion();
    await askedElsewhere();
    await pass(60_000);
    expect(window.getSelection()!.toString()).toBe(selected);
    expect(web.loads()).toBe(0);
    window.getSelection()!.removeAllRanges();
    await pass(load.WAITING_LOOK_MS * 2);
    expect(web.loads()).toBe(1);
  });

  it("the open account menu stays open as the list beside it draws itself again", async () => {
    const { AccountMenu } = await import("../../apps/ui/components/AccountMenu.js");
    const { V4AllMaps } = await import("../../apps/ui/components/v4/V4AllMaps.js");
    await open(<>
      <AccountMenu authenticated />
      <V4AllMaps catalog={messages("v4")} newDebateCatalog={messages("newDebate")} locale="en" privateCopyOn={false} />
    </>);
    const press = host.querySelector<HTMLElement>("[aria-haspopup=menu]")!;
    await act(async () => press.click());
    const menu = document.querySelector("[role=menu]")!;
    await askedElsewhere();
    expect(document.querySelector("[role=menu]")).toBe(menu);
    expect(press.getAttribute("aria-expanded")).toBe("true");
  });
});
