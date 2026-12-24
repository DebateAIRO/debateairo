import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { expect } from "vitest";
import { PostgresModelSpendStore } from "../../packages/budget/src/model-spend.js";
import type { BeforeStartRule } from "../../packages/budget/src/before-start-rule.js";

/**
 * What a person's readers do with a waived debate (one the site set aside, 0123): a charge recorded before the waiver's bound
 * (`ledger.spend_waived_until`, 0168) is left out where it was made. The rule in force adds one thing: once the person has continued that
 * debate and it finished, what was left out counts once, at the time of the finish (0292, `ledger.read_set_aside_finishes`). Read from the
 * statements the readers send, under the rule in force and the rule before it; what the two answer on a database is proven in
 * tests/integration/set-aside-finish-0292.test.ts.
 */
const OWNER = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const FROM = new Date("2026-01-01T00:00:00.000Z");
const TO = new Date("2026-02-01T00:00:00.000Z");
const INTERNAL = { kind: "INTERNAL", grantId: OWNER, grantEventId: RUN } as never;
const IN_FORCE: BeforeStartRule = { kind: "EVERYTHING" };
const BEFORE: BeforeStartRule = { kind: "CALLS_FROM", at: "2027-01-01T00:00:00.000Z" };

/** The readers of a person's subscription, and how many times each reads the person's charges. */
const SUBSCRIPTION_READERS: Readonly<Record<string, Readonly<{ sums: number; ask: (store: PostgresModelSpendStore) => Promise<unknown> }>>> = {
  readOwnerSpentMicros: { sums: 1, ask: (store) => store.readOwnerSpentMicros(OWNER, FROM, TO) },
  readOwnerSpentInRangesMicros: { sums: 1, ask: (store) => store.readOwnerSpentInRangesMicros(OWNER, [{ from: FROM, to: TO }]) },
  readOwnerRunCharge: { sums: 1, ask: (store) => store.readOwnerRunCharge(OWNER, RUN) },
  readOwnerRunCheckCharge: { sums: 3, ask: (store) => store.readOwnerRunCheckCharge(OWNER, RUN) },
  readOwnerRunOwnWork: { sums: 1, ask: (store) => store.readOwnerRunOwnWork(OWNER, RUN) },
  readOwnerChargesMicros: { sums: 1, ask: (store) => store.readOwnerChargesMicros(OWNER, FROM, TO) }
};

/** Every other method that reads the charges: one debate's own total, the site's day and its holds, a person's share of that day, the live holds. */
const UNBOUNDED_READERS = ["readRunSpentMicros", "readRunStorySpentMicros", "readRunStoryUnansweredMicros", "readRunPathRewriteSpentMicros",
  "readRunPathClimbSpentMicros", "readRunAnswerUpdateSpentMicros", "readRunContributionCheckSpentMicros", "readRunPublicReportSpentMicros",
  "readRunInvestigationReportSpentMicros", "readDaySpentMicros", "readSiteCountedHoldsMicros", "readOwnerDaySpentMicros",
  "readOwnerLiveHoldsMicros", "readOwnerCountedHoldsMicros", "admitNewRun"];

const WAIVER_WORDS = /model_spend_waiver|spend_waived_until|set_aside_finish/u;
const count = (text: string, part: string): number => text.split(part).length - 1;

