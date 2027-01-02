import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";

/*
 * "My questions" (`/debates?maps=all`) as its page's server reads it (the flicker check of 1 Jan 2027). The page was drawn
 * only in the browser, behind three waits (the session check, the legal status, the list's own read), each with a look of
 * its own. The server now reads, with the session cookie and side by side, the gates' checks, the list's first page, the
 * questions not started yet and the private copies, and hands them to the page, so the list is its first look. Every read
 * fails soft: what could not be read is handed over as nothing, and the browser reads that part itself. The ask page
 * (`/debates`), the same file's other view, reads nothing more than before.
 */

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const mocks = vi.hoisted(() => ({
  token: "t".repeat(43) as string | null,
  readable: "c".repeat(43) as string | null,
  copiesOn: true,
  made: 0,
  client: {
    readSession: vi.fn(),
    readAgeConfirmation: vi.fn(),
    getLegalStatus: vi.fn(),
    readAnswerIndex: vi.fn(),
    readDigLinks: vi.fn(),
    readRun: vi.fn(),
    readRunAnswer: vi.fn(),
    listSavedQuestions: vi.fn(),
    readPrivateCopies: vi.fn()
  }
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => {
    mocks.made += 1;
    return mocks.client;
  }
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      if (name === "__Host-debateai-session") return mocks.token === null ? undefined : { value: mocks.token };
      if (name === "__Host-debateai-csrf") return mocks.readable === null ? undefined : { value: mocks.readable };
      return undefined;
    }
  }),
  headers: async () => new Headers({ "user-agent": "my-questions-server-reads-test" })
}));
vi.mock("@/components/v4/V4AllMaps", () => ({ V4AllMaps: () => null }));
vi.mock("@/components/v4/V4AskClient", () => ({ V4AskClient: () => null }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/v4/privateCopySwitch", () => ({ privateCopyOnInWebsite: () => mocks.copiesOn }));

import V4AskPage from "../../apps/ui/app/debates/page.js";
import type { AllMapsFirstScreen } from "../../apps/ui/lib/v4/allMaps.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const QUESTION = "Should the city fund the tram line?";
const INDEX = {
  items: [{ run_ref: RUN_ID, question_line: QUESTION, created_at_sequence: 7, dug_from: null }], open_runs: [], limit: 32, offset: 0, total: 1
};
const SAVED = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000011", question: "Should Bucharest build a second metro ring?", saved_at: "2026-10-20T09:00:00.000Z" }];
const COPIES = { copies: [], more: false };

type Props = Readonly<{ firstScreen?: AllMapsFirstScreen; privateCopyOn?: boolean }>;

/** The props the page hands to its first part: "My questions" with `?maps=all`, the ask page without. */
async function render(query: Record<string, string> = { maps: "all" }): Promise<Props> {
  const tree = await V4AskPage({ searchParams: Promise.resolve(query) }) as ReactElement<{ children: ReactElement<Props>[] }>;
  return tree.props.children[0]!.props;
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
}

const reads = (): number => Object.values(mocks.client).reduce((sum, method) => sum + method.mock.calls.length, 0);

beforeEach(() => {
  mocks.token = "t".repeat(43);
  mocks.readable = "c".repeat(43);
  mocks.copiesOn = true;
  mocks.made = 0;
  for (const method of Object.values(mocks.client)) method.mockReset();
  mocks.client.readSession.mockResolvedValue({ user: "someone" });
  mocks.client.readAgeConfirmation.mockResolvedValue({ status: "confirmed" });
  mocks.client.getLegalStatus.mockResolvedValue({ must_accept: [] });
  mocks.client.readAnswerIndex.mockResolvedValue(INDEX);
  mocks.client.readDigLinks.mockResolvedValue({ parent: null, children: [] });
  mocks.client.listSavedQuestions.mockResolvedValue({ questions: SAVED });
  mocks.client.readPrivateCopies.mockResolvedValue(COPIES);
  vi.stubEnv("DIALECTICAL_API_BASE", "http://api.invalid");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the server reads of 'My questions'", () => {
  it("hands over the gates' checks, the list, the questions not started yet and the private copies", async () => {
    const { firstScreen } = await render();
    expect(firstScreen).toMatchObject({ cookie: true, checks: { legalClear: true }, saved: SAVED, copies: { kind: "READ", list: COPIES } });
    expect(firstScreen!.shelf).toMatchObject({ maps: [{ runId: RUN_ID, kind: "QUESTION", question: QUESTION, state: "READY" }], more: false, anyRows: true });
    expect(firstScreen!.keptOff).toEqual({});
    // The list asks the answer list to say which rows are digs, as the browser's own read does, a first page of it.
    expect(mocks.client.readAnswerIndex).toHaveBeenCalledWith(32, 0, { digLinks: true });
  });

  it("sends its reads side by side: none waits for another's answer, but the legal status for the age check", async () => {
    const session = deferred<unknown>();
    mocks.client.readSession.mockReturnValue(session.promise);
    const page = render();
    await flush();
    expect(mocks.client.readSession).toHaveBeenCalledTimes(1);
    expect(mocks.client.readAgeConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.client.readAnswerIndex).toHaveBeenCalledTimes(1);
    expect(mocks.client.listSavedQuestions).toHaveBeenCalledTimes(1);
    expect(mocks.client.readPrivateCopies).toHaveBeenCalledTimes(1);
    expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
    session.resolve({ user: "someone" });
    expect((await page).firstScreen!.checks).toEqual({ legalClear: true });
  });

  it("names each drawing anew and marks the session it was drawn for, never with the cookie itself", async () => {
    const [one, two] = [(await render()).firstScreen!, (await render()).firstScreen!];
    expect(one.name).toMatch(/^[0-9a-f-]{36}$/u);
    expect(two.name).not.toBe(one.name);
    expect(one.session).toBe(two.session);
    expect(one.session).not.toBeNull();
    expect(JSON.stringify(one)).not.toContain(mocks.readable!);
    expect(JSON.stringify(one)).not.toContain(mocks.token!);
  });

  it("reads nothing without a session cookie, and says that nobody came signed in", async () => {
    mocks.token = null;
    const { firstScreen } = await render();
    expect(firstScreen).toMatchObject({ cookie: false, session: expect.any(String), checks: null, shelf: null, keptOff: null, saved: null, copies: null });
    expect(mocks.made).toBe(0);
    expect(reads()).toBe(0);
  });

  it("reads nothing without the readable cookie: the browser could not tell whose drawing it is", async () => {
    mocks.readable = null;
    const { firstScreen } = await render();
    expect(firstScreen).toMatchObject({ cookie: true, session: null, checks: null, shelf: null, keptOff: null, saved: null, copies: null });
    expect(reads()).toBe(0);
  });

  it("hands over no list when the checks are not confirmed: the age check owed, or a session that could not be read", async () => {
    mocks.client.readAgeConfirmation.mockResolvedValue({ status: "required" });
    expect((await render()).firstScreen).toMatchObject({ cookie: true, checks: null, shelf: null, keptOff: null, saved: null, copies: null });
    mocks.client.readAgeConfirmation.mockResolvedValue({ status: "confirmed" });
    mocks.client.readSession.mockRejectedValue(new Error("SESSION_REQUIRED"));
    expect((await render()).firstScreen).toMatchObject({ checks: null, shelf: null, keptOff: null, saved: null, copies: null });
  });

  it("still hands over the lists when documents are to be accepted: the page shows them once they are", async () => {
    mocks.client.getLegalStatus.mockResolvedValue({ must_accept: [{ kind: "TERMS", version: "x", sha256: "y" }] });
    const { firstScreen } = await render();
    expect(firstScreen!.checks).toEqual({ legalClear: false });
    expect(firstScreen!.shelf).not.toBeNull();
  });

  it("a read that fails hands over nothing of its own part and leaves the others", async () => {
    mocks.client.readAnswerIndex.mockRejectedValue(new Error("offline"));
    expect((await render()).firstScreen).toMatchObject({ checks: { legalClear: true }, shelf: null, keptOff: null, saved: SAVED, copies: { kind: "READ" } });
    mocks.client.readAnswerIndex.mockResolvedValue(INDEX);
    mocks.client.listSavedQuestions.mockRejectedValue(new Error("offline"));
    const { firstScreen } = await render();
    expect(firstScreen!.saved).toBeNull();
    expect(firstScreen!.shelf).not.toBeNull();
  });

  it("asks about the digs that may have been kept off a public page, so their cards stand apart from the first look", async () => {
    const dig = (n: number) => ({
      run_ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, question_line: "Dig: fares pay the drivers", created_at_sequence: n,
      dug_on_public: true, dig_pick: "Fares pay the drivers"
    });
    const [refused, checking, unreadable] = [dig(3), dig(2), dig(1)];
    mocks.client.readAnswerIndex.mockResolvedValue({ ...INDEX, items: [...INDEX.items, refused, checking, unreadable], total: 4 });
    const kept = { public_ref: "f1000000-0000-4000-8000-000000000001", state: "KEPT_PRIVATE" };
    mocks.client.readRunAnswer.mockImplementation(async (runId: string) => {
      if (runId === refused.run_ref) return { contribution: kept };
      if (runId === checking.run_ref) return { contribution: { ...kept, state: "CHECKING" } };
      throw new Error("offline");
    });
    const { firstScreen } = await render();
    // Only such digs are asked about (never the person's own question), and only the one kept off is handed over.
    expect(mocks.client.readRunAnswer.mock.calls.map(([runId]) => runId).sort()).toEqual([unreadable.run_ref, checking.run_ref, refused.run_ref]);
    expect(firstScreen!.keptOff).toEqual({ [refused.run_ref]: kept });
    // More of them than the server asks about at once: the browser asks, a few at a time, as before.
    mocks.client.readRunAnswer.mockClear();
    mocks.client.readAnswerIndex.mockResolvedValue({ ...INDEX, items: Array.from({ length: 7 }, (_, at) => dig(at + 1)), total: 7 });
    const many = await render();
    expect(mocks.client.readRunAnswer).not.toHaveBeenCalled();
    expect(many.firstScreen!.keptOff).toBeNull();
    expect(many.firstScreen!.shelf!.maps).toHaveLength(7);
  });

  it("the private copies: not read while the website does not offer them; an API without them says so; a failure says nothing", async () => {
    mocks.copiesOn = false;
    const off = await render();
    expect(off.firstScreen!.copies).toBeNull();
    expect(off.privateCopyOn).toBe(false);
    expect(mocks.client.readPrivateCopies).not.toHaveBeenCalled();
    mocks.copiesOn = true;
    mocks.client.readPrivateCopies.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "NOT_FOUND"));
    expect((await render()).firstScreen!.copies).toEqual({ kind: "ABSENT" });
    mocks.client.readPrivateCopies.mockRejectedValue(new ContractHttpError("NOT_FOUND" as never, 503, "UNAVAILABLE"));
    const failed = await render();
    expect(failed.firstScreen!.copies).toBeNull();
    expect(failed.firstScreen!.shelf).not.toBeNull();
  });
});

describe("the ask page, the same file's other view", () => {
  it.each([[{}], [{ topic: "Should the city fund the tram line?" }], [{ maps: "some" }]])("reads nothing on the server: %j", async (query) => {
    const props = await render(query as Record<string, string>);
    expect(props.firstScreen).toBeUndefined();
    expect(mocks.made).toBe(0);
    expect(reads()).toBe(0);
  });
});
