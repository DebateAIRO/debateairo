// @vitest-environment node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warmCrisisCheck, type AskRequest, type ContractClient } from "@debateai/contract";
import { CLARIFY_OUTCOME, CLARIFY_WHEN, beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { pathCount } from "../support/v4-path-picker-dom.js";

/*
 * How many times the question check is asked on each way the page itself takes to a Start, from Next to the accepted ask, and what each
 * check reads. The page is the real one and so is the server behind it (tests/support/before-start-server.ts), the ask's own route
 * included; the AIs, the database and the account's settings are stood in. Start reads an answer the question line does not hold, because
 * a request made by hand can carry one no check has read; the page writes a sentence for every answer into the line, so the same check is
 * asked no more often for it. Every text is made up.
 */
// As tests/render/v4-nothing-bought-twice.test.tsx: node's environment, with the browser stand-in put in place first.
await vi.hoisted(async () => {
  const [{ JSDOM }, { populateGlobal }] = await Promise.all([import("jsdom"), import("vitest/runtime")]);
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost:3000/debates", pretendToBeVisual: true });
  populateGlobal(globalThis, dom.window, { bindFunctions: true });
});
const site = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/debates", useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4QuotaPill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/components/v4/V4QuotaPill.js")>()), V4QuotaPill: () => null
}));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
// Start waits out its Undo window before the send; here the window is 0.
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const contractClient = new Proxy({}, { get: (_target, name) => (site.client as Record<string | symbol, unknown>)[name] });
  // The site's own wire builder over the same client.
  const { createDebate } = await import("../../apps/ui/lib/askApi.js");
  // Somebody is signed in, though this browser stand-in holds no cookie of the site's.
  return { ...(await importOriginal<typeof import("../../apps/ui/lib/api.js")>()), holdsNoSession: () => false, COOKIE_SESSION_MARKER: "cookie", contractClient,
    createDebate: (topic: never, config: never, token: never, _client: unknown, ...rest: never[]) => createDebate(topic, config, token, contractClient as never, ...rest) };
});

import { createContractClient } from "@debateai/contract";
import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const A = "Should the town build a second ferry pier before next summer?";
const B = "Should the town close its centre to cars at weekends?";
const ROOM = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 31,
  start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } };
const START = CATALOG["v4.start.start"]!;
const AGAIN = CATALOG["v4.read.pathsAgain"]!;
/** An answer the page writes into the box in the AI's own sentence, which does not hold the answer's words. */
const PLAN = "A complete plan";
const PLAN_SAID = "What I want to get is: a complete plan.";
const PLAN_BRIEF = "The plan names every step, in order.";
const PLAN_PAIR = `${CLARIFY_OUTCOME} ${PLAN}.`;

let server: BeforeStartServer;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function open(outcomeAssumed = false): Promise<void> {
  server = await beforeStartServer({ outcome: true, takesStart: true, outcomeAssumed });
  site.client = { ...createContractClient("http://server.test/", server.fetchAs(server.maria)), getAskRoom: async () => ROOM,
    readSession: async () => server.maria.authenticated.session,
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    getBillingUsage: async () => { throw new Error("404: billing off"); },
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }) } satisfies Partial<Record<keyof ContractClient, unknown>>;
  window.history.replaceState({ __NA: true }, "", "/debates");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={messages("billing")} locale="en"
      crisisCountryHint={null} initialQuestion="" initialLevel="plain" />
  ));
  await turn(20);
}
beforeEach(() => { window.innerWidth = 375; });
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await server.close();
});

async function turn(ms = 5): Promise<void> {
  await act(async () => { await new Promise((done) => setTimeout(done, ms)); });
}
/** Waits for the page or the server, at most five seconds. */
async function until(what: string, ready: () => boolean): Promise<void> {
  for (let round = 0; round < 1_000; round += 1) {
    if (ready()) return;
    await turn();
  }
  throw new Error(`waited too long for: ${what}`);
}
async function press(what: string, target: () => HTMLButtonElement | null | undefined): Promise<void> {
  await until(what, () => { const button = target(); return button !== null && button !== undefined && !button.disabled && button.getAttribute("aria-disabled") !== "true"; });
  await act(async () => { target()!.click(); });
  await turn();
}
const buttonNamed = (name: string, within: ParentNode = host!): HTMLButtonElement | undefined =>
  [...within.querySelectorAll("button")].find((one) => one.textContent?.trim() === name);
