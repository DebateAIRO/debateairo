import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ContractHttpError, type Answer, type RunProjection, type Session } from "@debateai/contract";
import { handleReportRequest, type ReportReader, type ReportRenderer } from "../../apps/ui/lib/report/reportRoute.js";
import { REPORT_RENDER_LIMITS, ReportRenderGate, type ReportRenderLimits } from "../../apps/ui/lib/report/reportRenderGate.js";
import {
  STORY_FIXTURE_ANSWER,
  STORY_FIXTURE_DEBATE_ID,
  STORY_FIXTURE_LANGUAGE,
  storyFixture
} from "../../apps/ui/lib/v3/storyFixture.js";

/**
 * GET /debate/{id}/report makes a whole PDF in the one UI process. The render
 * gate bounds that: a few at once in the process, one per signed-in owner,
 * a short bounded queue, and a quick plain refusal with Retry-After beyond it.
 */

const NOW = new Date("2026-09-26T12:00:00.000Z");
const FAKE_PDF = Buffer.from("%PDF-1.3 fake");
const session = (name: string): string => name.repeat(43).slice(0, 43);

const fixtureWords = JSON.parse(readFileSync(
  resolve(process.cwd(), "apps/ui/messages", STORY_FIXTURE_LANGUAGE.tag, "public.json"), "utf8"
)) as Record<string, string>;
const tryAgain = fixtureWords["public.report.error.tryAgain"];
const signIn = fixtureWords["public.report.error.signIn"];

function runProjection(): RunProjection {
  return {
    run_ref: STORY_FIXTURE_ANSWER.run_ref,
    question_line: STORY_FIXTURE_ANSWER.question_line,
    state: "SETTLED",
    terminal_reason: null,
    hold_until: null,
    argument_language: STORY_FIXTURE_LANGUAGE
  };
}

/** The session as GET /v1/session answers it: one `asker_id` per owner name, whichever session asks (NV-26). */
function ownerSession(owner: string): Session {
  return {
    asker_id: `owner:00000000-0000-4000-8000-${Buffer.from(owner).toString("hex").padStart(12, "0").slice(-12)}`,
    session_id: "00000000-0000-4000-8000-000000000001",
    caller_scope: "ASKER",
    ownership_provenance: "server_session",
    provisional_identity_model: false
  };
}

/** The reads of one owner's ready report; the API names `owner` as the session's owner. */
function readerFor(owner: string): ReportReader {
  return {
    readAnswer: async () => STORY_FIXTURE_ANSWER,
    readRunAnswer: async () => { throw new ContractHttpError("NOT_FOUND", 404, "ANSWER_NOT_SERVED"); },
    readRun: async () => runProjection(),
    readAnswerStory: async () => storyFixture("READY"),
    readAnswerDisclosure: async () => { throw new ContractHttpError("NOT_FOUND", 404, "DISCLOSURE_NOT_FOUND"); },
    readSession: async () => ownerSession(owner)
  };
}

/** A render that only finishes when the test says so, counting how many run at once. */
function heldRenders() {
  const held: Array<{ finish: () => void; fail: () => void }> = [];
  const state = { active: 0, peak: 0, started: 0 };
  const render: ReportRenderer = () => {
    state.active += 1;
    state.started += 1;
    state.peak = Math.max(state.peak, state.active);
    return new Promise<Buffer>((resolveRender, rejectRender) => {
      held.push({
        finish: () => { state.active -= 1; resolveRender(FAKE_PDF); },
        fail: () => { state.active -= 1; rejectRender(new Error("layout exploded")); }
      });
    });
  };
  return {
    render,
    state,
    finishNext: () => held.shift()!.finish(),
    failNext: () => held.shift()!.fail(),
    started: (count: number) => vi.waitFor(() => expect(state.started).toBe(count))
  };
}

function request(
  sessionCookie: string,
  render: ReportRenderer,
  gate?: ReportRenderGate,
  extra: Readonly<{ signal?: AbortSignal; client?: ReportReader; owner?: string }> = {}
): Promise<Response> {
  return handleReportRequest({
    id: STORY_FIXTURE_DEBATE_ID,
    sessionCookie,
    interfaceLocale: "en",
    // Unless a case names the owner, each session is its own owner.
    client: () => extra.client ?? readerFor(extra.owner ?? sessionCookie),
    now: NOW,
    render,
    ...(gate === undefined ? {} : { gate }),
    ...(extra.signal === undefined ? {} : { signal: extra.signal })
  });
}

function gate(limits: Partial<ReportRenderLimits>): ReportRenderGate {
  return new ReportRenderGate({ ...REPORT_RENDER_LIMITS, ...limits });
}

