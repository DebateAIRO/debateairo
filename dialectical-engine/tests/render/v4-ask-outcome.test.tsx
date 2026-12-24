// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskClarifyRequestSchema, ContractHttpError, PurposeLinesSchema, assumedPurposeAnswersOf, type AskClarifyResponse } from "@debateai/contract";

/*
 * Intent first (plan 2026-12-21, Task 4; spec §5, step 2's first moment): step 2 asks first "What should the answer give you?",
 * in the AI's own words and marked as AI-written like the other clarifying questions. A ticked answer goes into the question box
 * as its sentence, as today, and into Start's purpose lines marked `result` with its brief when the answer asks for a thing. With
 * nothing ticked, the AI's assumed answer for it goes with the lines (marked `assumed`), whether or not a sentence says the
 * question back. The clarifying call's `harm` mark rides the lines. On every plan the person may answer every question shown:
 * Free's cap of 3 answers is gone, and Free's one line now names only the paths. A version 4 reply (no outcome question) shows
 * step 2 as before. Only the session, the plan, the consent and the server are stood in; every text is made up.
 */
const plan = vi.hoisted(() => ({ free: true }));
const submitted = vi.hoisted(() => ({ calls: [] as unknown[][] }));
const clarify = vi.hoisted(() => ({ requests: [] as unknown[], answer: (_text: string, _input?: unknown): Promise<unknown> => Promise.resolve({ source: "NONE" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => React.ReactNode }) => children("IN") }));
vi.mock("@/components/billing/RoomNotice", () => ({ RoomNotice: () => null, alreadyWaitingShown: () => false }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/lib/api", () => ({ heldSessionCookie: () => null, holdsNoSession: () => false, contractClient: { readAnswerIndex: async () => ({ items: [], open_runs: [] }),
  clarifyAsk: async (input: { question_line: string }) => { clarify.requests.push(input); return clarify.answer(input.question_line, input); } } }));
// Start waits out its Undo window before the send; here the window is 0.
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: plan.free ? "free" : "premium", planIsFree: plan.free, planState: "KNOWN",
    submit: async (...args: unknown[]) => { submitted.calls.push(args); return { kind: "STOPPED" }; }, ensureConsent: async () => true,
    flagsCrisis: () => false, offerCrisisHelp: () => false, room: null, submitting: false, dialogs: null })
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { ASK_CLARIFY_PAGE_WAIT_MS } from "../../apps/ui/lib/v4/clarifyWait.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const QUESTION = "How do I bake a panettone for the town contest?";
const OUTCOME_TEXT = "What should the answer give you?";
const RECIPE = "A complete recipe I can bake";
const RECIPE_BRIEF = "Every ingredient in grams, the schedule and the oven.";
const OUTCOME = {
  text: OUTCOME_TEXT,
  answers: [RECIPE, "Which published recipe to start from", "How to improve my recipe"],
  sentences: ["What I want to get is: a complete recipe I can bake.", "I want to know which published recipe to start from.",
    "I want to improve the recipe I already use."],
  briefs: [RECIPE_BRIEF, null, "Each change to my recipe, with its amount."],
  assumed: 1
};
const CONTEST = { text: "Which contest?", answers: ["The town fair", "The national one"] };
const YEARS = { text: "When is it?", answers: ["This winter", "Next year"] };
const PURPOSE = { text: "What do you want the answer for?", answers: ["To win", "To learn"] };
const CARES = { text: "What do you care about most?", answers: ["Taste", "Looks"] };
/** A version 5 reply: the outcome question, two of the AI's, the purpose and the care question. */
const V5 = { source: "AI", outcome: OUTCOME, questions: [CONTEST, YEARS], purpose: PURPOSE, cares: CARES };
/** A version 4 reply: no outcome question. */
const V4 = { source: "AI", questions: [CONTEST, YEARS], purpose: PURPOSE, cares: CARES };

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  plan.free = true;
  submitted.calls = [];
  clarify.requests = [];
  clarify.answer = async () => V5;
  window.history.replaceState(null, "", "/debates");
});
clarify.answer = async () => V5;

async function flush(): Promise<void> {
  for (let round = 0; round < 4; round += 1) await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
}

async function atStepTwo(): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(
    <V4AskClient catalog={CATALOG} homeCatalog={{}} newDebateCatalog={messages("newDebate")} billingCatalog={{}} locale="en" crisisCountryHint={null}
      initialQuestion={QUESTION} initialLevel="plain" />
  ));
  await act(async () => buttonNamed(CATALOG["v4.ask.continue"]!).click());
  await flush();
  return host;
}

