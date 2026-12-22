import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASIDE_MS, ASIDE_SPREAD_MS, createLiveLine, HIDDEN_CLOSE_MS, LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, SILENT_DEAD_MS, TELL_GAP_MS,
  type LiveChange, type LiveSurroundings, type LiveWatch
} from "../../apps/ui/lib/v4/liveLine.js";
import { createLiveWire } from "../../apps/ui/lib/v4/liveWire.js";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";

/*
 * The tab's one live line, against the stand-in server and a driven clock. The rules under test are the owner's: a page never asks to be
 * reloaded, a change is never missed, and the page is quiet when there is no line.
 */
const REF = "pub-1";
const RUN = "run-1";

type Heard = "shown" | "hidden" | "online" | "putAway" | "session";

function openTab(server: LiveLineStandIn, options: { random?: () => number; session?: string | null } = {}) {
  let hidden = false;
  let session = options.session ?? null;
  let tell: (what: Heard) => void = () => undefined;
  const surroundings: LiveSurroundings = {
    hidden: () => hidden,
    session: () => session,
    random: options.random ?? (() => 0.5),
    watch: (heard) => {
      tell = heard;
      return () => { tell = () => undefined; };
    }
  };
  const line = createLiveLine(surroundings, createLiveWire(liveLineFetch(server, () => session !== null)));
  return {
    line,
    listen(watch: LiveWatch) {
      const told: (LiveChange & { at: number })[] = [];
      const listener = line.listen(watch, (change) => told.push({ ...change, at: Date.now() }));
      return { told, ...listener };
    },
    /** A reader of the public debate: its read answered with the token the server gives now. */
    read: () => ({ publicRef: REF, token: server.publicToken(REF) }) as const,
    hide() { hidden = true; tell("hidden"); },
    show() { hidden = false; tell("shown"); },
    showQuietly() { hidden = false; },
    event: (what: Heard) => tell(what),
    signIn(name: string | null) { session = name; }
  };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const lines = (server: LiveLineStandIn) => server.asked.filter((one) => !one.once);
const looks = (server: LiveLineStandIn) => server.asked.filter((one) => one.once);

let server: LiveLineStandIn;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
  server = new LiveLineStandIn();
});
afterEach(() => vi.useRealTimers());

