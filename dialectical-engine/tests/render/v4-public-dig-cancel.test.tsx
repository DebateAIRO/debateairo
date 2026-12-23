// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * A person's own waiting dig on a public debate's page: "Cancel" takes it back before it starts. The card then says the dig did not start, with
 * no stops and no link to a dig that is none; anything but a cancel leaves the card to say what the run is.
 */
const card = vi.hoisted(() => ({ readRun: vi.fn(), readRunAnswer: vi.fn(), cancelRun: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/lib/api", async (original) => ({ ...await original<Record<string, unknown>>(),
  contractClient: { readRun: (...args: unknown[]) => card.readRun(...args), readRunAnswer: (...args: unknown[]) => card.readRunAnswer(...args) } }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(),
  contractClient: { readRun: (...args: unknown[]) => card.readRun(...args), readRunAnswer: (...args: unknown[]) => card.readRunAnswer(...args),
    cancelRun: (...args: unknown[]) => card.cancelRun(...args) } }));

import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PublicDigCard } from "../../apps/ui/components/v4/V4PublicDig.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const words = v4 as Record<string, string>;
const RUN = "99999999-9999-4999-8999-999999999999";
const dig = { childRunId: RUN, publicRef: "f1000000-0000-4000-8000-000000000001", pathRef: "p1", digRef: null, startedAt: "2026-11-05T08:00:00.000Z", notJoined: false,
  before: "Free fares for everyone.", first: "Mine.", firstIsAi: false };
const WAITING = { state: "WAITING", terminal_reason: null, hold_until: null, waits_until: "2030-01-01T00:00:00.000Z" };
const RUNNING = { state: "RUNNING", terminal_reason: null, hold_until: null };
const TAKEN_BACK = { state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", hold_until: null };

let root: Root;
let host: HTMLDivElement;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
const button = (): HTMLButtonElement | undefined => [...host.querySelectorAll("button")].find((each) => each.textContent === words["v4.wait.cancel"]);
const kind = (): string | null => host.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card");
async function mount(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<PublicDigCard dig={dig} openHref="/debates/x" catalog={words} locale="en" />));
  await flush();
}
const press = async (): Promise<void> => { await act(async () => button()!.click()); await flush(); };

beforeEach(() => {
  resetPublicDigs();
  card.readRun = vi.fn(async () => WAITING);
  card.readRunAnswer = vi.fn(async () => { throw new Error("no answer yet"); });
  card.cancelRun = vi.fn(async () => { card.readRun = vi.fn(async () => TAKEN_BACK); return { state: "CANCELLED", question_kept: false }; });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("Cancel on the card of a waiting dig", () => {
  it("taken back: the card says the dig did not start, with no stops and no link to it", async () => {
    await mount();
    expect(button()).toBeDefined();
    await press();
    expect(card.cancelRun).toHaveBeenCalledWith(RUN);
    expect(kind()).toBe("TAKEN_BACK");
    expect(host.querySelector("[data-public-dig-taken-back]")!.textContent).toBe(words["v4.undo.cancelled"]);
    expect(host.querySelector("[data-public-dig-stops]")).toBeNull();
    expect(host.querySelector("[data-public-dig-open-it]")).toBeNull();
    expect(button()).toBeUndefined();
  });

  it("the card drawn again later in the visit says so from its first moment, never that the dig is looked into", async () => {
    await mount();
    await press();
    await act(async () => root.unmount());
    host.remove();
    card.readRun = vi.fn(() => new Promise(() => undefined));
    await mount();
    expect(kind()).toBe("TAKEN_BACK");
  });

  it("it had started: the card shows it running, and nothing says it was taken back", async () => {
    card.cancelRun = vi.fn(async () => { card.readRun = vi.fn(async () => RUNNING); return { error: "RUN_NOT_WAITING", message: "RUN_NOT_WAITING", state: "STARTED" }; });
    await mount();
    await press();
    expect(kind()).toBe("RUNNING");
    expect(host.querySelector("[data-public-dig-taken-back]")).toBeNull();
    expect(button()).toBeUndefined();
  });

  it("no answer: said, and the card still waits with its Cancel", async () => {
    card.cancelRun = vi.fn(async () => { throw new Error("made-up network fault"); });
    await mount();
    await press();
    expect(kind()).toBe("RUNNING");
    expect(host.textContent).toContain(words["v4.makePublic.stopFailed"]);
    expect(button()).toBeDefined();
  });
});