/** The one statement a reader sends, on one line. */
async function sent(rule: BeforeStartRule, ask: (store: PostgresModelSpendStore) => Promise<unknown>): Promise<string> {
  const statements: string[] = [];
  const row = { total: "0", spent: "0", live_runs: 0, plan_id: "plan", rewrites: "0", calls: "0", run_id: RUN, charge: "0", ordinal: "1" };
  const pool = { query: async (sql: string) => { statements.push(sql.replace(/\s+/gu, " ")); return { rows: [row] }; } } as unknown as Pool;
  await ask(new PostgresModelSpendStore(pool, rule));
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

/** The store's methods by name, comments left out. */
function methods(): ReadonlyMap<string, string> {
  const source = readFileSync(new URL("../../packages/budget/src/model-spend.ts", import.meta.url), "utf8");
  const code = source.slice(source.indexOf("export class PostgresModelSpendStore")).replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  const heads = [...code.matchAll(/^ {2}(?:private )?(?:static )?(?:async )?(#?\w+)(?:<[^>]*>)?\(/gmu)];
  return new Map(heads.map((head, at) => [head[1]!, code.slice(head.index, heads[at + 1]?.index ?? code.length)]));
}

export async function expectEveryPersonReaderBounded(): Promise<void> {
  // Every method that reads the charges is named here, so a new reader has to say which kind it is.
  const store = methods();
  const reading = [...store].filter(([, body]) => /(?:FROM|JOIN) ledger\.model_spend\b|#ownerSpendFrom\(/u.test(body)).map(([name]) => name);
  expect(reading.sort()).toEqual([...Object.keys(SUBSCRIPTION_READERS), "#ownerSpendFrom", "readWithdrawalSpend", ...UNBOUNDED_READERS].sort());

  for (const [name, reader] of Object.entries(SUBSCRIPTION_READERS)) {
    const [from, to] = name === "readOwnerSpentInRangesMicros" ? ["window_range.from_at", "window_range.to_at"] : ["$2", "$3"];
    const bounded = `FROM ledger.model_spend AS own WHERE own.run_id = scope.run_id AND own.recorded_at >= ${from} AND own.recorded_at < ${to}`
      + " AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = own.run_id AND own.recorded_at < ledger.spend_waived_until(own.run_id))";
    const again = `FROM ledger.read_set_aside_finishes($1::uuid, ${from}::timestamptz, ${to}::timestamptz) AS again`
      + " JOIN ledger.model_spend AS own ON own.run_id = again.run_id AND own.recorded_at < again.counts_before WHERE again.run_id = scope.run_id ) AS spend ON true";
    const now = await sent(IN_FORCE, reader.ask);
    expect(count(now, bounded), `${name}: the charges where they were made, bounded`).toBe(reader.sums);
    expect(count(now, again), `${name}: what the bound left out, at the finish`).toBe(reader.sums);
    expect(count(now, "ledger.model_spend AS"), `${name}: no other read of the charges`).toBe(2 * reader.sums);
    const before = await sent(BEFORE, reader.ask);
    expect(count(before, `${bounded} ) AS spend ON true`), `${name}: the rule before, bounded`).toBe(reader.sums);
    expect(count(before, "ledger.model_spend AS"), `${name}: the rule before, no other read`).toBe(reader.sums);
    expect(before, name).not.toContain("set_aside_finish");
  }

  // A withdrawal's credit used dates a charge by when its call was sent, so it carries the same two halves itself; its count of debates still
  // running skips every waived one.
  const bounded = "AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = spend.run_id AND spend.recorded_at < ledger.spend_waived_until(spend.run_id))";
  const again = "FROM ledger.read_set_aside_finishes($1::uuid, $2::timestamptz, $3::timestamptz) AS again JOIN scoped ON scoped.run_id = again.run_id"
    + " JOIN ledger.model_spend AS spend ON spend.run_id = again.run_id AND spend.recorded_at < again.counts_before";
  const running = "WHERE NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = scoped.run_id)";
  const lastCharge = "(SELECT max(spend.recorded_at) FROM ledger.model_spend AS spend WHERE spend.run_id = runs.run_id)";
  for (const [rule, finishes] of [[IN_FORCE, 1], [BEFORE, 0]] as const) {
    const sql = await sent(rule, (one) => one.readWithdrawalSpend(OWNER, FROM, TO));
    expect([bounded, again, running, lastCharge].map((part) => count(sql, part)), `readWithdrawalSpend, ${rule.kind}`).toEqual([1, finishes, 1, 1]);
    expect(count(sql, "ledger.model_spend AS")).toBe(2 + finishes);
  }

  // A team member's total is 0168's reader, corrected by 0292's for what counts again; neither is read here row by row.
  for (const ask of [(one: PostgresModelSpendStore) => one.readOwnerSpentMicros(OWNER, FROM, TO, INTERNAL),
    (one: PostgresModelSpendStore) => one.readOwnerSpentInRangesMicros(OWNER, [{ from: FROM, to: TO }], INTERNAL)]) {
    const sql = await sent(IN_FORCE, ask);
    expect(sql).toMatch(/billing\.read_internal_grant_spent\([^)]*\) - identity\.read_before_start_given_back_v2\(/u);
    expect(sql).not.toContain("ledger.model_spend");
  }

  // The site's day, one debate's own total and the holds count a waived debate as any other.
  for (const name of UNBOUNDED_READERS) expect(store.get(name), name).not.toMatch(WAIVER_WORDS);
}