describe("one line per tab", () => {
  it("several listeners share one line, and each hears only its own kinds", async () => {
    const tab = openTab(server, { session: "s1" });
    const page = tab.listen(tab.read());
    const again = tab.listen(tab.read());
    const list = tab.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS + 10);
    expect(lines(server).map((one) => one.path)).toEqual([`/v1/live?publication=${REF}`]);
    expect(server.openLines).toBe(1);
    expect(tab.line.isOpen()).toBe(true);

    server.change("PAGE", REF);
    await pass(0);
    expect(page.told).toMatchObject([{ kinds: ["PAGE"], certain: true }]);
    expect(again.told).toHaveLength(1);
    expect(list.told).toHaveLength(0);
    server.change("LIST");
    await pass(0);
    expect(list.told).toMatchObject([{ kinds: ["LIST"], certain: true }]);
    expect(page.told).toHaveLength(1);
  });

  it("a visitor's line is the public one; one's own debate and the bare list go to the account's", async () => {
    const visitor = openTab(server);
    visitor.listen(visitor.read());
    const own = openTab(server, { session: "s1" });
    own.listen({ runId: RUN, readAt: Date.now() });
    const list = openTab(server, { session: "s1" });
    list.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS);
    expect(lines(server).map((one) => one.path)).toEqual([`/v1/public/debates/${REF}/live`, `/v1/live?run=${RUN}`, "/v1/live"]);
  });

  it("closes some time after the last listener left, and a page that comes in between finds it open", async () => {
    const tab = openTab(server, { session: "s1" });
    const first = tab.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS);
    first.stop();
    await pass(LINGER_MS - 1_000);
    expect(server.openLines).toBe(1);
    const second = tab.listen({ list: true, readAt: Date.now() });
    await pass(LINGER_MS * 2);
    expect(server.openLines).toBe(1);
    expect(lines(server)).toHaveLength(1);
    second.stop();
    await pass(LINGER_MS);
    expect(server.openLines).toBe(0);
    expect(tab.line.isOpen()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["before", "after"])("a line dropped just %s the last listener left is not opened again", async (order) => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    if (order === "before") server.closeAll();
    await pass(0);
    page.stop();
    server.closeAll();
    await pass(10 * 60_000);
    expect(lines(server)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("parts of a page that start a moment apart are one opening", async () => {
    const tab = openTab(server, { session: "s1" });
    tab.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS / 2);
    tab.listen(tab.read());
    await pass(5_000);
    expect(lines(server).map((one) => one.path)).toEqual([`/v1/live?publication=${REF}`]);
  });

  it("follows the page to another debate with one line, and a second debate on the same page is looked at once a minute", async () => {
    const tab = openTab(server, { session: "s1" });
    const first = tab.listen({ runId: RUN, readAt: Date.now() });
    await pass(SETTLE_MS);
    const second = tab.listen({ publicRef: REF, token: server.publicToken(REF) });
    await pass(SETTLE_MS);
    expect(server.openLines).toBe(1);
    expect(lines(server).at(-1)!.path).toBe(`/v1/live?publication=${REF}`);
    await pass(LOOK_EVERY_MS);
    expect(first.told).toMatchObject([{ certain: false }]);
    expect(second.told).toHaveLength(0);
    second.stop();
    await pass(SETTLE_MS);
    expect(lines(server).at(-1)!.path).toBe(`/v1/live?run=${RUN}`);
    expect(server.openLines).toBe(1);
  });

  it("one listener's failure reaches neither the line nor the others", async () => {
    const tab = openTab(server);
    tab.line.listen(tab.read(), () => { throw new Error("broken part"); });
    const other = tab.listen(tab.read());
    await pass(SETTLE_MS);
    server.change("PAGE", REF);
    await pass(0);
    expect(other.told).toHaveLength(1);
    expect(server.openLines).toBe(1);
  });
});