function buttonNamed(name: string, within: ParentNode = document): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find((button) => button.textContent?.trim() === name);
  if (found === undefined) throw new Error(`no button "${name}"`);
  return found;
}

async function press(name: string, within?: ParentNode): Promise<void> {
  await act(async () => buttonNamed(name, within).click());
  await flush();
}

async function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}

async function pressStart(): Promise<void> {
  await act(async () => buttonNamed(CATALOG["v4.start.start"]!).click());
  await flush();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await flush();
}

const blocks = (page: ParentNode): HTMLElement[] => [...page.querySelectorAll<HTMLElement>('.a4AskBlock[role="group"]')];
const labels = (page: ParentNode): (string | null)[] => blocks(page).map((block) => block.querySelector(".a4AskLabel")!.textContent);
const blockOf = (page: ParentNode, text: string): HTMLElement => blocks(page).find((block) => block.querySelector(".a4AskLabel")!.textContent === text)!;
const boxText = (page: ParentNode): string => page.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")?.value ?? "";
const sentLines = (): unknown => submitted.calls.at(-1)![4];

describe("step 2 asks first what the answer should give you", () => {
  it("a version 5 reply: the outcome question is the first block, in the AI's words and marked as AI-written; the call asked for it", async () => {
    const page = await atStepTwo();
    expect(labels(page)).toEqual([OUTCOME_TEXT, "Which contest?", "When is it?", "What do you want the answer for?", "What do you care about most?"]);
    const first = blocks(page)[0]!;
    expect(first.querySelector(".a4AskLabel")!.getAttribute("data-ai-generated")).toBe("true");
    expect([...first.querySelectorAll("button")].map((button) => button.textContent?.trim())).toEqual([...OUTCOME.answers, "Other…"]);
    expect(clarify.requests).toEqual([{ question_line: QUESTION, with_outcome: true, before_start_id: expect.any(String) }]);
  });

  it("ticking its first answer puts its sentence in the box, and Start sends it marked `result` with its brief", async () => {
    plan.free = false;
    const page = await atStepTwo();
    await press(RECIPE);
    expect(boxText(page)).toBe(`${QUESTION}\n\nWhat I want to get is: a complete recipe I can bake.`);
    await pressStart();
    expect(submitted.calls.at(-1)![0]).toBe(boxText(page));
    expect(sentLines()).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: RECIPE, result: true, brief: RECIPE_BRIEF }] });
  });

  it("an answer whose brief is null goes with no mark", async () => {
    plan.free = false;
    await atStepTwo();
    await press("Which published recipe to start from");
    await pressStart();
    expect(sentLines()).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: "Which published recipe to start from" }] });
  });

  it("a typed 'Other…' answer to it goes marked `result`, the person's words its brief", async () => {
    plan.free = false;
    const page = await atStepTwo();
    await press("Other…", blockOf(page, OUTCOME_TEXT));
    await type(blockOf(page, OUTCOME_TEXT).querySelector<HTMLInputElement>(".a4AskInline input")!, "A baking plan for the week");
    await pressStart();
    expect(sentLines()).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: "A baking plan for the week", result: true,
      brief: "A baking plan for the week" }] });
  });

  it("with nothing ticked, Start's lines carry the assumed outcome answer, marked `assumed` and `result`", async () => {
    plan.free = false;
    const page = await atStepTwo();
    // No sentence says the question back here (the box stands), and the assumption still goes.
    expect(page.querySelector(".a4ReadSentence")).toBeNull();
    await pressStart();
    expect(submitted.calls.at(-1)![0]).toBe(QUESTION);
    const lines = sentLines() as { answers: unknown[] };
    expect(lines.answers).toContainEqual({ question: OUTCOME_TEXT, answer: RECIPE, assumed: true, result: true, brief: RECIPE_BRIEF });
    expect(lines).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: RECIPE, assumed: true, result: true, brief: RECIPE_BRIEF }] });
    expect(PurposeLinesSchema.safeParse(lines).success).toBe(true);
  });

  // Review of Task 4 (carried into Task 7): with the sentence on screen, its stretch for the outcome question is not sent a second time.
  it("the restated sentence shows and the outcome question is unanswered: ONE outcome entry, first, with its marks, then the other assumptions", async () => {
    plan.free = false;
    clarify.answer = async () => ({ ...V5, restatement: { parts: [
      { text: "You want " },
      { about: "outcome", phrases: ["a complete recipe", "a published recipe to start from", "a better version of your recipe"], assumed: 0 },
      { text: " for " },
      { about: 0, phrases: ["the town fair", "the national contest"], assumed: 1 },
      { text: "." }
    ] } });
    const page = await atStepTwo();
    expect(page.querySelector(".a4ReadSentence")).not.toBeNull();
    await pressStart();
    const lines = sentLines() as { answers: Array<{ question: string }> };
    expect(lines.answers.filter((answer) => answer.question === OUTCOME_TEXT)).toHaveLength(1);
    expect(lines).toEqual({ answers: [
      { question: OUTCOME_TEXT, answer: RECIPE, assumed: true, result: true, brief: RECIPE_BRIEF },
      { question: "Which contest?", answer: "The national one", assumed: true }
    ] });
    expect(PurposeLinesSchema.safeParse(lines).success).toBe(true);
  });

  it("the assumed outcome answer goes after the person's own answers, and the reply's `harm` mark rides the lines", async () => {
    plan.free = false;
    clarify.answer = async () => ({ ...V5, harm: true });
    await atStepTwo();
    await press("The town fair");
    await pressStart();
    const lines = sentLines();
    expect(lines).toEqual({ harm: true, answers: [{ question: "Which contest?", answer: "The town fair" },
      { question: OUTCOME_TEXT, answer: RECIPE, assumed: true, result: true, brief: RECIPE_BRIEF }] });
    expect(PurposeLinesSchema.safeParse(lines).success).toBe(true);
  });

  it("a version 4 reply: no outcome block, and step 2 reads as before", async () => {
    plan.free = false;
    clarify.answer = async () => V4;
    const page = await atStepTwo();
    expect(labels(page)).toEqual(["Which contest?", "When is it?", "What do you want the answer for?", "What do you care about most?"]);
    expect(page.textContent).not.toContain(OUTCOME_TEXT);
    await pressStart();
    expect(sentLines()).toBeUndefined();
  });

  it("Back, new words and Next: the call is told the earlier questions in the request's own shape (the outcome question without its briefs)", async () => {
    plan.free = false;
    const page = await atStepTwo();
    await press(RECIPE);
    await act(async () => page.querySelector<HTMLButtonElement>(".a4AskBack")!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    await flush();
    await type(page.querySelector("textarea")!, "How do I bake a panettone for the national contest?");
    await press(CATALOG["v4.ask.continue"]!);
    expect(clarify.requests).toHaveLength(2);
    const again = clarify.requests[1] as { earlier: { questions: Record<string, unknown>[]; answers: unknown[] } };
    expect(AskClarifyRequestSchema.safeParse(again).success).toBe(true);
    expect(again).toMatchObject({ question_line: "How do I bake a panettone for the national contest?", with_outcome: true });
    expect(again.earlier.questions[0]).toEqual({ text: OUTCOME_TEXT, answers: OUTCOME.answers, sentences: OUTCOME.sentences });
    expect(again.earlier.answers).toEqual([{ question: OUTCOME_TEXT, answer: RECIPE, result: true, brief: RECIPE_BRIEF }]);
  });
});

