import { ContractHttpError } from "@debateai/contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteRun, readDeletionState, type DeleteTrouble } from "../../apps/ui/lib/v4/deleteRun.js";

/*
 * One confirmed Delete, from the press to its end (apps/ui/lib/v4/deleteRun.ts): what the page does when an answer does not come, how
 * long it waits between two tries, and that it never sends a press again before the server said that it holds none.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const TOKEN = "g".repeat(43);
const http = (status: number, code: string | null) => new ContractHttpError("HTTP_ERROR" as never, status, "x", code);
const held = (state: string) => ({ state, asked_at: "2026-12-24T09:00:00.000Z" });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Each call takes the next answer; the last one repeats. */
function scripted(answers: readonly unknown[], log: string[], name: string) {
  let next = 0;
  return vi.fn(async () => {
    log.push(name);
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? (answer as () => unknown)() : answer;
  });
}
function begin(sends: readonly unknown[], reads: readonly unknown[], wanted: () => boolean = () => true, maySend?: () => boolean) {
  const log: string[] = [];
  const troubles: DeleteTrouble[] = [];
  const end = { value: null as string | null };
  const client = { deletePrivateDebate: scripted(sends, log, "send"), readDebateDeletion: scripted(reads, log, "read") };
  void deleteRun({ client: client as never, runId: RUN, token: TOKEN, confirmedAtMs: Date.now(), onTrouble: (trouble) => troubles.push(trouble), wanted,
    ...(maySend === undefined ? {} : { maySend }) })
    .then((value) => { end.value = value; });
  return { log, troubles, end, client };
}
const LOST = new TypeError("fetch failed");
const NONE = http(404, "NOT_FOUND");

