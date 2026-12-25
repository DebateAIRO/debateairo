// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, ContractHttpError, type Answer, type RunProjection, type RunVisibility } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";
import { branch, buttonNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, text, typeInto, unmountMap }
  from "./v4-debate-harness.js";

/*
 * A person's own debate follows what happens elsewhere by itself: a path written again, a dig that landed, "Make public" pressed on the
 * phone, its delete, a sign-out. The tab's line says that something changed, and the page reads itself again, quietly; nothing a person is
 * writing is thrown away. The line, the page and its parts are the real ones; the server is stood in, texts are made up.
 */
const api = vi.hoisted(() => ({
  answer: null as unknown as (runId: string) => Promise<unknown>,
  visibility: null as unknown as () => unknown,
  changes: null as unknown as () => unknown,
  /** Where the person's own Delete of it stands, as the server says it. */
  deletion: null as unknown as () => unknown,
  /** The end-of-debate check removed it, and its owner was not told yet. */
  removed: false,
  /** The AI's words for linked cards. */
  combine: null as unknown as () => Promise<unknown>,
  session: null as unknown as () => Promise<unknown>,
  /** Every read made with the person's session, by name. */
  reads: [] as string[],
  loads: 0
}));
const client = vi.hoisted(() => {
  const read = (name: string, answer: (...args: never[]) => unknown) => async (...args: unknown[]) => { api.reads.push(name); return answer(...(args as never[])); };
  return {
    readSession: read("session", () => api.session()),
    readRunAnswer: read("answer", (runId: string) => api.answer(runId)),
    readRunVisibility: read("visibility", () => api.visibility()),
    readOwnerPublicChanges: read("changes", () => api.changes()),
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 30, offset: 0, total: 0 }),
    startPathCombine: () => api.combine(),
    readDebateDeletion: async () => api.deletion(),
    takeRemovalNotice: async () => ({ notice: api.removed }),
    deletePrivateDebate: async () => ({ status: "PENDING" }),
    readAccountEmail: read("account", () => ({ pseudonym: null })),
    readPublicDebate: read("public", () => { throw new Error("not read here"); })
  };
});
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));
vi.mock("@/lib/v4/privateCopy", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => (on ? { kind: "ANSWERED", offered: false } : null) }));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown> & { contractClient: object }>();
  return { ...real, contractClient: { ...real.contractClient, ...client }, validateSession: () => namesWho(() => client.readSession()) };
});
// The security check stands in as one press that confirms (its own tests run the real one).
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: object; onConfirmed: (result: unknown) => void }) => (
    <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
      step_up_grant: { ...props.authorization, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
  )
}));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: async () => { api.loads += 1; } }));

import { DocumentTitle } from "../../apps/ui/components/DocumentTitle.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { LINGER_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { signInDialogIsOver, signInDialogOpens } from "../../apps/ui/lib/signInMoment.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { PUBLIC_STAGE_REREAD_MS } from "../../apps/ui/lib/v4/publicState.js";
import { READ_AGAIN_MS } from "../../apps/ui/lib/v4/liveReading.js";
import { DELETION_READ_MS } from "../../apps/ui/components/v4/V4DeletionState.js";
import publicEnglish from "../../apps/ui/messages/en/public.json";
import { DIG_UNDO_MS, dropAllDigs, readDigUndo } from "../../apps/ui/lib/v4/digUndo.js";

const RUN = "00000000-0000-4000-8000-0000000000a1";
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
/** What stands in the seeded debate, and what a dig made elsewhere wrote in its place. */
const NEW_WORDS = "Zimnicea could store wind for nine days in old salt mines.";
const NEWER_WORDS = "Zimnicea could store wind for twelve days in new salt mines.";
const VIEW = "Do not forget the farmers of Teleorman.";

let line: LiveLineStandIn;
let visibility: DocumentVisibilityState = "visible";
let cookie = "";
let oldWords: string;

