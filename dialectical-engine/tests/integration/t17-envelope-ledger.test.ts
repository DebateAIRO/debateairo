import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { createInitialBatteryRows, WorkItemRepository } from "@debateai/battery";
import { RunRepository, migrate, type Pool } from "@debateai/db";
import { CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY } from "@debateai/register";
import { SERVE_LEG, computeStructuralCeilingBasis } from "@debateai/register";
import {
  createPostgresProviderGateway,
  WalkingSkeletonRunner,
  type WalkingSkeletonSettings
} from "@debateai/runner";
import { runnerPoolOrSuperuser } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { requestedReviewEdges, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { argumentLanguageDirective } from "@debateai/kernel";
import { COMPARING_JUDGE_CONTRACT_ID, POINT_INVESTIGATION_CONTRACT_ID } from "@debateai/judgement";
import { NEW_GRADING_RUNNER, newGradingReceipt } from "../support/newGradingSettings.js";
import { comparingJudgeLettersShown, stubComparingJudgeVote, stubPointInvestigation } from "../support/preview-gate-stubs.js";

/**
 * T17 · the DoD's maximum-path LEDGER-COUNT test (codex r1 B1).
 *
 * The unit test in `tests/unit/t17-envelope.test.ts` enumerates call sites in
 * memory and compares that sum to the closed form — it proves the formula
 * against a second model of the same topology, never against a run. This file
 * closes that gap: it drives a real M=2 debate to completion through controlled
 * providers, then reads the OBSERVED attempt count out of `ledger.ledger_entry`
 * and asserts the recomputed ceiling covers it — panel attempts included,
 * counted from the same ledger by their own `PANEL:` call-site namespace.
 *
 * MAXIMUM PATH, and every reachable namespace is in it. Each site is driven to
 * the LAST provider attempt it is allowed and succeeds there:
 *
 *   author + reviewer (cooldown-wrapped judge sites): 4 attempts each.
 *     `withCooldownRetry` runs two sequences, but the gateway counts attempts
 *     CUMULATIVELY per call-site key and passes `remaining = maxAttempts -
 *     consumed` (apps/runner/src/index.ts:3565-3577), so the two sequences
 *     share ONE allowance: judgeMaxAttempts (3) + finalRetry (1). An earlier
 *     draft modelled this site at 7 and THIS TEST measured 4, refuting it.
 *   panel: 3 attempts each — one sequence, judgeMaxAttempts, no cooldown wrap.
 *   serve: 3 attempts at EVERY reachable site. Round 1's conformance is driven
 *     to a valid-but-false verdict so the recompose loop runs a SECOND round,
 *     which then passes. That is what makes this the maximum rather than a
 *     bracketing run: an earlier draft gave the serve organs a zero failure
 *     budget and always answered `conforms: true`, so one composition round ran
 *     and four serve calls answered first time (92 attempts total). 92 sits
 *     above the old ceiling and below the new one — it proves the old ceiling
 *     would have refused a lawful run, which stands — but it is NOT a maximum
 *     and is not quoted as one.
 *
 * The serve topology this run MEASURES is the second correction: the chain
 * (packages/serve/src/index.ts:505-580) calls composer + conformance inside the
 * recompose loop and post-compose R9 ONCE AFTER it, so the maximum is
 * 2 composers + 4 conformance + 1 R9 = SEVEN sites — not the eight that
 * `maxRecompose * ENGINE_FIXED_ORGANS_PER_COMPOSITION` bills by multiplying a
 * per-run organ across rounds.
 *
 * The debate is graded the new way (the receipt's length and engine members,
 * the runner's engine seal): after the arguing, each comparing judge is driven
 * to its last allowed attempt too, and every point the reviewers could not
 * assess is a candidate for an investigation. With two makers no maker is free
 * to investigate (it must be neither the point's writer nor its reviewer), so
 * the two investigation sites the receipt bills are never called: that is the
 * only part of the ceiling the maximum path leaves unspent.
 */

let database: TestDatabase;
/** Upload check Task 7 (R21): the runner's own pool, its production login in login mode (rls-logins.ts). */
let runnerPool: Pool;

const batteryRows = createInitialBatteryRows({ settlementWatchHandle: "settlement-watch:t17" });

/** The ruled bounds this run is driven under. Mirrored into the ceiling below. */
const JUDGE_MAX_ATTEMPTS = 3;
const ORGAN_MAX_ATTEMPTS = 3;
const FINAL_RETRY_ATTEMPTS = 1;
/** Cumulative per call-site key: sequence 2 gets only the final retry. */
const ATTEMPTS_PER_COOLDOWN_SITE = JUDGE_MAX_ATTEMPTS + FINAL_RETRY_ATTEMPTS;
/** A panel member call is one sequence, not cooldown-wrapped. */
const ATTEMPTS_PER_PANEL_SITE = JUDGE_MAX_ATTEMPTS;
/**
 * The new grading's own calls (each comparing judge, each investigation) are billed at the panel member's allowance:
 * one sequence each, as the receipt counts them (`engine.sites`).
 */
const ATTEMPTS_PER_ENGINE_SITE = ATTEMPTS_PER_PANEL_SITE;
/** Serve organs are not cooldown-wrapped either: one sequence, organ bound. */
const ATTEMPTS_PER_SERVE_SITE = ORGAN_MAX_ATTEMPTS;
/**
 * T9's loop bound for this fixture. It is the SAME value the fixture seals into
 * `synthesisRolePolicy.evaluatorLoopMaxRounds` below — one constant, so the
 * double that drives the loop and the register row that bounds it cannot drift
 * apart and quietly stop exercising the maximum.
 */
const EVALUATOR_LOOP_MAX_ROUNDS = 3;
/** One SYNTHESIZER site and one EVALUATOR site per round, at the bound. */
const SYNTHESIS_ROLE_SITES = 2 * EVALUATOR_LOOP_MAX_ROUNDS;
/**
 * F-T17T9-3: the serve leg FOLLOWS the sealed row — `SERVE_LEG.sites` applied to
 * the row's own loop bound, never a literal typed to match the ledger. It was
 * `2 + 2*2 + 1` = the retired chain's SEVEN composition organs; T9 wires none of
 * them. The identity `SERVE_SITES === SYNTHESIS_ROLE_SITES` is asserted below:
 * the ROW's rule and the INDEPENDENTLY enumerated role sites must agree, and
 * they are computed from different places so that agreement is evidence.
 */
const SERVE_SITES = SERVE_LEG.sites({
  synthesizerMaxRounds: EVALUATOR_LOOP_MAX_ROUNDS,
  evaluatorMaxRounds: EVALUATOR_LOOP_MAX_ROUNDS
});

/** M=2, depth=1: 2 roots + 4 expansion children + 2 cross-root exchange nodes. */
const MATERIALIZED_NODES = 8;
const PANEL_SIZE = 2;

function judgementDouble(statement: string, fidelity = 0.72): string {
  return JSON.stringify({
    statement,
    way_of_knowing: "REASONING",
    locator: null,
    restatement_text: statement,
    restatement_status: "PASS",
    value_laden: false,
    claim_type: "unknown",
    steelman: { summary: statement, fidelity },
    critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: 0.72, relevance: 0.72 },
    context: { fit: 0.72, ambiguityFlags: [] },
    fallacy: { severity: 0.28, fatalFlags: [] }
  });
}

/**
 * The EVALUATOR's own round, COUNTED per server rather than read off the wire.
 *
 * codex r1 BLOCKING: the first version of this double returned `satisfied: true`
 * for EVERY evaluator input, so `runSynthesisLoop` broke out of its `for` after
 * round 1 and this "maximum path" test measured a ONE-ROUND run — two role sites
 * where the sealed bound allows six. A fixture that cannot reach the maximum
 * cannot be evidence about the maximum. That property is what this helper
 * exists to hold, and it still holds.
 *
 * W9 / V-MINIMUM-PAYLOAD (2026-09-03) is why it no longer PARSES the round:
 * `round` is withheld from every model-facing payload, because a configured
 * `evaluatorLoopMaxRounds` turns "round 3" into "this is your last attempt" and
 * changes the decision the evaluator faces. The previous version read
 * `.round` out of the last message and THREW when it was absent
 * (`T17_EVALUATOR_ROUND_UNREADABLE`), which killed the handler, killed the
 * socket, burned every attempt and surfaced as `TRANSPORT_DEATH` on the serve
 * leg — a double reading a field the product had stopped sending.
 *
 * Counting, not parsing, is the house pattern in this very file:
 * `conformanceVerdict` already derives round 1 vs round 2 from the ORDER of its
 * content responses. This counter is scoped to the evaluator limb of one server
 * rather than to a packet hash, precisely because the projection makes two
 * consecutive evaluator packets byte-identical — so the ordinal has to come from
 * the sequence, which is the only place it still exists.
 */