describe("no change is missed", () => {
  it("between the page's read and the opening of the line", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    server.change("PAGE", REF);
    await pass(SETTLE_MS);
    expect(page.told).toMatchObject([{ kinds: ["PAGE"], certain: true }]);
  });

  it("nothing changed in between: nobody is told", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(5 * 60_000);
    expect(page.told).toHaveLength(0);
    expect(looks(server)).toHaveLength(0);
  });

  it("one's own page, read long before the line opened, is told to look once; read just now, it is not", async () => {
    const old = openTab(server, { session: "s1" });
    const early = old.listen({ runId: RUN, readAt: Date.now() - 20_000 });
    const fresh = old.listen({ list: true, readAt: Date.now() - 1_000 });
    await pass(60_000);
    expect(early.told).toMatchObject([{ kinds: ["PAGE", "CARDS", "DEBATE"], certain: false }]);
    expect(fresh.told).toHaveLength(0);
  });

  it("a part that comes later, showing something older than the line's last news, is told", async () => {
    const tab = openTab(server, { session: "s1" });
    tab.listen({ list: true, readAt: Date.now() });
    await pass(60_000);
    const readAt = Date.now();
    await pass(500);
    server.change("LIST");
    await pass(500);
    const late = tab.listen({ list: true, readAt });
    const newer = tab.listen({ list: true, readAt: Date.now() });
    await pass(0);
    expect(late.told).toHaveLength(1);
    expect(newer.told).toHaveLength(0);
  });

  it("while the line was down: the newest token goes back, and the server tells at once", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    server.change("PAGE", REF);
    await pass(60_000);
    expect(page.told).toHaveLength(1);
    const newest = server.publicToken(REF);
    server.closeAll();
    server.change("CARDS", REF);
    await pass(5_000);
    expect(lines(server).at(-1)!.lastEventId).toBe(newest);
    expect(page.told).toHaveLength(2);
    expect(page.told[1]).toMatchObject({ kinds: ["CARDS"], certain: true });
  });

  it("news that comes while the tab is out of sight waits, and is told when it is looked at", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    tab.hide();
    server.change("PAGE", REF);
    await pass(30_000);
    expect(page.told).toHaveLength(0);
    tab.show();
    await pass(0);
    expect(page.told).toMatchObject([{ kinds: ["PAGE"], certain: true }]);
  });

  it("many changes in a row are one telling every ten seconds, with every kind in it", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    for (let change = 0; change < 30; change += 1) {
      server.change(change % 2 === 0 ? "PAGE" : "CARDS", REF);
      await pass(500);
    }
    await pass(TELL_GAP_MS);
    expect(page.told).toHaveLength(3);
    expect(page.told[1]!.at - page.told[0]!.at).toBeGreaterThanOrEqual(TELL_GAP_MS);
    expect([...page.told[1]!.kinds].sort()).toEqual(["CARDS", "PAGE"]);
  });

  it("a crowded debate: each tab waits its own moment inside the server's spread, and a spread beyond the ceiling is cut", async () => {
    server.spreadMs = 20_000;
    const early = openTab(server, { random: () => 0.1 });
    const late = openTab(server, { random: () => 0.9 });
    const [one, two] = [early.listen(early.read()), late.listen(late.read())];
    await pass(SETTLE_MS);
    const at = Date.now();
    server.change("PAGE", REF);
    await pass(60_000);
    expect(Math.abs(one.told[0]!.at - at - 2_000)).toBeLessThan(20);
    expect(Math.abs(two.told[0]!.at - at - 18_000)).toBeLessThan(20);
    server.spreadMs = 99_000;
    const second = Date.now();
    server.change("PAGE", REF);
    await pass(60_000);
    expect(Math.abs(two.told[1]!.at - second - 27_000)).toBeLessThan(20);
  });
});

describe("a dropped line", () => {
  it("returns after 1 to 5 s, then twice as long each time up to a minute, never two at once", async () => {
    const tab = openTab(server, { random: () => 1 });
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    await pass(60_000);
    server.mode = "DOWN";
    server.closeAll();
    const from = Date.now();
    await pass(10 * 60_000);
    const tries = lines(server).slice(1).map((one) => (one.at - from) / 1_000);
    expect(tries.slice(0, 6)).toEqual([5, 15, 35, 75, 135, 195]);
    server.mode = "ON";
    await pass(60_000);
    expect(server.openLines).toBe(1);
    // It lived: the next drop starts from the first window again.
    await pass(60_000);
    const count = lines(server).length;
    server.closeAll();
    await pass(5_000);
    expect(lines(server)).toHaveLength(count + 1);
  });

  it("a server that opens the line and ends it at once does not bring the tab back every few seconds", async () => {
    const tab = openTab(server, { random: () => 0 });
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    for (let second = 0; second < 300; second += 1) {
      server.closeAll();
      await pass(1_000);
    }
    // 1, 5, 10, 20, then every 30 s at the least.
    expect(lines(server).length).toBeLessThan(15);
  });

  it("an upload with a thousand open tabs: they return spread over the window, each once, and miss nothing", async () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    const tabs = Array.from({ length: 1_000 }, () => {
      const tab = openTab(server, { random });
      return tab.listen(tab.read());
    });
    await pass(60_000);
    expect(server.openLines).toBe(1_000);
    const from = Date.now();
    server.closeAll();
    server.change("PAGE", REF);
    await pass(10_000);
    const back = lines(server).slice(1_000).map((one) => one.at - from);
    expect(back).toHaveLength(1_000);
    expect(server.openLines).toBe(1_000);
    for (let second = 0; second < 10; second += 1) {
      expect(back.filter((at) => at >= second * 1_000 && at < (second + 1) * 1_000).length).toBeLessThan(320);
    }
    expect(tabs.every((tab) => tab.told.length === 1)).toBe(true);
  });

  it("no byte for 40 s: the line is dead, whatever the browser says, and is opened again", async () => {
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    await pass(5 * 60_000);
    expect(lines(server)).toHaveLength(1);
    // The heartbeats stop, the connection stays.
    const quiet = vi.spyOn(TextDecoder.prototype, "decode");
    server.mode = "HELD";
    server.closeAll();
    await pass(3_000);
    expect(lines(server)).toHaveLength(2);
    server.mode = "ON";
    await pass(SILENT_DEAD_MS - 1_000);
    expect(lines(server)).toHaveLength(2);
    expect(tab.line.isOpen()).toBe(false);
    await pass(12_000);
    expect(lines(server)).toHaveLength(3);
    expect(tab.line.isOpen()).toBe(true);
    quiet.mockRestore();
  });
});