const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await pass(0); };
const SESSION = (letter: string): string => `__Host-debateai-csrf=${letter.repeat(43)}`;
const signIn = (letter: string, account: string): void => {
  cookie = SESSION(letter);
  api.session = async () => ({ asker_id: account });
};
const signOutElsewhere = (): void => {
  cookie = "";
  api.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
};
/** What another tab's message, that who is signed in changed, does in this one. */
async function anotherTabSays(): Promise<void> {
  await act(async () => announceSessionChange());
  await flush();
}
const privateRun = (extra: Partial<RunVisibility> = {}): RunVisibility => ({ state: "PRIVATE", public_ref: null, may_publish: true, ...extra } as RunVisibility);
const publicRun = (): RunVisibility => ({ state: "PUBLISHED", public_ref: PUBLIC_REF } as RunVisibility);
const notThere = (): never => { throw new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND"); };

/** The seeded answer with `NEW_WORDS` where the first path's first words stood. */
function changedAnswer(): Answer {
  return JSON.parse(JSON.stringify(seededAnswer(RUN)).replaceAll(JSON.stringify(oldWords).slice(1, -1), NEW_WORDS)) as Answer;
}
/** `handedOver`: the page's server read the debate and handed it over with the page. */
async function mount(handedOver = false, leavePage?: (href: string) => void): Promise<void> {
  loadedAt(`/debates/${RUN}`);
  await mountMap(1600, RUN, null, "background", handedOver ? { kind: "SERVED", runId: RUN, answer: harness.answer!, story: harness.story } : null, leavePage);
  await flush();
  await pass(SETTLE_MS);
  await flush();
  api.reads = [];
}
/** Something of the debate changed elsewhere, and the line says so. */
async function changed(kind: "PAGE" | "CARDS" | "DEBATE" = "DEBATE"): Promise<void> {
  line.change(kind, RUN);
  await flush();
}
const waitLine = (): HTMLElement | null => page().querySelector("[data-page-changed]");
const ownBox = (): HTMLTextAreaElement | null => panel().querySelector("textarea");
async function writeAView(): Promise<void> {
  await openPath(PATHS.mix);
  await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
  await typeInto(ownBox()!, VIEW);
}
/** What the page was scrolled to. */
let scrolledTo: Element[] = [];
const kept = (): string => page().querySelector("[data-words-kept]")?.textContent ?? "";
const mark = (): string | null => page().querySelector("[data-public-stage]")?.getAttribute("data-public-stage") ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  harness.followsSession = true;
  line = new LiveLineStandIn();
  visibility = "visible";
  signIn("a", "ana");
  api.reads = [];
  api.loads = 0;
  scrolledTo = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolledTo.push(this); };
  const seeded = seededAnswer(RUN);
  oldWords = seeded.question_line;
  harness.answer = seeded;
  // The page's own slow watches answer nothing here: what is drawn came through the line.
  harness.loadAnswer = vi.fn(async () => null);
  api.answer = async () => structuredClone(harness.fresh ?? harness.answer);
  api.visibility = () => privateRun();
  api.changes = () => ({ public_ref: PUBLIC_REF, added_paths: [] });
  api.deletion = () => notThere();
  api.removed = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== ""), () => api.session()));
});
afterEach(async () => {
  await unmountMap();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(line.openLines).toBe(0);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a change made elsewhere", () => {
  it("what a dig wrote again is on the map by itself, over one line, with nothing blinking away", async () => {
    await mount();
    expect(text()).toContain(oldWords);
    const card = branch(PATHS.renew);
    const seen: number[] = [];
    const watcher = new MutationObserver(() => seen.push(page().querySelectorAll(".m4MapBranch").length));
    watcher.observe(page(), { childList: true, subtree: true, characterData: true });
    harness.fresh = changedAnswer();
    await changed();
    watcher.disconnect();
    expect(text()).toContain(NEW_WORDS);
    expect(text()).not.toContain(oldWords);
    expect(waitLine()).toBeNull();
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.min(...seen)).toBe(4);
    expect(page().contains(card)).toBe(true);
    expect(line.openLines).toBe(1);
    expect(line.asked.filter((one) => !one.once)).toHaveLength(1);
  });

  it("a view being written holds it: one line says so, and \"Show now\" draws it with the view still in its box", async () => {
    await mount();
    await writeAView();
    harness.fresh = changedAnswer();
    await changed();
    expect(text()).toContain(oldWords);
    expect(waitLine()?.textContent).toContain(CATALOG["v4.page.changed"]);
    await click(page().querySelector<HTMLElement>("[data-page-show-now]")!);
    expect(text()).toContain(NEW_WORDS);
    expect(ownBox()?.value).toBe(VIEW);
    expect(waitLine()).toBeNull();
  });

  it("the view emptied and left: the new version is drawn by itself and the line goes", async () => {
    await mount();
    await writeAView();
    harness.fresh = changedAnswer();
    await changed();
    expect(waitLine()).not.toBeNull();
    await click(buttonNamed(CATALOG["v4.suggest.cancel"]!, panel()));
    await flush();
    expect(text()).toContain(NEW_WORDS);
    expect(waitLine()).toBeNull();
  });

  it("a version that waited is not drawn over a newer one that the page's own watch has drawn meanwhile", async () => {
    await mount();
    await writeAView();
    harness.fresh = changedAnswer();
    await changed();
    expect(waitLine()).not.toBeNull();
    const newer = JSON.parse(JSON.stringify(changedAnswer()).replaceAll(NEW_WORDS, NEWER_WORDS)) as Answer;
    harness.fresh = newer;
    harness.loadAnswer = vi.fn(async (runId: string) => (runId === RUN ? newer : null));
    await pass(READ_AGAIN_MS * 2);
    await flush();
    expect(text()).toContain(NEWER_WORDS);
    harness.loadAnswer = vi.fn(async () => null);
    await click(buttonNamed(CATALOG["v4.suggest.cancel"]!, panel()));
    await flush();
    expect(text()).toContain(NEWER_WORDS);
    expect(text()).not.toContain(NEW_WORDS);
  });

  it("news that changes nothing on the page draws nothing and says nothing, also under something being written", async () => {
    await mount();
    await writeAView();
    await changed();
    expect(api.reads).toContain("answer");
    expect(waitLine()).toBeNull();
  });

  it("a dig started on the phone is on the map at once, not at the next slow read", async () => {
    await mount();
    const child = "d9000000-0000-4000-8000-000000000009";
    harness.records = { parent: null, children: [{ parent_run_id: RUN, child_run_id: child, places: ["path:n-renew"], mode: "quick", created_at: "2026-10-29T10:05:00.000Z" }] };
    harness.digView = (link) => ({ link, state: "RUNNING", headline: null, counts: null } as never);
    const digs = (): number => page().querySelectorAll(".m4MapLeaf-dig, [data-dig-state], [data-dig-card]").length;
    const before = page().innerHTML.length;
    expect(digs()).toBe(0);
    await changed("CARDS");
    expect(page().innerHTML.length).toBeGreaterThan(before);
    expect(page().innerHTML).toContain(child);
  });

  it("a failed read is tried again by itself", async () => {
    await mount();
    harness.fresh = changedAnswer();
    const works = api.answer;
    api.answer = async () => { throw new ContractHttpError("BUSY", 503, "x", null); };
    await changed();
    expect(text()).toContain(oldWords);
    api.answer = works;
    await pass(READ_AGAIN_MS * 1.3);
    await flush();
    expect(text()).toContain(NEW_WORDS);
  });

  it("a tab out of sight asks nothing, and shows the change as it is looked at", async () => {
    await mount();
    visibility = "hidden";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    api.reads = [];
    harness.fresh = changedAnswer();
    await changed();
    await pass(TELL_GAP_MS * 3);
    expect(api.reads).toEqual([]);
    expect(text()).toContain(oldWords);
    visibility = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    expect(text()).toContain(NEW_WORDS);
  });

  it("a debate that had stopped, continued on another device, runs here too", async () => {
    harness.run = { state: "FAILED", question_line: oldWords, terminal_reason: null, ended: false } as unknown as RunProjection;
    await mount();
    const reads = harness.loadV4Reads;
    await pass(TELL_GAP_MS * 3);
    expect(harness.loadV4Reads).toBe(reads);
    harness.run = null;
    await changed();
    expect(harness.loadV4Reads).toBe(reads + 1);
    expect(page().querySelectorAll(".m4MapBranch")).toHaveLength(4);
  });
});

