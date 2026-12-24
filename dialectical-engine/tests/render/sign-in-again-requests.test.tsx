// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type AskParent, type ContractClient } from "@debateai/contract";
import { createDebate } from "../../apps/ui/lib/askApi.js";
import { closeSignInAgain, hostSignInAgain, readSignInAgain, signInAgainPageOpened, type SignInPurpose } from "../../apps/ui/lib/signInAgain.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { cancelWaiting } from "../../apps/ui/lib/v4/cancelWaiting.js";
import { saveFinishedMail } from "../../apps/ui/lib/v4/finishedMail.js";
import { addToResearched, reopenInvestigation, writeReport } from "../../apps/ui/lib/v4/load.js";
import { continueRun, continueStopped } from "../../apps/ui/lib/v4/money.js";
import { retryPrivateCopyDig } from "../../apps/ui/lib/v4/privateCopy.js";
import { pressPublicReport } from "../../apps/ui/lib/v4/publicPage.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { mount, unmount } from "./task11-harness.js";

/*
 * Every request that goes on by itself after a sign-in in the page: its first send meets an ended sign-in, the dialog asks, and after the
 * page's own account signed in the very same request is sent once more. Cancelled, it is never sent again, and its page says what it says
 * today. Start and a dig are also taken through the hook the ask page and the map send with.
 */
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/SensitiveDataConsent", () => ({ isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null }) }));
const server = vi.hoisted(() => ({ submitAsk: null as unknown }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return { ...real, createDebate: (...[question, config, token, , ...rest]: Parameters<typeof real.createDebate>) =>
    real.createDebate(question, config, token, { submitAsk: server.submitAsk } as never, ...rest) };
});
import { useV4Ask, type V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";

const RUN = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const words = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = words("v4");
const ended = () => new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
const ACCEPTED = { run_ref: RUN, status: "QUEUED" };

const signIn = { account: "ana" as string | null, change: () => undefined as void, release: () => undefined as void };
let sessions = 0;
/** Signs this account in, with a session cookie of its own as the API gives every session; null signs out. */
const holds = (account: string | null): void => {
  signIn.release();
  signIn.account = account;
  const cookies = account === null ? null : holdSessionCookies(sessions += 1);
  signIn.release = () => { cookies?.drop(); signIn.release = () => undefined; };
};
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const signsIn = async (account: string): Promise<void> => { holds(account); signIn.change(); await settle(); };

let unhost: () => void = () => undefined;
const cleanups: Array<() => Promise<void>> = [];
beforeEach(async () => {
  holds("ana");
  pageLoaded(heldSessionCookie, "/");
  unhost = hostSignInAgain({
    client: { readSession: async () => { if (signIn.account === null) throw ended(); return { asker_id: signIn.account } as never; } },
    onSignInChange: (listener) => { signIn.change = listener; return () => undefined; },
    later: () => () => undefined,
    loadAnew: () => { throw new Error("not in these tests"); }
  });
  signInAgainPageOpened("/");
  await settle();
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  unhost();
  signIn.release();
  vi.restoreAllMocks();
});

const CONFIG = { risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "test", composition_budget_tier: "low",
  as_of: "2026-10-12T09:00:00.000Z", depth: 2, decision_scope: "test", steering_presets: [], steering_annotations: [] };
const PARENT = { parent_run_id: RUN, places: ["path:p1"], mode: "quick" } as unknown as AskParent;
type Case = Readonly<{ name: string; route: keyof ContractClient; answer: unknown; purpose: SignInPurpose; send: (client: never) => Promise<unknown>; done: unknown; cancelled: unknown }>;
const CASES: readonly Case[] = [
  { name: "Start", route: "submitAsk", answer: ACCEPTED, purpose: "START", send: (client) => createDebate("Is it so?", CONFIG as never, "cookie", client), done: { id: RUN }, cancelled: ended() },
  { name: "a dig", route: "submitAsk", answer: ACCEPTED, purpose: "DIG", send: (client) => createDebate("Is it so?", CONFIG as never, "cookie", client, undefined, PARENT), done: { id: RUN }, cancelled: ended() },
  { name: "Continue", route: "continueRun", answer: { state: "CONTINUING" }, purpose: "REQUEST", send: (client) => continueRun(RUN, client), done: { kind: "CONTINUING" }, cancelled: { kind: "FAILED" } },
  { name: "Continue where it stopped", route: "continueRun", answer: { state: "CONTINUING" }, purpose: "REQUEST", send: (client) => continueStopped(RUN, client), done: { kind: "CONTINUING" }, cancelled: { kind: "FAILED" } },
  { name: "Write my report", route: "writeReport", answer: { state: "WRITING", report_version: 2, waiting_for_digs: 0, email_report: true }, purpose: "REQUEST",
    send: (client) => writeReport(RUN, client, { emailReport: true }), done: { kind: "WRITING", reportVersion: 2, waitingForDigs: 0, emailed: true }, cancelled: { kind: "FAILED" } },
  { name: "Add to researched", route: "addToResearched", answer: { state: "READING" }, purpose: "REQUEST", send: (client) => addToResearched(RUN, "p1#2", "page", client), done: "READING", cancelled: "TRY_AGAIN" },
  { name: "Keep digging", route: "reopenInvestigation", answer: { state: "OPEN" }, purpose: "REQUEST", send: (client) => reopenInvestigation(RUN, client), done: { kind: "OPEN" }, cancelled: { kind: "FAILED" } },
  { name: "Email me when it has finished", route: "setFinishedMail", answer: { on: true }, purpose: "REQUEST", send: (client) => saveFinishedMail(RUN, true, client), done: true, cancelled: null },
  { name: "Cancel while it waits", route: "cancelRun", answer: { state: "CANCELLED", question_kept: true }, purpose: "REQUEST", send: (client) => cancelWaiting(RUN, client), done: { kind: "CANCELLED", questionKept: true }, cancelled: { kind: "FAILED" } },
  { name: "Try again on a private copy", route: "retryPrivateCopyDig", answer: { state: "RUNNING" }, purpose: "REQUEST", send: (client) => retryPrivateCopyDig(REF, RUN, client), done: "RUNNING", cancelled: "FAILED" },
  { name: "Write a report on a public debate", route: "writePublicReport", answer: { state: "WRITING", report_version: 3 }, purpose: "REQUEST",
    send: (client) => pressPublicReport(REF, { catalog: CATALOG, room: null, locale: "en" }, client), done: { kind: "WRITING", version: 3 }, cancelled: { kind: "REFUSED", message: CATALOG["v4.public.report.failed"] } }
];
const route = (answer: unknown) => vi.fn(async (...given: unknown[]) => { void given; if (signIn.account === null) throw ended(); return answer; });

describe.each(CASES)("$name, when the sign-in has ended", ({ route: name, answer, purpose, send, done, cancelled }) => {
  const press = async () => {
    const sent = route(answer);
    holds(null);
    let result: unknown = "WAITING";
    void send({ [name]: sent } as never).then((value) => { result = value; }, (failure: unknown) => { result = failure; });
    await settle();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose });
    expect(result).toBe("WAITING");
    return { sent, result: () => result };
  };

  it("the page's own account signs in: the very same request goes once more", async () => {
    const { sent, result } = await press();
    await signsIn("ana");
    expect(readSignInAgain()).toBeNull();
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[1]).toEqual(sent.mock.calls[0]);
    expect(result()).toEqual(done);
  });

  it("another account, then Cancel: nothing more is sent, and the page says what it says today", async () => {
    const { sent, result } = await press();
    await signsIn("maria");
    expect(readSignInAgain()!.step).toBe("OTHER_ACCOUNT");
    expect(sent).toHaveBeenCalledTimes(1);
    holds(null);
    signIn.change();
    await settle();
    closeSignInAgain();
    await signsIn("ana");
    expect(sent).toHaveBeenCalledTimes(1);
    expect(result()).toEqual(cancelled);
  });
});

