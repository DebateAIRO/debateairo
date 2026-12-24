// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "../../packages/contract/src/client.js";
import { digCheckNothingNewReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";

/*
 * The public dig card's second stop, read from the dig's own check (GET /v1/runs/{id}/dig-check). The outcome and "Dig done" show as soon as
 * the dig's answer is read; the second stop is left out until the check read answers: "No check needed" for a dig that went public with
 * nothing new to check, "Checked" for any other answer and for not found. A check read that is under way or failed never holds back the
 * outcome; a failed one is made again, alone, when the person comes back to the tab, and never by a timer. A checked dig's card ends with
 * exactly the markup it had before the check read existed (pinned below).
 */

const card = vi.hoisted(() => ({ readRun: vi.fn(), readRunAnswer: vi.fn(), readOwnDigCheck: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  contractClient: {
    readRun: (...args: unknown[]) => card.readRun(...args),
    readRunAnswer: (...args: unknown[]) => card.readRunAnswer(...args),
    readOwnDigCheck: (...args: unknown[]) => card.readOwnDigCheck(...args)
  }
}));

import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PublicDigCard } from "../../apps/ui/components/v4/V4PublicDig.js";
import { V4RunRoot } from "../../apps/ui/components/v4/V4RunPaths.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEFORE = "Free fares for everyone.";
const RUN = "99999999-9999-4999-8999-999999999999";
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const dig = { childRunId: RUN, publicRef: PUBLIC_REF, pathRef: "p1", digRef: null, startedAt: "2026-11-05T08:00:00.000Z", notJoined: false, before: BEFORE,
  first: "Mine.", firstIsAi: false };
