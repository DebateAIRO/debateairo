import { describe, expect, it } from "vitest";
import { DebateDeletionSchema } from "../../packages/contract/src/index.js";
import { deleteMock, type DeleteMode } from "../../tools/v4-mock-api/delete-mock.js";

/* The stand-in's Delete (tools/v4-mock-api/delete-mock.ts) answers in the server's shapes, in every way a Delete can go. */

const RUN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TOKEN = "g".repeat(43);
const T0 = Date.UTC(2026, 11, 24, 9);
/** A confirmation is taken once, as on the server. */
const once = () => { let left = 1; return () => (left -= 1) >= 0; };
const opened = (mode: DeleteMode) => { const mock = deleteMock(); mock.set(mode); return { mock, grant: once() }; };
const statusOf = (answer: unknown) => answer === "NO_ANSWER" ? answer : (answer as { status: number }).status;

describe("the stand-in's Delete", () => {
  it("DONE: gone within the press", () => {
    const { mock, grant } = opened("DONE");
    expect(mock.read(RUN, T0)).toMatchObject({ status: 404 });
    expect(mock.press(RUN, TOKEN, grant, T0)).toEqual({ status: 200, body: { status: "CLEANED" } });
    expect(mock.deleted(RUN)).toBe(true);
    expect(mock.deleted(OTHER)).toBe(false);
  });

  it("SLOW: kept, still in use, unreadable, gone; each read is the contract's", () => {
    const { mock, grant } = opened("SLOW");
    expect(mock.press(RUN, TOKEN, grant, T0)).toEqual({ status: 202, body: { status: "PENDING" } });
    const states = [1_000, 6_000, 20_000].map((ms) => {
      const answer = mock.read(RUN, T0 + ms);
      return DebateDeletionSchema.parse((answer as { body: unknown }).body).state;
    });
    expect(states).toEqual(["MARKING", "MARKED", "DONE"]);
  });

  it.each([["BUSY", 503], ["LOST", "NO_ANSWER"]] as const)("%s: two presses keep nothing, the third with the same confirmation does", (mode, first) => {
    const { mock, grant } = opened(mode);
    expect([1, 2].map(() => statusOf(mock.press(RUN, TOKEN, grant, T0)))).toEqual([first, first]);
    expect(mock.deleted(RUN)).toBe(false);
    expect(statusOf(mock.press(RUN, TOKEN, grant, T0))).toBe(202);
  });

  it("LOST_KEPT: the answer is lost, the press is kept", () => {
    const { mock, grant } = opened("LOST_KEPT");
    expect(mock.press(RUN, TOKEN, grant, T0)).toBe("NO_ANSWER");
    expect(mock.read(RUN, T0)).toMatchObject({ status: 200, body: { state: "MARKING" } });
  });

  it.each([["DOWN", "NO_ANSWER"], ["PUBLIC", 409], ["OFF", 503]] as const)("%s keeps nothing", (mode, answer) => {
    const { mock, grant } = opened(mode);
    expect(statusOf(mock.press(RUN, TOKEN, grant, T0))).toBe(answer);
    expect(mock.deleted(RUN)).toBe(false);
  });

  it("a confirmation used for another debate, or none, is not taken", () => {
    const { mock, grant } = opened("SLOW");
    expect(statusOf(mock.press(RUN, TOKEN, grant, T0))).toBe(202);
    expect(statusOf(mock.press(OTHER, TOKEN, grant, T0))).toBe(404);
    expect(statusOf(mock.press(OTHER, undefined, grant, T0))).toBe(400);
  });
});