function evaluatorRoundCounter(): () => number {
  let responses = 0;
  return () => {
    responses += 1;
    return responses;
  };
}

/**
 * Rounds below the bound are REJECTED, the last round is accepted, so the loop
 * runs to `EVALUATOR_LOOP_MAX_ROUNDS` and the run still serves an answer.
 *
 * `assertEvaluatorVerdict` (packages/serve) requires `satisfied` to agree with
 * its own criteria and requires a non-empty objection when it is false, so the
 * rejecting verdict carries BOTH — a rejection with all-true criteria is refused
 * as incoherent, and one with a null objection is refused as missing.
 */
function evaluatorVerdict(round: number): {
  satisfied: boolean; objection: string | null; criteria: Record<string, boolean>;
} {
  const satisfied = round >= EVALUATOR_LOOP_MAX_ROUNDS;
  return {
    satisfied,
    objection: satisfied ? null : `test-layer: round ${round} overstates the surviving position`,
    criteria: {
      fairness_to_losers: true,
      statement_label_agreement: true,
      no_overstatement: satisfied,
      restatement: true,
      citation_tracing: true
    }
  };
}

const PANEL_ASSESSMENT = JSON.stringify({
  steelman: { summary: "Panel member assessment.", fidelity: 0 },
  critic: { summary: "Panel member counter.", counterargumentStrength: 1, basis: "PLAUSIBLE_COUNTER" },
  evidence: { quality: 0, relevance: 0 },
  context: { fit: 0, ambiguityFlags: [] },
  fallacy: { severity: 1, fatalFlags: [] }
});

