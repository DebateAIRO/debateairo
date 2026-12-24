// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import { publishDebate } from "../../apps/ui/lib/publication/publishDebate.js";
import { CATALOG, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * Publishing waits for its checks (migration 0237) on the owner's own debate page. A press whose check could not run is kept as a wait:
 * the mark says publishing is waiting and goes public by itself when its checks pass, with "Stop waiting" beside it; the page reads where
 * it stands again while it waits; and how a wait ended without publishing is said under the mark, with Make public offered again.
 */

const REF = "f1000000-0000-4000-8000-000000000002";
const GRANT = "g".repeat(43);
const OFFERED = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
const WAITING = Object.freeze({ ...OFFERED, publish_wait: { state: "WAITING" } });
const PUBLISHED = Object.freeze({ state: "PUBLISHED", public_ref: REF });
const STATEMENT = { automated: true, visibility: "PRIVATE", outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS" } as PublicationRefusalStatement;

const scene = vi.hoisted(() => ({
  publish: null as null | ((runId: string, grant: string) => Promise<unknown>),
  presses: [] as [string, string][],
  cancels: [] as string[],
  cancel: null as null | (() => Promise<unknown>),
  visibility: {} as Record<string, unknown> | Error,
  readCount: 0,
  account: { email: "maria@example.com", recovery_email: null, pending: null, pseudonym: "CobaltFalcon4821" } as Record<string, unknown>
}));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...real,
    validateSession: async () => undefined,
    contractClient: {
      ...real.contractClient,
      readOwnPublicDebate: async () => ({ run_id: null }),
      readPublicDebate: async () => { throw new Error("no public copy in this test"); },
      publishRun: (runId: string, grant: string) => {
        scene.presses.push([runId, grant]);
        return scene.publish === null ? Promise.resolve({ state: "WAITING_FOR_CHECKS" }) : scene.publish(runId, grant);
      },
      cancelPublishWait: (runId: string) => {
        scene.cancels.push(runId);
        return scene.cancel === null ? Promise.resolve({ state: "CANCELLED" }) : scene.cancel();
      },
      readPublicationReview: async () => ({ flagged: true, state: "NONE", categories: ["HATE"], asks_used: 0, may_ask: true, refusal: null }),
      readRunVisibility: () => {
        scene.readCount += 1;
        return scene.visibility instanceof Error ? Promise.reject(scene.visibility) : Promise.resolve(scene.visibility);
      },
      readAccountEmail: async () => scene.account,
      requestPublicationReview: async () => ({ state: "UNDER_REVIEW" }),
      takeRemovalNotice: async () => ({ notice: true })
    }
  };
});
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/publicState.js")>();
  return { ...real, usePublicStage: () => null };
});
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void }) => (
    <div data-stand-in-security="">
      <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
        step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
    </div>
  )
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.publish = null;
  scene.presses = [];
  scene.cancels = [];
  scene.cancel = null;
  scene.visibility = OFFERED;
  scene.readCount = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const opener = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-under-answer] [data-make-public-open]");
const stopper = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-under-answer] [data-make-public-stop]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const place = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-debate-under-answer] [data-mark-place]");
const said = (): string => flat(page().querySelector("[data-make-public-said]"));
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
async function pressThrough(): Promise<void> {
  await press(opener()!);
  await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
  await press(named("Confirm it is you"));
}

describe("the press's answer when a check could not run", () => {
  it("publishDebate reads the 202 as a wait, and a 201 as published", async () => {
    expect(await publishDebate({ publishRun: async () => ({ state: "WAITING_FOR_CHECKS" }) }, "run", GRANT)).toEqual({ kind: "WAITING" });
    expect(await publishDebate({ publishRun: async () => PUBLISHED as never }, "run", GRANT)).toEqual({ kind: "PUBLISHED", visibility: PUBLISHED });
  });

  it("no failure is shown: the mark says it waits for its checks and goes public by itself, with Stop waiting, said aloud", async () => {
    await mountMap(1600);
    await pressThrough();
    expect(scene.presses).toHaveLength(1);
    expect(dialog()).toBeNull();
    const mark = place()!.querySelector("[data-public-stage='WAITING_FOR_CHECKS']")!;
    expect(flat(mark)).toContain(CATALOG["v4.makePublic.waiting"]);
    expect(flat(stopper())).toBe(CATALOG["v4.makePublic.stopWaiting"]);
    expect(opener()).toBeNull();
    expect(said()).toBe(CATALOG["v4.makePublic.waiting"]);
    expect(CATALOG["v4.makePublic.waiting"]).toBe("Publishing is waiting for its checks. It will go public by itself when they pass.");
  });
});

