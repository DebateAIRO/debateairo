// @vitest-environment jsdom

import { act, use, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type AnswerIndex } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";

/*
 * The signed-in person's home page, open for hours: "Your debates" follows what happens elsewhere, what is typed in the question box stays,
 * and the page ends with its person's session. The server draws the page, so here a small page stands in for its drawing: the router's
 * refresh is what the site calls to have it drawn again.
 */
const lane = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh }, readAnswerIndex: vi.fn(), session: null as unknown as () => Promise<unknown>, loads: 0 };
});
vi.mock("next/navigation", () => ({ useRouter: () => lane.router }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(),
  contractClient: { readAnswerIndex: (...args: unknown[]) => lane.readAnswerIndex(...args) }, validateSession: () => namesWho(() => lane.session()) }));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: async () => { lane.loads += 1; } }));

import { DRAW_AGAIN_MS, DRAWN_WITHIN_MS, OwnHomeCount, OwnHomeList, OwnHomeSession } from "../../apps/ui/components/OwnHomeLive.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { READ_AGAIN_MS } from "../../apps/ui/lib/v4/liveReading.js";
import { HOME_INDEX_ROWS, homeIndexMark, homeSessionMark } from "../../apps/ui/lib/v4/homeList.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { SESSION_AGAIN_MS } from "../../apps/ui/lib/v4/usePageSession.js";
import { throughTheDoor } from "../support/page-door.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FERRY = "Should our town build a second ferry pier?";
const TRAM = "Should the city fund the tram line?";
const TYPED = "Should the harbour be dredged?";
const HINT = "Sign in or create an account above to see your debates.";
const row = (n: number, question: string, extra: Record<string, unknown> = {}) => ({ answer_id: `a-${n}`, run_ref: `r-${n}`, question_line: question, serve_state: "COMPOSED", created_at_sequence: n, ...extra });
const indexOf = (items: unknown[], runs: unknown[] = []): AnswerIndex => ({ items, open_runs: runs, limit: 50, offset: 0, total: items.length + runs.length }) as unknown as AnswerIndex;

let line: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let cookie = "";
let serverIndex: AnswerIndex;
/** Whose page the server draws now; null: the visitor's. */
let account: string | null;
let drawAgain: () => void = () => undefined;
/** A drawing made earlier, that arrives only now. */
let comesIn: ReturnType<typeof handOver> | null = null;

