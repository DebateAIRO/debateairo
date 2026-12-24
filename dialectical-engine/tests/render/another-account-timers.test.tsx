// @vitest-environment jsdom

import { act, useEffect, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedQuestionDoc } from "@debateai/contract";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { newSavedPerson, newStartStepKey, savedDocOf, savedSigner } from "../support/saved-questions.js";
import { mount, unmount } from "./task11-harness.js";

/** The browser's `fetch`, there before the site's own client takes it. Every address but "who is signed in" is noted, with who was signed in. */
const net = vi.hoisted(() => {
  const net = { account: null as string | null, sent: [] as string[], answer: (_path: string): Response | null => null,
    /** While set, the answer to "who is signed in" stays on its way; it names whoever was signed in as it was asked. */
    slow: null as Promise<void> | null };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    const path = address.split("?")[0]!;
    if (path === "/api/v1/session" && net.slow !== null) {
      const [asked, slow] = [net.account, net.slow];
      await slow;
      return Response.json({ asker_id: asked, session_id: "33333333-3333-4333-8333-333333333333", caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
    }
    if (path === "/api/v1/session") return net.account === null ? Response.json({ error: "SESSION_REQUIRED" }, { status: 401 })
      : Response.json({ asker_id: net.account, session_id: "33333333-3333-4333-8333-333333333333", caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
    net.sent.push(`${init?.method ?? "GET"} ${path} as ${net.account}`);
    return net.answer(path) ?? Response.json({ error: "NOT_FOUND" }, { status: 503 });
  }) as typeof fetch;
  return net;
});

import { createDebate } from "../../apps/ui/lib/askApi.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded, sessionNamed } from "../../apps/ui/lib/pageAccount.js";
import { useAnswerStory } from "../../apps/ui/lib/v3/useAnswerStory.js";
import { startLiveEventStream } from "../../apps/ui/lib/v3/liveEvents.js";
import { addDig, DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { createLiveLine, browserSurroundings, LOOK_EVERY_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { useLiveReading } from "../../apps/ui/lib/v4/liveReading.js";
import { useOwnerPublicNotes } from "../../apps/ui/lib/v4/publicOwner.js";
import { SITE_VERSION_POLL_MS, useSiteVersion } from "../../apps/ui/lib/v4/siteVersion.js";
import { useSavedDeletes, useSavedQuestion } from "../../apps/ui/lib/v4/useSavedQuestion.js";
import { useVisitMemory, VISIT_SAVE_MS } from "../../apps/ui/lib/v4/useVisitMemory.js";
import { useWaitPolling } from "../../apps/ui/lib/v4/useWaitPolling.js";
import { ChargeStatusPoller } from "../../apps/ui/components/billing/ChargeStatusPoller.js";
import { supportAssistantClient } from "../../apps/ui/components/support/Assistant.js";

/*
 * What a page sends by itself: a dig at the end of its Undo, the kept question, checks on a wait, the live line, notes, the helper. Each part
 * below is the page's own, with the page's own client, and is taken to the moment before it sends. Then either nothing changes, and it does
 * send (so the part really was about to), or another person signs in on this browser, and nothing at all leaves under their name.
 */
const ANA = "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MARIA = "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUN = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const CONFIG = { risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "test", composition_budget_tier: "low",
  as_of: "2026-10-12T09:00:00.000Z", depth: 2, decision_scope: "test", steering_presets: [], steering_annotations: [] };

let sessions = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
const signIn = (account: string): void => {
  cookies?.drop();
  cookies = holdSessionCookies(sessions += 1);
  net.account = account;
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

type Hidden = "visible" | "hidden";
let visibility: Hidden = "visible";
const comesBack = (): void => { document.dispatchEvent(new Event("visibilitychange")); };

/** Kept once already; then the person types on, and the change waits for its pause. */
function DrawsSavedQuestion({ typed }: { typed: { on: () => void } }): ReactNode {
  const [doc, setDoc] = useState<SavedQuestionDoc>(DOC);
  const [savedId, onSavedId] = useState<string | null>(null);
  typed.on = () => setDoc(CHANGED);
  useSavedQuestion({ enabled: true, savedId, doc, immediate: 0, client: contractClient, onSavedId });
  return null;
}
function DrawsDelete(): ReactNode {
  const lines = useRef<HTMLElement | null>(null);
  const { deleteSaved } = useSavedDeletes({ client: contractClient, onGone: () => undefined, onBack: () => undefined, lines, whenEmpty: () => null });
  const once = useRef(false);
  useEffect(() => { if (!once.current) { once.current = true; deleteSaved({ id: REF } as never); } });
  return null;
}
function DrawsWait(): ReactNode {
  useWaitPolling(async () => { await contractClient.readRun(RUN); return "AGAIN"; }, { everyMs: 4_000, hiddenEveryMs: 60_000 });
  return null;
}
function DrawsVisit(): ReactNode {
  const { scheduleVisitSave } = useVisitMemory(RUN);
  useEffect(() => { scheduleVisitSave(RUN, { "p:1": "seen" }); }, [scheduleVisitSave]);
  return null;
}
function DrawsNotes(): ReactNode { useOwnerPublicNotes(RUN, DEBATE); return null; }
const DEBATE = { public_ref: REF, contributions: [], changes: [] } as never;
function DrawsStory(): ReactNode { useAnswerStory(RUN); return null; }
function DrawsVersion(): ReactNode {
  useSiteVersion({ room: null, refresh: async () => { try { return await contractClient.getAskRoom({ plan_tier: "premium", composition_budget_tier: "low", depth: 2 } as never); } catch { return null; } } });
  return null;
}
function DrawsNews({ go }: { go: { again: () => void } }): ReactNode {
  const { again } = useLiveReading(async () => { await contractClient.readRun(RUN); return "DRAWN" as never; }, null);
  go.again = again;
  return null;
}

const signer = savedSigner(newStartStepKey(), newSavedPerson());
const DOC = savedDocOf(signer);
const CHANGED: SavedQuestionDoc = { ...DOC, page: { ...DOC.page, box: { ...DOC.page.box, text: `${DOC.page.box.text}And until 2060?` } } };
const show = async (view: ReactNode): Promise<() => Promise<void>> => {
  const { host, root } = await mount(<>{view}</>);
  return () => unmount(root, host);
};
/** Each part taken to the moment before it sends, and what makes that moment come. */
type Part = Readonly<{ name: string; sends: RegExp; arm: () => Promise<Readonly<{ stop: () => Promise<void> | void; go: () => Promise<void> }>> }>;
const drawn = (name: string, sends: RegExp, view: () => ReactNode, go: () => Promise<void>): Part =>
  ({ name, sends, arm: async () => ({ stop: await show(view()), go }) });

const PARTS: readonly Part[] = [
  { name: "a dig at the end of its Undo", sends: /^POST \/api\/v1\/asks /u, arm: async () => {
    addDig({ parentRunId: RUN, runIds: [], dig: { target: { kind: "path", path: { id: "p1" } }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS } as never, sharePercent: null, showMode: false, failedLine: "no",
      send: async () => { await createDebate("Is it so?", CONFIG as never, "cookie", undefined, undefined, { parent_run_id: RUN, places: ["path:p1"], mode: "quick" } as never); return { kind: "STARTED" } as never; } });
    return { stop: resetDigUndo, go: () => pass(DIG_UNDO_MS + 100) };
  } },
  { name: "the question kept in the account", sends: /^PUT \/api\/v1\/account\/saved-questions\//u, arm: async () => {
    net.answer = (path) => path === "/api/v1/account/saved-questions" ? Response.json({ id: REF, revision: 1 }, { status: 201 }) : null;
    const typed = { on: (): void => undefined };
    const stop = await show(<DrawsSavedQuestion typed={typed} />);
    await pass(10);
    await act(async () => { typed.on(); });
    return { stop, go: () => pass(3_000) };
  } },
  drawn("a kept question deleted at the end of its Undo", /^DELETE \/api\/v1\/account\/saved-questions\//u, () => <DrawsDelete />, () => pass(DIG_UNDO_MS + 100)),
  drawn("the next check of a wait", /^GET \/api\/v1\/runs\//u, () => <DrawsWait />, () => pass(61_000)),
  drawn("the check of a wait as the person comes back to the tab", /^GET \/api\/v1\/runs\//u, () => <DrawsWait />, async () => {
    visibility = "hidden"; comesBack(); await pass(10); visibility = "visible"; comesBack(); await pass(31_000); }),
  drawn("what was seen of a debate", /^(?:PUT|POST) \/api\/v1\/.*visit/u, () => <DrawsVisit />, () => pass(VISIT_SAVE_MS + 100)),
  drawn("the owner's notes as they come back to the tab", /^GET \/api\/v1\//u, () => <DrawsNotes />, async () => { comesBack(); await pass(10); }),
  drawn("the story of an answer", /^GET \/api\/v1\/answers\//u, () => <DrawsStory />, () => pass(60_000)),
  drawn("the quota and the site's version", /^GET \/api\/v1\/.*room /u, () => <DrawsVersion />, () => pass(SITE_VERSION_POLL_MS + 100)),
  drawn("how a payment stands", /^GET \/api\/v1\/billing\//u, () => <ChargeStatusPoller chargeRef={RUN} successText="ok" failureText="no" />, () => pass(5_000)),
  { name: "a debate read anew because something changed", sends: /^GET \/api\/v1\/runs\//u, arm: async () => {
    const go = { again: (): void => undefined };
    return { stop: await show(<DrawsNews go={go} />), go: async () => { await act(async () => { go.again(); }); await pass(100); } };
  } },
  ...([["the live line of a debate", { runId: RUN, readAt: 0 }], ["the live line of the list", { list: true, readAt: 0 }], ["the live line of a public page", { publicRef: REF, token: null }]] as const)
    .map(([name, watch]): Part => ({ name, sends: /^GET \/api\/v1\/.*(?:live|events)/u, arm: async () => {
      const line = createLiveLine(browserSurroundings());
      const { stop } = line.listen(watch, () => undefined);
      await pass(500);
      return { stop, go: () => pass(LOOK_EVERY_MS * 3) };
    } })),
  { name: "the event stream opened again", sends: /^GET \/api\/v1\/runs\/.*events/u, arm: async () => {
    const stop = startLiveEventStream({ open: (emit, signal) => contractClient.streamEvents(RUN, emit, signal), consume: () => undefined, refresh: () => undefined,
      isTerminal: () => false, onStatus: () => undefined, onFatal: () => false });
    await pass(10);
    return { stop, go: () => pass(60_000) };
  } },
  { name: "a question to the helper", sends: /^POST \/api\/v1\/support\/messages /u, arm: async () => ({ stop: () => undefined,
    go: async () => { void supportAssistantClient.sendMessage("What is a dig?", "en" as never).catch(() => undefined); await pass(10); } }) }
];

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  signIn(ANA);
  pageLoaded(heldSessionCookie, `/debates/${RUN}`);
  sessionNamed(heldSessionCookie(), ANA);
  net.answer = () => null;
});
afterEach(() => {
  cookies?.drop();
  cookies = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(PARTS)("$name", ({ arm, sends }) => {
  const run = async (change: () => void): Promise<readonly string[]> => {
    const { go, stop } = await arm();
    await pass(1);
    net.sent.length = 0;
    change();
    await go();
    const sent = [...net.sent];
    await stop();
    return sent;
  };

  it("is sent while the page's own person is signed in", async () => {
    const sent = await run(() => undefined);
    expect(sent.some((one) => sends.test(one)), sent.join("\n") || "nothing was sent").toBe(true);
    expect(sent.every((one) => one.endsWith(ANA))).toBe(true);
  });

  it("is not sent once another person has signed in on this browser, nor is anything else", async () => {
    expect(await run(() => { signIn(MARIA); })).toEqual([]);
  });

  it("is sent as the page's own person with a new session", async () => {
    const sent = await run(() => { signIn(ANA); });
    expect(sent.some((one) => sends.test(one)), sent.join("\n") || "nothing was sent").toBe(true);
  });
});

describe("the answer about the page's own person is still on its way when another person signs in", () => {
  /** From now on that answer stays on its way, until the returned function is called. */
  const arrives = (): (() => void) => {
    let arrive = (): void => undefined;
    net.slow = new Promise((done) => { arrive = done; });
    return () => { net.slow = null; arrive(); };
  };
  beforeEach(() => { net.sent.length = 0; });
  afterEach(() => { net.slow = null; });

  it("a press asks the server again for the new session, and does not go out under it", async () => {
    const arrive = arrives();
    const first = contractClient.readSession();
    await pass(1);
    signIn(MARIA);
    const press = contractClient.continueRun(RUN).then(() => "sent", () => "refused");
    net.slow = null;
    await pass(1);
    arrive();
    await pass(10);
    expect((await first).asker_id).toBe(ANA);
    expect(await press).toBe("refused");
    expect(net.sent).toEqual([]);
    expect(await contractClient.continueRun(RUN).then(() => "sent", () => "refused")).toBe("refused");
    expect(net.sent).toEqual([]);
  });

  it("the page's own reading of who is signed in is not given the first person's answer", async () => {
    const arrive = arrives();
    const first = contractClient.readSession();
    await pass(1);
    signIn(MARIA);
    net.slow = null;
    const second = contractClient.readSession();
    await pass(1);
    arrive();
    await pass(10);
    expect([(await first).asker_id, (await second).asker_id]).toEqual([ANA, MARIA]);
    await contractClient.continueRun(RUN).catch(() => undefined);
    expect(net.sent).toEqual([]);
  });

  it("two reads in one session are still one request", async () => {
    await Promise.allSettled([contractClient.readRun(RUN), contractClient.readRun(RUN)]);
    expect(net.sent).toHaveLength(1);
  });
});