/**
 * Holds every timer armed with exactly `delayMs` until the test fires it. The gate's wait is a real timer: a test that shortens
 * it and then lets a later waiter in is racing it, and on a busy machine the turns before the render finishes can take longer
 * than the wait, so the waiter is refused although the code is right. Holding the timer keeps the product's callback and the
 * delay it asked for, and takes only the clock out of the race.
 */
function holdTimers(delayMs: number): Readonly<{ armed(): number; fire(): void; restore(): void }> {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const held = new Map<unknown, () => void>();
  let armed = 0;
  const set = vi.spyOn(globalThis, "setTimeout").mockImplementation(((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
    if (delay !== delayMs) return realSetTimeout(handler as () => void, delay, ...rest);
    armed += 1;
    // A real timer that never comes due stands in for the held one, so the code has a handle to clear and to unref.
    const placeholder = realSetTimeout(() => undefined, 2 ** 31 - 1);
    (placeholder as unknown as { unref?: () => void }).unref?.();
    held.set(placeholder, handler as () => void);
    return placeholder;
  }) as unknown as typeof setTimeout);
  // A wait the code clears (a waiter that got its turn) is dropped: firing must not run it.
  const clear = vi.spyOn(globalThis, "clearTimeout").mockImplementation(((timer?: Parameters<typeof clearTimeout>[0]) => {
    held.delete(timer);
    realClearTimeout(timer);
  }) as typeof clearTimeout);
  return Object.freeze({
    armed: () => armed,
    fire: () => {
      const due = [...held];
      held.clear();
      for (const [placeholder, run] of due) {
        realClearTimeout(placeholder as Parameters<typeof clearTimeout>[0]);
        run();
      }
    },
    restore: () => {
      set.mockRestore();
      clear.mockRestore();
      for (const placeholder of held.keys()) realClearTimeout(placeholder as Parameters<typeof clearTimeout>[0]);
      held.clear();
    }
  });
}

/** Lets every pending read and queue step run, so a request that could start would have. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done));
}

/** A refusal must come at once; one that waits for a render would hang here, so it fails instead. */
function quickly(pending: Promise<Response>, withinMs = 2_000): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    pending,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`not answered within ${withinMs} ms`)), withinMs);
    })
  ]).finally(() => clearTimeout(timer));
}

async function expectRefused(pending: Promise<Response>, status: 429 | 503, retryAfterSeconds: number): Promise<void> {
  const response = await quickly(pending);
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("retry-after")).toBe(String(retryAfterSeconds));
  expect(await response.text()).toBe(tryAgain);
}