const ON_THE_PAGE = { contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE", rewrite: { line: `${BEFORE} Rural lines too.`, summary: "s", fate: "PARTLY_HELD", what_changed: ["x"] } } };
const CONFIRMED = { contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE", rewrite: { line: BEFORE, summary: "s", fate: "HELD", what_changed: [] } } };
const REMOVED = { contribution: { public_ref: PUBLIC_REF, state: "REMOVED_AFTER_REVIEW" } };
const NOTHING_NEW = digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z");
const ALLOWED = { ...NOTHING_NEW, rounds: [{ round: 1, verdict: "ALLOWED", reason: null, recorded_at: "2026-11-05T08:00:00.000Z" }] };
const notFound = (): never => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND"); };
const down = (): never => { throw new ContractHttpError("SERVER_FAILURE", 503, "UNAVAILABLE", "UNAVAILABLE"); };

// A checked dig's settled card, as it was drawn before the check read existed (the same card, byte for byte).
const STOPS_CHECKED = '<ol class="row g16" data-public-dig-stops=""><li data-reached="true" data-public-dig-stop="true"><span class="state done"><i aria-hidden="true"></i>'
  + '<span>Dig done<span class="sr"> · done</span></span></span></li><li data-reached="true" data-public-dig-stop="true"><span class="state done"><i aria-hidden="true"></i>'
  + '<span>Checked<span class="sr"> · done</span></span></span></li></ol>';
const HEAD = (kind: string) => `<div class="panel stack g12 pd-digCard" role="group" aria-label="Your dig" data-public-dig-card="${kind}"><p class="stack g4">`
  + '<span class="sm mut">Your dig</span> <span class="b" dir="auto" data-public-dig-first="">Mine.</span></p>';
const CHECKED_CARDS: Readonly<Record<string, readonly [unknown, string]>> = {
  ON_THE_PAGE: [ON_THE_PAGE, `${HEAD("ON_THE_PAGE")}${STOPS_CHECKED}<div role="status" data-public-dig-outcome=""><p class="b">On the public page</p>`
    + '<div class="pd-note" data-public-dig-change="true"><p><span class="b">Before:</span> <span dir="auto" data-ai-generated="true">Free fares for everyone.</span></p>'
    + '<p><span class="b">Now:</span> <span dir="auto" data-ai-generated="true"><span>Free fares for everyone. </span><ins class="pd-new">Rural lines too.</ins></span></p></div>'
    + '<p class="sm"><button type="button" class="pd-plain link">See it on the page</button></p></div></div>'],
  CONFIRMED: [CONFIRMED, `${HEAD("CONFIRMED")}${STOPS_CHECKED}<div role="status" data-public-dig-outcome=""><p class="b">Confirmed: the answer holds.</p></div></div>`],
  REMOVED: [REMOVED, `${HEAD("REMOVED")}${STOPS_CHECKED}<div role="status" data-public-dig-outcome=""><p class="sm t2">It was on the public page and was taken off after a review. `
    + 'It stays with you.</p></div><p class="sm" data-public-dig-open-it=""><a class="link" href="/debates/x">Open it</a></p></div>']
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); };
async function mount(): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<PublicDigCard dig={dig} openHref="/debates/x" catalog={v4 as Record<string, string>} locale="en" />));
  await flush();
  return host;
}
async function unmountNow(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
const comesBack = async (): Promise<void> => {
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await flush();
};
it("a dig that waits for its AIs says so on its card, as a dig", async () => {
  card.readRun.mockResolvedValue({ state: "WAITING", hold_until: null, waits_until: "2026-11-05T08:01:00.000Z", waits_for_ais: "BUSY" });
  await mount();
  expect(host!.querySelector("[data-wait-word]")!.textContent).toBe("Waiting");
  expect(host!.querySelector("[data-wait-for-ais]")!.textContent).toBe(v4["v4.wait.ais.dig.busy"]);
  // The email of a dig speaks of the person's own debate, so none is offered on somebody else's.
  expect(host!.textContent).not.toContain(v4["v4.finishedMail.tick"]);
});

it.each([[false, 2], [true, 1]])("the run's own page, as a dig's %s: the email's tick is a debate's alone", (isDig, parts) => {
  const page = renderToStaticMarkup(<V4RunRoot map={null} run={{ run_ref: dig.childRunId, question_line: "q", state: "WAITING", terminal_reason: null, hold_until: null,
    waits_until: "2026-11-05T08:01:00.000Z", waits_for_ais: "BUSY" }} dig={isDig} carryOn={null} free={false} layout="desktop" selected={null} startedAt={null} reconnecting={false}
    onSelect={() => undefined} catalog={v4 as Record<string, string>} locale="en" />);
  expect(page).toContain("data-wait-for-ais");
  expect(page.split(v4["v4.finishedMail.tick"])).toHaveLength(parts);
});

/** The stops as a person reads them (screen-reader words included). */
const stops = (): string[] => [...host!.querySelectorAll("[data-public-dig-stop]")].map((stop) => stop.textContent ?? "");
const outcome = (): Element => host!.querySelector("[data-public-dig-outcome]")!;

beforeEach(() => {
  card.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
  card.readRunAnswer = vi.fn(async () => ON_THE_PAGE);
  card.readOwnDigCheck = vi.fn(async () => ALLOWED);
});
afterEach(async () => {
  await unmountNow();
  vi.useRealTimers();
});

describe("a checked dig's card ends exactly as before", () => {
  for (const [name, [answer, html]] of Object.entries(CHECKED_CARDS)) {
    it(`${name}: with the check read ALLOWED, not found, or failed once and then ALLOWED on coming back`, async () => {
      card.readRunAnswer = vi.fn(async () => answer);
      expect((await mount()).innerHTML).toBe(html);
      await unmountNow();
      card.readOwnDigCheck = vi.fn(async () => notFound());
      expect((await mount()).innerHTML).toBe(html);
      await unmountNow();
      card.readOwnDigCheck = vi.fn(async () => down());
      await mount();
      card.readOwnDigCheck = vi.fn(async () => ALLOWED);
      await comesBack();
      expect(host!.innerHTML).toBe(html);
    });
  }
});

describe("the outcome and \"Dig done\" never wait for the check read", () => {
  it("while the check read is under way: the outcome and \"Dig done · done\" at once, no second stop; then \"No check needed\", the outcome left as it was", async () => {
    let answer!: (read: unknown) => void;
    card.readOwnDigCheck = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    await mount();
    expect(host!.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
    expect(host!.querySelector(".beam")).toBeNull();
    expect(stops()).toEqual(["Dig done · done"]);
    const shown = outcome();
    const shownHtml = shown.innerHTML;
    expect(shown.textContent).toContain("On the public page");
    expect([...host!.querySelectorAll("ins")].map((mark) => mark.textContent)).toEqual(["Rural lines too."]);
    await act(async () => { answer(NOTHING_NEW); });
    await flush();
    expect(stops()).toEqual(["Dig done · done", "No check needed"]);
    expect(outcome()).toBe(shown);
    expect(outcome().innerHTML).toBe(shownHtml);
    expect(card.readRunAnswer).toHaveBeenCalledTimes(1);
    expect(card.readOwnDigCheck).toHaveBeenCalledTimes(1);
  });

  it("while the check read is under way, \"Checked · done\" once it answers ALLOWED", async () => {
    let answer!: (read: unknown) => void;
    card.readOwnDigCheck = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    await mount();
    expect(stops()).toEqual(["Dig done · done"]);
    await act(async () => { answer(ALLOWED); });
    await flush();
    expect(host!.innerHTML).toBe(CHECKED_CARDS.ON_THE_PAGE![1]);
  });

  it("a check read that fails (503): the outcome and \"Dig done · done\" at once; no timer reads again; coming back reads the check alone, until it answers", async () => {
    vi.useFakeTimers();
    card.readOwnDigCheck = vi.fn(async () => down());
    await mount();
    expect(host!.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
    expect(stops()).toEqual(["Dig done · done"]);
    const shown = outcome();
    expect(shown.textContent).toContain("On the public page");
    // No poll: time alone reads nothing.
    await act(async () => { vi.advanceTimersByTime(30 * 60_000); });
    await flush();
    expect(card.readOwnDigCheck).toHaveBeenCalledTimes(1);
    // Coming back while it still fails: the check is read again, and only the check; the card is as it was.
    await comesBack();
    expect(card.readOwnDigCheck).toHaveBeenCalledTimes(2);
    expect(card.readRun).toHaveBeenCalledTimes(1);
    expect(card.readRunAnswer).toHaveBeenCalledTimes(1);
    expect(stops()).toEqual(["Dig done · done"]);
    // Coming back once it answers: "No check needed", the outcome left as it was; after that nothing is read any more.
    card.readOwnDigCheck = vi.fn(async () => NOTHING_NEW);
    await comesBack();
    expect(stops()).toEqual(["Dig done · done", "No check needed"]);
    expect(outcome()).toBe(shown);
    await comesBack();
    expect(card.readOwnDigCheck).toHaveBeenCalledTimes(1);
    expect(card.readRun).toHaveBeenCalledTimes(1);
  });

  it("a dig still running, checking, kept private or not finished: no check read, and its stops are as before", async () => {
    const cases: ReadonlyArray<readonly [() => void, readonly string[]]> = [
      [() => { card.readRun = vi.fn(async () => ({ state: "RUNNING", hold_until: null })); }, ["Dig done · not yet", "Checked · not yet"]],
      [() => { card.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "CHECKING" } })); }, ["Dig done · done", "Checked · not yet"]],
      [() => { card.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "KEPT_PRIVATE" } })); }, ["Dig done · done", "Checked · done"]],
      [() => { card.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "NOT_FINISHED" } })); }, ["Dig done · done", "Checked · not yet"]]
    ];
    for (const [given, words] of cases) {
      card.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
      card.readOwnDigCheck = vi.fn(async () => NOTHING_NEW);
      given();
      await mount();
      expect(stops()).toEqual(words);
      expect(card.readOwnDigCheck).not.toHaveBeenCalled();
      await unmountNow();
    }
  });
});

describe("a dig whose debate went while it waited", () => {
  it("waits on the card as before, then reads \"Didn't finish\" with the way to its own page, which says why; nothing more is read", async () => {
    card.readRun = vi.fn(async () => ({ state: "WAITING", hold_until: null, waits_until: null, waits_for: "UPDATE" }));
    await mount();
    expect(host!.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card")).toBe("RUNNING");
    expect(outcome().textContent).toBe("");
    card.readRun = vi.fn(async () => ({ state: "FAILED", hold_until: null, terminal_reason: "RUN_SETUP_FAILED:PUBLIC_DIG_NOT_PUBLIC" }));
    await comesBack();
    expect(outcome().textContent).toBe((v4 as Record<string, string>)["v4.state.DIDNT_FINISH"]);
    expect(host!.querySelector("[data-public-dig-open-it] a")!.getAttribute("href")).toBe("/debates/x");
    await comesBack();
    expect(card.readRun).toHaveBeenCalledTimes(1);
    expect(card.readRunAnswer).not.toHaveBeenCalled();
  });
});
