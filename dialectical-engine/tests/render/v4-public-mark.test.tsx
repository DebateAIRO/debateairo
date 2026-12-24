// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  branch, buttonNamed, CATALOG, click, expandBranch, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle, tray, typeInto, unmountMap
} from "./v4-debate-harness.js";

/*
 * V4 screen review (owner picks 3 Nov 2026): a debate with a public page says so under its question, in one small grey line with a globe mark:
 * "Public · See its page · Copy link" (journey-f20, public-f26; on a phone the share sheet), or the stage before or after the check once the server says
 * it; and before the person's own words go on that page, "This will be public." under the own-view box and "This adds to your public debate." in the tray.
 * A private debate (PRIVATE, or a read that fails) shows none of it: the page never guesses Free or paid.
 */
const visibility = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<Record<string, unknown> & { contractClient: Record<string, unknown> }>();
  return { ...real, contractClient: { ...real.contractClient, readRunVisibility: (...args: unknown[]) => visibility.read(...args) } };
});
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

import { V4PublicMark, V4PublicMarkFor } from "../../apps/ui/components/v4/V4PublicMark.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import type { PublicStage } from "../../apps/ui/lib/v4/publicState.js";
import { createBrowserContractClient } from "@/lib/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REF = "f1000000-0000-4000-8000-000000000001";
let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); }); };
async function show(stage: PublicStage | null): Promise<HTMLDivElement> {
  if (host === null) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<V4PublicMark stage={stage} catalog={CATALOG} />));
  return host;
}
const line = (): HTMLElement | null => host!.querySelector(".v4PublicMark");
/** Migration 0206: the kept-private line itself, and the three facts every refusal says under it. */
const why = (): HTMLElement | null => host!.querySelector(".v4PublicMark [data-refusal-why]");
const factsOf = (element: Element): string[] => [...element.querySelectorAll("[data-refusal-facts] p")].map((fact) => fact.textContent ?? "");
const FACTS = [CATALOG["v4.makePublic.refused.automated"], CATALOG["v4.makePublic.stillPrivate"], CATALOG["v4.makePublic.refused.appeal"]];
const clipboard = { writeText: vi.fn() };
/** What the API answers its owner for a Free debate the publication check refused (migration 0189). */
const KEPT_PRIVATE_ANSWER = Object.freeze({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" });
/**
 * The website's own browser client (the same-origin proxy and the contract's strict read) over one canned API answer, so
 * the page meets the field exactly as the API sends it. Records each address the page asked.
 */
function websiteClientAnswering(body: unknown, asked: string[]) {
  return createBrowserContractClient(async (input) => {
    asked.push(String(input));
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
}

beforeEach(() => {
  clipboard.writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  visibility.read = vi.fn(async () => ({ state: "PRIVATE", public_ref: null }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(window, "matchMedia");
});

describe("the globe line", () => {
  it("nothing for a private debate", async () => {
    await show(null);
    expect(line()).toBeNull();
  });

  it("public: \"Public\", \"See its page\", \"Copy link\"; Copy link copies the page's own address and says so", async () => {
    await show({ kind: "PUBLIC", publicRef: REF });
    // The redesign (18-public-help.js .pd-by): the globe in a pair tile, then the parts set apart by the row's gap, with no
    // middle dots between them (the design's rule); not on paper.
    expect(line()!.textContent).toBe("Public See its page Copy link");
    expect(line()!.classList.contains("pd-by")).toBe(true);
    expect(line()!.classList.contains("mp-sNoPrint")).toBe(true);
    expect(line()!.querySelector(".tile.pair.sm")!.getAttribute("aria-hidden")).toBe("true");
    expect(line()!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    expect(line()!.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/public/debate/${REF}`);
    expect(line()!.querySelector("[role=status]")!.textContent).toBe(CATALOG["v4.publicMark.linkCopied"]);
    clipboard.writeText = vi.fn(async () => { throw new Error("denied"); });
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(line()!.querySelector("[role=status]")!.textContent).toBe(CATALOG["v4.publicMark.copyFailed"]);
  });

  it("question 35 A, in both places: a second Copy link clears the line first, so 'Link copied.' is said anew and read out again", async () => {
    await show({ kind: "PUBLIC", publicRef: REF });
    const status = (): string => line()!.querySelector("[role=status]")!.textContent ?? "";
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(status()).toBe(CATALOG["v4.publicMark.linkCopied"]);
    // The second press: while the copy is under way the line is empty, then it says "Link copied." again. Setting the same
    // words twice would change nothing on the page, and a screen reader would say nothing the second time.
    let release: () => void = () => undefined;
    clipboard.writeText = vi.fn(() => new Promise<undefined>((done) => { release = () => done(undefined); }));
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(status()).toBe("");
    await act(async () => release());
    await flush();
    expect(status()).toBe(CATALOG["v4.publicMark.linkCopied"]);
  });

  it("on a phone, Copy link opens the phone's own share sheet; closing the sheet says nothing", async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(window, "matchMedia", { value: (query: string) => ({ matches: query === "(pointer: coarse)" }), configurable: true });
    await show({ kind: "PUBLIC", publicRef: REF });
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(share).toHaveBeenCalledWith({ url: `${window.location.origin}/public/debate/${REF}` });
    expect(clipboard.writeText).not.toHaveBeenCalled();
    const closed = Object.assign(new Error("closed"), { name: "AbortError" });
    Object.defineProperty(navigator, "share", { value: vi.fn(async () => { throw closed; }), configurable: true });
    await act(async () => { buttonNamed(CATALOG["v4.publicMark.copyLink"]!, host!).click(); });
    await flush();
    expect(line()!.querySelector("[role=status]")!.textContent).toBe("");
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it("the stages before and after the check, once the server says them; a change shows at once with the 1-second highlight", async () => {
    await show({ kind: "WILL_BE_PUBLIC" });
    expect(line()!.textContent).toBe(CATALOG["v4.publicMark.WILL_BE_PUBLIC"]);
    // ACCESS-16: one region that stays on the page says a later stage out loud; the first is read with the page.
    const said = (): Element => host!.querySelector("[data-public-stage-said]")!;
    expect(said().getAttribute("role")).toBe("status");
    expect(said().textContent).toBe("");
    expect(line()!.classList.contains("v4Highlight")).toBe(false);
    await show({ kind: "BEING_CHECKED" });
    expect(line()!.textContent).toBe(CATALOG["v4.publicMark.BEING_CHECKED"]);
    expect(line()!.classList.contains("v4Highlight")).toBe(true);
    expect(said().textContent).toBe(CATALOG["v4.publicMark.BEING_CHECKED"]);
    await show({ kind: "PUBLIC", publicRef: REF });
    expect(said().textContent).toBe(CATALOG["v4.publicMark.public"]);
    await show({ kind: "KEPT_PRIVATE" });
    expect(why()!.textContent).toBe(CATALOG["v4.publicMark.KEPT_PRIVATE"]);
    expect(factsOf(line()!)).toEqual(FACTS);
  });

  it("a page that only knows the debate (the report) reads its state itself", async () => {
    visibility.read = vi.fn(async () => ({ state: "PUBLISHED", public_ref: REF }));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<V4PublicMarkFor runId="11111111-1111-4111-8111-111111111111" catalog={CATALOG} />));
    await flush();
    expect(visibility.read).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
    expect(line()!.getAttribute("data-public-stage")).toBe("PUBLIC");
    await act(async () => root!.render(<V4PublicMarkFor runId={null} catalog={CATALOG} />));
    expect(line()).toBeNull();
  });

  it("the owner's Free debate the check kept private: the API's own answer, read through the website's client, shows the kept-private line", async () => {
    const asked: string[] = [];
    const client = websiteClientAnswering(KEPT_PRIVATE_ANSWER, asked);
    visibility.read = vi.fn((runId: string) => client.readRunVisibility(runId));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const runId = "11111111-1111-4111-8111-111111111111";
    await act(async () => root!.render(<V4PublicMarkFor runId={runId} catalog={CATALOG} />));
    await flush();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.endsWith(`/v1/runs/${runId}/visibility`)).toBe(true);
    expect(line()!.getAttribute("data-public-stage")).toBe("KEPT_PRIVATE");
    expect(why()!.textContent).toBe("Kept private: it did not pass the check, so it has no public page.");
    expect(factsOf(line()!)).toEqual(FACTS);
    expect(line()!.querySelector("a")).toBeNull();
  });

  // Migration 0206: why, from the codes of the check's record, as the API sends it beside KEPT_PRIVATE; never anything of the text.
  it.each([
    ["personal details", { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" },
      "Kept private: the check refused it, or could not confirm it may be public, because of details that could identify a person, so it has no public page."],
    ["the content rules", { grounds: ["CONTENT"], certainty: "REFUSED_OR_DOUBTED" },
      "Kept private: the check refused it, or could not confirm it may be public, under our content rules, so it has no public page."],
    ["a mix", { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" },
      "Kept private: the check refused it, or could not confirm it may be public, because of details that could identify a person and under our content rules, so it has no public page."],
    ["could not confirm, personal details", { grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" },
      "Kept private: the check could not confirm that it holds no details that could identify a person, so it has no public page."],
    ["could not confirm, no rule named", { grounds: [], certainty: "DOUBTED" }, "Kept private: the check could not confirm that it may be made public, so it has no public page."]
  ] as const)("kept private for %s: the API's own answer, read through the website's client, says why, with the three facts", async (_label, reason, said) => {
    const asked: string[] = [];
    const client = websiteClientAnswering({ ...KEPT_PRIVATE_ANSWER, public_stage_reason: reason }, asked);
    visibility.read = vi.fn((runId: string) => client.readRunVisibility(runId));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<V4PublicMarkFor runId="11111111-1111-4111-8111-111111111111" catalog={CATALOG} />));
    await flush();
    expect(why()!.textContent).toBe(said);
    expect(factsOf(line()!)).toEqual(FACTS);
  });

  it("a reason the contract does not know is left out, never guessed: the line says only that it did not pass", async () => {
    visibility.read = vi.fn(async () => ({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE", public_stage_reason: { grounds: ["NAMES"], certainty: "REFUSED_OR_DOUBTED" } }));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<V4PublicMarkFor runId="11111111-1111-4111-8111-111111111111" catalog={CATALOG} />));
    await flush();
    expect(why()!.textContent).toBe(CATALOG["v4.publicMark.KEPT_PRIVATE"]);
  });
});

describe("on the map", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  it("a public debate: the line under the question, \"This will be public.\" under the own-view box, the tray says it adds to the public debate", async () => {
    visibility.read = vi.fn(async () => ({ state: "PUBLISHED", public_ref: REF }));
    const runId = await mountMap();
    await settle();
    expect(visibility.read).toHaveBeenCalledWith(runId);
    const mark = page().querySelector(".v4PublicMark")!;
    // The page's one "Copy link" is at the end side of the block under the answer; the mark says the state and leads to the public page.
    expect(mark.textContent?.trim()).toBe("Public See its page");
    expect(page().querySelectorAll("[data-debate-under-answer] [data-public-copy-link]")).toHaveLength(1);
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")!.textContent).toBe("This will be public.");
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Pumped hydro could carry a windless week.");
    await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
    // dig-f4: the tray shows from the second pick; with two it says the dig adds to the public debate (public-f26).
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    expect(tray()!.textContent).toContain("This adds to your public debate.");
  });

  // The wave-2 review (4 Nov, lib/v4/publicNotes.ts): the notes follow the debate's own state, never the person's plan today.
  it("a Free person's private debate (a paid one from before, or one the check kept private) never says it will be public", async () => {
    harness.planTier = "free";
    harness.freePublicNotice = true;
    visibility.read = vi.fn(async () => ({ state: "PRIVATE" }));
    await mountMap();
    await settle();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    await unmountMap();
    // A debate that ran on Free, which the check kept private (the server's optional stage): nothing either.
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, {}, "FREE");
    visibility.read = vi.fn(async () => ({ state: "PRIVATE", public_stage: "KEPT_PRIVATE" }));
    await mountMap(1600, runId);
    await settle();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    expect(page().textContent).not.toContain(CATALOG["v4.publicMark.addsToPublic"]);
  });

  it("the owner's map of a Free debate the check kept private: the API's own answer puts the kept-private line under the question, and nothing says it will be public", async () => {
    harness.planTier = "free";
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, {}, "FREE");
    const asked: string[] = [];
    const client = websiteClientAnswering(KEPT_PRIVATE_ANSWER, asked);
    visibility.read = vi.fn((id: string) => client.readRunVisibility(id));
    await mountMap(1600, runId);
    await settle();
    expect(asked.some((address) => address.endsWith(`/v1/runs/${runId}/visibility`))).toBe(true);
    const mark = page().querySelector(".v4PublicMark")!;
    expect(mark.getAttribute("data-public-stage")).toBe("KEPT_PRIVATE");
    expect(mark.querySelector("[data-refusal-why]")!.textContent).toBe(CATALOG["v4.publicMark.KEPT_PRIVATE"]);
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    expect(page().textContent).not.toContain(CATALOG["v4.publicMark.addsToPublic"]);
  });

  it("a debate that ran on Free whose state says only private: dig-f26's own 'may' line under the box, and nothing in the tray", async () => {
    harness.planTier = "free";
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, {}, "FREE");
    visibility.read = vi.fn(async () => ({ state: "PRIVATE" }));
    await mountMap(1600, runId);
    await settle();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")!.textContent).toBe(CATALOG["v4.suggest.ownViewPublic"]);
    expect(page().textContent).not.toContain(CATALOG["v4.publicMark.willBePublic"]);
    expect(page().textContent).not.toContain(CATALOG["v4.publicMark.addsToPublic"]);
  });

  it("a private debate: no mark unless the read offers Make public, then only its quiet Private mark; a read that fails: no line", async () => {
    await mountMap();
    await settle();
    expect(page().querySelector(".v4PublicMark")).toBeNull();
    await unmountMap();
    visibility.read = vi.fn(async () => ({ state: "PRIVATE", public_ref: null, may_publish: true }));
    await mountMap();
    await settle();
    expect([...page().querySelectorAll(".v4PublicMark")].map((mark) => mark.getAttribute("data-public-stage"))).toEqual(["PRIVATE"]);
    await unmountMap();
    visibility.read = vi.fn(async () => { throw new Error("offline"); });
    await mountMap();
    await settle();
    expect(page().querySelector(".v4PublicMark")).toBeNull();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    expect(harness.submit).not.toHaveBeenCalled();
  });

  // A public debate whose own page holds a private dig of its author (`Answer.holds_private_dig`): the server keeps every dig from there
  // private, so no box says it goes public.
  const GOES_PUBLIC = ["v4.publicMark.willBePublic", "v4.publicMark.addsToPublic", "v4.suggest.ownViewPublic"].map((key) => CATALOG[key]!);
  const onlyYou = (within: Element): HTMLElement | null => within.querySelector<HTMLElement>("[data-dig-only-you]");
  const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
  /** What stands under the panel's dig button, once: who sees the dig, why it stays private, and the way to the public debate. */
  const panelSaysOnlyYou = (): void => {
    expect(panel().querySelectorAll("[data-dig-only-you]")).toHaveLength(1);
    const note = onlyYou(panel())!;
    expect(note.textContent).toBe(["v4.privateCopy.dig.onlyYou", "v4.privateCopy.dig.fromHoldingPage", "v4.privateCopy.toPublic"].map((key) => CATALOG[key]!).join(" "));
    expect(note.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    expect(digButton().compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  };
  const writeOwnView = async (text: string): Promise<void> => {
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, text);
  };

  it("a page that holds a private dig says, on a path and on a card, that only you will see the next one, links to the public debate, and never says it goes public", async () => {
    for (const tier of ["premium", "free"] as const) {
      harness.planTier = tier;
      visibility.read = vi.fn(async () => ({ state: "PUBLISHED", public_ref: REF }));
      const runId = crypto.randomUUID();
      harness.answer = seededAnswer(runId, { holds_private_dig: true }, tier === "free" ? "FREE" : "PAID");
      await mountMap(1600, runId);
      await settle();
      // The head says who asked, never that the page is the public debate, and shows no upvote count; the mark under the answer still
      // speaks of the debate, which is public.
      const byline = page().querySelector("[data-debate-head] [data-public-byline]")!;
      expect(byline.textContent).toBe(CATALOG["v4.head.askedByYou"]!.replace("{date}", formatDate("en", harness.answer!.as_of, { dateStyle: "long" })));
      expect(page().querySelector("[data-debate-head] [data-public-votes]")).toBeNull();
      expect(page().querySelector(".v4PublicMark")!.textContent?.trim()).toBe("Public See its page");
      expect(page().querySelectorAll("[data-debate-under-answer] [data-public-copy-link]")).toHaveLength(1);
      // A card under the main question, ticked, then not.
      const card = (): HTMLInputElement => panel().querySelector<HTMLInputElement>(".mp-pRows input[type=checkbox]")!;
      await click(card());
      panelSaysOnlyYou();
      await click(card());
      // A path, with a view of the person's own written, then in the tray with a second pick.
      await openPath(PATHS.renew);
      panelSaysOnlyYou();
      await writeOwnView("Pumped hydro could carry a windless week.");
      expect(panel().querySelector("[data-public-will-be]")).toBeNull();
      await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
      await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
      expect(tray()).not.toBeNull();
      for (const words of GOES_PUBLIC) expect(page().textContent).not.toContain(words);
      // An open point of the path.
      await expandBranch(PATHS.renew);
      await click(branch(PATHS.renew).querySelector<HTMLElement>(".m4MapLeafOpen .m4MapOpenMain")!);
      panelSaysOnlyYou();
      for (const words of GOES_PUBLIC) expect(page().textContent).not.toContain(words);
      await unmountMap();
      resetHarness();
    }
  });

  it("a page without one is exactly as today", async () => {
    visibility.read = vi.fn(async () => ({ state: "PUBLISHED", public_ref: REF }));
    await mountMap();
    await settle();
    expect(onlyYou(page())).toBeNull();
    await openPath(PATHS.renew);
    await writeOwnView("Pumped hydro could carry a windless week.");
    expect(panel().querySelector("[data-public-will-be]")!.textContent).toBe(CATALOG["v4.publicMark.willBePublic"]);
    expect(onlyYou(page())).toBeNull();
    await unmountMap();
    // Nor does a private debate, where everything is the person's alone anyway.
    visibility.read = vi.fn(async () => ({ state: "PRIVATE" }));
    await mountMap();
    await settle();
    await openPath(PATHS.renew);
    expect(onlyYou(page())).toBeNull();
  });

  it("a debate dug in private that goes public while its page is open: the answer is read again, so the page stops saying that a dig goes public", async () => {
    const runId = crypto.randomUUID();
    // No page is being read for a path, so nothing else reads this answer again.
    const quiet = (extra: Parameters<typeof seededAnswer>[1] = {}): ReturnType<typeof seededAnswer> => {
      const answer = seededAnswer(runId, extra);
      return { ...answer, web: { ...answer.web!, paths: answer.web!.paths.map((path) => ({ ...path, other_pages: [] })) } };
    };
    harness.answer = quiet();
    let state: Record<string, unknown> = { state: "PRIVATE", public_stage: "BEING_CHECKED" };
    visibility.read = vi.fn(async () => state);
    await mountMap(1600, runId);
    await settle();
    const reads = harness.loadAnswer.mock.calls.length;
    await openPath(PATHS.renew);
    expect(onlyYou(page())).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_100); });
    await settle();
    expect(harness.loadAnswer.mock.calls.length, "nothing reads it again while the debate is private").toBe(reads);
    harness.fresh = quiet({ holds_private_dig: true });
    state = { state: "PUBLISHED", public_ref: REF };
    await act(async () => { await vi.advanceTimersByTimeAsync(30_100); });
    await settle();
    expect(harness.loadAnswer.mock.calls.length).toBe(reads + 1);
    panelSaysOnlyYou();
    await writeOwnView("Pumped hydro could carry a windless week.");
    for (const words of GOES_PUBLIC) expect(page().textContent).not.toContain(words);
  });
});
