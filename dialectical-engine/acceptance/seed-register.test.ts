import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { CLAIM_TYPES } from "@debateai/kernel";
import { ALGORITHM_REGISTER_ROW_KEYS } from "@debateai/register";
import {
  ACCEPTANCE_CONVERGENCE_SOURCE_REF,
  ACCEPTANCE_HIDDEN_SCORE_SOURCE_REF,
  ACCEPTANCE_PROVIDER_SET_SOURCE_REF,
  ACCEPTANCE_REGISTER_SOURCE_REF,
  ACCEPTANCE_RUN_DEATH_POLICY_SOURCE_REF,
  ACCEPTANCE_DISCOVERY_SOURCE_REF,
  ACCEPTANCE_SCORING_OPERATOR_SOURCE_REF,
  buildAcceptanceRegisterRows
} from "./seed-register.js";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * The three PROMPT fingerprints are sealed VALUES, pinned here as literals.
 *
 * This function used to find the judge and composer prompts by searching the
 * shipped source with two regular expressions. RUN1 (3a3e6fcc, 2026-09-22)
 * moved every prompt onto the frame — a code-owned safety frame plus the
 * owners' instruction text — and both seeders now digest the prompt CONTRACTS
 * through `promptContractFingerprintText`. The two searches then matched
 * nothing, so this test stopped at TEST_CONTRACT_TEXT_EXTRACTION_FAILED and
 * checked no hash at all. Searching again would repeat the fault the
 * F-SEALEDROWS-A record describes (every lexical locator has an input that
 * defeats it), and recomputing through the seeder's own objects would check
 * the seeder against itself. So the values are pinned: they are register
 * version 6's sealed fingerprints, the same literals
 * `tests/unit/f-sealedrows-a-conformance-extractor.test.ts` pins. A prompt edit
 * moves them, and that is a NEW sealed version, never an edit of these.
 *
 * `propagation` and `serve` are still whole-module digests of the shipped
 * source, exactly as the seeder takes them.
 */
async function expectedContractHashes(): Promise<Record<string, string>> {
  const [propagation, serve] = await Promise.all([
    readFile(new URL("../packages/propagation/src/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../packages/serve/src/index.ts", import.meta.url), "utf8")
  ]);
  return {
    // Debate shape (Phase 2b Task 4): V1's e7f7e4b0…1365 plus six contracts (aac53407…2612, history since LG-C2);
    // length guidance (LG-C2 Task 11): V2 plus the 18 length variants.
    // Content rule version 2 (the rule every fingerprint folds) moved all three: 810d611a…f1ee is history.
    judgeContractHash: "f8e966470ce67683982138e1d70e3ea0ff4114ff0abbb430d22655d1749050a9",
    // serve.synthesizer.v4 (2026-10-15, owner-approved plain-words wording) + its
    // answer-length variant length.v2; v1's d96e7cc9…c866, v2's 340e11a6…8b70,
    // v3's 4b141d3a…f90f and v3 + length.v1's 9a46af29…5662 (debate shape,
    // 2026-10-13) are history. Since the V4 reading level and the language-neutral
    // length sentence (owner N6 and 17 Oct #5, 2026-10-29): v4 + length.v3 +
    // reader.v1 + length.reader.v1; v4 + length.v2's 879d2c5d…4a47 is history.
    // Content rule version 2: 6fb174d4…324d is history.
    composerContractHash: "eb2d7499e4c679864ca7e7ca36281aed7dad134e97e13484db94b600443480b2",
    // F-SEALEDROWS-A · V RULING 2026-09-04: the conformance slot fingerprints
    // the EVALUATOR prompt alone; its answer form is still the 2026-09-04 text.
    // serve.evaluator.v2 + its length variant length.v1 (LG-C Task 13); v2 alone, 660ec7cb…e22f (2026-10-12), and v1's
    // f205421c…9dcc are history. Since the V4 reading level (owner N6, 2026-10-29): + reader.v1 + length.reader.v1;
    // v2 + length.v1's 108f1b29…22f6 is history.
    // Content rule version 2: 02e01cbf…c2bd is history.
    conformanceContractHash: "785861cf6da2b33f160664767f4a202399f0162f7bcaba3f2e6fa39a543ba105",
    propagationContractHash: sha256(propagation),
    serveContractHash: sha256(serve)
  };
}

