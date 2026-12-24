/**
 * What a test's other companies stand on: the runner's shared book over a list of named AIs (`otherCompanyCheckersOf`), and the two REAL
 * spending gate programs (other_company_gates_worker.py), each call counted as the server counts it. Offline.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { createOtherCompanyCheckers, type OtherCompanyBook, type OtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import { withOneMoreTry } from "../../apps/runner/src/other-company-once-more.js";
import { createChecksSpareGates, type ChecksSpareGates } from "../../apps/runner/src/checks-spare-gates.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createOwnCompanyChecks, type OwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import { createReturningCompanies, type ReturningCompanies, type WhoIsBack } from "../../apps/runner/src/returning-companies.js";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import type { CallSubjectResolver } from "../../apps/runner/src/call-lane-gateway.js";
import { randomUUID } from "node:crypto";
import {
  PROVIDER_PROBE_UNBILLED_REFUSAL, parsePreviewGateState, previewModelRowForRef, type PreviewGateState, type ProviderDiscoveryTarget, type ProviderProbeObservation
} from "@debateai/providers";

/** An AI a test names, and when it was last seen answering; absent, before the test began. */
export type NamedForTest = Readonly<{ providerRef: string; maker: string; model: string; seenAt?: number }>;
export type RealGate = "anthropic" | "deepinfra";

export const subjects: CallSubjectResolver = Object.freeze({ subjectOf: (providerRef: string) => {
  const row = previewModelRowForRef(providerRef);
  if (row === undefined) throw new Error(`test: ${providerRef} is no reviewed target`);
  return Object.freeze({ model: row.model, vendor: row.provider, gate: row.provider });
} });

/** A gate's answer that a test needs only four facts of. */
export const gateStateFor = (provider: string, over: Readonly<{ state?: string; windowOpen?: boolean; unsent?: number }> = {}): PreviewGateState => ({
  provider, state: over.state ?? "active", windowOpen: over.windowOpen ?? true, counts: { unsent_streak: over.unsent ?? 0 }
} as unknown as PreviewGateState);

/** The runner's setting, one per process: these AIs named, over gates that are open unless `readGate` says otherwise. */
export function otherCompanyCheckersOf(named: () => readonly NamedForTest[],
  readGate: (gate: string) => Promise<PreviewGateState> = async (gate) => gateStateFor(gate), told: Partial<Omit<WhoIsBack, "reachableIn">> = {}): OtherCompanyBook {
  return createOtherCompanyCheckers({ back: { answered: () => undefined, droppedOut: () => undefined, ...told,
    reachableIn: () => named().map((checker) => ({ seenAt: 1, ...checker })) }, subjects, readGate });
}

/**
 * The runner's own-company checks, one per process, over gates `readGate` reads; the minute before a resend is not waited. `now`: its clock,
 * for a scripted debate that is over before the second a gate's answer may be old has passed.
 */
export const ownCompanyChecksOf = (readGate: (gate: string) => Promise<PreviewGateState> = async (gate) => gateStateFor(gate),
  sleep: (milliseconds: number) => Promise<void> = async () => undefined, now: () => number = Date.now): OwnCompanyChecks =>
  createOwnCompanyChecks({ subjects, readGate, sleep, now });

/** The runner's rule that no check closes a gate, one per process, over gates `readGate` reads. `now`: its clock. `stays`: whether a debate was
 * not deleted. `sleep`: its waits; absent, they are over at once and nothing happens in them: a minute in which an AI's gate could have been
 * asked again is none then, so give the gates' own (`realGates().wait`) where that matters. */
export const checksSpareGatesOf = (readGate: (gate: string) => Promise<PreviewGateState>, now: () => number = Date.now,
  stays?: (runId: string) => Promise<boolean>, sleep: (milliseconds: number) => Promise<void> = async () => undefined): ChecksSpareGates =>
  createChecksSpareGates({ subjects, book: createGateBook({ readGate, now }), now, ...(stays === undefined ? {} : { stays }), sleep });