describe("on Free the person may answer every question shown", () => {
  it("four answers ticked: no cap line, no muted answer, and Start sends all four; Free's line names only the paths", async () => {
    const page = await atStepTwo();
    expect(page.textContent).toContain("On Free you can pick up to 3 paths.");
    expect(page.textContent).not.toContain("Free: up to");
    for (const name of [RECIPE, "The town fair", "This winter", "To win"]) await press(name);
    expect(page.querySelector(".a4AskCapLine")).toBeNull();
    expect(page.textContent).not.toContain("answers given");
    expect(page.querySelector(".a4ChipMuted, [aria-disabled='true'].ap-pill")).toBeNull();
    await press("Taste");
    expect(boxText(page).split("\n\n")[1]!.split("\n")).toHaveLength(5);
    await pressStart();
    const lines = sentLines() as { answers: unknown[] };
    expect(lines.answers).toHaveLength(5);
    expect(lines.answers[0]).toEqual({ question: OUTCOME_TEXT, answer: RECIPE, result: true, brief: RECIPE_BRIEF });
    expect(lines.answers.at(-1)).toEqual({ question: "What do you care about most?", answer: "Taste", cares: true });
    expect(PurposeLinesSchema.safeParse(lines).success).toBe(true);
  });
});

// Intent first (Task 8, one source for what the person said): for a person who changes nothing on step 2, Start's lines are exactly
// the answers the server assumes for them ("Just answer it" on step 1 uses those), with the reply's harm mark.
describe("a person who changes nothing sends the server's assumed answers", () => {
  const SENTENCE = { parts: [
    { text: "You want " },
    { about: "outcome", phrases: ["a complete recipe", "a published recipe to start from", "a better version of your recipe"], assumed: 0 },
    { text: " for " },
    { about: 0, phrases: ["the town fair", "the national contest"], assumed: 1 },
    { text: ", " },
    { about: "cares", phrases: ["taste first", "looks first"], assumed: 0 },
    { text: "." }
  ] };
  const { assumed: _none, ...OUTCOME_NOT_ASSUMED } = OUTCOME;
  const replies: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["the outcome question, no sentence", V5],
    ["the outcome question and the sentence", { ...V5, restatement: SENTENCE }],
    ["the outcome question, the sentence and the harm mark", { ...V5, restatement: SENTENCE, harm: true }],
    ["the harm mark with no sentence", { ...V5, harm: true }],
    ["an outcome question with no assumed answer, the sentence standing for it", { ...V5, outcome: OUTCOME_NOT_ASSUMED, restatement: SENTENCE }],
    ["a version 4 reply with the sentence", { ...V4, restatement: { parts: SENTENCE.parts.filter((part) => !("about" in part) || part.about !== "outcome") } }]
  ];
  for (const [name, reply] of replies) {
    it(`${name}: Start's lines equal { answers: assumedPurposeAnswersOf(reply), harm }`, async () => {
      plan.free = false;
      clarify.answer = async () => reply;
      await atStepTwo();
      await pressStart();
      const answers = assumedPurposeAnswersOf(reply as AskClarifyResponse);
      expect(answers.length).toBeGreaterThan(0);
      expect(sentLines()).toEqual({ answers, ...(reply.harm === true ? { harm: true } : {}) });
    });
  }
});

