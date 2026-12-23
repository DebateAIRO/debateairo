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
    busy: () => busy, holdsOnLeaving: () => holds, keep: async () => kept,
    loadedFor: () => marker, rememberLoad: (code) => { marker = code; },
    load: () => { loads.push(site ?? "?"); },
    now: () => Date.now()
  };
  loader = module.createVersionLoader(around);
}
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  site = A; marker = null; busy = false; holds = false; kept = true; loads = []; asked = 0; answerMs = 0;
  await open(A);
});
afterEach(() => {
  loader?.stop();
  loader = null;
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

  it("the website is still the one this page is from: no load, a slow look, and the load when the website follows", async () => {
    watch.announceNewerVersion("UNREADABLE");
    await wait(1);
    expect(loads).toEqual([]);
    expect(loader!.leaving()).toBe(false);
    expect(asked).toBe(1);
    await wait(3 * module.SITE_ASK_EVERY_MS);
    expect(asked).toBe(4);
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
