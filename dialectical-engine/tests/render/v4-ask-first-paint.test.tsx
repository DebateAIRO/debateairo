// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Flicker pass (Jan 2027): step 1's first paint keeps the room of its late parts, so nothing under them jumps as the page's reads
 * answer one after the other (the session, the plan, this choice, the other depth, "My questions", "Not started yet").
 *  - The server's word about the session (`sessionHint`, a cookie of the right shape or none) picks what the first paint holds: a
 *    stranger's promise line, Free notice, seed and sign-in line stand at once; for a signed-in person the Beta note's place and the
 *    share, time and meter's room are kept, unseen. Without the word the page holds what it always held.
 *  - A held part is its own boxes with nothing seen: hidden from screen readers, with no words in the page's text.
 *  - The question box is as tall as the words the page opens with, in the server's HTML (`field-sizing`; a count of lines for a browser
 *    without it), so a long question in the address never paints cut off and then pushes the page down.
 *  - "Not started yet" waits for the shelf's read, so it is never drawn first and then pushed down by "My questions".
 * The gate's session and the server are stood in; the hooks and the parts are the real ones.
 */
const gate = vi.hoisted(() => ({ session: "CHECKING" as "CHECKING" | "IN" | "OUT" }));
const server = vi.hoisted(() => ({
  room: (_query: Record<string, unknown>): Promise<unknown> => new Promise(() => undefined),
  index: (): Promise<unknown> => new Promise(() => undefined),
  saved: [] as unknown[]
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: string, refused: boolean) => ReactNode }) =>
  children(gate.session, gate.session === "OUT") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: async () => ({ id: "11111111-1111-4111-8111-111111111111" }),
  contractClient: {
    readAnswerIndex: () => server.index(),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    getAskRoom: (query: Record<string, unknown>) => server.room(query),
    listSavedQuestions: async () => ({ questions: structuredClone(server.saved) }),
    clarifyAsk: async () => ({ source: "NONE" })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const NEW_DEBATE = messages("newDebate");
const JUST_ANSWER = CATALOG["v4.ask.justAnswer"]!;
const NOTICE = "On the Free plan your question and its debate are public.";
const TRAM = "Should the city fund the tram line?";

/** A Plus room with a usual share and a time for each path count, as the share meter needs them. */
function roomOf(plan: "PLUS" | "FREE"): unknown {
  const typical = [1, 2, 3, 4, 5, 6, 7].map((paths) => ({ month_permille: 10 * paths, month_high_permille: 12 * paths, month_low_permille: 8 * paths,
    day_permille: 20 * paths, day_high_permille: 24 * paths, day_low_permille: 16 * paths, basis: "MEASURED" }));
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: plan,
    start_step: { lists: "ON", widths: { options: plan === "FREE" ? [3] : [3, 5, 7], default: plan === "FREE" ? 3 : 5, }, share_by_paths: [2, 4, 6, 8, 10, 12, 14],
      typical_share_by_paths: typical, ready_minutes_by_paths: [1, 2, 3, 4, 5, 6, 7].map((paths) => ({ low: paths, high: paths + 4 })) } };
}
const run = (n: number, question: string) => ({ run_ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, question_line: question, state: "RUNNING",
  terminal_reason: null, created_at_sequence: n, dug_on_public: false, dug_from: null });
const listOf = (runs: unknown[]) => ({ items: [], open_runs: runs, limit: 32, offset: 0, total: runs.length });
const never = (): Promise<unknown> => new Promise(() => undefined);

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  gate.session = "CHECKING";
  server.room = never;
  server.index = never;
  server.saved = [];
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}
const page = (hint?: "IN" | "OUT", question = "") => (
  <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")} locale="en"
    crisisCountryHint={null} initialQuestion={question} initialLevel="plain" {...(hint === undefined ? {} : { sessionHint: hint })} />
);
async function mount(hint?: "IN" | "OUT"): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(page(hint)));
  await settle();
  return host;
}
/** The gate's session read answers. */
async function sessionIs(session: "IN" | "OUT", hint?: "IN" | "OUT"): Promise<void> {
  gate.session = session;
  await act(async () => root!.render(page(hint)));
  await settle();
}
const unseen = (element: Element | null): boolean => element !== null
  && (element.closest('[aria-hidden="true"]') as HTMLElement | null)?.style.visibility === "hidden";
