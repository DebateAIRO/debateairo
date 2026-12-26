// @vitest-environment jsdom

import { act, createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { CleanedVersionShownSchema, type CleanedVersionShown, type PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { mount, unmount } from "./task11-harness.js";
import { CATALOG, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The version of a refused debate that can go public (migration 0301), on the owner's own debate page: that it is being prepared, the version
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
const at = (name: string): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>(`[data-make-public-${name}]`);
/** At the top of the page, under the byline; and right after the answer. */
const top = (selector: string): HTMLElement | null => page().querySelector<HTMLElement>(`[data-debate-head] [data-version-place] ${selector}`);
const under = (selector: string): HTMLElement | null => page().querySelector<HTMLElement>(`[data-debate-under-answer] ${selector}`);
const where = (): string => flat(at("where"));
const mark = (): HTMLElement | null => top("[data-public-stage]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const words = (key: string): string => CATALOG[`v4.cleaned.${key}`]!;
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
const facts = (): string => flat(dialog()!.querySelector("ul"));
const opener = (): HTMLButtonElement | null => top("[data-cleaned-open]") as HTMLButtonElement | null;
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

  it("when none can be made, says so at the top, and the reasons of the refusal stay beside Make public, under the answer", async () => {
    Object.assign(scene, { kept: REFUSED, cleaned: { state: "NOT_POSSIBLE" } });
    await mountMap(1600);
    expect(flat(top("[data-cleaned-none]"))).toBe(words("notPossible"));
    expect([top("[data-mark-place]"), under("[data-make-public-why]") === null, under("[data-make-public-open]") === null, at("where")]).toEqual([null, false, false, null]);
  });
});

describe("where a version stands on the page", () => {
  const states: readonly (readonly [string, Record<string, unknown>, string, string])[] = [
    ["being prepared", { kept: REFUSED, cleaned: { state: "PREPARING" } }, "PRIVATE", "preparing"],
    ["ready to be read", { kept: REFUSED, cleaned: READY }, "PRIVATE", "title"],
    ["agreed, not pressed yet", { kept: REFUSED, cleaned: { ...READY, state: "ACCEPTED" } }, "PRIVATE", "title"]
  ];
  it.each([1600, 375] as const)("at %d px each of its states is at the top, between the byline and the answer, and Delete stays under the answer", async (width) => {
    for (const [name, now, stage, word] of states) {
      Object.assign(scene, now);
      await mountMap(width);
      const place = top("[data-mark-place]")!;
      expect([flat(place).includes(words(word)), mark()!.getAttribute("data-public-stage")], name).toEqual([true, stage]);
      const before = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect([before(page().querySelector("[data-debate-byline-row]")!, place), before(place, page().querySelector("[data-debate-under-answer]")!)], name).toEqual([true, true]);
      expect(page().querySelectorAll("[data-mark-place]"), name).toHaveLength(1);
      expect([under("[data-mark-place]"), under("[data-make-public-open]")], name).toEqual([null, null]);
      expect(under("[data-delete-private-open]"), name).not.toBeNull();
      await unmountMap();
    }
  });

  it("while the press for it is on its way, that and Stop waiting are at the top too", async () => {
    Object.assign(scene, { kept: { state: "CHECKING" }, cleaned: { ...READY, state: "ACCEPTED" } });
    await mountMap(1600);
    expect([mark()!.getAttribute("data-public-stage"), top("[data-make-public-stop]") === null, under("[data-mark-place]")]).toEqual(["WAITING_FOR_CHECKS", false, null]);
  });

  it("with no version the place at the top is empty, and Make public, Delete and a press on its way are under the answer", async () => {
    await mountMap(1600);
    const place = page().querySelector("[data-version-place]")!;
    expect([place.childNodes.length, under("[data-make-public-open]") === null, under("[data-delete-private-open]") === null]).toEqual([0, false, false]);
    await unmountMap();
    scene.kept = { state: "CHECKING" };
    await mountMap(1600);
    expect([page().querySelector("[data-version-place]")!.childNodes.length, under("[data-make-public-stop]") === null]).toEqual([0, false]);
  });

  it("closing the version gives focus back to the button at the top; Keep it private takes it under the answer, said by the region that was there", async () => {
    Object.assign(scene, { kept: REFUSED, cleaned: READY });
    scene.answer = async () => { scene.cleaned = { state: "NONE" }; return { state: "SAID" }; };
    await mountMap(1600);
    const said = at("said");
    await press(opener()!);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect([dialog(), document.activeElement === opener()]).toEqual([null, true]);
    await press(opener()!);
    await press(named(words("keepPrivate"), dialog()!));
    expect(document.activeElement).toBe(under("[data-mark-place]"));
    expect([at("said") === said, flat(said)]).toEqual([true, CATALOG["v4.makePublic.stillPrivate"]]);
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

  it.each(["PASSWORD_RESET", "ACCOUNT_RECOVERED", "PASSKEY_REMOVED", "ACCOUNT_LOCKED", "ACCOUNT_CLOSING", "NOT_CHECKED", "TEAM_REFUSED"])(
    "a request that stopped (%s) says why beside the version, which stays on offer; a press is for the version, after the warning and the security check", async (reason) => {
      for (const state of ["OFFERED", "ACCEPTED"]) {
        Object.assign(scene, { cleaned: { ...READY, state }, kept: { state: "ENDED", reason }, pressedFor: [], presses: 0 });
        await mountMap(1600);
        expect([flat(opener()), where(), at("open")], state).toEqual([words("title"), CATALOG[`v4.publishRequest.ended.${reason}`], null]);
        await press(opener()!);
        await press(named(words("publish"), dialog()!));
        await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
        expect(scene.presses, state).toBe(0);
        await press(named("Confirm it is you"));
        expect(scene.pressedFor, state).toEqual([PROPOSAL]);
        await unmountMap();
      }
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

describe("something of the debate changed elsewhere", () => {
  const reads = { visibility: OFFERED as unknown, kept: { state: "NONE" } as unknown, cleaned: { state: "NONE" } as unknown };
  const given = (value: unknown) => value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  const client = { readRunVisibility: () => given(reads.visibility), readPublishRequest: () => given(reads.kept), readCleanedVersion: () => given(reads.cleaned),
    readAccountEmail: async () => ({ pseudonym: "CobaltFalcon4821" }) };
  const published = vi.fn();
  async function shown() {
    Object.assign(reads, { visibility: OFFERED, kept: { state: "NONE" }, cleaned: { state: "NONE" } });
    published.mockClear();
    const at = (round: number) => <V4MakePublic runId="11111111-1111-4111-8111-111111111111" catalog={CATALOG} client={client as never}
      placeRef={createRef<HTMLDivElement>()} onPublished={published} onRemoved={vi.fn()} round={round} />;
    const { host, root } = await mount(at(0));
    await settle();
    let round = 0;
    return { host, end: () => unmount(root, host), again: async (now: Partial<typeof reads>) => {
      Object.assign(reads, now);
      await act(async () => root.render(at(round += 1)));
      await settle();
    } };
  }

  it("the page reads the kept press and the version again too: a refusal and a version of another tab show by themselves, and a version that went goes", async () => {
    const on = await shown();
    expect(on.host.querySelector("[data-make-public-open]")).not.toBeNull();
    await on.again({ kept: REFUSED, cleaned: { state: "PREPARING" } });
    expect(flat(on.host.querySelector("[data-make-public-where]"))).toBe(words("preparing"));
    expect(on.host.querySelector("[data-make-public-why]")).not.toBeNull();
    await on.again({ cleaned: READY });
    expect(flat(on.host.querySelector("[data-cleaned-open]"))).toBe(words("title"));
    await on.again({ kept: { state: "NONE" }, cleaned: { state: "NONE" } });
    expect([on.host.querySelector("[data-cleaned-open]"), on.host.querySelector("[data-make-public-open]") === null]).toEqual([null, false]);
    await on.again({ kept: { state: "CHECKING" } });
    expect(on.host.querySelector("[data-publish-request='CHECKING']")).not.toBeNull();
    await on.end();
  });

  it("no longer offered, the button goes; made public, the page's own read says so and this one says nothing; a read that fails changes and says nothing", async () => {
    const on = await shown();
    await on.again({ visibility: new Error("away"), kept: new Error("away"), cleaned: new Error("away") });
    expect([on.host.querySelector("[data-make-public-open]") === null, flat(on.host)]).toEqual([false, expect.not.stringContaining(CATALOG["v4.publishRequest.lost"]!)]);
    await on.again({ visibility: { state: "PUBLISHED", public_ref: REF, may_publish: false }, kept: { state: "NONE" }, cleaned: { state: "NONE" } });
    expect(published).not.toHaveBeenCalled();
    await on.again({ visibility: { ...OFFERED, may_publish: false } });
    expect(on.host.querySelector("[data-make-public-open]")).toBeNull();
    await on.end();
  });

  it("an open dialog is left alone", async () => {
    const on = await shown();
    await press(on.host.querySelector<HTMLButtonElement>("[data-make-public-open]")!);
    const before = flat(dialog());
    await on.again({ visibility: { ...OFFERED, may_publish: false }, cleaned: READY });
    expect([flat(dialog()), before.length > 0]).toEqual([before, true]);
    await on.end();
  });
});
