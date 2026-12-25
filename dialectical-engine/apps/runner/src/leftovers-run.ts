import { randomBytes as cryptoRandomBytes } from "node:crypto";
import type { QuestionLanguage } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult } from "@debateai/providers";
import { LEFTOVER_SEALED_CONTRACTS, type EndGameCall } from "@debateai/story";
import type { EndGameLeftovers } from "./end-game.js";
import { ENGINE_SEALED_CONTRACT_IDS, engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes } from "./investigation-close.js";
import { investigationReportGuard } from "./investigation-dossier.js";
import { argueLeftovers, leftoverLanguageCheckFor, leftoverSharedOf, leftoverSpareBytes, leftoversOnRecord } from "./leftovers.js";
import { END_GAME_CONTRACT, waiveOpenAt, type ReplayBook } from "./run-replay.js";
import type { ShapePlan } from "./shape-plan.js";

/**
 * The step that argues what a debate left over (./leftovers.ts), as ONE RUN of the debate holds it: its members, its record, its gateway and its
 * instructions. Only a debate's first run is ever handed it (./index.ts): the answer after a dig is written from a notebook that may hold what a
 * visitor wrote, and nothing of that is sent.
 */

/** Its calls' own subject: they have a record of their own, so one asked anew never touches a paid answer. */
export const LEFTOVERS_SUBJECT = "leftovers";

/**
 * The places a run really has: a round's points for every paid round its plan does not argue. None when it argues them all after all, because an
 * earlier copy had begun them (`buildKeptShapePlan`).
 */
export const leftoverPlacesArgued = (paid: Readonly<{ roundsPerPoint: number; pointsPerDebate: number }>,
  plan: Readonly<{ scrutiny: Pick<ShapePlan["scrutiny"], "roundsPerNode"> }>): number =>
  (paid.roundsPerPoint - plan.scrutiny.roundsPerNode) * paid.pointsPerDebate;

export type LeftoversOfRun = Readonly<{
  runId: string;
  question: Readonly<{ line: string; language: QuestionLanguage | null | undefined }>;
  /** What the person said the answer should give them. */
  wanted: string;
  places: number;
  /** The debate's AIs in its panel's order. */
  members: readonly Readonly<{ providerRef: string; maker: string }>[];
  oneCompany: boolean;
  /** The model behind a provider ref. */
  modelOf: (ref: string) => string;
  /** The main answer's record, asked only whether a writing has begun. */
  mainAnswerBook: Pick<ReplayBook, "answeredBy">;
  /** Reads the step's own record. Read twice: what is on it is asked before the first call, which uses a book up. */
  readBook: () => Promise<ReplayBook>;
  /** Sends one of its calls, over that record: the runner's own way (./index.ts), under the debate's lease, its queue and its stops. */
  senderOver: (book: ReplayBook) => (request: ProviderCallRequest) => Promise<ProviderCallResult>;
  structureReplay: boolean;
  waiveCalls: (runId: string, attemptIds: readonly string[]) => Promise<void>;
  bound: ProviderCallRequest["bound"];
}> & Pick<EndGameCall, "endsCopy" | "log">;

/**
 * The step, or none: an instruction that is not in the engine's seal is never sent to an AI, so without both of them there is no step.
 */
export function leftoversStepOf(run: LeftoversOfRun, sealed: readonly string[] = ENGINE_SEALED_CONTRACT_IDS): EndGameLeftovers | undefined {
  if (!LEFTOVER_SEALED_CONTRACTS.every((contract) => sealed.includes(contract.contractId))) return undefined;
  let own: ReplayBook | null = null;
  return Object.freeze({
    places: run.places,
    spareBytes: leftoverSpareBytes,
    // One whose contract cannot be read counts: arguing anew beside a paid answer would throw that answer away.
    writingBegan: () => run.mainAnswerBook.answeredBy((callSiteKey, contractId) => callSiteKey.startsWith("COMPOSER:SYNTHESIZER:")
      && (contractId === null || END_GAME_CONTRACT.test(contractId))).length > 0,
    argue: async ({ notebook, places, onRecordOnly, exampleTextOf, closing }) => {
      const asked = await run.readBook();
      // No place and nothing on record: nothing to ask and nothing to read back.
      if (places === 0 && asked.pending === 0) {
        own = asked;
        return new Map();
      }
      const book = await run.readBook();
      own = book;
      const send = run.senderOver(book);
      const step = { notebook, exampleTextOf, shared: leftoverSharedOf(run.question.line, run.wanted), call: Object.freeze({
        runId: run.runId, subjectItemId: LEFTOVERS_SUBJECT, contractHash: engineContractHash(), closing, send: (_to: unknown, request: ProviderCallRequest) => send(request),
        guard: investigationReportGuard, languageCheck: leftoverLanguageCheckFor(run.question.line, run.question.language),
        randomBytes: closingRandomBytes(cryptoRandomBytes(32)), bound: run.bound, endsCopy: run.endsCopy, log: run.log
      }) };
      const members = run.members.map((member) => Object.freeze({ ...member, provider: Object.freeze({ call: send }) }));
      const held = await leftoversOnRecord({ ...step, members, oneCompany: run.oneCompany, modelOf: run.modelOf, book: asked, structureReplay: run.structureReplay });
      return await argueLeftovers({ ...step, ...held, places, onRecordOnly });
    },
    waiveRest: async () => {
      if (own !== null) await waiveOpenAt(own, { runId: run.runId, subjectItemId: LEFTOVERS_SUBJECT }, (place) => place.startsWith("LEFTOVER:"), run.waiveCalls);
    }
  });
}