describe("Make public and Delete made elsewhere", () => {
  it("made public on another device: the page says so at once, and offers no Make public", async () => {
    await mount();
    expect(mark()).toBe("PRIVATE");
    api.visibility = publicRun;
    await changed("PAGE");
    expect(mark()).toBe("PUBLIC");
    expect(page().querySelector("[data-make-public-open]")).toBeNull();
  });

  it("a view being written does not hold that back, and stays", async () => {
    await mount();
    await writeAView();
    api.visibility = publicRun;
    await changed("PAGE");
    expect(mark()).toBe("PUBLIC");
    expect(ownBox()?.value).toBe(VIEW);
  });

  it("a path that a reader's dig added on the public page: held behind a view being written, and the line goes once it is drawn", async () => {
    api.visibility = publicRun;
    await mount();
    await writeAView();
    const added = "Teleorman's farmers would lease the land: a new path.";
    api.changes = () => ({ public_ref: PUBLIC_REF, added_paths: [{ position_ref: "added:w", line: added, summary: "In short.", fate: "PARTLY_HELD",
      added_on: "2026-12-02", added_by: "Steady Lark" }] });
    await changed("PAGE");
    expect(text()).not.toContain(added);
    expect(waitLine()).not.toBeNull();
    await click(buttonNamed(CATALOG["v4.suggest.cancel"]!, panel()));
    await flush();
    expect(text()).toContain(added);
    expect(waitLine()).toBeNull();
  });

  it("a press that waits for its checks elsewhere is said under this mark too, long before the mark's own slow look", async () => {
    await mount();
    expect(page().querySelector("[data-make-public-open]")).not.toBeNull();
    api.visibility = () => privateRun({ publish_wait: { state: "WAITING" } } as Partial<RunVisibility>);
    await changed("PAGE");
    expect(SETTLE_MS).toBeLessThan(PUBLIC_STAGE_REREAD_MS);
    expect(mark()).toBe("WAITING_FOR_CHECKS");
  });

  it.each([["", false], [", also beside a view being written", true]])("an open Make public dialog keeps what it says until it is closed%s", async (_beside, writing) => {
    await mount();
    if (writing) await writeAView();
    await click(page().querySelector<HTMLElement>("[data-make-public-open]")!);
    const dialog = (): HTMLElement | null => document.querySelector("[data-make-public-dialog]");
    expect(dialog()?.getAttribute("data-make-public-step")).toBe("WARN");
    api.visibility = publicRun;
    await changed("PAGE");
    expect(dialog()).not.toBeNull();
    expect(mark()).toBe("PRIVATE");
    await act(async () => { dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush();
    expect(dialog()).toBeNull();
    expect(mark()).toBe("PUBLIC");
  });

  it("deleted on another device: none of it stays, the page says it is not there, and the words being written stay to copy", async () => {
    await mount();
    await writeAView();
    api.answer = async () => notThere();
    harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
    await changed();
    expect(text()).not.toContain(oldWords);
    expect(page().querySelector(".m4MapBranch")).toBeNull();
    expect(text()).toContain(CATALOG["v4.debate.notFoundTitle"]);
    expect(kept()).toContain(VIEW);
    // They stand above what is left: a person scrolled further down is taken to them.
    expect(scrolledTo.at(-1)).toBe(page().querySelector("[data-words-kept]"));
    await pass(LINGER_MS + SETTLE_MS);
    expect(line.openLines).toBe(0);
  });

  it("removed by the end-of-debate check while a view is being written: the notice says so, and its Close leaves the words on the page, to copy", async () => {
    await mount();
    await writeAView();
    api.answer = async () => notThere();
    api.removed = true;
    harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
    await changed();
    expect(document.querySelector("#removal-notice-title")).not.toBeNull();
    const here = window.location.href;
    await click(document.querySelector<HTMLButtonElement>("[data-part='removal-close']")!);
    expect(document.querySelector("#removal-notice-title")).toBeNull();
    expect(window.location.href).toBe(here);
    expect(kept()).toContain(VIEW);
    expect(text()).toContain(CATALOG["v4.debate.notFoundTitle"]);
  });

  it("the person's own Delete, made on another device: its state is shown with the words being written, and the page does not leave with them", async () => {
    await mount();
    await writeAView();
    api.answer = async () => notThere();
    harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
    let state = "MARKING";
    api.deletion = () => ({ state, asked_at: "2026-12-24T09:00:00.000Z" });
    await changed();
    expect(page().querySelector("[data-deletion-state]")?.getAttribute("data-deletion-state")).toBe("MARKING");
    expect(text()).not.toContain(oldWords);
    expect(page().querySelector("[data-deletion-state] [data-words-kept]")?.textContent).toContain(VIEW);
    expect(scrolledTo.at(-1)).toBe(page().querySelector("[data-words-kept]"));
    state = "DONE";
    await pass(DELETION_READ_MS * 2);
    await flush();
    expect(page().querySelector("[data-deletion-state]")?.getAttribute("data-deletion-state")).toBe("DONE");
    expect(page().querySelector("[data-deleted-here]")).toBeNull();
    expect(kept()).toContain(VIEW);
  });

  it("the same with nothing being written: the page leaves for the person's list once it is gone", async () => {
    const left = vi.fn();
    await mount(false, left);
    api.answer = async () => notThere();
    harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
    let state = "MARKING";
    api.deletion = () => ({ state, asked_at: "2026-12-24T09:00:00.000Z" });
    await changed();
    expect(kept()).toBe("");
    state = "DONE";
    await pass(DELETION_READ_MS * 2);
    await flush();
    expect(page().querySelector("[data-deleted-here]")?.getAttribute("data-deleted-here")).toBe("DONE");
    expect(left).toHaveBeenCalledTimes(1);
  });

  it("deleted on this page and still being finished: nothing more is listened to", async () => {
    await mount(false, vi.fn());
    api.deletion = () => ({ state: "MARKING", asked_at: "2026-12-24T09:00:00.000Z" });
    expect(line.openLines).toBe(1);
    await click(page().querySelector<HTMLElement>("[data-delete-private-open]")!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await click(buttonNamed(publicEnglish["public.publication.permanentlyDelete"], document.body));
    await click(buttonNamed("Confirm it is you", document.body));
    await flush();
    expect(page().querySelector("[data-deletion-state]")).not.toBeNull();
    await pass(LINGER_MS + SETTLE_MS);
    expect(line.openLines).toBe(0);
  });

  it("a 404 that is not the server's own word removes nothing", async () => {
    await mount();
    api.answer = async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", null); };
    await changed();
    expect(text()).toContain(oldWords);
    expect(page().querySelectorAll(".m4MapBranch")).toHaveLength(4);
  });

  it("while this tab's own Delete is on its way, its own answer decides what the page says", async () => {
    await mount();
    const working = document.body.appendChild(document.createElement("div"));
    working.setAttribute("data-delete-private-step", "WORKING");
    api.answer = async () => notThere();
    await changed();
    expect(text()).not.toContain(CATALOG["v4.debate.notFoundTitle"]);
    expect(page().querySelectorAll(".m4MapBranch")).toHaveLength(4);
    working.remove();
    await pass(READ_AGAIN_MS * 1.3);
    await flush();
    expect(text()).toContain(CATALOG["v4.debate.notFoundTitle"]);
  });
});

describe("linked cards on the person's own public debate, deleted on another device", () => {
  const MINE = "Ask the builders first.";
  const JOINED = { source: "AI", title: "Prices and delays together", question: "Do falling prices outrun the delays?", combine_ref: "cmb.sig" };
  const LEFT_OUT = ["Falling prices", "Building delays", "Water use"]
    .map((title, at) => ({ more_id: `more-kp0${String(at + 1)}`, title, question: `What about ${title.toLowerCase()}?`, is_new: false }));
  const withCards = (): Answer => AnswerSchema.parse({ ...seededAnswer(RUN), branches: { source: "MENU", width: 3, more: LEFT_OUT, also_raised: [], main_trust: "SURE",
    carry_on_to_report: false, paths: ["n-mix", "n-renew", "n-nuclear"].map((root, at) => ({ path_id: `b${String(at + 1)}`, order: at + 1,
      title: `Path ${String(at + 1)}`, question: `Question of path ${String(at + 1)}?`, author: "AI_SUGGESTION",
      viewpoints: [{ title: `Path ${String(at + 1)}`, question: `Question of path ${String(at + 1)}?`, own: false }], state: "ARGUED", root_node_id: root,
      outcome: { state: "READY", text: { line: `Line ${String(at + 1)}.`, summary: `Summary ${String(at + 1)}.`, fate: "HELD_UP" }, what_changed: [], view: null,
        trust: "SURE", rests_on: [] } })) } });
  const press = async (selector: string): Promise<void> => { await click(page().querySelector<HTMLElement>(selector)!); await flush(); };
  /** The map with its first two cards linked. */
  const linked = async (): Promise<void> => {
    dropAllDigs();
    harness.answer = withCards();
    api.visibility = () => publicRun();
    api.changes = () => ({ public_ref: PUBLIC_REF, added_paths: [], cards_link: true });
    await mount();
    await press("[data-pick-box='more:more-kp01']");
    await press("[data-pick-row='more:more-kp01'] [data-pick-act='link']");
    await press("[data-pick-target='more:more-kp02']");
  };
  const deletedElsewhere = async (): Promise<void> => {
    api.answer = async () => notThere();
    harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
    await changed();
    expect(text()).toContain(CATALOG["v4.debate.notFoundTitle"]);
  };
  afterEach(() => dropAllDigs());

  it("the joined words the person typed stay to copy, and the AI's do not", async () => {
    api.combine = async () => JOINED;
    await linked();
    await press("[data-pick-group] [data-pick-act='write']");
    await typeInto(page().querySelector<HTMLTextAreaElement>("[data-pick-field='QUESTION']")!, MINE);
    await flush();
    expect(kept()).toBe("");
    await deletedElsewhere();
    expect(kept()).toContain(MINE);
    expect(kept()).not.toContain(JOINED.title);
    expect(kept()).not.toContain(JOINED.question);
  });

  it("the AI's joined words are nobody's to copy: none is kept as the person's", async () => {
    api.combine = async () => JOINED;
    await linked();
    await press("[data-pick-group] [data-pick-act='write']");
    expect(page().querySelector<HTMLTextAreaElement>("[data-pick-field='QUESTION']")!.value).toBe(JOINED.question);
    await deletedElsewhere();
    expect(kept()).toBe("");
  });

  it("a dig that waits for the AI's words is sent once, never again, and what the server answers is its note's", async () => {
    let write: (words: unknown) => void = () => undefined;
    api.combine = () => new Promise((resolve) => { write = resolve; });
    await linked();
    harness.submit.mockImplementation(async () => ({ kind: "REFUSED", message: "Not started." }));
    await click(panel().querySelector<HTMLElement>(".m4PanelDigBtn")!);
    await pass(DIG_UNDO_MS + 100);
    await flush();
    expect(harness.submit).not.toHaveBeenCalled();
    await deletedElsewhere();
    await act(async () => write(JOINED));
    await flush();
    await pass(30_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(readDigUndo().map((dig) => dig.result)).toEqual([{ kind: "REFUSED", message: "Not started." }]);
  });
});

describe("whose page it is", () => {
  it("signed out in another tab: the debate leaves the screen, the words typed stay to copy, and nothing more is read of it", async () => {
    await mount();
    await writeAView();
    signOutElsewhere();
    await anotherTabSays();
    expect(text()).not.toContain(oldWords);
    expect(page().querySelector(".m4MapBranch")).toBeNull();
    expect(text()).toContain(CATALOG["v4.debate.signedOut"]);
    expect(page().querySelector<HTMLAnchorElement>(`a[href^="/login"]`)?.getAttribute("href")).toContain(encodeURIComponent(`/debates/${RUN}`));
    expect(kept()).toContain(VIEW);
    expect(scrolledTo.at(-1)).toBe(page().querySelector("[data-words-kept]"));
    api.reads = [];
    await changed();
    await pass(TELL_GAP_MS * 10);
    expect(api.reads.filter((name) => name !== "session")).toEqual([]);
  });

  it("the same person signed in again: the debate as it is now, with those words", async () => {
    await mount();
    await writeAView();
    signOutElsewhere();
    await anotherTabSays();
    harness.answer = changedAnswer();
    signIn("b", "ana");
    await anotherTabSays();
    expect(text()).toContain(NEW_WORDS);
    expect(text()).not.toContain(oldWords);
    expect(kept()).toContain(VIEW);
    expect(api.loads).toBe(0);
  });

  it("the debate that the page's server had read is not drawn again after a sign-out: it is read afresh", async () => {
    await mount(true);
    expect(harness.loadV4Reads).toBe(0);
    expect(text()).toContain(oldWords);
    signOutElsewhere();
    await anotherTabSays();
    harness.answer = changedAnswer();
    api.answer = async () => { throw new ContractHttpError("BUSY", 503, "x", null); };
    signIn("b", "ana");
    await anotherTabSays();
    expect(harness.loadV4Reads).toBe(1);
    expect(text()).toContain(NEW_WORDS);
    expect(text()).not.toContain(oldWords);
  });

  it("another person signed in: the page is loaded anew, and nothing of the last person's is on it meanwhile", async () => {
    await mount();
    await writeAView();
    const seen: string[] = [];
    signIn("b", "radu");
    api.session = async () => {
      watcher.observe(page(), { childList: true, subtree: true });
      return { asker_id: "radu" };
    };
    const watcher = new MutationObserver(() => seen.push(text()));
    await anotherTabSays();
    watcher.disconnect();
    expect(api.loads).toBe(1);
    for (const shown of [...seen, text()]) {
      expect(shown).not.toContain(oldWords);
      expect(shown).not.toContain(VIEW);
    }
  });

  it("not known whose the new session is: the debate is out of sight and keeps what is being written; back once it is the same person's", async () => {
    await mount();
    await writeAView();
    let answer: () => void = () => undefined;
    cookie = SESSION("b");
    api.session = () => new Promise((resolved) => { answer = () => resolved({ asker_id: "ana" }); });
    await anotherTabSays();
    await pass(SESSION_ANSWER_LATE_MS);
    const unseen = page().querySelector("[data-page-unseen]")!;
    expect(unseen).not.toBeNull();
    // The sheet hides whatever comes after it (12-map.css); the whole debate does.
    const debate = branch(PATHS.mix);
    expect(unseen.compareDocumentPosition(debate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...page().children].slice([...page().children].indexOf(unseen) + 1).some((one) => one.contains(debate))).toBe(true);
    answer();
    await flush();
    expect(page().querySelector("[data-page-unseen]")).toBeNull();
    expect(ownBox()?.value).toBe(VIEW);
  });

  describe("the tab's title", () => {
    let titled: Root;
    const itsTitle = async (): Promise<void> => {
      page().id = "main-content";
      titled = createRoot(document.createElement("div"));
      await act(async () => titled.render(<DocumentTitle brand="Brand" />));
    };
    afterEach(async () => { await act(async () => titled.unmount()); document.title = ""; });

    it("does not name the question while it is not known whose the new session is; it does for the same person", async () => {
      await mount();
      // The page's own word on how the debate stands, which goes first in the tab.
      page().querySelector("#page-content")!.setAttribute("data-tab-prefix", "Ready");
      await itsTitle();
      const named = document.title;
      expect(named).toMatch(/^Ready · /u);
      expect(named).toContain(oldWords);
      let says!: (session: unknown) => void;
      cookie = SESSION("b");
      api.session = () => new Promise((resolve) => { says = resolve; });
      await anotherTabSays();
      await pass(SESSION_ANSWER_LATE_MS);
      expect(page().querySelector("[data-page-unseen]")).not.toBeNull();
      expect(document.title).toBe("Brand");
      await act(async () => says({ asker_id: "ana" }));
      await flush();
      expect(document.title).toBe(named);
    });

    it("is without it at once as the browser puts the page away, which then runs no timer", async () => {
      await mount();
      await itsTitle();
      expect(document.title).toContain(oldWords);
      await act(async () => { window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })); });
      expect(document.title).toBe("Brand");
    });
  });

  it("the sign-in dialog open over the page: the debate and what is being written stay, and stay when the same person has signed in", async () => {
    await mount();
    await writeAView();
    signInDialogOpens();
    signOutElsewhere();
    await anotherTabSays();
    expect(text()).toContain(oldWords);
    expect(ownBox()?.value).toBe(VIEW);
    signIn("b", "ana");
    await act(async () => signInDialogIsOver());
    await flush();
    expect(text()).toContain(oldWords);
    expect(ownBox()?.value).toBe(VIEW);
    expect(api.loads).toBe(0);
  });

  it("the sign-in dialog closed without a sign-in: the debate goes, and the words stay to copy", async () => {
    await mount();
    await writeAView();
    signInDialogOpens();
    signOutElsewhere();
    await anotherTabSays();
    await act(async () => signInDialogIsOver());
    await flush();
    expect(text()).not.toContain(oldWords);
    expect(kept()).toContain(VIEW);
  });

  it("put away by the browser: out of sight; taken out by the same person: as it was", async () => {
    await mount();
    await writeAView();
    const browserKeeps = (type: "pagehide" | "pageshow"): void => { act(() => { window.dispatchEvent(Object.assign(new Event(type), { persisted: true })); }); };
    browserKeeps("pagehide");
    expect(page().querySelector("[data-page-unseen]")).not.toBeNull();
    browserKeeps("pageshow");
    await flush();
    expect(page().querySelector("[data-page-unseen]")).toBeNull();
    expect(ownBox()?.value).toBe(VIEW);
  });

  it("put away, and signed out meanwhile: taken out, it says to sign in and shows nothing of the debate", async () => {
    await mount();
    act(() => { window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })); });
    signOutElsewhere();
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    await flush();
    expect(text()).not.toContain(oldWords);
    expect(text()).toContain(CATALOG["v4.debate.signedOut"]);
  });
});