const COMPOSITION = JSON.stringify({ segments: [
  { segment_id: "segment:verdict", text: "The judged position survives.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
  { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
] });

type RequestKind = "PANEL" | "REVIEW" | "JUDGE" | "CONFORMANCE" | "R9" | "COMPOSE" | "EVALUATOR" | "VERDICT" | "INVESTIGATE";

/**
 * S-LANG (as `tests/integration/database.test.ts` does): every packet's
 * instruction now ends with the argument-language directive, which NAMES the
 * machine-consumed identifiers it protects (`fatalFlags[].type`,
 * `served_number_refs`, …). Those bare identifiers are exactly what `classify`
 * keys on, so the directive — whatever language it names — is removed from the
 * body before any branch reads it, and the discriminators keep measuring the
 * CONTRACT, never the directive. The directive has no character JSON escapes,
 * so it appears in the raw body byte-for-byte.
 */
const ARGUMENT_LANGUAGE_DIRECTIVE_PATTERN = new RegExp(
  argumentLanguageDirective("\u0000")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // Reply language (2026-10-12): a named language is followed by ", the language of the question"; the fallback is not.
    .replace("\u0000, the language of the question", "[^.]+?"),
  "gu"
);

/**
 * Reply language (#154): the scripted replies are English, checked against the question's language. A UUID's hex
 * letters made about 1 label in 6 read as Portuguese (lone "e", "a"), so the replies were refused at random; a
 * label's fresh part is digits only, so the label always reads as no named language ("und", Latin script).
 */
const digitsOnlyId = (): string => randomUUID().replace(/[a-f]/gu, (hex) => String(hex.charCodeAt(0) - 87));

function classify(rawBody: string): RequestKind {
  // The new grading's two calls are named by their contract: the comparing judges, and the investigation of a point the
  // reviewers could not assess.
  const contractId = readFramedMaterial(wirePacket(rawBody)).contractId;
  if (contractId === COMPARING_JUDGE_CONTRACT_ID) return "VERDICT";
  if (contractId === POINT_INVESTIGATION_CONTRACT_ID) return "INVESTIGATE";
  const body = rawBody.replace(ARGUMENT_LANGUAGE_DIRECTIVE_PATTERN, "");
  // W7 / V-BLIND-CONTEXT: the panel and review keys are STRUCTURAL — keys of the
  // organ's own JSON contract — never prose. The sentences they replaced
  // ("Assess an existing debate node authored by another maker", "Review an
  // existing debate node") are prompt TEXT, and a ruling changed it: the panel
  // branch stopped matching and every panel body fell through to the terminal
  // JUDGE below, silently, while the ledger-derived counts above stayed correct.
  // Measured on the shipped prompts: `edge_bearings` occurs in the review prompt
  // and nowhere else, while every assessment key (`fatalFlags`,
  // `counterargumentStrength`, `steelman`, `ambiguityFlags`) occurs in the JUDGE
  // prompt as well — judge embeds the whole assessment schema — so the panel is
  // the assessment WITHOUT the judge's `restatement_text`. That negative is
  // itself pinned by `tests/unit/t03-judge-panel.test.ts`. Both keys are bare
  // identifiers, so they survive the packet's JSON encoding, which a quoted
  // fragment would not (it arrives as \").
  if (body.includes("fatalFlags") && !body.includes("restatement_text")) return "PANEL";
  if (body.includes("edge_bearings")) return "REVIEW";
  // T9: the EVALUATOR replaced BOTH retired serve-path organs. Its marker is
  // tested BEFORE "restatement_text" because the evaluator's criteria list
  // names `restatement`, and before the COMPOSE marker for the same reason —
  // a later branch would swallow it and answer with a judgement, which is what
  // this double did when the synthesis loop first reached it.
  if (body.includes("fairness_to_losers")) return "EVALUATOR";
  if (body.includes("restatement_text")) return "JUDGE";
  if (body.includes("conforms,findings")) return "CONFORMANCE";
  if (body.includes("{pass}")) return "R9";
  if (body.includes("served_number_refs")) return "COMPOSE";
  return "JUDGE";
}

/**
 * SYNC3-C — WHICH SITE a request belongs to: the packet's framed material (its
 * prompt contract and every field, a repair turn's included), read through the
 * door's own reader, and NOT the raw body.
 *
 * The raw body stopped being a site identity when V-11's frame landed:
 * `buildFramedPrompt` mints a fresh random fence and canary on every build, by
 * design, and a cooldown-wrapped judge site builds its packet again for the
 * final-retry sequence. Keyed by the body, the site's fourth attempt arrived as
 * a NEW packet with a zero failure count, so the double never answered it: the
 * primary author site failed 4 of 4 (packet attempts [1,3], never [4]) and the
 * run died MAKER_POSITION_UNAVAILABLE before a panel or review call was made.
 * The material is what the old body key meant. Only the per-build tokens drop out.
 */
function siteIdentity(body: string): string {
  return JSON.stringify(readFramedMaterial(wirePacket(body)));
}

/**
 * L4-F10 (SYNC3-C, as SYNC3-B did in database.test.ts): the model the request
 * asks for. The gateway sends its target's PIN as `model`; an answer asserting
 * any other model is the vendor's failure (the same model under a stamped name aside). This
 * double asserted "test-layer/model" to targets pinned to
 * test-layer/primary-model and test-layer/secondary-model, which only a gateway
 * without the check accepted. A body naming no model is answered without one,
 * which the gateway refuses as malformed: the double never guesses a model.
 */
function requestedModel(body: string): string | undefined {
  try {
    const model = (JSON.parse(body) as { readonly model?: unknown }).model;
    return typeof model === "string" ? model : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A provider double that drives EVERY reachable namespace to its maximum.
 *
 * Each site fails to its last allowed attempt and succeeds there: cooldown-
 * wrapped judge sites at 4 (the two sequences share one cumulative allowance),
 * panel sites at 3, and serve sites at 3. Failures are counted PER SITE, keyed
 * by the request packet and reset on that site's success, because a single
 * global counter cannot survive the interleaving. Round 1's conformance also
 * returns a VALID but false verdict so the recompose loop runs a second round
 * — that verdict, not a transport failure, is what makes the serve leg maximal.
 */
async function startMaximumPathProvider(label: string): Promise<{
  readonly endpoint: string;
  counts(): Readonly<Record<RequestKind, number>>;
  /** Per-packet attempt totals, for diagnosing a run that did not take the max path. */
  attempts(): readonly number[];
  stop(): Promise<void>;
}> {
  const counts: Record<RequestKind, number> = {
    PANEL: 0, REVIEW: 0, JUDGE: 0, CONFORMANCE: 0, R9: 0, COMPOSE: 0, EVALUATOR: 0, VERDICT: 0, INVESTIGATE: 0
  };
  /**
   * Failures are counted PER SITE, keyed by the request packet's framed material
   * (`siteIdentity`), and the count RESETS on that site's success. A single
   * global counter cannot survive the interleaving: panel and serve legs land
   * between a judge site's two sequences, and two sites can legitimately send
   * identical packets.
   */
  const failuresByPacket = new Map<string, number>();
  const attemptsByPacket = new Map<string, number>();
  const contentResponsesByPacket = new Map<string, number>();
  /**
   * The recompose loop breaks as soon as every segment conforms, so a maximum
   * path needs round 1 to fail on a real verdict — not on transport. Each
   * segment's FIRST content response is round 1 and returns `conforms: false`;
   * its second is round 2 and passes.
   */
  const conformanceVerdict = (packetKey: string): { conforms: boolean; findings: string[] } => {
    const seen = (contentResponsesByPacket.get(packetKey) ?? 0) + 1;
    contentResponsesByPacket.set(packetKey, seen);
    return seen === 1
      ? { conforms: false, findings: ["test-layer: first composition round is rejected"] }
      : { conforms: true, findings: [] };
  };
  /** W9 / V-MINIMUM-PAYLOAD: the evaluator's round is counted here, not parsed. */
  const nextEvaluatorRound = evaluatorRoundCounter();
  let served = 0;
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const kind = classify(body);
      counts[kind] += 1;
      served += 1;
      // EVERY reachable namespace is driven to its final allowed attempt.
      const failureBudget = kind === "PANEL" || kind === "VERDICT" || kind === "INVESTIGATE" ? ATTEMPTS_PER_ENGINE_SITE - 1
        : kind === "COMPOSE" || kind === "CONFORMANCE" || kind === "R9" || kind === "EVALUATOR"
          ? ATTEMPTS_PER_SERVE_SITE - 1
          : ATTEMPTS_PER_COOLDOWN_SITE - 1;
      const packetKey = `${kind}:${createHash("sha256").update(siteIdentity(body)).digest("hex")}`;
      attemptsByPacket.set(packetKey, (attemptsByPacket.get(packetKey) ?? 0) + 1);
      if (failureBudget > 0) {
        const failures = failuresByPacket.get(packetKey) ?? 0;
        if (failures < failureBudget) {
          failuresByPacket.set(packetKey, failures + 1);
          response.writeHead(503, { "content-type": "application/json" })
            .end(JSON.stringify({ error: "test-layer transport failure" }));
          return;
        }
        failuresByPacket.set(packetKey, 0);
      }
      const content = kind === "VERDICT" ? stubComparingJudgeVote(comparingJudgeLettersShown(body)[0]!)
        : kind === "INVESTIGATE" ? stubPointInvestigation("holds")
        : kind === "PANEL" ? PANEL_ASSESSMENT
        : kind === "REVIEW"
          // T5/S3-1: a review artifact carries one bearing per edge THAT CALL
          // offered, so the policy is expanded against the live request body.
          // A point (it sources an edge) is one the reviewer cannot assess, so the new grading investigates as many
          // points as its cap allows: the investigation sites are reached too. A root is agreed with.
          ? withRequestDerivedBearings(
            JSON.stringify({
              outcome: requestedReviewEdges(body).length > 0 ? "cannot-assess" : "agree",
              reasons: [`${label} review`],
              edge_bearings: { __policy: "cannot-assess" }
            }),
            body
          )
          : kind === "COMPOSE" ? COMPOSITION
            : kind === "CONFORMANCE"
              // Round 1 returns a VALID but false verdict, so the chain
              // recomposes; round 2 passes and the run still completes. Counted
              // per packet, so each segment's first content response is round 1.
              ? JSON.stringify(conformanceVerdict(packetKey))
              : kind === "EVALUATOR" ? JSON.stringify(evaluatorVerdict(nextEvaluatorRound()))
                : kind === "R9" ? JSON.stringify({ pass: true })
                : judgementDouble(`${label} position ${served}`);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        id: `t17-${label}-${served}`,
        model: requestedModel(body),
        choices: [{ message: { content } }]
      }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("T17_PROVIDER_ADDRESS_FAILED");
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    counts: () => Object.freeze({ ...counts }),
    attempts: () => Object.freeze([...attemptsByPacket.values()].sort((a, b) => a - b)),
    async stop() { server.close(); await once(server, "close"); }
  };
}

/**
 * The new grading at the start values for this panel of two makers: two comparing judges (the judges are capped by the
 * makers) and at most two investigations, no answer check (no map opens this debate).
 */
const NEW_GRADING = newGradingReceipt({ makers: PANEL_SIZE });
const VERDICT_SITES = NEW_GRADING.engine.sites.comparingJudges;
const INVESTIGATION_SITES = NEW_GRADING.engine.sites.investigations;
/** Every attempt the receipt bills for the new grading, at its last allowed attempt per site. */
const ENGINE_ATTEMPTS = (VERDICT_SITES + INVESTIGATION_SITES) * ATTEMPTS_PER_ENGINE_SITE;
/**
 * What this debate can really spend on the new grading: the comparing judges only. A point is investigated by a maker
 * that neither wrote it nor reviewed it; with two makers there is none, so every point the reviewers could not assess
 * is skipped, never called, and the two investigation sites the receipt bills stay unspent.
 */
const JUDGING_ATTEMPTS = VERDICT_SITES * ATTEMPTS_PER_ENGINE_SITE;

/** The ceiling this run is admitted under — the same function admission calls. */
const ceilingBasis = computeStructuralCeilingBasis({
  panelSize: PANEL_SIZE,
  depth: 1,
  judgeMaxAttempts: JUDGE_MAX_ATTEMPTS,
  organMaxAttempts: ORGAN_MAX_ATTEMPTS,
  maxRecompose: 2,
  maxCooldownHoldsPerRun: 2,
  finalRetryAttempts: FINAL_RETRY_ATTEMPTS,
  branchingFactor: 2,
  compositionSegmentCap: 2,
  fixedOrgansPerComposition: 4,
  reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3,
  evaluatorMaxRounds: 3,
  maxDepth: 5,
  length: NEW_GRADING.length,
  engine: NEW_GRADING.engine
});

function runnerSettings(): WalkingSkeletonSettings {
  return {
    workerId: "runner:t17", claimMs: 1_204_000, claimMarginMs: 1_000, engine: NEW_GRADING_RUNNER,
    judgeBound: { maxAttempts: JUDGE_MAX_ATTEMPTS, tokenCeiling: 256, deadlineMs: 2_000 },
    providerRef: "provider:test-layer", maker: "test-layer",
    judgeContractHash: "contract:judge:t17", composerContractHash: "contract:composer:t17",
    conformanceContractHash: "contract:conformance:t17",
    propagationContractHash: "contract:propagation:t17", serveContractHash: "contract:serve:t17",
    maxRecompose: 2, factBundleVersion: 1, judgementNumberKind: "base-probability",
    judgementProducer: "judgement:t17", propagationNumberKind: "propagated-probability",
    propagationProducer: "propagation:t17",
    compositionRow: {
      rowKey: CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY, registerVersion: 1, sourceRef: "test-layer:S04",
      value: { kind: "CLAIM_TYPE_COMPOSITION_MAP", entries: {
        unknown: {
          branch: "EVIDENCE_AWARE", clarityDecayPerAmbiguity: 0.1,
          terms: [{ metric: "steelman_fidelity", coefficient: 1 }], caps: [],
          uncertaintyLadder: [{ atMost: 1, label: "TEST_LAYER" }]
        }
      } }
    },
    servePolicy: {
      compositionBudgets: {
        low: { tier: "low", bound: 10_000, registerRowKey: "compositionBundleBudget.low", registerVersion: 1, sourceRef: "test-layer:DR-078" },
        medium: { tier: "medium", bound: 20_000, registerRowKey: "compositionBundleBudget.medium", registerVersion: 1, sourceRef: "test-layer:DR-078" },
        high: { tier: "high", bound: 30_000, registerRowKey: "compositionBundleBudget.high", registerVersion: 1, sourceRef: "test-layer:DR-078" }
      },
      candidateConfidenceBand: "TEST_TOP_BAND",
      bandCeiling: {
        rowKey: "wayOfKnowingCeiling", registerVersion: 1, sourceRef: "test-layer:DR-086",
        value: {
          bandOrder: ["TEST_CAPPED_BAND", "TEST_TOP_BAND"],
          ceilingLabels: ["TEST_DEFAULT_CEILING", "TEST_LOOKED_UP_CEILING", "TEST_EMPTY_BASIS_FLOOR"],
          defaultCeiling: { label: "TEST_DEFAULT_CEILING", ceilingBand: "TEST_TOP_BAND", liftPath: "test-layer:retain-band" },
          cuts: [{
            minimumShares: { LOOKED_UP: 0.5 },
            label: "TEST_LOOKED_UP_CEILING", ceilingBand: "TEST_CAPPED_BAND",
            liftPath: "test-layer:improve-way-of-knowing"
          }],
          // F-T9B-3 / codex r2: every row describes its own floor. The
          // LOOKED_UP cut names the same band but its share trigger cannot
          // fire on an empty basis, so it cannot describe this case.
          emptyBasisFloor: {
            label: "TEST_EMPTY_BASIS_FLOOR", ceilingBand: "TEST_CAPPED_BAND",
            liftPath: "test-layer:gather-any-verified-evidence-to-lift"
          }
        }
      }
    },
    judgementPolicy: {
      selectionRule: {
        kind: "MAXIMIZE_WEIGHTED_TAU", rowKey: "test-layer:selection-rule",
        registerVersion: 1, sourceRef: "test-layer:DR-077"
      },
      earnedWeight: 1, judgeWeightVersion: "test-layer:weight-v1", reducerVersion: "test-layer:reducer-v1"
    },
    panelPolicy: {
      registerVersion: 1, dispersionScale: 1, repeatedFamilyMultiplier: 0.5, disagreementThreshold: 0.25,
      oneStepDown: { TEST_CAPPED_BAND: "TEST_CAPPED_BAND", TEST_TOP_BAND: "TEST_CAPPED_BAND" },
      providerFamilies: [
        { familyRef: "test-layer:family:primary", providerRefs: ["provider:test-layer"] },
        { familyRef: "test-layer:family:secondary", providerRefs: ["provider:test-layer:secondary"] },
        { familyRef: "test-layer:family:third", providerRefs: ["provider:test-layer:third"] }
      ],
      unmappedReason: "PROVIDER_FAMILY_UNMAPPED",
      sourceRefs: {
        dispersionScale: "test-layer:J1", repeatedFamilyMultiplier: "test-layer:J1",
        disagreementThreshold: "test-layer:J1", downgradeBands: "test-layer:J1",
        providerFamilyMap: "test-layer:J1"
      }
    },
    // T17B MERGE REPAIR (integration 19bbb4c4 brought T7 in). T7 added a
    // multi-maker guard beside panelPolicy's: a run that expands needs the
    // sealed adaptive-stopping rows or `execute` throws
    // ADAPTIVE_STOPPING_UNRESOLVED before a single model call. This fixture is
    // multi-maker (a `critique` provider is configured), so it needs them.
    //
    // PROVISIONING ONLY, and δ/ε carry the landed lane's own non-truncating
    // values — the identical block in tests/integration/database.test.ts states
    // that 0/0 is set WIDE OF the fixtures' arithmetic so no existing fixture's
    // expansion is truncated. That claim is not taken on trust here: the
    // maximum-path assertions below still require the full six-site synthesis
    // loop, three rounds, and exactly 106 observed attempts, so a δ/ε that
    // truncated this run's expansion would fail this file rather than pass it.
    stoppingPolicy: {
      registerVersion: 1,
      delta: 0,
      epsilon: 0,
      sourceRefs: {
        globalStopDelta: "test-layer:T7",
        branchFreezeEpsilon: "test-layer:T7"
      }
    },
    verdictLabelPolicy: {
      registerVersion: 1, gamma: 0.05, highCut: 0.7, lowCut: 0.35, disagreementThreshold: 0.25,
      sourceRefs: {
        verdictMarginGamma: "test-layer:goal-v4:80-96", verdictHighCut: "test-layer:goal-v4:80-96",
        verdictLowCut: "test-layer:goal-v4:80-96", disagreementThreshold: "test-layer:J1",
        disagreementQuantity: "test-layer:goal-v4:80-96"
      }
    },
    scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
    // T9 x board F33, the SAME class as the stoppingPolicy repair directly
    // above: a family sealed by one lane, consumed by the runner, and absent
    // from a settings object another lane built. Every served statement now
    // comes out of the synthesizer/evaluator loop, so this fixture cannot even
    // claim its work item without the sealed rows.
    //
    // PROVISIONING ONLY. Both refs name THIS fixture's PRIMARY configured
    // provider, exactly as the sibling helper in
    // tests/integration/database.test.ts seals them: identical refs stay lawful
    // (goal 84-85) and are the case T16's identical-refs warning describes. The
    // fixture's own subject assertions — the observed ledger attempts, the
    // serve-site count and the envelope terminal — are unchanged, and they are
    // what would fail if this provisioning altered the run's shape.
    synthesisRolePolicy: {
      registerVersion: 1,
      synthesizerRoleRef: "provider:test-layer",
      evaluatorRoleRef: "provider:test-layer",
      evaluatorLoopMaxRounds: EVALUATOR_LOOP_MAX_ROUNDS,
      identicalRoleRefs: true,
      // The synthesis legs spend their OWN sealed bounds. Held at
      // ORGAN_MAX_ATTEMPTS — the answer leg's attempts the ceiling above is
      // computed with — so the sealed 106 ceiling is proved, not merely
      // assumed, against the attempts these two roles really spend.
      synthesizerBound: { maxAttempts: ORGAN_MAX_ATTEMPTS, tokenCeiling: 256, deadlineMs: 2_000 },
      evaluatorBound: { maxAttempts: ORGAN_MAX_ATTEMPTS, tokenCeiling: 256, deadlineMs: 2_000 },
      sourceRefs: {
        synthesizerRoleRef: "test-layer:J8",
        evaluatorRoleRef: "test-layer:J8",
        evaluatorLoopMaxRounds: "test-layer:goal-v4:80-96"
      }
    },
    // Fixture provisioning only: run completion refuses to manufacture results
    // for outstanding WAIT rows, so the terminal evaluator is supplied exactly
    // as the sibling integration fixtures supply it.
    resolveTerminalActivations: async ({ waitingRows }) => waitingRows.map((batteryRowId) => ({
      batteryRowId,
      state: "INACTIVE" as const,
      predicateInputs: {
        kind: "PRESENT" as const,
        values: { fixture: "T17", predicateResult: false, terminalEvaluation: true }
      },
      skipEvidence: {
        kind: "PRESENT" as const,
        evidenceType: "TEST_LAYER_TERMINAL_PREDICATE_RESULT",
        result: "FALSE_AT_COMPLETION"
      }
    }))
  };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runnerPool = await runnerPoolOrSuperuser(database);
}, 240_000);

afterAll(async () => {
  await database?.stop();
});

describe("T17 · the recomputed ceiling covers a maximum-path run's OBSERVED ledger attempts", () => {
  it("covers the attempt count read from the run's own ledger, panel attempts included", async () => {
    const primary = await startMaximumPathProvider("primary");
    const secondary = await startMaximumPathProvider("secondary");
    try {
      const question = `t17-envelope-max-path-${digitsOnlyId()}`;
      const runRepository = new RunRepository(database.pool);
      const runId = await runRepository.startRun({
        questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`, callerScope: "ASKER",
        asOf: new Date("2026-09-02T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual",
        tierSource: "ASKER", tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low", depthParams: { depth: 1 },
        discoveredPanel: fixtureDiscoveredPanel(PANEL_SIZE), strangerSampleRate: 1,
        // THE POINT: the run head is pinned with the basis the recomputed
        // formula mints, so the ledger below is measured against the ceiling
        // this lane produces — not a fixture number chosen to fit.
        envelopeBasis: ceilingBasis,
        registerVersion: 1, batteryVersion: "s00", batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `t17:${runId}`
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "test-layer"
      }), {
        ...runnerSettings(),
        runDeathPolicy: { cooldownMs: 1, finalRetryAttempts: FINAL_RETRY_ATTEMPTS, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidate) => runRepository.countCooldownHolds(candidate),
          record: (event) => runRepository.recordRunLifecycleEvent({
            runId: event.runId, kind: event.kind,
            value: {
              state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
              hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
              transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
            }
          }),
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        }
      });

      let result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>>;
      try {
        result = await runner.executeWorkItem(workItemId);
      } catch (error) {
        const diag = await database.pool.query<{ call_site_key: string; attempts: string; outcomes: string }>(
          `SELECT call_site_key, count(*)::text AS attempts,
                  string_agg(DISTINCT outcome, ',') AS outcomes
           FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'
           GROUP BY call_site_key ORDER BY call_site_key`,
          [runId]
        );
        console.error("T17 DIAG ledger:", JSON.stringify(diag.rows));
        console.error("T17 DIAG primary packet attempts:", JSON.stringify(primary.attempts()));
        console.error("T17 DIAG primary counts:", JSON.stringify(primary.counts()));
        console.error("T17 DIAG secondary counts:", JSON.stringify(secondary.counts()));
        throw error;
      }
      expect(result.kind).toBe("COMPLETED");

      // ---- everything below is read from THE SAME LEDGER -------------------
      const ledger = await database.pool.query<{
        total: string; panel: string; distinct_panel_sites: string;
      }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE call_site_key LIKE 'PANEL:%')::text AS panel,
                count(DISTINCT call_site_key) FILTER (WHERE call_site_key LIKE 'PANEL:%')::text
                  AS distinct_panel_sites
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL'`,
        [runId]
      );
      const observed = Number(ledger.rows[0]!.total);
      const panelAttempts = Number(ledger.rows[0]!.panel);
      const panelSites = Number(ledger.rows[0]!.distinct_panel_sites);
      const ceiling = ceilingBasis.max_model_attempts;

      // (1) PANEL ATTEMPTS ARE IN THIS COUNT. The panel leg has its own
      //     call-site namespace, so it is counted, not assumed: one call per
      //     non-author member at every materialized node.
      expect({ panelSites, panelAttempts }).toEqual({
        panelSites: (PANEL_SIZE - 1) * MATERIALIZED_NODES,
        panelAttempts: (PANEL_SIZE - 1) * MATERIALIZED_NODES * ATTEMPTS_PER_PANEL_SITE
      });

      // (1b) W7 / V-BLIND-CONTEXT: the count above is read from the CALL-SITE
      //      NAMESPACE, which the runner stamps whether or not this double
      //      understood the request — so it stayed green while `classify` sent
      //      every panel body to JUDGE and every member failed on the wrong
      //      schema. The attempt arithmetic is identical either way (three
      //      attempts per site, failing or succeeding), so nothing else in this
      //      file could see it. This row reads the DOUBLE's own classification.
      const classifiedPanel = primary.counts().PANEL + secondary.counts().PANEL;
      expect({ panelClassifiedByDouble: classifiedPanel, ledgerPanelAttempts: panelAttempts })
        .toEqual({ panelClassifiedByDouble: panelAttempts, ledgerPanelAttempts: panelAttempts });

      // (2) The run really did take the maximum path: every cooldown-wrapped
      //     judge site spent BOTH sequences. Read off the ledger by call site.
      const perSite = await database.pool.query<{ call_site_key: string; attempts: string }>(
        `SELECT call_site_key, count(*)::text AS attempts
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE 'JUDGE:%'
         GROUP BY call_site_key ORDER BY call_site_key`,
        [runId]
      );
      expect(perSite.rows.length).toBeGreaterThan(0);
      expect(perSite.rows.every((row) => Number(row.attempts) === ATTEMPTS_PER_COOLDOWN_SITE)).toBe(true);

      // (2a) THE SYNTHESIS LOOP REACHED ITS SEALED BOUND — codex r1 BLOCKING.
      //      This runs BEFORE the serve-topology assertion below because it is
      //      the precondition for calling any of this a maximum path: if the
      //      evaluator accepts early, every cost number underneath is a
      //      one-round number wearing a maximum's label. Measured off the same
      //      ledger, by the role call-site keys `synthesisCallSiteKey` emits.
      const roleSites = await database.pool.query<{ call_site_key: string; attempts: string }>(
        `SELECT call_site_key, count(*)::text AS attempts
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL'
           AND (call_site_key LIKE 'COMPOSER:SYNTHESIZER:%'
                OR call_site_key LIKE 'POST_COMPOSE_R9:EVALUATOR:%')
         GROUP BY call_site_key ORDER BY call_site_key`,
        [runId]
      );
      const roleAttempts = roleSites.rows.reduce((total, row) => total + Number(row.attempts), 0);
      // Retained in the record so the maximum-path claim is read off the run
      // rather than argued: T17T9 r1 measured 2 sites / 94 total here, which is
      // the one-round path, not the maximum.
      console.info("T17 MEASURED role sites:", JSON.stringify(roleSites.rows.map(
        (row) => `${row.call_site_key}=${row.attempts}`
      )), "| role attempts:", roleAttempts, "| ledger total:", observed);
      expect(roleSites.rows).toHaveLength(SYNTHESIS_ROLE_SITES);
      expect(roleAttempts).toBe(SYNTHESIS_ROLE_SITES * ATTEMPTS_PER_SERVE_SITE);
      // Every round is present and each spent its full organ allowance: the
      // synthesizer opens INITIAL then RETRIES to the bound, the evaluator
      // answers each round, and none of the six sites stopped early.
      expect(roleSites.rows.map((row) => `${row.call_site_key}=${row.attempts}`)).toEqual([
        "COMPOSER:SYNTHESIZER:INITIAL:1=3",
        "COMPOSER:SYNTHESIZER:RETRY:2=3",
        "COMPOSER:SYNTHESIZER:RETRY:3=3",
        "POST_COMPOSE_R9:EVALUATOR:1=3",
        "POST_COMPOSE_R9:EVALUATOR:2=3",
        "POST_COMPOSE_R9:EVALUATOR:3=3"
      ]);
      // The post-T9 maximum this run actually spends, and — since V ruled the
      // true number sealed (2026-09-05) — the ceiling too. Nothing here is
      // padded: block (3) pins the ceiling to this same measured total.
      expect(observed).toBe(PRE_SERVE_ATTEMPTS + JUDGING_ATTEMPTS + SYNTHESIS_ROLE_SITES * ATTEMPTS_PER_SERVE_SITE);
      expect(observed).toBe(112);

      // (2c) THE NEW GRADING'S SITES, MEASURED from the same ledger: every comparing judge spent its whole allowance,
      //      and no point was investigated. The reviewers could not assess any point, so each one was a candidate, and
      //      each was skipped (or capped) for want of a third maker: recorded, never called.
      const engineSites = await database.pool.query<{ call_site_key: string; attempts: string }>(
        `SELECT call_site_key, count(*)::text AS attempts
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE 'VERDICT:%'
         GROUP BY call_site_key ORDER BY call_site_key`,
        [runId]
      );
      expect(engineSites.rows.map((row) => `${row.call_site_key}=${row.attempts}`)).toEqual(
        Array.from({ length: VERDICT_SITES }, (_unused, index) => `VERDICT:judge:${String(index + 1)}=${String(ATTEMPTS_PER_ENGINE_SITE)}`));
      expect({ verdict: primary.counts().VERDICT + secondary.counts().VERDICT, investigate: primary.counts().INVESTIGATE + secondary.counts().INVESTIGATE })
        .toEqual({ verdict: JUDGING_ATTEMPTS, investigate: 0 });
      const investigations = await database.pool.query<{ result: string; called: boolean }>(
        `SELECT result, raw_artifact_ref IS NOT NULL AS called FROM ledger.point_investigation WHERE run_id=$1 ORDER BY investigation_order`,
        [runId]
      );
      expect(investigations.rows.length).toBeGreaterThan(0);
      for (const row of investigations.rows) {
        expect(["INVESTIGATION_SKIPPED", "INVESTIGATION_CAPPED"]).toContain(row.result);
        expect(row.called).toBe(false);
      }

      // (2b) THE SERVE NAMESPACE, MEASURED from the same ledger. T9 kept the
      //      SLOT prefixes — `COMPOSER:` feeds `composer_calls` and
      //      `POST_COMPOSE_R9:` feeds `r9_calls` in migrations/0049, which
      //      battery-row predicates read — and named the ROLE inside them. So
      //      the namespace query must return EXACTLY the role sites of (2a):
      //      every serve site is a role site, and not one bare composition-organ
      //      key (`COMPOSER:1`, `CONFORMANCE:1:0`, `POST_COMPOSE_R9:2`) exists.
      //      That is the assertion the pre-T9 seven-key list became: it used to
      //      expect the retired chain, which is what made it RED (F-T17T9-3).
      const serve = await database.pool.query<{ call_site_key: string; attempts: string }>(
        `SELECT call_site_key, count(*)::text AS attempts
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL'
           AND (call_site_key LIKE 'COMPOSER:%' OR call_site_key LIKE 'CONFORMANCE:%'
                OR call_site_key LIKE 'POST_COMPOSE_R9:%')
         GROUP BY call_site_key ORDER BY call_site_key`,
        [runId]
      );
      expect(serve.rows.map((row) => `${row.call_site_key}=${row.attempts}`))
        .toEqual(roleSites.rows.map((row) => `${row.call_site_key}=${row.attempts}`));
      expect(serve.rows.every((row) => /:(?:SYNTHESIZER|EVALUATOR):/.test(row.call_site_key))).toBe(true);
      // THE ROW AND THE LEDGER AGREE. `SERVE_SITES` is the sealed row's rule;
      // `SYNTHESIS_ROLE_SITES` is this fixture's own enumeration of roles x
      // rounds. They are computed from different sources, so their agreement is
      // evidence rather than a restatement — and the ledger matches both.
      expect(SERVE_SITES).toBe(SYNTHESIS_ROLE_SITES);
      expect(serve.rows).toHaveLength(SERVE_SITES);
      // The receipt's own serve leg agrees with what the run opened, and names
      // the chain that ships. A basis still reporting COMPOSITION would be a
      // basis minted against the retired chain.
      expect(ceilingBasis.serve_leg).toEqual({
        synthesis_loop_sites: SERVE_SITES,
        selected: SERVE_LEG.chain
      });

      // (3) THE DoD: the recomputed ceiling COVERS the observed attempt count.
      //     The total is pinned EXACTLY, not merely compared — a comparison any
      //     state satisfies is not evidence (D27 ADDENDUM).
      expect(observed).toBe(8 * ATTEMPTS_PER_COOLDOWN_SITE
        + 8 * ATTEMPTS_PER_COOLDOWN_SITE
        + 8 * ATTEMPTS_PER_PANEL_SITE
        + VERDICT_SITES * ATTEMPTS_PER_ENGINE_SITE
        + SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
      expect(observed).toBe(112);
      expect(observed).toBeLessThanOrEqual(ceiling);
      // The ceiling is the true number for every site this debate can open: the
      // maximum path spends all of it but the two investigation sites, which a
      // debate of two makers can never seat (JUDGING_ATTEMPTS above). Nothing
      // else is padding: the debate's and the answer's sites are spent exactly.
      expect(ceiling).toBe(118);
      expect(ceiling - observed).toBe(INVESTIGATION_SITES * ATTEMPTS_PER_ENGINE_SITE);
      expect(ceiling).toBe(PRE_SERVE_ATTEMPTS + ENGINE_ATTEMPTS + SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
      // (3b) Engine money rule, Task M1: the receipt holds the serve leg back
      //      from the body — 6 sites x 3 attempts — and the maximum-path body
      //      spends EXACTLY the share it is left, so the reserve stops no lawful
      //      body early and this run completed with its answer.
      expect(ceilingBasis.serve_reserve_attempts).toBe(SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
      expect(ceiling - ceilingBasis.serve_reserve_attempts)
        .toBe(observed - roleAttempts + INVESTIGATION_SITES * ATTEMPTS_PER_ENGINE_SITE);

      // (4) …and the DR-184-v2 ceiling for this exact topology would have been
      //     BREACHED by this same run. Without this arm, (3) is satisfiable by
      //     any ceiling large enough, and the undercount stays a derivation.
      // v2 = (authored + reviews) * (judge + final) + fixedSites * organ, with
      // NO panel term. Every attempt this run spent above it is a panel attempt.
      const dr184v2Ceiling = (MATERIALIZED_NODES + MATERIALIZED_NODES)
        * (JUDGE_MAX_ATTEMPTS + FINAL_RETRY_ATTEMPTS)
        + 2 * 4 * ORGAN_MAX_ATTEMPTS;
      expect(dr184v2Ceiling).toBe(88);
      expect(observed).toBeGreaterThan(dr184v2Ceiling);

      // (5) THE BOUNDARY, measured — and under J28 it is WITHIN.
      //     `assertModelAttemptAllowed` PERMITS exactly `max` attempts (it
      //     refuses at `consumed >= max`), so this run spent exactly what the
      //     structure allows and exceeded nothing. J28 rules the REPORTING
      //     comparison to follow the PERMISSION comparison: WITHIN while
      //     `consumed <= max`. Before that ruling this state reported
      //     EXHAUSTED, which fired the envelope terminal and REPLACED the
      //     answer the chain had just served — a lawful run losing its answer
      //     for spending its whole envelope. V-S09-8 records the alternative.
      const envelopeState = await database.pool.query<{ value_json: unknown }>(
        `SELECT DISTINCT ON (kind) value_json
         FROM core.run_progress_event
         WHERE run_id=$1 AND kind='ENVELOPE_STATE' ORDER BY kind, at_seq DESC`,
        [runId]
      );
      expect(envelopeState.rows[0]?.value_json).toBe("WITHIN");
      expect(observed).toBeLessThan(ceiling);

      // (6) THE ANSWER SURVIVES. The served answer is the one the chain
      //     produced, not an envelope terminal that replaced it.
      expect(result.kind).toBe("COMPLETED");
      const answer = await database.pool.query<{ terminal: string; condition_marks: readonly string[] }>(
        `SELECT terminal, condition_marks FROM serve.answer
         WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`,
        [runId]
      );
      // Non-vacuous: the row must EXIST before its marks mean anything. An
      // assertion over `rows[0]?.x ?? []` passes when the query found nothing.
      expect(answer.rows).toHaveLength(1);
      const marks = answer.rows[0]!.condition_marks;
      expect(Array.isArray(marks)).toBe(true);
      expect(marks).not.toContain("ENVELOPE_EXHAUSTED");
      // The terminal is the chain's own, not the envelope's. These nodes are all
      // REASONING, so the ruled terminal is DOWNGRADED (GATE4_Q51_DOWNGRADE).
      expect(answer.rows[0]!.terminal).toBe("DOWNGRADED");
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  }, 240_000);
});

/**
 * T17B · B1 — the REFUSED-attempt equality boundary, driven through the RUNNER.
 *
 * J28 fixed one direction of the equality boundary: a run that COMPLETES with
 * `consumed == max` records WITHIN and keeps its answer. The test above pins
 * that direction. The opposite direction was left consuming the old meaning,
 * and nothing entered it.
 *
 * THE PATH THIS FILE DID NOT COVER. `assertModelAttemptAllowed` refuses a NEXT
 * provider call while `consumed >= max`. The runner catches that
 * `RUN_COST_ENVELOPE_EXHAUSTED` and accepts the catch only when a re-evaluation
 * returns `HARD_STOP`. Post-J28 that re-evaluation returns WITHIN at equality —
 * so the runner rethrows and the run reaches NEITHER the ruled components-only
 * envelope terminal NOR an `ENVELOPE_EXHAUSTED` record. Two different questions
 * were being answered by one branch whose only input was the post-consumption
 * count:
 *
 *   "has this run spent MORE than it was allowed?"   -> at equality, no  (J28)
 *   "may this run spend ANOTHER attempt?"            -> at equality, no  (guard)
 *
 * HOW THIS RUN REACHES THE BOUNDARY, and why the number is not chosen to fit.
 * The run is admitted under a receipt that UNDERCOUNTS its serve leg — exactly
 * the drift the envelope guard exists to contain, and not a hypothetical one:
 * `PRE_SERVE_ATTEMPTS` is 88, which is the DR-184-v2 ceiling the test above
 * proves this same topology would have breached. Under that receipt the judge,
 * reviewer and panel legs spend the entire envelope, the initial envelope
 * evaluation sees `consumed == max` and reports WITHIN (J28, unchanged), the
 * serve chain is entered, and its FIRST provider call is refused at equality.
 *
 * The run is then owed the ruled outcome, and this asserts it on the PERSISTED
 * record through the runner wrapper rather than on a return value: a
 * components-only envelope terminal, an ENVELOPE_EXHAUSTED mark, an EXHAUSTED
 * envelope state, and not one serve attempt spent.
 */
const PRE_SERVE_ATTEMPTS =
  MATERIALIZED_NODES * ATTEMPTS_PER_COOLDOWN_SITE      // author sites
  + MATERIALIZED_NODES * ATTEMPTS_PER_COOLDOWN_SITE    // reviewer sites
  + MATERIALIZED_NODES * ATTEMPTS_PER_PANEL_SITE;      // panel sites

describe("T17B · a provider attempt REFUSED at the equality boundary reaches the envelope terminal", () => {
  it("records ENVELOPE_EXHAUSTED and serves components-only instead of rethrowing", async () => {
    // The boundary is DERIVED from the same per-site constants the maximum-path
    // test measures, then stated: everything before the serve leg.
    expect(PRE_SERVE_ATTEMPTS).toBe(88);
    expect(PRE_SERVE_ATTEMPTS + ENGINE_ATTEMPTS + SERVE_SITES * ATTEMPTS_PER_SERVE_SITE)
      .toBe(ceilingBasis.max_model_attempts);

    const primary = await startMaximumPathProvider("primary");
    const secondary = await startMaximumPathProvider("secondary");
    try {
      const question = `t17b-envelope-refusal-${digitsOnlyId()}`;
      const runRepository = new RunRepository(database.pool);
      // The undercounting receipt. Only the ceiling moves; the serve-leg
      // disclosure is left exactly as the register minted it, so this is a
      // basis the parser accepts, not a malformed one.
      //
      // Engine money rule, Task M1: it is a receipt minted BEFORE the answer's
      // attempt reserve existed, so it carries no `serve_reserve_attempts` and
      // every call sees the whole ceiling (the parser reads it as 0). A receipt
      // that carries the reserve cannot reach this boundary at the serve's
      // first call at all: its body is refused at the ceiling less the serve
      // leg, which is what the reserve is for (pinned in
      // tests/unit/money-serve-reserve.test.ts). A run admitted before M1 can
      // still reach it, and this is that run.
      const { serve_reserve_attempts: mintedReserve, ...preReserveBasis } = ceilingBasis;
      expect(mintedReserve).toBe(SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
      // The comparing judges are asked after the arguing and before the answer, so the receipt leaves room for them
      // too: the first call refused at the boundary is the answer's.
      const undercountingBasis = { ...preReserveBasis, max_model_attempts: PRE_SERVE_ATTEMPTS + JUDGING_ATTEMPTS };
      const runId = await runRepository.startRun({
        questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`, callerScope: "ASKER",
        asOf: new Date("2026-09-03T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual",
        tierSource: "ASKER", tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low", depthParams: { depth: 1 },
        discoveredPanel: fixtureDiscoveredPanel(PANEL_SIZE), strangerSampleRate: 1,
        envelopeBasis: undercountingBasis,
        registerVersion: 1, batteryVersion: "s00", batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `t17b:${runId}`
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "test-layer"
      }), {
        ...runnerSettings(),
        runDeathPolicy: { cooldownMs: 1, finalRetryAttempts: FINAL_RETRY_ATTEMPTS, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidate) => runRepository.countCooldownHolds(candidate),
          record: (event) => runRepository.recordRunLifecycleEvent({
            runId: event.runId, kind: event.kind,
            value: {
              state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
              hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
              transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
            }
          }),
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        }
      });

      // (1) THE RUN SURVIVES THE REFUSAL. Before the fix the runner rethrew the
      //     provider-boundary error here, so this line was where it died.
      const result = await runner.executeWorkItem(workItemId);

      // (2) THE LEDGER STOPPED AT THE BOUNDARY, measured, not assumed. The
      //     envelope was spent exactly, and the refusal happened BEFORE the
      //     next attempt was billed — so no serve site appears at all.
      const ledger = await database.pool.query<{ total: string; serve: string }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE call_site_key LIKE 'COMPOSER:%'
                              OR call_site_key LIKE 'CONFORMANCE:%'
                              OR call_site_key LIKE 'POST_COMPOSE_R9:%')::text AS serve
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL'`,
        [runId]
      );
      expect(Number(ledger.rows[0]!.total)).toBe(PRE_SERVE_ATTEMPTS + JUDGING_ATTEMPTS);
      expect(Number(ledger.rows[0]!.serve)).toBe(0);

      // (3) THE ENVELOPE STATE IS EXHAUSTED. This is the direction J28 does NOT
      //     govern: a refused pending attempt, not a completed run. The
      //     successful-completion direction stays WITHIN and is pinned above —
      //     the two now answer their own question.
      const envelopeState = await database.pool.query<{ value_json: unknown }>(
        `SELECT DISTINCT ON (kind) value_json
         FROM core.run_progress_event
         WHERE run_id=$1 AND kind='ENVELOPE_STATE' ORDER BY kind, at_seq DESC`,
        [runId]
      );
      expect(envelopeState.rows[0]?.value_json).toBe("EXHAUSTED");

      // (4) THE PERSISTED ANSWER IS THE RULED COMPONENTS-ONLY TERMINAL.
      const answer = await database.pool.query<{ terminal: string; condition_marks: readonly string[] }>(
        `SELECT terminal, condition_marks FROM serve.answer
         WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`,
        [runId]
      );
      // Non-vacuous: the row must EXIST before its marks mean anything.
      expect(answer.rows).toHaveLength(1);
      expect(answer.rows[0]!.terminal).toBe("COMPONENTS_ONLY");
      expect(answer.rows[0]!.condition_marks).toContain("ENVELOPE_EXHAUSTED");
      expect(result.kind).toBe("COMPLETED");
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  }, 240_000);
});

/**
 * T17C · ENGINE MONEY RULE (spec §14.4.1), TASK M2 — THE ATTEMPT CEILING STOPS
 * THE ARGUING, AND THE ANSWER'S RESERVE PAYS FOR THE WHOLE ANSWER.
 *
 * Before M2 an attempt-ceiling refusal while the debate was argued travelled out
 * of the phase and FAILED the run: nothing served. Task M1 holds back the serve
 * leg's attempts on the receipt (`serve_reserve_attempts`), so the arguing is
 * refused at `ceiling - reserve`; Task M2 turns that refusal into a stop of the
 * ARGUING, and the run goes on to write its answer.
 *
 * This drives it on the MAXIMUM path, where every site is driven to its last
 * allowed attempt — the serve leg included (three synthesis rounds, three
 * attempts at each of six sites). The receipt keeps the minted reserve and
 * lowers only the ceiling, so the arguing has forty attempts: far short of the
 * eighty-eight a full debate on this topology needs, so it is stopped in the
 * middle of expansion, wherever the forty-first attempt falls. The answer then
 * has EXACTLY the reserve to spend, and spends all of it.
 */
describe("T17C · Task M2 — an attempt stop while arguing is answered out of the reserve, on the maximum path", () => {
  it("stops the arguing at the ceiling less the reserve, serves, and spends exactly the reserve", async () => {
    const BODY_ATTEMPTS = 40;
    const reserve = ceilingBasis.serve_reserve_attempts;
    expect(reserve).toBe(SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
    // Short of the full debate, so the stop really is mid-debate.
    expect(BODY_ATTEMPTS).toBeLessThan(PRE_SERVE_ATTEMPTS);

    const primary = await startMaximumPathProvider("primary");
    const secondary = await startMaximumPathProvider("secondary");
    try {
      const question = `t17c-body-attempt-stop-${digitsOnlyId()}`;
      const runRepository = new RunRepository(database.pool);
      // Only the ceiling moves; the reserve and the serve-leg disclosure stay
      // exactly as the register minted them, so the parser's self-consistency
      // check (reserve = serve sites x organ attempts, reserve <= ceiling) holds.
      const runId = await runRepository.startRun({
        questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`, callerScope: "ASKER",
        asOf: new Date("2026-09-03T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual",
        tierSource: "ASKER", tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low", depthParams: { depth: 1 },
        discoveredPanel: fixtureDiscoveredPanel(PANEL_SIZE), strangerSampleRate: 1,
        envelopeBasis: { ...ceilingBasis, max_model_attempts: BODY_ATTEMPTS + reserve },
        registerVersion: 1, batteryVersion: "s00", batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `t17c:${runId}`
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "test-layer"
      }), {
        ...runnerSettings(),
        runDeathPolicy: { cooldownMs: 1, finalRetryAttempts: FINAL_RETRY_ATTEMPTS, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidate) => runRepository.countCooldownHolds(candidate),
          record: (event) => runRepository.recordRunLifecycleEvent({
            runId: event.runId, kind: event.kind,
            value: {
              state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
              hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
              transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
            }
          }),
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        }
      });

      // (1) THE RUN IS ANSWERED. Before M2 the refusal travelled out of the
      //     phase that met it and this line threw RUN_COST_ENVELOPE_EXHAUSTED.
      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");

      // (2) MEASURED ON THE LEDGER: the arguing stopped at the ceiling less the
      //     reserve, and the answer spent the reserve and nothing more — the
      //     maximum-path serve leg fits it exactly.
      const ledger = await database.pool.query<{ total: string; serve: string }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE call_site_key LIKE 'COMPOSER:%'
                              OR call_site_key LIKE 'POST_COMPOSE_R9:%')::text AS serve
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL'`,
        [runId]
      );
      expect(Number(ledger.rows[0]!.total) - Number(ledger.rows[0]!.serve)).toBe(BODY_ATTEMPTS);
      expect(Number(ledger.rows[0]!.serve)).toBe(reserve);

      // (3) THE ENVELOPE IS WITHIN: the run spent exactly what its receipt
      //     allows, which J28 reports as WITHIN, and it kept its answer.
      const envelopeState = await database.pool.query<{ value_json: unknown }>(
        `SELECT DISTINCT ON (kind) value_json
         FROM core.run_progress_event
         WHERE run_id=$1 AND kind='ENVELOPE_STATE' ORDER BY kind, at_seq DESC`,
        [runId]
      );
      expect(envelopeState.rows[0]?.value_json).toBe("WITHIN");

      // (4) THE PERSISTED ANSWER IS SERVED, and still says the debate was cut
      //     short, naming the ATTEMPT ceiling.
      const answer = await database.pool.query<{ answer_id: string; terminal: string; condition_marks: readonly string[] }>(
        `SELECT answer_id::text, terminal, condition_marks FROM serve.answer
         WHERE run_id=$1 ORDER BY answer_version DESC LIMIT 1`,
        [runId]
      );
      expect(answer.rows).toHaveLength(1);
      expect(["SERVED", "DOWNGRADED"]).toContain(answer.rows[0]!.terminal);
      expect(answer.rows[0]!.condition_marks).toContain("ENVELOPE_EXHAUSTED");
      const envelopeRecords = await database.pool.query<{ reason: string }>(
        `SELECT reason FROM serve.condition_mark
         WHERE answer_id=$1 AND mark='ENVELOPE_EXHAUSTED'`,
        [answer.rows[0]!.answer_id]
      );
      expect(envelopeRecords.rows.map((row) => row.reason)).toEqual(["RUN_COST_ENVELOPE_EXHAUSTED"]);
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  }, 240_000);
});

/**
 * T17D · THE SAME LEDGER PROOF WITH THREE MAKERS, where every site the receipt bills can be used.
 *
 * With two makers no maker may investigate a point (it must be neither the point's writer's maker nor its reviewer's),
 * so T17's ceiling keeps two investigation sites unspent. With a third maker every point the reviewers could not assess
 * has a fair investigator, so the two investigation sites are spent too and the maximum path spends the ceiling EXACTLY.
 *
 * The run: three makers, depth 1, the same doubles as T17 (every site driven to its last allowed attempt, every point
 * "cannot assess"), the receipt minted by the same function admission calls, for a panel of three, with the new
 * grading's members for three makers. The count, site kind by site kind, is read from that receipt's own call sites:
 *
 *   author and reviewer sites (cooldown-wrapped):  (call_sites.author + call_sites.reviewer) x 4 attempts
 *   panel sites:                                    call_sites.panel x 3 attempts
 *   comparing judges (one per maker):               3 x 3 attempts
 *   investigations (the cap):                       2 x 3 attempts
 *   the answer's sites (three synthesis rounds):    6 x 3 attempts
 *
 * and the ledger must equal their sum, and that sum must be the receipt's ceiling. For three makers at depth 1 the
 * receipt names 15 author sites (3 roots, a defender and a critic leg under each, 6 cross-replies), 15 reviewer sites and
 * 30 panel sites (two other makers at each of the 15 nodes): 15 x 4 + 15 x 4 + 30 x 3 + 5 x 3 + 6 x 3 = 243.
 */
const PANEL_SIZE_THREE = 3;
const NEW_GRADING_THREE = newGradingReceipt({ makers: PANEL_SIZE_THREE });
const threeMakerBasis = computeStructuralCeilingBasis({
  panelSize: PANEL_SIZE_THREE,
  depth: 1,
  judgeMaxAttempts: JUDGE_MAX_ATTEMPTS,
  organMaxAttempts: ORGAN_MAX_ATTEMPTS,
  maxRecompose: 2,
  maxCooldownHoldsPerRun: 2,
  finalRetryAttempts: FINAL_RETRY_ATTEMPTS,
  branchingFactor: 2,
  compositionSegmentCap: 2,
  fixedOrgansPerComposition: 4,
  reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3,
  evaluatorMaxRounds: 3,
  maxDepth: 5,
  length: NEW_GRADING_THREE.length,
  engine: NEW_GRADING_THREE.engine
});

describe("T17D · with three makers the maximum path spends the new grading's ceiling exactly", () => {
  it("every site, the investigations included, is driven to its last attempt and the ledger equals the ceiling", async () => {
    const primary = await startMaximumPathProvider("primary");
    const secondary = await startMaximumPathProvider("secondary");
    const third = await startMaximumPathProvider("third");
    try {
      const question = `t17d-three-makers-${digitsOnlyId()}`;
      const runRepository = new RunRepository(database.pool);
      const runId = await runRepository.startRun({
        questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`, callerScope: "ASKER",
        asOf: new Date("2026-09-02T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual",
        tierSource: "ASKER", tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low", depthParams: { depth: 1 },
        discoveredPanel: fixtureDiscoveredPanel(PANEL_SIZE_THREE), strangerSampleRate: 1,
        envelopeBasis: threeMakerBasis,
        registerVersion: 1, batteryVersion: "s00", batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `t17d:${runId}`
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "test-layer"
      }), {
        ...runnerSettings(),
        runDeathPolicy: { cooldownMs: 1, finalRetryAttempts: FINAL_RETRY_ATTEMPTS, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidate) => runRepository.countCooldownHolds(candidate),
          record: (event) => runRepository.recordRunLifecycleEvent({
            runId: event.runId, kind: event.kind,
            value: {
              state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
              hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
              transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
            }
          }),
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        additionalMakers: [{
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: third.endpoint, model: "test-layer/third-model", maker: "third-test-maker"
          }),
          providerRef: "provider:test-layer:third",
          maker: "third-test-maker"
        }]
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");

      const sites = await database.pool.query<{ call_site_key: string; attempts: string }>(
        `SELECT call_site_key, count(*)::text AS attempts FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL' GROUP BY call_site_key ORDER BY call_site_key`,
        [runId]
      );
      const attemptsOf = (pattern: RegExp) => sites.rows.filter((row) => pattern.test(row.call_site_key));
      const sum = (rows: readonly { attempts: string }[]) => rows.reduce((total, row) => total + Number(row.attempts), 0);
      const observed = sum(sites.rows);
      const callSites = threeMakerBasis.call_sites as { author: number; reviewer: number; panel: number; serve: number };
      console.info("T17D MEASURED:", JSON.stringify({ observed, ceiling: threeMakerBasis.max_model_attempts, callSites,
        sites: sites.rows.map((row) => `${row.call_site_key}=${row.attempts}`) }));

      // Root 0's own author site is the bare key `JUDGE`.
      const judgeSites = attemptsOf(/^JUDGE(?::|$)/u);
      const panelSites = attemptsOf(/^PANEL:/u);
      const verdictSites = attemptsOf(/^VERDICT:judge:/u);
      const investigationSites = attemptsOf(/^VERDICT:investigate:/u);
      const serveSites = attemptsOf(/^(COMPOSER|POST_COMPOSE_R9):/u);
      // Every site of each kind spent its whole allowance.
      expect(judgeSites.every((row) => Number(row.attempts) === ATTEMPTS_PER_COOLDOWN_SITE)).toBe(true);
      expect(panelSites.every((row) => Number(row.attempts) === ATTEMPTS_PER_PANEL_SITE)).toBe(true);
      expect([...verdictSites, ...investigationSites].every((row) => Number(row.attempts) === ATTEMPTS_PER_ENGINE_SITE)).toBe(true);
      expect(serveSites.every((row) => Number(row.attempts) === ATTEMPTS_PER_SERVE_SITE)).toBe(true);
      // Site counts, from the receipt's own call sites and the new grading's sites.
      expect(judgeSites).toHaveLength(callSites.author + callSites.reviewer);
      expect(panelSites).toHaveLength(callSites.panel);
      expect(verdictSites).toHaveLength(NEW_GRADING_THREE.engine.sites.comparingJudges);
      expect(NEW_GRADING_THREE.engine.sites.comparingJudges).toBe(3);
      expect(investigationSites).toHaveLength(NEW_GRADING_THREE.engine.sites.investigations);
      expect(NEW_GRADING_THREE.engine.sites.investigations).toBe(2);
      expect(serveSites).toHaveLength(SERVE_SITES);
      // Nothing else was called, and the sum is the ceiling, exactly.
      expect(judgeSites.length + panelSites.length + verdictSites.length + investigationSites.length + serveSites.length)
        .toBe(sites.rows.length);
      expect(observed).toBe((callSites.author + callSites.reviewer) * ATTEMPTS_PER_COOLDOWN_SITE
        + callSites.panel * ATTEMPTS_PER_PANEL_SITE
        + (3 + 2) * ATTEMPTS_PER_ENGINE_SITE
        + SERVE_SITES * ATTEMPTS_PER_SERVE_SITE);
      expect(observed).toBe(threeMakerBasis.max_model_attempts);
      expect({ ...callSites }).toEqual({ author: 15, reviewer: 15, panel: 30, serve: 6 });
      expect(observed).toBe(243);
      // Two investigations were really made, each by a maker that neither wrote nor reviewed its point (read off the
      // point's author and reviewer artifacts).
      const investigated = await database.pool.query<{ result: string; investigator: string; author: string; reviewer: string }>(
        `SELECT investigation.result, investigation.maker AS investigator, author.maker AS author, reviewer.maker AS reviewer
         FROM ledger.point_investigation AS investigation
         JOIN ledger.node_review AS review ON review.run_id = investigation.run_id AND review.node_id = investigation.node_id
         JOIN ledger.raw_artifact AS author ON author.raw_artifact_id = review.author_raw_artifact_ref
         JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id = review.review_raw_artifact_ref
         WHERE investigation.run_id=$1 AND investigation.raw_artifact_ref IS NOT NULL ORDER BY investigation.investigation_order`,
        [runId]
      );
      expect(investigated.rows.map((row) => row.result)).toEqual(["HOLDS", "HOLDS"]);
      for (const row of investigated.rows) {
        expect(row.investigator).not.toBe(row.author);
        expect(row.investigator).not.toBe(row.reviewer);
      }
    } finally {
      await third.stop();
      await secondary.stop();
      await primary.stop();
    }
  }, 240_000);
});
