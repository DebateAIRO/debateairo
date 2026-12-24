// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { CleanedVersionShownSchema, type CleanedVersionShown, type PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import { CATALOG, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The version of a refused debate that can go public (migration 0299), on the owner's own debate page: that it is being prepared, the version
 * itself with their two answers, and the press for it; in the approved sentences.
 */

const REF = "f1000000-0000-4000-8000-000000000003";
const GRANT = "g".repeat(43);
const OFFERED = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
const STATEMENT = { automated: true, visibility: "PRIVATE", outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS" } as PublicationRefusalStatement;

const scene = vi.hoisted(() => ({
  /** What the site has kept; an Error: the read fails. */
  kept: { state: "NONE" } as Record<string, unknown> | Error,
  visibility: {} as Record<string, unknown> | Error,
  presses: 0,
  /** Each press's answer in turn, the last one again and again. */
  answers: [] as (() => Promise<unknown>)[],
  cancels: 0,
  looks: 0,
  /** The version as the site has it; an Error: this site prepares none. */
  cleaned: { state: "NONE" } as Record<string, unknown> | Error,
  said: [] as unknown[],
  /** What the site answers to their answer, and what it has after it. */
  answer: (): Promise<{ state: string }> => Promise.resolve({ state: "SAID" }),
  /** The last member each press sent: the version it was for. */
  pressedFor: [] as unknown[],
  heard: null as null | (() => void),
  watched: null as unknown
}));

vi.mock("@/lib/v4/useLiveChanges", () => ({
  useLiveChanges: (watch: unknown, heard: () => void) => { scene.watched = watch; scene.heard = heard; }, useLiveLineOpen: () => false
}));
vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  const answer = (value: Record<string, unknown> | Error) => value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  return {
    ...real,
    validateSession: async () => undefined,
    contractClient: {
      ...real.contractClient,
      readOwnPublicDebate: async () => ({ run_id: null }),
      readPublicDebate: async () => { throw new Error("no public copy in this test"); },
      readCleanedVersion: () => answer(scene.cleaned),
      answerCleanedVersion: (_run: string, press: unknown) => { scene.said.push(press); return scene.answer(); },
      publishRun: (_run: string, _grant: string, version?: string | null) => { scene.pressedFor.push(version); const at = Math.min(scene.presses, scene.answers.length - 1); scene.presses += 1; return scene.answers[at]!(); },
      cancelPublishWait: async () => { scene.cancels += 1; scene.kept = { state: "NONE" }; return { state: "CANCELLED" }; },
      readPublicationReview: async () => ({ flagged: true, state: "NONE", categories: ["HATE_SPEECH"], asks_used: 0, may_ask: true, refusal: null }),
      readRunVisibility: () => answer(scene.visibility),
      readPublishRequest: () => { scene.looks += 1; return answer(scene.kept); },
      readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null, pseudonym: "CobaltFalcon4821" }),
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
    <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
      step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
  )
}));

const keptPress = async () => { if ((scene.kept as { state?: string }).state === "NONE") scene.kept = { state: "CHECKING" }; return { state: "WAITING_FOR_CHECKS" }; };
const failing = (status: number, code: string, retryAfterMs: number | null = null) => async (): Promise<never> => {
  throw new ContractHttpError("REQUEST_FAILED" as never, status, code, code, null, null, retryAfterMs);
};
beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  Object.assign(scene, { kept: { state: "NONE" }, visibility: OFFERED, presses: 0, answers: [keptPress], cancels: 0, looks: 0, cleaned: { state: "NONE" }, said: [], pressedFor: [], answer: () => Promise.resolve({ state: "SAID" }) });
});
afterEach(async () => {
  await unmountMap();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const at = (name: string): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>(`[data-debate-head] [data-make-public-${name}]`);
const where = (): string => flat(at("where"));
const mark = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-debate-head] [data-publish-request], [data-debate-head] [data-public-stage]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const words = (key: string): string => CATALOG[`v4.cleaned.${key}`]!;
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
const facts = (): string => flat(dialog()!.querySelector("ul"));
const opener = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-head] [data-cleaned-open]");
const PROPOSAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const READY = CleanedVersionShownSchema.parse({ state: "OFFERED", proposal_id: PROPOSAL,
  changes: [{ reason: "PRIVATE_PERSON", before: "Ilinca bakes at home.", after: "The tenant bakes at home." }, { reason: "SAME_DETAIL", before: "She is Ilinca.", after: null }],
  dropped_sources: [{ title: "Her page", site: "her.example", link: "https://her.example/a" }] }) as Extract<CleanedVersionShown, { state: "OFFERED" }>;
