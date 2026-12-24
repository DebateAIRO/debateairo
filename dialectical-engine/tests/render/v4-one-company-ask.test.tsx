// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The ask page when only one company's AIs can be reached: the API holds the Start with 409 ASK_ONE_COMPANY_NOTICE_REQUIRED (nothing
 * started, nothing used), the page shows the notice where a refusal would stand, and nothing else. "Start with one company" sends the
 * very same ask again, its only difference the notice's sign; "Wait for the others" sends it with that
 * choice instead, to wait. The page, its hooks and the real consent and crisis checks are the real ones; the server is stood in (as in
 * kbd-r2-w2v4a-press.test.tsx). Made-up texts only.
 */
const server = vi.hoisted(() => ({
  roomAnswer: (_read: number): Promise<unknown> => Promise.resolve(null),
  roomReads: 0,
  clarifyAnswer: (_line: string): Promise<unknown> => Promise.resolve({ source: "NONE" }),
  createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "11111111-1111-4111-8111-111111111111" }))
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: string) => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: (...args: unknown[]) => server.createDebate(...args),
  contractClient: {
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    getAskRoom: async () => {
      server.roomReads += 1;
      return server.roomAnswer(server.roomReads);
    },
    readSensitiveDataConsent: async () => ({ status: "given" }),
    giveSensitiveDataConsent: async () => ({ status: "given" }),
    clarifyAsk: async (input: { question_line: string }) => server.clarifyAnswer(input.question_line),
    startPathLists: (_input: unknown, _onEvent: unknown, signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
    })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const HOME = messages("home");
const NEW_DEBATE = messages("newDebate");
const BILLING = messages("billing");

const QUESTION = "Should Harbour Town light the pier at night?";
const AI = { source: "AI", questions: [{ text: "Which months?", answers: ["Winter", "All year"] }] };
// No start step on this site, so Start sends the ask itself (as v4-question-check-refusal.test.tsx has it).
const room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 7 };
const HELD = () => new ContractHttpError("UNPROCESSABLE", 409, "ASK_ONE_COMPANY_NOTICE_REQUIRED", "ASK_ONE_COMPANY_NOTICE_REQUIRED");

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  server.roomAnswer = () => Promise.resolve(room);
  server.roomReads = 0;
  server.clarifyAnswer = () => Promise.resolve(AI);
  server.createDebate.mockReset();
  server.createDebate.mockImplementation(async () => ({ id: "11111111-1111-4111-8111-111111111111" }));
  router.push.mockReset();
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}
async function mount(): Promise<HTMLDivElement> {
  host = document.createElement("div");
  host.id = "main-content";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={BILLING} locale="en"
      crisisCountryHint={null} initialQuestion={QUESTION} initialLevel="plain" />
  ));
  await settle();
  return host;
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click(); });
  await settle();
}
/** After a press, its Undo window (0 here) runs out and what it sends settles. */
async function sent(): Promise<void> {
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await settle();
}
const notice = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-one-company-notice='ask']");
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const justButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4AskJust")!;
const onStepTwo = (): boolean => host!.querySelector(".a4AskReadTitle") !== null;

async function heldAtStart(): Promise<void> {
  server.createDebate.mockRejectedValueOnce(HELD());
  await mount();
  await click(host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!);
  expect(onStepTwo()).toBe(true);
  await click(startButton());
  await sent();
}