describe("the report render gate", () => {
  it("makes at most the process's limit of reports at once, however many owners ask together", async () => {
    expect(REPORT_RENDER_LIMITS.concurrent).toBe(2);
    const renders = heldRenders();
    const owners = ["a", "b", "c", "d", "e", "f"];
    // The process's own gate, as the route uses it.
    const responses = owners.map((owner) => request(session(owner), renders.render));
    await renders.started(REPORT_RENDER_LIMITS.concurrent);
    await settle();
    expect(renders.state.started).toBe(REPORT_RENDER_LIMITS.concurrent);
    for (let finished = 0; finished < owners.length; finished += 1) {
      renders.finishNext();
      await renders.started(Math.min(owners.length, REPORT_RENDER_LIMITS.concurrent + finished + 1));
    }
    for (const response of await Promise.all(responses)) expect(response.status).toBe(200);
    expect(renders.state.peak).toBe(REPORT_RENDER_LIMITS.concurrent);
    expect(renders.state.active).toBe(0);
  });

  it("refuses a second download from the same session while its first is made, and still serves another owner", async () => {
    const renders = heldRenders();
    const fresh = gate({ concurrent: 2, retryAfterSeconds: 7 });
    const first = request(session("a"), renders.render, fresh);
    await renders.started(1);

    await expectRefused(request(session("a"), renders.render, fresh), 429, 7);

    const other = request(session("b"), renders.render, fresh);
    await renders.started(2);
    renders.finishNext();
    renders.finishNext();
    expect((await first).status).toBe(200);
    expect((await other).status).toBe(200);

    // Once the first is done, the same session may download again.
    const again = request(session("a"), renders.render, fresh);
    await renders.started(3);
    renders.finishNext();
    expect((await again).status).toBe(200);
  });

  it("refuses at once when every place and every waiting place is taken", async () => {
    const renders = heldRenders();
    const fresh = gate({ concurrent: 1, waiting: 1, retryAfterSeconds: 5 });
    const making = request(session("a"), renders.render, fresh);
    await renders.started(1);
    const waiting = request(session("b"), renders.render, fresh);
    await settle();

    // Answered while the first render is still held: the refusal never waits for a place.
    await expectRefused(request(session("c"), renders.render, fresh), 503, 5);
    expect(renders.state.started).toBe(1);

    renders.finishNext();
    await renders.started(2);
    renders.finishNext();
    expect((await making).status).toBe(200);
    expect((await waiting).status).toBe(200);
  });

  it("refuses a waiting request whose wait runs out, and frees its waiting place", async () => {
    const renders = heldRenders();
    const wait = holdTimers(30);
    try {
      const fresh = gate({ concurrent: 1, waiting: 1, waitMs: 30, retryAfterSeconds: 5 });
      const making = request(session("a"), renders.render, fresh);
      await renders.started(1);

      // The waiter's wait runs out when the test says so.
      const waiting = request(session("b"), renders.render, fresh);
      await vi.waitFor(() => expect(wait.armed()).toBe(1));
      wait.fire();
      await expectRefused(waiting, 503, 5);
      expect(renders.state.started).toBe(1);

      // The same session's place and the waiting place are both free again; this waiter's wait never runs out.
      const later = request(session("b"), renders.render, fresh);
      await settle();
      renders.finishNext();
      await renders.started(2);
      renders.finishNext();
      expect((await making).status).toBe(200);
      expect((await later).status).toBe(200);
    } finally {
      wait.restore();
    }
  });

  it("frees the place of a render that fails, for the same session and for whoever waits", async () => {
    const renders = heldRenders();
    const fresh = gate({ concurrent: 1, waiting: 1 });
    const failing = request(session("a"), renders.render, fresh);
    await renders.started(1);
    const waiting = request(session("b"), renders.render, fresh);
    await settle();

    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renders.failNext();
    const failed = await failing;
    expect(logged).toHaveBeenCalledWith("[STORY_REPORT_RENDER_FAILED]");
    logged.mockRestore();
    expect(failed.status).toBe(500);
    expect(failed.headers.get("retry-after")).toBeNull();
    await renders.started(2);
    renders.finishNext();
    expect((await waiting).status).toBe(200);

    const retried = request(session("a"), renders.render, fresh);
    await renders.started(3);
    renders.finishNext();
    expect((await retried).status).toBe(200);
    expect(renders.state.active).toBe(0);
  });

  it("drops a download abandoned while it waits: its waiting place and its session are free at once, and it is never made", async () => {
    const renders = heldRenders();
    const fresh = gate({ concurrent: 1, waiting: 1 });
    const making = request(session("a"), renders.render, fresh);
    await renders.started(1);
    const browser = new AbortController();
    const abandoned = request(session("b"), renders.render, fresh, { signal: browser.signal });
    await settle();
    await expectRefused(request(session("c"), renders.render, fresh), 503, 5);

    browser.abort();
    await expectRefused(abandoned, 503, 5);

    // The same session asks again at once: it waits (not 429, not 503) and is served.
    const retried = request(session("b"), renders.render, fresh);
    await settle();
    renders.finishNext();
    await renders.started(2);
    renders.finishNext();
    expect((await making).status).toBe(200);
    expect((await retried).status).toBe(200);
    expect(renders.state.started).toBe(2);
  });

  it("never makes a download abandoned before its render starts, and frees its place", async () => {
    const fresh = gate({ concurrent: 1, waiting: 0 });
    const browser = new AbortController();
    // The browser goes away while the story is being read.
    const client: ReportReader = {
      ...readerFor("a"),
      readAnswerStory: async () => { browser.abort(); return storyFixture("READY"); }
    };
    const render = vi.fn<ReportRenderer>(async () => FAKE_PDF);
    await expectRefused(request(session("a"), render, fresh, { signal: browser.signal, client }), 503, 5);
    expect(render).not.toHaveBeenCalled();

    const next = await quickly(request(session("b"), render, fresh));
    expect(next.status).toBe(200);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("serves a single download exactly as before, byte for byte, from a PDF that is a view into a larger buffer", async () => {
    const backing = Buffer.concat([Buffer.from("head"), FAKE_PDF, Buffer.from("tail")]);
    const view = backing.subarray(4, 4 + FAKE_PDF.length);
    expect(view.byteOffset).toBeGreaterThan(0);
    const response = await quickly(request(session("a"), async () => view));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("retry-after")).toBeNull();
    expect(Buffer.from(await response.arrayBuffer())).toEqual(FAKE_PDF);
  });
});

describe("the render gate counts owners, not sessions (NV-26)", () => {
  it("refuses a second session of the same owner while the first is made, and still serves another owner", async () => {
    const renders = heldRenders();
    const fresh = gate({ concurrent: 2, retryAfterSeconds: 7 });
    const first = request(session("a"), renders.render, fresh, { owner: "A" });
    await renders.started(1);

    await expectRefused(request(session("b"), renders.render, fresh, { owner: "A" }), 429, 7);

    const other = request(session("c"), renders.render, fresh, { owner: "B" });
    await renders.started(2);
    renders.finishNext();
    renders.finishNext();
    expect((await first).status).toBe(200);
    expect((await other).status).toBe(200);
  });

  it("lets ten sessions of one owner hold one place, so another owner is admitted, not refused", async () => {
    const renders = heldRenders();
    // The process's limits: 2 making, 8 waiting, 20 s, Retry-After 5.
    const fresh = gate({});
    const first = request(session("a"), renders.render, fresh, { owner: "A" });
    await renders.started(1);

    for (const name of ["b", "c", "d", "e", "f", "g", "h", "i", "j"]) {
      await expectRefused(request(session(name), renders.render, fresh, { owner: "A" }), 429, 5);
    }

    const other = request(session("k"), renders.render, fresh, { owner: "B" });
    await renders.started(2);
    expect(renders.state.started).toBe(2);
    renders.finishNext();
    renders.finishNext();
    expect((await first).status).toBe(200);
    expect((await other).status).toBe(200);

    // Once its report is made, the owner may download again, from any of its sessions.
    const again = request(session("b"), renders.render, fresh, { owner: "A" });
    await renders.started(3);
    renders.finishNext();
    expect((await again).status).toBe(200);
  });

  it("keys on the owner the API names, read once after the report is ready, with the request's own client", async () => {
    const render = vi.fn<ReportRenderer>(async () => FAKE_PDF);
    const readSession = vi.fn(async () => ownerSession("A"));
    const served = await quickly(request(session("a"), render, gate({}), { client: { ...readerFor("A"), readSession } }));
    expect(served.status).toBe(200);
    expect(readSession).toHaveBeenCalledTimes(1);

    // A debate that is not the caller's is refused before the owner is ever asked for.
    const notFound = async (): Promise<Answer> => { throw new ContractHttpError("NOT_FOUND", 404, "ANSWER_NOT_FOUND"); };
    const unread = vi.fn(async () => ownerSession("A"));
    const foreign = await quickly(request(session("a"), render, gate({}), {
      client: { ...readerFor("A"), readAnswer: notFound, readRunAnswer: notFound, readSession: unread }
    }));
    expect(foreign.status).toBe(404);
    expect(unread).not.toHaveBeenCalled();
  });

  it("answers 401 when the API refuses to name the session's owner, and makes nothing", async () => {
    const render = vi.fn<ReportRenderer>(async () => FAKE_PDF);
    const client: ReportReader = {
      ...readerFor("A"),
      readSession: async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED"); }
    };
    const response = await quickly(request(session("a"), render, gate({}), { client }));
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe(signIn);
    expect(render).not.toHaveBeenCalled();
  });

  it("answers 502 with the fixed tag for any other failure to read the owner, and makes nothing", async () => {
    const render = vi.fn<ReportRenderer>(async () => FAKE_PDF);
    const client: ReportReader = {
      ...readerFor("A"),
      readSession: async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "secret upstream detail"); }
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let response: Response;
    let calls: unknown[][];
    try {
      response = await quickly(request(session("a"), render, gate({}), { client }));
    } finally {
      calls = [...logged.mock.calls];
      logged.mockRestore();
    }
    expect(response.status).toBe(502);
    expect(await response.text()).toBe(tryAgain);
    expect(calls).toEqual([["[STORY_REPORT_UPSTREAM_FAILED]", "SERVER_FAILURE"]]);
    expect(JSON.stringify(calls)).not.toContain("secret upstream detail");
    expect(render).not.toHaveBeenCalled();
  });
});