const REFUSED = { state: "ENDED", reason: "REFUSED", statement: STATEMENT };

describe("before the press", () => {
  it("says what happens when something cannot be public, where the site prepares a version; and nothing of it where it does not", async () => {
    await mountMap(1600);
    await press(at("open")!);
    expect(facts()).toContain(words("beforePress"));
    expect(facts()).toContain(CATALOG["v4.makePublic.ownWords"]!);
    await unmountMap();
    scene.cleaned = new ContractHttpError("NOT_FOUND" as never, 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND", null, null, null);
    await mountMap(1600);
    await press(at("open")!);
    expect(facts()).not.toContain(words("beforePress"));
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Confirm it is you"));
    // A server that knows of no versions is not told of one.
    expect(scene.pressedFor).toEqual([undefined]);
  });
});

describe("a version is being prepared", () => {
  it("says so and that the page can be left, offers no second press, and shows by itself when it is ready", async () => {
    Object.assign(scene, { kept: REFUSED, cleaned: { state: "PREPARING" } });
    await mountMap(1600);
    expect(where()).toBe(words("preparing"));
    expect([at("open"), opener()]).toEqual([null, null]);
    // Why it was refused stays there to read.
    expect(at("why")).not.toBeNull();
    scene.cleaned = READY;
    await settle(16_000);
    expect(flat(mark())).toContain(words("waiting"));
    expect(flat(at("said"))).toBe(words("waiting"));
    expect(flat(opener())).toBe(words("title"));
    expect([at("open"), at("where")]).toEqual([null, null]);
  });

  it("when none can be made, says so, and the reasons of the refusal stay", async () => {
    Object.assign(scene, { kept: REFUSED, cleaned: { state: "NOT_POSSIBLE" } });
    await mountMap(1600);
    expect(where()).toBe(words("notPossible"));
    expect(at("why")).not.toBeNull();
  });
});

describe("the version that can go public", () => {
  beforeEach(() => { Object.assign(scene, { kept: REFUSED, cleaned: READY }); });

  it("shows each part as it is and as it would be, with why, what is taken out and the page left out", async () => {
    await mountMap(1600);
    await press(opener()!);
    const box = dialog()!;
    expect(flat(box.querySelector("h2"))).toBe(words("title"));
    expect(flat(box)).toContain(words("intro"));
    const changes = [...box.querySelectorAll("[data-cleaned-change]")].map(flat);
    expect(changes).toHaveLength(2);
    for (const text of [words("reason.PRIVATE_PERSON"), "Ilinca bakes at home.", "The tenant bakes at home."]) expect(changes[0]).toContain(text);
    for (const text of [words("reason.SAME_DETAIL"), "She is Ilinca.", words("takenOut")]) expect(changes[1]).toContain(text);
    expect(flat(box.querySelector("[data-cleaned-source]"))).toBe(`Her page · her.example${words("source")}`);
    expect([...box.querySelectorAll("button")].map(flat)).toEqual([words("keepPrivate"), words("publish")]);
  });

  it("Publish this version: the yes is said, then the usual warning and security check, and the press names the version", async () => {
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("publish"), dialog()!));
    expect(scene.said).toEqual([{ proposal_id: PROPOSAL, answer: "PUBLISH_THIS_VERSION" }]);
    expect([dialog()!.getAttribute("data-make-public-step"), scene.presses]).toEqual(["WARN", 0]);
    expect(facts()).toContain(CATALOG["v4.makePublic.forGood"]!);
    // Not word for word: some of it was changed.
    expect(facts()).not.toContain(CATALOG["v4.makePublic.ownWords"]!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Confirm it is you"));
    expect([scene.presses, scene.pressedFor, dialog()]).toEqual([1, [PROPOSAL], null]);
  });

  it("a warning closed after the yes sends nothing, and the version is still there", async () => {
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("publish"), dialog()!));
    await press(at("cancel") ?? named(CATALOG["v4.makePublic.cancel"]!, dialog()!));
    expect([scene.presses, dialog(), flat(opener())]).toEqual([0, null, words("title")]);
  });

  it.each(["PASSWORD_RESET", "ACCOUNT_RECOVERED", "PASSKEY_REMOVED", "ACCOUNT_LOCKED", "ACCOUNT_CLOSING"])(
    "a request stopped for the account itself (%s) says why and offers no version, not even one agreed to; Make public starts from the debate's own text", async (reason) => {
      for (const state of ["OFFERED", "ACCEPTED"]) {
        Object.assign(scene, { cleaned: { ...READY, state }, kept: { state: "ENDED", reason }, pressedFor: [], presses: 0 });
        await mountMap(1600);
        expect([opener(), where()], state).toEqual([null, CATALOG[`v4.publishRequest.ended.${reason}`]]);
        expect(flat(page().querySelector("[data-debate-head]"))).not.toContain(words("waiting"));
        await press(at("open")!);
        await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
        await press(named("Confirm it is you"));
        expect(scene.pressedFor, state).toEqual([null]);
        await unmountMap();
      }
    });

  it("a request for it that ended because nothing could be checked says so beside the version, which stays", async () => {
    Object.assign(scene, { cleaned: { ...READY, state: "ACCEPTED" }, kept: { state: "ENDED", reason: "NOT_CHECKED" } });
    await mountMap(1600);
    expect([flat(opener()), where()]).toEqual([words("title"), CATALOG["v4.publishRequest.ended.NOT_CHECKED"]]);
  });

  it("Keep it private: it is said, the version goes, and Make public is offered again", async () => {
    scene.answer = async () => { scene.cleaned = { state: "NONE" }; return { state: "SAID" }; };
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("keepPrivate"), dialog()!));
    expect(scene.said).toEqual([{ proposal_id: PROPOSAL, answer: "KEEP_IT_PRIVATE" }]);
    expect([dialog(), opener(), at("open") === null, scene.presses]).toEqual([null, null, false, 0]);
    expect(flat(at("said"))).toBe(CATALOG["v4.makePublic.stillPrivate"]);
    await press(at("open")!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Confirm it is you"));
    expect(scene.pressedFor).toEqual([null]);
  });

  it("a debate that changed meanwhile: nothing goes on to a press, and it is said", async () => {
    scene.answer = async () => { scene.cleaned = { state: "NONE" }; return { state: "OUT_OF_DATE" }; };
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("publish"), dialog()!));
    expect([dialog(), scene.presses, where()]).toEqual([null, 0, CATALOG["v4.publishRequest.ended.ANSWER_CHANGED"]]);
  });

  it("a debate that changed between the yes and the press: the press is not kept, and it is said", async () => {
    scene.answers = [async () => { scene.cleaned = { state: "NONE" }; return failing(409, "CLEANED_VERSION_CHANGED")(); }];
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("publish"), dialog()!));
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Confirm it is you"));
    expect([dialog(), scene.presses, where()]).toEqual([null, 1, CATALOG["v4.publishRequest.ended.ANSWER_CHANGED"]]);
  });

  it("an answer that could not be sent: the version stays open, with the answer to give again", async () => {
    scene.answer = async () => { throw new TypeError("network"); };
    await mountMap(1600);
    await press(opener()!);
    await press(named(words("publish"), dialog()!));
    expect(dialog()!.getAttribute("data-make-public-step")).toBe("VERSION");
    expect(flat(dialog())).toContain(CATALOG["v4.publishRequest.lost"]!);
    expect(named(words("publish"), dialog()!).disabled).toBe(false);
  });
});
