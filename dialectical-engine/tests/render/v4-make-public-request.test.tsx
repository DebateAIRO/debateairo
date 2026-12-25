// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PublishRequestEndReasonSchema, PublishRequestStateSchema, type PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { endedRequestWords, openRequestWords } from "../../apps/ui/lib/publication/publishRequest.js";
import { CATALOG, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * A Make public that the site keeps and finishes by itself (migration 0296), on the owner's own debate page: where it stands is said in
 * the owner's approved words whenever the page is opened, the page follows it without being asked to, and nothing asks for a reload.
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
      publishRun: () => { const at = Math.min(scene.presses, scene.answers.length - 1); scene.presses += 1; return scene.answers[at]!(); },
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
  Object.assign(scene, { kept: { state: "NONE" }, visibility: OFFERED, presses: 0, answers: [keptPress], cancels: 0, looks: 0 });
});
afterEach(async () => {
  await unmountMap();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const at = (name: string): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>(`[data-debate-under-answer] [data-make-public-${name}]`);
const where = (): string => flat(at("where"));
const mark = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-debate-under-answer] [data-publish-request], [data-debate-under-answer] [data-public-stage]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const words = (key: string): string => CATALOG[`v4.publishRequest.${key}`]!;
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
async function pressThrough(): Promise<void> {
  await press(at("open")!);
  await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
  await press(named("Confirm it is you"));
}
const isPublic = (): boolean => page().querySelector("[data-public-stage='PUBLIC']") !== null;

describe("the press", () => {
  it("is kept: the dialog goes, the mark waits to go public and says the page can be left; the page follows it to the end by itself", async () => {
    await mountMap(1600);
    await pressThrough();
    expect(dialog()).toBeNull();
    expect(flat(mark())).toContain(words("waiting"));
    expect(where()).toBe(words("checking"));
    expect(flat(at("said"))).toBe(words("checking"));
    expect(at("open")).toBeNull();
    scene.kept = { state: "PUBLIC", public_ref: REF };
    await settle(2_100);
    expect(isPublic()).toBe(true);
    expect(flat(page().querySelector("[data-made-public-said]"))).toBe("Your debate is public now.");
  });

  it("whose confirmation ran out goes back to the confirmation, says why, and goes on after it", async () => {
    scene.answers = [failing(409, "CONFIRMATION_EXPIRED"), keptPress];
    await mountMap(1600);
    await pressThrough();
    expect(dialog()!.getAttribute("data-make-public-step")).toBe("CONFIRM");
    expect(flat(dialog()!.querySelector("[data-confirmation-ran-out]"))).toBe(CATALOG["v4.signInAgain.confirmationRanOut"]);
    await press(named("Confirm it is you"));
    expect([scene.presses, where()]).toEqual([2, words("checking")]);
  });

  it("whose answer never came: the page looks whether the site has it, and sends it again only when it has not", async () => {
    scene.answers = [failing(504, "GATEWAY_TIMEOUT"), keptPress];
    await mountMap(1600);
    await pressThrough();
    expect(flat(dialog())).toContain(words("lost"));
    await settle(2_100);
    expect([scene.presses, dialog(), where()]).toEqual([2, null, words("checking")]);
  });

  it("whose answer never came, though the site has it: it is not sent twice", async () => {
    scene.answers = [async () => { await keptPress(); throw new TypeError("network"); }];
    await mountMap(1600);
    await pressThrough();
    await settle(2_100);
    expect([scene.presses, dialog(), where()]).toEqual([1, null, words("checking")]);
  });

  it("with no connection at all: nothing is sent into the dark, and the line updates by itself when it is back", async () => {
    scene.answers = [async () => { throw new TypeError("network"); }];
    await mountMap(1600);
    await press(at("open")!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    scene.kept = new TypeError("network");
    scene.visibility = new TypeError("network");
    await press(named("Confirm it is you"));
    await settle(15_000);
    expect(scene.presses).toBe(1);
    expect(flat(dialog())).toContain(words("lost"));
    expect(page().textContent).not.toMatch(/reload/iu);
    scene.kept = { state: "CHECKING" };
    scene.visibility = OFFERED;
    await settle(16_000);
    expect([dialog(), where()]).toEqual([null, words("checking")]);
  });

  it("over the day's limit says when the next one may come; signed out says so, with the way back", async () => {
    scene.answers = [failing(429, "ADMISSION_RATE_LIMITED", 3_600_000), failing(401, "SESSION_REQUIRED")];
    await mountMap(1600);
    await pressThrough();
    expect(flat(dialog())).toMatch(/You pressed Make public 10 times in one day, and that is the limit\. You can press it again after .*\d.*\./u);
    await press(named(CATALOG["v4.makePublic.close"]!, dialog()!));
    await pressThrough();
    expect(flat(dialog())).toContain(words("signedOut"));
    expect(dialog()!.querySelector("a")!.getAttribute("href")).toMatch(/^\/login\?next=/u);
  });

  it("while publishing is switched off: the button goes, and comes back by itself", async () => {
    scene.answers = [failing(503, "PUBLICATION_UNAVAILABLE")];
    await mountMap(1600);
    await press(at("open")!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    scene.visibility = { ...OFFERED, may_publish: false };
    await press(named("Confirm it is you"));
    expect([dialog(), where(), at("open")]).toEqual([null, words("switchedOff"), null]);
    await settle(16_000);
    expect(at("open")).toBeNull();
    scene.visibility = OFFERED;
    await settle(16_000);
    expect(at("open")).not.toBeNull();
    expect(at("where")).toBeNull();
  });
});

describe("where it stands, whenever the page is opened", () => {
  it("each open state in its approved words, with Stop waiting; 'With our team' only once a person has to read it", async () => {
    for (const [kept, title, line] of [
      [{ state: "CHECKING" }, words("waiting"), words("checking")],
      [{ state: "WAITING_FOR_AIS", next_try_at: new Date(Date.now() + 230_000).toISOString() }, words("waiting"), words("busyFor").replace("{minutes}", "4")],
      [{ state: "WAITING_FOR_AIS", next_try_at: null }, words("waiting"), words("busy")],
      // Our own failure has no sentence: the mark alone, and not a word of busy AIs.
      [{ state: "WAITING_FOR_SITE" }, words("waiting"), "We have a problem on our side, so this takes longer. We keep trying by ourselves. You don't need to do anything."],
      [{ state: "NEEDS_TEAM" }, words("waiting"), words("marked")],
      [{ state: "WITH_TEAM" }, words("withTeam"), words("withTeamLine")]
    ] as const) {
      PublishRequestStateSchema.parse(kept);
      scene.kept = kept;
      await mountMap(1600);
      expect(flat(mark()), kept.state).toContain(title);
      expect(where()).toBe(line);
      expect([at("open"), at("stop") !== null]).toEqual([null, true]);
      expect(scene.watched).toMatchObject({ runId: expect.any(String) });
      await unmountMap();
    }
  });

  it("the minutes are said only when there is more than one, so a wait that is nearly over never reads '1 minutes'", () => {
    const now = Date.parse("2026-12-23T10:00:00.000Z");
    const line = (seconds: number) => openRequestWords({ state: "WAITING_FOR_AIS", next_try_at: new Date(now + seconds * 1_000).toISOString() }, CATALOG, now)!.line;
    expect([line(61), line(60), line(-5)]).toEqual([words("busyFor").replace("{minutes}", "2"), words("busy"), words("busy")]);
  });

  it("a debate the check marked: Ask for approval opens the team's panel, over a debate that still waits to go public", async () => {
    scene.kept = { state: "NEEDS_TEAM" };
    await mountMap(1600);
    expect(flat(at("ask"))).toBe(publicEnglish["public.publicationReview.askButton"]);
    await press(at("ask")!);
    expect(dialog()!.querySelector("[data-publish-approval]")).not.toBeNull();
    expect(flat(dialog()!.querySelector("h2"))).toBe(words("waiting"));
    await press(named(CATALOG["v4.makePublic.close"]!, dialog()!));
    expect(where()).toBe(words("marked"));
  });

  it("looks again by itself, at once when the server says something changed, and not at all in a tab nobody sees", async () => {
    scene.kept = { state: "CHECKING" };
    await mountMap(1600);
    const opened = scene.looks;
    await settle(15_100);
    expect(scene.looks).toBe(opened + 1);
    scene.kept = { state: "WITH_TEAM" };
    await act(async () => scene.heard!());
    await settle();
    expect(where()).toBe(words("withTeamLine"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    const hidden = scene.looks;
    await settle(120_000);
    expect(scene.looks).toBe(hidden);
    scene.kept = { state: "PUBLIC", public_ref: REF };
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(isPublic()).toBe(true);
  });

  it("opened in a tab nobody sees it does not go on looking, and looks at once when the tab is seen", async () => {
    scene.kept = { state: "CHECKING" };
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await mountMap(1600);
    const opened = scene.looks;
    await settle(120_000);
    expect(scene.looks).toBe(opened);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(scene.looks).toBe(opened + 1);
  });

  it("a connection lost says so, keeps looking, and goes back to where it stands", async () => {
    scene.kept = { state: "CHECKING" };
    await mountMap(1600);
    scene.kept = new TypeError("network");
    await settle(15_100);
    expect(where()).toBe(words("lost"));
    scene.kept = { state: "CHECKING" };
    await settle(15_100);
    expect(where()).toBe(words("checking"));
  });

  it("Stop waiting stops it, and Make public is there again", async () => {
    scene.kept = { state: "WAITING_FOR_AIS", next_try_at: null };
    await mountMap(1600);
    await press(at("stop")!);
    expect([scene.cancels, where(), at("open") !== null]).toEqual([1, "", true]);
    expect(flat(at("said"))).toBe(CATALOG["v4.makePublic.stopped"]);
  });
});

describe("how it ended", () => {
  it("each reason that has a sentence says it, and Make public is offered again; the others say nothing untrue", async () => {
    const spoken: string[] = [];
    for (const reason of PublishRequestEndReasonSchema.options) {
      if (reason === "REFUSED") continue;
      scene.kept = { state: "ENDED", reason };
      await mountMap(1600);
      const line = where();
      if (line !== "") spoken.push(reason);
      expect(line).toBe(reason === "PEN_NAME_CHANGED" ? words(`ended.${reason}`).replace("{name}", "CobaltFalcon4821")
        : reason === "REMOVED" ? CATALOG["v4.makePublic.removed"] : words(`ended.${reason}`) ?? "");
      expect(line).not.toMatch(/undefined|v4\.|\{/u);
      expect(at("open"), reason).not.toBeNull();
      await unmountMap();
    }
    expect(spoken).toEqual(["TEAM_REFUSED", "ANSWER_CHANGED", "PEN_NAME_CHANGED", "PASSKEY_REMOVED", "PASSWORD_RESET", "ACCOUNT_RECOVERED", "ACCOUNT_CLOSING", "ACCOUNT_LOCKED",
      "REMOVED", "DELETED", "NOT_ALLOWED", "NOT_CHECKED"]);
  });

  it.each([
    ["ACCOUNT_LOCKED", "Your account is locked, so your debate stays private."],
    ["NOT_ALLOWED", "This debate can't be made public, so it stays private."],
    ["PASSWORD_RESET", "Your password was reset after you pressed Make public. To be sure it was you, we stopped. Press Make public to start again."],
    ["ACCOUNT_RECOVERED", "Your account was recovered after you pressed Make public. To be sure it was you, we stopped. Press Make public to start again."]
  ] as const)("%s says exactly why, and that alone", async (reason, line) => {
    scene.kept = { state: "ENDED", reason };
    await mountMap(1600);
    expect(where()).toBe(line);
  });

  it("the same text pressed again after a refusal says that it was not checked again, with the reasons it was refused for", async () => {
    scene.kept = { state: "ENDED", reason: "REFUSED", statement: STATEMENT, same_text: true };
    await mountMap(1600);
    expect(where()).toBe("Not published: this is the same text that our check did not allow before, so we did not check it again. It stays private. If you change the text, we check it again.");
    expect(at("open")).not.toBeNull();
    await press(at("why")!);
    expect(dialog()!.querySelector("[data-publish-refused='BLOCK']")).not.toBeNull();
  });

  it("a wait the release before opened after it ended is what the page shows, and it can be stopped", async () => {
    scene.kept = { state: "ENDED", reason: "ANSWER_CHANGED" };
    scene.visibility = { ...OFFERED, publish_wait: { state: "WAITING" } };
    await mountMap(1600);
    expect(flat(mark())).toContain(CATALOG["v4.makePublic.waiting"]);
    expect([where(), at("open"), at("stop") !== null]).toEqual(["", null, true]);
  });

  it("a refusal keeps its reasons, however often the page is opened; the team's refusal opens the team's words", async () => {
    scene.kept = { state: "ENDED", reason: "REFUSED", statement: STATEMENT };
    for (let visits = 0; visits < 2; visits += 1) {
      await mountMap(1600);
      expect(where()).toBe(CATALOG["v4.makePublic.waitEnded.REFUSED"]);
      await press(at("why")!);
      expect(dialog()!.querySelector("[data-publish-refused='BLOCK']")).not.toBeNull();
      await unmountMap();
    }
    scene.kept = { state: "ENDED", reason: "TEAM_REFUSED" };
    await mountMap(1600);
    expect(where()).toBe("Not published: a person on our team read your debate and did not approve it. It stays private.");
    expect(document.querySelectorAll("[data-make-public-why]")).toHaveLength(1);
    expect(at("where")!.compareDocumentPosition(at("why")!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    await press(at("why")!);
    expect(dialog()!.querySelector("[data-publish-approval]")).not.toBeNull();
    expect(flat(dialog()!.querySelector("h2"))).toBe(CATALOG["v4.makePublic.notPublishedTitle"]);
  });

  it("an ending is not taken for the next press's, and a debate the check removed leaves the page", async () => {
    scene.kept = { state: "ENDED", reason: "ANSWER_CHANGED" };
    scene.answers = [failing(504, "GATEWAY_TIMEOUT"), async () => { scene.kept = { state: "CHECKING" }; return { state: "WAITING_FOR_CHECKS" }; }];
    await mountMap(1600);
    await pressThrough();
    await settle(2_100);
    expect([scene.presses, where()]).toEqual([2, words("checking")]);
    scene.kept = { state: "ENDED", reason: "REMOVED" };
    await settle(16_000);
    expect(page().querySelector("[data-removed-by-check='NOTICE']")).not.toBeNull();
  });
});

describe("the words", () => {
  it("have their Romanian, with the same places to fill, and never ask for a reload or to ask the question again", () => {
    const ro = romanian as Record<string, string>;
    const mine = Object.entries(CATALOG).filter(([key]) => key.startsWith("v4.publishRequest."));
    expect(mine).toHaveLength(25);
    expect(mine.filter(([key, text]) => ro[key] === text).map(([key]) => key)).toEqual([]);
    for (const [key, text] of mine) {
      expect(ro[key]!.match(/\{\w+\}/gu) ?? [], key).toEqual(text.match(/\{\w+\}/gu) ?? []);
      expect(text, key).not.toMatch(/reload|refresh|ask (?:the question|it) again/iu);
    }
    expect(endedRequestWords({ state: "CHECKING" }, CATALOG, null)).toBeNull();
  });
});
