/**
 * HOW A ONE-COMPANY DEBATE ASKS ITS OWN COMPANY'S AIs TO CHECK, without closing that company's gate.
 *
 * That gate carries the debate itself and every other debate the company serves. It closes after five calls in a row that never
 * reached the company, and only the Owner opens it again. So a check (a point's review, or the check of an answer or of the story):
 *  - BY ANOTHER MODEL than the writer's is not sent while the gate counts an undelivered call or is not open.
 *  - BY A MODEL SOMEBODY STILL STANDS BEHIND, the writer's own included, is sent once when it cannot be delivered
 *    (`ProviderCallRequest.undeliveredOnce`). After one undelivered check the debate does not ask that model again: the next on the list
 *    checks, at last the writer's own model.
 *  - BY THE LAST ONE LEFT, which nobody stands behind, keeps its one resend after a minute. The checks that fail in the same minute, in
 *    every debate, wait for that ONE resend. When it is not delivered either, that model is asked for no check until it answered a call.
 *  - is not sent, first or again, when the gate counts so many that this one could close it.
 *  - leaves one by one for its debate, as the other companies' checks do (`callTurns`), so the news of a failure comes first.
 * Nothing changes for the debate's other calls: they only tell the book which model answered, and which could not be reached.
 * A check that is not sent ends as this AI's failure (`CHECK_NOT_SENT`): the next on the list is asked.
 */