describe("sleep, the background and the back button", () => {
  it.each([[["shown", "online"]], [["online", "shown"]], [["shown"]]] as const)(
    "a phone asleep for ten minutes with a public debate open asks once on waking (%s), and is told what changed", async (events) => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS + 60_000);
    tab.hide();
    // Asleep: no timer runs, only the clock moves.
    server.change("PAGE", REF);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const before = server.asked.length;
    tab.showQuietly();
    for (const event of events) tab.event(event);
    await pass(5_000);
    expect(server.asked).toHaveLength(before + 1);
    expect(server.openLines).toBe(1);
    expect(page.told).toMatchObject([{ kinds: ["PAGE"] }]);
  });

  it("a tab out of sight for a minute closes its line and does nothing at all until it is looked at", async () => {
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    tab.hide();
    await pass(HIDDEN_CLOSE_MS - 1_000);
    expect(server.openLines).toBe(1);
    await pass(1_000);
    expect(server.openLines).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const before = server.asked.length;
    server.change("CARDS", REF);
    await pass(60 * 60_000);
    expect(server.asked).toHaveLength(before);
    tab.show();
    await pass(0);
    expect(server.asked).toHaveLength(before + 1);
    expect(page.told).toMatchObject([{ kinds: ["CARDS"], certain: true }]);
  });

  it("the device's clock set back an hour holds neither the news nor the return back", async () => {
    server.spreadMs = 20_000;
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    server.change("PAGE", REF);
    await pass(100);
    vi.setSystemTime(Date.now() - 60 * 60_000);
    await pass(15_000);
    expect(page.told).toHaveLength(1);
    server.closeAll();
    tab.hide();
    vi.setSystemTime(Date.now() - 60 * 60_000);
    tab.show();
    await pass(5_000);
    expect(server.openLines).toBe(1);
  });

  it("a short look at another tab keeps the line", async () => {
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    for (let turn = 0; turn < 5; turn += 1) {
      tab.hide();
      await pass(20_000);
      tab.show();
      await pass(5_000);
    }
    expect(lines(server)).toHaveLength(1);
  });

  it("a line dropped while the tab is out of sight waits for the tab", async () => {
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    tab.hide();
    server.closeAll();
    await pass(30_000);
    expect(lines(server)).toHaveLength(1);
    tab.show();
    await pass(0);
    expect(server.openLines).toBe(1);
  });

  it("a page opened in the background opens its line when it is first looked at", async () => {
    const tab = openTab(server);
    tab.hide();
    tab.listen(tab.read());
    await pass(5 * 60_000);
    expect(server.asked).toHaveLength(0);
    tab.show();
    await pass(0);
    expect(server.openLines).toBe(1);
  });

  it("left with the back button, the line closes at once; taken out again, it opens", async () => {
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    tab.event("putAway");
    await pass(0);
    expect(server.openLines).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    tab.event("shown");
    await pass(0);
    expect(server.openLines).toBe(1);
  });

  it("a look elsewhere between two pages does not close the next page's line later", async () => {
    const tab = openTab(server);
    const first = tab.listen(tab.read());
    await pass(SETTLE_MS);
    first.stop();
    tab.hide();
    await pass(2_000);
    tab.show();
    tab.listen(tab.read());
    await pass(5 * 60_000);
    expect(server.openLines).toBe(1);
    expect(lines(server)).toHaveLength(1);
  });

  it("back online on another network: the old line is not trusted", async () => {
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS + 10_000);
    tab.event("online");
    await pass(0);
    expect(lines(server)).toHaveLength(2);
    expect(server.openLines).toBe(1);
  });

  it("flipping between tabs while the server is down does not hammer it", async () => {
    server.mode = "DOWN";
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    for (let turn = 0; turn < 60; turn += 1) {
      tab.hide();
      await pass(250);
      tab.show();
      await pass(250);
    }
    expect(server.asked.length).toBeLessThanOrEqual(8);
  });
});