describe("a debate that waits for its checks", () => {
  it("opened while it waits: the same line and no Make public; read again while it waits, and shown public once it went public by itself", async () => {
    scene.visibility = WAITING;
    await mountMap(1600);
    expect(flat(place())).toContain(CATALOG["v4.makePublic.waiting"]);
    expect(opener()).toBeNull();
    const before = scene.readCount;
    await settle(30_000);
    expect(scene.readCount).toBeGreaterThan(before);
    expect(flat(place())).toContain(CATALOG["v4.makePublic.waiting"]);
    scene.visibility = PUBLISHED;
    await settle(30_000);
    expect(place()!.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
  });

  it("Stop waiting: the wait is stopped, nothing more is read while it waits, and Make public is offered again", async () => {
    scene.visibility = WAITING;
    await mountMap(1600);
    scene.visibility = OFFERED;
    await press(stopper()!);
    expect(scene.cancels).toHaveLength(1);
    expect(stopper()).toBeNull();
    expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
    expect(said()).toBe(CATALOG["v4.makePublic.stopped"]);
    const after = scene.readCount;
    await settle(60_000);
    expect(scene.readCount).toBe(after);
  });

  it("a stop that fails says so and keeps the wait on screen", async () => {
    scene.visibility = WAITING;
    scene.cancel = async () => { throw new Error("down"); };
    await mountMap(1600);
    await press(stopper()!);
    expect(said()).toBe(CATALOG["v4.makePublic.stopFailed"]);
    expect(stopper()).not.toBeNull();
  });

  it("a wait the check refused: the line says so, its reasons open as a press's would (kept, so not 'shown only now'), Make public again", async () => {
    scene.visibility = { ...OFFERED, publish_wait: { state: "REFUSED", statement: STATEMENT } };
    await mountMap(1600);
    expect(flat(place()!.querySelector("[data-make-public-wait-ended='REFUSED']"))).toBe(CATALOG["v4.makePublic.waitEnded.REFUSED"]);
    expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
    await press(named(CATALOG["v4.makePublic.why"]!, place()!));
    const open = dialog()!;
    expect(open.querySelector("[data-publish-refused='BLOCK']")).not.toBeNull();
    expect(flat(open)).toContain(CATALOG["v4.makePublic.refused.appeal"]);
    expect(flat(open)).not.toContain(CATALOG["v4.makePublic.refused.onlyNow"]);
    await press(named(CATALOG["v4.makePublic.close"]!, open));
    expect(dialog()).toBeNull();
    // Closing goes back to the mark as it was: Make public is still offered after a refused wait.
    expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
  });

  for (const state of ["NOT_CHECKED", "ENDED", "APPROVAL_REQUIRED"] as const) {
    it(`a wait that ended ${state}: its line, and Make public offered again`, async () => {
      scene.visibility = { ...OFFERED, publish_wait: { state } };
      await mountMap(1600);
      expect(flat(place()!.querySelector(`[data-make-public-wait-ended='${state}']`))).toBe(CATALOG[`v4.makePublic.waitEnded.${state}`]);
      expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
    });
  }

  it("a new press replaces how the last wait ended", async () => {
    scene.visibility = { ...OFFERED, publish_wait: { state: "NOT_CHECKED" } };
    scene.publish = async () => PUBLISHED;
    await mountMap(1600);
    scene.visibility = OFFERED;
    await pressThrough();
    expect(page().querySelector("[data-make-public-wait-ended]")).toBeNull();
    expect(place()!.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
  });
});