describe("ACC-01 acceptance register", () => {
  it("materializes the V-approved DR-133 values byte-faithfully and seals the pinned contract hashes", async () => {
    const rows = await buildAcceptanceRegisterRows();
    const byKey = Object.fromEntries(rows.map((row) => [row.rowKey, row]));

    // Rows carrying their OWN ruling provenance are exempt from the default
    // ref; T16's algorithm rows join that set, each citing goal-v4 80-96 or
    // the mission's J1 ruling behind its value.
    expect(rows.filter((row) => ![
      "convergenceStopDefaults",
      "panelDiscoveryPolicy",
      "runDeathPolicy",
      "hiddenNodeScoreThreshold",
      "claimTypeCompositionMap",
      "configuredProviderSet",
      "scoringOperator",
      ...ALGORITHM_REGISTER_ROW_KEYS
    ].includes(row.rowKey))
      .every((row) => row.sourceRef === ACCEPTANCE_REGISTER_SOURCE_REF)).toBe(true);
    expect(byKey.riskTier?.value).toBe("standard");
    // DR-144: V ruled the DR-074 mandatory deployment scoringOperator row =
    // "accumulate" (provisional pending the DR-023 sitting), seeded
    // byte-faithfully with its own ruling provenance.
    expect(byKey.scoringOperator).toEqual({
      rowKey: "scoringOperator",
      value: "accumulate",
      sourceRef: ACCEPTANCE_SCORING_OPERATOR_SOURCE_REF
    });
    expect(ACCEPTANCE_SCORING_OPERATOR_SOURCE_REF).toBe("acceptance:DR-144:V-approved");
    // DR-142: the normative entry is V-approved with its own provenance
    // (same discipline as DR-136's convergenceStopDefaults row).
    // DR-151: V ratified the six remaining CLAIM_TYPES with that SAME shape,
    // so no question can be refused for want of a composition. Every entry is
    // deliberately identical — claim type carries no differential scoring yet.
    expect(byKey.claimTypeCompositionMap?.sourceRef).toBe("acceptance:DR-142:V-approved");
    const RULED_COMPOSITION = {
      branch: "EVIDENCE_AWARE",
      clarityDecayPerAmbiguity: 0.1,
      terms: [{ metric: "steelman_fidelity", coefficient: 1 }],
      caps: [],
      uncertaintyLadder: [{ atMost: 1, label: "PROVISIONAL" }]
    };
    expect(byKey.claimTypeCompositionMap?.value).toEqual({
      kind: "CLAIM_TYPE_COMPOSITION_MAP",
      entries: {
        unknown: RULED_COMPOSITION,
        normative: RULED_COMPOSITION,
        empirical: RULED_COMPOSITION,
        causal: RULED_COMPOSITION,
        definitional: RULED_COMPOSITION,
        prediction: RULED_COMPOSITION,
        comparative: RULED_COMPOSITION,
        mixed: RULED_COMPOSITION
      }
    });
    // The map must stay CLOSED over the claim-type vocabulary: adding a claim
    // type to CLAIM_TYPES without a V-ruled composition reopens exactly the
    // COMPOSITION_UNRESOLVED wall DR-151 was minted to end.
    expect(Object.keys((byKey.claimTypeCompositionMap?.value as { entries: Record<string, unknown> }).entries).sort())
      .toEqual([...CLAIM_TYPES].sort());
    expect(byKey.wayOfKnowingCeiling?.value).toEqual({
      bandOrder: ["CAPPED", "FULL"],
      ceilingLabels: ["DEFAULT_CEILING", "REASONING_CEILING", "NO_VERIFIED_EVIDENCE_FLOOR"],
      defaultCeiling: { label: "DEFAULT_CEILING", ceilingBand: "FULL", liftPath: "retain-band" },
      cuts: [{
        minimumShares: { REASONING: 0.5 },
        label: "REASONING_CEILING",
        ceilingBand: "CAPPED",
        liftPath: "gather-evidence-to-lift"
      }],
      // F-T9B-3: the empty-basis floor. The reasoning cut above names the right
      // band for a tracing-failed run and the WRONG REASON — its share trigger
      // cannot fire on an empty basis — so the row carries an entry whose
      // trigger IS the empty basis and whose lift path asks for ANY verified
      // evidence rather than more of it.
      emptyBasisFloor: {
        label: "NO_VERIFIED_EVIDENCE_FLOOR",
        ceilingBand: "CAPPED",
        liftPath: "gather-any-verified-evidence-to-lift"
      }
    });
    expect(byKey.acceptanceOrganCostBounds).toEqual({
      rowKey: "acceptanceOrganCostBounds",
      value: {
        kind: "ACCEPTANCE_ORGAN_COST_BOUNDS",
        organs: {
          JUDGE: { maxAttempts: 3, tokenCeiling: 2048, deadlineMs: 180_000 },
          COMPOSER: { maxAttempts: 3, tokenCeiling: 2048, deadlineMs: 60_000 },
          CONFORMANCE: { maxAttempts: 3, tokenCeiling: 2048, deadlineMs: 60_000 }
        }
      },
      sourceRef: ACCEPTANCE_REGISTER_SOURCE_REF
    });
    expect(byKey.panelDiscoveryPolicy).toEqual({
      rowKey: "panelDiscoveryPolicy",
      value: {
        kind: "PANEL_DISCOVERY_POLICY",
        probe_freshness_ms: 600_000,
        probe_max_attempts: 1
      },
      sourceRef: ACCEPTANCE_DISCOVERY_SOURCE_REF
    });
    expect(byKey.runDeathPolicy).toEqual({
      rowKey: "runDeathPolicy",
      value: {
        kind: "RUN_DEATH_POLICY",
        cooldown_ms: 600_000,
        final_retry_attempts: 1,
        max_cooldown_holds_per_run: 2,
        applies_to: "TRANSPORT_EXHAUSTION"
      },
      sourceRef: ACCEPTANCE_RUN_DEATH_POLICY_SOURCE_REF
    });
    expect(ACCEPTANCE_RUN_DEATH_POLICY_SOURCE_REF).toBe("acceptance:DR-174:V-approved");
    expect(byKey.hiddenNodeScoreThreshold).toEqual({
      rowKey: "hiddenNodeScoreThreshold",
      value: 0.35,
      sourceRef: ACCEPTANCE_HIDDEN_SCORE_SOURCE_REF
    });
    expect(ACCEPTANCE_HIDDEN_SCORE_SOURCE_REF).toBe("acceptance:DR-176:V-approved");
    expect(ACCEPTANCE_DISCOVERY_SOURCE_REF).toBe("acceptance:DR-182:V-approved");
    expect(byKey.compositionBundleBudget?.value).toEqual({ low: 10_000, medium: 20_000, high: 30_000 });
    expect(byKey.convergenceEpsilon?.value).toBe(0.001);
    expect(byKey.convergenceStopDefaults).toEqual({
      rowKey: "convergenceStopDefaults",
      value: {
        kind: "CONVERGENCE_STOP_DEFAULTS",
        members: { maxRounds: 3, stopWhenDeltaBelowEpsilon: true }
      },
      sourceRef: ACCEPTANCE_CONVERGENCE_SOURCE_REF
    });
    // DR-141(3): the canonical livenessPolicy shape is the SHIPPED reader's
    // classes{} record; the seed row aligns to it.
    expect(byKey.livenessPolicy?.value).toEqual({
      kind: "LIVENESS_POLICY",
      classes: { standard: { review_after_ms: 604_800_000, retire_after_ms: 15_552_000_000 } }
    });
    // FAIR-02 (DR-140): the provider set gains the SECOND real maker — the
    // Claude Code CLI relay, maker Anthropic — and the updated row carries the
    // DR-140 ruling as its provenance. requiredDistinctMakers stays 1: DR-137
    // keeps mono-model admission lawful for casual/standard; the >1-maker
    // fair-debate requirement is DR-140(b) run-level law, not a deployment
    // capability floor edit.
    expect(byKey.configuredProviderSet?.sourceRef).toBe(ACCEPTANCE_PROVIDER_SET_SOURCE_REF);
    expect(ACCEPTANCE_PROVIDER_SET_SOURCE_REF).toBe("acceptance:DR-177:V-approved");
    expect(byKey.configuredProviderSet?.value).toEqual({
      kind: "CONFIGURED_PROVIDER_SET",
      requiredDistinctMakers: 1,
      providers: [
        { providerRef: "acceptance:codex-cli", adapterKind: "openai-compatible-http", maker: "OpenAI" },
        { providerRef: "acceptance:claude-cli", adapterKind: "openai-compatible-http", maker: "Anthropic" },
        { providerRef: "acceptance:grok-cli", adapterKind: "openai-compatible-http", maker: "xAI" }
      ]
    });

    const expectedHashes = await expectedContractHashes();
    for (const [rowKey, digest] of Object.entries(expectedHashes)) {
      expect(byKey[rowKey]?.value).toBe(digest);
      expect(digest).toMatch(/^[a-f0-9]{64}$/);
    }
  });

});