const held = (): Element[] => [...host!.querySelectorAll(".a4AskImpact .a4ImpactHeld")];
const nextButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!;
const justButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4AskJust")!;

describe("step 1's first paint, before the session read answers", () => {
  it("both buttons are drawn under their own words, greyed: they never start as Getting ready…", async () => {
    await mount();
    expect(nextButton().textContent).toBe("Next");
    expect(nextButton().disabled).toBe(true);
    expect(justButton().textContent).toBe(JUST_ANSWER);
    expect(justButton().disabled).toBe(true);
  });

  it("with no word from the server: the promise line's place is held as before, and no room is kept for a share nobody may get", async () => {
    await mount();
    expect(unseen(host!.querySelector(".a4AskPromise"))).toBe(true);
    expect(host!.querySelector(".a4BetaNote")).toBeNull();
    expect(host!.querySelector(".a4AskPublicNotice")).toBeNull();
    expect(held()).toHaveLength(0);
    expect(host!.querySelector(".ak-seed")).toBeNull();
  });

  it("the server saw no session: a stranger's promise line, Free notice, seed and sign-in line stand at once, and stay when the read says so", async () => {
    await mount("OUT");
    const promise = host!.querySelector(".a4AskPromise")!;
    expect(promise.getAttribute("aria-hidden")).toBeNull();
    expect((promise as HTMLElement).style.visibility).toBe("");
    const notice = host!.querySelector(".a4AskPublicNotice")!;
    expect(notice.textContent).toContain(NOTICE);
    expect(host!.querySelector(".ak-seed")).not.toBeNull();
    expect(host!.querySelector(".a4AskSignInFirst")).not.toBeNull();
    expect(host!.querySelector(".a4AskQuotaNote")).toBeNull();
    expect(host!.querySelector(".a4BetaNote")).toBeNull();
    expect(held()).toHaveLength(0);
    // Nothing is pressable yet: the links to sign in come with the session read's own answer.
    expect(nextButton().disabled).toBe(true);

    await sessionIs("OUT", "OUT");
    expect(host!.querySelector(".a4AskPromise")).toBe(promise);
    expect(host!.querySelector(".a4AskPublicNotice")).toBe(notice);
    expect(host!.querySelector(".ak-seed")).not.toBeNull();
    expect(host!.querySelector(".a4AskSignInFirst")).not.toBeNull();
    expect(host!.querySelector<HTMLAnchorElement>("a.a4StartBarNext")?.textContent).toBe("Next");
  });

  it("the server saw a session: the Beta note's place and the share, time and meter's room are kept, unseen and without words", async () => {
    await mount("IN");
    expect(host!.querySelector(".a4AskPromise")).toBeNull();
    const beta = host!.querySelector(".a4BetaNote");
    expect(unseen(beta)).toBe(true);
    expect(host!.querySelector(".a4AskPublicNotice")).toBeNull();
    // The share line, the time line and the fuller meter (the ring's room above it, the marks' row under it).
    expect(held().map((part) => part.className)).toEqual([
      "sm t2 m4PanelHint m4MoneyLine a4ImpactHeld", "sm t2 a4ImpactLine a4ImpactHeld", "a4Meter a4ImpactHeld"
    ]);
    for (const part of held()) expect(part.getAttribute("aria-hidden")).toBe("true");
    const meter = host!.querySelector(".a4AskImpact .a4Meter")!;
    expect(meter.getAttribute("data-ring")).toBe("mid");
    expect(meter.querySelector(".a4MeterMarks")).not.toBeNull();
    // The held lines' words are no text of the page (they are drawn from data-text, for their height alone).
    expect(host!.querySelector(".a4AskImpact")!.textContent).toBe("");
    expect(host!.querySelector(".a4AskImpact .a4MeterKey")!.getAttribute("data-text")).toContain(CATALOG["v4.meter.keyFill"]);
  });
});

