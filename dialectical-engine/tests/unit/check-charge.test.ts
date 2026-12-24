import { describe, expect, it } from "vitest";
import type { AskClarifyChargeEntry } from "@debateai/budget";
import type { AskRequest } from "@debateai/contract";
import { billOncePassed, createCheckCharges, heldBill, type CheckBill, type CheckSend } from "../../apps/api/src/check-charge.js";
import { CHECK_MICROS, checksWithCounts } from "../support/checks-with-counts.js";

const SEND: CheckSend = Object.freeze({ provider: "anthropic", model: "claude-haiku-5-5", chargeMicros: 3, inputTokens: 2, outputTokens: 1 });
/** A bill that keeps what it counted and what it left to the site. */
function book(records = true) {
  const [person, site, lines]: [AskClarifyChargeEntry[], string[], string[]] = [[], [], []];
  const charges = createCheckCharges({ record: async (entry) => { if (!records) throw new Error("down"); person.push(entry); }, clock: () => new Date("2026-01-01T10:00:00.000Z"),
    report: (line) => { lines.push(`${line.event} ${line.code}`); } });
  const bill = charges.billFor({ ownerRef: "owner", funding: null, tryRef: "a".repeat(64) });
  return { person, site, lines, bill, asSites: async () => { site.push("site"); }, counts: () => [person.length, site.length] };
}
const askOf = (question_line: string) => ({ question_line, site_language: "en" }) as AskRequest;

describe("where a check's call is counted", () => {
  it("on the person, by the vendor's own counts; the team pays for a member", async () => {
    const own = book();
    await own.bill.count(SEND, own.asSites);
    expect(own.counts()).toEqual([1, 0]);
    expect(own.person[0]).toMatchObject({ ownerRef: "owner", grant: null, chargeMicros: 3, inputTokens: 2, outputTokens: 1, providerRef: "ask-clarify:anthropic:claude-haiku-5-5" });
    const entries: AskClarifyChargeEntry[] = [];
    await createCheckCharges({ record: async (entry) => { entries.push(entry); }, clock: () => new Date(), report: () => undefined })
      .billFor({ ownerRef: "owner", funding: { kind: "INTERNAL", grantId: "g", grantEventId: "e" } as never, tryRef: "a".repeat(64) }).count(SEND, own.asSites);
    expect(entries[0]!.grant).toEqual({ grantId: "g", grantEventId: "e" });
  });

  it("the site's when the person's record fails, with one line of codes; never both, and never a throw", async () => {
    const down = book(false);
    await down.bill.count(SEND, down.asSites);
    expect([down.counts(), down.lines]).toEqual([[0, 1], ["api.checks_before_start.charge_unrecorded RECORD_DOWN"]]);
    await down.bill.count(SEND, async () => { throw new Error("down too"); });
  });

  it("one that waits for the other check counts only when that one passed", async () => {
    const one = book();
    await billOncePassed(one.bill, Promise.resolve(true)).count(SEND, one.asSites);
    await billOncePassed(one.bill, Promise.resolve(false)).count(SEND, one.asSites);
    await billOncePassed(one.bill, Promise.reject(new Error("the check broke"))).count(SEND, one.asSites);
    expect(one.counts()).toEqual([1, 2]);
  });

  it("a Start's calls wait for its end: counted when a debate was made, the site's when not, and one that comes later follows", async () => {
    for (const made of [true, false]) {
      const one = book();
      const held = heldBill(one.bill);
      await held.bill.count(SEND, one.asSites);
      expect(one.counts()).toEqual([0, 0]);
      await held.end(made);
      await held.end(!made);
      await held.bill.count(SEND, one.asSites);
      expect(one.counts()).toEqual(made ? [2, 0] : [0, 2]);
    }
  });
});

describe("the question check with a person's bill", () => {
  const answered = async (verdict: Parameters<typeof checksWithCounts>[0]) => {
    const one = book();
    const checks = checksWithCounts(verdict);
    const outcome = await checks.questionCheck.check("Should Harbour Town build a second pier?", { bill: one.bill });
    return { outcome: outcome.outcome, person: one.person.map((entry) => entry.chargeMicros), site: checks.sites.map((entry) => entry.chargeMicros) };
  };
  it("PASS counts on the person; REFUSE, help numbers and no answer are the site's", async () => {
    expect(await answered({})).toEqual({ outcome: "PASS", person: [CHECK_MICROS], site: [] });
    expect(await answered({ verdict: () => "REFUSE" })).toEqual({ outcome: "REFUSE", person: [], site: [CHECK_MICROS] });
    expect(await answered({ verdict: () => "CRISIS" })).toEqual({ outcome: "CRISIS", person: [], site: [CHECK_MICROS] });
    expect(await answered({ verdict: () => "UNREADABLE" })).toEqual({ outcome: "UNAVAILABLE", person: [], site: [CHECK_MICROS, CHECK_MICROS] });
  });
  it("without a bill (nobody signed in) every call is the site's", async () => {
    const checks = checksWithCounts();
    expect((await checks.questionCheck.check("Should Harbour Town build a second pier?")).outcome).toBe("PASS");
    expect(checks.sites).toHaveLength(1);
  });
});

describe("the language check with a person's bill", () => {
  const decide = async (bill: CheckBill | undefined, fastCheckAllowed = true) => {
    const checks = checksWithCounts();
    await checks.questionLanguage.decide({ ask: askOf("Should Harbour Town build a second pier?"), ownerScope: "owner:owner", fastCheckAllowed, ...(bill === undefined ? {} : { bill }) });
    return checks;
  };
  it("counts on the person, once; without one it is the site's; nobody signed in asks no AI", async () => {
    const one = book();
    expect((await decide(one.bill)).sites).toEqual([]);
    expect(one.counts()).toEqual([1, 0]);
    expect((await decide(undefined)).sites).toHaveLength(1);
    expect((await decide(undefined, false)).asked).toEqual([]);
  });
});
