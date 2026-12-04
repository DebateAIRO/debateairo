// tests/unit/spend-basis-record.test.ts
// Beside each charge the meter writes, the call's list price and where the charge came from (its basis), under the
// charge's own spend id: for a charge written directly, for one settled under an internally funded admission (whose
// spend id is the admission's call id) and for an attempt sent and never answered. The basis is written after the
// charge, once; a basis write that throws never fails the call, never writes the charge twice, and is told to the hook.
// A web search's flat charge records no basis. Prices and amounts are made up.
import { describe, expect, it } from "vitest";
import {
  CostEnvelopeGuard,
  PostgresModelSpendStore,
  type ModelSpendEntry,
  type ModelSpendStore,
  type SpendBasisFailureNote
} from "@debateai/budget";

const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
const PROJECTION = Object.freeze({ requestBytes: 800, completionTokenCeiling: 64 });
const USAGE = Object.freeze({ prompt_tokens: 10, completion_tokens: 5 });

function fakeStore(options: Readonly<{ internal?: boolean; basis?: (spendId: string) => Promise<boolean> }> = {}) {
  const rows: ModelSpendEntry[] = [];
  const settled: string[] = [];
  const bases: Array<readonly [string, number, string]> = [];
  const order: string[] = [];
  const spent = async (): Promise<number> => rows.reduce((total, row) => total + row.chargeMicros, 0);
  const store: ModelSpendStore = {
    recordSpend: async (entry) => { order.push("charge"); rows.push(entry); },
    readRunSpentMicros: spent, readRunStorySpentMicros: async () => 0, readDaySpentMicros: spent,
    admitNewRun: async () => ({ admitted: true, committedMicros: 0 }),
    recordSpendBasis: async (spendId, listMicros, basis) => {
      order.push("basis");
      bases.push([spendId, listMicros, basis]);
      return options.basis === undefined ? true : options.basis(spendId);
    },
    ...(options.internal === true ? {
      reserveInternalCall: async () => true,
      settleInternalCall: async (callId: string, entry: ModelSpendEntry) => { order.push("charge"); settled.push(callId); rows.push(entry); }
    } : {})
  };
  return { store, rows, settled, bases, order };
}

function seamOf(store: ModelSpendStore, notes: SpendBasisFailureNote[] = []) {
  return new CostEnvelopeGuard({
    store, policy: { perRunCeilingMicros: 1_000_000, dailyCeilingMicros: 10_000_000 }, clock: () => new Date("2026-12-01T10:00:00.000Z"),
    reportSpendBasisFailure: (note) => { notes.push(note); }
  }).providerSeam({ runId: "run-1", price: PRICE, requireReportedUsage: true, phase: "BODY" });
}