describe("one confirmed Delete", () => {
  it("gone within the press: nothing is read", async () => {
    const { log, end } = begin([{ status: "CLEANED" }], [NONE]);
    await vi.advanceTimersByTimeAsync(0);
    expect([log, end.value]).toEqual([["send"], "DELETED"]);
  });

  it("a server that cannot be reached is only asked, 1, 2, 4, 8 and then every 15 seconds, and nothing is sent again meanwhile", async () => {
    const { log, troubles, end } = begin([LOST], [LOST]);
    const at: number[] = [];
    let seen = 0;
    for (let ms = 0; ms <= 60_000; ms += 500) {
      const reads = log.filter((name) => name === "read").length;
      if (reads > seen) { seen = reads; at.push(ms); }
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(at.map((ms) => Math.floor(ms / 1_000)).slice(0, 7)).toEqual([0, 1, 3, 7, 15, 30, 45]);
    expect(log.filter((name) => name === "send")).toHaveLength(1);
    expect(new Set(troubles)).toEqual(new Set(["LOST"]));
    expect(end.value).toBeNull();
  });

  it("asks for as long as the server is away, past the confirmation's five minutes, and then says what really happened", async () => {
    let away = true;
    const { log, end } = begin([LOST], [() => { if (away) throw LOST; return held("MARKED"); }]);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(end.value).toBeNull();
    away = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(end.value).toBe("KEPT");
    expect(log.filter((name) => name === "send")).toHaveLength(1);
  });

  it("nothing kept: the same confirmation is sent again after a wait, never two at once, until its five minutes are over", async () => {
    const { log, troubles, end, client } = begin([http(503, "DELETE_NOT_KEPT")], [NONE]);
    await vi.advanceTimersByTimeAsync(900);
    expect(log).toEqual(["send", "read"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(log).toEqual(["send", "read", "send", "read"]);
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 15_000);
    expect(end.value).toBe("RAN_OUT");
    expect(new Set(troubles)).toEqual(new Set(["NOT_KEPT"]));
    expect(client.deletePrivateDebate.mock.calls.every((call) => JSON.stringify(call) === JSON.stringify([RUN, TOKEN]))).toBe(true);
    expect(client.deletePrivateDebate.mock.calls.length).toBeLessThan(26);
    const sent = client.deletePrivateDebate.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.deletePrivateDebate.mock.calls.length).toBe(sent);
  });

  it.each([["DELETE_NOT_CHECKED", 409], ["TOO_MANY_REQUESTS", 429]])("%s: the server's own word that nothing was kept is no lost connection", async (code, status) => {
    const { troubles, end } = begin([http(status, code), { status: "CLEANED" }], [NONE]);
    await vi.advanceTimersByTimeAsync(1_100);
    expect([troubles, end.value]).toEqual([["NOT_KEPT"], "DELETED"]);
  });

  it("an answer that never comes counts as lost after twenty seconds", async () => {
    const { log, troubles, end } = begin([() => new Promise(() => undefined)], [held("MARKING")]);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(log).toEqual(["send"]);
    await vi.advanceTimersByTimeAsync(1_100);
    expect([log, troubles, end.value]).toEqual([["send", "read"], ["LOST"], "KEPT"]);
  });

  it.each([["MARKING", "KEPT"], ["MARKED", "KEPT"], ["DONE", "DELETED"], ["WENT_PUBLIC", "WENT_PUBLIC"]])("a lost answer, and the server holds it as %s: %s", async (state, ending) => {
    const { end } = begin([LOST], [held(state)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(end.value).toBe(ending);
  });

  it("the sign-in ended: said at once, nothing sent again", async () => {
    const { log, end } = begin([http(401, "SESSION_REQUIRED")], [NONE]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([log, end.value]).toEqual([["send"], "SIGNED_OUT"]);
  });

  it("the sign-in ended after a press whose answer was lost: the site may hold it, so nothing is claimed and nothing sent again", async () => {
    const { log, end } = begin([LOST], [http(401, "SESSION_REQUIRED")]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([log, end.value]).toEqual([["send", "read"], "NOT_KNOWN"]);
  });

  it("the same after a press the site took and could not finish at once", async () => {
    const { end } = begin([{ status: "PENDING" }], [http(401, "SESSION_REQUIRED")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(end.value).toBe("NOT_KNOWN");
  });

  it.each([["the site had said that it kept nothing", [http(503, "DELETE_NOT_KEPT")], [http(401, null)], ["send", "read"]],
    ["the site had answered that it holds nothing", [LOST, http(401, null)], [NONE], ["send", "read", "send"]]])(
    "the sign-in ended and %s: that much is certain", async (_name, sends, reads, asked) => {
      const { log, end } = begin(sends, reads);
      await vi.advanceTimersByTimeAsync(1_100);
      expect([log, end.value]).toEqual([asked, "SIGNED_OUT"]);
    });

  it("the person turned away after \"nothing was deleted\": what was sent is followed, and nothing is sent again", async () => {
    let here = true;
    const { log, end } = begin([http(503, "DELETE_NOT_KEPT")], [NONE], () => true, () => here);
    await vi.advanceTimersByTimeAsync(500);
    here = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([log, end.value]).toEqual([["send", "read"], "NOT_KEPT"]);
    const kept = begin([http(503, "DELETE_NOT_KEPT")], [held("MARKED")], () => true, () => false);
    await vi.advanceTimersByTimeAsync(0);
    expect(kept.end.value).toBe("KEPT");
  });

  it("the page went away: nothing more is asked or sent", async () => {
    let here = true;
    const { log, end } = begin([LOST], [NONE], () => here);
    await vi.advanceTimersByTimeAsync(100);
    here = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([log, end.value]).toEqual([["send", "read"], "STOPPED"]);
  });

  it("the page went away while it was asking: the answer is not acted on", async () => {
    let here = true;
    const { end } = begin([LOST], [() => new Promise((resolve) => { setTimeout(() => resolve(held("MARKED")), 500); })], () => here);
    await vi.advanceTimersByTimeAsync(100);
    here = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(end.value).toBe("STOPPED");
  });

  it("a server that says PENDING, holds nothing, and then fails: not certain, and not sent again", async () => {
    const { log, end } = begin([{ status: "PENDING" }, LOST], [NONE]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([log, end.value]).toEqual([["send", "read", "send", "read"], "UNCONFIRMED"]);
  });
});

describe("where a deletion stands", () => {
  it.each([["its state", held("MARKED"), "MARKED"], ["none held", NONE, "NONE"], ["signed out", http(401, null), "SIGNED_OUT"],
    ["a server error", http(503, null), "UNREAD"], ["no connection", LOST, "UNREAD"]])("%s", async (_name, answer, said) => {
    const read = readDeletionState({ readDebateDeletion: async () => { if (answer instanceof Error) throw answer; return answer as never; } }, RUN);
    expect(await read).toBe(said);
  });
});