describe("step 1 as its reads answer", () => {
  it("a returning person: the Beta note shows in the place held for it once the shelf is read, and the parts land in their room", async () => {
    const rooms: Array<(value: unknown) => void> = [];
    server.room = () => new Promise((answer) => { rooms.push(answer); });
    let answerIndex: (value: unknown) => void = () => undefined;
    server.index = () => new Promise((answer) => { answerIndex = answer; });
    await mount("IN");
    const beta = host!.querySelector(".a4BetaNote")!;
    await sessionIs("IN", "IN");
    // Signed in, nothing read yet: everything is still held where it will stand.
    expect(unseen(beta)).toBe(true);
    expect(held()).toHaveLength(3);
    // The reads answer one after the other (the plan, this choice under the plan's settings, the other depth).
    for (let round = 0; round < 4; round += 1) {
      await act(async () => { for (const answer of rooms.splice(0)) answer(roomOf("PLUS")); });
      await settle();
    }
    await act(async () => { answerIndex(listOf([run(20, TRAM)])); });
    await settle();
    expect(host!.querySelector(".a4BetaNote")).toBe(beta);
    expect(unseen(beta)).toBe(false);
    expect(host!.querySelector(".a4AskPromise")).toBeNull();
    expect(held()).toHaveLength(0);
    const impact = host!.querySelector(".a4AskImpact")!;
    expect(impact.textContent).toContain("Usually about");
    expect(impact.textContent).toContain("Usually ready in 5 to 9 minutes.");
    const meter = impact.querySelector(".a4Meter")!;
    expect(meter.classList.contains("a4ImpactHeld")).toBe(false);
    expect(meter.querySelector(".a4MeterRing")).not.toBeNull();
    expect(nextButton().textContent).toBe("Next");
  });

  it("the other depth still being read: the drawn meter keeps the ring's room and its part of the key", async () => {
    server.room = (query) => (query["depth"] === 2 ? never() : Promise.resolve(roomOf("PLUS")));
    server.index = async () => listOf([run(20, TRAM)]);
    gate.session = "IN";
    await mount("IN");
    const meter = host!.querySelector(".a4AskImpact .a4Meter")!;
    expect(meter.classList.contains("a4ImpactHeld")).toBe(false);
    expect(meter.querySelector(".a4MeterRing")).toBeNull();
    expect(meter.getAttribute("data-ring")).toBe("mid");
    const key = meter.querySelector(".a4MeterKey.a4MeterKeyRoom")!;
    expect(key.textContent).toBe("Solid: this choice. Faint: up to what it rarely goes past. Marks: 3, 5 and 7 paths.");
    expect(key.querySelector(".a4ImpactHeld")!.getAttribute("data-text")).toContain("Ring: Thorough instead.");
  });

  it("a Free person: the first read brings the plain meter itself (no marks, no ring), and no room is kept past it", async () => {
    server.room = async () => roomOf("FREE");
    server.index = async () => listOf([run(20, TRAM)]);
    gate.session = "IN";
    await mount("IN");
    expect(host!.querySelector(".a4AskPublicNotice")).not.toBeNull();
    expect(held()).toHaveLength(0);
    const meter = host!.querySelector(".a4AskImpact .a4Meter")!;
    expect(meter.getAttribute("data-ring")).toBeNull();
    expect(meter.querySelector(".a4MeterMarks")).toBeNull();
    expect(meter.querySelector(".a4MeterKeyRoom")).toBeNull();
  });

  it("a plan read that failed twice: no room is kept (nothing is coming), and the Free notice shows", async () => {
    server.room = () => Promise.reject(new Error("the read failed"));
    server.index = async () => listOf([run(20, TRAM)]);
    gate.session = "IN";
    await mount("IN");
    expect(held()).toHaveLength(0);
    expect(host!.querySelector(".a4AskPublicNotice")).not.toBeNull();
  });

  it("the server saw a session that has ended: the page falls back to a stranger's", async () => {
    await mount("IN");
    await sessionIs("OUT", "IN");
    expect(host!.querySelector(".a4BetaNote")).toBeNull();
    expect(unseen(host!.querySelector(".a4AskPromise"))).toBe(false);
    expect(host!.querySelector(".a4AskPromise")).not.toBeNull();
    expect(held()).toHaveLength(0);
    expect(host!.querySelector(".ak-seed")).not.toBeNull();
  });

  it("\"Not started yet\" waits for the shelf's read: it is never drawn first and then pushed down by \"My questions\"", async () => {
    server.room = async () => roomOf("PLUS");
    server.saved = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000011", question: "Should Bucharest build a second metro ring?", saved_at: "2026-10-20T09:00:00.000Z" }];
    let answerIndex: (value: unknown) => void = () => undefined;
    server.index = () => new Promise((answer) => { answerIndex = answer; });
    gate.session = "IN";
    await mount("IN");
    expect(host!.querySelector(".ak-side .a4Shelf")).toBeNull();
    expect(host!.querySelector(".a4NotStarted")).toBeNull();
    await act(async () => { answerIndex(listOf([run(20, TRAM)])); });
    await settle();
    const side = host!.querySelector(".ak-side")!;
    expect(side.querySelector(".a4Shelf")).not.toBeNull();
    expect(side.querySelector(".a4NotStarted")).not.toBeNull();
    expect([...side.children].map((child) => child.classList.contains("a4Shelf") ? "shelf" : child.classList.contains("a4NotStarted") ? "saved" : "other"))
      .toEqual(["shelf", "saved"]);
  });
});

