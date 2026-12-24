import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import type { VersionLoader, VersionSurroundings } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { createSeed } from "../../tools/v4-mock-api/seed.js";
import { privateCopySamples } from "../../tools/v4-mock-api/private-copy-seed.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/**
 * A page left open through an upload loads the version now serving by itself, once per version, when nothing would be lost. Here the
 * decision itself, over a made-up browser and website; what counts as "something would be lost" is new-version-by-itself.test.tsx's.
 */
type Load = typeof import("../../apps/ui/lib/v3/newVersionLoad.js");
type Watch = typeof import("../../apps/ui/lib/v3/releaseWatch.js");
const A = "a".repeat(12);
const B = "b".repeat(12);
const keyOf = (code: string): string => ["r17", code].join("-");

let watch: Watch;
let module: Load;
let loader: VersionLoader | null = null;
/** The website now serving, and what the tab keeps from one page to the next. */
let site: string | null;
let marker: string | null;
let own: string;
let busy: boolean;
let holds: boolean;
let kept: boolean;
let loads: string[];
let asked: number;
/** How long the website takes to answer. */
let answerMs: number;
/** How long the page's own requests still take, and how long what the page keeps takes to be saved. */
let settleMs: number;
let keepMs: number;
let keeps: number;
/** What `busy` was asked: whether the tab was shown a moment ago. */
let askedAsShown: boolean[];