describe("ReportRenderGate", () => {
  it("frees a place once, however many times it is released", async () => {
    const fresh = gate({ concurrent: 1, waiting: 0 });
    const first = await fresh.admit(session("a"));
    expect(first.kind).toBe("admitted");
    if (first.kind !== "admitted") return;
    first.release();
    first.release();
    const second = await fresh.admit(session("b"));
    expect(second.kind).toBe("admitted");
    // A second release that counted would have opened a second place here.
    expect((await fresh.admit(session("c"))).kind).toBe("full");
    if (second.kind === "admitted") second.release();
  });

  it("clears an abandoned wait's own timer, so it can never free the place a later request of its session holds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const fresh = gate({ concurrent: 1, waiting: 1, waitMs: 1_000 });
      const first = await fresh.admit(session("a"));
      const browser = new AbortController();
      const abandoned = fresh.admit(session("b"), browser.signal);
      expect(vi.getTimerCount()).toBe(1);
      browser.abort();
      expect((await abandoned).kind).toBe("full");
      expect(vi.getTimerCount()).toBe(0);

      const retried = fresh.admit(session("b"));
      // Past the abandoned wait's deadline: the retried wait still holds b's place.
      vi.advanceTimersByTime(999);
      expect((await fresh.admit(session("b"))).kind).toBe("busy");
      if (first.kind === "admitted") first.release();
      expect((await retried).kind).toBe("admitted");
    } finally {
      vi.useRealTimers();
    }
  });
});