describe("the meter records each charge's list price and basis", () => {
  it("a charge written directly: after the charge, under its spend id, once", async () => {
    const { store, rows, bases, order } = fakeStore();
    await seamOf(store).recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION });
    expect(rows).toHaveLength(1);
    expect(bases).toEqual([[rows[0]!.spendId, 15, "LIST_PRICE"]]);
    expect(order).toEqual(["charge", "basis"]);
  });

  it("an internally funded call: under the admission's call id, the spend id the settlement writes", async () => {
    const { store, rows, settled, bases } = fakeStore({ internal: true });
    const seam = seamOf(store);
    const admission = await seam.assertCallAllowed(PROJECTION);
    expect(admission).toMatchObject({ kind: "INTERNAL" });
    await seam.recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION, admission: admission! });
    const callId = (admission as { callId: string }).callId;
    expect(settled).toEqual([callId]);
    expect(rows[0]!.spendId).toBe(callId);
    expect(bases).toEqual([[callId, 15, "LIST_PRICE"]]);
  });

  it("an attempt sent and never answered: its own fresh spend id, at the projection it was charged", async () => {
    const { store, rows, bases } = fakeStore();
    await seamOf(store).recordUnanswered!({ providerRef: "provider-1", usage: undefined, projection: PROJECTION, attemptId: "a-1" });
    expect(rows).toHaveLength(1);
    expect(bases).toEqual([[rows[0]!.spendId, rows[0]!.chargeMicros, "LIST_PRICE"]]);
  });

  it("a basis write that throws fails nothing, writes the charge once, and is told by its code", async () => {
    const notes: SpendBasisFailureNote[] = [];
    const broken = Object.assign(new Error("function ledger.record_spend_basis does not exist"), { code: "42883" });
    const { store, rows, bases } = fakeStore({ basis: async () => { throw broken; } });
    const seam = seamOf(store, notes);
    await expect(seam.recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION, attemptId: "a-2" })).resolves.toBeUndefined();
    await expect(seam.recordUnanswered!({ providerRef: "provider-1", usage: undefined, projection: PROJECTION, attemptId: "a-3" })).resolves.toBeUndefined();
    expect(rows).toHaveLength(2);
    expect(bases).toHaveLength(2);
    expect(notes).toEqual([
      { runId: "run-1", providerRef: "provider-1", attemptId: "a-2", spendSource: "RUN", code: "42883" },
      { runId: "run-1", providerRef: "provider-1", attemptId: "a-3", spendSource: "RUN_UNANSWERED", code: "42883" }
    ]);
    // A hook that throws changes nothing either; an error without a code is told under a code of its own.
    const quiet = fakeStore({ basis: async () => { throw new Error("connection lost"); } });
    const throwing = new CostEnvelopeGuard({ store: quiet.store, policy: { perRunCeilingMicros: 1_000_000, dailyCeilingMicros: 10_000_000 },
      reportSpendBasisFailure: () => { throw new Error("hook"); } }).providerSeam({ runId: "run-1", price: PRICE, requireReportedUsage: true, phase: "BODY" });
    await expect(throwing.recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION })).resolves.toBeUndefined();
    expect(quiet.rows).toHaveLength(1);
    const coded: SpendBasisFailureNote[] = [];
    const uncoded = fakeStore({ basis: async () => { throw new Error("connection lost"); } });
    await seamOf(uncoded.store, coded).recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION });
    expect(coded.map((note) => note.code)).toEqual(["SPEND_BASIS_UNRECORDED"]);
  });

  it("a basis the database already has (false) is left as it is, and nothing is told", async () => {
    const notes: SpendBasisFailureNote[] = [];
    const { store, rows } = fakeStore({ basis: async () => false });
    await seamOf(store, notes).recordCall({ providerRef: "provider-1", usage: USAGE, projection: PROJECTION });
    expect(rows).toHaveLength(1);
    expect(notes).toEqual([]);
  });

  it("a web search's flat charge records no basis", async () => {
    const { store, rows, bases } = fakeStore();
    const guard = new CostEnvelopeGuard({ store, policy: { perRunCeilingMicros: 1_000_000, dailyCeilingMicros: 10_000_000 } });
    const search = guard.searchSeam({ runId: "run-1" });
    await search.recordSearch({ outcome: "SUCCEEDED" });
    expect(rows).toHaveLength(1);
    expect(bases).toEqual([]);
  });

  it("the shipped store asks ledger.record_spend_basis with the spend id, the list price and the basis", async () => {
    const queries: Array<readonly [string, readonly unknown[]]> = [];
    const store = new PostgresModelSpendStore({ query: async (sql: string, values: readonly unknown[]) => {
      queries.push([sql, values]);
      return { rows: [{ written: true }] };
    } } as never);
    await expect(store.recordSpendBasis("c1000000-0000-4000-8000-000000000001", 15, "VENDOR_FIGURE")).resolves.toBe(true);
    expect(queries).toEqual([["SELECT ledger.record_spend_basis($1::uuid,$2::bigint,$3::text) AS written",
      ["c1000000-0000-4000-8000-000000000001", 15, "VENDOR_FIGURE"]]]);
  });
});