describe("without a line: the slow look, and not a word", () => {
  it("over the limit: one look a minute, a change is still told, and the line is tried again after fifteen minutes", async () => {
    server.mode = "OVER";
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    const refused = Date.now();
    await pass(10 * LOOK_EVERY_MS);
    expect(looks(server)).toHaveLength(10);
    expect(page.told).toHaveLength(0);
    server.change("PAGE", REF);
    await pass(LOOK_EVERY_MS);
    expect(page.told).toMatchObject([{ certain: false }]);
    await pass(refused + ASIDE_MS - 1_000 - Date.now());
    expect(lines(server)).toHaveLength(1);
    server.mode = "ON";
    await pass(ASIDE_SPREAD_MS + 1_000);
    expect(lines(server)).toHaveLength(2);
    expect(server.openLines).toBe(1);
    const before = looks(server).length;
    await pass(5 * 60_000);
    expect(looks(server)).toHaveLength(before);
  });

  it("over the limit, a change made before the first look is told too; a longer wait the server asks for is kept", async () => {
    server.mode = "OVER";
    server.retryAfterSeconds = 3_600;
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    server.change("PAGE", REF);
    await pass(LOOK_EVERY_MS / 2 + SETTLE_MS);
    expect(page.told).toHaveLength(1);
    await pass(50 * 60_000);
    expect(lines(server)).toHaveLength(1);
  });

  it("over the limit and out of sight: no look; back in front: one look at once", async () => {
    server.mode = "OVER";
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(5 * LOOK_EVERY_MS);
    tab.hide();
    const before = server.asked.length;
    await pass(5 * 60_000);
    expect(server.asked).toHaveLength(before);
    tab.show();
    tab.event("online");
    await pass(0);
    expect(looks(server)).toHaveLength(before);
    expect(lines(server)).toHaveLength(1);
  });

  it("the looks refused as well: the listeners are told to read for themselves", async () => {
    server.mode = "OVER";
    const tab = openTab(server);
    const wire = createLiveWire((async () => new Response(null, { status: 429 })) as typeof fetch);
    const told: LiveChange[] = [];
    const line = createLiveLine({ hidden: () => false, session: () => null, random: () => 0.5, watch: () => () => undefined }, wire);
    line.listen(tab.read(), (change) => told.push(change));
    await pass(LOOK_EVERY_MS);
    expect(told).toHaveLength(0);
    await pass(2 * LOOK_EVERY_MS);
    expect(told.length).toBeGreaterThan(0);
  });

  it("an older server: told to look at once (the debate may be gone), then once a minute, and no request storm", async () => {
    server.mode = "OLD";
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(SETTLE_MS);
    expect(page.told).toMatchObject([{ certain: false }]);
    await pass(10 * LOOK_EVERY_MS);
    expect(page.told).toHaveLength(11);
    expect(server.asked).toHaveLength(1);
    server.mode = "ON";
    await pass(ASIDE_MS);
    expect(server.openLines).toBe(1);
  });

  it("a network that holds the answer back: after two lines without a byte the tab looks instead", async () => {
    server.mode = "HELD";
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(10 * 60_000);
    expect(lines(server)).toHaveLength(2);
    expect(looks(server).length).toBeGreaterThanOrEqual(8);
    server.change("PAGE", REF);
    await pass(LOOK_EVERY_MS);
    expect(page.told).toHaveLength(1);
  });

  it("a server fault that lasts: the returns go on, and the looks are not put off by them", async () => {
    server.mode = "DOWN";
    const tab = openTab(server);
    const page = tab.listen(tab.read());
    await pass(10 * 60_000);
    expect(page.told.length).toBeGreaterThanOrEqual(8);
    expect(page.told.length).toBeLessThanOrEqual(11);
  });

  it("no connection at all: nobody is told anything, and nothing is thrown", async () => {
    const told: LiveChange[] = [];
    const line = createLiveLine({ hidden: () => false, session: () => null, random: () => 0.5, watch: () => () => undefined },
      createLiveWire((async () => { throw new TypeError("offline"); }) as typeof fetch));
    line.listen({ publicRef: REF, token: "t" }, (change) => told.push(change));
    await pass(10 * 60_000);
    expect(told).toHaveLength(0);
  });

  it("a browser that cannot read an answer as it arrives looks from the start", async () => {
    const fetchOne = liveLineFetch(server);
    const tab = openTab(server);
    const told: LiveChange[] = [];
    const line = createLiveLine({ hidden: () => false, session: () => null, random: () => 0.5, watch: () => () => undefined },
      createLiveWire((async (input: RequestInfo | URL, init?: RequestInit) => {
        const answer = await fetchOne(input, init);
        if (answer.headers.get("content-type")!.includes("event-stream")) Object.defineProperty(answer, "body", { value: null });
        return answer;
      }) as typeof fetch));
    line.listen(tab.read(), (change) => told.push(change));
    await pass(60_000);
    server.change("PAGE", REF);
    await pass(LOOK_EVERY_MS);
    expect(lines(server)).toHaveLength(1);
    expect(told).toHaveLength(1);
  });
});

