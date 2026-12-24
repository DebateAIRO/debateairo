// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";

/*
 * The ask page beside a question being typed: "My questions" and "Not started yet" follow what happens elsewhere, the box is never touched,
 * and the lists leave with their person's session while the words stay. The page, its gate and the line are the real ones.
 */
const ROOM = vi.hoisted(() => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 31,
  start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }));
const api = vi.hoisted(() => ({
  runs: [] as unknown[],
  saved: [] as unknown[],
  session: null as unknown as () => Promise<unknown>,
  reads: [] as string[],
  loads: 0
}));
const client = vi.hoisted(() => {
  const read = (name: string, answer: () => Promise<unknown>) => () => { api.reads.push(name); return answer(); };
  return {
    readSession: read("session", () => api.session()),
    getLegalStatus: async () => ({ must_accept: [] }),
    readAnswerIndex: read("list", async () => ({ items: [], open_runs: structuredClone(api.runs), limit: 32, offset: 0, total: api.runs.length })),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    listSavedQuestions: read("saved", async () => ({ questions: structuredClone(api.saved) })),
    readAskRoom: async () => ROOM,
    clarifyAsk: async () => ({ source: "NONE" })
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/debates" }));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationHref: () => "/", ageConfirmationRequired: async () => false }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: ({ session }: { session?: string }) => <header data-session={session} /> }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", freePublicNotice: false, room: ROOM, submitting: false, dialogs: null, submit: vi.fn(), refreshRoom: async () => ROOM,
    ensureConsent: async () => true, flagsCrisis: () => false, offerCrisisHelp: () => false, readsAsCrisisNow: () => false })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => namesWho(() => client.readSession()) }));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: async () => { api.loads += 1; } }));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const TRAM = "Should the city fund the tram line?";
const FERRY = "Should our town build a second ferry pier?";
const TYPED = "Should the harbour be dredged?";
const run = (n: number, question: string) => ({ run_ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, question_line: question, state: "RUNNING",
  terminal_reason: null, created_at_sequence: n, dug_on_public: false, dug_from: null });