describe("the notice at Start", () => {
  it("shows the notice above the buttons, with its two buttons and no other line; nothing else was sent", async () => {
    await heldAtStart();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(notice()).not.toBeNull();
    expect(notice()!.querySelector("[role='alert']")!.textContent).toBe(`${CATALOG["v4.oneCompany.ask.title"]}${CATALOG["v4.oneCompany.ask.body"]}`);
    // A first ask with no path list (no start step here: the ask carries no chosen paths) keeps the body that names the quota.
    expect(((server.createDebate.mock.calls[0] as unknown[])[8] as Record<string, unknown> | undefined)?.startPaths).toBeUndefined();
    expect(notice()!.querySelector("[data-one-company-start]")!.textContent).toBe(CATALOG["v4.oneCompany.ask.start"]);
    expect(notice()!.querySelector("[data-one-company-wait]")!.textContent).toBe(CATALOG["v4.oneCompany.ask.wait"]);
    // Nothing started and nothing was used: the notice says it, and no refusal line says anything else.
    expect(host!.querySelector(".a4AskRefusal")).toBeNull();
    expect(host!.textContent).not.toContain(CATALOG["v4.ask.failed"]);
    expect(onStepTwo()).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("\"Start with one company\" sends the same ask again: every argument as it was, the notice's sign added to its lane", async () => {
    await heldAtStart();
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    const [first, second] = server.createDebate.mock.calls as unknown[][];
    expect(second!.length).toBeGreaterThanOrEqual(8);
    // The question, the very same settings object (its date included), the token, the language and the place lines.
    for (const at of [0, 1, 2, 3, 4, 5, 6]) expect(second![at], `argument ${String(at)}`).toBe(first![at]);
    expect(second![7]).toEqual({ ...(first![7] as object | undefined), oneCompanyNotice: true });
    expect(second![8]).toEqual(first![8]);
    expect(notice()).toBeNull();
    // Started: the map's page.
    expect(router.push).toHaveBeenCalledWith("/debates/11111111-1111-4111-8111-111111111111");
  });

  it("\"Wait for the others\" sends the same ask again, to wait: only that choice is added to its lane, and the debate's page opens", async () => {
    await heldAtStart();
    server.createDebate.mockResolvedValueOnce({ id: "11111111-1111-4111-8111-111111111111", waits_for_ais: "ONE_COMPANY" });
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-wait]")!);
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    const [first, second] = server.createDebate.mock.calls as unknown[][];
    for (const at of [0, 1, 2, 3, 4, 5, 6]) expect(second![at], `argument ${String(at)}`).toBe(first![at]);
    expect(second![7]).toEqual({ ...(first![7] as object | undefined), waitForOthers: true });
    expect(second![8]).toEqual(first![8]);
    expect(notice()).toBeNull();
    expect(router.push).toHaveBeenCalledWith("/debates/11111111-1111-4111-8111-111111111111");
  });

  it("\"Wait for the others\" keeps its choice in the one retry after a settings change", async () => {
    await heldAtStart();
    server.roomAnswer = () => Promise.resolve({ ...room, settings_version: 8 });
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 409, "ASK_SETTINGS_CHANGED", "ASK_SETTINGS_CHANGED"));
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-wait]")!);
    expect((server.createDebate.mock.calls[2] as unknown[])[7]).toEqual({ waitForOthers: true });
  });

  it("as many as may wait already do: the person is told how many, and the step stays with its question", async () => {
    await heldAtStart();
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 422, "ASK_WAITING_LIMIT", "ASK_WAITING_LIMIT"));
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-wait]")!);
    expect(notice()).toBeNull();
    expect(host!.querySelector(".a4AskRefusal")!.textContent)
      .toBe("5 of your debates and digs are already waiting. You can add another when one of them starts.");
    expect(host!.textContent).toContain(QUESTION);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("a new press clears the notice; held again, it shows again", async () => {
    await heldAtStart();
    server.createDebate.mockRejectedValueOnce(HELD());
    await click(startButton());
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(notice()).not.toBeNull();
    // The second ask was a new press, so it carried no sign.
    expect((server.createDebate.mock.calls[1] as unknown[])[7]).toBeUndefined();
  });

  it("held again after the sign was sent: the plain line that nothing started, never a second notice; focus back on Start", async () => {
    await heldAtStart();
    server.createDebate.mockRejectedValueOnce(HELD());
    const start = notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!;
    start.focus();
    await click(start);
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(notice()).toBeNull();
    expect(host!.querySelector(".a4AskRefusal")!.textContent).toBe(CATALOG["v4.ask.failed"]);
    expect(document.activeElement).toBe(startButton());
  });

  it("held then for the notice that the debate is public (a paid plan that ended): nothing starts, and the keyboard is on that notice", async () => {
    await heldAtStart();
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "FREE_PUBLIC_NOTICE_REQUIRED", "FREE_PUBLIC_NOTICE_REQUIRED"));
    const start = notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!;
    start.focus();
    await click(start);
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(notice()).toBeNull();
    const free = host!.querySelector(".a4StartBar .a4AskPublicNotice");
    expect(free).not.toBeNull();
    expect(document.activeElement).toBe(free);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("the re-send failing on the way (no answer): the plain line, focus back on Start", async () => {
    await heldAtStart();
    server.createDebate.mockRejectedValueOnce(new Error("offline"));
    const start = notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!;
    start.focus();
    await click(start);
    await sent();
    expect(notice()).toBeNull();
    expect(host!.querySelector(".a4AskRefusal")).not.toBeNull();
    expect(document.activeElement).toBe(startButton());
  });

  it("any change after the notice drops it with the held ask: an edited question, Back; nothing is sent", async () => {
    const editors: ReadonlyArray<readonly [string, () => Promise<void>]> = [
      ["the question edited", async () => {
        const box = host!.querySelector<HTMLTextAreaElement>("textarea")!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, `${box.value} In winter.`);
          box.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await settle();
      }],
      ["Back to step 1", async () => {
        // The page's own Back goes back in the history, and the page hears popstate (as tests/render/v4-ask-back.test.tsx presses it).
        await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskBack")!.click(); });
        await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
        await settle();
        expect(onStepTwo()).toBe(false);
      }]
    ];
    for (const [name, edit] of editors) {
      await act(async () => root?.unmount());
      host?.remove();
      server.createDebate.mockReset();
      server.createDebate.mockImplementation(async () => ({ id: "11111111-1111-4111-8111-111111111111" }));
      await heldAtStart();
      expect(notice(), name).not.toBeNull();
      await edit();
      expect(notice(), name).toBeNull();
      expect(server.createDebate, name).toHaveBeenCalledTimes(1);
      expect(router.push, name).not.toHaveBeenCalled();
    }
  });

  it("a later automatic pass of the same press keeps the sign: the one retry after a settings change carries it, with its new settings", async () => {
    await heldAtStart();
    server.roomAnswer = () => Promise.resolve({ ...room, settings_version: 8 });
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 409, "ASK_SETTINGS_CHANGED", "ASK_SETTINGS_CHANGED"));
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    expect(server.createDebate).toHaveBeenCalledTimes(3);
    const [first, second, third] = server.createDebate.mock.calls as unknown[][];
    // The held ask went first, exactly as it was sent; the retry was built again for the new version, and still carries the sign.
    expect(second![1]).toBe(first![1]);
    expect(third![1]).not.toBe(first![1]);
    expect(third![0]).toBe(first![0]);
    expect(third![7]).toMatchObject({ oneCompanyNotice: true });
    expect(router.push).toHaveBeenCalledWith("/debates/11111111-1111-4111-8111-111111111111");
  });

  it("step 1's \"Just answer it\": the notice shows on step 1, and its Start sends the same ask with the sign", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    await mount();
    await click(justButton());
    await sent();
    expect(onStepTwo()).toBe(false);
    expect(notice()).not.toBeNull();
    // No reading ran for this ask (it carries no check and no paths): the first ask's body, which says nothing was used from the quota.
    const handed = (server.createDebate.mock.calls[0] as unknown[])[8] as Record<string, unknown> | undefined;
    expect(handed?.startCheck).toBeUndefined();
    expect(handed?.startPaths).toBeUndefined();
    expect(notice()!.querySelector("[role='alert']")!.textContent).toBe(`${CATALOG["v4.oneCompany.ask.title"]}${CATALOG["v4.oneCompany.ask.body"]}`);
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    const [first, second] = server.createDebate.mock.calls as unknown[][];
    for (const at of [0, 1, 2]) expect(second![at]).toBe(first![at]);
    expect(second![7]).toEqual({ ...(first![7] as object | undefined), oneCompanyNotice: true });
  });
});