describe("the session", () => {
  it("signing out closes the account's line; the public debate goes on as a visitor's", async () => {
    const tab = openTab(server, { session: "s1" });
    tab.listen(tab.read());
    const list = tab.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS);
    tab.signIn(null);
    tab.event("session");
    await pass(0);
    expect(server.openLines).toBe(1);
    expect(lines(server).at(-1)!.path).toBe(`/v1/public/debates/${REF}/live`);
    await pass(10 * 60_000);
    expect(list.told).toHaveLength(0);
  });

  it("signed out in another tab: noticed at the next heartbeat, and with nothing public on screen nothing is asked again", async () => {
    const tab = openTab(server, { session: "s1" });
    tab.listen({ list: true, readAt: Date.now() });
    await pass(SETTLE_MS);
    tab.signIn(null);
    await pass(15_000);
    expect(server.openLines).toBe(0);
    const before = server.asked.length;
    await pass(10 * 60_000);
    expect(server.asked).toHaveLength(before);
  });

  it("a session the server has ended is not asked with twice, though the browser still holds it; a new one is", async () => {
    let refused = 0;
    let session = "s1";
    let tell: (what: Heard) => void = () => undefined;
    const line = createLiveLine({ hidden: () => false, session: () => session, random: () => 0.5, watch: (heard) => { tell = heard; return () => undefined; } },
      createLiveWire((async () => { refused += 1; return new Response("{}", { status: 401 }); }) as typeof fetch));
    line.listen({ list: true, readAt: Date.now() }, () => undefined);
    await pass(30 * 60_000);
    expect(refused).toBe(1);
    session = "s2";
    tell("session");
    await pass(0);
    expect(refused).toBe(2);
  });

  it("the token and the refs go nowhere but the two routes: nothing is stored, nothing is logged", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const tab = openTab(server);
    tab.listen(tab.read());
    await pass(SETTLE_MS);
    server.change("PAGE", REF);
    server.closeAll();
    server.mode = "DOWN";
    await pass(5 * 60_000);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