function Box() {
  const [text, setText] = useState("");
  return <textarea value={text} onChange={(event) => setText(event.target.value)} />;
}
const handOver = () => ({ account, index: serverIndex, drawing: { name: crypto.randomUUID(), session: homeSessionMark(cookie.split("=")[1] ?? null), confirmed: serverConfirms } });
/** False: the server cannot confirm the session just now, and draws the page that says so. */
let serverConfirms = true;
/** So many drawings in one test are a page that asks for the next as each comes: it fails, where it would run without end. */
const MOST_DRAWINGS = 50;
let drawings = 0;
/** The next drawing takes its time (`comeIn` ends it), and React is not told that it is in: it finds out only when it looks again. */
let unheard = false;
let comeIn: () => void = () => undefined;
const onTheWay = new Map<string, Promise<void>>();
function wayOf(name: string): void {
  const way = { status: "", value: undefined as unknown, then: () => undefined };
  comeIn = () => { way.status = "fulfilled"; };
  onTheWay.set(name, way as unknown as Promise<void>);
}
/** The page as the router keeps it; null: the server draws it. */
let kept: ReturnType<typeof handOver> | null = null;
/** What the server draws, for whoever is signed in as it draws. */
function ServerPage() {
  // The router keeps what the server drew, and may hand over another copy of it.
  const [page, setPage] = useState(() => (kept === null ? handOver() : structuredClone(kept)));
  const way = onTheWay.get(page.drawing.name);
  if (way !== undefined) use(way);
  kept = page;
  drawAgain = () => {
    drawings += 1;
    if (drawings > MOST_DRAWINGS) throw new Error("The page is drawn again and again.");
    const next = comesIn ?? handOver();
    comesIn = null;
    if (unheard) wayOf(next.drawing.name);
    unheard = false;
    setPage(next);
  };
  if (page.account === null) return <p id="landing">A better way to decide.</p>;
  return (
    <OwnHomeSession drawing={page.drawing} loadingText="Loading…">
      {page.drawing.confirmed ? <Box /> : <p id="unconfirmed">Your signed-in session could not be confirmed.</p>}
      <b><OwnHomeCount>{`${page.index.total} total`}</OwnHomeCount></b>
      <OwnHomeList mark={homeIndexMark(page.index)} signedOutText={HINT} loadingText="Loading…">
        <ul>{[...page.index.open_runs, ...page.index.items].map((one) => <li key={one.run_ref}>{one.question_line}</li>)}</ul>
      </OwnHomeList>
    </OwnHomeSession>
  );
}
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await pass(0); };
// The list's own rows. While the list may not be shown, the cards' outline stands in its place (four empty waiting cards, hidden from
// a screen reader, and one "Loading…"): a single line of words there let the page's foot come up and be pushed away again by the cards.
const listed = (): string[] => [...host.querySelectorAll("ul:not([aria-hidden]) > li")].map((one) => one.textContent ?? "");
/** The cards' outline (components/LibraryLists.tsx LibraryOutline) stands where the list will be, and no line of words does. */
const outlined = (): boolean => host.querySelectorAll("[data-library-waiting] ul[aria-hidden] > li.card.lb-card").length === 4
  && host.querySelector("[data-library-waiting] p.sr[role=status]")?.textContent === "Loading…" && host.querySelector("p.t2[role=status]") === null;
const box = (): HTMLTextAreaElement | null => host.querySelector("textarea");
async function changed(): Promise<void> {
  line.change("LIST");
  await flush();
}
async function type(text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box()!, text);
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const signIn = (letter: string, who: string): void => {
  account = who;
  cookie = `__Host-debateai-csrf=${letter.repeat(43)}`;
  lane.session = async () => ({ asker_id: who });
};
const signOutElsewhere = (): void => {
  account = null;
  cookie = "";
  lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
};
/** The browser puts the whole page away (pagehide), or takes it out again as it was (pageshow), at Back or Forward. */
const browserKeeps = (type: "pagehide" | "pageshow", persisted = true): void => {
  act(() => { window.dispatchEvent(Object.assign(new Event(type), { persisted })); });
};
/** The page is loaded anew: nothing of the open one is left, and the server draws it for whoever is signed in. */
async function loadedAnew(): Promise<void> {
  await act(async () => root!.render(null));
  kept = null;
  loadedAt("/");
  await act(async () => root!.render(<ServerPage />));
  await flush();
}
const anotherTabSays = async (): Promise<void> => { await act(async () => announceSessionChange()); await flush(); };