async function write(field: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await turn();
}
const stepOneBox = (): HTMLTextAreaElement | null => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea");
const stepTwoBox = (): string => host!.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")?.value ?? "";
const says = (text: string): boolean => (host!.textContent ?? "").includes(text);

/** Step 1's Next, with these words, until the clarifying questions are there. */
async function next(words?: string): Promise<void> {
  if (words !== undefined) await write(stepOneBox()!, words);
  await press("Next", () => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext"));
  await until("the questions", () => says(CLARIFY_WHEN));
}
const tick = (answer: string): Promise<void> => press(answer, () => buttonNamed(answer));
async function typeOther(question: string, words: string): Promise<void> {
  const block = [...host!.querySelectorAll<HTMLElement>('.a4AskBlock[role="group"]')].find((one) => one.querySelector(".a4AskLabel")?.textContent === question)!;
  await press("Other…", () => buttonNamed("Other…", block));
  await write(block.querySelector<HTMLInputElement>(".a4AskInline input")!, words);
}
async function showPaths(): Promise<void> {
  await press("Show me the paths", () => host!.querySelector<HTMLButtonElement>(".a4ReadShowPathsBtn"));
  await until("the paths", () => pathCount() === 5);
}
async function writeAgain(): Promise<void> {
  const merged = server.asked("MERGE");
  await press(AGAIN, () => buttonNamed(AGAIN));
  await until("the new paths", () => server.asked("MERGE") === merged + 1 && buttonNamed(AGAIN) === undefined && pathCount() === 5);
}
async function back(): Promise<void> {
  await act(async () => { window.history.back(); });
  await until("step 1", () => stepOneBox() !== null);
}
/** Start, and the ask the server accepted. */
async function start(): Promise<AskRequest> {
  await press("Start", () => buttonNamed(START));
  await until("the accepted ask", () => server.started.length === 1);
  await turn(50);
  expect(server.started).toHaveLength(1);
  return server.started[0]!;
}

/** Step 2's "Just answer it": the AIs write the paths, and the ask goes by itself. */
async function justAnswerOnStepTwo(): Promise<AskRequest> {
  await press("Just answer it", () => host!.querySelector<HTMLButtonElement>(".a4StartBarJust"));
  await until("the accepted ask", () => server.started.length === 1);
  await turn(50);
  return server.started[0]!;
}
/** What the check read, one line per call, for the texts of a run whose own words are asserted elsewhere. */
const reads = (words: string): number => server.checked.filter((text) => text.includes(words)).length;

describe("the page's own ways to a Start ask for the question check as often as before", () => {
  it("\"Show me the paths\", then Start, with nothing answered: one check, Next's", async () => {
    await open();
    await next(A);
    await showPaths();
    const ask = await start();
    expect(ask.question_line).toBe(A);
    expect(ask.start_paths?.paths).toHaveLength(5);
    expect(server.checked).toEqual([A]);
  });

  it("no path could be written, then Start: one check, Next's, and the ask carries that check alone", async () => {
    await open();
    server.outOfReach.add("LIST");
    await next(A);
    await press("Show me the paths", () => host!.querySelector<HTMLButtonElement>(".a4ReadShowPathsBtn"));
    const ask = await start();
    expect(ask.start_check).toBeDefined();
    expect(ask.start_paths).toBeUndefined();
    expect(server.checked).toEqual([A]);
  });

  it("the answer assumed for the person: Next's check, the paths' own of the assumed words, and Start's of the same words", async () => {
    await open(true);
    await next(A);
    await showPaths();
    const ask = await start();
    expect(ask.question_line).toBe(A);
    expect(ask.purpose_lines?.answers).toMatchObject([{ answer: PLAN, assumed: true }]);
    expect(server.checked).toHaveLength(3);
    expect(server.checked.at(-1)).toBe(`${PLAN_PAIR}\n${PLAN_BRIEF}`);
  });

  it("an answer said in the AI's own sentence: Next's check, the paths' own, and Start's of the changed line, which reads the answer's words too", async () => {
    await open();
    await next(A);
    await tick(PLAN);
    expect(stepTwoBox()).toBe(`${A}\n\n${PLAN_SAID}`);
    await showPaths();
    const ask = await start();
    expect(ask.question_line).toBe(`${A}\n\n${PLAN_SAID}`);
    expect(ask.purpose_lines?.answers).toMatchObject([{ answer: PLAN, result: true, brief: PLAN_BRIEF }]);
    expect(server.checked).toHaveLength(3);
    expect(server.checked[0]).toBe(A);
    expect(server.checked[2]).toBe(`${A}\n\n${PLAN_SAID}\n\n${PLAN_PAIR}\n\n${PLAN_BRIEF}`);
  });

  it("an answer said in its own words: the same three checks, and Start's reads the changed line alone", async () => {
    await open();
    await next(A);
    await tick("Up to 2050");
    await showPaths();
    await start();
    expect(server.checked).toHaveLength(3);
    expect(server.checked[2]).toBe(`${A}\n\n${CLARIFY_WHEN} Up to 2050.`);
  });

  it("a typed \"Other…\": the same three checks, and Start's reads the changed line alone", async () => {
    await open();
    await next(A);
    await typeOther(CLARIFY_OUTCOME, "A list of what to ask the council");
    await showPaths();
    await start();
    expect(server.checked).toHaveLength(3);
    expect(server.checked[2]).toBe(`${A}\n\n${CLARIFY_OUTCOME} A list of what to ask the council.`);
  });

  it("\"Just answer it\" on step 1: one check, of the whole ask", async () => {
    await open();
    await write(stepOneBox()!, A);
    await press("Just answer it", () => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4AskJust"));
    await until("the accepted ask", () => server.started.length === 1);
    await turn(50);
    expect(server.started[0]!.start_check).toBeUndefined();
    expect(server.checked).toHaveLength(1);
    expect(server.checked[0]).toContain(A);
  });

  it("\"Just answer it\" on step 2, with nothing answered: one check, Next's", async () => {
    await open();
    await next(A);
    const ask = await justAnswerOnStepTwo();
    expect(ask.start_paths?.chosen_by).toBe("AIS");
    expect(server.checked).toEqual([A]);
  });

  it("the paths, an answer, \"Write the paths again\", then Start: Next's check, the new paths' own and Start's", async () => {
    await open();
    await next(A);
    await showPaths();
    await tick(PLAN);
    await writeAgain();
    await start();
    expect(server.checked).toHaveLength(3);
    expect(reads(PLAN_SAID)).toBe(2);
  });

  it("Back and Next again with the same words, then Start: one check", async () => {
    await open();
    await next(A);
    await back();
    await next();
    await showPaths();
    await start();
    expect(server.checked).toEqual([A]);
  });

  it("an answer, Back and Next again with the same words, then Start: Next's check once, the paths' own and Start's", async () => {
    await open();
    await next(A);
    await tick(PLAN);
    await back();
    await next();
    await showPaths();
    const ask = await start();
    expect(ask.purpose_lines?.answers).toMatchObject([{ answer: PLAN }]);
    expect(server.checked).toHaveLength(3);
    expect(server.checked.filter((text) => text === A)).toHaveLength(1);
  });

  it("an answer, Back, other words and Next, then Start: each reading's check, the paths' own, and one of the line with the answer carried over", async () => {
    await open();
    await next(A);
    await tick(PLAN);
    await back();
    await next(B);
    await until("the answer in the box again", () => stepTwoBox().includes(PLAN_SAID));
    await showPaths();
    const ask = await start();
    expect(ask.question_line).toBe(`${B}\n\n${PLAN_SAID}`);
    expect(ask.purpose_lines?.answers).toMatchObject([{ answer: PLAN }]);
    expect(server.checked).toHaveLength(4);
    expect(server.checked.slice(0, 2)).toEqual([A, B]);
  });
});