describe("Start and a dig, through the hook their pages send with", () => {
  const hook = async (dig: boolean) => {
    let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
    const Page = (): ReactNode => {
      const ask = useV4Ask({ catalog: CATALOG, homeCatalog: words("home"), newDebateCatalog: words("newDebate"), locale: "en", crisisCountryHint: null, mode: "quick",
        readingLevel: "plain", ...(dig ? { dig: { parentRunId: RUN, picks: 0 } } : {}) } as never);
      submit = ask.submit;
      return <>{ask.dialogs}</>;
    };
    const { host, root } = await mount(<Page />);
    cleanups.push(async () => { await unmount(root, host); });
    const submitAsk = route(ACCEPTED);
    server.submitAsk = submitAsk;
    holds(null);
    let outcome: V4AskOutcome | null = null;
    await act(async () => {
      void submit!("What would the tram line cost each year?", "quick", dig ? "dig" : undefined, dig ? PARENT : undefined).then((one) => { outcome = one; });
      // The words are checked before anything is sent, by a script of its own.
      await vi.waitFor(() => { expect(submitAsk).toHaveBeenCalled(); }, 1_000);
      await settle();
    });
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose: dig ? "DIG" : "START" });
    expect(outcome).toBeNull();
    return { host, submitAsk, outcome: () => outcome };
  };

  it.each([[false], [true]])("signed in again: started, once (a dig: %s)", async (dig) => {
    const { outcome, submitAsk } = await hook(dig);
    await act(async () => { await signsIn("ana"); });
    expect(outcome()).toMatchObject({ kind: "STARTED" });
    expect(submitAsk).toHaveBeenCalledTimes(2);
  });

  it("Start cancelled: the step stays as it was, and nothing says that the site could not be reached", async () => {
    const { outcome, host, submitAsk } = await hook(false);
    await act(async () => { closeSignInAgain(); await settle(); });
    expect(outcome()).toEqual({ kind: "STOPPED" });
    expect(host.textContent).toBe("");
    expect(submitAsk).toHaveBeenCalledTimes(1);
  });

  it("a dig cancelled: it says that it did not start, and that its words are to be kept", async () => {
    const { outcome } = await hook(true);
    await act(async () => { closeSignInAgain(); await settle(); });
    expect(outcome()).toEqual({ kind: "REFUSED", message: "Cancelled. Your dig did not start.", signInEnded: true });
  });
});