/** A page of build `build`, opened in this tab: its module state is new, the tab's history entry is not. */
async function open(build: string): Promise<void> {
  loader?.stop();
  vi.resetModules();
  own = build;
  vi.stubEnv("NEXT_PUBLIC_DEBATEAI_RELEASE_CODE", build);
  watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
  module = await import("../../apps/ui/lib/v3/newVersionLoad.js");
  const around: VersionSurroundings = {
    own: () => own,
    ask: async () => { asked += 1; if (answerMs > 0) await new Promise((done) => { setTimeout(done, answerMs); }); if (site === null) throw new Error("offline"); return site; },
    busy: (shown) => { askedAsShown.push(shown); return busy; },
    holdsOnLeaving: () => holds,
    keep: async () => { keeps += 1; if (keepMs > 0) await new Promise((done) => { setTimeout(done, keepMs); }); return kept; },
    settled: async () => { if (settleMs > 0) await new Promise((done) => { setTimeout(done, settleMs); }); },
    loadedFor: () => marker, rememberLoad: (code) => { marker = code; },
    load: () => { loads.push(site ?? "?"); },
    now: () => Date.now()
  };
  loader = module.createVersionLoader(around);
}
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  site = A; marker = null; busy = false; holds = false; kept = true; loads = []; asked = 0; answerMs = 0; settleMs = 0; keepMs = 0; keeps = 0; askedAsShown = [];
  // In the middle of the spread: each wait is exactly the one named.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  await open(A);
});
afterEach(() => {
  loader?.stop();
  loader = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("another version serves and the page still reads its answers", () => {
  beforeEach(async () => {
    site = B;
    watch.noteReleaseHeader(keyOf(B));
    await wait(0);
  });

  it("nothing happens by itself while the person reads; the next link is loaded in full", async () => {
    await wait(60 * 60_000);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(true);
  });

  it("a link is left to the site while something would be lost by a full load", () => {
    holds = true;
    expect(loader!.leaving()).toBe(false);
  });

  it("the tab shown again loads it once; shown again while busy does nothing, and nothing comes later by itself", async () => {
    busy = true;
    loader!.shown();
    await wait(1);
    busy = false;
    await wait(60_000);
    expect(loads).toEqual([]);
    loader!.shown();
    await wait(1);
    expect(loads).toEqual([B]);
    loader!.shown();
    await wait(1);
    expect(loads).toEqual([B]);
  });

  it("what the page keeps and could not save holds the load", async () => {
    kept = false;
    loader!.shown();
    await wait(1);
    expect(loads).toEqual([]);
    expect(marker).toBeNull();
  });
});

describe("a read was refused", () => {
  it("the page loads the new version at once", async () => {
    site = B;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    expect(loads).toEqual([B]);
  });

  it("while something would be lost it waits, and loads as soon as that is over", async () => {
    site = B; busy = true;
    watch.announceNewerVersion("UNREADABLE");
    await wait(10 * 60_000);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(true);
    busy = false;
    await wait(module.WAITING_LOOK_MS);
    expect(loads).toEqual([B]);
  });

  it("the website is still the one this page is from: no load, a few looks soon, then slow ones, and the load when the website follows", async () => {
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(false);
    expect(asked).toBe(1);
    const soon = module.SITE_ASK_SOON_MS;
    for (const [at, ms] of soon.entries()) {
      await wait(ms - 2);
      expect(asked).toBe(1 + at);
      await wait(2);
      expect(asked).toBe(2 + at);
    }
    await wait(3 * module.SITE_ASK_EVERY_MS);
    expect(asked).toBe(4 + soon.length);
    expect(loads).toEqual([]);
    site = B;
    await wait(module.SITE_ASK_EVERY_MS + module.WAITING_LOOK_MS);
    expect(loads).toEqual([B]);
  });

  it("a website that does not answer is no other version", async () => {
    site = null;
    watch.announceNewerVersion("UNREADABLE");
    await wait(60_000);
    expect(loads).toEqual([]);
  });

  it("a website that fails once at the change-over: asked again within seconds, and the page loads", async () => {
    site = null;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    site = B;
    await wait(15_000);
    expect(loads).toEqual([B]);
  });

  it("pages left open do not all ask again at the same moment", async () => {
    const at: number[] = [];
    for (const random of [0, 0.999]) {
      vi.spyOn(Math, "random").mockReturnValue(random);
      await open(A);
      asked = 0;
      watch.announceNewerVersion("UNREADABLE");
      await wait(1);
      let waited = 0;
      while (asked < 2 && waited < 60_000) { await wait(100); waited += 100; }
      at.push(waited);
    }
    expect(at[0]).toBeLessThan(8_000);
    expect(at[1]).toBeGreaterThan(12_000);
    expect(at[1]).toBeLessThan(13_000);
  });

  it("the website that answered another version names none, or none that can be told, just before the load: nothing is loaded", async () => {
    site = B; busy = true;
    watch.announceNewerVersion("UNREADABLE");
    await wait(module.ANSWER_FRESH_MS + 1);
    site = null; busy = false;
    await wait(module.WAITING_LOOK_MS);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(false);
  });

  it("typing that begins while the page's requests end, while the website is asked, or while the words are saved: nothing is loaded", async () => {
    for (const slow of ["settle", "ask", "keep"] as const) {
      settleMs = slow === "settle" ? 500 : 0;
      keepMs = slow === "keep" ? 500 : 0;
      await open(A);
      site = B; busy = true; loads = [];
      watch.announceNewerVersion("UNREADABLE");
      await wait(module.ANSWER_FRESH_MS + 1);
      answerMs = slow === "ask" ? 500 : 0;
      busy = false;
      await wait(module.WAITING_LOOK_MS + 100);
      expect(loads, slow).toEqual([]);
      busy = true;
      await wait(60_000);
      expect(loads, slow).toEqual([]);
      answerMs = 0;
    }
  });

  it("two reasons to load at once: one load", async () => {
    site = B; settleMs = 500;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    marker = null;
    loader!.shown();
    loader!.shown();
    await wait(400);
    expect(loads).toEqual([]);
    await wait(60_000);
    expect(loads).toEqual([B]);
  });

  it("while the page's requests take long, the looks do not pile up: what it keeps is saved once", async () => {
    site = B; settleMs = 5_000; kept = false;
    watch.announceNewerVersion("UNREADABLE");
    await wait(5_000 + module.WAITING_LOOK_MS);
    expect(keeps).toBe(1);
  });

  it("a watch that was stopped loads nothing and asks nothing more", async () => {
    settleMs = 500;
    site = B;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    loader!.stop();
    let before = asked;
    await wait(60 * 60_000);
    expect(loads).toEqual([]);
    expect(asked).toBe(before);
    expect(loader!.leaving()).toBe(false);
    // Stopped while the website is being asked again.
    await open(A);
    site = null;
    watch.announceNewerVersion("UNREADABLE");
    await wait(module.SITE_ASK_SOON_MS[0] - 100);
    answerMs = 500;
    await wait(200);
    loader!.stop();
    before = asked;
    await wait(60 * 60_000);
    expect(asked).toBe(before);
  });

  it("only the tab shown a moment ago is taken as not being read", async () => {
    site = B; busy = true;
    watch.noteReleaseHeader(keyOf(B));
    await wait(1);
    loader!.shown();
    await wait(1);
    expect(new Set(askedAsShown)).toEqual(new Set([true]));
    askedAsShown = [];
    watch.announceNewerVersion("UNREADABLE");
    await wait(module.WAITING_LOOK_MS);
    expect(new Set(askedAsShown)).toEqual(new Set([false]));
  });

  it("something a newer version made, from another website: loaded; from this same one: nothing to load", async () => {
    watch.announceNewerVersion("MADE_BY_NEWER");
    await wait(60_000);
    expect(loads).toEqual([]);
    await open(A);
    site = B;
    watch.announceNewerVersion("MADE_BY_NEWER");
    await wait(1);
    expect(loads).toEqual([B]);
  });
});

describe("a way back, and no loop", () => {
  it("one load per change: to the new version, back to the old one, and forward again", async () => {
    site = B;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    await open(B);
    await wait(60_000);
    expect(loads).toEqual([B]);
    site = A;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    await open(A);
    await wait(60_000);
    expect(loads).toEqual([B, A]);
    site = B;
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    expect(loads).toEqual([B, A, B]);
  });

  it("a load that brings the same old page back is not tried again for that version; a link still is", async () => {
    site = B;
    for (let page = 0; page < 5; page += 1) {
      await open(A);
      watch.announceNewerVersion("UNREADABLE");
      await wait(5 * 60_000);
      loader!.shown();
      await wait(1);
    }
    expect(loads).toEqual([B]);
    expect(loader!.leaving()).toBe(true);
  });

  it("the site went back before the load: the website is asked again, and nothing is loaded", async () => {
    site = B; busy = true;
    watch.announceNewerVersion("UNREADABLE");
    await wait(module.ANSWER_FRESH_MS + 1);
    site = A; busy = false;
    await wait(module.WAITING_LOOK_MS);
    expect(loads).toEqual([]);
  });

  it("a page or a website of unknown revision compares nothing", async () => {
    site = "0".repeat(12);
    watch.announceNewerVersion("UNREADABLE");
    await wait(60_000);
    await open("0".repeat(12));
    site = B;
    watch.announceNewerVersion("UNREADABLE");
    await wait(60_000);
    expect(loads).toEqual([]);
  });
});

describe("a quiet page that asks the server nothing", () => {
  it("asks the website when it is shown again, at most once in five minutes, and loads the new version", async () => {
    loader!.shown();
    await wait(1);
    loader!.shown();
    await wait(1);
    expect(asked).toBe(1);
    expect(loads).toEqual([]);
    site = B;
    await wait(module.SITE_ASK_EVERY_MS);
    expect(asked).toBe(1);
    loader!.shown();
    await wait(1);
    expect(loads).toEqual([B]);
  });
});

describe("the website answers late", () => {
  it("the person is reading by then: nothing loads by itself, the next link is loaded in full", async () => {
    site = B; answerMs = module.JUST_SHOWN_MS + 1;
    loader!.shown();
    await wait(60_000);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(true);
  });
});

describe("the reads an older page refuses", () => {
  const seed = createSeed(fixture);
  const run = "11111111-1111-4111-8111-111111111111";
  const answer = seed.answer({ answerId: "aaaa1111-1111-4111-8111-111111111111", runRef: run, question: "Q?",
    askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z" }) as Record<string, unknown>;
  const publicPage = seedPublicDebates().find((page) => page.publication_ref === PUBLIC_REF || page.public_ref === PUBLIC_REF)!;
  type Client = ReturnType<typeof import("../../apps/ui/lib/api.js")["createBrowserContractClient"]>;
  const copyDebate = privateCopySamples(publicPage).find((one) => one.label === "GET /v1/account/private-copies/{id}/debate (ONE_DIG)")!.body as Record<string, unknown>;
  const running = { run_ref: run, question_line: "Q?", state: "RUNNING", terminal_reason: null, hold_until: null };
  const reads: readonly (readonly [string, Record<string, unknown>, (client: Client) => Promise<unknown>])[] = [
    ["GET /v1/runs/{id}", running, (client) => client.readRun(run)],
    ["GET /v1/answers/{id}", answer, (client) => client.readAnswer("aaaa1111-1111-4111-8111-111111111111")],
    ["GET /v1/runs/{id}/answer", answer, (client) => client.readRunAnswer(run)],
    ["GET /v1/runs/{id}/investigation", { investigation_id: null, root_run_id: run, state: "OPEN", digs: 0, versions: [], current: null }, (client) => client.readInvestigation(run)],
    ["GET /v1/public/debates/{id}", publicPage, (client) => client.readPublicDebate(PUBLIC_REF)],
    ["GET /v1/account/private-copies/{id}/debate", copyDebate, (client) => client.readPrivateCopyDebate(PUBLIC_REF)]
  ];
  async function answering(body: unknown): Promise<Client> {
    const { createBrowserContractClient } = await import("../../apps/ui/lib/api.js");
    return createBrowserContractClient((async () => new Response(JSON.stringify(body), {
      status: 200, headers: { "content-type": "application/json", "x-debateai-release": keyOf(B) }
    })) as unknown as typeof fetch, "/api");
  }

  it.each(reads)("%s with a member this page does not know: one load, never two", async (_route, body, read) => {
    site = B;
    // The same answer without the new member is read, so it is the member that is refused.
    await read(await answering(body));
    await wait(1);
    expect(watch.newerVersionReason()).toBe("NEWER_BUILD");
    expect(loads).toEqual([]);
    const client = await answering({ ...body, a_new_member: true });
    await expect(read(client)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(read(client)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await wait(60_000);
    expect(loads).toEqual([B]);
  });

});