describe("the question box's height for a question in the address", () => {
  const LONG = "Should a mid-sized city ban private cars from its centre, and how should it phase such a ban in? ".repeat(9).trim();
  const rowsSent = (question: string): number => {
    const sent = document.createElement("div");
    sent.innerHTML = renderToString(page(undefined, question));
    return sent.querySelector<HTMLTextAreaElement>("textarea.a4AskFieldGrow")!.rows;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("the server's HTML counts the lines of a long question for a browser without field-sizing, and never fewer than three", () => {
    expect(rowsSent("")).toBe(3);
    expect(rowsSent(TRAM)).toBe(3);
    expect(rowsSent(LONG)).toBe(Math.ceil(LONG.length / 72));
    expect(rowsSent("One\n\nTwo\nThree\nFour")).toBe(5);
  });

  async function mountLong(): Promise<HTMLTextAreaElement> {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(page(undefined, LONG)));
    await settle();
    return host.querySelector<HTMLTextAreaElement>("textarea.a4AskFieldGrow")!;
  }

  it("without field-sizing the script measures the words from three lines, so clearing them makes the box small again", async () => {
    vi.stubGlobal("CSS", { supports: () => false });
    const box = await mountLong();
    expect(box.rows).toBe(3);
    expect(box.style.height).not.toBe("");
  });

  it("with field-sizing the script sets no height: the stylesheet's stands from the first paint", async () => {
    vi.stubGlobal("CSS", { supports: (property: string, value: string) => property === "field-sizing" && value === "content" });
    expect((await mountLong()).style.height).toBe("");
  });
});

describe("the styles of a held part and of the box's foot", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");
  it("a held part takes its room and shows nothing; its words come from data-text, never read out", () => {
    expect(css).toContain(".a4ImpactHeld{visibility:hidden}");
    expect(css).toContain('.a4ImpactHeld[data-text]::before,.a4ImpactHeld [data-text]::before{content:attr(data-text);content:attr(data-text) / ""}');
    expect(css).toContain(".a4MeterKeyRoom{display:grid}");
  });
  it("the question box is as tall as its words without a script, never under three lines", () => {
    expect(css).toContain(".a4AskFieldGrow{field-sizing:content}");
    expect(css).toMatch(/\.ak-ta\{[^}]*min-height:132px/);
  });
  it("the reason line keeps its line in the box's foot when it says nothing, so the first typed letter does not shrink the box", () => {
    expect(css).toContain('.ak-boxFoot .a4AskWhy:empty::before{content:"\\200B"}');
  });
  it("the waiting band keeps the count's line in the phases that have no count", () => {
    expect(css).toContain('.a4StartBandStatus:not(:has(.a4StartBandCount))::after{content:"\\200B";display:block;font-size:.875rem;line-height:1.45}');
  });
});