beforeEach(async () => {
  vi.useFakeTimers();
  line = new LiveLineStandIn();
  kept = null;
  comesIn = null;
  drawings = 0;
  unheard = false;
  onTheWay.clear();
  serverConfirms = true;
  signIn("a", "ana");
  serverIndex = indexOf([row(20, FERRY)]);
  lane.loads = 0;
  lane.refresh.mockReset().mockImplementation(() => drawAgain());
  lane.readAnswerIndex.mockReset().mockImplementation(async () => structuredClone(serverIndex));
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== ""), () => lane.session()));
  loadedAt("/");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<ServerPage />));
  await pass(SETTLE_MS);
  await flush();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  // The next test's page is another document, which remembers nothing of who was here.
  resetTabKept();
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(line.openLines).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("\"Your debates\" on the home page", () => {
  it("as it opens, one look at the same list; the page the server just drew is not drawn again", () => {
    expect(lane.readAnswerIndex.mock.calls).toEqual([[HOME_INDEX_ROWS, 0]]);
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(listed()).toEqual([FERRY]);
    expect(host.querySelector("b")!.textContent).toBe("1 total");
  });

  it("a debate asked elsewhere is there by itself, and one deleted elsewhere goes; the words being typed stay, and so does the cursor", async () => {
    await type(TYPED);
    const field = box()!;
    field.focus();
    serverIndex = indexOf([row(20, FERRY)], [{ run_ref: "r-30", question_line: TRAM, state: "RUNNING", created_at_sequence: 30 }]);
    await pass(TELL_GAP_MS);
    await changed();
    expect(listed()).toEqual([TRAM, FERRY]);
    serverIndex = indexOf([row(20, FERRY)]);
    await pass(TELL_GAP_MS);
    await changed();
    expect(listed()).toEqual([FERRY]);
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(document.activeElement).toBe(field);
    expect(line.asked.filter((one) => !one.once)).toHaveLength(1);
  });

  it("a change that leaves the list saying the same draws nothing", async () => {
    await pass(TELL_GAP_MS);
    await changed();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(2);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("a server that cannot answer just now: the list stays as it is, and is tried again", async () => {
    await pass(TELL_GAP_MS);
    serverIndex = indexOf([]);
    lane.readAnswerIndex.mockImplementation(async () => { throw new ContractHttpError("RATE_LIMITED", 429, "x", "RATE_LIMITED"); });
    await changed();
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(listed()).toEqual([FERRY]);
    lane.readAnswerIndex.mockImplementation(async () => structuredClone(serverIndex));
    await pass(READ_AGAIN_MS * 1.25);
    await flush();
    expect(listed()).toEqual([]);
  });

  it("a drawing that does not come: the list is not left without reads", async () => {
    await pass(TELL_GAP_MS);
    serverIndex = indexOf([row(20, FERRY), row(21, TRAM)]);
    const ends: (() => void)[] = [];
    lane.refresh.mockImplementation(() => new Promise<void>((done) => { ends.push(done); }));
    try {
      await changed();
      expect(lane.refresh).toHaveBeenCalledTimes(1);
      const reads = lane.readAnswerIndex.mock.calls.length;
      await pass(DRAWN_WITHIN_MS - 1_000);
      expect(lane.readAnswerIndex).toHaveBeenCalledTimes(reads);
      // The next try comes up to a quarter later than its time.
      await pass(1_000 + READ_AGAIN_MS * 1.25);
      expect(lane.readAnswerIndex).toHaveBeenCalledTimes(reads + 1);
    } finally {
      // A redraw left open would hold every later one of this file.
      await act(async () => ends.forEach((end) => end()));
    }
  });

  it("a drawing React is not told of is on the screen a moment after it is in", async () => {
    await pass(TELL_GAP_MS);
    serverIndex = indexOf([row(20, FERRY), row(21, TRAM)]);
    unheard = true;
    await changed();
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    await pass(500);
    expect(listed()).toEqual([FERRY]);
    comeIn();
    await pass(200);
    expect(listed()).toEqual([FERRY, TRAM]);
    expect(lane.refresh).toHaveBeenCalledTimes(1);
  });

  it("a waiting debate's expected start is in no list, so a change always draws the page then", () => {
    expect(homeIndexMark(indexOf([], [{ run_ref: "r-1", state: "WAITING" }]))).toBeNull();
    expect(homeIndexMark(indexOf([row(1, FERRY, { private_copy_of: "x" })]))).toBeNull();
    expect(homeIndexMark(indexOf([row(1, FERRY)]))).toBe(homeIndexMark(indexOf([row(1, FERRY)])));
    expect(homeIndexMark(indexOf([row(1, FERRY)]))).not.toBe(homeIndexMark(indexOf([row(1, TRAM)])));
  });
});

describe("the next person, on a page the server never said whose it was", () => {
  const down = async (): Promise<never> => { throw new ContractHttpError("SERVER_FAILURE", 503, "x", "BUSY"); };
  /** Ana's page: the server drew it for her, and every look of the browser's at who she is fails. */
  async function neverNamed(): Promise<void> {
    resetTabKept();
    signIn("a", "ana");
    lane.session = down;
    await loadedAnew();
    lane.loads = 0;
    await type(TYPED);
  }
  const nextOneComes = async (): Promise<void> => {
    signIn("b", "bogdan");
    serverIndex = indexOf([row(1, TRAM)]);
    await anotherTabSays();
    await pass(30_000);
  };
  const nothingOfHers = async (): Promise<void> => {
    expect(lane.loads).toBe(1);
    expect(box()).toBeNull();
    expect(host.textContent).not.toContain(FERRY);
    // Until the load is through, nothing of the page leaves under the next one's session.
    expect(await throughTheDoor()).toBe("REFUSED");
    await loadedAnew();
    expect(box()?.value ?? "").toBe("");
    expect(await throughTheDoor()).toBe("SENT");
  };

  it("she signed out in another tab before: her half-written question is gone, and the page is the next one's", async () => {
    await neverNamed();
    signOutElsewhere();
    await anotherTabSays();
    await nextOneComes();
    await nothingOfHers();
  });

  it("he signs in straight over her session: the same", async () => {
    await neverNamed();
    await nextOneComes();
    await nothingOfHers();
  });

  it("her session ended on the server only, and then he comes: the same", async () => {
    await neverNamed();
    lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    await pass(60_000);
    cookie = "";
    await nextOneComes();
    await nothingOfHers();
  });

  it("another part of the page learned that it was hers, and this one did not: the same", async () => {
    await neverNamed();
    await namesWho(async () => ({ asker_id: "ana" }));
    await nextOneComes();
    await nothingOfHers();
  });

  it("she signs in again herself: the page is loaded anew, so what she sends goes out", async () => {
    await neverNamed();
    signOutElsewhere();
    await anotherTabSays();
    signIn("c", "ana");
    await anotherTabSays();
    await pass(30_000);
    expect(lane.loads).toBe(1);
    await loadedAnew();
    expect(listed()).toEqual([FERRY]);
    expect(await throughTheDoor()).toBe("SENT");
  });

  it("the server had said before that nobody is signed in: whoever signs in then has the page as it stands, and what they send goes out", async () => {
    resetTabKept();
    lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    serverConfirms = false;
    await loadedAnew();
    lane.loads = 0;
    serverConfirms = true;
    signIn("c", "ana");
    await anotherTabSays();
    await pass(30_000);
    expect(lane.loads).toBe(0);
    expect(listed()).toEqual([FERRY]);
    expect(await throughTheDoor()).toBe("SENT");
  });
});

describe("who is signed in", () => {
  it("signed out in another tab, nothing being written: the page becomes the visitor's", async () => {
    signOutElsewhere();
    await anotherTabSays();
    expect(host.querySelector("#landing")).not.toBeNull();
    expect(host.textContent).not.toContain(FERRY);
  });

  it("their list is off the screen before the new page is there", async () => {
    lane.refresh.mockImplementation(() => undefined);
    signOutElsewhere();
    await anotherTabSays();
    expect(host.textContent).toBe(HINT);
    lane.readAnswerIndex.mockClear();
    await pass(TELL_GAP_MS);
    await changed();
    await pass(300_000);
    expect(lane.readAnswerIndex).not.toHaveBeenCalled();
  });

  it("signed out in another tab while a question is typed: only the list goes, the words stay; signed in once more, the list is back", async () => {
    await type(TYPED);
    signOutElsewhere();
    await anotherTabSays();
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(box()!.value).toBe(TYPED);
    expect(listed()).toEqual([]);
    expect(host.textContent).toContain(HINT);
    expect(host.querySelector("b")!.textContent).toBe("");
    await pass(LINGER_MS + SETTLE_MS);
    const asked = line.asked.length;
    await pass(600_000);
    expect([line.openLines, line.asked.length]).toEqual([0, asked]);
    signIn("b", "ana");
    serverIndex = indexOf([row(30, TRAM), row(20, FERRY)]);
    await anotherTabSays();
    expect(listed()).toEqual([TRAM, FERRY]);
    expect(box()!.value).toBe(TYPED);
  });

  it("the session ended and no tab says so: the line hears it, the list goes, the typed words stay", async () => {
    await type(TYPED);
    signIn("y", "ana");
    await anotherTabSays();
    let over = false;
    vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== "" && !over), () => lane.session()));
    vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(listed()).toEqual([FERRY]);
    over = true;
    lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(listed()).toEqual([]);
    expect(host.textContent).toContain(HINT);
    expect(box()!.value).toBe(TYPED);
  });

  it("Back to a page the router kept: a debate deleted meanwhile is never seen again; one that is still there is, after a read, without a new drawing", async () => {
    const away = async (): Promise<void> => {
      await act(async () => root!.render(null));
      let answer: () => void = () => undefined;
      lane.readAnswerIndex.mockReset().mockImplementation(async () => { await new Promise<void>((done) => { answer = done; }); return structuredClone(serverIndex); });
      await act(async () => root!.render(<ServerPage />));
      await flush();
      expect(listed()).toEqual([]);
      expect(host.textContent).toContain("Loading…");
      expect(outlined()).toBe(true);
      await act(async () => answer());
      await flush();
    };
    lane.refresh.mockClear();
    await away();
    expect(listed()).toEqual([FERRY]);
    expect(lane.refresh).not.toHaveBeenCalled();
    serverIndex = indexOf([row(30, TRAM)]);
    await away();
    expect(listed()).toEqual([TRAM]);
    expect(lane.refresh).toHaveBeenCalledTimes(1);
  });

  it("put away by the browser: the list is off the page by then, and comes back from a read; the typed words are still there", async () => {
    await type(TYPED);
    browserKeeps("pagehide", false);
    expect(listed()).toEqual([FERRY]);
    browserKeeps("pagehide");
    expect(listed()).toEqual([]);
    serverIndex = indexOf([row(30, TRAM)]);
    let ok = false;
    lane.readAnswerIndex.mockImplementation(async () => { if (!ok) throw new ContractHttpError("BUSY", 503, "x", "BUSY"); return structuredClone(serverIndex); });
    browserKeeps("pageshow");
    await flush();
    expect(listed()).toEqual([]);
    ok = true;
    await pass(READ_AGAIN_MS * 1.3);
    await flush();
    expect(listed()).toEqual([TRAM]);
    expect(box()!.value).toBe(TYPED);
  });

  /** Every text the page had, also between two changes of it. */
  const watched = (): (() => string[]) => {
    const texts = [host.textContent ?? ""];
    const watcher = new MutationObserver((changes) => {
      texts.push(host.textContent ?? "", ...changes.flatMap((one) => [...one.addedNodes].map((node) => node.textContent ?? "")));
    });
    watcher.observe(host, { childList: true, subtree: true, characterData: true });
    return () => { watcher.disconnect(); return texts; };
  };
  /** Back: the router puts its copy of the page on the screen again. */
  const back = async (): Promise<void> => { await act(async () => root!.render(<ServerPage />)); };
  const elsewhere = async (): Promise<void> => { await act(async () => root!.render(null)); };
  const MARKET = "Should the market move?";

  it("Back after somebody else signed in: no card, title or count of the last person's at any moment, however long the new page takes", async () => {
    await elsewhere();
    signIn("b", "bogdan");
    serverIndex = indexOf([row(70, MARKET), row(71, "Should the square be green?")]);
    // Redraws that bring nothing: each has ended before the new page is in.
    lane.refresh.mockReset().mockImplementation(() => undefined);
    const texts = watched();
    await back();
    await flush();
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("Loading…");
    await pass(DRAW_AGAIN_MS - 1);
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    lane.refresh.mockImplementation(() => drawAgain());
    await pass(1);
    await flush();
    expect(listed()).toEqual([MARKET, "Should the square be green?"]);
    expect(host.querySelector("b")!.textContent).toBe("2 total");
    for (const text of texts()) for (const hers of [FERRY, "1 total"]) expect(text).not.toContain(hers);
    lane.refresh.mockClear();
    await pass(300_000);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("Back after somebody else signed in, and React is not told that their page is in: it is on the screen a moment later", async () => {
    await elsewhere();
    signIn("b", "bogdan");
    serverIndex = indexOf([row(70, MARKET)]);
    unheard = true;
    await back();
    await pass(500);
    expect(host.textContent).toBe("Loading…");
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    comeIn();
    await pass(200);
    await flush();
    expect(listed()).toEqual([MARKET]);
    expect(lane.refresh).toHaveBeenCalledTimes(1);
  });

  it("Back as the same person, the list changed meanwhile: a redraw that ended without the new page shows neither the old list nor its count", async () => {
    await elsewhere();
    serverIndex = indexOf([row(30, TRAM), row(20, FERRY)]);
    lane.refresh.mockReset().mockImplementation(() => undefined);
    const texts = watched();
    await back();
    await flush();
    expect(lane.refresh).toHaveBeenCalled();
    await pass(1_000);
    expect(listed()).toEqual([]);
    lane.refresh.mockImplementation(() => drawAgain());
    await pass(READ_AGAIN_MS * 1.3);
    await flush();
    expect(listed()).toEqual([TRAM, FERRY]);
    expect(host.querySelector("b")!.textContent).toBe("2 total");
    for (const text of texts()) expect(text).not.toContain("1 total");
  });

  it("Back, and somebody else signs in while the last person's list is being read: that answer brings nothing of it back", async () => {
    await elsewhere();
    const hers = structuredClone(serverIndex);
    let answer: () => void = () => undefined;
    lane.readAnswerIndex.mockImplementation(() => new Promise((done) => { answer = () => done(hers); }));
    await back();
    await flush();
    const answers = answer;
    signIn("b", "bogdan");
    await act(async () => answers());
    await flush();
    expect(listed()).toEqual([]);
    expect(host.querySelector("b")!.textContent).toBe("");
  });

  it("a drawing of the last person's that was on its way as somebody else signed in is not shown to them", async () => {
    const hers = handOver();
    signIn("b", "bogdan");
    serverIndex = indexOf([row(70, MARKET)]);
    await anotherTabSays();
    expect(lane.loads).toBe(1);
    // The load is on its way: no other drawing is asked for meanwhile.
    expect(lane.refresh).not.toHaveBeenCalled();
    const texts = watched();
    comesIn = hers;
    await act(async () => drawAgain());
    await flush();
    expect(host.textContent).toBe("Loading…");
    expect(box()).toBeNull();
    await loadedAnew();
    expect(listed()).toEqual([MARKET]);
    expect(lane.loads).toBe(1);
    for (const text of texts()) expect(text).not.toContain(FERRY);
  });

  it("one that was on its way as the same person signed in again: the typed words stay, and the list is drawn once more", async () => {
    await type(TYPED);
    const [field, before] = [box()!, handOver()];
    signIn("c", "ana");
    await anotherTabSays();
    comesIn = before;
    lane.refresh.mockClear();
    await act(async () => drawAgain());
    await flush();
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    expect(listed()).toEqual([FERRY]);
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
  });

  it("signed out with words typed: a drawing that was on its way brings no list back", async () => {
    await type(TYPED);
    const before = handOver();
    signOutElsewhere();
    await anotherTabSays();
    comesIn = before;
    await act(async () => drawAgain());
    await flush();
    expect(listed()).toEqual([]);
    expect(box()!.value).toBe(TYPED);
  });

  it("the server takes long to say whose a new session is: the list and its count step off, the typed words stay, and all is back with the answer", async () => {
    await type(TYPED);
    const field = box()!;
    signIn("c", "ana");
    let answer: () => void = () => undefined;
    lane.session = () => new Promise((done) => { answer = () => done({ asker_id: "ana" }); });
    await anotherTabSays();
    await pass(SESSION_ANSWER_LATE_MS - 1);
    expect(listed()).toEqual([FERRY]);
    await pass(1);
    expect(listed()).toEqual([]);
    expect(host.querySelector("b")!.textContent).toBe("");
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    lane.refresh.mockClear();
    await act(async () => answer());
    await flush();
    expect(listed()).toEqual([FERRY]);
    expect(host.querySelector("b")!.textContent).toBe("1 total");
    expect(box()).toBe(field);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("the server cannot say whose a new session is: the list steps off at once, and it is asked again until it can", async () => {
    await type(TYPED);
    signIn("b", "bogdan");
    const asked = vi.fn(async (): Promise<unknown> => { throw new ContractHttpError("BUSY", 503, "x", "BUSY"); });
    lane.session = asked;
    await anotherTabSays();
    expect(listed()).toEqual([]);
    expect(box()!.value).toBe(TYPED);
    await pass(SESSION_AGAIN_MS);
    expect(asked).toHaveBeenCalledTimes(2);
    await pass(SESSION_AGAIN_MS);
    expect(asked).toHaveBeenCalledTimes(2);
    serverIndex = indexOf([row(70, MARKET)]);
    lane.session = async () => ({ asker_id: "bogdan" });
    const texts = watched();
    await pass(SESSION_AGAIN_MS);
    await flush();
    expect(lane.loads).toBe(1);
    expect(host.textContent).toBe("Loading…");
    await loadedAnew();
    expect(listed()).toEqual([MARKET]);
    for (const text of texts()) expect(text).not.toContain(FERRY);
    expect(host.textContent).not.toContain(TYPED);
  });

  it("the page that says the session could not be confirmed comes back by itself once they are signed in again elsewhere", async () => {
    serverConfirms = false;
    lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
    await anotherTabSays();
    expect(host.querySelector("#unconfirmed")).not.toBeNull();
    lane.refresh.mockClear();
    await pass(300_000);
    expect(lane.refresh).not.toHaveBeenCalled();
    signIn("b", "ana");
    // Its first drawing still cannot confirm them: asked again, more rarely each time.
    await anotherTabSays();
    expect(lane.refresh).toHaveBeenCalledTimes(1);
    await pass(DRAW_AGAIN_MS);
    expect(lane.refresh).toHaveBeenCalledTimes(2);
    await pass(DRAW_AGAIN_MS);
    expect(lane.refresh).toHaveBeenCalledTimes(2);
    serverConfirms = true;
    await pass(DRAW_AGAIN_MS);
    await flush();
    expect(host.querySelector("#unconfirmed")).toBeNull();
    expect(listed()).toEqual([FERRY]);
    lane.refresh.mockClear();
    await pass(300_000);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("somebody else signed in: neither the last person's list nor their words are shown to the next", async () => {
    await type(TYPED);
    signIn("b", "bogdan");
    serverIndex = indexOf([row(70, "Should the market move?")]);
    await anotherTabSays();
    expect(host.textContent).not.toContain(FERRY);
    expect(box()).toBeNull();
    expect(lane.loads).toBe(1);
    await loadedAnew();
    expect(listed()).toEqual(["Should the market move?"]);
    expect(box()?.value ?? "").toBe("");
    expect(host.textContent).not.toContain(TYPED);
  });
});