export function realGates() {
  const worker = spawn("/usr/bin/python3", [resolve("tests/support/other_company_gates_worker.py")], { stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  const waiting: { resolve(answer: unknown): void; reject(error: Error): void }[] = [];
  let said = "";
  worker.stderr.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
  worker.on("exit", () => { for (const one of waiting.splice(0)) one.reject(new Error(`the gates ended: ${said.slice(-2_000)}`)); });
  createInterface({ input: worker.stdout }).on("line", (line) => { waiting.shift()!.resolve(JSON.parse(line)); });
  const ask = (question: object): Promise<unknown> => new Promise((done, reject) => {
    waiting.push({ resolve: done, reject });
    worker.stdin.write(`${JSON.stringify(question)}\n`);
  });
  const started = Date.now();
  let ahead = 0;
  const at = (): number => Date.now() - started + ahead;
  const sent: Record<RealGate, { model: string; reached: boolean; answer: Promise<string> }[]> = { anthropic: [], deepinfra: [] };
  const readGate = async (gate: string): Promise<PreviewGateState> => {
    const state = parsePreviewGateState(await ask({ op: "state", gate, at: at() }));
    if (state === undefined) throw new Error("not a gate's state");
    return state;
  };
  return {
    /** One call that left for a gate, in the order the calls left; a reading asked later knows it. "ANSWERED", or the gate's refusal. */
    call(gate: RealGate, model: string, reached: boolean): Promise<string> {
      const answer = ask({ op: "call", gate, at: at(), reached, model }) as Promise<string>;
      sent[gate].push({ model, reached, answer });
      return answer;
    },
    /** Calls made by others before the debate, none of which reached the company. */
    async alreadyAt(gate: RealGate, model: string, count: number): Promise<void> {
      for (let one = 0; one < count; one += 1) await ask({ op: "call", gate, at: at(), reached: false, model });
    },
    /** Calls under way at once when their company went away: none of them reaches it. The gate's refusal of each. */
    lostTogether: async (gate: RealGate, models: readonly string[]) => await ask({ op: "together", gate, at: at(), models }) as readonly string[],
    readGate,
    /** The same answer past the second it may be old: a scripted debate is over before that second is. */
    readFresh: (gate: string): Promise<PreviewGateState> => { ahead += 1_100; return readGate(gate); },
    /** The gate's own count, read past the one second its state answer may be old: a scripted debate takes less. */
    readNow: async (gate: string): Promise<PreviewGateState> => {
      const now = await ask({ op: "figures", gate }) as Readonly<{ state: string; count: number }>;
      return gateStateFor(gate, { state: now.state, unsent: now.count });
    },
    /** The gate's own call, if its time has come: what came of it ("answered", "not_reached"), or null when none was due. */
    ownCall: async (gate: RealGate, reached: boolean) => await ask({ op: "own", gate, at: at(), reached }) as string | null,
    /**
     * A wait of the runner that passes on the gates' clock and takes no time here: a gate that counts something then makes its own call, if its
     * time has come, and one that is answered clears the count. `away`: the gates whose company that call does not reach.
     */
    wait: (away: readonly RealGate[] = []) => async (milliseconds: number): Promise<void> => {
      ahead += milliseconds;
      for (const gate of ["anthropic", "deepinfra"] as const) await ask({ op: "own", gate, at: at(), reached: !away.includes(gate) });
    },
    sent,
    unreached: (gate: RealGate): number => sent[gate].filter((call) => !call.reached).length,
    figures: async (gate: RealGate) => await ask({ op: "figures", gate }) as Readonly<{ state: string; reason: string | null; count: number }>,
    close: (): void => { worker.stdin.end(); }
  };
}

/**
 * A runner process's own pair, as main.ts would give it: what notices that a company is back and the book that asks its AIs, over the real
 * gates. Each probe goes through its gate and is counted there; `away` says of a model whether its company cannot be reached. `clock`: the
 * runner's time, which a test moves past the looks' waits; the gates keep their own. `readGate`: absent, the gate's answer is never old and
 * the module's pauses are not waited, so a debate of a second or two meets what one of twenty minutes would; given, both are as they are.
 */
export function takeoverOver(input: Readonly<{
  gates: ReturnType<typeof realGates>;
  targets: readonly ProviderDiscoveryTarget[];
  lineUp: readonly string[];
  probes: Parameters<typeof createReturningCompanies>[0]["probes"];
  away: (model: string) => boolean;
  clock: () => number;
  readGate?: (gate: string) => Promise<PreviewGateState>;
  /** The wait before the one more try, as main.ts composes it; absent, a miss passes the check on at once. */
  oneMoreTry?: (ms: number) => Promise<unknown>;
}>): Readonly<{ otherCheckers: OtherCompanyCheckers; returningCompanies: ReturningCompanies; probed: readonly string[] }> {
  const probed: string[] = [];
  const readGate = input.readGate ?? input.gates.readFresh;
  const returningCompanies = createReturningCompanies({
    targets: input.targets, seatedModelsOf: () => input.lineUp, probes: input.probes, subjects, gateState: readGate, now: input.clock,
    ...(input.readGate === undefined ? { pause: async () => undefined } : {}),
    scheduler: createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } }),
    observe: async (target): Promise<ProviderProbeObservation> => {
      const probedAt = new Date(input.clock());
      const reached = !input.away(target.model);
      probed.push(target.model);
      await input.gates.call(subjects.subjectOf(target.providerRef).gate as RealGate, target.model, reached);
      return { probeEvidenceRef: randomUUID(), providerRef: target.providerRef, maker: target.maker, state: reached ? "HEALTHY" : "ABSENT",
        modelId: reached ? target.model : null, failureCode: reached ? null : PROVIDER_PROBE_UNBILLED_REFUSAL, probedAt } as ProviderProbeObservation;
    }
  });
  const book = createOtherCompanyCheckers({ back: returningCompanies, subjects, readGate, now: input.clock });
  return { returningCompanies, probed, otherCheckers: input.oneMoreTry === undefined ? book
    : withOneMoreTry(book, { back: returningCompanies, stays: async () => true, pause: input.oneMoreTry }) };
}