let line: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let cookie = "";
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await pass(0); };
const box = (): HTMLTextAreaElement => host.querySelector("textarea")!;
const shelf = (): string => host.querySelector(".ak-side")?.textContent ?? "";
const session = (): string | null => host.querySelector("header")?.getAttribute("data-session") ?? null;
async function changed(): Promise<void> {
  line.change("LIST");
  await flush();
}
async function type(text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const signIn = (letter: string, who: string): void => {
  cookie = `__Host-debateai-csrf=${letter.repeat(43)}`;
  api.session = async () => ({ asker_id: who });
};
const signOutElsewhere = (): void => {
  cookie = "";
  api.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
};
const anotherTabSays = async (): Promise<void> => { await act(async () => announceSessionChange()); await flush(); };

beforeEach(async () => {
  vi.useFakeTimers();
  line = new LiveLineStandIn();
  signIn("a", "ana");
  api.runs = [run(20, FERRY)];
  api.saved = [];
  api.loads = 0;
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== ""), () => api.session()));
  loadedAt("/debates");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={{}}
    locale="en" crisisCountryHint={null} initialQuestion="" initialLevel="plain" />));
  await flush();
  await pass(SETTLE_MS);
  await flush();
  api.reads = [];
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(line.openLines).toBe(0);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the ask page's lists", () => {
  it("a question asked, and one kept, on another device are there by themselves; the words being typed, their box and the cursor stay", async () => {
    expect(shelf()).toContain(FERRY);
    await type(TYPED);
    const field = box();
    field.focus();
    field.setSelectionRange(3, 3);
    api.runs = [run(30, TRAM), run(20, FERRY)];
    api.saved = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000001", question: "Should our library open on Sundays?", saved_at: "2026-10-20T09:00:00.000Z" }];
    await changed();
    expect(shelf()).toContain(TRAM);
    expect(shelf()).toContain("Should our library open on Sundays?");
    expect(box()).toBe(field);
    expect([field.value, field.selectionStart]).toEqual([TYPED, 3]);
    expect(document.activeElement).toBe(field);
    expect(line.asked.filter((one) => !one.once)).toHaveLength(1);
    api.runs = [run(30, TRAM)];
    await pass(TELL_GAP_MS);
    await changed();
    expect(shelf()).not.toContain(FERRY);
  });

  it("signed out in another tab: the lists go at once, the typed words stay, nothing more is read; signed in once more, the lists are back", async () => {
    await type(TYPED);
    signOutElsewhere();
    await anotherTabSays();
    expect(session()).toBe("OUT");
    expect(host.textContent).not.toContain(FERRY);
    expect(box().value).toBe(TYPED);
    api.reads = [];
    await changed();
    await pass(300_000);
    expect(api.reads).toEqual([]);
    api.runs = [run(30, TRAM)];
    signIn("b", "ana");
    await anotherTabSays();
    expect(session()).toBe("IN");
    expect(shelf()).toContain(TRAM);
    expect(box().value).toBe(TYPED);
  });

  it("the session ended and no tab says so: the line hears it, the lists go, the typed words stay", async () => {
    await type(TYPED);
    signIn("y", "ana");
    await anotherTabSays();
    let over = false;
    vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== "" && !over), () => api.session()));
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(shelf()).toContain(FERRY);
    over = true;
    api.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(session()).toBe("OUT");
    expect(host.textContent).not.toContain(FERRY);
    expect(box().value).toBe(TYPED);
  });

  it("put away by the browser and taken out again: the lists start from a read, the typed words are still there", async () => {
    api.saved = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000001", question: "Should our library open on Sundays?", saved_at: "2026-10-20T09:00:00.000Z" }];
    await changed();
    expect(shelf()).toContain("Should our library open on Sundays?");
    await type(TYPED);
    const keeps = (kind: string): void => { act(() => { window.dispatchEvent(Object.assign(new Event(kind), { persisted: true })); }); };
    keeps("pagehide");
    expect(host.textContent).not.toContain(FERRY);
    expect(host.textContent).not.toContain("Should our library open on Sundays?");
    api.runs = [run(30, TRAM)];
    api.saved = [];
    keeps("pageshow");
    expect(host.textContent).not.toContain(FERRY);
    expect(host.textContent).not.toContain("Should our library open on Sundays?");
    await flush();
    expect(shelf()).toContain(TRAM);
    expect(host.textContent).not.toContain(FERRY);
    expect(host.textContent).not.toContain("Should our library open on Sundays?");
    expect(box().value).toBe(TYPED);
  });

  it("the server takes long to say whose a new session is: the lists step off, the box and its words stay, and the lists are back with the answer", async () => {
    api.saved = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000001", question: "Should our library open on Sundays?", saved_at: "2026-10-20T09:00:00.000Z" }];
    await changed();
    await type(TYPED);
    const field = box();
    signIn("b", "ana");
    let answer: () => void = () => undefined;
    api.session = () => new Promise((done) => { answer = () => done({ asker_id: "ana" }); });
    await anotherTabSays();
    expect(shelf()).toContain(FERRY);
    await pass(SESSION_ANSWER_LATE_MS);
    for (const words of [FERRY, "Should our library open on Sundays?"]) expect(host.textContent).not.toContain(words);
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    await act(async () => answer());
    await flush();
    expect(shelf()).toContain(FERRY);
    expect(shelf()).toContain("Should our library open on Sundays?");
    expect(box()).toBe(field);
  });

  it("somebody else signed in: nothing of the last person is left, their words neither", async () => {
    await type(TYPED);
    signIn("b", "bogdan");
    await anotherTabSays();
    expect(host.textContent).not.toContain(FERRY);
    expect(host.querySelector("textarea")).toBeNull();
    expect(api.loads).toBe(1);
  });
});