import { TypedDomainError } from "@debateai/kernel";
import {
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  providerCallGateUnsent,
  type PreviewGateState,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import { callTurns, gateTakesCalls } from "./other-company-checkers.js";

const CHECK_NOT_SENT = "CHECK_NOT_SENT" as const;
/** What the halt of a check that was not sent names in place of a ledger row: there is none. */
export const CHECK_NOT_SENT_LEDGER_REF = "CHECK_NOT_SENT_NOT_ON_LEDGER" as const;
/** The minute the preview's call policy waits before a resend (PREVIEW_UNBILLED_RETRY_COOLDOWN_MS). */
const RESEND_AFTER_MS = 60_000;
/** The undelivered calls in a row that close a gate (UNSENT_HALT_STREAK in packages/providers/ops/preview_budget_authority.py). */
const GATE_CLOSES_AT = 5;
/** A gate's state answer may be this old (its server reuses one for a second), so it may not count a failure just met. */
const STATE_ANSWER_MAX_AGE_MS = 1_100;
/** How long a model that could not be reached is left out of the checks when nothing of it answers in between. */
const UNREACHED_FOR_MS = 600_000;

/** A call that checks somebody's words. */
export interface OwnCheck {
  /** The AI whose words it checks. */
  readonly writerRef: string;
  /** The writer's own model is asked last and nobody after it, whoever was not sent before it: the answers and the story. */
  readonly writerIsLast: boolean;
}

/** One debate's checks by its own company. */
export interface CompanyChecksOfDebate {
  /** Whether another model than the writer's would not be sent this check while somebody else is left, as far as is known now. Never waits. */
  passedOver(providerRef: string, writerRef: string): boolean;
  /** The AI's own gateway, guarded: asked last, when the call is about to leave. */
  guarded(providerRef: string, provider: ProviderGateway): ProviderGateway;
  /** The gateway a check calls: it waits for its turn BEFORE asking for a place among the debate's calls. */
  inTurn(providerRef: string, provider: ProviderGateway): ProviderGateway;
}

export interface OwnCompanyChecks {
  /** `checkOf`: what this call checks, or null for a call that is no check. */
  ofDebate(checkOf: (request: ProviderCallRequest) => OwnCheck | null): CompanyChecksOfDebate;
  /** A call of another company's AI could not be delivered: its gate may be this company's too. */
  undelivered(providerRef: string): void;
}

/** A failure after which this AI is not asked for the same check again: its call was not delivered, or was not sent. */
export function checkNotDelivered(error: ProviderCallFailedError): boolean {
  return providerCallGateUnsent(error) || (error.cause instanceof TypedDomainError && error.cause.code === CHECK_NOT_SENT);
}

function notSent(providerRef: string): ProviderCallFailedError {
  return new ProviderCallFailedError(new TypedDomainError(CHECK_NOT_SENT, `${providerRef} is not asked to check: its company could not be reached`),
    0, "FAILED", CHECK_NOT_SENT_LEDGER_REF);
}

export function createOwnCompanyChecks(input: Readonly<{
  subjects: CallSubjectResolver;
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`). One that cannot be read holds no check back: only a count it gave does. */
  readGate: (gate: string) => Promise<PreviewGateState>;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}>): OwnCompanyChecks {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));
  const subjectOf = input.subjects.subjectOf;
  /** By model, when it last could not be reached; forgotten when it answers. Shared by every debate of the runner, as the two below are. */
  const unreachedAt = new Map<string, number>();
  const gateMissedAt = new Map<string, number>();
  /** By model, the one resend under way; it settles when that ended. */
  const resends = new Map<string, Promise<void>>();
  const unreached = (model: string): boolean => now() - (unreachedAt.get(model) ?? Number.NEGATIVE_INFINITY) < UNREACHED_FOR_MS;
  const missed = (gate: string | null): void => { if (gate !== null) gateMissedAt.set(gate, now()); };

  const ofDebate = (checkOf: (request: ProviderCallRequest) => OwnCheck | null): CompanyChecksOfDebate => {
    const turns = callTurns();
    /** The debate's own models, and those a check could not be delivered to while somebody else was left. */
    const models = new Set<string>();
    const missedHere = new Set<string>();
    const out = (model: string): boolean => missedHere.has(model) || unreached(model);
    const passedOver = (providerRef: string, writerRef: string): boolean => {
      const { model } = subjectOf(providerRef);
      const writersModel = subjectOf(writerRef).model;
      return model !== writersModel && !out(writersModel) && out(model);
    };
    const guarded = (providerRef: string, provider: ProviderGateway): ProviderGateway => {
      const { model, gate } = subjectOf(providerRef);
      models.add(model);
      const send = async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        try {
          const result = await provider.call(request);
          unreachedAt.delete(model);
          return result;
        } catch (error) {
          if (error instanceof ProviderContentUnacceptedError) unreachedAt.delete(model);
          if (providerCallGateUnsent(error)) { unreachedAt.set(model, now()); missed(gate); }
          throw error;
        }
      };
      const stateNow = (): Promise<PreviewGateState | null> => input.readGate(gate!).catch(() => null);
      const couldCloseTheGate = async (): Promise<boolean> => ((await stateNow())?.counts.unsent_streak ?? 0) >= GATE_CLOSES_AT - 1;
      const withSomebodyBehind = async (request: ProviderCallRequest, ownWords: boolean): Promise<ProviderCallResult> => {
        const assertAskable = (): void => {
          if (out(model) || (!ownWords && now() - (gateMissedAt.get(gate!) ?? Number.NEGATIVE_INFINITY) < STATE_ANSWER_MAX_AGE_MS)) throw notSent(providerRef);
        };
        assertAskable();
        if (ownWords) {
          if (await couldCloseTheGate()) throw notSent(providerRef);
        } else {
          const state = await stateNow();
          if (state !== null && !gateTakesCalls(gate!, state)) throw notSent(providerRef);
        }
        assertAskable();
        try {
          return await send(request);
        } catch (error) {
          if (providerCallGateUnsent(error)) missedHere.add(model);
          throw error;
        }
      };
      const byTheLastLeft = async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        await resends.get(model);
        if (unreached(model) || await couldCloseTheGate()) throw notSent(providerRef);
        return send(request).catch(async (error: unknown) => {
          if (!providerCallGateUnsent(error)) throw error;
          const underWay = resends.get(model);
          if (underWay !== undefined) {
            await underWay;
            if (unreached(model)) throw error;
            return send(request);
          }
          let ended = (): void => undefined;
          resends.set(model, new Promise<void>((resolve) => { ended = resolve; }));
          try {
            await sleep(RESEND_AFTER_MS);
            if (await couldCloseTheGate()) throw error;
            return await send(request);
          } finally {
            resends.delete(model);
            ended();
          }
        });
      };
      return Object.freeze({ call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const check = checkOf(request);
        if (check === null || gate === null) return send(request);
        const over = await turns.take(gate);
        const once = Object.freeze({ ...request, undeliveredOnce: true as const });
        try {
          const writersModel = subjectOf(check.writerRef).model;
          const ownWords = model === writersModel;
          const last = ownWords ? check.writerIsLast || ![...models].some((other) => other !== model && !out(other)) : out(writersModel);
          return await (last ? byTheLastLeft(once) : withSomebodyBehind(once, ownWords));
        } finally {
          over();
        }
      } });
    };
    const inTurn = (providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
      call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const { gate } = subjectOf(providerRef);
        if (gate !== null && checkOf(request) !== null) await turns.free(gate);
        return provider.call(request);
      }
    });
    return Object.freeze({ passedOver, guarded, inTurn });
  };
  return Object.freeze({ ofDebate, undelivered: (providerRef: string) => { missed(subjectOf(providerRef).gate); } });
}