describe("final review A2: a new page with an API that does not know `with_outcome` yet", () => {
  const malformed = () => new ContractHttpError("MALFORMED_REQUEST", 400, "Contract request failed with 400", "VALIDATION_FAILED");
  /** The API as it was before the outcome question: its strict schema refuses `with_outcome` with a 400 and answers without it. */
  const oldApi = (reply: unknown) => async (_text: string, input?: unknown): Promise<unknown> => {
    if ((input as { with_outcome?: boolean }).with_outcome !== undefined) throw malformed();
    return reply;
  };

  // The question's id is newer than the outcome question, so an API that refuses the one refuses the other: the second ask carries neither.
  it("a 400 is asked once more without `with_outcome`, and the old API's questions are shown", async () => {
    clarify.answer = oldApi(V4);
    const page = await atStepTwo();
    expect(clarify.requests).toEqual([{ question_line: QUESTION, with_outcome: true, before_start_id: expect.any(String) }, { question_line: QUESTION }]);
    expect(AskClarifyRequestSchema.safeParse(clarify.requests[1]).success).toBe(true);
    expect(labels(page)).toEqual(["Which contest?", "When is it?", "What do you want the answer for?", "What do you care about most?"]);
  });

  it("a 400 on the second ask too: no questions, as any failed clarifying call (asked twice, never more)", async () => {
    clarify.answer = async () => { throw malformed(); };
    const page = await atStepTwo();
    expect(clarify.requests).toEqual([{ question_line: QUESTION, with_outcome: true, before_start_id: expect.any(String) }, { question_line: QUESTION }]);
    expect(blocks(page)).toEqual([]);
  });

  it("a failure that is not a 400 is not asked again: the page then only listens", async () => {
    for (const failure of [new ContractHttpError("SERVER_FAILURE", 503, "busy", "CLARIFY_UNAVAILABLE"), new TypeError("Failed to fetch")]) {
      vi.useFakeTimers();
      clarify.requests = [];
      clarify.answer = async () => { throw failure; };
      const page = await atStepTwo();
      expect(clarify.requests, String(failure)).toEqual([{ question_line: QUESTION, with_outcome: true, before_start_id: expect.any(String) }]);
      await act(async () => { await vi.advanceTimersByTimeAsync(ASK_CLARIFY_PAGE_WAIT_MS); });
      expect(clarify.requests.length, String(failure)).toBeGreaterThan(2);
      for (const later of clarify.requests.slice(1)) expect(later).toEqual({ question_line: QUESTION, with_outcome: true, join_only: true, before_start_id: expect.any(String) });
      expect(blocks(page)).toEqual([]);
      await act(async () => root?.unmount());
      host?.remove();
      vi.useRealTimers();
    }
  });
});
