// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, QUESTION_NOT_STARTED, type AskParent, type QuestionNotStarted } from "@debateai/contract";

/*
 * R22's first debate on the test site (2026-11-02): the question check answered 503 QUESTION_CHECK_UNAVAILABLE and the V4 page said "The coordinator
 * could not be reached, so the outcome is unknown." The check's answers are /new's (sf-s04-new-debate-refusal): its subject's screen, or the retry screen.
 * A dig's text is AI-written around a question that already passed, so a dig gets a plain sentence instead of a pop-up (ASK-4, as the crisis gate).
 * The hook and the refusal screens are the real ones; only the server and the other pop-ups are stood in.
 */
const server = vi.hoisted(() => ({
  createDebate: vi.fn(async (..._args: unknown[]): Promise<{ id: string }> => ({ id: "unused" })),
  room: null as null | Record<string, unknown>,
  languageAnswer: "KEEP" as "KEEP" | "USE",
  offers: 0,
  // Intent first (Task 7): the check stream at Next: by default it never answers (no case here reads it but the one at Next).
  check: (_input: unknown, _onEvent: (event: unknown) => void): Promise<void> => new Promise<void>(() => undefined),
  // The lists stream, asked by "Show me the paths": no case here asks it.
  lists: (_input: unknown, _onEvent: (event: unknown) => void): Promise<void> => new Promise<void>(() => undefined)
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The ask page learns the session beside the page (ask-d1 D): a signed-in person here.
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
// V4 start step, Task 70b: no notice shows, so it never says one question already waits (sentence D).
vi.mock("@/components/billing/RoomNotice", () => ({ RoomNotice: () => null, alreadyWaitingShown: () => false }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/components/QuestionLanguageChoice", () => ({
  useQuestionLanguageChoice: () => ({ ensureChoice: async () => { server.offers += 1; return server.languageAnswer; }, dialog: null })
}));
// Start waits out its Undo window before the send; here the window is 0 and `sent` lets its timer run.
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: (...args: unknown[]) => server.createDebate(...args),
  contractClient: {
    readAnswerIndex: async () => ({ items: [], open_runs: [] }),
    getAskRoom: async () => server.room,
    clarifyAsk: async () => ({ source: "NONE" }),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    startPathCheck: (input: unknown, onEvent: (event: unknown) => void) => server.check(input, onEvent),
    startPathLists: (input: unknown, onEvent: (event: unknown) => void) => server.lists(input, onEvent),
    startPathMerge: () => new Promise(() => undefined)
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import type { V4StartHandOver } from "../../apps/ui/lib/v4/types.js";
import { useV4Ask, type V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { QuestionLanguageChoiceNeededError } from "../../apps/ui/lib/v3/requestFailure.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const HOME = messages("home");
const NEW_DEBATE = messages("newDebate");
const UNREACHABLE = "The coordinator could not be reached";
const unavailable = () => new ContractHttpError("SERVER_FAILURE", 503, "QUESTION_CHECK_UNAVAILABLE", "QUESTION_CHECK_UNAVAILABLE");
const notStarted = (refusal: QuestionNotStarted) =>
  new ContractHttpError("UNPROCESSABLE", 422, QUESTION_NOT_STARTED, QUESTION_NOT_STARTED, null, null, null, refusal);

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  server.createDebate.mockReset(); router.push.mockReset();
  server.room = null; server.languageAnswer = "KEEP"; server.offers = 0;
  server.check = () => new Promise<void>(() => undefined);
  server.lists = () => new Promise<void>(() => undefined);
  // A page here never starts from the words another case left in this tab's history.
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render(node: ReactNode): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return host;
}
const button = (name: string): HTMLButtonElement => [...host!.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(name))!;
const click = async (target: HTMLElement): Promise<void> => {
  await act(async () => { target.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
};
const flush = async (): Promise<void> => {
  for (let round = 0; round < 4; round += 1) await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
};
/** V4 start step, Task 76b: after a press of Start, its Undo window (0 here) runs out and the ask is sent and answered. */
async function sent(): Promise<void> {
  await flush();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await flush();
}
/**
 * A room read that answers, on a site with no plans. Task 76b (read-f3): with no plan read at all, a press reads the room
 * once more and sends nothing while it stays unknown, so these cases name the room.
 */
const NO_PLANS = Object.freeze({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: null });

/** The owner's path on 2 Nov: a question, Continue, then Start on "How we read your question", which the server refuses. */
async function startRefusedWith(error: unknown): Promise<HTMLDivElement> {
  server.createDebate.mockRejectedValue(error);
  server.room = NO_PLANS;
  const page = await render(<V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")}
    locale="en" crisisCountryHint={null} initialQuestion="Should the city fund the tram line?" initialLevel="plain" />);
  await click(button(CATALOG["v4.ask.continue"]!));
  // V4 start step, Task 76: step 2's Start is the start bar's "Start investigating" (no start step here, so it works at once).
  await click(button(CATALOG["v4.start.start"]!));
  await sent();
  expect(server.createDebate).toHaveBeenCalledTimes(1);
  return page;
}

describe("the V4 ask page shows the question check's own answers", () => {
  it("a check that cannot run now opens the retry screen, never 'the coordinator could not be reached'", async () => {
    const page = await startRefusedWith(unavailable());
    expect(page.querySelector('[data-dialog="question-refusal"] [data-part="try-again"]')?.textContent).toBe(HOME["home.questionRefusal.unavailable"]);
    expect(page.textContent).not.toContain(UNREACHABLE);
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "DRUGS", screen: "REFUSE", emergencyNumber: false },
    { kind: "SUICIDE_AND_ASSISTED_DYING", screen: "SENSITIVE", emergencyNumber: false }
  ] as const)("a question the check does not start (%j) opens its subject's screen", async (refusal) => {
    const page = await startRefusedWith(notStarted(refusal));
    expect(page.querySelector('[data-dialog="question-refusal"]')).not.toBeNull();
    expect(page.querySelector('[data-part="try-again"]')).toBeNull();
    expect(page.textContent).not.toContain(UNREACHABLE);
    expect(router.push).not.toHaveBeenCalled();
  });

  // Details that could identify a person in a question that will be public: the refusal screen says it in its own lines (what was
  // found, that the debate would be public for good, that nothing was used, then what to do), with the automatic check, the Terms
  // rule and the complaint address as every refusal; the question stays, and Start sends again after an edit.
  it("details that could identify a person: its own lines, the question kept, and Start works again after an edit", async () => {
    const page = await startRefusedWith(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false }));
    const dialog = page.querySelector('[data-dialog="question-refusal"]')!;
    expect([...dialog.querySelectorAll('[data-part="found"]')].map((line) => line.textContent)).toEqual([CATALOG["v4.ask.personalDetails.found"],
      CATALOG["v4.ask.personalDetails.public"], CATALOG["v4.ask.personalDetails.nothingUsed"]]);
    expect(dialog.querySelector('[data-part="what-to-do"]')?.textContent).toBe(CATALOG["v4.ask.personalDetails.takeOut"]);
    expect(CATALOG["v4.ask.personalDetails.takeOut"]).toBe("Take those details out of what you wrote, then start again.");
    for (const part of ["automatic", "rule", "complain"]) expect(dialog.querySelector(`[data-part="${part}"]`), part).not.toBeNull();
    // No wording was offered: none is shown.
    expect(dialog.querySelector('[data-part="alternative"]')).toBeNull();
    expect(dialog.querySelector('[data-part="help-numbers"]')).toBeNull();
    expect(page.textContent).not.toContain(UNREACHABLE);
    await click(page.querySelector<HTMLButtonElement>('[data-part="back"]')!);
    expect(page.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    const box = page.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")!;
    expect(box.value).toContain("Should the city fund the tram line?");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Should the city fund the tram line for everyone?");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    server.createDebate.mockReset();
    server.createDebate.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" });
    await click(button(CATALOG["v4.start.start"]!));
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![0]).toBe("Should the city fund the tram line for everyone?");
    // The started question's entry stays in this tab's history; the next case opens a fresh page.
    window.history.replaceState(null, "", "/");
  });

  // The check offered a wording without the details: shown after the reasons, marked as AI-written; its button puts it in the box in
  // place of the person's own words and closes the screen; nothing is sent until Start is pressed again.
  it("an offered wording: shown marked as AI-written, and its button puts it in the box without sending anything", async () => {
    const OFFERED = "Should the city fund the tram line my neighbour asked about?";
    const page = await startRefusedWith(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, alternative: OFFERED }));
    const dialog = page.querySelector('[data-dialog="question-refusal"]')!;
    const offered = dialog.querySelector('[data-part="alternative"]')!;
    expect(offered.textContent).toContain(CATALOG["v4.ask.personalDetails.alternativeIntro"]);
    expect(CATALOG["v4.ask.personalDetails.alternativeIntro"]).toBe("You could ask it like this:");
    const text = offered.querySelector('[data-part="alternative-text"]')!;
    expect(text.textContent).toBe(OFFERED);
    expect(text.getAttribute("data-ai-generated")).toBe("true");
    expect(offered.querySelector(".aiBadge")?.getAttribute("aria-label")).toBe(CATALOG["v4.ask.personalDetails.alternativeMark"]);
    server.createDebate.mockReset();
    await click(dialog.querySelector<HTMLButtonElement>('[data-part="use-alternative"]')!);
    expect(page.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    expect(page.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")!.value).toBe(OFFERED);
    await sent();
    expect(server.createDebate).not.toHaveBeenCalled();
    window.history.replaceState(null, "", "/");
  });

  it("every other subject's screen keeps its lines as before (no own lines)", async () => {
    const page = await startRefusedWith(notStarted({ kind: "DRUGS", screen: "REFUSE", emergencyNumber: false }));
    expect(page.querySelector('[data-part="found"]')).toBeNull();
    expect(page.querySelector('[data-part="what-to-do"]')).toBeNull();
  });

  it("Back closes the screen and keeps the person on the page with the question", async () => {
    const page = await startRefusedWith(unavailable());
    // Task 76 (ask-f7): only the screens of Next say "Edit my question"; Start's keeps today's way back.
    expect(page.querySelector('[data-part="back"]')?.textContent).toBe(HOME["home.questionRefusal.back"]);
    await click(page.querySelector<HTMLButtonElement>('[data-part="back"]')!);
    expect(page.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    expect(page.textContent).toContain("Should the city fund the tram line?");
  });
});

describe("the check at Next (the check stream, intent first Task 7) refuses a Free question for details that could identify a person", () => {
  const FREE_ROOM = Object.freeze({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "FREE",
    start_step: { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [10, 15, 20] } });
  const QUESTION = "Should I report my neighbour Ion Exemplu of Strada Inventată 4 for the noise?";
  const OFFERED = "Should I report my neighbour for the noise?";

  async function refusedAtNext(alternative?: string): Promise<HTMLDivElement> {
    server.room = FREE_ROOM;
    server.check = async (_input, onEvent) => {
      onEvent({ event: "refused", data: { status: 422, body: { error: QUESTION_NOT_STARTED, message: QUESTION_NOT_STARTED, kind: "PERSONAL_DETAILS",
        screen: "REFUSE", emergency_number: false, ...(alternative === undefined ? {} : { alternative }) } } });
      onEvent({ event: "end", data: { reason: "REFUSED" } });
    };
    const page = await render(<V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")}
      locale="en" crisisCountryHint={null} initialQuestion={QUESTION} initialLevel="plain" />);
    await click(button(CATALOG["v4.ask.continue"]!));
    await flush();
    return page;
  }

  it("its own lines, with the automatic check, the Terms rule and the complaint address; Edit my question keeps the words", async () => {
    const page = await refusedAtNext();
    const dialog = page.querySelector('[data-dialog="question-refusal"]')!;
    expect(dialog).not.toBeNull();
    expect([...dialog.querySelectorAll('[data-part="found"]')].map((line) => line.textContent)).toEqual([CATALOG["v4.ask.personalDetails.found"],
      CATALOG["v4.ask.personalDetails.public"], CATALOG["v4.ask.personalDetails.nothingUsed"]]);
    expect(dialog.querySelector('[data-part="what-to-do"]')?.textContent).toBe(CATALOG["v4.ask.personalDetails.takeOut"]);
    for (const part of ["automatic", "rule", "complain"]) expect(dialog.querySelector(`[data-part="${part}"]`), part).not.toBeNull();
    expect(dialog.querySelector('[data-part="alternative"]')).toBeNull();
    expect(dialog.querySelector('[data-part="back"]')?.textContent).toBe(CATALOG["v4.ask.editMyQuestion"]);
    await click(dialog.querySelector<HTMLButtonElement>('[data-part="back"]')!);
    await flush();
    expect(page.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    expect(page.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(QUESTION);
    window.history.replaceState(null, "", "/");
  });

  it("an offered wording: its button puts it in step 1's question in place of the words, and nothing is read again by itself", async () => {
    const page = await refusedAtNext(OFFERED);
    const dialog = page.querySelector('[data-dialog="question-refusal"]')!;
    expect(dialog.querySelector('[data-part="alternative-text"]')?.textContent).toBe(OFFERED);
    let posts = 0;
    server.check = () => { posts += 1; return new Promise<void>(() => undefined); };
    server.lists = () => { posts += 1; return new Promise<void>(() => undefined); };
    await click(dialog.querySelector<HTMLButtonElement>('[data-part="use-alternative"]')!);
    await flush();
    expect(page.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    expect(page.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(OFFERED);
    expect(posts).toBe(0);
    expect(server.createDebate).not.toHaveBeenCalled();
    window.history.replaceState(null, "", "/");
  });
});

describe("a rewrite the person accepted survives the check's screen (ASK-5)", () => {
  it("the language pop-up's rewrite, then the retry screen: the next Start sends the rewrite, with no second pop-up", async () => {
    const REWRITE = "Should the city pay for the tram line?";
    server.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: null, shape_settings: true };
    server.languageAnswer = "USE";
    server.createDebate
      .mockRejectedValueOnce(new QuestionLanguageChoiceNeededError({ check_ref: "made-up-ref", main_language: { code: "en", name: "English" },
        languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE }))
      .mockRejectedValueOnce(unavailable())
      .mockRejectedValueOnce(unavailable());
    const page = await render(<V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")}
      locale="en" crisisCountryHint={null} initialQuestion="Should the city fund the tram line?" initialLevel="plain" />);
    await click(button(CATALOG["v4.ask.continue"]!));
    await click(button(CATALOG["v4.start.start"]!));
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(server.createDebate.mock.calls[1]![0]).toBe(REWRITE);
    expect(page.querySelector('[data-part="try-again"]')).not.toBeNull();
    await click(page.querySelector<HTMLButtonElement>('[data-part="back"]')!);
    await click(button(CATALOG["v4.start.start"]!));
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(3);
    expect(server.createDebate.mock.calls[2]![0]).toBe(REWRITE);
    expect(server.offers).toBe(1);
  });
});

describe("a dig the question check refuses gets a plain sentence, no pop-up, unless it carries the person's own view", () => {
  const PARENT: AskParent = { parent_run_id: "11111111-1111-4111-8111-111111111111", places: [], mode: "quick" };

  async function dig(error: unknown, handOver?: V4StartHandOver): Promise<V4AskOutcome> {
    server.createDebate.mockRejectedValue(error);
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 0 } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    let outcome: V4AskOutcome | null = null;
    await act(async () => { outcome = await submit!("What would the tram line cost each year to run?", "quick", "dig", PARENT, undefined, undefined, handOver); });
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(host!.querySelector('[data-dialog="question-refusal"]')).toBeNull();
    return outcome!;
  }

  it("not started: this part can't be followed up", async () => {
    expect(await dig(notStarted({ kind: "DRUGS", screen: "REFUSE", emergencyNumber: false })))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.digError.cannotFollow"] });
  });

  // A dig on a public debate whose words hold details that could identify a person, with no view of the person's own: its words are
  // the AIs' and the page's, so it is said plainly as every other subject's.
  it("details that could identify a person, in a dig with no view of the person's own: the plain sentence", async () => {
    expect(await dig(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false })))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.digError.cannotFollow"] });
  });

  it("the check cannot run now: nothing started, try again", async () => {
    expect(await dig(unavailable())).toEqual({ kind: "REFUSED", message: CATALOG["v4.ask.failed"] });
  });

  // Chosen paths alone say nothing of a call made before the dig: the page says that apart (`countedBefore`).
  it("the AIs are busy, for a dig that carries its chosen paths and no counted call: today's line", async () => {
    const code = "ASK_PLAN_TIER_MODEL_UNAVAILABLE";
    expect(await dig(new ContractHttpError("UNPROCESSABLE", 422, `${code}: ${code}`, code), {
      questionLine: "What would the tram line cost each year to run?", ownWords: [], startPaths: { paths: [], chosen_by: "PERSON" } as never }))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.askError.aisBusy"] });
  });

  it("but a dig carrying the person's own view is their words (the owner, 1 Nov): the subject's screen opens, help numbers and all", async () => {
    server.createDebate.mockRejectedValue(notStarted({ kind: "SUICIDE_AND_ASSISTED_DYING", screen: "SENSITIVE", emergencyNumber: true }));
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 1 } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    const own: AskParent = { ...PARENT, picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "made-up-place", text: "My own view on it, in my words" }] };
    let outcome: V4AskOutcome | null = null;
    await act(async () => { outcome = await submit!("What would the tram line cost each year to run?", "quick", "dig", own); });
    expect(outcome).toEqual({ kind: "STOPPED" });
    expect(host!.querySelector('[data-dialog="question-refusal"]')).not.toBeNull();
    // Nothing names a dig that the page did not name.
    expect(host!.querySelector('[data-part="about"]')).toBeNull();
  });

  // Details that could identify a person in a public dig's own view: the same full screen as every refusing subject (the automatic
  // check, the Terms rule, the complaint address), in the words of what a dig adds, with the offered wording for that view.
  it("details that could identify a person in a dig's own view: the full screen, its dig lines, and the wording goes to that view", async () => {
    const OFFERED = "My landlord kept my deposit.";
    server.createDebate.mockRejectedValue(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, alternative: OFFERED }));
    const used: Array<readonly [string, boolean]> = [];
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 1 }, onAlternative: (text, forDig) => { used.push([text, forDig]); } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    const own: AskParent = { ...PARENT, picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "made-up-place", text: "My landlord Ion Exemplu kept my deposit." }] };
    let outcome: V4AskOutcome | null = null;
    await act(async () => { outcome = await submit!("What would the tram line cost each year to run?", "quick", "dig", own); });
    expect(outcome).toEqual({ kind: "STOPPED" });
    const dialog = host!.querySelector('[data-dialog="question-refusal"]')!;
    expect([...dialog.querySelectorAll('[data-part="found"]')].map((line) => line.textContent)).toEqual([CATALOG["v4.dig.personalDetails.found"],
      CATALOG["v4.dig.personalDetails.public"], CATALOG["v4.ask.personalDetails.nothingUsed"]]);
    expect(dialog.querySelector('[data-part="what-to-do"]')?.textContent).toBe(CATALOG["v4.dig.personalDetails.takeOut"]);
    for (const part of ["automatic", "rule", "complain"]) expect(dialog.querySelector(`[data-part="${part}"]`), part).not.toBeNull();
    expect(dialog.querySelector('[data-part="alternative"]')?.textContent).toContain(CATALOG["v4.dig.personalDetails.alternativeIntro"]);
    await click(dialog.querySelector<HTMLButtonElement>('[data-part="use-alternative"]')!);
    expect(used).toEqual([[OFFERED, true]]);
    expect(host!.querySelector('[data-dialog="question-refusal"]')).toBeNull();
  });

  it.each([[true, "v4.dig.personalDetails.marked"], [false, "v4.dig.personalDetails.takeOut"]] as const)("a public dig refused text by text, on a page that shows notes under its boxes (it marked some: %s): no screen, the places go to the page, the plain lines come back, then where to look", async (marked, last) => {
    const typedTexts = [{ ref: "pick:0", rewrite: "My landlord kept my deposit." }, { ref: "question" }];
    server.createDebate.mockRejectedValue(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, typedTexts }));
    const handed: unknown[] = [];
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function PublicPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", onTypedTexts: (named) => { handed.push(named); return marked; } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<PublicPage />);
    const own: AskParent = { ...PARENT, picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "made-up-place", text: "My landlord Ion Exemplu kept my deposit." }] };
    let outcome: V4AskOutcome | null = null;
    await act(async () => { outcome = await submit!("What would the tram line cost each year to run?", "quick", "dig", own); });
    expect(handed).toEqual([typedTexts]);
    expect(outcome).toEqual({ kind: "REFUSED", message: [CATALOG["v4.dig.personalDetails.found"], CATALOG["v4.dig.personalDetails.public"],
      CATALOG["v4.ask.personalDetails.nothingUsed"], CATALOG[last]].join(" ") });
    expect(host!.querySelector('[data-dialog="question-refusal"]')).toBeNull();
  });

  it("a page that cannot put an offered wording back shows none", async () => {
    server.createDebate.mockRejectedValue(notStarted({ kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false, alternative: "A wording." }));
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 1 } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    const own: AskParent = { ...PARENT, picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "made-up-place", text: "My own view, in my words" }] };
    await act(async () => { await submit!("What would the tram line cost each year to run?", "quick", "dig", own); });
    expect(host!.querySelector('[data-dialog="question-refusal"]')).not.toBeNull();
    expect(host!.querySelector('[data-part="alternative"]')).toBeNull();
    expect(host!.querySelector('[data-part="use-alternative"]')).toBeNull();
  });

  // That screen opens only once the dig's Undo window is over, well after the click, so it names the dig it is about, first,
  // and the dialog's name includes it; the crisis check on the dig's own views runs at the click with the same help screen.
  it("names the dig it is about when the page says which dig it was", async () => {
    server.createDebate.mockRejectedValue(notStarted({ kind: "DRUGS", screen: "REFUSE", emergencyNumber: false }));
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 1 } });
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    const own: AskParent = { ...PARENT, picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "made-up-place", text: "My own view on it, in my words" }] };
    const about = CATALOG["v4.dig.checkAbout"]!.replace("{path}", "Mostly renewables");
    await act(async () => { await submit!("What would the tram line cost each year to run?", "quick", "dig", own, undefined, about); });
    const dialog = host!.querySelector('[data-dialog="question-refusal"]')!;
    expect(dialog.querySelector('[data-part="about"]')?.textContent).toBe("About your dig on “Mostly renewables”:");
    expect(dialog.getAttribute("aria-labelledby")).toBe("question-refusal-about question-refusal-title");
  });

  it("a public debate refuses a dig from a card under the main question: the plain reason, not the coordinator sentence", async () => {
    const outcome = await dig(new ContractHttpError("MALFORMED_REQUEST", 400, "PUBLIC_DIG_NEEDS_A_PATH", "PUBLIC_DIG_NEEDS_A_PATH"));
    expect(outcome).toEqual({ kind: "REFUSED", message: CATALOG["v4.nest.publicQuestionNotYet"] });
    expect(JSON.stringify(outcome)).not.toMatch(/coordinator/u);
  });

  it("a dig past the one that may wait in line: that reason, whatever the room read says a moment later", async () => {
    expect(await dig(new ContractHttpError("MALFORMED_REQUEST", 422, "ASK_ALREADY_WAITING", "ASK_ALREADY_WAITING")))
      .toMatchObject({ kind: "REFUSED", message: CATALOG["v4.askError.alreadyWaiting"], code: "ALREADY_WAITING" });
  });

  it("a card on the owner's map someone is digging on the public debate: its own plain sentence", async () => {
    expect(await dig(new ContractHttpError("SERVER_FAILURE", 409, "PUBLIC_DIG_CARD_DIGGING", "PUBLIC_DIG_CARD_DIGGING")))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.nest.publicCardDigging"], pageChanged: { cause: null }, cardTaken: "DIGGING" });
  });

  it("a card on the owner's map already dug on the public debate: its own plain sentence, pointing to the public page's path", async () => {
    expect(await dig(new ContractHttpError("SERVER_FAILURE", 409, "PUBLIC_DIG_CARD_DUG", "PUBLIC_DIG_CARD_DUG")))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.nest.publicCardDug"], pageChanged: { cause: null }, cardTaken: "DUG" });
  });

  it("a server that names the cause: the real reason on the owner's map, and the map is told that it is out of date", async () => {
    expect(await dig(new ContractHttpError("MALFORMED_REQUEST", 400, "PUBLIC_DIG_NEEDS_A_PATH: PUBLIC_DIG_PLACE_GONE", "PUBLIC_DIG_NEEDS_A_PATH")))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.public.refusal.placeGone"], pageChanged: { cause: "PUBLIC_DIG_PLACE_GONE" } });
  });

  it("a server that names the cause of a 404: said on the owner's map too, where a 404 without one stays the ask's own to say", async () => {
    expect(await dig(new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: PUBLIC_DIG_UNDER_REVIEW", "RUN_NOT_FOUND")))
      .toEqual({ kind: "REFUSED", message: CATALOG["v4.public.refusal.underReview"], pageChanged: { cause: "PUBLIC_DIG_UNDER_REVIEW" } });
  });

  it("offers the help screen for a dig's own view at the click, before anything is sent", async () => {
    let offer: ReturnType<typeof useV4Ask>["offerCrisisHelp"] | null = null;
    function MapPage(): ReactNode {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: HOME, newDebateCatalog: NEW_DEBATE, locale: "en", crisisCountryHint: null,
        mode: "quick", readingLevel: "plain", dig: { parentRunId: PARENT.parent_run_id, picks: 1 } });
      offer = ask.offerCrisisHelp;
      return <>{ask.dialogs}</>;
    }
    await render(<MapPage />);
    let tripped = true;
    await act(async () => { tripped = offer!(["Nuclear plants take long to build."]); });
    expect(tripped).toBe(false);
    expect(host!.querySelector('[data-dialog="crisis-support"]')).toBeNull();
    await act(async () => { tripped = offer!(["A calm first view.", "Should I kill myself?"]); });
    expect(tripped).toBe(true);
    expect(host!.querySelector('[data-dialog="crisis-support"]')).not.toBeNull();
    expect(server.createDebate).not.toHaveBeenCalled();
  });
});
