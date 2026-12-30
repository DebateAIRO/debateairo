import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { runOutsideTransactionStep, type ChainStep } from "../../packages/db/src/migration-forward-chain.js";
import { MIGRATION_LOCK_TIMEOUT_MS } from "../../packages/db/src/migration-transaction.js";
import { atStep, FORWARD_STEPS, n1Of, outsideTransactionOf, stepIndex, stepsAfter, stepsLiteralFrom } from "../support/forward-chain-steps.js";

/**
 * PR-54 (task N26n), PR-58 (task F10): NETOPIA's migration runs as the forward step 0111, chained after dev's 0110
 * (#101, itself chained after the sealed 0108). Dev's sealed lineage and its merged 0110 stay byte for byte as they
 * are; 0111 is bound by its own manifest to the recipe, to 0110's manifest and to the verifier it supersedes (the
 * sealed one, still in force after 0110), and a later step joins the chain with new files only
 * (migrations/lineage/README.md).
 */
const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const DB_SOURCE = new URL("../../packages/db/src/", import.meta.url);
const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");
const bytesOf = async (path: string): Promise<Buffer> => readFile(new URL(path, MIGRATIONS));

/** Dev's sealed lineage, as dedbb2d50 left it. N26n must not change one byte of these. */
const SEALED: Readonly<Record<string, string>> = Object.freeze({
  "lineage/auth-dev-20261006.json": "3ad4ca844799fa0e498124250dba11683d0e305a2e3571468809ec5a6cec45c2",
  "lineage/auth-dev-preview-20261006-forward108.json": "cf892973f467aa1260aeb5acd17941b5a8e1ca11ff7c61282528b20c41295eba",
  "lineage/verify-effective-capabilities.sql": "efeddf3d398eef8f6b47e1b1c5820f9ee5f551a7404e65135b5a4e0c70157944",
  "lineage/verify-auth108-recovery-bindings.sql": "5a719632d28d31336ad66aad57d6a97578574e2d1b676e3b9dc6119b473f609e",
  "0108_preview_recovery_verified_bindings.sql": "3a3e4ab7178aecf98dfce25523f23b4f2caecd9bb2054f9c950ba8f88d34789f",
  "compatibility/auth-dev-20261006/0025_evaluator_domain_refusal_receipts.sql": "48361826289fa9eec6764993a4da8e775492a158d3bd017c0a9122e374044e5c",
  "compatibility/auth-dev-20261006/0029_evaluator_dev_menu_grants.sql": "d248e724838094a21f61cc62fd2e733ff7eb7473eafd2b840041d15b3201d45b",
  "compatibility/auth-dev-20261006/0093_billing_runtime_role.sql": "253d188697be7f16054c047834819f9f15dfaddbee32556a3e2c4c10696cbe68"
});
/** Dev's merged 0110 (#101, origin/dev 20dafdd87). F10 must not change one byte of these either. */
const MERGED_110: Readonly<Record<string, string>> = Object.freeze({
  "0110_account_erasure_public_debates.sql": "c650b2bec01921dc96af83a1223896a021aa60e5d00a93683f37cb379305caab",
  "lineage/auth-dev-preview-20261006-forward110.json": "aab6bee30ee55b07116c21a25701af9af33f715caf5103a0b5c82f1fd77999d2",
  "lineage/verify-dpd110-erasure-bindings.sql": "f3ae5058e531c40373a9c5017afe13abc9066db5ad4bf85063cc5f1ccb8eea6b"
});
/** What a failure of the chain's own list says: the tests keep one list of the steps, and a new step adds its line there. */
const CHAIN_LIST_HINT = "the chain differs from the tests' list of its steps: add the new step's line to tests/support/forward-chain-steps.ts";
/** The README lists the steps in one sentence: a step is joined to the one before it by a comma, or by "and" while it is the last. */
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const listedAfter = (before: string, step: string): RegExp => new RegExp(`${escaped(before)}(?:,| and) ${escaped(step)}`, "u");

describe("F10: NETOPIA's migration is the forward step 0111 after dev's 0110 (PR-54, PR-58)", () => {
  it("keeps every sealed byte of dev's lineage, its recipe's sources included", async () => {
    for (const [path, digest] of Object.entries(SEALED)) expect(sha256(await bytesOf(path)), path).toBe(digest);
    const recipe = JSON.parse((await bytesOf("lineage/auth-dev-20261006.json")).toString("utf8")) as {
      sources: Array<{ name: string; sha256: string }>;
    };
    for (const source of recipe.sources) expect(sha256(await bytesOf(source.name)), source.name).toBe(source.sha256);
    for (const [path, digest] of Object.entries(MERGED_110)) expect(sha256(await bytesOf(path)), path).toBe(digest);
  });

  it("chains 0111 to the recipe, to 0110's manifest and to the verifier in force after 0110 (the sealed one)", async () => {
    const plan = await loadMigrationPlan();
    expect(plan.forward110.name).toBe("0110_account_erasure_public_debates.sql");
    // The auth DB batch (0112) follows 0111, Part C's 0113 follows it, role rotation's 0114 follows 0113, the data
    // export's 0115 follows 0114 (V-41), the mail locale (0116) follows 0115 (S01-C05), the debate shape's map (0117)
    // follows 0116, the language check's site cost (0118) follows 0117, the reclaim resume (0119) follows 0118, then the
    // reply measures (0120, spec 2026-10-15), then the engine verdict (0121, spec 2026-10-15 engine redesign R2), then
    // the engine's map answer step (0122, spec 2026-10-15 engine redesign R3), then the side-by-side releases (0123,
    // spec 2026-10-21 side-by-side uploads), then the settings activation (0124, side-by-side spec §13), then the
    // Italy-specific approval (0125, mission italy-clause-approval), then every later step in the order
    // tests/support/forward-chain-steps.ts lists (migrations/lineage/README.md).
    expect(plan.forwardChain.map((step) => step.name), CHAIN_LIST_HINT).toEqual([...FORWARD_STEPS]);
    const [step] = plan.forwardChain;
    // 0110 runs the sealed effective-capability verifier after its SQL (applyForward110) and its own manifest names it
    // as its base verifier: after 0110, the sealed verifier is the one in force.
    const manifest110 = JSON.parse((await bytesOf("lineage/auth-dev-preview-20261006-forward110.json")).toString("utf8"));
    expect(manifest110.baseVerifierSha256).toBe(plan.manifest.effectiveCapabilityVerifier.executableSha256);
    expect(manifest110.chain).toBe(plan.forward108.name);
    const manifest = JSON.parse((await bytesOf("lineage/billing-netopia-forward111.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "billing-netopia-forward111-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0110_account_erasure_public_debates.sql",
        manifestSha256: plan.forward110.manifestSha256,
        verifierSha256: plan.manifest.effectiveCapabilityVerifier.executableSha256
      },
      migration: { name: "0111_billing_netopia.sql", sha256: sha256(await bytesOf("0111_billing_netopia.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(plan.forward110.manifestSha256).toBe(sha256(await bytesOf("lineage/auth-dev-preview-20261006-forward110.json")));
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/billing-netopia-forward111.json")));
    expect(step!.previousName).toBe(plan.forward110.name);
    expect(step!.previousManifestSha256).toBe(plan.forward110.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(plan.manifest.effectiveCapabilityVerifier.executableSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    const files = (await readdir(MIGRATIONS)).filter((name) => /^\d+.*\.sql$/u.test(name)).sort();
    expect(files).toEqual([...plan.manifest.order, plan.forward108.name, plan.forward110.name, ...plan.forwardChain.map((entry) => entry.name)].sort());
    expect(files).not.toContain("0096_billing_netopia.sql");
    expect(files).not.toContain("0109_billing_netopia.sql");
    for (const old of ["lineage/billing-netopia-forward109.json", "lineage/verify-effective-capabilities-109.sql"]) {
      await expect(bytesOf(old)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  // The tests keep one list of the chain's steps (tests/support/forward-chain-steps.ts) and read the whole chain, its last
  // step and the steps after any one of them from it. These two cases and the one above hold that list to the chain
  // itself, so a new step turns them red on purpose until its line is added there.
  it("names in its STEPS, in order, the loader of every step the tests list, and nothing more", async () => {
    const source = await readFile(new URL("migration-forward-chain.ts", DB_SOURCE), "utf8");
    expect(source, CHAIN_LIST_HINT).toContain(`const STEPS:readonly StepLoader[]=Object.freeze([${stepsLiteralFrom(FORWARD_STEPS[0]!)}`);
  });

  it("gives each step the n1 header the tests' list says: none up to 0122, then expand or drained, each keeping the verifier but 0130", async () => {
    const plan = await loadMigrationPlan();
    expect(plan.forwardChain.map(({ name, n1 }) => ({ name, expand: n1.expand, drained: n1.drained, keepsVerifier: n1.keepsVerifier,
      outsideTransaction: n1.outsideTransaction })), CHAIN_LIST_HINT)
      .toEqual(FORWARD_STEPS.map((name) => ({ name, ...n1Of(name), outsideTransaction: outsideTransactionOf(name) })));
  });

  it("chains Part C's 0113 after dev's 0112: the recipe, 0112's manifest and the effective verifier 0112 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, batch, step] = plan.forwardChain;
    expect(plan.forwardChain.map((entry) => entry.name)).toEqual([...FORWARD_STEPS]);
    // The verifier in force after 0112 is the one 0112's manifest names (it adds no billing object): 0111's.
    const batchManifest = JSON.parse((await bytesOf("lineage/auth-db-batch-forward.json")).toString("utf8"));
    expect(batchManifest.verifier.path).toBe("lineage/verify-effective-capabilities-111.sql");
    expect(batch!.verifierSha256).toBe(sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")));
    expect(batch!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/billing-price-currencies-forward0113.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "billing-price-currencies-forward0113-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0112_auth_db_batch.sql",
        manifestSha256: sha256(await bytesOf("lineage/auth-db-batch-forward.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0113_billing_price_currencies.sql", sha256: sha256(await bytesOf("0113_billing_price_currencies.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/billing-price-currencies-forward0113.json")));
    expect(step!.previousName).toBe(batch!.name);
    expect(step!.previousManifestSha256).toBe(batch!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(batch!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the quote's column and the three CHECKs, compared on every replay); it has no
    // supplemental verifier of its own.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains role rotation's 0114 after 0113: the recipe, 0113's manifest and the effective verifier 0113 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, , partC, step] = plan.forwardChain;
    expect(plan.forwardChain.map((entry) => entry.name)).toEqual([...FORWARD_STEPS]);
    expect(partC!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/role-rotation-forward0114.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "role-rotation-forward0114-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0113_billing_price_currencies.sql",
        manifestSha256: sha256(await bytesOf("lineage/billing-price-currencies-forward0113.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0114_role_rotation.sql", sha256: sha256(await bytesOf("0114_role_rotation.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/role-rotation-forward0114.json")));
    expect(step!.previousName).toBe(partC!.name);
    expect(step!.previousManifestSha256).toBe(partC!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(partC!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the pin table's columns, the story column, the disclosure's per-role reasons and the twelve CHECKs, compared on
    // every replay); it has no supplemental verifier of its own.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains the debate shape's map 0117 after 0116: the recipe, 0116's manifest and the effective verifier 0116 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, , , , , mailLocale, step] = plan.forwardChain;
    expect(plan.forwardChain.map((entry) => entry.name)).toEqual([...FORWARD_STEPS]);
    expect(mailLocale!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/debate-shape-map-forward0117.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "debate-shape-map-forward0117-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0116_mail_locale.sql",
        manifestSha256: sha256(await bytesOf("lineage/mail-locale-forward0116.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0117_debate_shape_map.sql", sha256: sha256(await bytesOf("0117_debate_shape_map.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/debate-shape-map-forward0117.json")));
    expect(step!.previousName).toBe(mailLocale!.name);
    expect(step!.previousManifestSha256).toBe(mailLocale!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(mailLocale!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the three map tables and the carriers' four guard functions, compared on every
    // replay); it has no supplemental verifier of its own.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains the language check's site cost 0118 after 0117: the recipe, 0117's manifest and the effective verifier 0117 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, , , , , , mapStep, step] = plan.forwardChain;
    expect(plan.forwardChain.map((entry) => entry.name)).toEqual([...FORWARD_STEPS]);
    expect(mapStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/language-check-spend-forward0118.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "language-check-spend-forward0118-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0117_debate_shape_map.sql",
        manifestSha256: sha256(await bytesOf("lineage/debate-shape-map-forward0117.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0118_language_check_spend.sql", sha256: sha256(await bytesOf("0118_language_check_spend.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/language-check-spend-forward0118.json")));
    expect(step!.previousName).toBe(mapStep!.name);
    expect(step!.previousManifestSha256).toBe(mapStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(mapStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the one writer's definition, owner and ACL, and the two CHECKs on
    // ledger.model_spend, compared on every replay); it has no supplemental verifier of its own.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains the reclaim resume 0119 after 0118: the recipe, 0118's manifest and the effective verifier 0118 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, , , , , , , languageStep, step] = plan.forwardChain;
    expect(plan.forwardChain.map((entry) => entry.name)).toEqual([...FORWARD_STEPS]);
    expect(languageStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/reclaim-resume-forward0119.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "reclaim-resume-forward0119-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0118_language_check_spend.sql",
        manifestSha256: sha256(await bytesOf("lineage/language-check-spend-forward0118.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0119_reclaim_resume.sql", sha256: sha256(await bytesOf("0119_reclaim_resume.sql")) },
      verifier: {
        path: "lineage/verify-effective-capabilities-111.sql",
        sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/reclaim-resume-forward0119.json")));
    expect(step!.previousName).toBe(languageStep!.name);
    expect(step!.previousManifestSha256).toBe(languageStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(languageStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the two trigger functions, core.node's guard trigger with 0000's reject_mutation
    // absent, the runtime's rights on core.node, and core.map_position_repoint whole, compared on every replay); it has
    // no supplemental verifier of its own.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains the reply measures 0120 after 0119: the recipe, 0119's manifest and the effective verifier 0119 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const [netopia, , , , , , , , reclaimStep, step] = plan.forwardChain;
    const names = plan.forwardChain.map((entry) => entry.name);
    expect(names.indexOf("0120_reply_measures.sql")).toBe(names.indexOf("0119_reclaim_resume.sql") + 1);
    expect(reclaimStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/reply-measures-forward0120.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "reply-measures-forward0120-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0119_reclaim_resume.sql",
        manifestSha256: sha256(await bytesOf("lineage/reclaim-resume-forward0119.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0120_reply_measures.sql", sha256: sha256(await bytesOf("0120_reply_measures.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-111.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/reply-measures-forward0120.json")));
    expect(step!.previousName).toBe(reclaimStep!.name);
    expect(step!.previousManifestSha256).toBe(reclaimStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(reclaimStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("chains the engine verdict 0121 after 0120: the recipe, 0120's manifest and the effective verifier 0120 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const netopia = plan.forwardChain[0];
    const names = plan.forwardChain.map((entry) => entry.name);
    const replyStep = plan.forwardChain[names.indexOf("0120_reply_measures.sql")];
    const step = plan.forwardChain[names.indexOf("0121_engine_verdict.sql")];
    expect(names.indexOf("0121_engine_verdict.sql")).toBe(names.indexOf("0120_reply_measures.sql") + 1);
    expect(replyStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/engine-verdict-forward0121.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "engine-verdict-forward0121-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0120_reply_measures.sql",
        manifestSha256: sha256(await bytesOf("lineage/reply-measures-forward0120.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0121_engine_verdict.sql", sha256: sha256(await bytesOf("0121_engine_verdict.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-111.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/engine-verdict-forward0121.json")));
    expect(step!.previousName).toBe(replyStep!.name);
    expect(step!.previousManifestSha256).toBe(replyStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(replyStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the two tables whole, the four functions); no supplemental verifier.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("supersedes the sealed verifier with NETOPIA's nine tables and two purges, and nothing else", async () => {
    const sealed = (await bytesOf("lineage/verify-effective-capabilities.sql")).toString("utf8");
    const superseding = (await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8");
    for (const table of ["payment_notice", "payment_notice_raw", "notice_quarantine", "payment_notice_outcome", "card_token",
      "card_token_revocation", "hosted_payment", "status_read", "tool_order"]) {
      expect(sealed).not.toContain(`'${table}'`);
      expect(superseding).toContain(`'${table}'`);
    }
    for (const purge of ["billing.purge_short_lived(timestamptz)", "billing.purge_revoked_card_tokens(timestamptz)"]) {
      expect(sealed).not.toContain(purge);
      expect(superseding).toContain(purge);
    }
    // Every refusal the sealed verifier raises is raised by its successor too.
    const codes = (sql: string): string[] => [...new Set([...sql.matchAll(/RAISE EXCEPTION '([A-Z0-9_]+)/gu)].map((match) => match[1]!))].sort();
    expect(codes(superseding)).toEqual(expect.arrayContaining(codes(sealed)));
  });

  it("documents how the next step (0112, the auth DB batch) joins the chain after 0111 without touching earlier files", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    for (const needle of ["0110", "0111", "0112", "billing-netopia-forward111.json", "verify-effective-capabilities-111.sql",
      "packages/db/src/migration-forward-chain.ts", "packages/db/src/migration-forward111.ts",
      "packages/db/src/migration-forward110.ts"]) expect(readme).toContain(needle);
    expect(readme).not.toMatch(/0109|forward109|-109/u);
  });

  it("documents Part C's 0113 as the step after 0112, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Part C's prices (0113)"));
    expect(section.startsWith("## Part C's prices (0113)")).toBe(true);
    for (const needle of ["0112", "auth-db-batch-forward.json", "billing-price-currencies-forward0113.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0113.ts", "MIGRATION_FORWARD0113_",
      "replayVerifierSql", "`STEPS`",
      // C5a fix round 1: unlike the batch's, 0113's number is in its guard, its loader's names and its refusal prefix.
      "`$billing_0113_requires$`", "`BILLING_0113_REQUIRES_0111`", "`loadForward0113`", "`VERSION` and `MANIFEST_PATH`",
      "rename every file and constant that carries the number"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(section.slice(0, section.indexOf("\n## ", 1))).not.toContain("Its number lives only in");
    expect(readme).not.toContain("else renumbered 0112");
  });

  it("documents role rotation's 0114 as the step after 0113, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Role rotation (0114)"));
    expect(section.startsWith("## Role rotation (0114)")).toBe(true);
    for (const needle of ["0113", "0114_role_rotation.sql", "role-rotation-forward0114.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0114.ts", "replayVerifierSql",
      "core.run_role_rotation", "serve.answer_story.storyteller_repairs", "renumber",
      // Task 11: the disclosure's fallback reason per role.
      "serve.serve_disclosure", "ROLE_UNAVAILABLE"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("role rotation (0114, below) the fourth");
  });

  it("documents the debate shape's map 0117 as the step after 0116, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The debate shape map (0117)"));
    expect(section.startsWith("## The debate shape map (0117)")).toBe(true);
    for (const needle of ["0116", "0117_debate_shape_map.sql", "debate-shape-map-forward0117.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0117.ts", "replayVerifierSql",
      "core.map_item", "core.map_choice", "core.map_position", "MIGRATION_FORWARD0117_", "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the data export (0115, V-41) the fifth, the mail locale (0116, below) the sixth, the debate shape's map (0117, below) the seventh");
  });

  it("documents the language check's site cost 0118 as the step after 0117, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The language check's site cost (0118)"));
    expect(section.startsWith("## The language check's site cost (0118)")).toBe(true);
    for (const needle of ["0117", "0118_language_check_spend.sql", "language-check-spend-forward0118.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0118.ts", "replayVerifierSql",
      "ledger.record_language_check_spend", "LANGUAGE_CHECK", "MIGRATION_FORWARD0118_", "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the debate shape's map (0117, below) the seventh, the language check (0118, below) the eighth");
  });

  it("documents the reclaim resume 0119 as the step after 0118, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The reclaim resume (0119)"));
    expect(section.startsWith("## The reclaim resume (0119)")).toBe(true);
    for (const needle of ["0118", "0119_reclaim_resume.sql", "reclaim-resume-forward0119.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0119.ts", "replayVerifierSql",
      "core.map_position_repoint", "core.reject_node_mutation_except_retire()", "reject_mutation_except_retire",
      "generation_status", "NODE_RETIRE_AFTER_ANSWER", "MIGRATION_FORWARD0119_", "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the language check (0118, below) the eighth, the reclaim resume (0119, below) the ninth");
  });

  it("documents the reply measures 0120 as the step after 0119, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The reply measures (0120)"));
    expect(section.startsWith("## The reply measures (0120)")).toBe(true);
    for (const needle of ["0119", "0120_reply_measures.sql", "reply-measures-forward0120.json", "verify-effective-capabilities-111.sql",
      "packages/db/src/migration-forward0120.ts", "replayVerifierSql", "reply_repairs", "MIGRATION_FORWARD0120_", "`STEPS`", "renumber",
      "core.read_terminal_recorded_facts(uuid)", "REPAIR:STRUCTURE:"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the reclaim resume (0119, below) the ninth, the reply measures (0120, below) the tenth");
  });

  it("documents the engine verdict 0121 as the step after 0120, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The engine verdict (0121)"));
    expect(section.startsWith("## The engine verdict (0121)")).toBe(true);
    for (const needle of ["0120", "0121_engine_verdict.sql", "engine-verdict-forward0121.json", "verify-effective-capabilities-111.sql",
      "packages/db/src/migration-forward0121.ts", "replayVerifierSql", "ledger.verdict_vote", "SPLIT", "MIGRATION_FORWARD0121_",
      "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the reply measures (0120, below) the tenth, the engine verdict (0121, below) the eleventh");
  });

  it("chains the engine's map answer step 0122 after 0121: the recipe, 0121's manifest and the effective verifier 0121 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const netopia = plan.forwardChain[0];
    const names = plan.forwardChain.map((entry) => entry.name);
    const verdictStep = plan.forwardChain[names.indexOf("0121_engine_verdict.sql")];
    const step = plan.forwardChain[names.indexOf("0122_engine_map_check.sql")];
    expect(names.indexOf("0122_engine_map_check.sql")).toBe(names.indexOf("0121_engine_verdict.sql") + 1);
    expect(verdictStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/engine-map-check-forward0122.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "engine-map-check-forward0122-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0121_engine_verdict.sql",
        manifestSha256: sha256(await bytesOf("lineage/engine-verdict-forward0121.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0122_engine_map_check.sql", sha256: sha256(await bytesOf("0122_engine_map_check.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-111.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/engine-map-check-forward0122.json")));
    expect(step!.previousName).toBe(verdictStep!.name);
    expect(step!.previousManifestSha256).toBe(verdictStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(verdictStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // Its checks are its postcondition (the two tables whole); no supplemental verifier.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("documents the engine's map answer step 0122 as the step after 0121, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The engine's map answer step (0122)"));
    expect(section.startsWith("## The engine's map answer step (0122)")).toBe(true);
    for (const needle of ["0121", "0122_engine_map_check.sql", "engine-map-check-forward0122.json", "verify-effective-capabilities-111.sql",
      "packages/db/src/migration-forward0122.ts", "replayVerifierSql", "core.map_answer_check", "MIGRATION_FORWARD0122_", "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the engine verdict (0121, below) the eleventh, the engine's map answer step (0122, below) the twelfth");
  });

  it("chains 0124 after 0123: the recipe, 0123's manifest and the effective verifier 0123 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const netopia = plan.forwardChain[0];
    const names = plan.forwardChain.map((entry) => entry.name);
    const releasesStep = plan.forwardChain[names.indexOf("0123_side_by_side_releases.sql")];
    const step = plan.forwardChain[names.indexOf("0124_settings_activation.sql")];
    expect(names.indexOf("0124_settings_activation.sql")).toBe(names.indexOf("0123_side_by_side_releases.sql") + 1);
    expect(releasesStep!.verifierSha256).toBe(netopia!.verifierSha256);
    const manifest = JSON.parse((await bytesOf("lineage/settings-activation-forward0124.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "settings-activation-forward0124-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0123_side_by_side_releases.sql",
        manifestSha256: sha256(await bytesOf("lineage/side-by-side-releases-forward0123.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0124_settings_activation.sql", sha256: sha256(await bytesOf("0124_settings_activation.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-111.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/settings-activation-forward0124.json")));
    expect(step!.previousName).toBe(releasesStep!.name);
    expect(step!.previousManifestSha256).toBe(releasesStep!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(releasesStep!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-111.sql")).toString("utf8"));
    // The first expand step after the drained 0123: its header says expand and keeps-verifier, as its manifest agrees.
    expect(step!.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    // Its checks are its postcondition (the three tables and the ten functions whole); no supplemental verifier.
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("documents 0124 as the step after 0123, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The settings activation (0124)"));
    expect(section.startsWith("## The settings activation (0124)")).toBe(true);
    for (const needle of ["0123", "0124_settings_activation.sql", "settings-activation-forward0124.json", "verify-effective-capabilities-111.sql",
      "packages/db/src/migration-forward0124.ts", "replayVerifierSql", "register.settings_activation", "register.release_switch_settings_hook",
      "-- n1: expand", "MIGRATION_FORWARD0124_", "`STEPS`", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the side-by-side releases (0123, below) the thirteenth, the settings activation (0124, below) the fourteenth");
  });

  it("chains the synthesis check 0126 after 0125: the recipe, 0125's manifest and the effective verifier 0125 keeps (0111's)", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0126");
    const prior = atStep(plan.forwardChain, "0125");
    expect(step?.name).toBe("0126_synthesis_check.sql");
    expect(prior?.name).toBe("0125_italy_specific_approval.sql");
    const manifest = JSON.parse((await bytesOf("lineage/synthesis-check-forward0126.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "synthesis-check-forward0126-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0125_italy_specific_approval.sql",
        manifestSha256: sha256(await bytesOf("lineage/italy-specific-approval-forward0125.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
      },
      migration: { name: "0126_synthesis_check.sql", sha256: sha256(await bytesOf("0126_synthesis_check.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-111.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/synthesis-check-forward0126.json")));
    expect(step!.previousManifestSha256).toBe(prior!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(prior!.verifierSha256);
    expect(step!.replayVerifierSql).toBeUndefined();
  });

  it("documents the synthesis check 0126 as the step after 0125, with its manifest, its loader and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The synthesis check (0126)"));
    expect(section.startsWith("## The synthesis check (0126)")).toBe(true);
    const own = section.slice(0, section.indexOf("\n## ", 1));
    for (const needle of ["0125", "0126_synthesis_check.sql", "synthesis-check-forward0126.json",
      "packages/db/src/migration-forward0126.ts", "MIGRATION_FORWARD0126_", "replayVerifierSql",
      "verify-effective-capabilities-111.sql", "synthesis_check_request", "synthesis_check_attempt",
      "synthesis_check_result", "synthesis_check_inheritance", "synthesis_check_removal_request",
      "synthesis_check_removal_notice", "synthesis_check_erasure_binding", "SYNTHESIS_CHECK",
      "debateai_erasure_runtime", "renumber", "`STEPS`"
    ]) expect(own, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the settings activation (0124, below) the fourteenth, the Italy-specific approval (0125, below) the fifteenth, the synthesis check (0126, below) the sixteenth, the publication review (0127, below) the seventeenth, the threat reports (0128, below) the eighteenth, the support answer scope (0129, below) the nineteenth, row-level security (0130, below) the twentieth, the V4 account memory (0131, below) the twenty-first, the web evidence store (0132, below) the twenty-second, the investigations (0133, below) the twenty-third, the dig model with the month pause (0134, below) the twenty-fourth, the dig picks (0135, below) the twenty-fifth, the investigation reports (0136, below) the twenty-sixth, the public debates (0137, below) the twenty-seventh, the tree updates (0138, below) the twenty-eighth, the passage retention (0139, below) the twenty-ninth, the funded spend kinds (0140, below) the thirtieth, the path suggestions (0141, below) the thirty-first, the team's one limit (0142, below) the thirty-second, the hand-over (0143, below) the thirty-third, the small AI's quota charge (0144, below) the thirty-fourth, the pages waiting after \"Add to researched\" (0145, below) the thirty-fifth, the Owner's allowances for team members (0146, below) the thirty-sixth, the public tree (0147, below) the thirty-seventh, an erased account keeping its public debates (0148, below) the thirty-eighth, a funded person's public report in the team's month (0149, below) the thirty-ninth, a public debate under review (0150, below) the fortieth, the Report button with the sealed originals' six months (0151, below) the forty-first and a reporter's own reports in their export with what the AI checks on public rows used (0152, below) the forty-second");
  });

  it("0127 is followed by 0128 and its previous is 0126", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0127");
    expect(step?.name).toBe("0127_publication_review.sql");
    expect(plan.forwardChain[plan.forwardChain.indexOf(step!) + 1]?.name).toBe("0128_threat_reports.sql");
    expect(step?.previousName).toBe("0126_synthesis_check.sql");
  });

  it("0127's manifest binds 0126's manifest and effective verifier SHA-256", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0127");
    const prior = atStep(plan.forwardChain, "0126");
    expect(step?.name).toBe("0127_publication_review.sql");
    const manifest = JSON.parse((await bytesOf("lineage/publication-review-forward0127.json")).toString("utf8"));
    expect(manifest.previous).toEqual({
      name: "0126_synthesis_check.sql",
      manifestSha256: sha256(await bytesOf("lineage/synthesis-check-forward0126.json")),
      verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-111.sql"))
    });
    expect(step?.previousManifestSha256).toBe(prior?.manifestSha256);
    expect(step?.previousVerifierSha256).toBe(prior?.verifierSha256);
  });

  

  it("chains 0178 after 0177: the recipe, 0177's manifest and the effective verifier 0177 keeps (0130's)", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const prior = plan.forwardChain[names.indexOf("0177_erased_owner_unlinked.sql")];
    const step = plan.forwardChain[names.indexOf("0178_security_fixes_run3.sql")];
    expect(names.indexOf("0178_security_fixes_run3.sql")).toBe(names.indexOf("0177_erased_owner_unlinked.sql") + 1);
    expect(prior!.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    const manifest = JSON.parse((await bytesOf("lineage/security-fixes-run3-forward0178.json")).toString("utf8"));
    expect(manifest).toEqual({
      version: "security-fixes-run3-forward0178-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0177_erased_owner_unlinked.sql",
        manifestSha256: sha256(await bytesOf("lineage/erased-owner-unlinked-forward0177.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql"))
      },
      migration: { name: "0178_security_fixes_run3.sql", sha256: sha256(await bytesOf("0178_security_fixes_run3.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) }
    });
    expect(step!.manifestSha256).toBe(sha256(await bytesOf("lineage/security-fixes-run3-forward0178.json")));
    expect(step!.previousName).toBe(prior!.name);
    expect(step!.previousManifestSha256).toBe(prior!.manifestSha256);
    expect(step!.previousVerifierSha256).toBe(prior!.verifierSha256);
    expect(step!.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-130.sql")).toString("utf8"));
    expect(step!.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    // Its checks are its postcondition (one group per section); no supplemental verifier.
    expect(step!.replayVerifierSql).toBeUndefined();
    // One section per issue, each opened by its header line; NV-16 first, NV-50 last.
    const sections = [...step!.sql.matchAll(/^-- ==== \[([A-Za-z0-9-]+)\] \S.* ====$/gmu)].map((match) => match[1]);
    expect(sections.at(0)).toBe("NV-16");
    expect(sections.at(-1)).toBe("NV-50");
  });

  it("widens the shared spend-source list in 0178 from 0158's, keeping every source the steps before it added (NV-50 after the V4 line)", async () => {
    // The merge onto origin/dev 64ef40c21: 0126 and 0128 replace the shared list before 0131 runs, so NV-50's
    // replacement must keep their SYNTHESIS_CHECK and QUESTION_CHECK or a later synthesis or question check is refused.
    // On the V4 line the list was replaced again by 0134, 0136, 0137, 0144 and last by 0158, so 0178 keeps 0158's list
    // whole, and no step between 0158 and 0178 replaces it.
    const sources = (sql: string, notValid: boolean) => [...sql.matchAll(notValid
      ? /ADD CONSTRAINT model_spend_spend_source_check\s+CHECK \(spend_source IN \(([^)]+)\)\) NOT VALID;/gu
      : /ADD CONSTRAINT model_spend_spend_source_check CHECK \(spend_source IN \(([^)]+)\)\)/gu)].map((match) => match[1]!.match(/'[^']+'/gu));
    const newest = sources((await bytesOf("0158_pre_start_charge.sql")).toString("utf8"), true);
    const security = sources((await bytesOf("0178_security_fixes_run3.sql")).toString("utf8"), true);
    expect(newest).toHaveLength(1);
    expect(security).toHaveLength(1);
    expect(security[0]).toEqual([...newest[0]!, "'RUN_UNANSWERED'", "'STORY_UNANSWERED'"]);
    for (const name of stepsAfter("0158").filter((step) => step < "0178")) {
      expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/ADD CONSTRAINT model_spend_spend_source_check/u);
    }
  });

  it("documents 0178 as the step after 0177, with its manifest, its loader, its sections and the verifier it keeps", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The security fixes of audit run 3 (0178)"));
    expect(section.startsWith("## The security fixes of audit run 3 (0178)")).toBe(true);
    for (const needle of ["0177", "0178_security_fixes_run3.sql", "security-fixes-run3-forward0178.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0178.ts", "replayVerifierSql", "-- ==== [<issue id>] <short title> ====", "`SECTIONS`",
      "MIGRATION_FORWARD0178_SECTIONS", "identity.mfa_recovery_start_bounded", "-- n1: expand", "MIGRATION_FORWARD0178_", "`STEPS`", "renumber",
      "core.legacy_claim_admit", "identity.resend_email_change_bounded", "identity.totp_login_admit",
      "identity.password_reset_start_guarded", "identity.create_social_account_v2", "identity.finish_social_callback_v2",
      "erasure_reconcile.prepare_private_run_erasure", "SYNTHESIS_CHECK", "QUESTION_CHECK", "PRE_START"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "leaving its debates (0177, below) the sixty-seventh, the security fixes of audit run 3 (0178, below) the sixty-eighth, the three recovery notice due indexes (0179, 0180 and 0181, below) the sixty-ninth to seventy-first");
  });

  it("chains the three notice due indexes after 0178 as outside-transaction steps (NV-38)", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const due = [
      ["0179_password_reset_notice_due.sql", "password-reset-notice-due-forward0179", "password_reset_notice", "lineage/security-fixes-run3-forward0178.json"],
      ["0180_backup_email_notice_due.sql", "backup-email-notice-due-forward0180", "backup_email_notice", "lineage/password-reset-notice-due-forward0179.json"],
      ["0181_mfa_recovery_notice_due.sql", "mfa-recovery-notice-due-forward0181", "mfa_recovery_notice", "lineage/backup-email-notice-due-forward0180.json"]
    ] as const;
    const securityFixes = plan.forwardChain[names.indexOf("0178_security_fixes_run3.sql")]!;
    expect(names.slice(names.indexOf("0178_security_fixes_run3.sql") + 1, names.indexOf("0178_security_fixes_run3.sql") + 4)).toEqual(due.map(([name]) => name));
    let previous = securityFixes;
    for (const [name, stem, table, previousManifest] of due) {
      const step = plan.forwardChain[names.indexOf(name)]!;
      expect(step.n1, name).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: true,
        concurrentIndex: { schema: "identity", table, name: `${table}_due` } });
      expect(JSON.parse((await bytesOf(`lineage/${stem}.json`)).toString("utf8")), name).toEqual({
        version: `${stem}-v1`,
        baseRecipeSha256: plan.recipeSha256,
        previous: { name: previous.name, manifestSha256: sha256(await bytesOf(previousManifest)), verifierSha256: securityFixes.verifierSha256 },
        migration: { name, sha256: sha256(await bytesOf(name)) },
        verifier: { path: securityFixes.verifierPath, sha256: securityFixes.verifierSha256 }
      });
      expect(step.manifestSha256).toBe(sha256(await bytesOf(`lineage/${stem}.json`)));
      expect(step.previousName).toBe(previous.name);
      expect(step.previousManifestSha256).toBe(previous.manifestSha256);
      expect(step.verifierSha256).toBe(securityFixes.verifierSha256);
      expect(step.replayVerifierSql).toBeUndefined();
      previous = step;
    }
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Recovery notice due indexes (0179-0181)"));
    expect(section.startsWith("## Recovery notice due indexes (0179-0181)")).toBe(true);
    for (const needle of [...due.flatMap(([name, stem]) => [name, `${stem}.json`]), "packages/db/src/migration-forward-concurrent-index.ts",
      "packages/db/src/migration-forward0179.ts", "packages/db/src/migration-forward0180.ts", "packages/db/src/migration-forward0181.ts",
      "-- n1: outside-transaction", "-- n1: keeps-verifier", "replayVerifierSql", "previous.manifestSha256", "MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
  });

  it("chains the MFA recovery control user index 0182 after 0181 as an outside-transaction step (NV-15, NV-16)", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The one index NV-15's account-level failure count and NV-16's per-destination start count both read by user_id,
    // built concurrently after the three notice due indexes on the same shared loader. Found by name: later steps follow it.
    const at = names.indexOf("0182_mfa_recovery_control_user_started.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0181_mfa_recovery_notice_due.sql", "0182_mfa_recovery_control_user_started.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const securityFixes = plan.forwardChain[names.indexOf("0178_security_fixes_run3.sql")]!;
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: true,
      concurrentIndex: { schema: "identity", table: "mfa_recovery_control", name: "mfa_recovery_control_user_started" } });
    expect(step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--"))).toEqual([
      "CREATE INDEX CONCURRENTLY IF NOT EXISTS mfa_recovery_control_user_started ON identity.mfa_recovery_control(user_id,email_expires_at);"]);
    expect(JSON.parse((await bytesOf("lineage/mfa-recovery-control-user-started-forward0182.json")).toString("utf8"))).toEqual({
      version: "mfa-recovery-control-user-started-forward0182-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: sha256(await bytesOf("lineage/mfa-recovery-notice-due-forward0181.json")), verifierSha256: securityFixes.verifierSha256 },
      migration: { name: step.name, sha256: sha256(await bytesOf(step.name)) },
      verifier: { path: securityFixes.verifierPath, sha256: securityFixes.verifierSha256 }
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/mfa-recovery-control-user-started-forward0182.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(securityFixes.verifierSha256);
    expect(step.replayVerifierSql).toBeUndefined();
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The MFA recovery control user index (0182)"));
    expect(section.startsWith("## The MFA recovery control user index (0182)")).toBe(true);
    for (const needle of ["0182_mfa_recovery_control_user_started.sql", "mfa-recovery-control-user-started-forward0182.json",
      "packages/db/src/migration-forward0182.ts", "packages/db/src/migration-forward-concurrent-index.ts", "MIGRATION_FORWARD0182_",
      "identity.mfa_recovery_control_user_started", "-- n1: outside-transaction", "-- n1: keeps-verifier", "replayVerifierSql",
      "previous.manifestSha256", "renumber"
    ]) expect(section.slice(0, section.indexOf("\n## ", 1)), needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the three recovery notice due indexes (0179, 0180 and 0181, below) the sixty-ninth to seventy-first, the MFA recovery control user index (0182, below) the seventy-second");
  });

  it("chains the staff re-key permit 0184 after 0183 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The chain head: one table and nine functions, applied inside the step's own transaction like every step but the index builds.
    // Found by name: the reader of the release switches (0185) follows it.
    const at = names.indexOf("0184_staff_rekey_permit.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0183_unfinished_signup_expiry.sql", "0184_staff_rekey_permit.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(previous.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(JSON.parse((await bytesOf("lineage/staff-rekey-permit-forward0184.json")).toString("utf8"))).toEqual({
      version: "staff-rekey-permit-forward0184-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: {
        name: "0183_unfinished_signup_expiry.sql",
        manifestSha256: sha256(await bytesOf("lineage/unfinished-signup-expiry-forward0183.json")),
        verifierSha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql"))
      },
      migration: { name: "0184_staff_rekey_permit.sql", sha256: sha256(await bytesOf("0184_staff_rekey_permit.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) }
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/staff-rekey-permit-forward0184.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSql).toBe((await bytesOf("lineage/verify-effective-capabilities-130.sql")).toString("utf8"));
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    // Its checks are its postcondition (the table and the nine functions, each whole); no supplemental verifier, no amendment.
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toBeUndefined();
    // The loader digests every function and table the SQL creates, and nothing the SQL does not create.
    const loader = await readFile(new URL("migration-forward0184.ts", DB_SOURCE), "utf8");
    const listed = (name: string): string[] => [...loader.slice(loader.indexOf(`const ${name}`), loader.indexOf("];", loader.indexOf(`const ${name}`)))
      .matchAll(/'([a-z_]+\.[a-z_0-9]+)(?:\([^()]*\))?'/gu)].map((match) => match[1]!);
    const created = (pattern: RegExp): string[] => [...step.sql.matchAll(pattern)].map((match) => match[1]!);
    expect(listed("FUNCTIONS").sort()).toEqual(created(/^CREATE OR REPLACE FUNCTION ([a-z_]+\.[a-z_0-9]+)\(/gmu).sort());
    expect(listed("TABLES")).toEqual(created(/^CREATE TABLE IF NOT EXISTS ([a-z_]+\.[a-z_0-9]+) \(/gmu));
    expect(listed("TABLES")).toEqual(["staff.rekey_permit"]);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The staff re-key permit (0184)"));
    expect(section.startsWith("## The staff re-key permit (0184)")).toBe(true);
    for (const needle of ["0183", "0184_staff_rekey_permit.sql", "staff-rekey-permit-forward0184.json", "packages/db/src/migration-forward0184.ts",
      "MIGRATION_FORWARD0184_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "staff.rekey_permit", "staff.arm_rekey", "staff.step_up_prerequisite_v2",
      "staff.begin_owned_webauthn_v2", "staff.read_owned_webauthn_challenge_v2", "staff.complete_owned_webauthn_registration_v2",
      "staff.rekey_key_present", "staff.rekey_permit_current", "staff.rekey_challenge_current", "identity.staff_insert_rekey_webauthn_key"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "a sign-up not finished within 24 hours being deleted (0183, below) the seventy-third, and the staff re-key permit (0184, below) the seventy-fourth");
  });

  it("chains a sign-up not finished within 24 hours being deleted (0183) after 0182 with 0182's manifest and effective verifier, expand, amending no step", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0183");
    const previous = atStep(plan.forwardChain, "0182");
    const manifest = JSON.parse((await bytesOf("lineage/unfinished-signup-expiry-forward0183.json")).toString("utf8"));
    expect(step?.name).toBe("0183_unfinished_signup_expiry.sql");
    expect(previous?.name).toBe("0182_mfa_recovery_control_user_started.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/mfa-recovery-control-user-started-forward0182.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0183_unfinished_signup_expiry.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf ?? []).toEqual([]);
  });

  it("documents a sign-up not finished within 24 hours being deleted (0183) as the seventy-third chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## A sign-up not finished within 24 hours is deleted (0183)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0182", "0183_unfinished_signup_expiry.sql", "unfinished-signup-expiry-forward0183.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0183.ts", "`STEPS`", "`-- n1: expand`", "`-- n1: keeps-verifier`", "`identity.expire_unfinished_signup(uuid)`",
      "`debateai_rls_all_accounts`", "tests/integration/unfinished-signup-expiry-database.test.ts", "renumber"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toMatch(listedAfter("the MFA recovery control user index (0182, below) the seventy-second",
      "a sign-up not finished within 24 hours being deleted (0183, below) the seventy-third"));
  });

  it("chains the reader of the release switches 0185 after 0184 as an expand step that keeps the verifier (the month keeps its numbers)", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One definer, so the API and the runner can tell which plan numbers a person's month started with.
    // Found by name: the preview's approved buyers (0186) follow it.
    const at = names.indexOf("0185_release_history.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0184_staff_rekey_permit.sql", "0185_release_history.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(step.n1).toMatchObject({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false });
    // One function and its owner and grants; no table, no earlier function, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION core.read_release_history()",
      "ALTER FUNCTION core.read_release_history() OWNER TO debateai_release_owner;",
      "REVOKE ALL ON FUNCTION core.read_release_history() FROM PUBLIC;",
      "GRANT EXECUTE ON FUNCTION core.read_release_history() TO debateai_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(JSON.parse((await bytesOf("lineage/release-history-forward0185.json")).toString("utf8"))).toEqual({
      version: "release-history-forward0185-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: sha256(await bytesOf("lineage/staff-rekey-permit-forward0184.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: step.name, sha256: sha256(await bytesOf(step.name)) },
      verifier: { path: previous.verifierPath, sha256: previous.verifierSha256 },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/release-history-forward0185.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.replayVerifierSql).toBeUndefined();
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The reader of the release switches (0185)"));
    expect(section.startsWith("## The reader of the release switches (0185)")).toBe(true);
    for (const needle of ["0185_release_history.sql", "release-history-forward0185.json", "packages/db/src/migration-forward0185.ts",
      "MIGRATION_FORWARD0185_", "core.read_release_history()", "debateai_release_owner", "packages/register/src/billing-plans-in-force.ts",
      "-- n1: expand", "-- n1: keeps-verifier", "replayVerifierSql", "previous.manifestSha256", "renumber"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the staff re-key permit (0184, below) the seventy-fourth, and the reader of the release switches (0185, below) the seventy-fifth");
  });

  it("chains the preview's approved buyers 0186 after 0185 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One table and five functions, and staff.audit_event's event list widened under one reviewed pair.
    // Found by name: the passkeys a sign-in after the first step may use (0187) follow it.
    const at = names.indexOf("0186_preview_buyers.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0185_release_history.sql", "0186_preview_buyers.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/preview-buyers-forward0186.json")).toString("utf8"))).toEqual({
      version: "preview-buyers-forward0186-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0185_release_history.sql", manifestSha256: sha256(await bytesOf("lineage/release-history-forward0185.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0186_preview_buyers.sql", sha256: sha256(await bytesOf("0186_preview_buyers.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/preview-buyers-forward0186.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // No billing relation or function, so 0130's verifier stays in force.
    expect(step.sql.split("\n").filter((line) => !line.startsWith("--")).join("\n")).not.toMatch(/\bbilling\./u);
    // The loader digests every function and table the SQL creates, and the one earlier constraint it widens.
    const loader = await readFile(new URL("migration-forward0186.ts", DB_SOURCE), "utf8");
    const listed = (name: string): string[] => [...loader.slice(loader.indexOf(`const ${name}`), loader.indexOf("];", loader.indexOf(`const ${name}`)))
      .matchAll(/"([a-z_]+\.[a-z_0-9]+)(?:\([^()]*\))?"/gu)].map((match) => match[1]!);
    const created = (pattern: RegExp): string[] => [...step.sql.matchAll(pattern)].map((match) => match[1]!);
    expect(listed("FUNCTIONS").sort()).toEqual(created(/^CREATE OR REPLACE FUNCTION ([a-z_]+\.[a-z_0-9]+)\(/gmu).sort());
    expect(listed("TABLES")).toEqual(created(/^CREATE TABLE IF NOT EXISTS ([a-z_]+\.[a-z_0-9]+) \(/gmu));
    expect(listed("TABLES")).toEqual(["staff.preview_buyer_event"]);
    expect(loader).toContain('[["staff.audit_event", "audit_event_funded_event_type_check"]]');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The preview's approved buyers (0186)"));
    expect(section.startsWith("## The preview's approved buyers (0186)")).toBe(true);
    for (const needle of ["0185", "0186_preview_buyers.sql", "preview-buyers-forward0186.json", "packages/db/src/migration-forward0186.ts",
      "MIGRATION_FORWARD0186_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "staff.preview_buyer_event", "staff.preview_buyer_listed", "staff.preview_buyer_body",
      "staff.read_preview_buyers", "staff.preview_buyer_act", "staff.read_audit_page_v2", "audit_event_funded_event_type_check", "TEAM_GRANT",
      "debateai_billing_runtime", "tests/integration/preview-buyers-0186.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the reader of the release switches (0185, below) the seventy-fifth, and the preview's approved buyers (0186, below) the seventy-sixth");
  });

  it("chains the passkeys a sign-in after the first step may use 0187 after 0186 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the cross-account marker, its owner set by one reviewed DO block. Found by name: the recovery permit (0188) follows it.
    const at = names.indexOf("0187_passkey_allow_credentials.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0186_preview_buyers.sql", "0187_passkey_allow_credentials.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/passkey-allow-credentials-forward0187.json")).toString("utf8"))).toEqual({
      version: "passkey-allow-credentials-forward0187-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0186_preview_buyers.sql", manifestSha256: sha256(await bytesOf("lineage/preview-buyers-forward0186.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0187_passkey_allow_credentials.sql", sha256: sha256(await bytesOf("0187_passkey_allow_credentials.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/passkey-allow-credentials-forward0187.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its one grant; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_consumer_passkey_allow_credentials(p_handle text,p_binding text) RETURNS jsonb",
      "DO $passkey_allow_credentials_owner$",
      "REVOKE ALL ON FUNCTION identity.read_consumer_passkey_allow_credentials(text,text)",
      "GRANT EXECUTE ON FUNCTION identity.read_consumer_passkey_allow_credentials(text,text) TO debateai_rls_all_accounts;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("read_consumer_passkey_allow_credentials");
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $passkey_allow_credentials_owner$");
    const loader = await readFile(new URL("migration-forward0187.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.read_consumer_passkey_allow_credentials(text,text)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The passkeys a sign-in after the first step may use (0187)"));
    expect(section.startsWith("## The passkeys a sign-in after the first step may use (0187)")).toBe(true);
    for (const needle of ["0186", "0187_passkey_allow_credentials.sql", "passkey-allow-credentials-forward0187.json", "packages/db/src/migration-forward0187.ts",
      "MIGRATION_FORWARD0187_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.read_consumer_passkey_allow_credentials(text,text)",
      "identity.read_consumer_passkey_credential", "debateai_rls_all_accounts", "X36", "allowCredentials",
      "tests/integration/consumer-auth-database.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the preview's approved buyers (0186, below) the seventy-sixth, and the passkeys a sign-in after the first step may use (0187, below) the seventy-seventh");
  });

  it("chains the recovery permit 0188 after 0187 as an expand step that keeps 0130's verifier and changes nothing an earlier step checks, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Four tables and twenty-six functions; no earlier object is changed. Found by name: a Free debate the publication
    // check kept private (0189) follows it.
    const at = names.indexOf("0188_recovery_permit.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0187_passkey_allow_credentials.sql", "0188_recovery_permit.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/recovery-permit-forward0188.json")).toString("utf8"))).toEqual({
      version: "recovery-permit-forward0188-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0187_passkey_allow_credentials.sql", manifestSha256: sha256(await bytesOf("lineage/passkey-allow-credentials-forward0187.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0188_recovery_permit.sql", sha256: sha256(await bytesOf("0188_recovery_permit.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/recovery-permit-forward0188.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // An expand step amends nothing: the release before refuses an amendment recorded by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // No billing relation or function, so 0130's verifier stays in force.
    expect(step.sql.split("\n").filter((line) => !line.startsWith("--")).join("\n")).not.toMatch(/\bbilling\./u);
    // The loader digests every function and table the SQL creates.
    const loader = await readFile(new URL("migration-forward0188.ts", DB_SOURCE), "utf8");
    const listed = (name: string): string[] => [...loader.slice(loader.indexOf(`const ${name}`), loader.indexOf("];", loader.indexOf(`const ${name}`)))
      .matchAll(/"([a-z_]+\.[a-z_0-9]+)(?:\([^()]*\))?"/gu)].map((match) => match[1]!);
    const created = (pattern: RegExp): string[] => [...step.sql.matchAll(pattern)].map((match) => match[1]!);
    expect(listed("FUNCTIONS").sort()).toEqual(created(/^CREATE OR REPLACE FUNCTION ([a-z_]+\.[a-z_0-9]+)\(/gmu).sort());
    expect(listed("FUNCTIONS")).toHaveLength(26);
    expect(listed("TABLES")).toEqual(created(/^CREATE TABLE IF NOT EXISTS ([a-z_]+\.[a-z_0-9]+) \(/gmu));
    expect(listed("TABLES")).toEqual(["identity.recovery_permit", "identity.recovery_permit_notice_binding", "identity.recovery_permit_notice", "staff.recovery_permit_decision"]);
    // The list of staff audit events is 0186's, untouched: the step has no statement on staff.audit_event, and a decision's
    // audit row is the existing GRANT event with a reference.
    const statements = step.sql.split("\n").filter((line) => !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/ALTER TABLE staff\.audit_event|audit_event_funded_event_type_check/u);
    expect(statements).toContain("staff.record_mutation(v_operation,'GRANT',v_staff,v_staff,");
    expect(statements).toMatch(/'account-recovery:approved' ELSE 'account-recovery:refused'/u);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The recovery permit (0188)"));
    expect(section.startsWith("## The recovery permit (0188)")).toBe(true);
    for (const needle of ["0186", "0187", "0188_recovery_permit.sql", "recovery-permit-forward0188.json", "packages/db/src/migration-forward0188.ts",
      "MIGRATION_FORWARD0188_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "amendsPostconditionsOf", "previous.manifestSha256", "migration.sha256", "renumber", "MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT",
      "account-recovery:approved", "account-recovery:refused", "staff.read_audit_page_v2", "TEAM_GRANT",
      "debateai_billing_runtime", "debateai_mfa_recovery_runtime", "tests/integration/recovery-permit-0188.test.ts",
      ...listed("TABLES"), ...listed("FUNCTIONS")
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the passkeys a sign-in after the first step may use (0187, below) the seventy-seventh, and the recovery permit (0188, below) the seventy-eighth");
  });

  it("chains a Free debate the publication check kept private 0189 after 0188 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's billing role, its owner set by one reviewed DO block. Found by name: the check deleting a public
    // debate (0190) follows it.
    const at = names.indexOf("0189_free_debate_refused_by_check.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0188_recovery_permit.sql", "0189_free_debate_refused_by_check.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/free-debate-refused-by-check-forward0189.json")).toString("utf8"))).toEqual({
      version: "free-debate-refused-by-check-forward0189-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0188_recovery_permit.sql", manifestSha256: sha256(await bytesOf("lineage/recovery-permit-forward0188.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0189_free_debate_refused_by_check.sql", sha256: sha256(await bytesOf("0189_free_debate_refused_by_check.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/free-debate-refused-by-check-forward0189.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its one grant; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_free_debate_refused_by_check(p_owner_ref uuid, p_run_id uuid) RETURNS boolean",
      "DO $free_debate_refused_by_check_owner$",
      "REVOKE ALL ON FUNCTION identity.read_free_debate_refused_by_check(uuid,uuid)",
      "GRANT EXECUTE ON FUNCTION identity.read_free_debate_refused_by_check(uuid,uuid) TO debateai_billing_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("read_free_debate_refused_by_check");
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $free_debate_refused_by_check_owner$");
    const loader = await readFile(new URL("migration-forward0189.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.read_free_debate_refused_by_check(uuid,uuid)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A Free debate the publication check kept private (0189)"));
    expect(section.startsWith("## A Free debate the publication check kept private (0189)")).toBe(true);
    for (const needle of ["0188", "0189_free_debate_refused_by_check.sql", "free-debate-refused-by-check-forward0189.json", "packages/db/src/migration-forward0189.ts",
      "MIGRATION_FORWARD0189_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.read_free_debate_refused_by_check(uuid,uuid)",
      "identity.read_run_is_dig", "debateai_billing_runtime", "serve.publication_check_record", "public_stage", "KEPT_PRIVATE",
      "tests/integration/free-debate-refused-by-check-0189.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the recovery permit (0188, below) the seventy-eighth, and a Free debate the publication check kept private (0189, below) the seventy-ninth");
  });

  it("chains the check deleting a public debate 0190 after 0189 as an expand step that keeps 0130's verifier and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Three new functions, their owners set by one reviewed DO block. Found by name: the Owner adding a buyer with the
    // security key alone (0191) follows it.
    const at = names.indexOf("0190_check_deletes_public_debate.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0189_free_debate_refused_by_check.sql", "0190_check_deletes_public_debate.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/check-deletes-public-debate-forward0190.json")).toString("utf8"))).toEqual({
      version: "check-deletes-public-debate-forward0190-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0189_free_debate_refused_by_check.sql", manifestSha256: sha256(await bytesOf("lineage/free-debate-refused-by-check-forward0189.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0190_check_deletes_public_debate.sql", sha256: sha256(await bytesOf("0190_check_deletes_public_debate.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/check-deletes-public-debate-forward0190.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Three new functions, their owners, their revokes and their two grants; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.close_public_page_of_deleted_debate(p_publication_ref uuid) RETURNS integer",
      "CREATE OR REPLACE FUNCTION core.take_down_check_deleted_debates(p_limit integer)",
      "CREATE OR REPLACE FUNCTION identity.read_free_debates_to_publish_after(p_limit integer, p_after_notice_at timestamptz, p_after_run_id uuid)",
      "DO $check_deletes_public_debate_owner$",
      "REVOKE ALL ON FUNCTION identity.close_public_page_of_deleted_debate(uuid)",
      "REVOKE ALL ON FUNCTION core.take_down_check_deleted_debates(integer)",
      "REVOKE ALL ON FUNCTION identity.read_free_debates_to_publish_after(integer,timestamptz,uuid)",
      "GRANT EXECUTE ON FUNCTION core.take_down_check_deleted_debates(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_free_debates_to_publish_after(integer,timestamptz,uuid) TO debateai_rls_all_accounts;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    // The erasure login gains nothing: the release before counts the functions it may run at its start.
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) {
      const text = (await bytesOf(name)).toString("utf8");
      for (const created of ["take_down_check_deleted_debates", "close_public_page_of_deleted_debate", "read_free_debates_to_publish_after"]) expect(text, name).not.toContain(created);
    }
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $check_deletes_public_debate_owner$");
    const loader = await readFile(new URL("migration-forward0190.ts", DB_SOURCE), "utf8");
    for (const signature of ["core.take_down_check_deleted_debates(integer)", "identity.close_public_page_of_deleted_debate(uuid)",
      "identity.read_free_debates_to_publish_after(integer,timestamp with time zone,uuid)"]) expect(loader).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The check deletes a public debate, and the Free sweep reads past waiting debates (0190)"));
    expect(section.startsWith("## The check deletes a public debate, and the Free sweep reads past waiting debates (0190)")).toBe(true);
    for (const needle of ["0189", "0190_check_deletes_public_debate.sql", "check-deletes-public-debate-forward0190.json", "packages/db/src/migration-forward0190.ts",
      "MIGRATION_FORWARD0190_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "core.take_down_check_deleted_debates(integer)", "identity.close_public_page_of_deleted_debate(uuid)",
      "identity.read_free_debates_to_publish_after(integer,timestamptz,uuid)", "core.prepare_synthesis_check_erasures", "assertAccountErasureDatabaseRole",
      "debateai_rls_all_accounts", "TAKEN_DOWN", "CONTENDED", "FAILED", "enforce_active_user_child", "age_frozen", "every page the debate had", "[SYNTHESIS_CHECK_PUBLIC_DEBATE_TAKEDOWN_FAILED]",
      "tests/integration/public-tree-flow.test.ts"
    ]) expect(section, needle).toContain(needle);
    // Any final deletion verdict takes the page down: no outcome waits on which answer version it was about.
    expect(section).not.toContain("NOT_SHOWN");
    expect(step.sql).not.toContain("NOT_SHOWN");
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "a Free debate the publication check kept private (0189, below) the seventy-ninth, and the check deleting a public debate with the Free sweep reading past waiting debates (0190, below) the eightieth");
  });

  it("chains the Owner adding a buyer with the security key alone 0191 after 0190, drained, declaring 0186's door and CHECK, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // 0186's door restated without one refusal, and 0186's CHECK on its table dropped. Found by name: the sign-up country
    // read for prices (0192) follows it.
    const at = names.indexOf("0191_preview_buyer_add_key_only.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0190_check_deletes_public_debate.sql", "0191_preview_buyer_add_key_only.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const amendment = { step: "0186_preview_buyers.sql", functions: ["staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)"], field: "function_definition",
      relations: ["staff.preview_buyer_event"], constraints: ["preview_buyer_event_check"] };
    expect(JSON.parse((await bytesOf("lineage/preview-buyer-add-key-only-forward0191.json")).toString("utf8"))).toEqual({
      version: "preview-buyer-add-key-only-forward0191-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0190_check_deletes_public_debate.sql", manifestSha256: sha256(await bytesOf("lineage/check-deletes-public-debate-forward0190.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0191_preview_buyer_add_key_only.sql", sha256: sha256(await bytesOf("0191_preview_buyer_add_key_only.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: [amendment]
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/preview-buyer-add-key-only-forward0191.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual([amendment]);
    // One dropped CHECK and one restated function; nothing granted, revoked or created anew, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "ALTER TABLE staff.preview_buyer_event DROP CONSTRAINT IF EXISTS preview_buyer_event_check;",
      "CREATE OR REPLACE FUNCTION staff.preview_buyer_act(p_context jsonb,p_proof uuid,p_binding jsonb,p_command jsonb,p_alert jsonb) RETURNS jsonb"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    const loader = await readFile(new URL("migration-forward0191.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)"];');
    expect(loader).toContain('const CONSTRAINTS: readonly string[] = ["preview_buyer_event_check"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The Owner adds a buyer with the security key alone (0191)"));
    expect(section.startsWith("## The Owner adds a buyer with the security key alone (0191)")).toBe(true);
    for (const needle of ["0190", "0191_preview_buyer_add_key_only.sql", "preview-buyer-add-key-only-forward0191.json", "packages/db/src/migration-forward0191.ts",
      "MIGRATION_FORWARD0191_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)", "preview_buyer_event_check",
      "`function_definition`", "STAFF_ALERT_UNAVAILABLE", "alerted", "AMENDMENT_BINDING_DRIFT", "tests/integration/preview-buyers-0186.test.ts",
      "tests/architecture/preview-buyers-0191-contract.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and the check deleting a public debate with the Free sweep reading past waiting debates (0190, below) the eightieth, and the Owner adding a buyer with the security key alone (0191, below) the eighty-first");
  });

  it("chains the sign-up country read for prices 0192 after 0191 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's billing role, its owner set by one reviewed DO block. Found by name: a Google sign-in
    // connecting to its account by itself (0193) and upvotes on public debates (0194) follow it.
    const at = names.indexOf("0192_registration_country_read.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0191_preview_buyer_add_key_only.sql", "0192_registration_country_read.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/registration-country-read-forward0192.json")).toString("utf8"))).toEqual({
      version: "registration-country-read-forward0192-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0191_preview_buyer_add_key_only.sql", manifestSha256: sha256(await bytesOf("lineage/preview-buyer-add-key-only-forward0191.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0192_registration_country_read.sql", sha256: sha256(await bytesOf("0192_registration_country_read.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/registration-country-read-forward0192.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its one grant; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_registration_country(p_owner_ref uuid) RETURNS text",
      "DO $registration_country_read_owner$",
      "REVOKE ALL ON FUNCTION identity.read_registration_country(uuid)",
      "GRANT EXECUTE ON FUNCTION identity.read_registration_country(uuid) TO debateai_billing_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("read_registration_country");
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $registration_country_read_owner$");
    const loader = await readFile(new URL("migration-forward0192.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('"identity.read_registration_country(uuid)"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The sign-up country, read for prices (0192)"));
    expect(section.startsWith("## The sign-up country, read for prices (0192)")).toBe(true);
    for (const needle of ["0191", "0192_registration_country_read.sql", "registration-country-read-forward0192.json", "packages/db/src/migration-forward0192.ts",
      "MIGRATION_FORWARD0192_", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "REQUEST_OWNER_MISMATCH", "debateai_billing_runtime",
      "tests/integration/registration-country-0192.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "(0191, below) the eighty-first, and the sign-up country read for prices (0192, below) the eighty-second");
  });

  it("chains a Google sign-in connecting to its account by itself 0193 after 0192 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's authorization role, its owner set by one reviewed DO block. Found by name: upvotes on
    // public debates (0194) follow it.
    const at = names.indexOf("0193_google_return_connects_account.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0192_registration_country_read.sql", "0193_google_return_connects_account.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/google-return-connects-account-forward0193.json")).toString("utf8"))).toEqual({
      version: "google-return-connects-account-forward0193-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0192_registration_country_read.sql", manifestSha256: sha256(await bytesOf("lineage/registration-country-read-forward0192.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0193_google_return_connects_account.sql", sha256: sha256(await bytesOf("0193_google_return_connects_account.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/google-return-connects-account-forward0193.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its one grant; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.finish_social_callback_v3(p jsonb,p_source jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$",
      "DO $google_return_connects_account_owner$",
      "REVOKE ALL ON FUNCTION identity.finish_social_callback_v3(jsonb,jsonb)",
      "GRANT EXECUTE ON FUNCTION identity.finish_social_callback_v3(jsonb,jsonb) TO debateai_authorization_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("finish_social_callback_v3");
    // The new function is 0178's, line for line, but for its name, its two new variables and the two places the arm touches.
    const bodyOf = (sql: string, name: string) => { const from = sql.indexOf(`CREATE OR REPLACE FUNCTION identity.${name}(`); return sql.slice(from, sql.indexOf("\nEND $$;", from)).split("\n"); };
    const older = bodyOf((await bytesOf("0178_security_fixes_run3.sql")).toString("utf8"), "finish_social_callback_v2"), newer = bodyOf(step.sql, "finish_social_callback_v3");
    const kept = older.filter((line) => newer.includes(line));
    expect(older.length - kept.length).toBe(4);
    expect(older.filter((line) => !newer.includes(line)).map((line) => line.slice(0, 60))).toEqual([
      "CREATE OR REPLACE FUNCTION identity.finish_social_callback_v",
      "DECLARE f identity.social_flow%ROWTYPE;s identity.social_ide",
      " PERFORM identity.lock_security_subjects(ARRAY(SELECT DISTIN",
      " IF s.user_id IS NOT NULL THEN SELECT * INTO a FROM identity"
    ]);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $google_return_connects_account_owner$");
    const loader = await readFile(new URL("migration-forward0193.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.finish_social_callback_v3(jsonb,jsonb)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A Google sign-in connects to its account by itself (0193)"));
    expect(section.startsWith("## A Google sign-in connects to its account by itself (0193)")).toBe(true);
    for (const needle of ["0192", "0193_google_return_connects_account.sql", "google-return-connects-account-forward0193.json", "packages/db/src/migration-forward0193.ts",
      "MIGRATION_FORWARD0193_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.finish_social_callback_v3(jsonb,jsonb)", "identity.finish_social_callback_v2",
      "debateai_authorization_runtime", "assertedEmailIndex", "google-authoritative", "mfa_required", "signup_required", "METHOD_CHANGED", "identity.social.LINK",
      "staff.consumer_security_affiliated", "identity.login_method_current_internal", "identity.mfa_recovery_eligible", "GOOGLE_RETURN_CONNECTS_ACCOUNT_OWNER_UNABLE",
      "identity.lock_account_t9_internal", "tests/integration/social-auth-journey.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "the sign-up country read for prices (0192, below) the eighty-second, and a Google sign-in connecting to its account by itself (0193, below) the eighty-third");
  });

  it("chains upvotes on public debates 0194 after 0193 as an expand step that keeps 0130's verifier and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One table and six functions, their owner set by one reviewed DO block. Found by name: where each report on a public
    // debate stands (0195) follows it.
    const at = names.indexOf("0194_public_debate_upvotes.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0193_google_return_connects_account.sql", "0194_public_debate_upvotes.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-debate-upvotes-forward0194.json")).toString("utf8"))).toEqual({
      version: "public-debate-upvotes-forward0194-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0193_google_return_connects_account.sql", manifestSha256: sha256(await bytesOf("lineage/google-return-connects-account-forward0193.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0194_public_debate_upvotes.sql", sha256: sha256(await bytesOf("0194_public_debate_upvotes.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-debate-upvotes-forward0194.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new table, its index, six new functions, their owner, their revokes and their six grants; nothing earlier
    // replaced, nothing of billing. (The truncate guard is a SELECT, and each REVOKE's role list is on its second line.)
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE TABLE IF NOT EXISTS identity.public_debate_upvote (",
      "CREATE INDEX IF NOT EXISTS public_debate_upvote_owner ON identity.public_debate_upvote (owner_ref, created_at);",
      "CREATE OR REPLACE FUNCTION identity.cast_public_debate_upvote(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.withdraw_public_debate_upvote(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_own_public_debate_upvotes(p_owner_ref uuid, p_publication_refs uuid[]) RETURNS uuid[]",
      "CREATE OR REPLACE FUNCTION identity.read_public_debate_upvote_counts(p_publication_refs uuid[]) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_data_export_public_debate_upvotes(p_export_id uuid, p_worker uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.delete_gone_public_debate_upvotes(p_limit integer) RETURNS integer",
      "DO $public_debate_upvotes_owner$",
      "REVOKE ALL ON identity.public_debate_upvote",
      "REVOKE ALL ON FUNCTION identity.cast_public_debate_upvote(uuid,uuid)",
      "REVOKE ALL ON FUNCTION identity.withdraw_public_debate_upvote(uuid,uuid)",
      "REVOKE ALL ON FUNCTION identity.read_own_public_debate_upvotes(uuid,uuid[])",
      "REVOKE ALL ON FUNCTION identity.read_public_debate_upvote_counts(uuid[])",
      "REVOKE ALL ON FUNCTION identity.read_data_export_public_debate_upvotes(uuid,uuid)",
      "REVOKE ALL ON FUNCTION identity.delete_gone_public_debate_upvotes(integer)",
      "GRANT EXECUTE ON FUNCTION identity.cast_public_debate_upvote(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.withdraw_public_debate_upvote(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_public_debate_upvotes(uuid,uuid[]) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_public_debate_upvote_counts(uuid[]) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.delete_gone_public_debate_upvotes(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_data_export_public_debate_upvotes(uuid,uuid) TO debateai_data_export_worker;",
      "DO $public_debate_upvotes_contract$"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    // The erasure login gains nothing: the release before counts the functions it may run at its start.
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("public_debate_upvote");
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $public_debate_upvotes_owner$");
    const loader = await readFile(new URL("migration-forward0194.ts", DB_SOURCE), "utf8");
    const signatures = ["identity.cast_public_debate_upvote(uuid,uuid)", "identity.withdraw_public_debate_upvote(uuid,uuid)",
      "identity.read_own_public_debate_upvotes(uuid,uuid[])", "identity.read_public_debate_upvote_counts(uuid[])",
      "identity.read_data_export_public_debate_upvotes(uuid,uuid)", "identity.delete_gone_public_debate_upvotes(integer)"];
    for (const signature of signatures) expect(loader).toContain(`"${signature}"`);
    expect(loader).toContain('const TABLES: readonly string[] = ["identity.public_debate_upvote"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Upvotes on public debates (0194)"));
    expect(section.startsWith("## Upvotes on public debates (0194)")).toBe(true);
    for (const needle of ["0193", "0194_public_debate_upvotes.sql", "public-debate-upvotes-forward0194.json", "packages/db/src/migration-forward0194.ts",
      "MIGRATION_FORWARD0194_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.public_debate_upvote", ...signatures, "ON DELETE CASCADE",
      "REQUEST_OWNER_MISMATCH", "PUBLIC_DEBATE_UPVOTE_ACCOUNT_INVALID", "PUBLIC_DEBATE_UPVOTES_OWNER_UNABLE", "NOT_PUBLIC", "core.run_is_published",
      "core.publication_is_current", "identity.public_review_held", "debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_data_export_worker",
      "debateai_erasure_runtime", "tests/architecture/public-debate-upvotes-0194-contract.test.ts", "tests/integration/public-debate-upvotes-0194.test.ts"
    ]) expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "(0193, below) the eighty-third, and upvotes on public debates (0194, below) the eighty-fourth");
  });

  it("chains where each report on a public debate stands 0195 after 0194 as an expand step that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's billing role, its owner set by one reviewed DO block. Found by name: a dig's last step getting
    // another try (0196) follows it.
    const at = names.indexOf("0195_public_report_states.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0194_public_debate_upvotes.sql", "0195_public_report_states.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-report-states-forward0195.json")).toString("utf8"))).toEqual({
      version: "public-report-states-forward0195-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0194_public_debate_upvotes.sql", manifestSha256: sha256(await bytesOf("lineage/public-debate-upvotes-forward0194.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0195_public_report_states.sql", sha256: sha256(await bytesOf("0195_public_report_states.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-report-states-forward0195.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its one grant; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_public_report_states(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb",
      "DO $public_report_states_owner$",
      "REVOKE ALL ON FUNCTION identity.read_public_report_states(uuid,uuid)",
      "GRANT EXECUTE ON FUNCTION identity.read_public_report_states(uuid,uuid) TO debateai_billing_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    // The erasure login gains nothing: the release before counts the functions it may run at its start.
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toContain("read_public_report_states");
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $public_report_states_owner$");
    const loader = await readFile(new URL("migration-forward0195.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.read_public_report_states(uuid,uuid)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Where each report on a public debate stands (0195)"));
    expect(section.startsWith("## Where each report on a public debate stands (0195)")).toBe(true);
    for (const needle of ["0194", "0195_public_report_states.sql", "public-report-states-forward0195.json", "packages/db/src/migration-forward0195.ts",
      "MIGRATION_FORWARD0195_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.read_public_report_states(uuid,uuid)", "identity.request_owner_matches",
      "identity.page_memory_run_owned", "debateai_billing_runtime", "PUBLIC_REPORT_STATES_OWNER_UNABLE", "public_debate",
      "tests/integration/public-report-states-0195.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0198) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and upvotes on public debates (0194, below) the eighty-fourth, and where each report on a public debate stands (0195, below) the eighty-fifth");
  });

  it("chains the report by email 0198 after 0197 as an expand step that keeps 0130's verifier and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One table and six functions, their owner set by one reviewed DO block. Found by name: a passkey added right after a
    // sign-in (0199) follows it.
    const at = names.indexOf("0198_report_mail_wish.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0197_private_dig_rewrite_attempts.sql", "0198_report_mail_wish.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/report-mail-wish-forward0198.json")).toString("utf8"))).toEqual({
      version: "report-mail-wish-forward0198-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0197_private_dig_rewrite_attempts.sql", manifestSha256: sha256(await bytesOf("lineage/private-dig-rewrite-attempts-forward0197.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0198_report_mail_wish.sql", sha256: sha256(await bytesOf("0198_report_mail_wish.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/report-mail-wish-forward0198.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new table with its indexes and guard, six new functions, their owner, the revokes and the four grants; nothing
    // earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE TABLE IF NOT EXISTS identity.report_mail_wish (",
      "CREATE INDEX IF NOT EXISTS report_mail_wish_due ON identity.report_mail_wish (next_try_at, wish_id) WHERE outcome IS NULL;",
      "CREATE INDEX IF NOT EXISTS report_mail_wish_owner ON identity.report_mail_wish (owner_ref, requested_at);",
      "CREATE INDEX IF NOT EXISTS report_mail_wish_public_report ON identity.report_mail_wish (public_report_id) WHERE public_report_id IS NOT NULL;",
      "CREATE INDEX IF NOT EXISTS report_mail_wish_closing ON identity.report_mail_wish (investigation_id, report_version) WHERE investigation_id IS NOT NULL;",
      "CREATE OR REPLACE FUNCTION identity.report_mail_wish_state(p_wish_id uuid) RETURNS text",
      "CREATE OR REPLACE FUNCTION identity.wish_report_mail(p_owner_ref uuid, p_run_id uuid, p_publication_ref uuid, p_report_version integer, p_mail_locale text)",
      "CREATE OR REPLACE FUNCTION identity.claim_report_mail_wishes(p_limit integer)",
      "CREATE OR REPLACE FUNCTION identity.read_report_mail_wish(p_wish_id uuid, p_claim uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.complete_report_mail_wish(p_wish_id uuid, p_claim uuid, p_outcome text) RETURNS text",
      "CREATE OR REPLACE FUNCTION identity.read_data_export_report_mail_wishes(p_export_id uuid, p_worker uuid) RETURNS jsonb",
      "DO $report_mail_wish_owner$",
      "GRANT EXECUTE ON FUNCTION identity.wish_report_mail(uuid,uuid,uuid,integer,text) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.claim_report_mail_wishes(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_report_mail_wish(uuid,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.complete_report_mail_wish(uuid,uuid,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_data_export_report_mail_wishes(uuid,uuid) TO debateai_data_export_worker;",
      "DO $report_mail_wish_contract$"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    // The erasure login gains nothing: the release before counts the functions it may run at its start.
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/report_mail_wish|wish_report_mail/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $report_mail_wish_owner$");
    const loader = await readFile(new URL("migration-forward0198.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const TABLES: readonly string[] = ["identity.report_mail_wish"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The report by email (0198)"));
    expect(section.startsWith("## The report by email (0198)")).toBe(true);
    for (const needle of ["0197", "0198_report_mail_wish.sql", "report-mail-wish-forward0198.json", "packages/db/src/migration-forward0198.ts",
      "MIGRATION_FORWARD0198_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "identity.wish_report_mail(uuid,uuid,uuid,integer,text)", "identity.request_owner_matches",
      "debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_data_export_worker", "REPORT_MAIL_WISH_OWNER_UNABLE", "email_report",
      "tests/integration/report-mail-wish-0198.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0199) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and where each report on a public debate stands (0195, below) the eighty-fifth, and a dig's last step getting another try (0196, below) the eighty-sixth, and a private dig's rewrite getting another try (0197, below) the eighty-seventh, and the report by email (0198, below) the eighty-eighth");
  });

  it("chains a passkey added right after a sign-in 0199 after 0198 as an expand step that keeps 0130's verifier and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Two functions of the API's authorization login, their owners set by one reviewed DO block. Found by name: sign in
    // with an emailed code (0200) follows it.
    const at = names.indexOf("0199_passkey_after_sign_in.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0198_report_mail_wish.sql", "0199_passkey_after_sign_in.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/passkey-after-sign-in-forward0199.json")).toString("utf8"))).toEqual({
      version: "passkey-after-sign-in-forward0199-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0198_report_mail_wish.sql", manifestSha256: sha256(await bytesOf("lineage/report-mail-wish-forward0198.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0199_passkey_after_sign_in.sql", sha256: sha256(await bytesOf("0199_passkey_after_sign_in.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/passkey-after-sign-in-forward0199.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two new functions, their owners, one revoke and two grants; nothing earlier replaced, nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.grant_passkey_after_sign_in(p jsonb,p_source jsonb) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_consumer_auth_methods_v2(p jsonb) RETURNS jsonb",
      "REVOKE ALL ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb),identity.read_consumer_auth_methods_v2(jsonb)",
      "DO $passkey_after_sign_in_owner$",
      "GRANT EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb) TO debateai_authorization_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v2(jsonb) TO debateai_authorization_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    // The erasure login gains nothing: the release before counts the functions it may run at its start.
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/grant_passkey_after_sign_in|read_consumer_auth_methods_v2/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $passkey_after_sign_in_owner$");
    const loader = await readFile(new URL("migration-forward0199.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.grant_passkey_after_sign_in(jsonb,jsonb)", "identity.read_consumer_auth_methods_v2(jsonb)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A passkey added right after a sign-in (0199)"));
    expect(section.startsWith("## A passkey added right after a sign-in (0199)")).toBe(true);
    for (const needle of ["0198", "0199_passkey_after_sign_in.sql", "passkey-after-sign-in-forward0199.json", "packages/db/src/migration-forward0199.ts",
      "MIGRATION_FORWARD0199_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.grant_passkey_after_sign_in(jsonb,jsonb)",
      "identity.read_consumer_auth_methods_v2(jsonb)", "identity.insert_consumer_grant_internal", "issuing_session_token_hash", "last_mfa_at",
      "debateai_authorization_runtime", "PASSKEY_AFTER_SIGN_IN_OWNER_UNABLE", "identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN",
      "tests/integration/security-review-hardening-database.test.ts", "tests/integration/passkey-after-sign-in-0199.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0200) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and the report by email (0198, below) the eighty-eighth, and a passkey added right after a sign-in (0199, below) the eighty-ninth");
  });

  it("chains sign in with an emailed code 0200 after 0199 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Five tables and twenty-nine functions, their owner set by one reviewed DO block. Found by name: a new passkey waits
    // (0201) follows it.
    const at = names.indexOf("0200_emailed_sign_in_code.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0199_passkey_after_sign_in.sql", "0200_emailed_sign_in_code.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/emailed-sign-in-code-forward0200.json")).toString("utf8"))).toEqual({
      version: "emailed-sign-in-code-forward0200-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0199_passkey_after_sign_in.sql", manifestSha256: sha256(await bytesOf("lineage/passkey-after-sign-in-forward0199.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0200_emailed_sign_in_code.sql", sha256: sha256(await bytesOf("0200_emailed_sign_in_code.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/emailed-sign-in-code-forward0200.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    const loader = await readFile(new URL("migration-forward0200.ts", DB_SOURCE), "utf8");
    const listed = (constant: string) => JSON.parse(`[${/const (?:FUNCTIONS|TABLES): readonly string\[\] = \[([\s\S]*?)\];/u.exec(loader.slice(loader.indexOf(`const ${constant}:`)))![1]}]`) as string[];
    const tables = listed("TABLES"), functions = listed("FUNCTIONS");
    expect(tables).toHaveLength(5);
    expect(functions).toHaveLength(29);
    // Only new tables and new functions are created; every top-level statement is one of these shapes.
    expect([...statements.matchAll(/^CREATE TABLE IF NOT EXISTS (\S+) \($/gmu)].map((match) => match[1])).toEqual(tables);
    expect([...statements.matchAll(/^CREATE OR REPLACE FUNCTION (identity\.\w+)\(/gmu)].map((match) => match[1]).sort())
      .toEqual(functions.map((signature) => signature.slice(0, signature.indexOf("("))).sort());
    for (const line of statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu) ?? []) {
      expect(line, line).toMatch(/^(?:CREATE TABLE IF NOT EXISTS identity\.|CREATE (?:UNIQUE )?INDEX IF NOT EXISTS \w+ ON identity\.(?:email_|session_sign_in_step)|CREATE TRIGGER session_sign_in_step_immutable |CREATE OR REPLACE FUNCTION identity\.|REVOKE ALL ON |DO \$emailed_sign_in_code_owner\$$|GRANT EXECUTE ON FUNCTION identity\.)/u);
    }
    expect(statements).not.toMatch(/^(?:ALTER|DROP)\b/mu);
    expect(statements).not.toMatch(/\bbilling\./u);
    // Grants go to three logins only; the erasure login gains nothing (the release before counts what it may run).
    for (const line of statements.match(/^GRANT [^\n]+;$/gmu) ?? []) expect(line, line).toMatch(/ TO (?:debateai_authorization_runtime|debateai_rls_all_accounts|debateai_data_export_worker);$/u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    const fresh = new RegExp([...tables, ...functions.map((signature) => signature.slice(0, signature.indexOf("(")))].map((name) => name.replace(".", "\\.") + "\\b").join("|"), "u");
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(fresh);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $emailed_sign_in_code_owner$");
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Sign in with an emailed code (0200)"));
    expect(section.startsWith("## Sign in with an emailed code (0200)")).toBe(true);
    for (const needle of ["0199", "0200_emailed_sign_in_code.sql", "emailed-sign-in-code-forward0200.json", "packages/db/src/migration-forward0200.ts",
      "MIGRATION_FORWARD0200_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "AMENDMENT_BINDING_DRIFT", "EMAILED_SIGN_IN_CODE_OWNER_UNABLE",
      "identity.session_sign_in_step", "identity.record_session_sign_in_internal", "identity.read_session_sign_in_step_internal",
      "debateai_authorization_runtime", "debateai_rls_all_accounts", "debateai_data_export_worker", "tests/integration/emailed-sign-in-code-0200.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0201) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and a passkey added right after a sign-in (0199, below) the eighty-ninth, and sign in with an emailed code (0200, below) the ninetieth");
  });

  it("chains a new passkey waits 0201 after 0200 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Four tables and twenty-nine functions, their owner set by one reviewed DO block. Found by name: one dig per card under a
    // public debate's main question (0202) follows it.
    const at = names.indexOf("0201_new_passkey_wait.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0200_emailed_sign_in_code.sql", "0201_new_passkey_wait.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/new-passkey-wait-forward0201.json")).toString("utf8"))).toEqual({
      version: "new-passkey-wait-forward0201-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0200_emailed_sign_in_code.sql", manifestSha256: sha256(await bytesOf("lineage/emailed-sign-in-code-forward0200.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0201_new_passkey_wait.sql", sha256: sha256(await bytesOf("0201_new_passkey_wait.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/new-passkey-wait-forward0201.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    const loader = await readFile(new URL("migration-forward0201.ts", DB_SOURCE), "utf8");
    const listed = (constant: string) => JSON.parse(`[${/const (?:FUNCTIONS|TABLES): readonly string\[\] = \[([\s\S]*?)\];/u.exec(loader.slice(loader.indexOf(`const ${constant}:`)))![1]}]`) as string[];
    const tables = listed("TABLES"), functions = listed("FUNCTIONS");
    expect(tables).toHaveLength(4);
    expect(functions).toHaveLength(29);
    // Only new tables and new functions are created; every top-level statement is one of these shapes.
    expect([...statements.matchAll(/^CREATE TABLE IF NOT EXISTS (\S+) \($/gmu)].map((match) => match[1])).toEqual(tables);
    expect([...statements.matchAll(/^CREATE OR REPLACE FUNCTION (identity\.\w+)\(/gmu)].map((match) => match[1]).sort())
      .toEqual(functions.map((signature) => signature.slice(0, signature.indexOf("("))).sort());
    for (const line of statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu) ?? []) {
      expect(line, line).toMatch(/^(?:CREATE TABLE IF NOT EXISTS identity\.|CREATE (?:UNIQUE )?INDEX IF NOT EXISTS \w+ ON identity\.(?:passkey_|email_confirm_code)|CREATE OR REPLACE FUNCTION identity\.|REVOKE ALL ON |DO \$new_passkey_wait_owner\$$|GRANT EXECUTE ON FUNCTION identity\.)/u);
    }
    expect(statements).not.toMatch(/^(?:ALTER|DROP)\b/mu);
    expect(statements).not.toMatch(/\bbilling\./u);
    // Grants go to three logins only; the erasure login gains nothing (the release before counts what it may run).
    for (const line of statements.match(/^GRANT [^\n]+;$/gmu) ?? []) expect(line, line).toMatch(/ TO (?:debateai_authorization_runtime|debateai_rls_all_accounts|debateai_data_export_worker);$/u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    const fresh = new RegExp([...tables, ...functions.map((signature) => signature.slice(0, signature.indexOf("(")))].map((name) => name.replace(".", "\\.") + "\\b").join("|"), "u");
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(fresh);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $new_passkey_wait_owner$");
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A new passkey waits (0201)"));
    expect(section.startsWith("## A new passkey waits (0201)")).toBe(true);
    for (const needle of ["0200", "0201_new_passkey_wait.sql", "new-passkey-wait-forward0201.json", "packages/db/src/migration-forward0201.ts",
      "MIGRATION_FORWARD0201_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "NEW_PASSKEY_WAIT_OWNER_UNABLE",
      "identity.passkey_wait", "identity.session_sign_in_strong_internal", "CONSUMER_SECURITY_PASSKEY_WAITING",
      "debateai_authorization_runtime", "debateai_rls_all_accounts", "debateai_data_export_worker", "tests/integration/new-passkey-wait-0201.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0202) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and sign in with an emailed code (0200, below) the ninetieth, and a new passkey waits (0201, below) the ninety-first");
  });

  it("chains one dig per card under a public debate's main question 0202 after 0201 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's billing role, its owner set by one reviewed DO block. Found by name: a session survives a change
    // of its browser line (0203) follows it.
    const at = names.indexOf("0202_public_card_dig.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0201_new_passkey_wait.sql", "0202_public_card_dig.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-card-dig-forward0202.json")).toString("utf8"))).toEqual({
      version: "public-card-dig-forward0202-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0201_new_passkey_wait.sql", manifestSha256: sha256(await bytesOf("lineage/new-passkey-wait-forward0201.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0202_public_card_dig.sql", sha256: sha256(await bytesOf("0202_public_card_dig.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-card-dig-forward0202.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its grant; no join of its own (a card dig joins with 0147's join); nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_public_card_state(p_publication_ref uuid, p_position_ref text) RETURNS text",
      "DO $public_card_dig_owner$",
      "REVOKE ALL ON FUNCTION identity.read_public_card_state(uuid,text)",
      "GRANT EXECUTE ON FUNCTION identity.read_public_card_state(uuid,text) TO debateai_billing_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/read_public_card_state/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $public_card_dig_owner$");
    const loader = await readFile(new URL("migration-forward0202.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.read_public_card_state(uuid,text)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## One dig per card under a public debate's main question (0202)"));
    expect(section.startsWith("## One dig per card under a public debate's main question (0202)")).toBe(true);
    for (const needle of ["0201", "0202_public_card_dig.sql", "public-card-dig-forward0202.json", "packages/db/src/migration-forward0202.ts",
      "MIGRATION_FORWARD0202_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.read_public_card_state(uuid,text)",
      "identity.join_public_tree", "identity.public_review_row_off", "identity.public_page_skip", "debateai_billing_runtime", "PUBLIC_CARD_DIG_OWNER_UNABLE",
      "tests/integration/public-card-dig-0202.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0203) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and a new passkey waits (0201, below) the ninety-first, and one dig per card under a public debate's main question (0202, below) the ninety-second");
  });

  it("chains a session survives a change of its browser line 0203 after 0202 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Two functions of the API's authorization login beside the two they supersede, their owner set by one reviewed DO block.
    // Found by name: what the person's own lists need (0204) follows it.
    const at = names.indexOf("0203_session_survives_browser_line_change.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0202_public_card_dig.sql", "0203_session_survives_browser_line_change.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/session-survives-browser-line-change-forward0203.json")).toString("utf8"))).toEqual({
      version: "session-survives-browser-line-change-forward0203-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0202_public_card_dig.sql", manifestSha256: sha256(await bytesOf("lineage/public-card-dig-forward0202.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0203_session_survives_browser_line_change.sql", sha256: sha256(await bytesOf("0203_session_survives_browser_line_change.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/session-survives-browser-line-change-forward0203.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two new functions, their owner, their revokes and their grants; nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.authenticate_session_t9_v2(",
      "CREATE OR REPLACE FUNCTION identity.authenticate_account_erasure_status_session_v2(",
      "DO $session_browser_line_owner$",
      "REVOKE ALL ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)",
      "REVOKE ALL ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz)",
      "GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz) TO debateai_authorization_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz) TO debateai_authorization_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/authenticate_session_t9_v2|authenticate_account_erasure_status_session_v2/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $session_browser_line_owner$");
    const loader = await readFile(new URL("migration-forward0203.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)", "identity.authenticate_account_erasure_status_session_v2(text,timestamptz)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A session survives a change of its browser line (0203)"));
    expect(section.startsWith("## A session survives a change of its browser line (0203)")).toBe(true);
    for (const needle of ["0202", "0203_session_survives_browser_line_change.sql", "session-survives-browser-line-change-forward0203.json",
      "packages/db/src/migration-forward0203.ts", "MIGRATION_FORWARD0203_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)", "identity.authenticate_account_erasure_status_session_v2(text,timestamptz)",
      "identity.authenticate_session_t9", "identity.authenticate_account_erasure_status_session", "debateai_authorization_runtime",
      "SESSION_BROWSER_LINE_OWNER_UNABLE", "tests/integration/session-browser-line-0203.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0204) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and one dig per card under a public debate's main question (0202, below) the ninety-second, and a session survives a change of its browser line (0203, below) the ninety-third");
  });

  it("chains what the person's own lists need 0204 after 0203 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of debateai_runtime, its owner set by one reviewed DO block. Found by name: the publication check's record holding a
    // refusal for personal details (0205) follows it.
    const at = names.indexOf("0204_own_list_totals.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0203_session_survives_browser_line_change.sql", "0204_own_list_totals.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/own-list-totals-forward0204.json")).toString("utf8"))).toEqual({
      version: "own-list-totals-forward0204-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0203_session_survives_browser_line_change.sql", manifestSha256: sha256(await bytesOf("lineage/session-survives-browser-line-change-forward0203.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0204_own_list_totals.sql", sha256: sha256(await bytesOf("0204_own_list_totals.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/own-list-totals-forward0204.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its grant; nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.read_own_run_totals(p_owner_ref uuid, p_run_ids uuid[]) RETURNS jsonb",
      "DO $own_run_totals_owner$",
      "REVOKE ALL ON FUNCTION identity.read_own_run_totals(uuid,uuid[])",
      "GRANT EXECUTE ON FUNCTION identity.read_own_run_totals(uuid,uuid[]) TO debateai_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/read_own_run_totals/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $own_run_totals_owner$");
    const loader = await readFile(new URL("migration-forward0204.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.read_own_run_totals(uuid,uuid[])"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## What the person's own lists need (0204)"));
    expect(section.startsWith("## What the person's own lists need (0204)")).toBe(true);
    for (const needle of ["0203", "0204_own_list_totals.sql", "own-list-totals-forward0204.json", "packages/db/src/migration-forward0204.ts",
      "MIGRATION_FORWARD0204_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.read_own_run_totals(uuid,uuid[])",
      "identity.page_memory_run_owned", "identity.request_owner_matches", "debateai_runtime", "OWN_RUN_TOTALS_OWNER_UNABLE",
      "tests/integration/own-list-totals-0204.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0205) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and a session survives a change of its browser line (0203, below) the ninety-third, and what the person's own lists need (0204, below) the ninety-fourth");
  });

  it("chains the publication check's record holding a refusal for personal details 0205 after 0204 as an expand step that widens three CHECKs by name, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Three CHECKs of 0081's record, each dropped and added again wider under its own name, NOT VALID; the CHECKs on the judge's names
    // and the count of calls are not touched. Found by name: a refusal saying why, with a public report's reservation (0206), follows it.
    const at = names.indexOf("0205_publication_check_personal_data.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0204_own_list_totals.sql", "0205_publication_check_personal_data.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/publication-check-personal-data-forward0205.json")).toString("utf8"))).toEqual({
      version: "publication-check-personal-data-forward0205-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0204_own_list_totals.sql", manifestSha256: sha256(await bytesOf("lineage/own-list-totals-forward0204.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0205_publication_check_personal_data.sql", sha256: sha256(await bytesOf("0205_publication_check_personal_data.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/publication-check-personal-data-forward0205.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only the three pairs: each DROP CONSTRAINT IF EXISTS followed by the ADD of the same name on the same table, NOT VALID, each under one
    // reviewed line; nothing else, nothing of billing, no grant.
    const CONSTRAINTS = ["rules", "ground", "distinct"].map((name) => `publication_check_record_${name}_check`);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual(CONSTRAINTS.flatMap((name) => [
      `ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS ${name};`,
      `ALTER TABLE serve.publication_check_record ADD CONSTRAINT ${name} CHECK (`
    ]));
    expect(statements.match(/\) NOT VALID;$/gmu)).toHaveLength(CONSTRAINTS.length);
    expect(statements).not.toMatch(/\bbilling\.|\bGRANT\b|\bVALIDATE\b|provider_check|model_check|count_outcome_check/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.flatMap((line, index) => line.startsWith("-- n1: reviewed ") ? [lines[index + 1]] : []);
    expect(reviewed).toEqual(CONSTRAINTS.map((name) => `ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS ${name};`));
    const loader = await readFile(new URL("migration-forward0205.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0204_own_list_totals.sql";');
    for (const name of CONSTRAINTS) expect(loader, name).toContain(`"${name}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The publication check's record holds a refusal for personal details (0205)"));
    expect(section.startsWith("## The publication check's record holds a refusal for personal details (0205)")).toBe(true);
    for (const needle of ["0204", "0205_publication_check_personal_data.sql", "publication-check-personal-data-forward0205.json",
      "packages/db/src/migration-forward0205.ts", "MIGRATION_FORWARD0205_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "serve.publication_check_record", "identity.public_report_check", "identity.read_free_debate_refused_by_check", "PERSONAL_DATA",
      ...CONSTRAINTS, "tests/integration/hs-s02-check-record-database.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0206) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and what the person's own lists need (0204, below) the ninety-fourth, and the publication check's record holds a refusal for personal details (0205, below) the ninety-fifth");
  });

  it("chains a refusal saying why with a public report's reservation 0206 after 0205 as an expand step with one table, its guard and five definers, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One insert-only table, the runner's settle that keeps its reason, three readers of a refusal's codes and the outcomes of a
    // public page's reports, their owners set by one reviewed DO block. Found by name: what a debate really cost in AI money (0207) follows it.
    const at = names.indexOf("0206_refusal_reasons_and_report_reservation.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0205_publication_check_personal_data.sql", "0206_refusal_reasons_and_report_reservation.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/refusal-reasons-forward0206.json")).toString("utf8"))).toEqual({
      version: "refusal-reasons-forward0206-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0205_publication_check_personal_data.sql", manifestSha256: sha256(await bytesOf("lineage/publication-check-personal-data-forward0205.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0206_refusal_reasons_and_report_reservation.sql", sha256: sha256(await bytesOf("0206_refusal_reasons_and_report_reservation.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/refusal-reasons-forward0206.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const FUNCTIONS = ["identity.settle_public_contribution_refused(uuid,uuid,text)", "identity.read_free_debate_refusal(uuid,uuid)",
      "identity.read_own_dig_refusals(uuid,uuid)", "identity.read_own_public_report_refusals(uuid,uuid)", "identity.read_public_debate_report_outcomes(uuid)"];
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO|SELECT)\b.*$/gmu)).toEqual([
      "CREATE TABLE IF NOT EXISTS identity.public_contribution_refusal (",
      "SELECT core.install_truncate_guard('identity.public_contribution_refusal');",
      "DROP TRIGGER IF EXISTS reject_mutation ON identity.public_contribution_refusal;",
      "CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_contribution_refusal",
      "CREATE OR REPLACE FUNCTION identity.guard_public_contribution_refusal() RETURNS trigger",
      "DROP TRIGGER IF EXISTS guard_delete ON identity.public_contribution_refusal;",
      "CREATE TRIGGER guard_delete BEFORE DELETE ON identity.public_contribution_refusal",
      "CREATE OR REPLACE FUNCTION identity.settle_public_contribution_refused(p_run_id uuid, p_check_ref uuid, p_reason text) RETURNS text",
      "CREATE OR REPLACE FUNCTION identity.read_free_debate_refusal(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_own_dig_refusals(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_own_public_report_refusals(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb",
      "CREATE OR REPLACE FUNCTION identity.read_public_debate_report_outcomes(p_publication_ref uuid) RETURNS jsonb",
      "DO $refusal_reasons_owner$",
      "REVOKE ALL ON identity.public_contribution_refusal",
      "REVOKE ALL ON FUNCTION identity.guard_public_contribution_refusal() FROM PUBLIC;",
      ...FUNCTIONS.map((signature) => `REVOKE ALL ON FUNCTION ${signature}`),
      "GRANT EXECUTE ON FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_free_debate_refusal(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_dig_refusals(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_public_report_refusals(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes(uuid) TO debateai_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\b(?:debateai_erasure_runtime|debateai_data_export_worker|debateai_staff_security_owner)\b/u);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) {
      expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(
        /public_contribution_refusal|read_free_debate_refusal|read_own_dig_refusals|read_own_public_report_refusals|read_public_debate_report_outcomes/u);
    }
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $refusal_reasons_owner$");
    const loader = await readFile(new URL("migration-forward0206.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0205_publication_check_personal_data.sql";');
    expect(loader).toContain('const TABLES: readonly string[] = ["identity.public_contribution_refusal"];');
    for (const signature of [...FUNCTIONS, "identity.guard_public_contribution_refusal()"]) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A refusal says why, and a public report's reservation (0206)"));
    expect(section.startsWith("## A refusal says why, and a public report's reservation (0206)")).toBe(true);
    for (const needle of ["0205", "0206_refusal_reasons_and_report_reservation.sql", "refusal-reasons-forward0206.json",
      "packages/db/src/migration-forward0206.ts", "MIGRATION_FORWARD0206_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "identity.public_contribution_refusal", ...FUNCTIONS, "identity.request_owner_matches", "identity.page_memory_run_owned",
      "debateai_billing_runtime", "debateai_runtime", "debateai_rls_all_accounts", "REFUSAL_REASONS_OWNER_UNABLE",
      "tests/integration/refusal-reasons-0206.test.ts", "tests/unit/way-back-release-reads-public-copies.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0207) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and the publication check's record holds a refusal for personal details (0205, below) the ninety-fifth, and a refusal says why, and a public report's reservation (0206, below) the ninety-sixth");
  });

  it("chains what a debate really cost in AI money 0207 after 0206 as an expand step that adds one table and seven functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name: remember this device (0208) follows it. One append-only table of each charge's list price and basis, its writer,
    // the two walks of a debate's tree, the two reads and the Owner's two doors.
    const at = names.indexOf("0207_ai_cost.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0206_refusal_reasons_and_report_reservation.sql", "0207_ai_cost.sql", "0208_remembered_device.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/ai-cost-forward0207.json")).toString("utf8"))).toEqual({
      version: "ai-cost-forward0207-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0206_refusal_reasons_and_report_reservation.sql", manifestSha256: sha256(await bytesOf("lineage/refusal-reasons-forward0206.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0207_ai_cost.sql", sha256: sha256(await bytesOf("0207_ai_cost.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/ai-cost-forward0207.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, seven functions, the guard triggers on the new table, and grants on what it creates; nothing of billing.
    const FUNCTIONS = ["ledger.record_spend_basis(uuid,bigint,text)", "ledger.ai_cost_roots(uuid[])", "ledger.ai_cost_trees(uuid[])",
      "ledger.read_ai_cost_span(integer,integer)", "ledger.read_ai_cost_debate(uuid)", "staff.read_ai_cost(jsonb,text,integer,integer)",
      "staff.read_ai_cost_debate(jsonb,text,uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["ledger.model_spend_basis"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.record_spend_basis(uuid,bigint,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_span(integer,integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_debate(uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_cost(jsonb,text,integer,integer) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_cost_debate(jsonb,text,uuid) TO debateai_billing_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|ALTER TABLE ledger\.model_spend\b|ON ledger\.model_spend\b/u);
    const loader = await readFile(new URL("migration-forward0207.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0206_refusal_reasons_and_report_reservation.sql";');
    for (const signature of [...FUNCTIONS, "ledger.model_spend_basis"]) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## What a debate really cost in AI money (0207)"));
    expect(section.startsWith("## What a debate really cost in AI money (0207)")).toBe(true);
    for (const needle of ["0206", "0207_ai_cost.sql", "ai-cost-forward0207.json", "packages/db/src/migration-forward0207.ts", "MIGRATION_FORWARD0207_",
      "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256",
      "migration.sha256", "renumber", "ledger.model_spend_basis", "debateai_rls_all_accounts", "TEAM_GRANT", "debateai_billing_runtime",
      "debateai_staff_security_owner", "SPEND_BASIS_INVALID", "AI_COST_INPUT_INVALID", "tests/integration/ai-cost-0207.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    // The step after it (0208) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and a refusal says why, and a public report's reservation (0206, below) the ninety-sixth, and what a debate really cost in AI money (0207, below) the ninety-seventh");
  });


  it("chains remember this device 0208 after 0207 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Two tables and seven functions, their owner set by one reviewed DO block. Found by name: a gate re-opened from the Team page (0209) follows it.
    const at = names.indexOf("0208_remembered_device.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0207_ai_cost.sql", "0208_remembered_device.sql", "0209_gate_reopen.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/remembered-device-forward0208.json")).toString("utf8"))).toEqual({
      version: "remembered-device-forward0208-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0207_ai_cost.sql", manifestSha256: sha256(await bytesOf("lineage/ai-cost-forward0207.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0208_remembered_device.sql", sha256: sha256(await bytesOf("0208_remembered_device.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/remembered-device-forward0208.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // Nothing earlier is altered, dropped or replaced: every CREATE names a new object, every ALTER is the DO block's owner change.
    expect(statements).not.toMatch(/^\s*(?:DROP|ALTER TABLE identity\.(?!remembered_device)|TRUNCATE)\b/mu);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/remembered_device|remember_device/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $remembered_device_owner$");
    const loader = await readFile(new URL("migration-forward0208.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const TABLES: readonly string[] = ["identity.remembered_device", "identity.remembered_device_session"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Remember this device (0208)"));
    expect(section.startsWith("## Remember this device (0208)")).toBe(true);
    for (const needle of ["0207", "0208_remembered_device.sql", "remembered-device-forward0208.json", "packages/db/src/migration-forward0208.ts",
      "MIGRATION_FORWARD0208_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.remembered_device", "identity.remember_device(jsonb,jsonb)",
      "identity.complete_remembered_device_login(jsonb,jsonb)", "identity.forget_remembered_devices(jsonb,jsonb)", "identity.read_remembered_devices(jsonb)",
      "identity.read_data_export_remembered_devices(uuid,uuid)", "debateai_authorization_runtime", "debateai_data_export_worker",
      "REMEMBERED_DEVICE_OWNER_UNABLE", "tests/integration/remembered-device-0208.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0209) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain(
      "and what a debate really cost in AI money (0207, below) the ninety-seventh, and remember this device (0208, below) the ninety-eighth");
  });

  it("chains a gate re-opened from the Team page 0209 after 0208 as an expand step of two functions and no table that keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The body a re-open's proof binds and the Owner's one door, which uses the proof and writes the audit row. Found by name: the
    // indexes by debate (0210 to 0230) follow it.
    const at = names.indexOf("0209_gate_reopen.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0208_remembered_device.sql", "0209_gate_reopen.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/gate-reopen-forward0209.json")).toString("utf8"))).toEqual({
      version: "gate-reopen-forward0209-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0208_remembered_device.sql", manifestSha256: sha256(await bytesOf("lineage/remembered-device-forward0208.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0209_gate_reopen.sql", sha256: sha256(await bytesOf("0209_gate_reopen.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/gate-reopen-forward0209.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Functions only: two new names, no table, nothing of billing, and one grant, to the API's billing role.
    const FUNCTIONS = ["staff.gate_reopen_body(jsonb,uuid)", "staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bCREATE\s+(?:UNLOGGED\s+)?TABLE\b|\bALTER TABLE\b|\bCREATE\s+(?:UNIQUE\s+)?INDEX\b|\bCREATE TRIGGER\b|\bDROP\b|\bTRUNCATE\b/u);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;"
    ]);
    // Neither name is any earlier step's, so the release before never meets them.
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/gate_reopen/u);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toEqual([]);
    const loader = await readFile(new URL("migration-forward0209.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0208_remembered_device.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A gate re-opened from the Team page (0209)"));
    expect(section.startsWith("## A gate re-opened from the Team page (0209)")).toBe(true);
    for (const needle of ["0208", "0209_gate_reopen.sql", "gate-reopen-forward0209.json", "packages/db/src/migration-forward0209.ts",
      "MIGRATION_FORWARD0209_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", ...FUNCTIONS, "TEAM_GRANT", "GATE_REOPEN", "gate-reopen:<gate>", "SECURITY_RESPONSE",
      "debateai_billing_runtime", "debateai_staff_security_owner", "GATE_REOPEN_COMMAND_INVALID", "tests/integration/gate-reopen-0209.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and remember this device (0208, below) the ninety-eighth, and a gate re-opened from the Team page (0209, below) the ninety-ninth,");
    // The steps after it (0210 to 0230) moved the list's end and the step-before pointer on; their own test pins them now.
  });

  it("chains the twenty-one indexes by debate 0210 to 0230 after 0209 as outside-transaction steps, and documents them", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Number, schema, table, index and its columns: one concurrent index a step, each on a table read by debate, answer or point.
    const indexes = [
      ["0210", "ledger", "ledger_entry", "ledger_entry_run", "run_id, subject_item_id"],
      ["0211", "core", "run_progress_event", "run_progress_event_run", "run_id, at_seq"],
      ["0212", "core", "work_item", "work_item_run", "run_id"],
      ["0213", "core", "work_item", "work_item_settled_artifact", "settled_artifact_ref"],
      ["0214", "serve", "answer", "answer_run", "run_id"],
      ["0215", "serve", "answer", "answer_work_item", "work_item_id"],
      ["0216", "serve", "abstention", "abstention_answer", "answer_id"],
      ["0217", "serve", "condition_mark", "condition_mark_answer", "answer_id, answer_version"],
      ["0218", "serve", "served_number", "served_number_answer", "answer_id"],
      ["0219", "serve", "served_number_event", "served_number_event_number", "served_number_id, at_seq"],
      ["0220", "ledger", "reduced_judgement", "reduced_judgement_node", "node_id"],
      ["0221", "core", "stranger_restatement", "stranger_restatement_subject", "subject_id"],
      ["0222", "ledger", "node_review", "node_review_run", "run_id"],
      ["0223", "ledger", "propagation_run", "propagation_run_run", "run_id"],
      ["0224", "core", "value_hinge", "value_hinge_run", "run_id"],
      ["0225", "core", "reversal_point", "reversal_point_hinge", "value_hinge_id"],
      ["0226", "core", "run_row_activation_event", "run_row_activation_event_run", "run_id"],
      ["0227", "memory", "memory_link", "memory_link_source_run", "source_run_id"],
      ["0228", "memory", "memory_link_event", "memory_link_event_link", "memory_link_id, at_seq"],
      ["0229", "memory", "candidate_record", "candidate_record_source_run", "source_run_id, at_seq"],
      ["0230", "memory", "pull_record", "pull_record_link", "memory_link_id"]
    ] as const;
    const stemOf = (number: string, index: string): string => `${index.replaceAll("_", "-")}-forward${number}`;
    const fileOf = (number: string, index: string): string => `${number}_${index}.sql`;
    // Found by name: a session checked without a write (0231) follows them.
    const first = names.indexOf(fileOf(indexes[0][0], indexes[0][3]));
    expect(names.slice(first, first + indexes.length + 1)).toEqual([...indexes.map(([number, , , index]) => fileOf(number, index)), "0231_session_check_without_a_write.sql"]);
    const before = plan.forwardChain[names.indexOf("0209_gate_reopen.sql")]!;
    expect(names.indexOf("0209_gate_reopen.sql")).toBe(first - 1);
    let previous = before;
    let previousManifest = "lineage/gate-reopen-forward0209.json";
    for (const [number, schema, table, index, columns] of indexes) {
      const name = fileOf(number, index);
      const stem = stemOf(number, index);
      const step = plan.forwardChain[names.indexOf(name)]!;
      expect(step.n1, name).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: true,
        concurrentIndex: { schema, table, name: index } });
      expect(step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")), name).toEqual([
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${index} ON ${schema}.${table} (${columns});`]);
      expect(JSON.parse((await bytesOf(`lineage/${stem}.json`)).toString("utf8")), name).toEqual({
        version: `${stem}-v1`,
        baseRecipeSha256: plan.recipeSha256,
        previous: { name: previous.name, manifestSha256: sha256(await bytesOf(previousManifest)), verifierSha256: before.verifierSha256 },
        migration: { name, sha256: sha256(await bytesOf(name)) },
        verifier: { path: before.verifierPath, sha256: before.verifierSha256 }
      });
      expect(step.manifestSha256, name).toBe(sha256(await bytesOf(`lineage/${stem}.json`)));
      expect(step.previousName, name).toBe(previous.name);
      expect(step.previousManifestSha256, name).toBe(previous.manifestSha256);
      expect(step.verifierPath, name).toBe("lineage/verify-effective-capabilities-130.sql");
      expect(step.verifierSha256, name).toBe(before.verifierSha256);
      expect(step.replayVerifierSql, name).toBeUndefined();
      expect(step.amendsPostconditionsOf ?? [], name).toEqual([]);
      previous = step;
      previousManifest = `lineage/${stem}.json`;
    }
    // No two steps build one index, and none indexes a table twice by the same columns.
    expect(new Set(indexes.map(([, schema, , index]) => `${schema}.${index}`)).size).toBe(indexes.length);
    expect(new Set(indexes.map(([, schema, table, , columns]) => `${schema}.${table}(${columns})`)).size).toBe(indexes.length);
    const loaders = await readFile(new URL("migration-forward-debate-indexes.ts", DB_SOURCE), "utf8");
    indexes.forEach(([number, schema, table, index], place) => {
      const before = place === 0 ? "0209_gate_reopen.sql" : fileOf(indexes[place - 1]![0], indexes[place - 1]![3]);
      expect(loaders, number).toContain(`export const loadForward${number}=step('${number}','${schema}','${table}','${index}','${before}');`);
    });
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Indexes by debate (0210-0230)"));
    expect(section.startsWith("## Indexes by debate (0210-0230)")).toBe(true);
    for (const needle of [...indexes.flatMap(([number, schema, , index]) => [fileOf(number, index), `${stemOf(number, index)}.json`, `\`${schema}.${index}\``, `MIGRATION_FORWARD${number}_`]),
      "packages/db/src/migration-forward-concurrent-index.ts", "packages/db/src/migration-forward-debate-indexes.ts",
      "-- n1: expand", "-- n1: outside-transaction", "-- n1: keeps-verifier", "replayVerifierSql", "previous.manifestSha256",
      "MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID", "verify-effective-capabilities-130.sql", "renumber",
      "tests/integration/debate-indexes-0210.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and a gate re-opened from the Team page (0209, below) the ninety-ninth, and the indexes by debate (0210 to 0230, below) the hundredth to the one hundred and twentieth,");
    // The step after them (0231) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains a session checked without a write 0231 after 0230 as an expand step that keeps 0130's verifier, amends nothing and gives the erasure login nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One function of the API's authorization login beside the lookup it supersedes, its owner set by one reviewed DO block. Found by
    // name: the list of public debates (0232) follows it.
    const at = names.indexOf("0231_session_check_without_a_write.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0230_pull_record_link.sql", "0231_session_check_without_a_write.sql", "0232_public_listing.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/session-check-without-a-write-forward0231.json")).toString("utf8"))).toEqual({
      version: "session-check-without-a-write-forward0231-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0230_pull_record_link.sql", manifestSha256: sha256(await bytesOf("lineage/pull-record-link-forward0230.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0231_session_check_without_a_write.sql", sha256: sha256(await bytesOf("0231_session_check_without_a_write.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/session-check-without-a-write-forward0231.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new function, its owner, its revoke and its grant; nothing of billing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements.match(/^(?:CREATE|ALTER|REVOKE|GRANT|DROP|INSERT|UPDATE|DELETE|DO)\b.*$/gmu)).toEqual([
      "CREATE OR REPLACE FUNCTION identity.authenticate_session_t9_v3(",
      "DO $session_check_without_a_write_owner$",
      "REVOKE ALL ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)",
      "GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz) TO debateai_authorization_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The quick answer writes nothing and takes no lock; everything else is v2's.
    const body = statements.slice(statements.indexOf("AS $$"), statements.indexOf("$$;"));
    expect(body).not.toMatch(/\bUPDATE\b|\bINSERT\b|\bDELETE\b|\bFOR UPDATE\b|\bFOR SHARE\b|lock_account_t9_internal|advisory/u);
    expect(body).toContain("c_seen_within CONSTANT interval := interval '60 seconds';");
    expect(body).toContain("RETURN QUERY SELECT * FROM identity.authenticate_session_t9_v2(p_token_hash,p_occurred_at,p_idle_expires_at);");
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/authenticate_session_t9_v3/u);
    const lines = step.sql.split("\n");
    const reviewed = lines.findIndex((line) => line.startsWith("-- n1: reviewed "));
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(lines[reviewed + 1]).toBe("DO $session_check_without_a_write_owner$");
    const loader = await readFile(new URL("migration-forward0231.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0230_pull_record_link.sql";');
    expect(loader).toContain('const FUNCTIONS: readonly string[] = ["identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A session checked without a write (0231)"));
    expect(section.startsWith("## A session checked without a write (0231)")).toBe(true);
    for (const needle of ["0230", "0231_session_check_without_a_write.sql", "session-check-without-a-write-forward0231.json",
      "packages/db/src/migration-forward0231.ts", "MIGRATION_FORWARD0231_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)", "identity.authenticate_session_t9_v2", "identity.lock_account_t9_internal",
      "c_seen_within", "debateai_authorization_runtime", "SESSION_CHECK_OWNER_UNABLE", "tests/integration/session-check-0231.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and the indexes by debate (0210 to 0230, below) the hundredth to the one hundred and twentieth, and a session checked without a write (0231, below) the one hundred and twenty-first,");
    // The step after it (0232) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains the list of public debates 0232 after 0231 as an expand step that keeps 0130's verifier, amends nothing, adds one reviewed trigger that writes only its own tables, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Three tables of identifiers and counts, the trigger's function, the list's read and its one grant. Found by name: the refusal
    // record (0233) follows it.
    const at = names.indexOf("0232_public_listing.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0231_session_check_without_a_write.sql", "0232_public_listing.sql", "0233_refusal_record.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-listing-forward0232.json")).toString("utf8"))).toEqual({
      version: "public-listing-forward0232-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0231_session_check_without_a_write.sql", manifestSha256: sha256(await bytesOf("lineage/session-check-without-a-write-forward0231.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0232_public_listing.sql", sha256: sha256(await bytesOf("0232_public_listing.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-listing-forward0232.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The tables hold identifiers, a flag and numbers only: no text column that could carry a question, a pseudonym or a verdict.
    for (const table of ["public_listing", "public_listing_count", "public_listing_change"]) {
      const start = statements.indexOf(`CREATE TABLE IF NOT EXISTS serve.${table} (`);
      expect(start, table).toBeGreaterThanOrEqual(0);
      const body = statements.slice(start, statements.indexOf(");", start));
      expect(body, table).not.toMatch(/\b(?:text|jsonb?|bytea|varchar|character)\b/iu);
    }
    // The trigger on the earlier table comes as the reviewed pair, after its function and before the fill. Nothing is added to
    // 0150's review log, whose postcondition holds its triggers.
    const lines = step.sql.split("\n");
    const reviewedAt = lines.flatMap((line, index) => line.startsWith("-- n1: reviewed ") ? [index] : []);
    expect(reviewedAt.map((index) => lines[index + 1])).toEqual([
      "DO $public_listing_owner$",
      "DROP TRIGGER IF EXISTS public_listing_follow ON core.run_visibility_event;"
    ]);
    expect(lines[reviewedAt[1]! + 2]).toBe("CREATE TRIGGER public_listing_follow AFTER INSERT ON core.run_visibility_event");
    expect(statements.match(/^CREATE TRIGGER .*$/gmu)).toEqual(["CREATE TRIGGER public_listing_follow AFTER INSERT ON core.run_visibility_event"]);
    expect(step.sql.indexOf("INSERT INTO serve.public_listing (publication_ref")).toBeGreaterThan(step.sql.indexOf("CREATE TRIGGER public_listing_follow AFTER INSERT ON core.run_visibility_event"));
    // The trigger's function raises nothing of its own and takes no lock beyond the rows it changes.
    for (const name of ["serve.public_listing_follow_visibility()"]) {
      const start = step.sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}`);
      const body = step.sql.slice(start, step.sql.indexOf("$$;", start));
      expect(body, name).not.toMatch(/\bRAISE\b|\bSTRICT\b|advisory|\bLOCK\b|NOWAIT/u);
    }
    // One grant: the list's read, to the cross-account marker alone.
    expect([...statements.matchAll(/^GRANT [^\n]+$/gmu)].map(([line]) => line)).toEqual([
      "GRANT EXECUTE ON FUNCTION serve.read_public_listing(integer,integer) TO debateai_rls_all_accounts;"
    ]);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/public_listing/u);
    const loader = await readFile(new URL("migration-forward0232.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0231_session_check_without_a_write.sql";');
    expect(loader).toContain('const TRIGGERS: readonly string[] = ["core.run_visibility_event|public_listing_follow"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The list of public debates (0232)"));
    expect(section.startsWith("## The list of public debates (0232)")).toBe(true);
    for (const needle of ["0231", "0232_public_listing.sql", "public-listing-forward0232.json",
      "packages/db/src/migration-forward0232.ts", "MIGRATION_FORWARD0232_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "serve.public_listing", "serve.public_listing_count", "serve.public_listing_change", "serve.read_public_listing(integer,integer)",
      "debateai_rls_all_accounts", "PUBLIC_LISTING_OWNER_UNABLE", "tests/integration/public-listing-0232.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and a session checked without a write (0231, below) the one hundred and twenty-first, and the list of public debates (0232, below) the one hundred and twenty-second,");
    // The step after it (0233) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains the refusal record 0233 after 0232 as an expand step that keeps 0130's verifier, amends nothing, adds one nullable column with its CHECK NOT VALID, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // One nullable column on ledger.raw_artifact and its CHECK. Found by name: the Owner's AI problems (0234) follows it.
    const at = names.indexOf("0233_refusal_record.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0232_public_listing.sql", "0233_refusal_record.sql", "0234_ai_problems.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/refusal-record-forward0233.json")).toString("utf8"))).toEqual({
      version: "refusal-record-forward0233-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0232_public_listing.sql", manifestSha256: sha256(await bytesOf("lineage/public-listing-forward0232.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0233_refusal_record.sql", sha256: sha256(await bytesOf("0233_refusal_record.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/refusal-record-forward0233.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\b(?:GRANT|REVOKE|CREATE|DROP TABLE|TRIGGER|POLICY|ROW LEVEL SECURITY|UPDATE|INSERT|DELETE)\b/u);
    // One nullable column without a default, and its CHECK added NOT VALID after the reviewed drop: nothing else changes.
    expect(statements.match(/^ALTER TABLE [^\n]+$/gmu)).toEqual([
      "ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS refusal_issues text[] NULL;",
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_refusal_issues_shaped;",
      "ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_refusal_issues_shaped CHECK ("
    ]);
    expect(statements.trimEnd().endsWith(") NOT VALID;")).toBe(true);
    const lines = step.sql.split("\n");
    const reviewedAt = lines.flatMap((line, index) => line.startsWith("-- n1: reviewed ") ? [index] : []);
    expect(reviewedAt.map((index) => lines[index + 1])).toEqual([
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_refusal_issues_shaped;"
    ]);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/refusal_issues/u);
    const loader = await readFile(new URL("migration-forward0233.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0232_public_listing.sql";');
    expect(loader).toContain('const COLUMNS: readonly string[] = ["refusal_issues"];');
    expect(loader).toContain('const CONSTRAINTS: readonly string[] = ["raw_artifact_refusal_issues_shaped"];');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The refusal record (0233)"));
    expect(section.startsWith("## The refusal record (0233)")).toBe(true);
    for (const needle of ["0232", "0233_refusal_record.sql", "refusal-record-forward0233.json",
      "packages/db/src/migration-forward0233.ts", "MIGRATION_FORWARD0233_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "ledger.raw_artifact", "refusal_issues", "raw_artifact_refusal_issues_shaped", "NOT VALID", "refusalIssuesColumn",
      "tests/integration/refusal-record-0233.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and the list of public debates (0232, below) the one hundred and twenty-second, and the refusal record (0233, below) the one hundred and twenty-third,");
    // The step after it (0234) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains the Owner's AI problems 0234 after 0233 as an expand step that adds two functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The read of a span of days and the Owner's door to it. Found by name: reading the AIs' work (0235) follows it.
    const at = names.indexOf("0234_ai_problems.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0233_refusal_record.sql", "0234_ai_problems.sql", "0235_ai_work_reading.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/ai-problems-forward0234.json")).toString("utf8"))).toEqual({
      version: "ai-problems-forward0234-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0233_refusal_record.sql", manifestSha256: sha256(await bytesOf("lineage/refusal-record-forward0233.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0234_ai_problems.sql", sha256: sha256(await bytesOf("0234_ai_problems.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/ai-problems-forward0234.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: two functions and grants on what it creates; no table, no column, no index, nothing of billing.
    const FUNCTIONS = ["ledger.read_ai_problems(integer)", "staff.read_ai_problems(jsonb,text,integer)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.read_ai_problems(integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_problems(jsonb,text,integer) TO debateai_billing_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY)\b|\bALTER TABLE\b|\bDROP\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // What a person or a model wrote is never read: not the reply, not its refusal's code column, not a sealed column.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b/u);
    const loader = await readFile(new URL("migration-forward0234.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0233_refusal_record.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The Owner's AI problems (0234)"));
    expect(section.startsWith("## The Owner's AI problems (0234)")).toBe(true);
    for (const needle of ["0233", "0234_ai_problems.sql", "ai-problems-forward0234.json", "packages/db/src/migration-forward0234.ts",
      "MIGRATION_FORWARD0234_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "TEAM_GRANT", "debateai_billing_runtime", "debateai_staff_security_owner",
      "AI_PROBLEMS_INPUT_INVALID", "refusal_issues", "tests/integration/ai-problems-0234.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and the refusal record (0233, below) the one hundred and twenty-third, and the Owner's AI problems (0234, below) the one hundred and twenty-fourth,");
    // The step after it (0235) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains reading the AIs' work 0235 after 0234 as an expand step that adds three tables and sixteen functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The person's "Help us improve", the opening's row, who may read and the team's doors. Found by name: every AI call of one
    // debate (0236) follows it.
    const at = names.indexOf("0235_ai_work_reading.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0234_ai_problems.sql", "0235_ai_work_reading.sql", "0236_debate_ai_calls.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/ai-work-reading-forward0235.json")).toString("utf8"))).toEqual({
      version: "ai-work-reading-forward0235-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0234_ai_problems.sql", manifestSha256: sha256(await bytesOf("lineage/ai-problems-forward0234.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0235_ai_work_reading.sql", sha256: sha256(await bytesOf("0235_ai_work_reading.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/ai-work-reading-forward0235.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: three tables, sixteen functions, their grants; nothing of billing, nothing earlier altered or dropped.
    const FUNCTIONS = ["identity.ai_work_public_run_internal(uuid)", "identity.ai_work_basis_internal(uuid,uuid)", "identity.improve_setting_state_internal(uuid)", "identity.read_improve_setting(jsonb)", "identity.turn_off_improve_setting(jsonb,jsonb)",
      "identity.turn_on_improve_setting(jsonb,jsonb)", "identity.ai_work_open_internal(uuid,uuid,uuid,boolean)", "identity.ai_work_sealed_internal(uuid,uuid,uuid)",
      "identity.ai_work_confirm_internal(uuid,uuid,boolean)", "staff.ai_work_access_internal(jsonb,text)", "staff.read_ai_problems_v2(jsonb,text,integer,boolean)",
      "staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)", "staff.confirm_ai_work(jsonb,text,uuid,boolean)", "staff.read_ai_work_readers(jsonb,text)",
      "staff.ai_work_reader_body(jsonb)", "staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)"];
    const TABLES = ["identity.improve_setting", "identity.ai_work_opening", "staff.ai_work_reader"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(TABLES);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION identity.read_improve_setting(jsonb) TO debateai_authorization_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.turn_off_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.turn_on_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.ai_work_open_internal(uuid,uuid,uuid,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.ai_work_sealed_internal(uuid,uuid,uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.ai_work_confirm_internal(uuid,uuid,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v2(jsonb,text,integer,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.confirm_ai_work(jsonb,text,uuid,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_work_readers(jsonb,text) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE POLICY\b/u);
    // Replay-safe: the two DROPs are of the step's own triggers, each just before it is created again.
    expect([...statements.matchAll(/\bDROP\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "DROP TRIGGER IF EXISTS ai_work_opening_immutable ON identity.ai_work_opening;", "DROP TRIGGER IF EXISTS ai_work_reader_kept ON staff.ai_work_reader;"]);
    expect(statements).toContain("DROP TRIGGER IF EXISTS ai_work_opening_immutable ON identity.ai_work_opening;\nCREATE TRIGGER ai_work_opening_immutable BEFORE UPDATE ON identity.ai_work_opening");
    expect(statements).toContain("DROP TRIGGER IF EXISTS ai_work_reader_kept ON staff.ai_work_reader;\nCREATE TRIGGER ai_work_reader_kept BEFORE DELETE OR TRUNCATE ON staff.ai_work_reader");
    // No reason is asked and no count is kept for the person: no reason column, no column of free text, the basis a code of three.
    expect(statements).not.toMatch(/\breason_code\b|\breason text\b|\bcount\(\*\) FROM identity\.ai_work_opening/u);
    expect(statements).toContain("basis text NOT NULL CHECK(basis IN('FREE','PUBLIC_REPORT','PAID'))");
    // No new staff capability: staff.subject's list is not touched, and the Owner's existing TEAM_GRANT is what a gift is proved under.
    expect(statements).not.toMatch(/\bstaff\.valid_capabilities\b|\bALTER TABLE staff\.subject\b|\bstaff\.audit_event[^\n]*CONSTRAINT/u);
    // The only ALTER TABLEs give the step's own tables their owner; the sealed column is read in one function only, after the audit row.
    expect([...statements.matchAll(/\bALTER TABLE\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "ALTER TABLE %s OWNER TO %I',v_name,v_owner);", "ALTER TABLE staff.ai_work_reader OWNER TO debateai_staff_security_owner;"]);
    expect(statements.match(/\bcontent_ciphertext\b/gu)).toHaveLength(2);
    expect(statements).not.toMatch(/\bparse_error\b|\bquestion_line\b/u);
    // The person's setting: no row is on, and the paid-plan opening holds the person's lock shared while a change holds it alone.
    expect(statements).toContain("pg_advisory_xact_lock_shared(hashtextextended('improve-setting:'||v_user::text,0))");
    expect(statements.match(/pg_advisory_xact_lock\(hashtextextended\('improve-setting:'\|\|u::text,0\)\)/gu)).toHaveLength(2);
    const loader = await readFile(new URL("migration-forward0235.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0234_ai_problems.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    for (const table of TABLES) expect(loader, table).toContain(`"${table}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Reading the AIs' work (0235)"));
    expect(section.startsWith("## Reading the AIs' work (0235)")).toBe(true);
    for (const needle of ["0234", "0235_ai_work_reading.sql", "ai-work-reading-forward0235.json", "packages/db/src/migration-forward0235.ts",
      "MIGRATION_FORWARD0235_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "TEAM_GRANT", "debateai_billing_runtime", "debateai_staff_security_owner",
      "debateai_authorization_runtime", "IMPROVE_READING_OFFERED", "AI_WORK_READING_OWNER_UNABLE", "ai-work-read:", "ai-work-reader:give",
      "tests/integration/ai-work-reading-0235.test.ts", "PUBLIC_REPORT:", "plan_tier", "ledger.ai_cost_roots", "TURNED_OFF", "drained",
      "PUBLISHED", "ALLOWED", "core.current_publication_of_run", "granted_designation_id", "money",
      "DROP TRIGGER IF EXISTS", ...TABLES,
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and the Owner's AI problems (0234, below) the one hundred and twenty-fourth, and reading the AIs' work (0235, below) the one hundred and twenty-fifth,");
    // The step after it (0236) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains every AI call of one debate 0236 after 0235 as an expand step that adds two functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The read of one debate's calls and its door. Found by name: publishing waits for its checks (0237) follows it.
    const at = names.indexOf("0236_debate_ai_calls.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0235_ai_work_reading.sql", "0236_debate_ai_calls.sql", "0237_publish_waits.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/debate-ai-calls-forward0236.json")).toString("utf8"))).toEqual({
      version: "debate-ai-calls-forward0236-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0235_ai_work_reading.sql", manifestSha256: sha256(await bytesOf("lineage/ai-work-reading-forward0235.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0236_debate_ai_calls.sql", sha256: sha256(await bytesOf("0236_debate_ai_calls.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/debate-ai-calls-forward0236.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: two functions and grants on what it creates; no table, no column, no index, nothing of billing.
    const FUNCTIONS = ["ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)", "staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY)\b|\bALTER TABLE\b|\bDROP\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // What a person or a model wrote is never read: not the reply, not its refusal's code column, not a sealed column.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b/u);
    // The door asks 0235's test of who may read, before and after; the charge only for the Owner.
    expect(statements.match(/staff\.ai_work_access_internal\(p_context,p_token\)/gu)).toHaveLength(2);
    expect(statements).toContain("ledger.read_debate_ai_calls(p_ref,p_after,p_problems,v_access='OWNER')");
    const loader = await readFile(new URL("migration-forward0236.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0235_ai_work_reading.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Every AI call of one debate (0236)"));
    expect(section.startsWith("## Every AI call of one debate (0236)")).toBe(true);
    for (const needle of ["0235", "0236_debate_ai_calls.sql", "debate-ai-calls-forward0236.json", "packages/db/src/migration-forward0236.ts",
      "MIGRATION_FORWARD0236_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "TEAM_GRANT", "debateai_billing_runtime", "debateai_staff_security_owner",
      "IMPROVE_READING_OFFERED", "DEBATE_AI_CALLS_INPUT_INVALID", "ledger_entry_run", "model_spend_run_idx", "staff.ai_work_access_internal",
      "staff.open_ai_work", "money", "tests/integration/debate-ai-calls-0236.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toContain(
      "and reading the AIs' work (0235, below) the one hundred and twenty-fifth, and every AI call of one debate (0236, below) the one hundred and twenty-sixth,");
    // The step after it (0237) moved the list's end and the step-before pointer on; that step's own test pins them now.
  });
  it("chains publishing waits for its checks 0237 after 0236 as an expand step that adds one table and sixteen functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // A Publish whose checks could not run, kept as a wait the sweep tries again and publishes. Found by name, so a later step
    // leaves this test as it is; while it is the chain head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0237_publish_waits.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0236_debate_ai_calls.sql", "0237_publish_waits.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/publish-waits-forward0237.json")).toString("utf8"))).toEqual({
      version: "publish-waits-forward0237-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0236_debate_ai_calls.sql", manifestSha256: sha256(await bytesOf("lineage/debate-ai-calls-forward0236.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0237_publish_waits.sql", sha256: sha256(await bytesOf("0237_publish_waits.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/publish-waits-forward0237.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, sixteen functions and their grants; nothing of billing, nothing earlier altered, dropped or replaced.
    const FUNCTIONS = ["identity.publish_wait_holds(uuid)", "identity.publish_wait_open_internal(uuid,uuid,uuid,text,integer,text)",
      "identity.publish_wait_subject_internal(uuid)", "identity.claim_publish_wait(uuid)", "identity.mark_publish_wait_published(uuid,uuid)",
      "identity.read_own_publish_wait(uuid,uuid)", "identity.mark_publish_wait_seen(uuid,uuid)", "identity.read_own_publish_waits(uuid,uuid[])",
      "identity.cancel_publish_wait(uuid,uuid)", "identity.read_publish_waits_due(integer)", "identity.take_publish_wait_try(uuid,integer)",
      "identity.end_publish_wait(uuid,text,jsonb)", "identity.forget_erased_debate_publish_wait(uuid)",
      "core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text)", "core.prepare_waiting_publication(uuid,uuid)",
      "core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(["identity.publish_wait"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_publish_wait(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.mark_publish_wait_seen(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_publish_waits(uuid,uuid[]) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.cancel_publish_wait(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_publish_waits_due(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.take_publish_wait_try(uuid,integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.end_publish_wait(uuid,text,jsonb) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION core.prepare_waiting_publication(uuid,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_publish_wait(uuid) TO debateai_erasure_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE POLICY\b|\bDROP\b|\bCREATE TRIGGER\b/u);
    // The only ALTER TABLE gives the step's own table its owner; the only CHECKs and the cascade are the new table's.
    expect([...statements.matchAll(/\bALTER TABLE\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual(["ALTER TABLE identity.publish_wait OWNER TO %I', v_owner);"]);
    // No question, answer or report text: the sealed snapshot it is handed is written once, and the refusal is the check's statement of
    // codes, bounded in size.
    expect(statements).not.toMatch(/\bquestion_line\b|\braw_text\b|\bparse_error\b/u);
    expect(statements.match(/\bcontent_ciphertext\b/gu)).toHaveLength(1);
    expect(statements).toContain("octet_length(refusal::text) <= 1024");
    // The press keeps the wait only with a live session and an unconsumed PUBLISH grant for this debate, and consumes that grant.
    expect(statements).toContain("AND step_grant.action = 'PUBLISH' AND step_grant.target_run_id = p_run_id AND step_grant.target_account_id IS NULL");
    expect(statements).toContain("UPDATE identity.step_up_grant SET consumed_at = v_now WHERE step_up_grant_id = v_grant AND consumed_at IS NULL;");
    // The tries are bounded in the table and counted before any AI is asked.
    expect(statements).toContain("CHECK (tries BETWEEN 0 AND 12)");
    expect(statements).toContain("p_max_tries NOT BETWEEN 1 AND 12");
    // What must hold at every try and inside the publishing transaction: the session that pressed not signed out or revoked, no
    // passkey of the account removed since the press, and the content under 0085's encryption version; the publish takes the
    // press's locks in the press's order and compares the pen name.
    expect(statements).toContain("WHERE session.session_id = wait.session_id AND identity_user.owner_ref = wait.owner_ref AND session.revoked_at IS NULL)");
    expect(statements).toContain("WHERE identity_user.owner_ref = wait.owner_ref AND passkey.revoked_at >= wait.asked_at)");
    expect(statements).toContain("AND run.content_encryption_version = 1)");
    for (const name of ["core.open_publish_wait", "core.prepare_waiting_publication", "core.publish_waiting_debate"]) {
      const body = statements.slice(statements.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`));
      const own = body.slice(0, body.indexOf("\n$$;"));
      const order = ["identity.lock_security_subjects(", "FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE"]
        .concat(name === "core.prepare_waiting_publication" ? ["identity.claim_publish_wait("] : ["identity.lock_account_t9_internal(",
          name === "core.open_publish_wait" ? "identity.publish_wait_open_internal(" : "identity.claim_publish_wait("]);
      const at = order.map((needle) => own.indexOf(needle));
      expect(at.every((place) => place > 0), name).toBe(true);
      expect([...at].sort((x, y) => x - y), name).toEqual(at);
    }
    expect(statements).toContain("IF v_account.pseudonym IS DISTINCT FROM p_expected_pseudonym THEN RETURN 'CHANGED'; END IF;");
    const loader = await readFile(new URL("migration-forward0237.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0236_debate_ai_calls.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    expect(loader).toContain('"identity.publish_wait"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Publishing waits for its checks (0237)"));
    expect(section.startsWith("## Publishing waits for its checks (0237)")).toBe(true);
    for (const needle of ["0236", "0237_publish_waits.sql", "publish-waits-forward0237.json", "packages/db/src/migration-forward0237.ts",
      "MIGRATION_FORWARD0237_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime", "debateai_rls_all_accounts",
      "PUBLISH_WAIT_OWNER_UNABLE", "identity.publish_wait", "tests/integration/publish-waits-0237.test.ts", "NOT_CHECKED", "plan_tier",
      "revoked_at", "content_encryption_version", "lock_account_t9_internal", "CHANGED", "public_copy_digest", "debateai_erasure_runtime",
      "identity.consumer_passkey_credential.revoked_at",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and publishing waits for its checks \(0237, below\) the one hundred and twenty-seventh[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0237_publish_waits.sql") {
      expect(flat).toContain("(0237, below) the one hundred and twenty-seventh. A step is added");
      for (const needle of ["(after 0237: 0237, `publish-waits-forward0237.json`, and", "0131 to 0237 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains cache writes 0238 after 0237 as an expand step that adds two columns and two functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // What a call wrote to the vendor's prompt cache, and 0236's read and door under new names with it. Found by name, so a later
    // step leaves this test as it is; while it is the chain head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0238_cache_write_tokens.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0237_publish_waits.sql", "0238_cache_write_tokens.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/cache-write-tokens-forward0238.json")).toString("utf8"))).toEqual({
      version: "cache-write-tokens-forward0238-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0237_publish_waits.sql", manifestSha256: sha256(await bytesOf("lineage/publish-waits-forward0237.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0238_cache_write_tokens.sql", sha256: sha256(await bytesOf("0238_cache_write_tokens.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/cache-write-tokens-forward0238.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    // Two nullable columns without a default, and their CHECKs added NOT VALID after the reviewed drops: no other table changes.
    expect(statements.match(/^ALTER TABLE [^\n]+$/gmu)).toEqual([
      "ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS cache_write_tokens integer NULL;",
      "ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS cache_write_1h_tokens integer NULL;",
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_tokens_non_negative;",
      "ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_cache_write_tokens_non_negative CHECK (",
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_1h_tokens_within_total;",
      "ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_cache_write_1h_tokens_within_total CHECK ("
    ]);
    expect(statements).toContain("  cache_write_tokens IS NULL OR cache_write_tokens >= 0\n) NOT VALID;");
    expect(statements).toContain(
      "  cache_write_1h_tokens IS NULL OR (cache_write_1h_tokens >= 0 AND cache_write_tokens IS NOT NULL AND cache_write_1h_tokens <= cache_write_tokens)\n) NOT VALID;");
    const lines = step.sql.split("\n");
    const reviewedAt = lines.flatMap((line, index) => line.startsWith("-- n1: reviewed ") ? [index] : []);
    expect(reviewedAt.map((index) => lines[index + 1])).toEqual([
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_tokens_non_negative;",
      "ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_1h_tokens_within_total;"
    ]);
    // Two new functions and grants on what it creates; nothing of billing, no earlier function replaced.
    const FUNCTIONS = ["ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)", "staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
    ]);
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY)\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // Replay-safe: the two DROPs are of the step's own CHECKs, each just before it is added again.
    expect([...statements.matchAll(/\bDROP\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_tokens_non_negative;",
      "DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_1h_tokens_within_total;"
    ]);
    // What a person or a model wrote is never read: not the reply, not its refusal's code column, not a sealed column.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b|\brefusal_issues\b/u);
    // The read and the door are 0236's, word for word, but for their names and the one more key read from the reply.
    const before = (await bytesOf("0236_debate_ai_calls.sql")).toString("utf8");
    const body = (sql: string, start: string, end: string): string => {
      const from = sql.indexOf(start);
      expect(from, start).toBeGreaterThanOrEqual(0);
      return sql.slice(from, sql.indexOf(end, from) + end.length);
    };
    const swapped = (text: string, swaps: ReadonlyArray<readonly [string, string]>): string => swaps.reduce((result, [from, to]) => {
      expect(result.split(from).length - 1, from).toBe(1);
      return result.replace(from, to);
    }, text);
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls_v2(", "\n$$;\n")).toBe(swapped(
      body(before, "CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls(", "\n$$;\n"), [
        ["ledger.read_debate_ai_calls(", "ledger.read_debate_ai_calls_v2("],
        ["artifact.cached_input_tokens, artifact.reply_form,", "artifact.cached_input_tokens, artifact.cache_write_tokens, artifact.reply_form,"],
        ["reply.cached_input_tokens, reply.reply_form,", "reply.cached_input_tokens, reply.cache_write_tokens, reply.reply_form,"],
        ["'cached_tokens', shown.cached_input_tokens, 'limit',", "'cached_tokens', shown.cached_input_tokens, 'cache_write_tokens', shown.cache_write_tokens, 'limit',"]
      ]));
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls_v2(", "\nEND $$;\n")).toBe(swapped(
      body(before, "CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls(", "\nEND $$;\n"), [
        ["staff.read_debate_ai_calls(", "staff.read_debate_ai_calls_v2("],
        ["ledger.read_debate_ai_calls(p_ref,", "ledger.read_debate_ai_calls_v2(p_ref,"]
      ]));
    // No earlier step names the columns or the new functions; 0236's two are left as they are.
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/cache_write_tokens|cache_write_1h_tokens|read_debate_ai_calls_v2/u);
    expect(step.sql).not.toMatch(/FUNCTION (?:ledger|staff)\.read_debate_ai_calls\(/u);
    const loader = await readFile(new URL("migration-forward0238.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0237_publish_waits.sql";');
    expect(loader).toContain('const COLUMNS: readonly string[] = ["cache_write_1h_tokens", "cache_write_tokens"];');
    expect(loader).toContain('const CONSTRAINTS: readonly string[] = ["raw_artifact_cache_write_1h_tokens_within_total", "raw_artifact_cache_write_tokens_non_negative"];');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Cache writes (0238)"));
    expect(section.startsWith("## Cache writes (0238)")).toBe(true);
    for (const needle of ["0236", "0238_cache_write_tokens.sql", "cache-write-tokens-forward0238.json", "packages/db/src/migration-forward0238.ts",
      "MIGRATION_FORWARD0238_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "ledger.raw_artifact", "cache_write_tokens", "cache_write_1h_tokens",
      "raw_artifact_cache_write_tokens_non_negative", "raw_artifact_cache_write_1h_tokens_within_total", "NOT VALID", "cacheWriteTokensColumns",
      "debateai_billing_runtime", "debateai_staff_security_owner", "IMPROVE_READING_OFFERED", "DEBATE_AI_CALLS_INPUT_INVALID", "money",
      "packages/db/src/ai-problems.ts", "tests/integration/cache-write-tokens-0238.test.ts", "tests/integration/debate-ai-calls-0236.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and cache writes \(0238, below\) the one hundred and twenty-eighth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0238_cache_write_tokens.sql") {
      expect(flat).toContain("(0238, below) the one hundred and twenty-eighth. A step is added");
      for (const needle of ["(after 0238: 0238, `cache-write-tokens-forward0238.json`, and", "0131 to 0238 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the backups the AI reads missed 0240 after 0238 as an expand step that adds four functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // The next versions of the AI problems read and the read of one debate's calls, and their doors. Found by name, so a later step
    // leaves this test as it is; while it is the chain head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0240_backups_in_ai_reads.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0238_cache_write_tokens.sql", "0240_backups_in_ai_reads.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/backups-in-ai-reads-forward0240.json")).toString("utf8"))).toEqual({
      version: "backups-in-ai-reads-forward0240-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0238_cache_write_tokens.sql", manifestSha256: sha256(await bytesOf("lineage/cache-write-tokens-forward0238.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0240_backups_in_ai_reads.sql", sha256: sha256(await bytesOf("0240_backups_in_ai_reads.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/backups-in-ai-reads-forward0240.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: four functions and grants on what it creates; no table, column, index or trigger, nothing of billing.
    const FUNCTIONS = ["ledger.read_ai_problems_v2(integer)", "staff.read_ai_problems_v3(jsonb,text,integer,boolean)",
      "ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)", "staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.read_ai_problems_v2(integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY)\b|\bALTER TABLE\b|\bDROP\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // What a person or a model wrote is never read: not the reply, not its refusal's code column, not a sealed column.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b/u);
    // The same owners, definer, search_path and grants as the versions before: each door owned by the staff owner, each read kept by
    // the migration's owner, both revoked from every login first.
    expect(statements.match(/^ALTER FUNCTION [^\n]+$/gmu)).toEqual([
      "ALTER FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;",
      "ALTER FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean) OWNER TO debateai_staff_security_owner;"
    ]);
    expect(statements).toContain("  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;");
    // Each read and door is the version before, word for word, but for its name, the read it calls and the backups it now knows.
    const body = (sql: string, start: string, end: string): string => {
      const from = sql.indexOf(start);
      expect(from, start).toBeGreaterThanOrEqual(0);
      return sql.slice(from, sql.indexOf(end, from) + end.length);
    };
    // Each swap's text is taken as it is: the SQL holds `$'`, which a replacement string would read as a pattern.
    const swapped = (text: string, swaps: ReadonlyArray<readonly [string, string]>): string => swaps.reduce((result, [from, to]) => {
      expect(result.split(from).length - 1, from).toBe(1);
      return result.split(from).join(to);
    }, text);
    const problems =(await bytesOf("0234_ai_problems.sql")).toString("utf8");
    const reading = (await bytesOf("0235_ai_work_reading.sql")).toString("utf8");
    const cache = (await bytesOf("0238_cache_write_tokens.sql")).toString("utf8");
    const pathWriter = (row: string) => `          WHEN ${row}.subject_item_id = 'paths-main-answer' AND ${row}.call_site_key ~ '^COMPOSER:SYNTHESIZER:(INITIAL|RETRY):[0-9]+$'\n`
      + "            THEN 'COMPOSER:SYNTHESIZER'\n";
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION ledger.read_ai_problems_v2(", "\n$$;\n")).toBe(swapped(
      body(problems, "CREATE OR REPLACE FUNCTION ledger.read_ai_problems(", "\n$$;\n"), [
        ["ledger.read_ai_problems(", "ledger.read_ai_problems_v2("],
        ["        -- The seat's other key: a seat's main and its runner-up answer the same call under these two suffixes.\n",
          "        -- The seat's other key: a seat's main and its runner-up answer the same call under these two suffixes. A key with no seat\n"
          + "        -- suffix has its runner-up at the same key with `:seat:runnerUp` after it (the web planner's and readers 2 and 3's backups).\n"],
        ["':seat:runnerUp$', ':seat:main')\n        END AS seat_twin,",
          "':seat:runnerUp$', ':seat:main')\n          ELSE sends.call_site_key || ':seat:runnerUp'\n        END AS seat_twin,"],
        ["        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds.\n",
          "        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds. A path\n"
          + "        -- debate's main answer is one writer at `COMPOSER:SYNTHESIZER:INITIAL:1`, then `RETRY:<r>` (apps/runner paths-main-answer.ts),\n"
          + "        -- named by its own subject: a classic debate's answer uses the same keys, and its backups answer at the planned key.\n"],
        ["':ANSWER_ASKED$', ':ANSWER')\n        END AS writer,", `':ANSWER_ASKED$', ':ANSWER')\n${pathWriter("sends")}        END AS writer,`],
        [" = problems.writer)),\n            false) AS backup", " = problems.writer)\n"
          + "            -- A path debate's main answer: another AI wrote a round of the same writer (a backup writer's loop numbers its rounds\n"
          + "            -- after the first writer's, `RETRY:<r>`).\n"
          + "            OR (problems.writer = 'COMPOSER:SYNTHESIZER' AND answer.actor_ref <> problems.actor_ref\n"
          + "              AND answer.call_site_key ~ '^COMPOSER:SYNTHESIZER:(INITIAL|RETRY):[0-9]+$')\n"
          + "            -- The check of a contribution to a public debate: the first maker at `:1`, every other maker in turn at `:2`\n"
          + "            -- (apps/runner public-contribution.ts).\n"
          + "            OR (problems.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:1' AND answer.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:2'\n"
          + "              AND answer.actor_ref <> problems.actor_ref)),\n            false) AS backup"]
      ]));
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION staff.read_ai_problems_v3(", "\nEND $$;\n")).toBe(swapped(
      body(reading, "CREATE OR REPLACE FUNCTION staff.read_ai_problems_v2(", "\nEND $$;\n"), [
        ["staff.read_ai_problems_v2(", "staff.read_ai_problems_v3("],
        ["v_result:=ledger.read_ai_problems(p_days);", "v_result:=ledger.read_ai_problems_v2(p_days);"]
      ]));
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls_v3(", "\n$$;\n")).toBe(swapped(
      body(cache, "CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls_v2(", "\n$$;\n"), [
        ["ledger.read_debate_ai_calls_v2(", "ledger.read_debate_ai_calls_v3("],
        ["at later rounds (0234's rule).\n", "at later rounds (0240's rule,\n"
          + "        -- with a path debate's main answer one writer at `COMPOSER:SYNTHESIZER:INITIAL:1`, then `RETRY:<r>`, by its own subject).\n"],
        ["':ANSWER_ASKED$', ':ANSWER')\n        END AS writer", `':ANSWER_ASKED$', ':ANSWER')\n${pathWriter("entry")}        END AS writer`],
        ["          'second_send', shown.at_key_by_ai > 1 OR shown.call_site_key ~ ':RETRY:[0-9]+$' OR COALESCE(",
          "          -- A numbered retry (`:RETRY:<n>`) is the same AI asked again, but for a path debate's backup writer's first round: no\n"
          + "          -- earlier round of that writer is its own.\n"
          + "          'second_send', shown.at_key_by_ai > 1\n"
          + "            OR (shown.call_site_key ~ ':RETRY:[0-9]+$' AND (shown.writer IS DISTINCT FROM 'COMPOSER:SYNTHESIZER' OR shown.at_writer_by_ai > 1))\n"
          + "            OR COALESCE("],
        ["          'backup', shown.backup_key OR shown.call_site_key ~ ':seat:runnerUp$' OR shown.at_key > shown.at_key_by_ai\n",
          "          -- A contribution check's `:2` is always another maker after the first (apps/runner public-contribution.ts).\n"
          + "          'backup', shown.backup_key OR shown.call_site_key ~ ':seat:runnerUp$' OR shown.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:2'\n"
          + "            OR shown.at_key > shown.at_key_by_ai\n"]
      ]));
    expect(body(step.sql, "CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls_v3(", "\nEND $$;\n")).toBe(swapped(
      body(cache, "CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls_v2(", "\nEND $$;\n"), [
        ["staff.read_debate_ai_calls_v2(", "staff.read_debate_ai_calls_v3("],
        ["ledger.read_debate_ai_calls_v2(p_ref,", "ledger.read_debate_ai_calls_v3(p_ref,"]
      ]));
    // No earlier step names the new functions; the earlier versions are left as they are.
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) {
      expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/read_ai_problems_v2\(integer|ledger\.read_ai_problems_v2|read_ai_problems_v3|read_debate_ai_calls_v3/u);
    }
    expect(step.sql).not.toMatch(/FUNCTION (?:ledger\.read_ai_problems|staff\.read_ai_problems_v2|(?:ledger|staff)\.read_debate_ai_calls(?:_v2)?)\(/u);
    const loader = await readFile(new URL("migration-forward0240.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0238_cache_write_tokens.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Backups in the AI reads (0240)"));
    expect(section.startsWith("## Backups in the AI reads (0240)")).toBe(true);
    for (const needle of ["0238", "0239", "0240_backups_in_ai_reads.sql", "backups-in-ai-reads-forward0240.json", "packages/db/src/migration-forward0240.ts",
      "MIGRATION_FORWARD0240_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "paths-main-answer", "COMPOSER:SYNTHESIZER:RETRY:<r>",
      ":seat:runnerUp", "CONTRIBUTION_CHECK:CHECKER:2", "second_send", "debateai_billing_runtime", "debateai_staff_security_owner",
      "IMPROVE_READING_OFFERED", "AI_PROBLEMS_INPUT_INVALID", "DEBATE_AI_CALLS_INPUT_INVALID", "packages/db/src/ai-problems.ts",
      "tests/integration/backups-in-ai-reads-0240.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the backups the AI reads missed \(0240, below\) the one hundred and twenty-ninth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0240_backups_in_ai_reads.sql") {
      expect(flat).toContain("(0240, below) the one hundred and twenty-ninth. A step is added");
      for (const needle of ["(after 0240: 0240, `backups-in-ai-reads-forward0240.json`, and", "0131 to 0240 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the export's improve setting and publish waits 0241 after 0240 as an expand step that adds two functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Two readers for the person's data export. Found by name, so a later step leaves this test as it is; while it is the chain
    // head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0241_export_improve_setting_and_publish_waits.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0240_backups_in_ai_reads.sql", "0241_export_improve_setting_and_publish_waits.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/export-improve-setting-and-publish-waits-forward0241.json")).toString("utf8"))).toEqual({
      version: "export-improve-setting-and-publish-waits-forward0241-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0240_backups_in_ai_reads.sql", manifestSha256: sha256(await bytesOf("lineage/backups-in-ai-reads-forward0240.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0241_export_improve_setting_and_publish_waits.sql", sha256: sha256(await bytesOf("0241_export_improve_setting_and_publish_waits.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/export-improve-setting-and-publish-waits-forward0241.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: two functions and the export worker's grants on them; no table, column, index or trigger, nothing of billing.
    const FUNCTIONS = ["identity.read_data_export_improve_setting(uuid,uuid)", "identity.read_data_export_publish_waits(uuid,uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual(
      FUNCTIONS.map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO debateai_data_export_worker;`));
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY)\b|\bALTER TABLE\b|\bDROP\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // What a person or a model wrote is never read, nor the team's record of openings, nor a wait's session, digest or tries.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b/u);
    const readers = statements.slice(0, statements.indexOf("DO $export_improve_waits_owner$"));
    expect(readers).not.toMatch(/\bai_work_opening\b|\bsession_id\b|\banswer_id\b|\bpublic_copy_digest\b|\btries\b|\bnext_try_at\b|\bended_seen_at\b|\bpublication_ref\b/u);
    // The setting is read through 0235's own function, the one Settings reads; each reader asks 0128's lease gate first.
    expect(readers).toContain("v_state := identity.improve_setting_state_internal(v_user);");
    expect(readers.match(/identity\.data_export_lease_user\(p_export_id, p_worker\)/gu)).toHaveLength(2);
    // The one dynamic block, reviewed: it gives the two functions their owners.
    const lines = step.sql.split("\n");
    const reviewedAt = lines.flatMap((line, index) => line.startsWith("-- n1: reviewed ") ? [index] : []);
    expect(reviewedAt.map((index) => lines[index + 1])).toEqual(["DO $export_improve_waits_owner$"]);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/read_data_export_improve_setting|read_data_export_publish_waits/u);
    const loader = await readFile(new URL("migration-forward0241.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0240_backups_in_ai_reads.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The export's improve setting and publish waits (0241)"));
    expect(section.startsWith("## The export's improve setting and publish waits (0241)")).toBe(true);
    for (const needle of ["0240", "0241_export_improve_setting_and_publish_waits.sql", "export-improve-setting-and-publish-waits-forward0241.json",
      "packages/db/src/migration-forward0241.ts", "MIGRATION_FORWARD0241_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "identity.improve_setting_state_internal", "identity.ai_work_opening", "identity.publish_wait", "identity.data_export_lease_user",
      "DATA_EXPORT_LEASE_INVALID", "EXPORT_IMPROVE_WAITS_OWNER_UNABLE", "debateai_data_export_worker", "ON DELETE CASCADE", "help_us_improve",
      "applies_to_a_debate_now", "identity.ai_work_public_run_internal",
      "publish_waits", "public_copy_digest", "packages/db/src/data-export.ts", "tests/integration/export-improve-setting-and-publish-waits-0241.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the export's improve setting and publish waits \(0241, below\) the one hundred and thirtieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0241_export_improve_setting_and_publish_waits.sql") {
      expect(flat).toContain("(0241, below) the one hundred and thirtieth. A step is added");
      for (const needle of ["(after 0241: 0241, `export-improve-setting-and-publish-waits-forward0241.json`, and", "0131 to 0241 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains late, not lost 0242 after 0241 as an expand step that adds one table and thirty-three functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // A story or a report whose writers all failed on our side, kept as late and tried again. Found by name, so a later step leaves this
    // test as it is; while it is the chain head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0242_late_work.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0241_export_improve_setting_and_publish_waits.sql", "0242_late_work.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/late-work-forward0242.json")).toString("utf8"))).toEqual({
      version: "late-work-forward0242-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0241_export_improve_setting_and_publish_waits.sql", manifestSha256: sha256(await bytesOf("lineage/export-improve-setting-and-publish-waits-forward0241.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0242_late_work.sql", sha256: sha256(await bytesOf("0242_late_work.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/late-work-forward0242.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, thirty-three functions, its two triggers and their grants; nothing of billing, nothing earlier changed.
    const FUNCTIONS = ["identity.enforce_late_work_content()", "identity.guard_late_work()", "identity.late_work_standing_internal(uuid,uuid)",
      "identity.late_work_settled_internal(text,uuid,integer,uuid,integer)", "identity.late_work_wait_internal(integer)",
      "identity.late_work_try_running_internal(text,uuid,text,timestamptz,timestamptz)",
      "identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)", "identity.read_late_stories_due(integer)",
      "identity.read_late_reports_due(text,integer)", "identity.read_unreported_closings_v2(integer)",
      "identity.read_public_reports_unwritten_v2(integer)", "identity.take_late_work_try(text,uuid)", "identity.wait_late_work_try(text,uuid)",
      "identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)", "identity.end_late_work(text,uuid,text,text)",
      "identity.retire_late_work(integer)", "identity.read_late_work_site_owed(integer)",
      "identity.mark_late_work_site_settled(text,uuid,timestamptz)", "identity.run_story_late_try_running(uuid)",
      "identity.read_late_work_room_due(integer)", "identity.grant_late_work_room(text,uuid)", "identity.read_own_late_work(uuid,uuid)",
      "identity.read_own_late_public_reports(uuid,uuid)", "identity.run_story_is_late(uuid)", "identity.late_work_list_internal(integer)",
      "staff.read_late_work(jsonb,text,integer,boolean)", "identity.press_late_work_internal(text,uuid,uuid,uuid)",
      "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)", "identity.late_work_site_share_internal(uuid[])",
      "staff.read_site_share(jsonb,text,uuid[])", "identity.claim_late_work_mail(integer)",
      "identity.complete_late_work_mail(text,uuid,uuid,boolean)", "identity.forget_erased_debate_late_work(uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(["identity.late_work"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_late_stories_due(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_late_reports_due(text,integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_unreported_closings_v2(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_public_reports_unwritten_v2(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.take_late_work_try(text,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.wait_late_work_try(text,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_late_work_failure(text,uuid,text,text,boolean,boolean) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.end_late_work(text,uuid,text,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.retire_late_work(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_late_work_site_owed(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.mark_late_work_site_settled(text,uuid,timestamptz) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.run_story_is_late(uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.run_story_late_try_running(uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_late_work_room_due(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.grant_late_work_room(text,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.claim_late_work_mail(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.complete_late_work_mail(text,uuid,uuid,boolean) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_late_work(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_own_late_public_reports(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_late_work(jsonb,text,integer,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_site_share(jsonb,text,uuid[]) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.late_work_list_internal(integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.press_late_work_internal(text,uuid,uuid,uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.late_work_site_share_internal(uuid[]) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_late_work(uuid) TO debateai_erasure_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE POLICY\b|\bALTER TABLE\b/u);
    // Its only DROPs are its own two triggers, each just before it is created again on its own new table.
    expect([...statements.matchAll(/\bDROP\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "DROP TRIGGER IF EXISTS aaa_enforce_late_work_content ON identity.late_work;", "DROP TRIGGER IF EXISTS guard_late_work ON identity.late_work;"]);
    // No question, answer, report or reply text is read; the one sealed column is a story's own material, checked by 0132's three checks.
    expect(statements).not.toMatch(/\bquestion_line\b|\braw_text\b|\bparse_error\b/u);
    expect(statements).toContain("core.content_envelope_attestation_bytes(NEW.run_id, 'identity.late_work', NEW.item_id::text, 'content_ciphertext', NEW.content_ciphertext)");
    // Bounded: a round lasts a day, at most twenty rounds, the spacing a dig step's; the
    // material and the ended rows go 30 days on; the team's email is claimed at most three times and twenty times a day.
    expect(statements.match(/interval '24 hours'/gu)).toHaveLength(2);
    expect(statements).toContain("mail_tries BETWEEN 0 AND 3");
    expect(statements).toContain("v_room := 20 - ");
    expect(statements).toContain("CHECK (round BETWEEN 1 AND 20)");
    // The press under the list's own rule (the Owner, or a member given "may read AI work" while it is offered), audited as who pressed.
    expect(statements).toContain("IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;");
    expect(statements).toContain("AND audit.ticket_ref = 'late-work:' || p_item_id::text) THEN");
    const loader = await readFile(new URL("migration-forward0242.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0241_export_improve_setting_and_publish_waits.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    expect(loader).toContain('"identity.late_work"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Late, not lost (0242)"));
    expect(section.startsWith("## Late, not lost (0242)")).toBe(true);
    for (const needle of ["0241", "0242_late_work.sql", "late-work-forward0242.json", "packages/db/src/migration-forward0242.ts",
      "MIGRATION_FORWARD0242_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime", "debateai_rls_all_accounts",
      "debateai_erasure_runtime", "debateai_staff_security_owner", "identity.late_work", "CONTENT_CARRIERS", "tests/integration/late-work-0242.test.ts",
      "TEAM_GRANT", "late-work:<item>", "DIG_RESULT_RETRY", "LATE_WORK_DEBATE_NOT_ERASED", "REPEATED", "PAUSED", "30 days",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and late, not lost \(0242, below\) the one hundred and thirty-first[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0242_late_work.sql") {
      expect(flat).toContain("(0242, below) the one hundred and thirty-first. A step is added");
      for (const needle of ["(after 0242: 0242, `late-work-forward0242.json`, and", "0131 to 0242 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains what a debate was expected to take 0243 after 0242 as an expand step that adds one table and ten functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0243_run_expected_figure.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0242_late_work.sql", "0243_run_expected_figure.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/run-expected-figure-forward0243.json")).toString("utf8"))).toEqual({
      version: "run-expected-figure-forward0243-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0242_late_work.sql", manifestSha256: sha256(await bytesOf("lineage/late-work-forward0242.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0243_run_expected_figure.sql", sha256: sha256(await bytesOf("0243_run_expected_figure.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/run-expected-figure-forward0243.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, its update guard, nine definers and their grants; no billing object made or changed, nothing earlier
    // changed.
    const FUNCTIONS = ["ledger.reject_run_expected_figure_update()",
      "ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)",
      "ledger.read_run_expected_high(uuid)", "ledger.run_own_work_micros(uuid)",
      "ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])",
      "ledger.read_expected_call_charges(date,integer)", "ledger.read_own_run_expected(uuid,uuid)", "ledger.read_expected_comparison(integer,integer)",
      "staff.read_expected_comparison(jsonb,text,integer,integer)", "identity.forget_erased_debate_expected_figure(uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(["ledger.run_expected_figure"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION ledger.read_run_expected_high(uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[]) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION ledger.read_expected_call_charges(date,integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION ledger.read_own_run_expected(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_expected_comparison(jsonb,text,integer,integer) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION ledger.read_expected_comparison(integer,integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_expected_figure(uuid) TO debateai_erasure_runtime;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    // Billing is only read, once: the person's read asks 0084's charge scope whose debate it is, as the shares are read.
    expect([...statements.matchAll(/\bbilling\.[a-z_]+/gu)].map(([name]) => name)).toEqual(["billing.run_charge_scope"]);
    expect(statements).not.toMatch(/\bCREATE POLICY\b|\bALTER TABLE\b/u);
    // A dig is told by what the run is, never by where its paths came from.
    expect(statements).not.toMatch(/paths_source/u);
    expect(statements).toContain("COALESCE(identity.run_is_dig(candidate.run_id), false) = p_dig");
    // The samples join only the charges since the window's start (no bound left to the end), check their sizes, and leave out a premium
    // debate its synthesis check removed, whose own work reads 0, as the person's own spend readers leave it out.
    expect(statements).not.toMatch(/\bHAVING\b/u);
    expect(statements).toContain("AND spend.recorded_at >= p_since");
    expect(statements).toContain("p_per_paths NOT BETWEEN 1 AND 20 OR p_per_owner IS NULL OR p_per_owner NOT BETWEEN 1 AND 5");
    expect(statements.match(/THEN serve\.run_removed_by_synthesis_check\(run\.run_id\) ELSE false END/gu)).toHaveLength(2);
    // Its only DROP is its own trigger, just before it is created again on its own new table.
    expect([...statements.matchAll(/\bDROP\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "DROP TRIGGER IF EXISTS reject_update ON ledger.run_expected_figure;"]);
    // Nothing a person or a model wrote is read: ids, codes, counts, amounts, shares and times only.
    expect(statements).not.toMatch(/\bquestion_line\b|\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b/u);
    // The person's read names no amount; the Owner's door asks TEAM_GRANT before and after.
    const own = statements.slice(statements.indexOf("CREATE OR REPLACE FUNCTION ledger.read_own_run_expected"),
      statements.indexOf("CREATE OR REPLACE FUNCTION ledger.read_expected_comparison"));
    expect(own).not.toMatch(/_micros\b/u);
    expect(own).toContain("identity.request_owner_matches(p_owner_ref)");
    expect(own).toContain("scope.owner_ref = p_owner_ref");
    expect(statements.match(/staff\.require_http_authority\(p_context,p_token,'TEAM_GRANT'\)/gu)).toHaveLength(2);
    const loader = await readFile(new URL("migration-forward0243.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0242_late_work.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    expect(loader).toContain('"ledger.run_expected_figure"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## What a debate was expected to take (0243)"));
    expect(section.startsWith("## What a debate was expected to take (0243)")).toBe(true);
    for (const needle of ["0242", "0243_run_expected_figure.sql", "run-expected-figure-forward0243.json", "packages/db/src/migration-forward0243.ts",
      "MIGRATION_FORWARD0243_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime", "debateai_rls_all_accounts",
      "debateai_erasure_runtime", "debateai_staff_security_owner", "ledger.run_expected_figure", "tests/integration/run-expected-figure-0243.test.ts",
      "TEAM_GRANT", "RUN_EXPECTED_FIGURE_DEBATE_NOT_ERASED", "RUN_EXPECTED_FIGURE_WRITTEN_ONCE", "MEASURED", "FIRST",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and what a debate was expected to take \(0243, below\) the one hundred and thirty-second[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0243_run_expected_figure.sql") {
      expect(flat).toContain("(0243, below) the one hundred and thirty-second. A step is added");
      for (const needle of ["(after 0243: 0243, `run-expected-figure-forward0243.json`, and", "0131 to 0243 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the key touch unlocks the team tools 0245 after 0243 as an expand step that adds one table and seven functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // A team member's fresh key touch writes a note; root's request service takes it once and starts the hour. Found by name, so a later
    // step leaves this test as it is; while it is the chain head it also pins the list's end and the step-before pointer, below.
    const at = names.indexOf("0245_team_tools_unlock.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0243_run_expected_figure.sql", "0245_team_tools_unlock.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/team-tools-unlock-forward0245.json")).toString("utf8"))).toEqual({
      version: "team-tools-unlock-forward0245-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0243_run_expected_figure.sql", manifestSha256: sha256(await bytesOf("lineage/run-expected-figure-forward0243.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0245_team_tools_unlock.sql", sha256: sha256(await bytesOf("0245_team_tools_unlock.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/team-tools-unlock-forward0245.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, seven functions, its two triggers and their grants; nothing of billing, nothing earlier changed.
    const FUNCTIONS = ["staff.guard_tools_unlock_request()", "staff.tools_unlock_standing_internal(timestamptz)", "staff.request_tools_unlock(jsonb,text)",
      "staff.read_tools_unlock(jsonb,text)", "staff.take_tools_unlock_request()", "staff.read_tools_unlock_unalerted(integer)",
      "staff.record_tools_unlock_alert(uuid,jsonb)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(["staff.tools_unlock_request"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION staff.request_tools_unlock(jsonb,text) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_tools_unlock(jsonb,text) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_tools_unlock_unalerted(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION staff.record_tools_unlock_alert(uuid,jsonb) TO debateai_rls_all_accounts;"
    ]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE POLICY\b|\bALTER TABLE (?!staff\.tools_unlock_request OWNER TO)/u);
    // Its only DROPs are its own two triggers, each just before it is created again on its own new table.
    expect([...statements.matchAll(/\bDROP\b[^\n]*/gu)].map(([line]) => line.trim())).toEqual([
      "DROP TRIGGER IF EXISTS guard_tools_unlock_request ON staff.tools_unlock_request;", "DROP TRIGGER IF EXISTS tools_unlock_request_kept ON staff.tools_unlock_request;"]);
    // Its rules: a fresh touch of 5 minutes, a note fresh for 2, an hour starting for 5, the hour of 60, ten a UTC day.
    expect(statements).toContain("IF v_touched IS NULL OR v_touched<=clock_timestamp()-interval '5 minutes' THEN");
    expect(statements).toContain("'dayLimit',10,");
    expect(statements).toContain("r.requested_at>p_now-interval '2 minutes'");
    expect(statements).toContain("max(r.taken_at)+interval '60 minutes'");
    expect(statements).toContain("(date_trunc('day',p_now AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')");
    // The note's audit row: 0085's GRANT by the member, reason SECURITY_RESPONSE, reference team-tools-unlock.
    expect(statements).toContain("jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','team-tools-unlock')");
    const loader = await readFile(new URL("migration-forward0245.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0243_run_expected_figure.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    expect(loader).toContain('"staff.tools_unlock_request"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The key touch unlocks the team tools (0245)"));
    expect(section.startsWith("## The key touch unlocks the team tools (0245)")).toBe(true);
    for (const needle of ["0243", "0245_team_tools_unlock.sql", "team-tools-unlock-forward0245.json", "packages/db/src/migration-forward0245.ts",
      "MIGRATION_FORWARD0245_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime", "debateai_rls_all_accounts",
      "debateai_staff_security_owner", "staff.tools_unlock_request", "tests/integration/team-tools-unlock-0245.test.ts", "team-tools-unlock",
      "TOOLS_UNLOCK_TOUCH_STALE", "TOOLS_UNLOCK_DAY_LIMIT", "KEYTOUCH",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the key touch unlocks the team tools \(0245, below\) the one hundred and thirty-third[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0245_team_tools_unlock.sql") {
      expect(flat).toContain("(0245, below) the one hundred and thirty-third. A step is added");
      for (const needle of ["(after 0245: 0245, `team-tools-unlock-forward0245.json`, and", "0131 to 0245 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the call records by debate 0246 after 0245 as an outside-transaction step of one concurrent index that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0246_call_prompt_run_recorded.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0245_team_tools_unlock.sql", "0246_call_prompt_run_recorded.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: true,
      concurrentIndex: { schema: "ledger", table: "call_prompt", name: "call_prompt_run_recorded" } });
    expect(step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--"))).toEqual([
      "CREATE INDEX CONCURRENTLY IF NOT EXISTS call_prompt_run_recorded ON ledger.call_prompt (run_id, recorded_at);"]);
    expect(JSON.parse((await bytesOf("lineage/call-prompt-run-recorded-forward0246.json")).toString("utf8"))).toEqual({
      version: "call-prompt-run-recorded-forward0246-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0245_team_tools_unlock.sql", manifestSha256: sha256(await bytesOf("lineage/team-tools-unlock-forward0245.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0246_call_prompt_run_recorded.sql", sha256: sha256(await bytesOf("0246_call_prompt_run_recorded.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) }
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/call-prompt-run-recorded-forward0246.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const loader = await readFile(new URL("migration-forward0246.ts", DB_SOURCE), "utf8");
    for (const needle of ["name:'0246_call_prompt_run_recorded.sql'", "previous:'0245_team_tools_unlock.sql'", "refusal:'MIGRATION_FORWARD0246_'",
      "schema:'ledger',table:'call_prompt',index:'call_prompt_run_recorded'", "loadConcurrentIndexStep"]) expect(loader, needle).toContain(needle);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Call records by debate (0246)"));
    expect(section.startsWith("## Call records by debate (0246)")).toBe(true);
    for (const needle of ["0245", "0246_call_prompt_run_recorded.sql", "call-prompt-run-recorded-forward0246.json",
      "packages/db/src/migration-forward0246.ts", "packages/db/src/migration-forward-concurrent-index.ts", "MIGRATION_FORWARD0246_",
      "`ledger.call_prompt_run_recorded`", "-- n1: expand", "-- n1: outside-transaction", "-- n1: keeps-verifier", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID", "verify-effective-capabilities-130.sql",
      "renumber", "tests/integration/call-prompt-run-recorded-0246.test.ts"]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the call records by debate \(0246, below\) the one hundred and thirty-fourth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0246_call_prompt_run_recorded.sql") {
      expect(flat).toContain("(0246, below) the one hundred and thirty-fourth. A step is added");
      for (const needle of ["(after 0246: 0246, `call-prompt-run-recorded-forward0246.json`, and", "0131 to 0246 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains deleting a debate takes its digs 0247 after 0246 as an expand step that adds six erasure functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0247_delete_takes_the_digs.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0246_call_prompt_run_recorded.sql", "0247_delete_takes_the_digs.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/delete-takes-the-digs-forward0247.json")).toString("utf8"))).toEqual({
      version: "delete-takes-the-digs-forward0247-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0246_call_prompt_run_recorded.sql", manifestSha256: sha256(await bytesOf("lineage/call-prompt-run-recorded-forward0246.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0247_delete_takes_the_digs.sql", sha256: sha256(await bytesOf("0247_delete_takes_the_digs.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/delete-takes-the-digs-forward0247.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new functions in erasure_digs: no table, no earlier function replaced, the four entry points the erasure login's.
    const FUNCTIONS = ["erasure_digs.private_erasure_dig_runs(uuid[],uuid)", "erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)",
      "erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)",
      "erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)",
      "erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamptz,timestamptz,integer,integer)",
      "erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW)\b/u);
    // Its own schema, which the release before does not count when it starts (it counts identity, core, serve, erasure_reconcile).
    expect([...step.sql.matchAll(/^CREATE SCHEMA [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual(["CREATE SCHEMA IF NOT EXISTS erasure_digs;"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT USAGE ON SCHEMA erasure_digs TO debateai_erasure_runtime;",
      ...FUNCTIONS.slice(2).map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO debateai_erasure_runtime;`)]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bALTER\b|\bDROP\b/u);
    // 0123's three and 0126's prepare are called, never redefined.
    for (const called of ["core.prepare_private_run_erasure(p_run_id", "core.resume_private_run_erasure(p_run_id",
      "core.finalize_private_run_erasure(p_erasure_id"]) expect(statements, called).toContain(called);
    const loader = await readFile(new URL("migration-forward0247.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0246_call_prompt_run_recorded.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Deleting a debate takes its digs (0247)"));
    expect(section.startsWith("## Deleting a debate takes its digs (0247)")).toBe(true);
    for (const needle of ["0246", "0247_delete_takes_the_digs.sql", "delete-takes-the-digs-forward0247.json", "packages/db/src/migration-forward0247.ts",
      "MIGRATION_FORWARD0247_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_erasure_runtime",
      "tests/integration/delete-takes-the-digs-0247.test.ts", "PRIVATE_ERASURE_DIGS_UNBOUNDED",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and deleting a debate takes its digs \(0247, below\) the one hundred and thirty-fifth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0247_delete_takes_the_digs.sql") {
      expect(flat).toContain("(0247, below) the one hundred and thirty-fifth. A step is added");
      for (const needle of ["(after 0247: 0247, `delete-takes-the-digs-forward0247.json`, and", "0131 to 0247 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains a dig deleted alone only when the rule allows it 0248 after 0247 as an expand step that adds the rule and one erasure entry point in its own schema, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0248_dig_deleted_alone_rule.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0247_delete_takes_the_digs.sql", "0248_dig_deleted_alone_rule.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/dig-deleted-alone-rule-forward0248.json")).toString("utf8"))).toEqual({
      version: "dig-deleted-alone-rule-forward0248-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0247_delete_takes_the_digs.sql", manifestSha256: sha256(await bytesOf("lineage/delete-takes-the-digs-forward0247.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0248_dig_deleted_alone_rule.sql", sha256: sha256(await bytesOf("0248_dig_deleted_alone_rule.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/dig-deleted-alone-rule-forward0248.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two new functions in a new schema the release before does not count: the rule (no login's) and the erasure login's entry point;
    // no table, nothing earlier replaced.
    const SIGNATURE = "erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)";
    const RULE = "erasure_dig_rule.private_erasure_dig_verdict(uuid[],uuid)";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual([RULE, SIGNATURE].map((signature) => signature.slice(0, signature.indexOf("("))));
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW)\b/u);
    expect([...step.sql.matchAll(/^CREATE SCHEMA [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual(["CREATE SCHEMA IF NOT EXISTS erasure_dig_rule;"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT USAGE ON SCHEMA erasure_dig_rule TO debateai_erasure_runtime;",
      `GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO debateai_erasure_runtime;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bALTER\b|\bDROP\b/u);
    // 0247's prepare is called, never redefined; the link a page may write is no fact of the rule's "is it a dig".
    expect(statements).toContain("FROM erasure_digs.prepare_private_run_erasure_with_digs(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash)");
    const isDig = statements.slice(statements.indexOf("IF NOT (EXISTS (SELECT 1 FROM identity.dig_run"), statements.indexOf("v_parents := ARRAY("));
    expect(isDig).toContain("RETURN 'NOT_A_DIG';");
    expect(isDig).toContain("identity.dig_run");
    expect(isDig).not.toContain("dig_link");
    expect(isDig).not.toContain("run_is_dig");
    const loader = await readFile(new URL("migration-forward0248.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0247_delete_takes_the_digs.sql";');
    for (const signature of [RULE, SIGNATURE]) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A dig is deleted alone only when the rule allows it (0248)"));
    expect(section.startsWith("## A dig is deleted alone only when the rule allows it (0248)")).toBe(true);
    for (const needle of ["0247", "0248_dig_deleted_alone_rule.sql", "dig-deleted-alone-rule-forward0248.json", "packages/db/src/migration-forward0248.ts",
      "MIGRATION_FORWARD0248_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_erasure_runtime", "DIG_NOT_DELETABLE",
      "tests/integration/dig-deleted-alone-rule-0248.test.ts", "erasure_dig_rule.prepare_private_run_erasure_checked",
      "erasure_dig_rule.private_erasure_dig_verdict", "DIG_RULE_UNREAD", "identity:page-memory:", "identity:dig-model:"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a dig is deleted alone only when the rule allows it \(0248, below\) the one hundred and thirty-sixth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0248_dig_deleted_alone_rule.sql") {
      expect(flat).toContain("(0248, below) the one hundred and thirty-sixth. A step is added");
      for (const needle of ["(after 0248: 0248, `dig-deleted-alone-rule-forward0248.json`, and", "0131 to 0248 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the list of public debates by language 0249 after 0248 as an expand step that adds two reads beside 0232's list, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0249_public_listing_languages.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0248_dig_deleted_alone_rule.sql", "0249_public_listing_languages.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-listing-languages-forward0249.json")).toString("utf8"))).toEqual({
      version: "public-listing-languages-forward0249-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0248_dig_deleted_alone_rule.sql", manifestSha256: sha256(await bytesOf("lineage/dig-deleted-alone-rule-forward0248.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0249_public_listing_languages.sql", sha256: sha256(await bytesOf("0249_public_listing_languages.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-listing-languages-forward0249.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two new reads beside 0232's list, the marker's alone; no table, index or trigger, nothing earlier replaced or taken back.
    const LANGUAGES = "serve.read_public_listing_languages()";
    const PAGE = "serve.read_public_listing_in(text[],integer,integer)";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual([LANGUAGES, PAGE].map((signature) => signature.slice(0, signature.indexOf("("))));
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      `GRANT EXECUTE ON FUNCTION ${LANGUAGES} TO debateai_rls_all_accounts;`,
      `GRANT EXECUTE ON FUNCTION ${PAGE} TO debateai_rls_all_accounts;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|\bALTER TABLE\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b/u);
    // The language read is the one saved with the debate, its first part; 0232's read is the owner's source, never redefined.
    expect(statements).toContain("split_part(run.argument_language_tag, '-', 1)");
    expect(statements).not.toContain("FUNCTION serve.read_public_listing(");
    expect(statements).not.toContain("FUNCTION serve.public_listing_follow_visibility(");
    const loader = await readFile(new URL("migration-forward0249.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0248_dig_deleted_alone_rule.sql";');
    for (const signature of [LANGUAGES, PAGE]) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The list of public debates by language (0249)"));
    expect(section.startsWith("## The list of public debates by language (0249)")).toBe(true);
    for (const needle of ["0248", "0249_public_listing_languages.sql", "public-listing-languages-forward0249.json", "packages/db/src/migration-forward0249.ts",
      "MIGRATION_FORWARD0249_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_rls_all_accounts",
      "tests/integration/public-listing-languages-0249.test.ts", "serve.read_public_listing_languages()",
      "serve.read_public_listing_in(text[],integer,integer)", "PUBLIC_LISTING_LANGUAGES_OWNER_UNABLE", "argument_language_tag"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the list of public debates by language \(0249, below\) the one hundred and thirty-seventh[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0249_public_listing_languages.sql") {
      expect(flat).toContain("(0249, below) the one hundred and thirty-seventh. A step is added");
      for (const needle of ["(after 0249: 0249, `public-listing-languages-forward0249.json`, and", "0131 to 0249 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains one check for a dig with a proposed version 0250 after 0249 as a drained step that keeps 0130's verifier, declares its six amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0250_one_check_with_a_proposed_version.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0249_public_listing_languages.sql", "0250_one_check_with_a_proposed_version.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const turn = "identity.path_update_turn";
    const amendments = [
      { step: "0137_public_debates.sql", field: "function_definition", functions: ["identity.guard_public_debate_record()"], relations: ["identity.public_contribution"] },
      { step: "0138_tree_updates.sql", field: "function_definition", functions: ["identity.path_line_entries(uuid,text)"], relations: [turn],
        constraints: ["path_update_turn_attempt_check"] },
      { step: "0147_public_tree.sql", field: "function_definition", functions: ["identity.read_public_page_owed(integer)"] },
      { step: "0196_dig_step_attempts.sql", field: "function_definition",
        functions: ["identity.guard_public_debate_record()", "identity.path_line_entries(uuid,text)"],
        relations: [turn], constraints: ["path_update_turn_attempt_check"] },
      { step: "0197_private_dig_rewrite_attempts.sql", field: "function_definition", functions: ["identity.path_line_entries(uuid,text)"] },
      { step: "0206_refusal_reasons_and_report_reservation.sql", field: "function_definition", functions: ["identity.read_own_dig_refusals(uuid,uuid)"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/one-check-with-a-proposed-version-forward0250.json")).toString("utf8"))).toEqual({
      version: "one-check-with-a-proposed-version-forward0250-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0249_public_listing_languages.sql", manifestSha256: sha256(await bytesOf("lineage/public-listing-languages-forward0249.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0250_one_check_with_a_proposed_version.sql", sha256: sha256(await bytesOf("0250_one_check_with_a_proposed_version.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/one-check-with-a-proposed-version-forward0250.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // Its own schema, which the release before does not count when it starts; the four earlier functions it restates, by name.
    expect([...step.sql.matchAll(/^CREATE SCHEMA [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual(["CREATE SCHEMA IF NOT EXISTS dig_check;"]);
    const restated = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION (identity\.[a-z_0-9]+)\(/gmu)].map((match) => match[1]);
    expect(restated).toEqual(["identity.guard_public_debate_record", "identity.path_line_entries", "identity.read_public_page_owed", "identity.read_own_dig_refusals"]);
    expect(step.sql).not.toContain("current_setting");
    const loader = await readFile(new URL("migration-forward0250.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0249_public_listing_languages.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## One check for a dig, with a proposed version (0250)"));
    expect(section.startsWith("## One check for a dig, with a proposed version (0250)")).toBe(true);
    for (const needle of ["0249", "0250_one_check_with_a_proposed_version.sql", "one-check-with-a-proposed-version-forward0250.json",
      "packages/db/src/migration-forward0250.ts", "MIGRATION_FORWARD0250_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "dig_check.verdict",
      "dig_check.submission", "dig_check.page_unchecked", "amendsPostconditionsOf", "tests/integration/one-check-0250.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and one check for a dig, with a proposed version \(0250, below\) the one hundred and thirty-eighth[.,]/u);
    if (names.at(-1) === "0250_one_check_with_a_proposed_version.sql") {
      expect(flat).toContain("(0250, below) the one hundred and thirty-eighth. A step is added");
      for (const needle of ["(after 0250: 0250, `one-check-with-a-proposed-version-forward0250.json`, and", "0131 to 0250 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the help chat's settings read by their own rows 0251 after 0250 as a drained step that replaces 0055's read in place, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0251_support_status_read.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0250_one_check_with_a_proposed_version.sql", "0251_support_status_read.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/support-status-read-forward0251.json")).toString("utf8"))).toEqual({
      version: "support-status-read-forward0251-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0250_one_check_with_a_proposed_version.sql", manifestSha256: sha256(await bytesOf("lineage/one-check-with-a-proposed-version-forward0250.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0251_support_status_read.sql", sha256: sha256(await bytesOf("0251_support_status_read.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/support-status-read-forward0251.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One function replaced, 0055's read; no table, index, trigger or grant; the whole register's hash is no longer called.
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(["register.read_support_configuration_status"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b|\bGRANT\b|\bREVOKE\b|\bDROP\b|\bALTER\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b|\bbilling\./u);
    expect(statements).not.toMatch(/register[.]_snapshot_sha256\(/u);
    expect(statements).toContain("register._support_snapshot_sha256(annotated.register_version)");
    expect(statements).toContain("SUPPORT_STATUS_READ_DEFINITION_DRIFT");
    const loader = await readFile(new URL("migration-forward0251.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0250_one_check_with_a_proposed_version.sql";');
    expect(loader).toContain('"register.read_support_configuration_status()"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The help chat's settings read by their own rows (0251)"));
    expect(section.startsWith("## The help chat's settings read by their own rows (0251)")).toBe(true);
    for (const needle of ["0250", "0251_support_status_read.sql", "support-status-read-forward0251.json", "packages/db/src/migration-forward0251.ts",
      "MIGRATION_FORWARD0251_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "register.read_support_configuration_status()",
      "register._snapshot_sha256", "register._support_snapshot_sha256", "SUPPORT_STATUS_READ_DEFINITION_DRIFT",
      "tests/integration/register-support-publication.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the help chat's settings read by their own rows \(0251, below\) the one hundred and thirty-ninth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0251_support_status_read.sql") {
      expect(flat).toContain("(0251, below) the one hundred and thirty-ninth. A step is added");
      for (const needle of ["(after 0251: 0251, `support-status-read-forward0251.json`, and", "0131 to 0251 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains the help chat's saved conversations 0252 after 0251 as an expand step in a schema of its own, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0252_help_chat_conversations.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0251_support_status_read.sql", "0252_help_chat_conversations.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/help-chat-conversations-forward0252.json")).toString("utf8"))).toEqual({
      version: "help-chat-conversations-forward0252-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0251_support_status_read.sql", manifestSha256: sha256(await bytesOf("lineage/support-status-read-forward0251.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0252_help_chat_conversations.sql", sha256: sha256(await bytesOf("0252_help_chat_conversations.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/help-chat-conversations-forward0252.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Its own schema and tables, and functions no earlier step defines; nothing in the schema support, nothing billing, nothing dropped.
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toHaveLength(22);
    expect(created.every((name) => /^(?:support_chat\.|staff\.(?:help_chat_|read_help_chat|open_help_chat|confirm_help_chat|change_help_chat)|identity\.read_data_export_help_chats$)/u.test(name!))).toBe(true);
    const tables = [...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1]);
    expect(tables).toEqual(["support_chat.conversation", "support_chat.conversation_key", "support_chat.turn", "support_chat.erasure_audit", "staff.help_chat_reader"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX|COLUMN)\b|\bbilling\.|ON (?:TABLE )?support\.|FUNCTION support\./u);
    expect(statements).toContain("HELP_CHAT_0252_CONTRACT");
    for (const name of created) {
      for (const earlier of names.slice(0, at)) expect((await bytesOf(earlier)).toString("utf8"), `${earlier} ${name}`).not.toContain(`FUNCTION ${name}(`);
    }
    const loader = await readFile(new URL("migration-forward0252.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0251_support_status_read.sql";');
    expect(loader).toContain('"support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)"');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The help chat's saved conversations (0252)"));
    expect(section.startsWith("## The help chat's saved conversations (0252)")).toBe(true);
    for (const needle of ["0251", "0252_help_chat_conversations.sql", "help-chat-conversations-forward0252.json", "packages/db/src/migration-forward0252.ts",
      "MIGRATION_FORWARD0252_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "support_chat", "staff.help_chat_reader",
      "HELP_CHAT_0252_CONTRACT", "assertSupportPrincipalRole", "tests/integration/help-chat-0252.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the help chat's saved conversations \(0252, below\) the one hundred and fortieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0252_help_chat_conversations.sql") {
      expect(flat).toContain("(0252, below) the one hundred and fortieth. A step is added");
      for (const needle of ["(after 0252: 0252, `help-chat-conversations-forward0252.json`, and", "0131 to 0252 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });
  it("chains a failed debate keeping its texts 0253 after 0252 as an expand step that adds one nullable column and six functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0253_failed_debate_keeps_its_texts.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0252_help_chat_conversations.sql", "0253_failed_debate_keeps_its_texts.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/failed-debate-keeps-its-texts-forward0253.json")).toString("utf8"))).toEqual({
      version: "failed-debate-keeps-its-texts-forward0253-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0252_help_chat_conversations.sql",
        manifestSha256: sha256(await bytesOf("lineage/help-chat-conversations-forward0252.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0253_failed_debate_keeps_its_texts.sql", sha256: sha256(await bytesOf("0253_failed_debate_keeps_its_texts.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/failed-debate-keeps-its-texts-forward0253.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Six new functions, the sweep's two and the run's waived attempts the marker's alone; one nullable column with no
    // default; nothing earlier replaced or taken back.
    const FUNCTIONS = ["identity.failed_debate_passage_hold()", "identity.failed_debate_holds_passages(uuid)", "identity.debate_nothing_runs_after_hold(uuid)",
      "identity.wipe_debate_passages_after_hold(uuid,text)", "identity.read_debates_holding_passages_after_hold(integer)", "ledger.call_waived_attempts_of_run(uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^ALTER TABLE [^\n]+;$/gmu)].map(([statement]) => statement))
      .toEqual(["ALTER TABLE core.work_item ADD COLUMN IF NOT EXISTS failed_at timestamptz NULL;"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION ledger.call_waived_attempts_of_run(uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.wipe_debate_passages_after_hold(uuid,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_debates_holding_passages_after_hold(integer) TO debateai_rls_all_accounts;"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b/u);
    // 0139's rule, deletion and list are called, never redefined; the 30 days are written once.
    for (const earlier of ["identity.debate_nothing_runs(", "identity.wipe_debate_passages(", "identity.read_debates_holding_passages("]) {
      expect(statements, earlier).not.toContain(`FUNCTION ${earlier}`);
    }
    expect(statements.match(/interval '30 days'/gu)).toHaveLength(1);
    const loader = await readFile(new URL("migration-forward0253.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0252_help_chat_conversations.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A failed debate keeps its texts (0253)"));
    expect(section.startsWith("## A failed debate keeps its texts (0253)")).toBe(true);
    for (const needle of ["0252", "0253_failed_debate_keeps_its_texts.sql", "failed-debate-keeps-its-texts-forward0253.json",
      "packages/db/src/migration-forward0253.ts", "MIGRATION_FORWARD0253_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_rls_all_accounts", "core.work_item.failed_at", "FAILED_DEBATE_KEEPS_TEXTS_OWNER_UNABLE",
      "tests/integration/failed-debate-keeps-texts-0253.test.ts", ...FUNCTIONS
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a failed debate keeps its texts \(0253, below\) the one hundred and forty-first[.,]/u);
    if (names.at(-1) === "0253_failed_debate_keeps_its_texts.sql") {
      expect(flat).toContain("(0253, below) the one hundred and forty-first. A step is added");
      for (const needle of ["(after 0253: 0253, `failed-debate-keeps-its-texts-forward0253.json`, and", "0131 to 0253 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a failure says what and where 0254 after 0253 as an expand step that adds two tables and eight functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0254_failure_says_what_and_where.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0253_failed_debate_keeps_its_texts.sql", "0254_failure_says_what_and_where.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/failure-says-what-and-where-forward0254.json")).toString("utf8"))).toEqual({
      version: "failure-says-what-and-where-forward0254-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0253_failed_debate_keeps_its_texts.sql",
        manifestSha256: sha256(await bytesOf("lineage/failed-debate-keeps-its-texts-forward0253.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0254_failure_says_what_and_where.sql", sha256: sha256(await bytesOf("0254_failure_says_what_and_where.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/failure-says-what-and-where-forward0254.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: two tables, their two guards and four definers; no earlier function replaced, no erasure grant.
    const FUNCTIONS = ["core.reject_run_failure_change()", "identity.guard_refused_prompt()",
      "core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)", "identity.read_refused_prompt_room(uuid)",
      "identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea)",
      "identity.read_debates_holding_refused_prompts(integer)", "identity.wipe_refused_prompts(uuid)", "core.read_run_failures(integer,integer)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1]))
      .toEqual(["core.run_failure", "identity.refused_prompt"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_refused_prompt_room(uuid) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_debates_holding_refused_prompts(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.wipe_refused_prompts(uuid) TO debateai_rls_all_accounts;"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS (?:reject_change|aaa_enforce_web_evidence_content|guard_refused_prompt) ON (?:core\.run_failure|identity\.refused_prompt);)/u);
    // Its only ALTERs give its own two tables and eight functions one owner, the owner of 0139's deletion, under a reviewed line, and the
    // same block refuses to apply where that owner or the runner's login could not do their work. Pinned by object: two dynamic
    // statements, the only ones in the step, each over exactly the step's own objects by name, so an ALTER of an earlier object fails.
    expect([...statements.matchAll(/\bALTER\b[^\n]*/giu)].map(([line]) => line.trim()))
      .toEqual(["ALTER TABLE %s OWNER TO %I', v_name, v_owner);", "ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);",
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    const owned = [...statements.matchAll(
      /FOREACH v_name IN ARRAY ARRAY\[([^\]]*)\] LOOP\s*EXECUTE pg_catalog\.format\('ALTER (TABLE|FUNCTION) %s OWNER TO %I', v_name, v_owner\);\s*END LOOP;/gu)]
      .map((match) => [match[2], [...match[1]!.matchAll(/'([^']+)'/gu)].map((name) => name[1])]);
    expect(owned).toEqual([["TABLE", ["core.run_failure", "identity.refused_prompt"]], ["FUNCTION", FUNCTIONS]]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("FAILURE_SAYS_WHAT_AND_WHERE_OWNER_UNABLE");
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The guard reads no setting (0171's F4a), and the deletion's cascade comes from the run's attestation secret.
    expect(step.sql).not.toContain("current_setting");
    expect(statements).toContain("REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE");
    const loader = await readFile(new URL("migration-forward0254.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0253_failed_debate_keeps_its_texts.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A failure says what and where (0254)"));
    expect(section.startsWith("## A failure says what and where (0254)")).toBe(true);
    for (const needle of ["0253", "0254_failure_says_what_and_where.sql", "failure-says-what-and-where-forward0254.json",
      "packages/db/src/migration-forward0254.ts", "MIGRATION_FORWARD0254_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_rls_all_accounts", "tests/integration/failure-says-what-and-where-0254.test.ts", "RUN_FAILURE_APPEND_ONLY",
      "REFUSED_PROMPT_APPEND_ONLY", "secret ON DELETE CASCADE",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a failure says what and where \(0254, below\) the one hundred and forty-second[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0254_failure_says_what_and_where.sql") {
      expect(flat).toContain("(0254, below) the one hundred and forty-second. A step is added");
      for (const needle of ["(after 0254: 0254, `failure-says-what-and-where-forward0254.json`, and", "0131 to 0254 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains nothing typed at Start 0255 after 0254 as a drained step that keeps 0130's verifier, declares its two amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0255_nothing_typed_at_start.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const amendments = [
      { step: "0135_dig_picks.sql", relations: ["identity.dig_pick_set"], columns: ["nothing_typed"], field: "column_added" },
      { step: "0250_one_check_with_a_proposed_version.sql", field: "function_definition",
        functions: ["dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)", "dig_check.record_page_unchecked(uuid,uuid,text)"] }
    ];
    const manifest = JSON.parse((await bytesOf("lineage/nothing-typed-at-start-forward0255.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "nothing-typed-at-start-forward0255-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0255_nothing_typed_at_start.sql", sha256: sha256(await bytesOf("0255_nothing_typed_at_start.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/nothing-typed-at-start-forward0255.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // One column on 0135's set, one new writer beside 0137's, one reader, and two of 0250's functions restated; no table, schema or drop.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...statements.matchAll(/^ALTER TABLE ([a-z_.]+) ADD COLUMN IF NOT EXISTS ([a-z_]+) /gmu)].map((match) => `${match[1]!}.${match[2]!}`))
      .toEqual(["identity.dig_pick_set.nothing_typed"]);
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]))
      .toEqual(["identity.record_public_dig_picks", "dig_check.read_nothing_typed", "dig_check.record_verdict", "dig_check.record_page_unchecked"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER)\b|\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX|COLUMN)\b|\bbilling\./u);
    expect(statements).toContain("NOTHING_TYPED_0255_DRIFT");
    const loader = await readFile(new URL("migration-forward0255.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Nothing typed at Start (0255)"));
    expect(section.startsWith("## Nothing typed at Start (0255)")).toBe(true);
    for (const needle of ["0254", "0255_nothing_typed_at_start.sql", "nothing-typed-at-start-forward0255.json", "packages/db/src/migration-forward0255.ts",
      "MIGRATION_FORWARD0255_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "identity.dig_pick_set.nothing_typed", "amendsPostconditionsOf",
      "NOTHING_TYPED_0255_DRIFT", "tests/integration/nothing-typed-0255.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and nothing typed at Start \(0255, below\) the one hundred and forty-third[.,]/u);
    if (names.at(-1) === "0255_nothing_typed_at_start.sql") {
      expect(flat).toContain("(0255, below) the one hundred and forty-third. A step is added");
      for (const needle of ["(after 0255: 0255, `nothing-typed-at-start-forward0255.json`, and", "0131 to 0255 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy of a public debate 0256 after 0255 as an expand step with its own schema, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0256_private_copy.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const manifest = JSON.parse((await bytesOf("lineage/private-copy-forward0256.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "private-copy-forward0256-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0256_private_copy.sql", sha256: sha256(await bytesOf("0256_private_copy.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-forward0256.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects, all in its own schema; its only ALTERs give them their owner, under one reviewed line.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].every((match) => match[1]!.startsWith("held_copy."))).toBe(true);
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION /gmu)]).toHaveLength(28);
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS (?:guard_record|aaa_enforce_web_evidence_content) ON held_copy\.[a-z_]+;)/u);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA held_copy TO %I', v_owner);",
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);",
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_0256_DRIFT");
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    const loader = await readFile(new URL("migration-forward0256.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy of a public debate (0256)"));
    expect(section.startsWith("## A private copy of a public debate (0256)")).toBe(true);
    for (const needle of ["0255", "0256_private_copy.sql", "private-copy-forward0256.json", "packages/db/src/migration-forward0256.ts",
      "MIGRATION_FORWARD0256_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "PRIVATE_COPY_0256_DRIFT", "HELD_COPY_APPEND_ONLY",
      "tests/integration/private-copy-0256.test.ts", "tests/architecture/private-copy-0256-contract.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy of a public debate \(0256, below\) the one hundred and forty-fourth[.,]/u);
    if (names.at(-1) === "0256_private_copy.sql") {
      expect(flat).toContain("(0256, below) the one hundred and forty-fourth. A step is added");
      for (const needle of ["(after 0256: 0256, `private-copy-forward0256.json`, and", "0131 to 0256 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains failed tasks and Reopen 0257 after 0256 as a drained step that adds three tables and twenty-two functions, restates 0254's guard as a declared amendment, keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0257_failed_tasks_list_and_reopen.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0256_private_copy.sql", "0257_failed_tasks_list_and_reopen.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/failed-tasks-list-and-reopen-forward0257.json")).toString("utf8"))).toEqual({
      version: "failed-tasks-list-and-reopen-forward0257-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0256_private_copy.sql",
        manifestSha256: sha256(await bytesOf("lineage/private-copy-forward0256.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0257_failed_tasks_list_and_reopen.sql", sha256: sha256(await bytesOf("0257_failed_tasks_list_and_reopen.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: [{ step: "0254_failure_says_what_and_where.sql", field: "function_definition", functions: ["core.reject_run_failure_change()"] }]
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/failed-tasks-list-and-reopen-forward0257.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // One amendment: 0254's guard, restated so a failure row older than 12 months may go (the step is drained, applied in a stopped
    // upload). No grant on 0254's reader.
    expect(step.amendsPostconditionsOf).toEqual([{ step: "0254_failure_says_what_and_where.sql", field: "function_definition",
      functions: ["core.reject_run_failure_change()"] }]);
    const FUNCTIONS = ["core.reject_run_failure_change()", "core.guard_team_reopen()", "core.guard_run_failure_mail()", "core.failed_run_facts_internal(uuid)",
      "core.failed_tasks_list_internal(integer)", "core.failed_run_blocked_internal(jsonb)",
      "core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)",
      "staff.read_failed_tasks(jsonb,text,integer,boolean)", "staff.read_failed_run_reopen(jsonb,text,uuid,boolean)",
      "staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)",
      "core.read_waiting_reopens(integer)", "core.take_waiting_reopen(uuid,integer,text,text,bigint)", "core.drop_waiting_reopen(uuid,integer)",
      "identity.wish_finished_mail(uuid,uuid,text,boolean)", "identity.read_finished_mail_wish(uuid,uuid)", "identity.claim_finished_mails(integer)",
      "identity.read_finished_mail(uuid,uuid)", "identity.complete_finished_mail(uuid,uuid,text)", "identity.read_data_export_finished_mail_wishes(uuid,uuid)",
      "core.run_stop_is_ours(text,text[])", "core.claim_run_failure_mails(integer,text[])", "core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)",
      "core.retire_run_failures(integer)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1]))
      .toEqual(["core.team_reopen", "identity.finished_mail_wish", "core.run_failure_mail"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    // Only its own triggers are dropped and made again; no billing relation; no grant to the erasure login; nothing granted on an earlier object.
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS (?:guard_team_reopen|guard_run_failure_mail) ON (?:core\.team_reopen|core\.run_failure_mail);)/u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    expect([...step.sql.matchAll(/^GRANT EXECUTE ON FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1])
      .every((name) => FUNCTIONS.slice(1).some((signature) => signature.startsWith(`${name!}(`)))).toBe(true);
    // The retire sweep deletes only what 0254's own guard lets go: nothing turns a trigger off.
    expect(statements).not.toMatch(/\b(?:DISABLE|ENABLE)\s+TRIGGER\b|session_replication_role/u);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("FAILED_TASKS_OWNER_UNABLE");
    expect(step.sql).not.toContain("current_setting");
    const loader = await readFile(new URL("migration-forward0257.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0256_private_copy.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Failed tasks and Reopen (0257)"));
    expect(section.startsWith("## Failed tasks and Reopen (0257)")).toBe(true);
    for (const needle of ["0256", "0254", "0257_failed_tasks_list_and_reopen.sql", "failed-tasks-list-and-reopen-forward0257.json",
      "packages/db/src/migration-forward0257.ts", "MIGRATION_FORWARD0257_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier",
      "-- n1: reviewed", "amendsPostconditionsOf", "function_definition", "core.reject_run_failure_change()", "CAN_CONTINUE", "BULK_FULL", "TOO_OLD", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_rls_all_accounts", "tests/integration/failed-tasks-0257.test.ts", "TEAM_REOPEN_FIXED", "failed-run-reopen:<run>",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and failed tasks and Reopen \(0257, below\) the one hundred and forty-fifth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0257_failed_tasks_list_and_reopen.sql") {
      expect(flat).toContain("(0257, below) the one hundred and forty-fifth. A step is added");
      for (const needle of ["(after 0257: 0257, `failed-tasks-list-and-reopen-forward0257.json`, and", "0131 to 0257 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the failed task's door and the team alarms 0258 after 0257 as an expand step that adds three tables and fourteen functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0258_failed_task_door_and_team_alarms.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0257_failed_tasks_list_and_reopen.sql", "0258_failed_task_door_and_team_alarms.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/failed-task-door-and-team-alarms-forward0258.json")).toString("utf8"))).toEqual({
      version: "failed-task-door-and-team-alarms-forward0258-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0257_failed_tasks_list_and_reopen.sql",
        manifestSha256: sha256(await bytesOf("lineage/failed-tasks-list-and-reopen-forward0257.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0258_failed_task_door_and_team_alarms.sql", sha256: sha256(await bytesOf("0258_failed_task_door_and_team_alarms.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/failed-task-door-and-team-alarms-forward0258.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: three tables, the alarms' guard, ten inner functions and four doors; no earlier function replaced.
    const INNER = ["core.team_alarm_keep()", "core.guard_team_alarm()", "identity.failed_task_state_internal(uuid)",
      "identity.failed_task_items_internal(uuid)", "identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])",
      "identity.failed_task_sealed_internal(uuid,uuid)", "identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])",
      "core.record_team_alarm(text,uuid,jsonb,text)", "core.retire_team_alarms(integer)", "core.team_alarm_list_internal(integer,boolean)"];
    const DOORS = ["staff.list_failed_task_content(jsonb,text,uuid,boolean)", "staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])",
      "staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])", "staff.read_team_alarms(jsonb,text,integer,boolean)"];
    const FUNCTIONS = [...INNER, ...DOORS];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1]))
      .toEqual(["identity.failed_task_opening", "core.team_alarm", "core.team_alarm_day"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION core.record_team_alarm(text,uuid,jsonb,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION core.retire_team_alarms(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.failed_task_state_internal(uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.failed_task_items_internal(uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[]) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.failed_task_sealed_internal(uuid,uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION identity.failed_task_confirm_internal(uuid,uuid,boolean,text[]) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION core.team_alarm_list_internal(integer,boolean) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.list_failed_task_content(jsonb,text,uuid,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[]) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.confirm_failed_task(jsonb,text,uuid,boolean,text[]) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION staff.read_team_alarms(jsonb,text,integer,boolean) TO debateai_billing_runtime;"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS (?:failed_task_opening_immutable|guard_team_alarm) ON (?:identity\.failed_task_opening|core\.team_alarm);)/u);
    // Its ALTERs give its own three tables and ten inner functions one owner, the owner of 0139's deletion, under a reviewed line, and its
    // own four doors the staff owner; nothing else. Pinned by object, so an ALTER of an earlier object fails.
    expect([...statements.matchAll(/\bALTER\b[^\n]*/giu)].map(([line]) => line.trim())).toEqual([
      "ALTER TABLE %s OWNER TO %I', v_name, v_owner);", "ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);",
      ...DOORS.map((signature) => `ALTER FUNCTION ${signature} OWNER TO debateai_staff_security_owner;`)]);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);",
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    // The function list names text[] arguments, so a list runs to the first "] LOOP" before the owner's EXECUTE, not to the first "]".
    const owned = [...statements.matchAll(
      /FOREACH v_name IN ARRAY ARRAY\[([\s\S]*?)\] LOOP\s*EXECUTE pg_catalog\.format\('ALTER (TABLE|FUNCTION) %s OWNER TO %I', v_name, v_owner\);\s*END LOOP;/gu)]
      .map((match) => [match[2], [...match[1]!.matchAll(/'([^']+)'/gu)].map((name) => name[1])]);
    expect(owned).toEqual([["TABLE", ["identity.failed_task_opening", "core.team_alarm", "core.team_alarm_day"]], ["FUNCTION", INNER]]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("FAILED_TASK_DOOR_OWNER_UNABLE");
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The guards read no setting (0171's F4a).
    expect(step.sql).not.toContain("current_setting");
    const loader = await readFile(new URL("migration-forward0258.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0257_failed_tasks_list_and_reopen.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The failed task's door and the team alarms (0258)"));
    expect(section.startsWith("## The failed task's door and the team alarms (0258)")).toBe(true);
    for (const needle of ["0257", "0258_failed_task_door_and_team_alarms.sql", "failed-task-door-and-team-alarms-forward0258.json",
      "packages/db/src/migration-forward0258.ts", "MIGRATION_FORWARD0258_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_rls_all_accounts", "tests/integration/failed-task-door-and-team-alarms-0258.test.ts", "TEAM_ALARM_APPEND_ONLY",
      "FAILED_TASK_NOT_AUDITED", "X45", ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the failed task's door and the team alarms \(0258, below\) the one hundred and forty-sixth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0258_failed_task_door_and_team_alarms.sql") {
      expect(flat).toContain("(0258, below) the one hundred and forty-sixth. A step is added");
      for (const needle of ["(after 0258: 0258, `failed-task-door-and-team-alarms-forward0258.json`, and", "0131 to 0258 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a report's story served not checked 0259 after 0258 as an expand step that adds two tables and their guard, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0259_report_story_served_not_checked.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0258_failed_task_door_and_team_alarms.sql", "0259_report_story_served_not_checked.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/report-story-served-not-checked-forward0259.json")).toString("utf8"))).toEqual({
      version: "report-story-served-not-checked-forward0259-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0258_failed_task_door_and_team_alarms.sql",
        manifestSha256: sha256(await bytesOf("lineage/failed-task-door-and-team-alarms-forward0258.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0259_report_story_served_not_checked.sql", sha256: sha256(await bytesOf("0259_report_story_served_not_checked.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/report-story-served-not-checked-forward0259.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know. So no column, CHECK, function or grant of
    // 0136's or 0147's reports changes: the marks are rows of their own beside them.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Its one function is the tables' guard: the writers and readers of its marks are 0260's, so nothing it adds stands unused.
    const FUNCTIONS = ["identity.guard_report_story_not_checked()"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1]))
      .toEqual(["identity.report_story_not_checked", "identity.public_report_story_not_checked"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)]).toEqual([]);
    // The guard runs on every write of a mark: only a written report whose story is kept with a reservation.
    expect(step.sql).toContain("BEFORE INSERT OR UPDATE OR DELETE ON identity.report_story_not_checked");
    expect(step.sql).toContain("BEFORE INSERT OR UPDATE OR DELETE ON identity.public_report_story_not_checked");
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS guard_report_story_not_checked ON identity\.(?:public_)?report_story_not_checked;)/u);
    // Its only ALTERs give its own two tables and its guard their owners, under one reviewed line: each over one of the step's own objects
    // by name, so an ALTER of an earlier object fails.
    const alters = [...statements.matchAll(/'ALTER (TABLE|FUNCTION) ([a-z_.0-9]+(?:\([^)]*\))?) OWNER TO %I'/gu)].map((match) => [match[1], match[2]]);
    expect(alters).toEqual([["TABLE", "identity.report_story_not_checked"], ["TABLE", "identity.public_report_story_not_checked"],
      ...FUNCTIONS.map((signature) => ["FUNCTION", signature])]);
    expect([...statements.matchAll(/\bALTER\b[^\n]*/giu)]).toHaveLength(3);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The guard reads no setting (0171's F4a); a mark goes with its report by the report's own cascade.
    expect(step.sql).not.toContain("current_setting");
    expect(statements).toContain("REFERENCES identity.investigation_report(report_id) ON DELETE CASCADE");
    expect(statements).toContain("REFERENCES identity.public_report(report_id) ON DELETE CASCADE");
    const loader = await readFile(new URL("migration-forward0259.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0258_failed_task_door_and_team_alarms.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A report's story served not checked (0259)"));
    expect(section.startsWith("## A report's story served not checked (0259)")).toBe(true);
    for (const needle of ["0258", "0259_report_story_served_not_checked.sql", "report-story-served-not-checked-forward0259.json",
      "packages/db/src/migration-forward0259.ts", "MIGRATION_FORWARD0259_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "tests/integration/report-story-not-checked-0259.test.ts", "REPORT_STORY_MARK_APPEND_ONLY", "REPORT_STORY_MARK_INVALID", "ON DELETE CASCADE",
      "identity.record_investigation_report_with_checks", "identity.read_report_checks", "identity.read_public_debate_report_outcomes_v3",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a report's story served not checked \(0259, below\) the one hundred and forty-seventh[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0259_report_story_served_not_checked.sql") {
      expect(flat).toContain("(0259, below) the one hundred and forty-seventh. A step is added");
      for (const needle of ["(after 0259: 0259, `report-story-served-not-checked-forward0259.json`, and", "0131 to 0259 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a dig's rewrite and a report's answer served not checked 0260 after 0259 as a drained step that keeps 0130's verifier, declares its seven amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0260_rewrite_and_answer_served_not_checked.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0259_report_story_served_not_checked.sql", "0260_rewrite_and_answer_served_not_checked.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const entry = "identity.path_rewrite_entry_json(identity.path_rewrite_turn)";
    const verdict = "dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)";
    const rewrite = { relations: ["identity.path_rewrite"], columns: ["not_checked"], constraints: ["path_rewrite_not_checked_check", "path_rewrite_outcome_shape"] };
    const amendments = [
      { step: "0134_dig_model_and_month_pause.sql", field: "function_definition", functions: [entry], ...rewrite },
      { step: "0136_investigation_reports.sql", field: "function_definition", functions: [], relations: ["identity.investigation_report"],
        columns: ["answer_not_checked"], constraints: ["investigation_report_answer_not_checked_check", "investigation_report_shape"] },
      { step: "0138_tree_updates.sql", field: "function_definition", functions: [], relations: ["identity.path_update"], columns: ["not_checked"],
        constraints: ["path_update_not_checked_check", "path_update_outcome_shape"] },
      { step: "0147_public_tree.sql", field: "function_definition", functions: [], relations: ["identity.public_report"], columns: ["answer_not_checked"],
        constraints: ["public_report_answer_not_checked_check"] },
      { step: "0197_private_dig_rewrite_attempts.sql", field: "function_definition", functions: [entry], ...rewrite },
      // 0255's record_verdict, restated so a marked dig never takes NOTHING_NEW: 0250's postcondition and 0255's both digest it.
      { step: "0250_one_check_with_a_proposed_version.sql", field: "function_definition", functions: [verdict] },
      { step: "0255_nothing_typed_at_start.sql", field: "function_definition", functions: [verdict] }
    ];
    expect(JSON.parse((await bytesOf("lineage/rewrite-and-answer-served-not-checked-forward0260.json")).toString("utf8"))).toEqual({
      version: "rewrite-and-answer-served-not-checked-forward0260-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0259_report_story_served_not_checked.sql", manifestSha256: sha256(await bytesOf("lineage/report-story-served-not-checked-forward0259.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0260_rewrite_and_answer_served_not_checked.sql", sha256: sha256(await bytesOf("0260_rewrite_and_answer_served_not_checked.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/rewrite-and-answer-served-not-checked-forward0260.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // 0259 stays an expand step of its own, so the two can be told apart at the upload.
    expect(previous.n1).toMatchObject({ expand: true, drained: false });
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // Exactly the three rules it loosens and the four columns of the mark; no table is created and no other constraint is dropped.
    expect([...statements.matchAll(/DROP CONSTRAINT IF EXISTS ([a-z_]+)/gu)].map((match) => match[1])).toEqual(["path_rewrite_not_checked_check",
      "investigation_report_answer_not_checked_check", "public_report_answer_not_checked_check", "path_update_not_checked_check", "path_rewrite_outcome_shape",
      "investigation_report_shape", "path_update_outcome_shape"]);
    expect([...statements.matchAll(/ADD COLUMN IF NOT EXISTS ([a-z_]+)/gu)].map((match) => match[1])).toEqual(["not_checked", "answer_not_checked", "answer_not_checked",
      "not_checked"]);
    expect(statements).not.toMatch(/CREATE TABLE|DROP TABLE|DROP FUNCTION|DROP TRIGGER/u);
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION (identity\.[a-z_0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(["identity.record_investigation_report_with_checks", "identity.record_public_report_with_checks", "identity.record_path_rewrite_with_check",
      "identity.record_path_rewrite_in_line_with_check", "identity.record_path_rewrite_attempt_with_check", "identity.record_public_path_update_with_check",
      "identity.path_rewrite_entry_json",
      "identity.read_report_checks", "identity.read_public_debate_report_outcomes_v3"]);
    // The one earlier function outside identity it restates: 0255's verdict, word for word but for the mark's one clause.
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION (dig_check\.[a-z_0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["dig_check.record_verdict"]);
    const restated = step.sql.slice(step.sql.indexOf("CREATE OR REPLACE FUNCTION dig_check.record_verdict("));
    const before = (await bytesOf("0255_nothing_typed_at_start.sql")).toString("utf8");
    const original = before.slice(before.indexOf("CREATE OR REPLACE FUNCTION dig_check.record_verdict("));
    const body = (text: string) => text.slice(0, text.indexOf("$$;") + 3);
    expect(body(restated).replace(`
      OR EXISTS (SELECT 1 FROM identity.path_update AS marked JOIN identity.path_update_turn AS turn ON turn.update_id = marked.update_id
        WHERE marked.run_id = p_run_id AND turn.kind = 'PUBLIC_DIG' AND marked.not_checked IS NOT NULL)) THEN`, ") THEN")).toBe(body(original));
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_report_checks(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes_v3(uuid) TO debateai_runtime;"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(step.sql).not.toContain("current_setting");
    const loader = await readFile(new URL("migration-forward0260.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0259_report_story_served_not_checked.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A dig's rewrite and a report's answer served not checked (0260)"));
    expect(section.startsWith("## A dig's rewrite and a report's answer served not checked (0260)")).toBe(true);
    for (const needle of ["0259", "0260_rewrite_and_answer_served_not_checked.sql", "rewrite-and-answer-served-not-checked-forward0260.json",
      "packages/db/src/migration-forward0260.ts", "MIGRATION_FORWARD0260_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      "A drained upgrade", "AMENDMENT_BINDING_DRIFT", "backup", "path_rewrite_outcome_shape", "investigation_report_shape", "path_update_outcome_shape",
      "dig_check.record_verdict", "NOTHING_NEW",
      "identity.record_public_path_update_with_check",
      "tests/integration/rewrite-and-answer-not-checked-0260.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a dig's rewrite and a report's answer served not checked \(0260, below\) the one hundred and forty-eighth[.,]/u);
    if (names.at(-1) === "0260_rewrite_and_answer_served_not_checked.sql") {
      expect(flat).toContain("(0260, below) the one hundred and forty-eighth. A step is added");
      for (const needle of ["(after 0260: 0260, `rewrite-and-answer-served-not-checked-forward0260.json`, and", "0131 to 0260 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the end of a debate that cannot continue 0261 after 0260 as a drained step that adds two tables and seven functions, gives a run back through 0123's waiver, restates five earlier functions as declared amendments, keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0261_failed_run_end.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0260_rewrite_and_answer_served_not_checked.sql", "0261_failed_run_end.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const bound = "ledger.spend_waived_until(uuid)";
    const reopen = "core.continue_failed_run(uuid,uuid,text,bigint)";
    const press = "core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)";
    const amendments = [
      { step: "0123_side_by_side_releases.sql", relations: ["ledger.model_spend_waiver"], constraints: ["model_spend_waiver_reason_closed"],
        field: "constraint_definition" },
      { step: "0165_pre_start_release.sql", field: "function_definition", functions: [reopen] },
      { step: "0168_set_aside_continue.sql", field: "function_definition", functions: [bound, reopen] },
      { step: "0257_failed_tasks_list_and_reopen.sql", field: "function_definition", functions: ["core.failed_run_facts_internal(uuid)",
        "core.failed_tasks_list_internal(integer)", press] }
    ];
    expect(JSON.parse((await bytesOf("lineage/failed-run-end-forward0261.json")).toString("utf8"))).toEqual({
      version: "failed-run-end-forward0261-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0260_rewrite_and_answer_served_not_checked.sql",
        manifestSha256: sha256(await bytesOf("lineage/rewrite-and-answer-served-not-checked-forward0260.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0261_failed_run_end.sql", sha256: sha256(await bytesOf("0261_failed_run_end.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/failed-run-end-forward0261.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    const FUNCTIONS = ["core.guard_run_end()", bound, reopen, "core.failed_run_facts_internal(uuid)", "core.failed_tasks_list_internal(integer)", press,
      "core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)", "staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)",
      "core.end_waiting_runs(integer,text[])", "identity.claim_ended_mails(integer)", "core.read_failed_run_end(uuid,uuid)",
      "identity.read_data_export_run_ends(uuid,uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["core.run_end", "ledger.run_end_waiver"]);
    // Each restated function is the earlier step's own, word for word, but for the clauses that read the ends (the list's: an ended debate
    // no longer waits, and a waiting debate with no failure row is listed, dated by its newest re-open).
    const body = (text: string, head: string) => { const from = text.indexOf(head); return text.slice(from, text.indexOf("$$;", from) + 3); };
    const noFailureRow = `
        UNION
        SELECT bare.run_id FROM (SELECT DISTINCT ON (item.run_id) item.run_id, item.state, item.work_item_id FROM core.work_item AS item
            WHERE item.run_id IN (SELECT reopen.run_id FROM core.work_item_reopen AS reopen GROUP BY reopen.run_id, reopen.work_item_id
              HAVING pg_catalog.count(*) >= 2)
            ORDER BY item.run_id, item.created_at_seq DESC) AS bare
        WHERE bare.state = 'FAILED'
          AND NOT EXISTS (SELECT 1 FROM core.run_failure AS recorded WHERE recorded.run_id = bare.run_id)
          AND NOT EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = bare.run_id)
          AND (SELECT pg_catalog.count(*) FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = bare.work_item_id) >= 2`;
    const dated = `COALESCE(pg_catalog.max(failure.failed_at),
          (SELECT pg_catalog.max(reopen.reopened_at) FROM core.work_item_reopen AS reopen WHERE reopen.run_id = candidate.run_id))`;
    const restated: ReadonlyArray<readonly [string, string, ReadonlyArray<readonly [string, string]>]> = [
      ["0168_set_aside_continue.sql", "CREATE OR REPLACE FUNCTION ledger.spend_waived_until(",
        [["\n    WHEN EXISTS (SELECT 1 FROM ledger.run_end_waiver AS ended WHERE ended.run_id = p_run_id) THEN 'infinity'::timestamptz", ""]]],
      ["0168_set_aside_continue.sql", "CREATE OR REPLACE FUNCTION core.continue_failed_run(",
        [["\n    OR EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id) THEN", " THEN"]]],
      ["0257_failed_tasks_list_and_reopen.sql", "CREATE OR REPLACE FUNCTION core.failed_run_facts_internal(", [[`,
    'end', (SELECT pg_catalog.jsonb_build_object('ended_at', ended.ended_at, 'ended_by', ended.ended_by, 'staff_id', ended.staff_id,
        'reason', ended.reason) FROM core.run_end AS ended WHERE ended.run_id = p_run_id))`, ")"]]],
      ["0257_failed_tasks_list_and_reopen.sql", "CREATE OR REPLACE FUNCTION core.failed_tasks_list_internal(", [
        ["\n          AND NOT EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = kept.run_id)", ""],
        [noFailureRow, ""],
        [`${dated} AS newest`, "pg_catalog.max(failure.failed_at) AS newest"],
        [`        LEFT JOIN core.run_failure AS failure ON failure.run_id = candidate.run_id`, `        JOIN core.run_failure AS failure ON failure.run_id = candidate.run_id`],
        [`\n      HAVING ${dated} IS NOT NULL\n      ORDER BY newest DESC, candidate.run_id`, "\n      ORDER BY pg_catalog.max(failure.failed_at) DESC, candidate.run_id"]]],
      ["0257_failed_tasks_list_and_reopen.sql", "CREATE OR REPLACE FUNCTION core.reopen_failed_run_internal(", [[`
  IF EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;`, ""]]]
    ];
    for (const [source, head, undo] of restated) {
      let mine = body(step.sql, head);
      for (const [clause, instead] of undo) {
        expect(mine.split(clause), `${head} ${clause.slice(0, 60)}`).toHaveLength(2);
        mine = mine.replace(clause, instead);
      }
      expect(mine, head).toBe(body((await bytesOf(source)).toString("utf8"), head));
    }
    // 0123's CHECK, restated with RUN_ENDED beside its four reasons.
    expect(step.sql).toContain(`ALTER TABLE ledger.model_spend_waiver ADD CONSTRAINT model_spend_waiver_reason_closed CHECK (
    reason IN ('BACKSTOP', 'OWNER_STOPPED', 'SETTINGS_VERSION_UNSUPPORTED', 'RELEASE_NOT_SERVED', 'RUN_ENDED'));`);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    // Only its own triggers and the one CHECK are dropped and made again; no billing relation; no grant to the erasure login; nothing
    // turns a trigger off; End no longer writes 0165's call waiver (the run's waiver covers every charge).
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS guard_run_end ON core\.run_end;|TRIGGER IF EXISTS reject_mutation ON ledger\.run_end_waiver;|CONSTRAINT IF EXISTS model_spend_waiver_reason_closed;)/u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    expect(statements).not.toMatch(/\b(?:DISABLE|ENABLE)\s+TRIGGER\b|session_replication_role/u);
    expect(statements).not.toContain("model_spend_call_waiver");
    expect(statements).toContain("INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES (p_run_id, 'RUN_ENDED') ON CONFLICT (run_id) DO NOTHING;");
    expect(statements).toContain("PERFORM core.record_team_alarm('FAILED_RUN_ENDED_BY_ITSELF'");
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION core.read_failed_run_end(uuid,uuid) TO debateai_billing_runtime;",
      "GRANT EXECUTE ON FUNCTION core.end_waiting_runs(integer,text[]) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.claim_ended_mails(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION identity.read_data_export_run_ends(uuid,uuid) TO debateai_data_export_worker;"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("FAILED_RUN_END_OWNER_UNABLE");
    expect(statements).toContain("REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE");
    expect(step.sql).not.toContain("current_setting");
    const loader = await readFile(new URL("migration-forward0261.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0260_rewrite_and_answer_served_not_checked.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The end of a debate that cannot continue (0261)"));
    expect(section.startsWith("## The end of a debate that cannot continue (0261)")).toBe(true);
    for (const needle of ["0260", "0123", "0165", "0168", "0257", "0261_failed_run_end.sql", "failed-run-end-forward0261.json", "packages/db/src/migration-forward0261.ts",
      "MIGRATION_FORWARD0261_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "amendsPostconditionsOf", "function_definition",
      "constraint_definition", "model_spend_waiver_reason_closed", "RUN_ENDED", "ledger.run_end_waiver", "ledger.model_spend_waiver",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "A drained upgrade",
      "AMENDMENT_BINDING_DRIFT", "backup", "RUN_END_FINAL", "failed-run-end:<run>", "FAILED_RUN_END_NOT_AUDITED", "FAILED_RUN_ENDED_BY_ITSELF",
      "debateai_rls_all_accounts", "tests/integration/failed-run-end-0261.test.ts",
      ...FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("(")))
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the end of a debate that cannot continue \(0261, below\) the one hundred and forty-ninth[.,]/u);
    if (names.at(-1) === "0261_failed_run_end.sql") {
      expect(flat).toContain("(0261, below) the one hundred and forty-ninth. A step is added");
      for (const needle of ["(after 0261: 0261, `failed-run-end-forward0261.json`, and", "0131 to 0261 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy's way out 0262 after 0261 as an expand step in 0256's schema and its own erasure schema, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0262_private_copy_way_out.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const manifest = JSON.parse((await bytesOf("lineage/private-copy-way-out-forward0262.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "private-copy-way-out-forward0262-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0262_private_copy_way_out.sql", sha256: sha256(await bytesOf("0262_private_copy_way_out.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-way-out-forward0262.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: eighteen functions in held_copy and one in its own erasure schema, five tables in held_copy; its only ALTERs give
    // them their owner, under one reviewed line.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]!);
    expect(created.filter((name) => name.startsWith("held_copy."))).toHaveLength(18);
    expect(created.filter((name) => !name.startsWith("held_copy."))).toEqual(["erasure_held_copy.prepare_copy_erasure"]);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.reservation", "held_copy.stray",
      "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]);
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS guard_record ON held_copy\.[a-z_]+;)/u);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);",
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_WAY_OUT_0262_DRIFT");
    const loader = await readFile(new URL("migration-forward0262.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy's way out (0262)"));
    expect(section.startsWith("## A private copy's way out (0262)")).toBe(true);
    for (const needle of ["0261", "0262_private_copy_way_out.sql", "private-copy-way-out-forward0262.json", "packages/db/src/migration-forward0262.ts",
      "MIGRATION_FORWARD0262_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "PRIVATE_COPY_WAY_OUT_0262_DRIFT", "erasure_held_copy",
      "tests/integration/private-copy-way-out-0262.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy's way out \(0262, below\) the one hundred and fiftieth[.,]/u);
  });

  it("chains the public join refusing a private dig 0263 after 0262 as a drained step that keeps 0130's verifier, declares its two amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0263_public_join_refuses_a_private_dig.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const join = "identity.join_public_tree(uuid,uuid,uuid,uuid,text)";
    const amendments = [
      { step: "0147_public_tree.sql", field: "function_definition", functions: [join] },
      { step: "0149_public_report_team_month.sql", field: "function_definition", functions: [join] }
    ];
    const manifest = JSON.parse((await bytesOf("lineage/public-join-refuses-a-private-dig-forward0263.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "public-join-refuses-a-private-dig-forward0263-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0263_public_join_refuses_a_private_dig.sql", sha256: sha256(await bytesOf("0263_public_join_refuses_a_private_dig.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-join-refuses-a-private-dig-forward0263.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // The one function it must restate, and nothing else: no table, schema, grant or drop.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["identity.join_public_tree"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER)\b|\bDROP\b|\bGRANT\b|\bREVOKE\b|\bALTER\b|\bbilling\./u);
    expect(statements).toContain("PUBLIC_JOIN_REFUSES_A_PRIVATE_DIG_0263_DRIFT");
    // 0150's body, word for word, with the one refusal added.
    const body = (sql: string) => sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION identity.join_public_tree("), sql.indexOf("$$;", sql.indexOf("CREATE OR REPLACE FUNCTION identity.join_public_tree(")));
    const before = body((await bytesOf("0150_public_review.sql")).toString("utf8"));
    const after = body(step.sql);
    const refusal = `
    OR EXISTS (SELECT 1 FROM held_copy.dig AS held WHERE held.dig_run_id = p_child_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = p_child_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS reserved WHERE reserved.run_id = p_child_run_id)`;
    expect(after.replace(refusal, "").replace(/\n  -- The debate itself[^\n]*\n  -- gone, or a run whose reservation on a copy still waits for its join\) are no public contribution\./u, "")).toBe(before);
    const loader = await readFile(new URL("migration-forward0263.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The public join refuses a private dig (0263)"));
    expect(section.startsWith("## The public join refuses a private dig (0263)")).toBe(true);
    for (const needle of ["0262", "0263_public_join_refuses_a_private_dig.sql", "public-join-refuses-a-private-dig-forward0263.json",
      "packages/db/src/migration-forward0263.ts", "MIGRATION_FORWARD0263_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      "PUBLIC_JOIN_REFUSES_A_PRIVATE_DIG_0263_DRIFT", "tests/integration/private-copy-way-out-0262.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the public join refuses a private dig \(0263, below\) the one hundred and fifty-first[.,]/u);
    if (names.at(-1) === "0263_public_join_refuses_a_private_dig.sql") {
      expect(flat).toContain("(0263, below) the one hundred and fifty-first. A step is added");
      for (const needle of ["(after 0263: 0263, `public-join-refuses-a-private-dig-forward0263.json`, and", "0131 to 0263 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the list of a person's private copies 0264 after 0263 as an expand step in 0256's schema, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0264_private_copy_list.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const manifest = JSON.parse((await bytesOf("lineage/private-copy-list-forward0264.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "private-copy-list-forward0264-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0264_private_copy_list.sql", sha256: sha256(await bytesOf("0264_private_copy_list.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-list-forward0264.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only two new functions in held_copy, no table, schema, index or trigger; its only ALTER gives them their owner, under one reviewed line.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.list_own_copies",
      "held_copy.read_own_parent_refs"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER)\b|\bDROP\b|\bbilling\./u);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_LIST_0264_DRIFT");
    const loader = await readFile(new URL("migration-forward0264.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The list of a person's private copies (0264)"));
    expect(section.startsWith("## The list of a person's private copies (0264)")).toBe(true);
    for (const needle of ["0263", "0264_private_copy_list.sql", "private-copy-list-forward0264.json", "packages/db/src/migration-forward0264.ts",
      "MIGRATION_FORWARD0264_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "PRIVATE_COPY_LIST_0264_DRIFT",
      "tests/integration/private-copy-list-0264.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the list of a person's private copies \(0264, below\) the one hundred and fifty-second[.,]/u);
    if (names.at(-1) === "0264_private_copy_list.sql") {
      expect(flat).toContain("(0264, below) the one hundred and fifty-second. A step is added");
      for (const needle of ["(after 0264: 0264, `private-copy-list-forward0264.json`, and", "0131 to 0264 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy when its public debate is hidden or closed 0265 after 0264 as a drained step that keeps 0130's verifier, declares its two amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0265_private_copy_closed_pages.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const restated0256 = ["held_copy.page_state(uuid)", "held_copy.mark_deleted(uuid)", "held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)",
      "held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
      "held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)", "held_copy.record_input(uuid,text,jsonb,bytea)",
      "held_copy.read_unfinished(timestamp with time zone,integer)"];
    const amendments = [
      { step: "0256_private_copy.sql", field: "function_definition", functions: restated0256, relations: ["held_copy.line_update", "held_copy.turn"],
        columns: ["not_checked"], constraints: ["line_update_not_checked_check", "line_update_outcome_shape", "turn_attempt_check"],
        revokes: ["EXECUTE ON FUNCTION held_copy.take_down(uuid) FROM debateai_rls_all_accounts"] },
      { step: "0262_private_copy_way_out.sql", field: "function_definition", functions: ["held_copy.read_reopened(timestamp with time zone,integer)",
        "held_copy.reopen_dig(uuid,uuid,uuid)", "held_copy.read_own_page(uuid,uuid)", "held_copy.note_trouble(uuid)", "held_copy.read_round(uuid)",
        "erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)"],
        relations: ["held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"], constraints: ["dig_end_round_check", "reopen_round_check", "trouble_round_check"] }
    ];
    const manifest = JSON.parse((await bytesOf("lineage/private-copy-closed-pages-forward0265.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "private-copy-closed-pages-forward0265-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0265_private_copy_closed_pages.sql", sha256: sha256(await bytesOf("0265_private_copy_closed_pages.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-closed-pages-forward0265.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // The functions it restates or creates, its three tables in 0256's schema, and its only ALTERs: the CHECKs and column of 0256's and
    // 0262's tables, and the owners.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.page_state",
      "held_copy.material_reviewed", "held_copy.text_revision", "held_copy.dig_material_reviewed", "held_copy.retries_used", "held_copy.mark_deleted", "held_copy.record_input",
      "held_copy.take_turn", "held_copy.record_update_with_check", "held_copy.record_update", "held_copy.record_answer", "held_copy.record_fresh_material",
      "held_copy.read_newest_material", "held_copy.read_own_newest_material", "held_copy.confirm_material", "held_copy.close_dig", "held_copy.read_closed_owed",
      "held_copy.take_dig_hold", "held_copy.release_dig_hold", "held_copy.read_own_copy_digs", "held_copy.read_unfinished", "held_copy.read_reopened",
      "held_copy.reopen_dig", "held_copy.read_own_page", "held_copy.review_ended_at", "held_copy.note_trouble", "held_copy.read_round",
      "erasure_held_copy.prepare_copy_erasure"]);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.fresh_material", "held_copy.dig_hold",
      "held_copy.material_check"]);
    expect(statements).not.toMatch(/\bCREATE SCHEMA\b|\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX)\b|\bbilling\./u);
    expect([...new Set([...statements.matchAll(/^ALTER TABLE ([a-z_.]+) /gmu)].map((match) => match[1]))]).toEqual(["held_copy.line_update", "held_copy.turn",
      "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);", "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT");
    // Each restated body is the earlier one word for word with only its new lines added (take_turn also widens its attempt bound, the retry
    // doors their retry count).
    const body = (sql: string, name: string) => {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
      return sql.slice(start, sql.indexOf("$$;", sql.indexOf("$$", start) + 2)).split("\n");
    };
    const sql0256 = (await bytesOf("0256_private_copy.sql")).toString("utf8");
    const sql0262 = (await bytesOf("0262_private_copy_way_out.sql")).toString("utf8");
    for (const [name, source, dropped, added] of [
      ["held_copy.take_turn", sql0256, /BETWEEN 1 AND 3/u, /UNDER_REVIEW|REVIEWED|BETWEEN 1 AND 7/u],
      ["held_copy.record_input", sql0256, null, /UNDER_REVIEW/u], ["held_copy.record_answer", sql0256, null, /UNDER_REVIEW|REVIEWED/u],
      ["held_copy.mark_deleted", sql0256, null, /fresh_material|material_check/u], ["held_copy.read_unfinished", sql0256, null, /UNDER_REVIEW/u],
      ["held_copy.read_reopened", sql0262, /<> 'TAKEN_DOWN'/u, /UNDER_REVIEW/u], ["held_copy.reopen_dig", sql0262, /v_round >= 2|end_reopenable/u, /retries_used|v_used/u],
      ["held_copy.read_own_page", sql0262, /'reopenable'/u, /retries_used|reopenable|HELD_COPY_PAGE/u],
      ["held_copy.note_trouble", sql0262, /RETURN v_at;/u, /review_ended_at/u], ["held_copy.read_round", sql0262, /'outcome', ended\.outcome|FROM \(SELECT dig\.dig_run_id, COALESCE/u, /review_ended_at|dig\.copy_id/u],
      ["erasure_held_copy.prepare_copy_erasure", sql0262, null, /UNDER_REVIEW/u]] as const) {
      const [before, after] = [body(source, name), body(step.sql, name)];
      const gone = before.filter((line) => !after.includes(line));
      for (const line of gone) expect(dropped !== null && dropped.test(line), `${name}: ${line}`).toBe(true);
      expect(after.filter((line) => !before.includes(line)).join("\n"), name).toMatch(added);
    }
    const loader = await readFile(new URL("migration-forward0265.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy when its public debate is hidden or closed (0265)"));
    expect(section.startsWith("## A private copy when its public debate is hidden or closed (0265)")).toBe(true);
    for (const needle of ["0264", "0265_private_copy_closed_pages.sql", "private-copy-closed-pages-forward0265.json", "packages/db/src/migration-forward0265.ts",
      "MIGRATION_FORWARD0265_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf", "PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT",
      "tests/integration/private-copy-closed-pages-0265.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy when its public debate is hidden or closed \(0265, below\) the one hundred and fifty-third[.,]/u);
    if (names.at(-1) === "0265_private_copy_closed_pages.sql") {
      expect(flat).toContain("(0265, below) the one hundred and fifty-third. A step is added");
      for (const needle of ["(after 0265: 0265, `private-copy-closed-pages-forward0265.json`, and", "0131 to 0265 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy after a review 0269 after 0268 as a drained step that keeps 0130's verifier, declares its six amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0269_private_copy_after_a_review.sql");
    expect(names[at - 1]).toBe("0268_skipped_turn_rows.sql");
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const answer = "held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)";
    const prepareErasure = "erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)";
    const amendments = [
      { step: "0126_synthesis_check.sql", field: "function_definition", functions: ["serve.run_removed_by_synthesis_check(uuid)"],
        relations: ["identity.synthesis_check_erasure_binding"], columns: ["reason"], constraints: ["synthesis_check_erasure_binding_reason_check"] },
      { step: "0256_private_copy.sql", field: "function_definition", functions: ["held_copy.guard_record()", "held_copy.line_front(uuid,uuid,text,timestamp with time zone)",
        "held_copy.line_json(uuid)", "held_copy.answers_json(uuid)", "held_copy.digs_json(uuid)", "held_copy.read_own_copy(uuid,uuid)", answer,
        "held_copy.mark_deleted(uuid)", "held_copy.read_dig(uuid)"], relations: ["held_copy.answer", "held_copy.line_update"], columns: ["page_base_id"] },
      { step: "0262_private_copy_way_out.sql", field: "function_definition", functions: ["held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)",
        "held_copy.reopen_dig(uuid,uuid,uuid)", "held_copy.read_own_page(uuid,uuid)", prepareErasure] },
      { step: "0264_private_copy_list.sql", field: "function_definition", functions: ["held_copy.list_own_copies(uuid)"] },
      { step: "0265_private_copy_closed_pages.sql", field: "function_definition", functions: ["held_copy.read_newest_material(uuid)", "held_copy.reopen_dig(uuid,uuid,uuid)",
        "held_copy.read_own_page(uuid,uuid)", answer, "held_copy.dig_material_reviewed(uuid)", prepareErasure,
        "held_copy.mark_deleted(uuid)"] },
      { step: "0266_private_copy_review_revision.sql", field: "function_definition", functions: ["held_copy.dig_material_reviewed(uuid)"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/private-copy-after-a-review-forward0269.json")).toString("utf8"))).toEqual({
      version: "private-copy-after-a-review-forward0269-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0269_private_copy_after_a_review.sql", sha256: sha256(await bytesOf("0269_private_copy_after_a_review.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-after-a-review-forward0269.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.material_drop", "held_copy.page_seen",
      "held_copy.notice", "held_copy.site_deletion", "held_copy.page_attempt"]);
    expect(statements).not.toMatch(/\bCREATE SCHEMA\b|\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX)\b|\bbilling\./u);
    // Its only ALTERs of earlier tables: the reason on 0126's erasure binding, and the public row 0256's line rows and answers were built on.
    expect([...new Set([...statements.matchAll(/^ALTER TABLE ([a-z_.]+) /gmu)].map((match) => match[1]))]).toEqual(["identity.synthesis_check_erasure_binding",
      "held_copy.line_update", "held_copy.answer"]);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);", "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT");
    // Each restated body is the latest earlier one with only new lines added (a joined read where a new member is added to one).
    const body = (sql: string, name: string) => {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
      return sql.slice(start, sql.indexOf("$$;", sql.indexOf("$$", start) + 2)).split("\n");
    };
    const sql0256 = (await bytesOf("0256_private_copy.sql")).toString("utf8");
    const sql0262 = (await bytesOf("0262_private_copy_way_out.sql")).toString("utf8");
    const sql0264 = (await bytesOf("0264_private_copy_list.sql")).toString("utf8");
    const sql0265 = (await bytesOf("0265_private_copy_closed_pages.sql")).toString("utf8");
    const sql0266 = (await bytesOf("0266_private_copy_review_revision.sql")).toString("utf8");
    for (const [name, source, dropped, added] of [
      ["held_copy.guard_record", sql0256, null, /material_drop/u],
      ["held_copy.line_front", sql0256, /NOT EXISTS \(SELECT 1 FROM held_copy\.line_update AS written WHERE written\.update_id = turn\.update_id\)\),/u, /hidden_/u],
      ["held_copy.line_json", sql0256, /WHERE turn\.copy_id = p_copy_id$/u, /hidden_rows/u],
      ["held_copy.answers_json", sql0256, null, /hidden_answers/u],
      ["held_copy.digs_json", sql0256, /'finished', EXISTS/u, /hidden_by_review/u],
      ["held_copy.read_own_copy", sql0256, /'answers', CASE/u, /review_facts/u],
      ["held_copy.reserve_dig", sql0262, /AND NOT identity\.public_review_dig_out\(contribution\.dig_run_id\);$/u, /HIDDEN_BY_REVIEW/u],
      ["held_copy.mark_deleted", sql0265, null, /DELETE FROM held_copy\.notice WHERE copy_id = p_copy_id;/u],
      ["held_copy.read_dig", sql0256, /'finished', EXISTS \(SELECT 1 FROM held_copy\.finished AS done WHERE done\.run_id = dig\.dig_run_id\)\)$/u, /hidden_by_review/u],
      ["held_copy.list_own_copies", sql0264, /ELSE \(SELECT pg_catalog\.count\(\*\)::integer FROM held_copy\.dig AS dig WHERE dig\.copy_id = live\.copy_id\) END,|'last_activity_at', page\.last_at\) ORDER BY/u, /hidden_digs|review_facts/u],
      ["held_copy.record_answer", sql0265, null, /hidden_answers/u],
      ["held_copy.reopen_dig", sql0265, null, /HIDDEN_BY_REVIEW/u],
      ["held_copy.read_own_page", sql0265, /'reopenable', ended\.run_id IS NOT NULL AND current\.round|WHERE reopen\.run_id = dig\.dig_run_id\), 0\)::smallint AS round$|'delete_target', v_target\);$/u, /hidden/u],
      ["held_copy.read_newest_material", sql0265, /SELECT pg_catalog\.jsonb_build_object\(|<> 'TAKEN_DOWN'$/u, /dropped/u],
      ["held_copy.dig_material_reviewed", sql0266, /known\.at IS NOT NULL\), false\)/u, /material_drop/u],
      ["serve.run_removed_by_synthesis_check", (await bytesOf("0126_synthesis_check.sql")).toString("utf8"), /synthesis_check_erasure_binding WHERE run_id=p_run_id\)$/u, /reason='SYNTHESIS_CHECK'/u]] as const) {
      const [before, after] = [body(source, name), body(step.sql, name)];
      const gone = before.filter((line) => !after.includes(line));
      for (const line of gone) expect(dropped !== null && dropped.test(line), `${name}: ${line}`).toBe(true);
      expect(after.filter((line) => !before.includes(line)).join("\n"), name).toMatch(added);
    }
    // The person's Delete: every line it lost is in the run-set helper both Deletes read, word for word.
    const [delete0265, delete0269, helper] = [body(sql0265, "erasure_held_copy.prepare_copy_erasure"), body(step.sql, "erasure_held_copy.prepare_copy_erasure"),
      body(step.sql, "erasure_held_copy.copy_erasure_runs")];
    for (const line of delete0265.filter((line) => !delete0269.includes(line))) {
      const plain = line.trim().replace(/ THEN$/u, "");
      expect(helper.some((moved) => moved.trim().replace(/\);$/u, "") === plain || moved.trim() === plain) || /IF EXISTS \(SELECT 1 FROM unnest\(v_runs\)|^\s+THEN$/u.test(line), line).toBe(true);
    }
    const loader = await readFile(new URL("migration-forward0269.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy after a review (0269)"));
    expect(section.startsWith("## A private copy after a review (0269)")).toBe(true);
    for (const needle of ["0268", "skipped-turn-rows-forward0268.json", "0269_private_copy_after_a_review.sql", "private-copy-after-a-review-forward0269.json", "packages/db/src/migration-forward0269.ts",
      "MIGRATION_FORWARD0269_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf", "PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT",
      "tests/integration/private-copy-after-a-review-0269.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy after a review \(0269, below\) the one hundred and fifty-seventh[.,]/u);
    if (names.at(-1) === "0269_private_copy_after_a_review.sql") {
      expect(flat).toContain("(0269, below) the one hundred and fifty-seventh. A step is added");
      for (const needle of ["(after 0269: 0269, `private-copy-after-a-review-forward0269.json`, and", "0131 to 0269 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains how long a debate takes 0270 after 0269 as an expand step that adds one read beside 0243's estimator reads, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0270_run_ready_minutes.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0269_private_copy_after_a_review.sql", "0270_run_ready_minutes.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/run-ready-minutes-forward0270.json")).toString("utf8"))).toEqual({
      version: "run-ready-minutes-forward0270-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0269_private_copy_after_a_review.sql", manifestSha256: sha256(await bytesOf("lineage/private-copy-after-a-review-forward0269.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0270_run_ready_minutes.sql", sha256: sha256(await bytesOf("0270_run_ready_minutes.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/run-ready-minutes-forward0270.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new read, the marker's alone; no table, index or trigger, nothing earlier replaced or taken back.
    const READY = "ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual([READY.slice(0, READY.indexOf("("))]);
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      `GRANT EXECUTE ON FUNCTION ${READY} TO debateai_rls_all_accounts;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|\bALTER\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b|\bEXECUTE format\b/u);
    // The time is the calls' own, the story's calls left out; 0243's read is never redefined.
    for (const needle of ["FROM ledger.ledger_entry AS entry", "entry.action_kind = 'MODEL_CALL'", "NOT LIKE 'STORY:%'", "BETWEEN 1 AND 21600"]) {
      expect(statements, needle).toContain(needle);
    }
    expect(statements).not.toContain("FUNCTION ledger.read_expected_samples(");
    const loader = await readFile(new URL("migration-forward0270.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0269_private_copy_after_a_review.sql";');
    expect(loader).toContain(`"${READY}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## How long a debate takes (0270)"));
    expect(section.startsWith("## How long a debate takes (0270)")).toBe(true);
    for (const needle of ["0269", "0270_run_ready_minutes.sql", "run-ready-minutes-forward0270.json", "packages/db/src/migration-forward0270.ts",
      "MIGRATION_FORWARD0270_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_rls_all_accounts",
      "tests/integration/run-ready-minutes-0270.test.ts", READY, "EXPECTED_READY_SAMPLES_INPUT_INVALID", "ready_minutes_by_paths"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and how long a debate takes \(0270, below\) the one hundred and fifty-eighth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0270_run_ready_minutes.sql") {
      expect(flat).toContain("(0270, below) the one hundred and fifty-eighth. A step is added");
      for (const needle of ["(after 0270: 0270, `run-ready-minutes-forward0270.json`, and", "0131 to 0270 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy's loose ends 0271 after 0270 as a drained step that keeps 0130's verifier, declares its amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0271_private_copy_loose_ends.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0270_run_ready_minutes.sql", "0271_private_copy_loose_ends.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const markDeleted = "held_copy.mark_deleted(uuid)";
    const prepareClosed = "erasure_held_copy.prepare_closed_copy_erasures(integer,timestamp with time zone,uuid)";
    const amendments = [
      { step: "0256_private_copy.sql", field: "function_definition", functions: [markDeleted] },
      { step: "0265_private_copy_closed_pages.sql", field: "function_definition", functions: [markDeleted] },
      { step: "0269_private_copy_after_a_review.sql", field: "function_definition", functions: ["held_copy.page_owed(uuid)", "held_copy.settle_copy_pages(integer)",
        markDeleted, prepareClosed], relations: ["held_copy.notice"], constraints: ["notice_dropped_reason_check"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/private-copy-loose-ends-forward0271.json")).toString("utf8"))).toEqual({
      version: "private-copy-loose-ends-forward0271-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0270_run_ready_minutes.sql", manifestSha256: sha256(await bytesOf("lineage/run-ready-minutes-forward0270.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0271_private_copy_loose_ends.sql", sha256: sha256(await bytesOf("0271_private_copy_loose_ends.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-loose-ends-forward0271.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    for (const line of ["-- n1: drained", "-- n1: keeps-verifier"]) expect(step.sql.split("\n"), line).toContain(line);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    // Two new tables, three new helpers (one a trigger on 0269's notices), four functions restated; the one earlier table it alters is
    // 0269's notices, for their CHECK and that trigger.
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["held_copy.closure_told", "held_copy.left_behind"]);
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.site_record_expired",
      "held_copy.owner_has_takeable", "held_copy.keep_closure_told", "held_copy.page_owed", "held_copy.mark_deleted", "held_copy.settle_copy_pages",
      "erasure_held_copy.prepare_closed_copy_erasures"]);
    expect([...statements.matchAll(/^ALTER TABLE ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(["held_copy.notice", "held_copy.notice"]);
    expect(statements).toContain("DROP CONSTRAINT IF EXISTS notice_dropped_reason_check;");
    expect(statements).toMatch(/ADD CONSTRAINT notice_dropped_reason_check CHECK \(dropped_reason IN \('ACCOUNT_GONE','COPY_GONE','OVERTAKEN',\s*'CLOSED_NOT_TOLD','ADDRESS_REFUSED','MAIL_FAILED','TOLD_BEFORE'\)\);/u);
    expect(statements).not.toMatch(/\bCREATE SCHEMA\b|\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX)\b|\bbilling\.|^GRANT\b/mu);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);", "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(statements).toContain("PRIVATE_COPY_LOOSE_ENDS_0271_DRIFT");
    // Each restated body is 0269's with only the lines described changed: what it lost matches the first pattern, what it gained the second.
    const body = (sql: string, name: string) => {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
      return sql.slice(start, sql.indexOf("$$;", sql.indexOf("$$", start) + 2)).split("\n");
    };
    const sql0269 = (await bytesOf("0269_private_copy_after_a_review.sql")).toString("utf8");
    for (const [name, dropped, added] of [
      ["held_copy.page_owed", /-- Closed, and someone with something there was not yet told|-- something of hers appeared again after the site deleted|WHERE NOT EXISTS \(SELECT 1 FROM held_copy\.notice AS told WHERE told\.owner_ref = owner\.owner_ref|AND told\.kind = 'COPY_CLOSED' AND told\.happened_at = held_copy\.page_closed_at\(p_publication_ref\) AND told\.site_deleted_at IS NULL\)\)\)$/u,
        /closure_told[\s\S]*owner_has_takeable/u],
      ["held_copy.settle_copy_pages", /DELETE FROM held_copy\.site_deletion AS kept$|WHERE kept\.deleted_at < \(\(pg_catalog\.clock_timestamp\(\) AT TIME ZONE 'UTC'\) - interval '12 months'\) AT TIME ZONE 'UTC';$|AND told\.owner_ref IN \(SELECT owner\.owner_ref FROM held_copy\.page_owners\(v_page\) AS owner\);$/u,
        /site_record_expired\(kept\.deleted_at\)[\s\S]*site_record_expired\(told\.site_deleted_at\)[\s\S]*site_record_expired\(mark\.marked_at\)[\s\S]*DELETE FROM held_copy\.left_behind[\s\S]*owner_has_takeable[\s\S]*'TOLD_BEFORE'/u],
      ["held_copy.mark_deleted", null, /INSERT INTO held_copy\.closure_told/u],
      ["erasure_held_copy.prepare_closed_copy_erasures", /DELETE FROM held_copy\.site_deletion AS kept$|WHERE kept\.deleted_at < \(\(pg_catalog\.clock_timestamp\(\) AT TIME ZONE 'UTC'\) - interval '12 months'\) AT TIME ZONE 'UTC';$|ELSIF NOT EXISTS \(SELECT 1 FROM held_copy\.page_owners\(v_notice\.publication_ref\)|-- Nothing of hers is left on the page|^          INSERT INTO held_copy\.site_deletion \(copy_id|^          VALUES \(v_copy_id, v_notice\.owner_ref|^          v_outcome := 'PREPARED';$|-- Something of hers the run set cannot take|-- every pass: refused with its code|IF EXISTS \(SELECT 1 FROM held_copy\.page_owners\(v_notice\.publication_ref\)|MESSAGE='CLOSED_COPY_ERASURE_LEFT_BEHIND';$/u,
        /site_record_expired[\s\S]*owner_has_takeable[\s\S]*INSERT INTO held_copy\.closure_told[\s\S]*INSERT INTO held_copy\.left_behind[\s\S]*'CLOSED_COPY_ERASURE_LEFT_BEHIND_'/u]] as const) {
      const [before, after] = [body(sql0269, name), body(step.sql, name)];
      const gone = before.filter((line) => !after.includes(line));
      for (const line of gone) expect(dropped !== null && dropped.test(line), `${name}: ${line}`).toBe(true);
      expect(after.filter((line) => !before.includes(line)).join("\n"), name).toMatch(added);
    }
    // The person's Delete leaves the mark before her notices go.
    const mark = body(step.sql, "held_copy.mark_deleted").join("\n");
    expect(mark.indexOf("INSERT INTO held_copy.closure_told")).toBeLessThan(mark.indexOf("DELETE FROM held_copy.notice WHERE copy_id = p_copy_id;"));
    const loader = await readFile(new URL("migration-forward0271.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0270_run_ready_minutes.sql";');
    for (const signature of ["held_copy.site_record_expired(timestamp with time zone)", "held_copy.owner_has_takeable(uuid,uuid)", "held_copy.page_owed(uuid)",
      "held_copy.settle_copy_pages(integer)", markDeleted, prepareClosed, "held_copy.closure_told", "held_copy.left_behind", "notice_dropped_reason_check"]) {
      expect(loader, signature).toContain(`"${signature}"`);
    }
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy's loose ends (0271)"));
    expect(section.startsWith("## A private copy's loose ends (0271)")).toBe(true);
    for (const needle of ["0270", "run-ready-minutes-forward0270.json", "0271_private_copy_loose_ends.sql", "private-copy-loose-ends-forward0271.json",
      "packages/db/src/migration-forward0271.ts", "MIGRATION_FORWARD0271_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      "PRIVATE_COPY_LOOSE_ENDS_0271_DRIFT", "held_copy.closure_told", "held_copy.left_behind", "held_copy.site_record_expired", "held_copy.owner_has_takeable",
      "TOLD_BEFORE", "CLOSED_COPY_ERASURE_LEFT_BEHIND_", "tests/integration/private-copy-loose-ends-0271.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy's loose ends \(0271, below\) the one hundred and fifty-ninth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0271_private_copy_loose_ends.sql") {
      expect(flat).toContain("(0271, below) the one hundred and fifty-ninth. A step is added");
      for (const needle of ["(after 0271: 0271, `private-copy-loose-ends-forward0271.json`, and", "0131 to 0271 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy's dig check 0272 after 0271 as an expand step that adds one read-only check beside 0262's reservation, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0272_private_copy_dig_check.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0271_private_copy_loose_ends.sql", "0272_private_copy_dig_check.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/private-copy-dig-check-forward0272.json")).toString("utf8"))).toEqual({
      version: "private-copy-dig-check-forward0272-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0271_private_copy_loose_ends.sql", manifestSha256: sha256(await bytesOf("lineage/private-copy-loose-ends-forward0271.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0272_private_copy_dig_check.sql", sha256: sha256(await bytesOf("0272_private_copy_dig_check.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-dig-check-forward0272.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new read, the billing role's alone; no table, index or trigger, nothing earlier replaced or taken back, nothing written.
    const CHECK = "held_copy.check_dig(uuid,uuid,uuid,uuid,text)";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(["held_copy.check_dig"]);
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      `GRANT EXECUTE ON FUNCTION ${CHECK} TO debateai_billing_runtime;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b/u);
    // reserve_dig is read beside, never redefined.
    expect(statements).not.toContain("FUNCTION held_copy.reserve_dig(");
    const loader = await readFile(new URL("migration-forward0272.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0271_private_copy_loose_ends.sql";');
    expect(loader).toContain(`"${CHECK}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy's dig check (0272)"));
    expect(section.startsWith("## A private copy's dig check (0272)")).toBe(true);
    for (const needle of ["0271", "private-copy-loose-ends-forward0271.json", "0272_private_copy_dig_check.sql", "private-copy-dig-check-forward0272.json",
      "packages/db/src/migration-forward0272.ts", "MIGRATION_FORWARD0272_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime",
      "PRIVATE_COPY_DIG_CHECK_0272_DRIFT", "tests/integration/private-copy-dig-check-0272.test.ts", CHECK, "NEWER_THAN_COPY", "BUSY"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy's dig check \(0272, below\) the one hundred and sixtieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0272_private_copy_dig_check.sql") {
      expect(flat).toContain("(0272, below) the one hundred and sixtieth. A step is added");
      for (const needle of ["(after 0272: 0272, `private-copy-dig-check-forward0272.json`, and", "0131 to 0272 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a gate re-opened from the Team page, OpenAI's too, 0273 after 0272 as a drained step that keeps 0130's verifier, declares its amendment of 0209, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0273_gate_reopen_openai.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0272_private_copy_dig_check.sql", "0273_gate_reopen_openai.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const door = "staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)";
    const amendments = [{ step: "0209_gate_reopen.sql", field: "function_definition", functions: [door] }];
    expect(JSON.parse((await bytesOf("lineage/gate-reopen-openai-forward0273.json")).toString("utf8"))).toEqual({
      version: "gate-reopen-openai-forward0273-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0272_private_copy_dig_check.sql", manifestSha256: sha256(await bytesOf("lineage/private-copy-dig-check-forward0272.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0273_gate_reopen_openai.sql", sha256: sha256(await bytesOf("0273_gate_reopen_openai.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/gate-reopen-openai-forward0273.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // The one function it restates, and nothing else: no table, schema, grant, owner change or drop.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["staff.record_gate_reopen"]);
    // The door's own body writes the audit event 'GRANT', so grants are looked for as statements.
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER)\b|\bDROP\b|^\s*(?:GRANT|REVOKE|ALTER)\b|\bbilling\./mu);
    expect(statements).toContain("GATE_REOPEN_OPENAI_0273_DRIFT");
    // 0209's door, word for word, with the one gate name added.
    const body = (sql: string) => sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION staff.record_gate_reopen("), sql.indexOf("END $$;", sql.indexOf("CREATE OR REPLACE FUNCTION staff.record_gate_reopen(")));
    const before = body((await bytesOf("0209_gate_reopen.sql")).toString("utf8"));
    const after = body(step.sql);
    expect(after).toContain("NOT IN('deepinfra','anthropic','perplexity','bedrock','nanogpt','openai')");
    expect(after.replace(",'openai')", ")")).toBe(before);
    const loader = await readFile(new URL("migration-forward0273.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0272_private_copy_dig_check.sql";');
    expect(loader).toContain(`"${door}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A gate re-opened from the Team page, OpenAI's too (0273)"));
    expect(section.startsWith("## A gate re-opened from the Team page, OpenAI's too (0273)")).toBe(true);
    for (const needle of ["0272", "private-copy-dig-check-forward0272.json", "0273_gate_reopen_openai.sql", "gate-reopen-openai-forward0273.json",
      "packages/db/src/migration-forward0273.ts", "MIGRATION_FORWARD0273_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      door, "debateai_billing_runtime", "debateai_staff_security_owner", "GATE_REOPEN_COMMAND_INVALID", "GATE_REOPEN_OPENAI_0273_DRIFT",
      "tests/integration/gate-reopen-0209.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a gate re-opened from the Team page, OpenAI's too \(0273, below\) the one hundred and sixty-first[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0273_gate_reopen_openai.sql") {
      expect(flat).toContain("(0273, below) the one hundred and sixty-first. A step is added");
      for (const needle of ["(after 0273: 0273, `gate-reopen-openai-forward0273.json`, and", "0131 to 0273 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains when a running debate is usually ready 0274 after 0273 as an expand step that adds the person's own ready-kind read, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0274_run_ready_by.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0273_gate_reopen_openai.sql", "0274_run_ready_by.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/run-ready-by-forward0274.json")).toString("utf8"))).toEqual({
      version: "run-ready-by-forward0274-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0273_gate_reopen_openai.sql", manifestSha256: sha256(await bytesOf("lineage/gate-reopen-openai-forward0273.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0274_run_ready_by.sql", sha256: sha256(await bytesOf("0274_run_ready_by.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/run-ready-by-forward0274.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new read, the API's request login's alone; no table, index or trigger, nothing earlier replaced or taken back.
    const KIND = "ledger.read_own_run_ready_kind(uuid,uuid)";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual([KIND.slice(0, KIND.indexOf("("))]);
    expect(step.sql).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      `GRANT EXECUTE ON FUNCTION ${KIND} TO debateai_billing_runtime;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|\bALTER\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b|\bEXECUTE format\b/u);
    // The owner's request only, the debate's latest owner only; the first call is the calls' own, the story's left out.
    for (const needle of ["identity.request_owner_matches(p_owner_ref)", "FROM core.run_ownership_event AS event", "FROM ledger.ledger_entry AS entry",
      "entry.action_kind = 'MODEL_CALL'", "NOT LIKE 'STORY:%'"]) {
      expect(statements, needle).toContain(needle);
    }
    expect(statements).not.toContain("FUNCTION ledger.read_expected_ready_samples(");
    const loader = await readFile(new URL("migration-forward0274.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0273_gate_reopen_openai.sql";');
    expect(loader).toContain(`"${KIND}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## When a running debate is usually ready (0274)"));
    expect(section.startsWith("## When a running debate is usually ready (0274)")).toBe(true);
    for (const needle of ["0270", "0273", "gate-reopen-openai-forward0273.json", "0274_run_ready_by.sql", "run-ready-by-forward0274.json", "packages/db/src/migration-forward0274.ts",
      "MIGRATION_FORWARD0274_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_billing_runtime",
      "tests/integration/run-ready-by-0274.test.ts", KIND, "ready_by"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and when a running debate is usually ready \(0274, below\) the one hundred and sixty-second[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0274_run_ready_by.sql") {
      expect(flat).toContain("(0274, below) the one hundred and sixty-second. A step is added");
      for (const needle of ["(after 0274: 0274, `run-ready-by-forward0274.json`, and", "0131 to 0274 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a one-company debate's points checked by the same company 0275 after 0274 as an expand step that adds a second form of 0019's trigger function and points its trigger at it, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0275_same_company_review.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0274_run_ready_by.sql", "0275_same_company_review.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const guard = "ledger.reject_same_maker_node_review_v2()";
    const earlier = "ledger.reject_same_maker_node_review()";
    expect(JSON.parse((await bytesOf("lineage/same-company-review-forward0275.json")).toString("utf8"))).toEqual({
      version: "same-company-review-forward0275-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0274_run_ready_by.sql", manifestSha256: sha256(await bytesOf("lineage/run-ready-by-forward0274.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0275_same_company_review.sql", sha256: sha256(await bytesOf("0275_same_company_review.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/same-company-review-forward0275.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // The one function it adds and the one trigger it swaps, and nothing else: no table, index, grant, owner change or other drop, no
    // writer's rights raised, and nothing written over 0019's function.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual([guard.slice(0, -2)]);
    const swap = `DROP TRIGGER IF EXISTS reject_same_maker_node_review ON ledger.node_review;
CREATE TRIGGER reject_same_maker_node_review
BEFORE INSERT ON ledger.node_review
FOR EACH ROW EXECUTE FUNCTION ${guard};`;
    const close = `REVOKE ALL ON FUNCTION ${guard} FROM PUBLIC;`;
    expect(statements.split(swap)).toHaveLength(2);
    expect(statements.split(close)).toHaveLength(2);
    expect(statements.replace(swap, "").replace(close, ""))
      .not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER|POLICY|VIEW)\b|\bDROP\b|\b(?:GRANT|REVOKE|ALTER|UPDATE|DELETE|INSERT)\b|\bSECURITY DEFINER\b|\bbilling\./u);
    // 0019's own trigger, but for the function it calls; the closing block pins 0019's function by its body's digest.
    const source0019 = (await bytesOf("0019_xrev01_node_review.sql")).toString("utf8");
    expect(source0019).toContain(swap.replace(guard, earlier));
    expect(statements).toContain("SET search_path = pg_catalog, pg_temp");
    expect(statements).toContain("SAME_COMPANY_REVIEW_0275_DRIFT");
    // 0019's function, word for word, with 0056's path and the one exception to its refusal of equal makers.
    const body = (sql: string, name: string) => { const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}`); return sql.slice(start, sql.indexOf("$$;", start) + 3); };
    const before = body(source0019, earlier);
    const after = body(step.sql, guard);
    expect(statements).toContain(sha256(Buffer.from(before.slice(before.indexOf("$$") + 2, before.lastIndexOf("$$")))));
    const exception = after.slice(after.indexOf("(author_maker = reviewer_maker AND NOT ("), after.indexOf(" THEN\n    RAISE EXCEPTION 'PRODUCER_GRADING_FORBIDDEN"));
    expect(after.replace(exception, "author_maker = reviewer_maker").replace(" SET search_path = pg_catalog, pg_temp AS", " AS").replace(guard, earlier)).toBe(before);
    for (const needle of ["NEW.review_raw_artifact_ref <> NEW.author_raw_artifact_ref", "author.run_id = NEW.run_id", "review.run_id = NEW.run_id",
      "run.run_id = NEW.run_id AND run.envelope_basis->'one_company' = 'true'::jsonb"]) expect(exception, needle).toContain(needle);
    const loader = await readFile(new URL("migration-forward0275.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0274_run_ready_by.sql";');
    expect(loader).toContain(`"${guard}"`);
    // No other step digests either function, so an amendment left out here would be a drift there.
    for (const file of (await readdir(DB_SOURCE)).filter((name) => /^migration-forward.*\.ts$/u.test(name) && name !== "migration-forward0275.ts"))
      expect(await readFile(new URL(file, DB_SOURCE), "utf8"), file).not.toContain("reject_same_maker_node_review");
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A one-company debate's points checked by the same company (0275)"));
    expect(section.startsWith("## A one-company debate's points checked by the same company (0275)")).toBe(true);
    for (const needle of ["0274", "run-ready-by-forward0274.json", "0275_same_company_review.sql", "same-company-review-forward0275.json",
      "packages/db/src/migration-forward0275.ts", "MIGRATION_FORWARD0275_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      guard, earlier, "PRODUCER_GRADING_FORBIDDEN", "NODE_REVIEW_AUTHOR_LINEAGE_MISMATCH", "SAME_COMPANY_REVIEW_0275_DRIFT", "one_company", "core.create_encrypted_run",
      "tests/integration/same-company-review-0275.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a one-company debate's points checked by the same company \(0275, below\) the one hundred and sixty-third[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0275_same_company_review.sql") {
      expect(flat).toContain("(0275, below) the one hundred and sixty-third. A step is added");
      for (const needle of ["(after 0275: 0275, `same-company-review-forward0275.json`, and", "0131 to 0275 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains what an open page is told the moment it changes 0276 after 0275 as an expand step that adds four reads and their three helpers, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0276_live_marks.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0275_same_company_review.sql", "0276_live_marks.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/live-marks-forward0276.json")).toString("utf8"))).toEqual({
      version: "live-marks-forward0276-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0275_same_company_review.sql", manifestSha256: sha256(await bytesOf("lineage/same-company-review-forward0275.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0276_live_marks.sql", sha256: sha256(await bytesOf("0276_live_marks.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/live-marks-forward0276.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Four new reads, three helpers no login may run, and nothing else: no table, index or trigger, nothing earlier replaced, nothing written.
    const MARKS = ["identity.read_live_public_marks(uuid[])", "identity.read_live_own_marks(uuid[])", "identity.read_live_debate_marks(uuid[],uuid[])"];
    const SESSIONS = "identity.read_live_sessions(text[])";
    const HELPERS = ["identity.live_page_mark(uuid,boolean,integer,timestamptz)", "identity.live_private_things(uuid)", "identity.live_private_page(uuid,uuid)"];
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]).sort())
      .toEqual([...MARKS, SESSIONS, ...HELPERS].map((name) => name.slice(0, name.indexOf("("))).sort());
    const revoke = /^REVOKE ALL ON FUNCTION [^;]+;$/mu.exec(step.sql)?.[0] ?? "";
    for (const name of [...MARKS, SESSIONS, ...HELPERS]) expect(revoke, name).toContain(name);
    for (const login of ["PUBLIC", "debateai_runtime", "debateai_authorization_runtime", "debateai_rls_all_accounts"]) expect(revoke.slice(revoke.indexOf(" FROM ")), login).toContain(login);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      ...MARKS.map((name) => `GRANT EXECUTE ON FUNCTION ${name} TO debateai_rls_all_accounts;`),
      `GRANT EXECUTE ON FUNCTION ${SESSIONS} TO debateai_authorization_runtime;`]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|VIEW|SCHEMA)\b|\bbilling\.|\b(?:DROP|ALTER|DELETE FROM|INSERT INTO|VOLATILE|FOR SHARE|FOR KEY SHARE)\b|\bUPDATE [a-z]/u);
    // The public mark names no sealed text, vote or complaint: only a digest of those would tell something the page does not show.
    const publicMark = statements.slice(statements.indexOf("CREATE OR REPLACE FUNCTION identity.live_page_mark("), statements.indexOf("CREATE OR REPLACE FUNCTION identity.live_private_things("));
    expect(publicMark).toContain("CREATE OR REPLACE FUNCTION identity.read_live_public_marks(");
    expect(publicMark).not.toMatch(/ciphertext|upvote|public_flag|public_page_skip|refusal|checked_at/u);
    const loader = await readFile(new URL("migration-forward0276.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0275_same_company_review.sql";');
    for (const name of [...MARKS, SESSIONS, ...HELPERS]) expect(loader, name).toContain(`"${name}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## What an open page is told the moment it changes (0276)"));
    expect(section.startsWith("## What an open page is told the moment it changes (0276)")).toBe(true);
    for (const needle of ["0275", "same-company-review-forward0275.json", "0276_live_marks.sql", "live-marks-forward0276.json",
      "packages/db/src/migration-forward0276.ts", "MIGRATION_FORWARD0276_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_rls_all_accounts", "debateai_authorization_runtime", "tests/integration/live-marks-0276.test.ts", ...MARKS, SESSIONS, ...HELPERS
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and what an open page is told the moment it changes \(0276, below\) the one hundred and sixty-fourth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0276_live_marks.sql") {
      expect(flat).toContain("(0276, below) the one hundred and sixty-fourth. A step is added");
      for (const needle of ["(after 0276: 0276, `live-marks-forward0276.json`, and", "0131 to 0276 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains what was made before Start comes back when we stop the debate 0277 after 0276 as an expand step of new tables and functions only, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0277_before_start_link.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0276_live_marks.sql", "0277_before_start_link.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/before-start-link-forward0277.json")).toString("utf8"))).toEqual({
      version: "before-start-link-forward0277-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0276_live_marks.sql", manifestSha256: sha256(await bytesOf("lineage/live-marks-forward0276.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0277_before_start_link.sql", sha256: sha256(await bytesOf("0277_before_start_link.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/before-start-link-forward0277.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // New objects only: no name an earlier step made is created again, altered, granted or revoked.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const tables = [...statements.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.0-9]+) \(/gmu)].map((match) => match[1]!);
    const functions = [...statements.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]!);
    expect(tables).toEqual(["identity.ask_clarify_try", "identity.before_start_link"]);
    expect(functions).toEqual(["identity.guard_before_start_rows", "identity.record_ask_clarify_try_charge", "core.run_line", "core.run_stop_is_the_persons",
      "core.run_deleted_by_person_at", "core.before_start_given_back_until",
      "core.run_cancelled_by_person", "identity.link_before_start_calls", "identity.before_start_calls", "identity.read_before_start_spent",
      "identity.read_before_start_given_back", "staff.read_team_before_start_given_back", "identity.read_run_quota_used_v2"]);
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      for (const made of [...tables, ...functions]) expect(new RegExp(`${made.replace(".", "\\.")}\\b`, "u").test(earlier), `${name} ${made}`).toBe(false);
    }
    const touched = [...statements.matchAll(/^(?:ALTER FUNCTION|GRANT [A-Z, ]+? ON(?: FUNCTION)?|REVOKE ALL ON(?: FUNCTION)?|DROP TRIGGER IF EXISTS \S+ ON) ([a-z_.0-9]+)/gmu)].map((match) => match[1]!);
    expect(touched.length).toBeGreaterThan(30);
    for (const name of touched) expect([...tables, ...functions], name).toContain(name);
    // A stop that is the person's own act is left out of the give-back by its exact codes, and the refusals of a stored path set are the runner's own list.
    expect(statements).toContain("item.state = 'FAILED' AND core.run_stop_is_the_persons(item.terminal_reason)");
    expect(statements).toContain("IN ('RUN_SETUP_FAILED:CANCELLED_BY_PERSON', 'RUN_SETUP_FAILED:DELETED_BY_PERSON', 'DELETED_BY_PERSON',\n    'RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON')");
    expect(statements).toContain("item.terminal_reason IN ('PATHS_SET_MISSING', 'START_MENU_INVALID', 'PATHS_OVER_RECEIPT')");
    const loader = await readFile(new URL("migration-forward0277.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0276_live_marks.sql";');
    for (const made of functions) expect(loader, made).toContain(`"${made}(`);
    for (const made of tables) expect(loader, made).toContain(`"${made}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## What was made before Start comes back when we stop the debate (0277)"));
    expect(section.startsWith("## What was made before Start comes back when we stop the debate (0277)")).toBe(true);
    for (const needle of ["0276", "live-marks-forward0276.json", "0277_before_start_link.sql", "before-start-link-forward0277.json",
      "packages/db/src/migration-forward0277.ts", "MIGRATION_FORWARD0277_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...tables, ...functions.filter((name) => !/guard_|before_start_calls$|run_cancelled/u.test(name)), "identity.link_before_start_calls", "BEFORE_START_APPEND_ONLY",
      "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", "tests/integration/before-start-link-0277.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and what was made before Start comes back when we stop the debate \(0277, below\) the one hundred and sixty-fifth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0277_before_start_link.sql") {
      expect(flat).toContain("(0277, below) the one hundred and sixty-fifth. A step is added");
      for (const needle of ["(after 0277: 0277, `before-start-link-forward0277.json`, and", "0131 to 0277 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains Deletes by debate 0278 after 0277 as an outside-transaction step of one concurrent index that keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step leaves this test as it is; while it is the chain head it also pins the list's end and the
    // step-before pointer, below.
    const at = names.indexOf("0278_private_erasure_audit_binding_run.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0277_before_start_link.sql", "0278_private_erasure_audit_binding_run.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: true,
      concurrentIndex: { schema: "identity", table: "private_erasure_audit_binding", name: "private_erasure_audit_binding_run" } });
    expect(step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--"))).toEqual([
      "CREATE INDEX CONCURRENTLY IF NOT EXISTS private_erasure_audit_binding_run ON identity.private_erasure_audit_binding (run_id);"]);
    expect(JSON.parse((await bytesOf("lineage/private-erasure-audit-binding-run-forward0278.json")).toString("utf8"))).toEqual({
      version: "private-erasure-audit-binding-run-forward0278-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0277_before_start_link.sql", manifestSha256: sha256(await bytesOf("lineage/before-start-link-forward0277.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0278_private_erasure_audit_binding_run.sql", sha256: sha256(await bytesOf("0278_private_erasure_audit_binding_run.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) }
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-erasure-audit-binding-run-forward0278.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const loader = await readFile(new URL("migration-forward0278.ts", DB_SOURCE), "utf8");
    for (const needle of ["name:'0278_private_erasure_audit_binding_run.sql'", "previous:'0277_before_start_link.sql'", "refusal:'MIGRATION_FORWARD0278_'",
      "schema:'identity',table:'private_erasure_audit_binding',index:'private_erasure_audit_binding_run'", "loadConcurrentIndexStep"]) expect(loader, needle).toContain(needle);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Deletes by debate (0278)"));
    expect(section.startsWith("## Deletes by debate (0278)")).toBe(true);
    for (const needle of ["0277", "0278_private_erasure_audit_binding_run.sql", "private-erasure-audit-binding-run-forward0278.json",
      "packages/db/src/migration-forward0278.ts", "packages/db/src/migration-forward-concurrent-index.ts", "MIGRATION_FORWARD0278_",
      "`identity.private_erasure_audit_binding_run`", "-- n1: expand", "-- n1: outside-transaction", "-- n1: keeps-verifier", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID", "verify-effective-capabilities-130.sql",
      "renumber", "tests/integration/private-erasure-audit-binding-run-0278.test.ts"]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and Deletes by debate \(0278, below\) the one hundred and sixty-sixth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0278_private_erasure_audit_binding_run.sql") {
      expect(flat).toContain("(0278, below) the one hundred and sixty-sixth. A step is added");
      for (const needle of ["(after 0278: 0278, `private-erasure-audit-binding-run-forward0278.json`, and", "0131 to 0278 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a waiting debate or dig started in the new release on the same run 0279 after 0278 as an expand step of three functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0279_waiting_run_handover.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0278_private_erasure_audit_binding_run.sql", "0279_waiting_run_handover.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/waiting-run-handover-forward0279.json")).toString("utf8"))).toEqual({
      version: "waiting-run-handover-forward0279-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0278_private_erasure_audit_binding_run.sql", manifestSha256: sha256(await bytesOf("lineage/private-erasure-audit-binding-run-forward0278.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0279_waiting_run_handover.sql", sha256: sha256(await bytesOf("0279_waiting_run_handover.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/waiting-run-handover-forward0279.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Three functions no earlier migration names, and nothing else: no table, trigger, index, owner change or drop.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const functions = ["identity.record_run_handover", "identity.start_waiting_run_in_release", "identity.read_waiting_dig"];
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(functions);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER|POLICY|VIEW)\b|\bDROP\b|\bALTER\b|\bDELETE\b|\bUPDATE [a-z]+\.|\bbilling\./u);
    // It writes a hop and a start, and never a reason in line.
    expect([...statements.matchAll(/\bINSERT INTO ([a-z_.]+)/gu)].map((match) => match[1])).toEqual(["identity.run_handover", "core.run_wait_start"]);
    expect(statements).not.toContain("core.run_wait_reason");
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      for (const added of functions) expect(earlier, `${name} ${added}`).not.toContain(added);
    }
    const loader = await readFile(new URL("migration-forward0279.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0278_private_erasure_audit_binding_run.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## A waiting debate or dig starts in the new release on the same run (0279)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0278", "private-erasure-audit-binding-run-forward0278.json", "0279_waiting_run_handover.sql", "waiting-run-handover-forward0279.json",
      "packages/db/src/migration-forward0279.ts", "MIGRATION_FORWARD0279_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...functions, "WAITING_RUN_HANDOVER_0279_DRIFT", "core.run_wait_start", "identity.run_handover", "tests/integration/waiting-run-handover-0279.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a waiting debate or dig started in the new release on the same run \(0279, below\) the one hundred and sixty-seventh[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0279_waiting_run_handover.sql") {
      expect(flat).toContain("(0279, below) the one hundred and sixty-seventh. A step is added");
      for (const needle of ["(after 0279: 0279, `waiting-run-handover-forward0279.json`, and", "0131 to 0279 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the result a debate hands over 0280 after 0279 as an expand step that adds one sealed insert-once table and its six functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0280_path_result.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0279_waiting_run_handover.sql", "0280_path_result.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/path-result-forward0280.json")).toString("utf8"))).toEqual({
      version: "path-result-forward0280-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0279_waiting_run_handover.sql", manifestSha256: sha256(await bytesOf("lineage/waiting-run-handover-forward0279.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0280_path_result.sql", sha256: sha256(await bytesOf("0280_path_result.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/path-result-forward0280.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new table (the parts kept beside an answer) and six new functions; the writer and the three reads the runtime's alone; nothing
    // earlier replaced or taken back.
    const DEFINERS = ["core.record_path_result_part(uuid,text,jsonb,bytea)", "core.read_path_result_parts(uuid,text)",
      "core.read_end_game_turn(uuid)", "core.run_has_end_game(uuid)"];
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(["core.enforce_content_ciphertext_path_result_part",
      "core.enforce_content_attestation_v2_path_result_part", "core.record_path_result_part", "core.read_path_result_parts",
      "core.read_end_game_turn", "core.run_has_end_game"]);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["core.path_result_part"]);
    expect(step.sql).not.toMatch(/\bCREATE (?:INDEX|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual(
      DEFINERS.map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO debateai_runtime;`));
    // Its statements, comments and quoted text left out (the contract check names the privileges it refuses, UPDATE among them).
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n")
      .replace(/'[^']*'/gu, "''");
    expect(statements).not.toMatch(/\bbilling\.|\bALTER\b|\bUPDATE\b(?! OR DELETE ON)|\bEXECUTE format\b/u);
    const loader = await readFile(new URL("migration-forward0280.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0279_waiting_run_handover.sql";');
    for (const name of ["core.path_result_part", ...DEFINERS]) expect(loader, name).toContain(`"${name}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The result a debate hands over (0280)"));
    expect(section.startsWith("## The result a debate hands over (0280)")).toBe(true);
    for (const needle of ["0160", "0171", "0279", "waiting-run-handover-forward0279.json", "0280_path_result.sql", "path-result-forward0280.json",
      "packages/db/src/migration-forward0280.ts", "MIGRATION_FORWARD0280_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_runtime",
      "tests/architecture/path-result-0280-contract.test.ts", ...DEFINERS, "CONTENT_CARRIERS"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the result a debate hands over \(0280, below\) the one hundred and sixty-eighth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0280_path_result.sql") {
      expect(flat).toContain("(0280, below) the one hundred and sixty-eighth. A step is added");
      for (const needle of ["(after 0280: 0280, `path-result-forward0280.json`, and", "0131 to 0280 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the result on a public page 0281 after 0280 as an expand step that adds one sealed insert-once table beside the page's copies and its five functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0281_public_debate_result.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0280_path_result.sql", "0281_public_debate_result.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/public-debate-result-forward0281.json")).toString("utf8"))).toEqual({
      version: "public-debate-result-forward0281-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0280_path_result.sql", manifestSha256: sha256(await bytesOf("lineage/path-result-forward0280.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0281_public_debate_result.sql", sha256: sha256(await bytesOf("0281_public_debate_result.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/public-debate-result-forward0281.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One new table and five new functions: the table's own delete guard (a row goes only once 0151 purged the copy its piece stands beside),
    // the writer of a debate's own pieces and the reader the API runtime's, an update's writer and decision 36's purge the cross-account
    // marker's (as 0171 made 0137's page writer and 0151's purge); nothing earlier replaced or taken back.
    const DEFINERS = ["identity.record_public_debate_result(uuid,uuid,jsonb,jsonb)", "identity.read_public_debate_result(uuid)"];
    const UPDATE_WRITER = "identity.record_public_debate_result_update(uuid,uuid,jsonb)";
    const PURGE = "identity.purge_public_debate_results(integer)";
    const GUARD = "identity.public_debate_result_delete_guard()";
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]);
    expect(created).toEqual(["identity.public_debate_result_delete_guard", "identity.record_public_debate_result", "identity.record_public_debate_result_update", "identity.read_public_debate_result",
      "identity.purge_public_debate_results"]);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["identity.public_debate_result"]);
    expect(step.sql).not.toMatch(/\bCREATE (?:INDEX|POLICY|VIEW|SCHEMA)\b/u);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      ...DEFINERS.map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO debateai_runtime;`),
      ...[UPDATE_WRITER, PURGE].map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO debateai_rls_all_accounts;`)]);
    // Its statements, comments and quoted text left out (the contract check names the privileges it refuses, UPDATE among them); the
    // ALTERs are the owner block's, inside its EXECUTE format, quoted, which sets the owner of what this step creates. No trigger is ever
    // switched (0065's law): the purge deletes under the table's own guard. The one UPDATE is the trigger that refuses it.
    const lines = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--"));
    expect(lines.map((line) => line.trim()).filter((line) => /\bALTER TABLE\b/u.test(line) && !line.includes("'"))).toEqual([]);
    const statements = lines.join("\n").replace(/'[^']*'/gu, "''");
    expect(statements).not.toMatch(/\bbilling\.|\bALTER\b|\b(?:DISABLE|ENABLE) TRIGGER\b|session_replication_role|\bUPDATE\b(?! ON identity\.public_debate_result\n)/u);
    expect(step.sql).toContain("CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_debate_result\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();");
    expect(step.sql).toContain(`CREATE TRIGGER reject_unpurged_delete BEFORE DELETE ON identity.public_debate_result\nFOR EACH ROW EXECUTE FUNCTION ${GUARD};`);
    const loader = await readFile(new URL("migration-forward0281.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0280_path_result.sql";');
    for (const name of ["identity.public_debate_result", ...DEFINERS, UPDATE_WRITER, PURGE, GUARD]) expect(loader, name).toContain(`"${name}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The result on a public page (0281)"));
    expect(section.startsWith("## The result on a public page (0281)")).toBe(true);
    for (const needle of ["0147", "0280", "path-result-forward0280.json", "0281_public_debate_result.sql", "public-debate-result-forward0281.json",
      "packages/db/src/migration-forward0281.ts", "MIGRATION_FORWARD0281_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "debateai_runtime",
      "tests/architecture/public-debate-result-0281-contract.test.ts", ...DEFINERS, UPDATE_WRITER, PURGE, "identity.public_review_purged", "identity.public_debate_report"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the result on a public page \(0281, below\) the one hundred and sixty-ninth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0281_public_debate_result.sql") {
      expect(flat).toContain("(0281, below) the one hundred and sixty-ninth. A step is added");
      for (const needle of ["(after 0281: 0281, `public-debate-result-forward0281.json`, and", "0131 to 0281 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the counts of each minute 0282 after 0281 as an expand step of new objects only, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0282_right_now_counts.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0281_public_debate_result.sql", "0282_right_now_counts.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/right-now-counts-forward0282.json")).toString("utf8"))).toEqual({
      version: "right-now-counts-forward0282-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0281_public_debate_result.sql", manifestSha256: sha256(await bytesOf("lineage/public-debate-result-forward0281.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0282_right_now_counts.sql", sha256: sha256(await bytesOf("0282_right_now_counts.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/right-now-counts-forward0282.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Five tables and seven functions, every one new in this step; nothing dropped, no earlier object changed, no trigger on one.
    const TABLES = ["core.right_now_minute", "core.right_now_waiting", "core.right_now_gate", "core.right_now_calls", "core.right_now_mail"];
    const FUNCTIONS = ["core.right_now_measure", "core.right_now_usual", "core.right_now_record", "core.right_now_mail_step", "core.right_now_retire",
      "core.right_now_read_internal", "staff.read_right_now"];
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...statements.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) /gmu)].map((match) => match[1])).toEqual(TABLES);
    expect([...statements.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(FUNCTIONS);
    expect(statements).not.toMatch(/\bCREATE (?:OR REPLACE )?(?:TRIGGER|POLICY|VIEW|SCHEMA|ROLE)\b|\bDROP\b|\bALTER TABLE\b|\bbilling\.|\bEXECUTE format\b/u);
    for (const [, on] of statements.matchAll(/^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS \w+\s+ON ([a-z_.]+)/gmu)) expect(TABLES).toContain(on);
    for (const [, into] of statements.matchAll(/\b(?:INSERT INTO|DELETE FROM|UPDATE) ([a-z_]+\.[a-z_]+)/gu)) expect(TABLES, into).toContain(into);
    for (const earlier of plan.forwardChain.slice(0, at)) for (const name of [...TABLES, ...FUNCTIONS]) expect(earlier.sql.includes(name), `${earlier.name} ${name}`).toBe(false);
    const loader = await readFile(new URL("migration-forward0282.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0281_public_debate_result.sql";');
    for (const name of [...TABLES, ...FUNCTIONS]) expect(loader, name).toContain(name);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## The counts of each minute (0282)"));
    expect(section.startsWith("## The counts of each minute (0282)")).toBe(true);
    for (const needle of ["0281", "public-debate-result-forward0281.json", "0282_right_now_counts.sql", "right-now-counts-forward0282.json", "packages/db/src/migration-forward0282.ts",
      "MIGRATION_FORWARD0282_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256",
      "migration.sha256", "renumber", "amendsPostconditionsOf", ...TABLES, ...FUNCTIONS, "RIGHT_NOW_OWNER_UNABLE", "RIGHT_NOW_CONTRACT", "debateai_rls_all_accounts",
      "debateai_billing_runtime", "30 days", "tests/architecture/right-now-counts-content-free.test.ts", "tests/integration/right-now-counts-0282.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the counts of each minute \(0282, below\) the one hundred and seventieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0282_right_now_counts.sql") {
      expect(flat).toContain("(0282, below) the one hundred and seventieth. A step is added");
      for (const needle of ["(after 0282: 0282, `right-now-counts-forward0282.json`, and", "0131 to 0282 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains what was given back counts when the debate finishes 0292 after 0282 as an expand step of new tables and functions only, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0292_set_aside_finish.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0282_right_now_counts.sql", "0292_set_aside_finish.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/set-aside-finish-forward0292.json")).toString("utf8"))).toEqual({
      version: "set-aside-finish-forward0292-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0282_right_now_counts.sql", manifestSha256: sha256(await bytesOf("lineage/right-now-counts-forward0282.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0292_set_aside_finish.sql", sha256: sha256(await bytesOf("0292_set_aside_finish.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/set-aside-finish-forward0292.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two tables and eleven functions no earlier migration names; it writes its own two tables and 0277's link, and changes nothing earlier.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const tables = [...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.0-9]+)/gmu)].map((match) => match[1]!);
    const functions = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]!);
    expect(tables).toEqual(["ledger.set_aside_finish", "identity.before_start_frozen"]);
    expect(functions).toEqual(["ledger.record_set_aside_finish", "ledger.counted_again_at", "ledger.set_aside_finishes", "ledger.read_set_aside_finishes",
      "core.before_start_given_back_until_v2", "core.run_question_is_open_again", "identity.link_before_start_calls_v2", "identity.before_start_calls_v2",
      "identity.read_before_start_spent_v2", "identity.read_before_start_given_back_v2", "identity.read_run_quota_used_v3"]);
    expect([...statements.matchAll(/\bINSERT INTO ([a-z_.]+)/gu)].map((match) => match[1]))
      .toEqual(["ledger.set_aside_finish", "identity.before_start_link", "identity.before_start_frozen"]);
    expect(statements).not.toMatch(/\bCREATE (?:SCHEMA|POLICY|VIEW)\b|\bDROP (?!TRIGGER IF EXISTS (?:reject_mutation|guard_before_start_rows) ON )|\bDELETE FROM\b|\bUPDATE [a-z]+\./u);
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      for (const added of [...tables, ...functions]) expect(earlier, `${name} ${added}`).not.toMatch(new RegExp(`${added.replaceAll(".", "\\.")}\\b`, "u"));
    }
    const loader = await readFile(new URL("migration-forward0292.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0282_right_now_counts.sql";');
    for (const added of functions) expect(loader, added).toContain(`"${added}(`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## What was given back counts when the debate finishes (0292)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0282", "right-now-counts-forward0282.json", "0292_set_aside_finish.sql", "set-aside-finish-forward0292.json",
      "packages/db/src/migration-forward0292.ts", "MIGRATION_FORWARD0292_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...tables, ...functions, "SET_ASIDE_FINISH_0292_CONTRACT", "RUN_SETUP_FAILED:PLAN_CHANGED", "RUN_SETUP_FAILED:FUNDING_ENDED",
      "tests/integration/set-aside-finish-0292.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and what was given back counts when the debate finishes \(0292, below\) the one hundred and seventy-first[.,]/u);
    if (names.at(-1) === "0292_set_aside_finish.sql") {
      expect(flat).toContain("(0292, below) the one hundred and seventy-first. A step is added");
      for (const needle of ["(after 0292: 0292, `set-aside-finish-forward0292.json`, and", "0131 to 0292 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a person taking back a debate or a dig that waits 0293 after 0292 as an expand step of one table and five functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0293_waiting_run_cancel.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0292_set_aside_finish.sql", "0293_waiting_run_cancel.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/waiting-run-cancel-forward0293.json")).toString("utf8"))).toEqual({
      version: "waiting-run-cancel-forward0293-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0292_set_aside_finish.sql", manifestSha256: sha256(await bytesOf("lineage/set-aside-finish-forward0292.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0293_waiting_run_cancel.sql", sha256: sha256(await bytesOf("0293_waiting_run_cancel.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/waiting-run-cancel-forward0293.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // One table and five functions no earlier migration names, and nothing else: no trigger of its own, owner change, drop or billing object.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const functions = ["identity.waiting_question_state", "identity.hold_waiting_question", "identity.read_waiting_questions",
      "identity.read_started_questions", "identity.cancel_waiting_run"];
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(functions);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.0-9]+)/gmu)].map((match) => match[1])).toEqual(["identity.waiting_question"]);
    expect(statements).not.toMatch(/\bCREATE (?:SCHEMA|TRIGGER|POLICY|VIEW)\b|\bDROP\b|\bALTER\b|\bDELETE FROM\b|\bUPDATE [a-z]+\.|\bbilling\./u);
    // It writes the held question and one closed job, and never a start, a reason in line, a waiver or a failure's row.
    expect([...statements.matchAll(/\bINSERT INTO ([a-z_.]+)/gu)].map((match) => match[1])).toEqual(["identity.waiting_question", "core.work_item"]);
    // The lock that keeps a cancel and a start apart is the one packages/budget takes for every decision of a start.
    const lock = "pg_advisory_xact_lock(pg_catalog.hashtextextended('debateai.cost_envelope.person:' || ";
    expect(statements).toContain(lock);
    expect(await readFile(new URL("../../budget/src/spend-lock.ts", DB_SOURCE), "utf8")).toContain(lock);
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      for (const added of [...functions, "identity.waiting_question"]) expect(earlier, `${name} ${added}`).not.toContain(added);
    }
    const loader = await readFile(new URL("migration-forward0293.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0292_set_aside_finish.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## A person takes back a debate or a dig that waits (0293)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0292", "0277", "set-aside-finish-forward0292.json", "0293_waiting_run_cancel.sql", "waiting-run-cancel-forward0293.json",
      "packages/db/src/migration-forward0293.ts", "MIGRATION_FORWARD0293_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...functions, "WAITING_RUN_CANCEL_0293_DRIFT", "identity.waiting_question", "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", "tests/integration/waiting-run-cancel-0293.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a person taking back a debate or a dig that waits \(0293, below\) the one hundred and seventy-second[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0293_waiting_run_cancel.sql") {
      expect(flat).toContain("(0293, below) the one hundred and seventy-second. A step is added");
      for (const needle of ["(after 0293: 0293, `waiting-run-cancel-forward0293.json`, and", "0131 to 0293 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a debate or dig that waits for AIs 0294 after 0293 as an expand step of three tables, one view and fifteen functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0294_waiting_for_ais.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0293_waiting_run_cancel.sql", "0294_waiting_for_ais.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/waiting-for-ais-forward0294.json")).toString("utf8"))).toEqual({
      version: "waiting-for-ais-forward0294-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0293_waiting_run_cancel.sql", manifestSha256: sha256(await bytesOf("lineage/waiting-run-cancel-forward0293.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0294_waiting_for_ais.sql", sha256: sha256(await bytesOf("0294_waiting_for_ais.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/waiting-for-ais-forward0294.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Tables, a view and functions no earlier migration names; nothing earlier is altered. A job is deleted in one place, where its run goes back in line.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const added = ["core.run_ais_wait", "core.run_line_return", "core.run_line_restart", "core.run_is_back_in_line", "core.run_in_line_v",
      "core.record_run_ais_wait", "core.run_waits_for_ais", "core.count_ais_wait", "core.provider_absent_since",
      "core.return_run_to_line", "core.run_is_leaving", "core.start_returned_run", "core.runs_restarted_since",
      "core.run_last_successor", "identity.run_question_state", "identity.hold_run_question", "identity.read_away_questions", "identity.read_served_questions", "identity.take_back_waiting_run"];
    expect([...statements.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE FUNCTION|OR REPLACE VIEW) ([a-z_.0-9]+)/gmu)].map((match) => match[1])).toEqual(added);
    expect(statements).not.toMatch(/\bALTER\b|\bDROP (?!TRIGGER IF EXISTS reject_mutation ON core\.run_(?:ais_wait|line_return|line_restart);)|\bUPDATE [a-z]+\.|\bbilling\./u);
    expect(statements.match(/\bDELETE FROM [^;]+;/gu)).toEqual(["DELETE FROM core.work_item AS item WHERE item.work_item_id = p_work_item_id;"]);
    expect([...statements.matchAll(/\bINSERT INTO ([a-z_.]+)/gu)].map((match) => match[1])).toEqual(["core.run_ais_wait",
      "core.run_wait", "core.run_wait_start", "core.run_line_return", "core.run_wait_reason", "core.run_line_restart", "identity.waiting_question", "core.work_item"]);
    // The line's view is 0123's, with one rule more.
    const viewOf = (sql: string, name: string): string => { const at = sql.indexOf(`CREATE OR REPLACE VIEW ${name}`); const from = sql.indexOf("SELECT wait.run_id", at); return sql.slice(from, sql.indexOf(";", from)); };
    expect(viewOf(step.sql, "core.run_in_line_v").replace("WHERE (NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = wait.run_id)\n    OR core.run_is_back_in_line(wait.run_id))",
      "WHERE NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = wait.run_id)"))
      .toBe(viewOf((await bytesOf("0123_side_by_side_releases.sql")).toString("utf8"), "core.run_waiting_v"));
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      // 0282 looks up core.run_waits_for_ais by name before this step brings it; no earlier step makes any of them.
      for (const object of added) if (!(name === "0282_right_now_counts.sql" && object === "core.run_waits_for_ais")) expect(earlier, `${name} ${object}`).not.toContain(object);
    }
    const loader = await readFile(new URL("migration-forward0294.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0293_waiting_run_cancel.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## A debate or dig that waits for AIs (0294)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0293", "waiting-run-cancel-forward0293.json", "0294_waiting_for_ais.sql", "waiting-for-ais-forward0294.json",
      "packages/db/src/migration-forward0294.ts", "MIGRATION_FORWARD0294_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...added, "WAITING_FOR_AIS_0294_DRIFT", "tests/integration/waiting-for-ais-0294.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a debate or dig that waits for AIs \(0294, below\) the one hundred and seventy-third[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0294_waiting_for_ais.sql") {
      expect(flat).toContain("(0294, below) the one hundred and seventy-third. A step is added");
      for (const needle of ["(after 0294: 0294, `waiting-for-ais-forward0294.json`, and", "0131 to 0294 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a person's Delete 0295 after 0294 as an expand step in a schema of its own, which names no older function, trigger or table to change, keeps 0130's verifier, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0295_debate_deletion_request.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0294_waiting_for_ais.sql", "0295_debate_deletion_request.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/debate-deletion-request-forward0295.json")).toString("utf8"))).toEqual({
      version: "debate-deletion-request-forward0295-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0294_waiting_for_ais.sql", manifestSha256: sha256(await bytesOf("lineage/waiting-for-ais-forward0294.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0295_debate_deletion_request.sql", sha256: sha256(await bytesOf("0295_debate_deletion_request.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/debate-deletion-request-forward0295.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Everything it makes is in its own schema, and it changes the shape of nothing that was there.
    const made = [...step.sql.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE FUNCTION) ([a-z_.0-9]+)/gmu)].map((match) => match[1]!);
    expect(made).toHaveLength(27);
    expect(made.filter((name) => !name.startsWith("debate_deletion."))).toEqual([]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bCREATE (?:TRIGGER|POLICY|VIEW)\b|\bbilling\.|\b(?:DROP|ALTER TABLE|ADD COLUMN)\b/u);
    const loader = await readFile(new URL("migration-forward0295.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0294_waiting_for_ais.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A person's Delete is a request the site keeps (0295)"));
    expect(section.startsWith("## A person's Delete is a request the site keeps (0295)")).toBe(true);
    for (const needle of ["0294", "waiting-for-ais-forward0294.json", "0295_debate_deletion_request.sql", "debate-deletion-request-forward0295.json",
      "packages/db/src/migration-forward0295.ts", "MIGRATION_FORWARD0295_", "`STEPS`", "verify-effective-capabilities-130.sql",
      "previous.manifestSha256", "renumber", "debateai_erasure_runtime", "tests/integration/debate-deletion-0295.test.ts", ...made
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/\(0295, below\) the one hundred and seventy-fourth[.,]/u);
    if (names.at(-1) === "0295_debate_deletion_request.sql") {
      expect(flat).toContain("(0295, below) the one hundred and seventy-fourth. A step is added");
      for (const needle of ["(after 0295: 0295, `debate-deletion-request-forward0295.json`, and", "0131 to 0295 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains Make public as a request 0296 after 0295 as an expand step that adds two tables and their functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0296_publish_requests.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0295_debate_deletion_request.sql", "0296_publish_requests.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/publish-requests-forward0296.json")).toString("utf8"))).toEqual({
      version: "publish-requests-forward0296-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0295_debate_deletion_request.sql", manifestSha256: sha256(await bytesOf("lineage/debate-deletion-request-forward0295.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0296_publish_requests.sql", sha256: sha256(await bytesOf("0296_publish_requests.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/publish-requests-forward0296.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two new tables, new functions, and nothing of 0237 or any earlier step made again.
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]!);
    expect(new Set(created).size).toBe(created.length);
    expect(created).toHaveLength(32);
    // The erasure login's one function is in a schema of its own: the release before counts that login's functions in the schemas it knows, and starts
    // only with the number it knows.
    expect(step.sql).toContain("CREATE SCHEMA IF NOT EXISTS erasure_publish_request;");
    expect([...step.sql.matchAll(/^GRANT ([^;]*?) TO debateai_erasure_runtime;/gmu)].map((match) => match[1])).toEqual(["USAGE ON SCHEMA erasure_publish_request",
      "EXECUTE ON FUNCTION erasure_publish_request.forget_erased_debate(uuid)"]);
    const earlier = (await Promise.all(names.slice(0, at).map(async (name) => (await bytesOf(name)).toString("utf8")))).join("\n");
    for (const name of created) expect(earlier.includes(`FUNCTION ${name}(`), name).toBe(false);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+)/gmu)].map((match) => match[1])).toEqual(["identity.publish_request", "identity.publish_refusal"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP\b|(?:INSERT INTO|UPDATE|DELETE FROM) identity\.publish_wait\b/u);
    // A later step's function that deletes a debate ends its request with this one, so the login that owns that function may call it.
    const given = step.sql.slice(step.sql.indexOf("GRANT EXECUTE ON FUNCTION identity.open_publish_request_internal"), step.sql.indexOf("TO %I', current_user)"));
    expect(given).toContain("identity.end_publish_request_internal(uuid,text,jsonb)");
    // A debate its person asked to delete (0295) never goes public: the press and the publish ask it, and the stop reason ends an open request.
    const body = (name: string) => step.sql.slice(step.sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)).split("\n$$;")[0]!;
    for (const name of ["core.open_publish_request", "core.publish_requested_debate"]) expect(body(name), name).toContain("NOT debate_deletion.publish_may_go_on(p_run_id)");
    expect(body("identity.publish_request_stop_reason")).toContain("OR core.publish_request_debate_leaving(request.run_id) THEN 'DELETED'");
    expect(body("core.publish_request_debate_leaving")).toContain("debate_deletion.is_leaving(p_run_id)");
    expect(step.sql).toContain("PUBLISH_REQUEST_DELETE_UNABLE");
    // The loader digests the tables and every function the step creates.
    const loader = await readFile(new URL("migration-forward0296.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0295_debate_deletion_request.sql";');
    expect(loader).toContain('["identity.publish_request", "identity.publish_refusal"]');
    expect(loader).toContain("WHERE n.nspname='erasure_publish_request'");
    const digested = [...loader.matchAll(/^ {2}"([a-z_.0-9]+)\([^"]*\)",?$/gmu)].map((match) => match[1]!);
    expect(digested.sort()).toEqual([...created].sort());
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Make public is a request (0296)"));
    expect(section.startsWith("## Make public is a request (0296)")).toBe(true);
    for (const needle of ["0295", "debate-deletion-request-forward0295.json", "0296_publish_requests.sql", "publish-requests-forward0296.json",
      "packages/db/src/migration-forward0296.ts", "MIGRATION_FORWARD0296_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_erasure_runtime", "debateai_data_export_worker",
      "tests/integration/publish-requests-0296.test.ts", ...created
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/(?:and )?Make public is a request \(0296, below\) the one hundred and seventy-fifth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0296_publish_requests.sql") {
      expect(flat).toContain("(0296, below) the one hundred and seventy-fifth. A step is added");
      for (const needle of ["(after 0296: 0296, `publish-requests-forward0296.json`, and", "0131 to 0296 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains several cards of a public debate in one dig 0297 after 0296 as an expand step that adds two tables and eleven functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0297_linked_public_cards.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0296_publish_requests.sql", "0297_linked_public_cards.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/linked-public-cards-forward0297.json")).toString("utf8"))).toEqual({
      version: "linked-public-cards-forward0297-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0296_publish_requests.sql", manifestSha256: sha256(await bytesOf("lineage/publish-requests-forward0296.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0297_linked_public_cards.sql", sha256: sha256(await bytesOf("0297_linked_public_cards.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const TABLES = ["identity.public_card_hold", "identity.public_dig_also_card"];
    const START = ["identity.hold_public_cards(uuid,uuid,uuid,text[])", "identity.join_public_cards(uuid,uuid,uuid,uuid,text[])", "identity.release_public_cards(uuid,uuid)"];
    const READS = ["identity.read_public_cards(uuid)", "identity.read_live_card_marks(uuid[])", "identity.count_public_dig_cards(uuid)", "identity.read_data_export_linked_cards(uuid,uuid)"];
    const HELPERS = ["identity.guard_public_dig_also_card()", "identity.public_cards_taken(uuid)", "identity.public_cards_now(uuid)", "identity.public_card_list_valid(text[])"];
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.0-9]+) \(/gmu)].map((match) => match[1])).toEqual(TABLES);
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]).sort())
      .toEqual([...START, ...READS, ...HELPERS].map((name) => name.slice(0, name.indexOf("("))).sort());
    const revoke = /^REVOKE ALL ON FUNCTION [^;]+;$/mu.exec(step.sql)?.[0] ?? "";
    for (const name of [...START, ...READS, ...HELPERS]) expect(revoke, name).toContain(name);
    for (const login of ["PUBLIC", "debateai_runtime", "debateai_billing_runtime", "debateai_rls_all_accounts"]) expect(revoke.slice(revoke.indexOf(" FROM ")), login).toContain(login);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      ...START.map((name) => `GRANT EXECUTE ON FUNCTION ${name} TO debateai_billing_runtime;`),
      `GRANT EXECUTE ON FUNCTION ${READS[0]} TO debateai_runtime;`, `GRANT EXECUTE ON FUNCTION ${READS[1]} TO debateai_rls_all_accounts;`,
      `GRANT EXECUTE ON FUNCTION ${READS[2]} TO debateai_rls_all_accounts;`,
      `GRANT EXECUTE ON FUNCTION ${READS[3]} TO debateai_data_export_worker;`]);
    // The export's read is behind the lease gate, as every reader of the archive.
    expect(step.sql).toContain("v_user := identity.data_export_lease_user(p_export_id, p_worker);");
    // Start's three steps each ask whose request it is, and the join is 0147's own, never a copy of it.
    expect(step.sql.match(/IF NOT identity\.request_owner_matches\(p_owner_ref\) THEN/gu)).toHaveLength(START.length);
    expect(step.sql).toContain("identity.join_public_tree(p_owner_ref, p_publication_ref, p_parent_run_id, p_child_run_id, p_position_refs[1])");
    const loader = await readFile(new URL("migration-forward0297.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0296_publish_requests.sql";');
    for (const name of [...TABLES, ...START, ...READS, ...HELPERS]) expect(loader, name).toContain(`"${name}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const TITLE = "## Several cards of a public debate in one dig, and which cards are being dug (0297)";
    const section = readme.slice(readme.indexOf(TITLE));
    expect(section.startsWith(TITLE)).toBe(true);
    for (const needle of ["0296", "publish-requests-forward0296.json", "0297_linked_public_cards.sql", "linked-public-cards-forward0297.json",
      "packages/db/src/migration-forward0297.ts", "MIGRATION_FORWARD0297_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "LINKED_PUBLIC_CARDS_OFFERED", "tests/integration/linked-public-cards-0297.test.ts", ...TABLES, ...START, ...READS, ...HELPERS
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and several cards of a public debate in one dig, and which cards are being dug \(0297, below\) the one hundred and seventy-sixth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0297_linked_public_cards.sql") {
      expect(flat).toContain("(0297, below) the one hundred and seventy-sixth. A step is added");
      for (const needle of ["(after 0297: 0297, `linked-public-cards-forward0297.json`, and", "0131 to 0297 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the team's alarms about work that waits too long 0298 after 0297 as an expand step of two tables and four functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0298_waiting_alarms.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0297_linked_public_cards.sql", "0298_waiting_alarms.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/waiting-alarms-forward0298.json")).toString("utf8"))).toEqual({
      version: "waiting-alarms-forward0298-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0297_linked_public_cards.sql", manifestSha256: sha256(await bytesOf("lineage/linked-public-cards-forward0297.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0298_waiting_alarms.sql", sha256: sha256(await bytesOf("0298_waiting_alarms.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/waiting-alarms-forward0298.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Two tables and four functions no earlier migration names; it writes its own two tables and nothing else, and drops and alters nothing.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const tables = ["core.work_alarm", "core.work_alarm_notice"];
    const functions = ["core.work_alarm_look", "core.claim_work_alarm_notice", "core.settle_work_alarm_notice", "core.read_waiting_line_counts"];
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(tables);
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(functions);
    expect(statements).not.toMatch(/\bCREATE (?:SCHEMA|TRIGGER|POLICY|VIEW)\b|\bDROP\b|\bALTER\b/u);
    expect(new Set([...statements.matchAll(/\b(?:INSERT INTO|UPDATE|DELETE FROM) ((?:core|identity|billing|staff|ledger|serve)\.[a-z_]+)/gu)].map((match) => match[1]))).toEqual(new Set(tables));
    for (const name of names.slice(0, at)) {
      const earlier = (await bytesOf(name)).toString("utf8");
      for (const added of ["core.work_alarm", ...functions]) expect(earlier, `${name} ${added}`).not.toContain(added);
    }
    const loader = await readFile(new URL("migration-forward0298.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0297_linked_public_cards.sql";');
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## The team hears of work that waits too long (0298)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0297", "linked-public-cards-forward0297.json", "0298_waiting_alarms.sql", "waiting-alarms-forward0298.json",
      "packages/db/src/migration-forward0298.ts", "MIGRATION_FORWARD0298_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...tables, ...functions, "WAITING_ALARMS_0298_DRIFT", "WAITING_ALARMS_OWNER_UNABLE", "tests/integration/waiting-alarms-0298.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the team hears of work that waits too long \(0298, below\) the one hundred and seventy-seventh[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0298_waiting_alarms.sql") {
      expect(flat).toContain("(0298, below) the one hundred and seventy-seventh. A step is added");
      for (const needle of ["(after 0298: 0298, `waiting-alarms-forward0298.json`, and", "0131 to 0298 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the email of a debate that waits 0300 after 0298 as an expand step of three functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0300_waiting_mail.sql");
    expect(names[at - 1]).toBe("0298_waiting_alarms.sql");
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const verifier = sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql"));
    expect(JSON.parse((await bytesOf("lineage/waiting-mail-forward0300.json")).toString("utf8"))).toEqual({
      version: "waiting-mail-forward0300-v1", baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0298_waiting_alarms.sql", manifestSha256: sha256(await bytesOf("lineage/waiting-alarms-forward0298.json")), verifierSha256: verifier },
      migration: { name: "0300_waiting_mail.sql", sha256: sha256(await bytesOf("0300_waiting_mail.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: verifier }, amendsPostconditionsOf: []
    });
    expect([step.previousName, step.previousManifestSha256, step.previousVerifierSha256, step.verifierSha256])
      .toEqual([previous.name, previous.manifestSha256, previous.verifierSha256, previous.verifierSha256]);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect([step.replayVerifierSql, step.amendsPostconditionsOf ?? []]).toEqual([undefined, []]);
    // New names only, and nothing is written but 0257's ticks.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const added = ["identity.wish_waiting_mail", "identity.follow_waiting_mails", "identity.claim_unstarted_mails"];
    expect([...statements.matchAll(/^CREATE [A-Z ]+?([a-z]+\.[a-z_]+)/gmu)].map((match) => match[1])).toEqual(added);
    expect(statements).not.toMatch(/\bALTER\b|\bDROP\b|\bbilling\./u);
    expect(new Set([...statements.matchAll(/\b(?:INSERT INTO|UPDATE|DELETE FROM) ([a-z]+\.[a-z_]+)/gu)].map((match) => match[1]))).toEqual(new Set(["identity.finished_mail_wish"]));
    for (const name of names.slice(0, at)) for (const object of added) expect((await bytesOf(name)).toString("utf8"), name).not.toContain(object);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## The email of a debate that waits (0300)";
    const section = readme.slice(readme.indexOf(heading));
    for (const needle of [heading, "0298", "waiting-alarms-forward0298.json", "0300_waiting_mail.sql", "waiting-mail-forward0300.json",
      "packages/db/src/migration-forward0300.ts", "MIGRATION_FORWARD0300_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...added, "WAITING_MAIL_0300_DRIFT", "tests/integration/waiting-mail-0300.test.ts"]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the email of a debate that waits \(0300, below\) the one hundred and seventy-eighth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0300_waiting_mail.sql") {
      expect(flat).toContain("(0300, below) the one hundred and seventy-eighth. A step is added");
      for (const needle of ["(after 0300: 0300, `waiting-mail-forward0300.json`, and", "0131 to 0300 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a kept cleaned version 0301 after 0300 as an expand step of two schemas, four tables and their functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0301_cleaned_versions.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0300_waiting_mail.sql", "0301_cleaned_versions.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/cleaned-versions-forward0301.json")).toString("utf8"))).toEqual({
      version: "cleaned-versions-forward0301-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0300_waiting_mail.sql", manifestSha256: sha256(await bytesOf("lineage/waiting-mail-forward0300.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0301_cleaned_versions.sql", sha256: sha256(await bytesOf("0301_cleaned_versions.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/cleaned-versions-forward0301.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const created = [...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]!);
    expect(new Set(created).size).toBe(32);
    const tables = [...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+)/gmu)].map((match) => match[1]!);
    expect(tables).toEqual(["cleaned_version.proposal", "cleaned_version.part_answer", "cleaned_version.answer", "cleaned_version.public_mark"]);
    expect([...step.sql.matchAll(/^CREATE SCHEMA IF NOT EXISTS ([a-z_]+);/gmu)].map((match) => match[1])).toEqual(["cleaned_version", "erasure_cleaned_version"]);
    // Everything it makes is in its own two schemas, no earlier step names them, and it writes no earlier table.
    for (const name of created) expect(name).toMatch(/^(?:erasure_)?cleaned_version\./u);
    const earlier = (await Promise.all(names.slice(0, at).map(async (name) => (await bytesOf(name)).toString("utf8")))).join("\n");
    expect(earlier).not.toMatch(/\bcleaned_version\b/u);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS [a-z_]+ ON cleaned_version\.)|(?:INSERT INTO|\bUPDATE|DELETE FROM) (?!cleaned_version\.)[a-z_]+\./u);
    // The erasure login's one function is outside the schemas the release before counts when it starts.
    expect([...step.sql.matchAll(/^GRANT ([^;]*?) TO debateai_erasure_runtime;/gmu)].map((match) => match[1])).toEqual(["USAGE ON SCHEMA erasure_cleaned_version",
      "EXECUTE ON FUNCTION erasure_cleaned_version.forget_erased_debate(uuid)"]);
    // The loader digests both schemas, every table and every function the step creates.
    const loader = await readFile(new URL("migration-forward0301.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0300_waiting_mail.sql";');
    expect(loader).toContain('["cleaned_version", "erasure_cleaned_version"]');
    for (const table of tables) expect(loader).toContain(`"${table}"`);
    const digested = [...loader.matchAll(/^ {2}"([a-z_.0-9]+)\([^"]*\)",?$/gmu)].map((match) => match[1]!);
    expect(digested.sort()).toEqual([...created].sort());
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## A cleaned version is kept (0301)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0300", "waiting-mail-forward0300.json", "0301_cleaned_versions.sql", "cleaned-versions-forward0301.json",
      "packages/db/src/migration-forward0301.ts", "MIGRATION_FORWARD0301_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      "debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_runtime", "debateai_erasure_runtime", "debateai_data_export_worker",
      "tests/integration/cleaned-versions-0301.test.ts", ...tables, ...created
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a cleaned version is kept \(0301, below\) the one hundred and seventy-ninth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0301_cleaned_versions.sql") {
      expect(flat).toContain("(0301, below) the one hundred and seventy-ninth. A step is added");
      for (const needle of ["(after 0301: 0301, `cleaned-versions-forward0301.json`, and", "0131 to 0301 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a report straight to the team 0304 after 0301 as an expand step of one table and three functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0304_report_to_team.sql");
    expect(names[at - 1]).toBe("0301_cleaned_versions.sql");
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const verifier = sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql"));
    expect(JSON.parse((await bytesOf("lineage/report-to-team-forward0304.json")).toString("utf8"))).toEqual({
      version: "report-to-team-forward0304-v1", baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0301_cleaned_versions.sql", manifestSha256: sha256(await bytesOf("lineage/cleaned-versions-forward0301.json")), verifierSha256: verifier },
      migration: { name: "0304_report_to_team.sql", sha256: sha256(await bytesOf("0304_report_to_team.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: verifier }, amendsPostconditionsOf: []
    });
    expect([step.previousName, step.previousManifestSha256, step.previousVerifierSha256, step.verifierSha256])
      .toEqual([previous.name, previous.manifestSha256, previous.verifierSha256, previous.verifierSha256]);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect([step.replayVerifierSql, step.amendsPostconditionsOf ?? []]).toEqual([undefined, []]);
    // New names only; of the earlier tables it writes only a report.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    const added = ["identity.public_flag_to_team", "identity.public_flags_to_team_left", "identity.read_public_flag_to_team", "identity.send_public_flag_to_team"];
    expect([...statements.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE FUNCTION) ([a-z]+\.[a-z_]+)/gmu)].map((match) => match[1])).toEqual(added);
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS reject_mutation ON identity\.public_flag_to_team;)|\bUPDATE [a-z]+\.|\bDELETE FROM\b/u);
    expect([...statements.matchAll(/\bINSERT INTO ([a-z]+\.[a-z_]+)/gu)].map((match) => match[1])).toEqual(["identity.public_flag", "identity.public_flag_to_team"]);
    for (const name of names.slice(0, at)) for (const object of added) expect((await bytesOf(name)).toString("utf8"), name).not.toContain(object);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## A report straight to the team (0304)";
    const section = readme.slice(readme.indexOf(heading));
    for (const needle of [heading, "0301", "cleaned-versions-forward0301.json", "0304_report_to_team.sql", "report-to-team-forward0304.json",
      "packages/db/src/migration-forward0304.ts", "MIGRATION_FORWARD0304_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf",
      ...added, "REPORT_TO_TEAM_0304_DRIFT", "tests/integration/report-to-team-0304.test.ts"]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a report straight to the team \(0304, below\) the one hundred and eightieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0304_report_to_team.sql") {
      expect(flat).toContain("(0304, below) the one hundred and eightieth. A step is added");
      for (const needle of ["(after 0304: 0304, `report-to-team-forward0304.json`, and", "0131 to 0304 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains the replies the site put right 0302 after 0301 as an expand step of two functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0302_rescued_replies.sql");
    expect(names.slice(at - 1, at + 1)).toEqual(["0301_cleaned_versions.sql", "0302_rescued_replies.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    expect(JSON.parse((await bytesOf("lineage/rescued-replies-forward0302.json")).toString("utf8"))).toEqual({
      version: "rescued-replies-forward0302-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0301_cleaned_versions.sql", manifestSha256: sha256(await bytesOf("lineage/cleaned-versions-forward0301.json")),
        verifierSha256: previous.verifierSha256 },
      migration: { name: "0302_rescued_replies.sql", sha256: sha256(await bytesOf("0302_rescued_replies.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/rescued-replies-forward0302.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.previousVerifierSha256).toBe(previous.verifierSha256);
    expect(step.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    const FUNCTIONS = ["ledger.read_ai_problems_v3(integer)", "staff.read_ai_problems_v4(jsonb,text,integer,boolean)"];
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1]))
      .toEqual(FUNCTIONS.map((signature) => signature.slice(0, signature.indexOf("("))));
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bCREATE (?:TABLE|INDEX|TRIGGER|POLICY|SCHEMA)\b|\bALTER TABLE\b|\bDROP\b|\b(?:INSERT|UPDATE|DELETE)\s/u);
    // What a person or a model wrote is never read: not the reply, not its refusal's code column, not a sealed column.
    expect(statements).not.toMatch(/\braw_text\b|\bparse_error\b|\bcontent_ciphertext\b|\bquestion_line\b/u);
    // Every earlier key is 0240's own: its read is asked, never copied. The door is 0240's, word for word, but for its name and the read it calls.
    expect(step.sql).toContain("v_result := ledger.read_ai_problems_v2(p_days);");
    const door = (sql: string, name: string): string => {
      const from = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
      expect(from, name).toBeGreaterThanOrEqual(0);
      return sql.slice(from, sql.indexOf("\nEND $$;\n", from));
    };
    expect(door(step.sql, "staff.read_ai_problems_v4")).toBe(door((await bytesOf("0240_backups_in_ai_reads.sql")).toString("utf8"), "staff.read_ai_problems_v3")
      .replace("staff.read_ai_problems_v3(", "staff.read_ai_problems_v4(").replace("ledger.read_ai_problems_v2(", "ledger.read_ai_problems_v3("));
    // The erasure login, whose functions every release counts when it starts, gets nothing.
    expect(step.sql).not.toMatch(/^GRANT [^;]*TO debateai_erasure_runtime/mu);
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}_.*\.sql$/u.test(name) && name < step.name);
    for (const name of earlier) expect((await bytesOf(name)).toString("utf8"), name).not.toMatch(/ledger\.read_ai_problems_v3|staff\.read_ai_problems_v4/u);
    const loader = await readFile(new URL("migration-forward0302.ts", DB_SOURCE), "utf8");
    expect(loader).toContain('const PREVIOUS = "0301_cleaned_versions.sql";');
    for (const signature of FUNCTIONS) expect(loader, signature).toContain(`"${signature}"`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const heading = "## The replies the site put right (0302)";
    const section = readme.slice(readme.indexOf(heading));
    expect(section.startsWith(heading)).toBe(true);
    for (const needle of ["0301", "0302_rescued_replies.sql", "rescued-replies-forward0302.json", "packages/db/src/migration-forward0302.ts",
      "MIGRATION_FORWARD0302_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf", "reply_repairs", "CODE_FENCE", "AI_PROBLEMS_INPUT_INVALID",
      "debateai_billing_runtime", "debateai_staff_security_owner", "debateai_erasure_runtime", "packages/db/src/ai-problems.ts",
      "tests/integration/rescued-replies-0302.test.ts", ...FUNCTIONS
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and the replies the site put right \(0302, below\) the one hundred and eightieth[.,]/u);
    // While it is the chain head: the list ends with it, and the step-before pointer names it, its manifest and the verifier it keeps.
    if (names.at(-1) === "0302_rescued_replies.sql") {
      expect(flat).toContain("(0302, below) the one hundred and eightieth. A step is added");
      for (const needle of ["(after 0302: 0302, `rescued-replies-forward0302.json`, and", "0131 to 0302 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a private copy's material by review revision 0266 after 0265 as a drained step that keeps 0130's verifier, declares its two amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    const at = names.indexOf("0266_private_copy_review_revision.sql");
    expect(names[at - 1]).toBe("0265_private_copy_closed_pages.sql");
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const amendments = [
      { step: "0256_private_copy.sql", field: "function_definition", functions: [], relations: ["held_copy.material"], columns: ["read_at_revision"],
        constraints: ["material_read_at_revision_check"], revokes: ["EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea) FROM debateai_billing_runtime"] },
      { step: "0265_private_copy_closed_pages.sql", field: "function_definition", functions: ["held_copy.dig_material_reviewed(uuid)",
        "held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)", "held_copy.confirm_material(uuid,uuid,uuid,integer)", "held_copy.close_dig(uuid)"],
        relations: ["held_copy.fresh_material", "held_copy.material_check"], columns: ["read_at_revision"],
        constraints: ["fresh_material_read_at_revision_check", "material_check_read_at_revision_check"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/private-copy-review-revision-forward0266.json")).toString("utf8"))).toEqual({
      version: "private-copy-review-revision-forward0266-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0266_private_copy_review_revision.sql", sha256: sha256(await bytesOf("0266_private_copy_review_revision.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-copy-review-revision-forward0266.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    // The functions it restates or creates, no table, and its only ALTERs: the revision's columns and CHECKs, and the owners.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["held_copy.dig_material_reviewed",
      "held_copy.read_own_text_revision", "held_copy.record_material", "held_copy.record_fresh_material", "held_copy.confirm_material", "held_copy.close_dig"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX)\b|\bDROP (?:TABLE|FUNCTION|SCHEMA|INDEX)\b|\bbilling\./u);
    expect([...new Set([...statements.matchAll(/^ALTER TABLE ([a-z_.]+) /gmu)].map((match) => match[1]))]).toEqual(["held_copy.material", "held_copy.fresh_material",
      "held_copy.material_check"]);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual(["EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT");
    // Each restated body is the earlier one word for word with only its new lines added.
    const body = (sql: string, name: string, from = 0) => {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`, from);
      return sql.slice(start, sql.indexOf("$$;", sql.indexOf("$$", start) + 2)).split("\n");
    };
    const sql0256 = (await bytesOf("0256_private_copy.sql")).toString("utf8");
    const sql0265 = (await bytesOf("0265_private_copy_closed_pages.sql")).toString("utf8");
    for (const [name, source, dropped, added] of [
      ["held_copy.dig_material_reviewed", sql0265, /material_reviewed\(copy\.publication_ref, moment\.at\)|AS at FROM|recorded_at AS at FROM|fresh\.recorded_at FROM|checked\.checked_at FROM|AS moment|moment\.at IS NOT NULL/u, /read_at_revision|text_revision|known/u],
      ["held_copy.record_material", sql0256, /p_attestation bytea\) RETURNS text|p_attestation IS NULL THEN|content_attestation\)|p_attestation\);/u, /p_read_at_revision/u],
      ["held_copy.record_fresh_material", sql0265, /content_attestation\)|p_attestation\);/u, /read_at_revision/u],
      ["held_copy.confirm_material", sql0265, /INSERT INTO held_copy\.material_check/u, /read_at_revision/u],
      ["held_copy.close_dig", sql0265, /taken_at >= v_since|later\.taken_at >= turn\.taken_at|turn\.taken_at LIMIT 1|A step of this round that failed/u, /recorded_at/u]] as const) {
      const [before, after] = [body(source, name), body(step.sql, name)];
      const gone = before.filter((line) => !after.includes(line));
      for (const line of gone) expect(dropped.test(line), `${name}: ${line}`).toBe(true);
      expect(after.filter((line) => !before.includes(line)).join("\n"), name).toMatch(added);
    }
    const loader = await readFile(new URL("migration-forward0266.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private copy's material by review revision (0266)"));
    expect(section.startsWith("## A private copy's material by review revision (0266)")).toBe(true);
    for (const needle of ["0265", "0266_private_copy_review_revision.sql", "private-copy-review-revision-forward0266.json", "packages/db/src/migration-forward0266.ts",
      "MIGRATION_FORWARD0266_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "amendsPostconditionsOf", "PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT",
      "tests/integration/private-copy-review-revision-0266.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a private copy's material by review revision \(0266, below\) the one hundred and fifty-fourth[.,]/u);
    if (names.at(-1) === "0266_private_copy_review_revision.sql") {
      expect(flat).toContain("(0266, below) the one hundred and fifty-fourth. A step is added");
      for (const needle of ["(after 0266: 0266, `private-copy-review-revision-forward0266.json`, and", "0131 to 0266 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains support hearing of a set-up fault and what the site paid 0267 after 0266 as an expand step, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0267_setup_fault_mail_and_site_paid.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const manifest = JSON.parse((await bytesOf("lineage/setup-fault-mail-site-paid-forward0267.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "setup-fault-mail-site-paid-forward0267-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0267_setup_fault_mail_and_site_paid.sql", sha256: sha256(await bytesOf("0267_setup_fault_mail_and_site_paid.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/setup-fault-mail-site-paid-forward0267.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Nine new functions, no table, schema, index or trigger; its only EXECUTE gives the rule, the claim and the held list their owner, under one reviewed line.
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual(["core.run_stop_told_to_support",
      "core.claim_run_failure_mails_v2", "core.setup_mail_held_internal", "staff.read_setup_mail_held", "ledger.ai_cost_site_paid_runs",
      "ledger.read_ai_cost_span_v2", "ledger.read_ai_cost_debate_v2", "staff.read_ai_cost_v2", "staff.read_ai_cost_debate_v2"]);
    expect(statements).not.toMatch(/\bCREATE (?:TABLE|SCHEMA|INDEX|TRIGGER)\b|\bDROP\b|\bALTER TABLE\b/u);
    expect([...statements.matchAll(/^\s*EXECUTE\b[^\n]*/gimu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    expect(statements).toContain("SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT");
    const loader = await readFile(new URL("migration-forward0267.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## Support hears of a set-up fault, and what the site paid (0267)"));
    expect(section.startsWith("## Support hears of a set-up fault, and what the site paid (0267)")).toBe(true);
    for (const needle of ["0266", "0267_setup_fault_mail_and_site_paid.sql", "setup-fault-mail-site-paid-forward0267.json",
      "packages/db/src/migration-forward0267.ts", "MIGRATION_FORWARD0267_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed",
      "verify-effective-capabilities-130.sql", "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber",
      "SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT", "tests/integration/setup-fault-mail-site-paid-0267.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and support hearing of a set-up fault and what the site paid \(0267, below\) the one hundred and fifty-fifth[.,]/u);
    if (names.at(-1) === "0267_setup_fault_mail_and_site_paid.sql") {
      expect(flat).toContain("(0267, below) the one hundred and fifty-fifth. A step is added");
      for (const needle of ["(after 0267: 0267, `setup-fault-mail-site-paid-forward0267.json`, and", "0131 to 0267 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a skipped turn on the team's list 0268 after 0267 as an expand step that adds one table and five functions, keeps 0130's verifier, amends nothing, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name, so a later step (or a re-chaining at merge) leaves the step's own checks as they are.
    const at = names.indexOf("0268_skipped_turn_rows.sql");
    expect(at).toBeGreaterThan(0);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const manifest = JSON.parse((await bytesOf("lineage/skipped-turn-rows-forward0268.json")).toString("utf8")) as { previous: { name: string } };
    expect(manifest.previous.name).toBe(previous.name);
    expect(manifest).toEqual({
      version: "skipped-turn-rows-forward0268-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: previous.name, manifestSha256: previous.manifestSha256, verifierSha256: previous.verifierSha256 },
      migration: { name: "0268_skipped_turn_rows.sql", sha256: sha256(await bytesOf("0268_skipped_turn_rows.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: []
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/skipped-turn-rows-forward0268.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.verifierSha256).toBe(previous.verifierSha256);
    expect(step.n1).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    // No amendment: a release already out refuses an amendment made by a step it does not know.
    expect(step.amendsPostconditionsOf ?? []).toEqual([]);
    // Only new objects: one table, its guard, the writer, the list, the door and the retire sweep; no earlier function replaced.
    expect([...step.sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.0-9]+)\(/gmu)].map((match) => match[1])).toEqual([
      "core.reject_run_turn_skip_change", "core.record_run_turn_skip", "core.skipped_turns_list_internal", "staff.read_skipped_turns",
      "core.retire_run_turn_skips"]);
    expect([...step.sql.matchAll(/^CREATE TABLE IF NOT EXISTS ([a-z_.]+) \(/gmu)].map((match) => match[1])).toEqual(["core.run_turn_skip"]);
    expect([...step.sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement)).toEqual([
      "GRANT EXECUTE ON FUNCTION core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION core.retire_run_turn_skips(integer) TO debateai_rls_all_accounts;",
      "GRANT EXECUTE ON FUNCTION core.skipped_turns_list_internal(integer) TO debateai_staff_security_owner;",
      "GRANT EXECUTE ON FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean) TO debateai_billing_runtime;"]);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\.|\bDROP (?!TRIGGER IF EXISTS reject_change ON core\.run_turn_skip;)/u);
    // Its ALTERs give its own table and four functions the owner of 0254's failure rows, under one reviewed line, and its door the staff
    // owner; nothing else.
    expect([...statements.matchAll(/^\s*(?:EXECUTE pg_catalog\.format\('ALTER|ALTER)\b[^\n]*/gmu)].map(([line]) => line.trim())).toEqual([
      "EXECUTE pg_catalog.format('ALTER TABLE core.run_turn_skip OWNER TO %I', v_owner);",
      "EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);",
      "ALTER FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;"]);
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    // No earlier reader of the failure rows is restated: a skipped turn never reads as a failed debate.
    expect(statements).not.toMatch(/\bcore\.run_failure\b(?!'::regclass)/u);
    for (const needle of ["SKIPPED_TURN_ROWS_OWNER_UNABLE", "SKIPPED_TURN_ROWS_CONTRACT"]) expect(statements).toContain(needle);
    const loader = await readFile(new URL("migration-forward0268.ts", DB_SOURCE), "utf8");
    expect(loader).toContain(`const PREVIOUS = "${previous.name}";`);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A skipped turn on the team's list (0268)"));
    expect(section.startsWith("## A skipped turn on the team's list (0268)")).toBe(true);
    for (const needle of ["0267", "0268_skipped_turn_rows.sql", "skipped-turn-rows-forward0268.json", "packages/db/src/migration-forward0268.ts",
      "MIGRATION_FORWARD0268_", "`STEPS`", "-- n1: expand", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql",
      "replayVerifierSql", "previous.manifestSha256", "migration.sha256", "renumber", "SKIPPED_TURN_ROWS_CONTRACT",
      "tests/integration/skipped-turn-rows-0268.test.ts"
    ]) expect(section, needle).toContain(needle);
    const flat = readme.replace(/\s+/gu, " ");
    expect(flat).toMatch(/and a skipped turn on the team's list \(0268, below\) the one hundred and fifty-sixth[.,]/u);
    if (names.at(-1) === "0268_skipped_turn_rows.sql") {
      expect(flat).toContain("(0268, below) the one hundred and fifty-sixth. A step is added");
      for (const needle of ["(after 0268: 0268, `skipped-turn-rows-forward0268.json`, and", "0131 to 0268 keep 0130's"]) expect(flat, needle).toContain(needle);
    }
  });

  it("chains a dig's last step getting another try 0196 after 0195 as a drained step that keeps 0130's verifier, declares its five amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name: a private dig's rewrite getting another try (0197) follows it.
    const at = names.indexOf("0196_dig_step_attempts.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0195_public_report_states.sql", "0196_dig_step_attempts.sql", "0197_private_dig_rewrite_attempts.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const amendments = [
      { step: "0137_public_debates.sql", field: "function_definition", functions: ["identity.guard_public_debate_record()"] },
      { step: "0138_tree_updates.sql", field: "function_definition", functions: ["identity.path_line_entries(uuid,text)"], relations: ["identity.path_update_turn"],
        columns: ["attempt"], constraints: ["path_update_turn_attempt_check", "path_update_turn_once"] },
      { step: "0139_passage_retention.sql", field: "function_definition", functions: ["identity.debate_nothing_runs(uuid)"] },
      { step: "0147_public_tree.sql", field: "function_definition", functions: ["identity.read_public_checks_passed(integer)"] },
      { step: "0149_public_report_team_month.sql", field: "function_definition", functions: ["identity.debate_nothing_runs(uuid)"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/dig-step-attempts-forward0196.json")).toString("utf8"))).toEqual({
      version: "dig-step-attempts-forward0196-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0195_public_report_states.sql", manifestSha256: sha256(await bytesOf("lineage/public-report-states-forward0195.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0196_dig_step_attempts.sql", sha256: sha256(await bytesOf("0196_dig_step_attempts.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/dig-step-attempts-forward0196.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    // The guard still reads no setting (0171's F4a).
    expect(step.sql).not.toContain("current_setting");
    const lines = step.sql.split("\n");
    expect(lines.filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A dig's last step gets another try (0196)"));
    expect(section.startsWith("## A dig's last step gets another try (0196)")).toBe(true);
    for (const needle of ["0195", "0196_dig_step_attempts.sql", "dig-step-attempts-forward0196.json", "packages/db/src/migration-forward0196.ts",
      "MIGRATION_FORWARD0196_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "renumber", "identity.dig_attempt", "identity.dig_attempt_end", "path_update_turn_once",
      "debateai_rls_all_accounts", "debateai_billing_runtime", "debateai_staff_security_owner", "tests/integration/dig-step-attempts-0196.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0198) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain("(0195, below) the eighty-fifth, and a dig's last step getting another try (0196, below) the eighty-sixth");
  });

  it("chains a private dig's rewrite getting another try 0197 after 0196 as a drained step that keeps 0130's verifier, declares its six amendments, and documents it", async () => {
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((entry) => entry.name);
    // Found by name: the report by email (0198) follows it.
    const at = names.indexOf("0197_private_dig_rewrite_attempts.sql");
    expect(names.slice(at - 1, at + 2)).toEqual(["0196_dig_step_attempts.sql", "0197_private_dig_rewrite_attempts.sql", "0198_report_mail_wish.sql"]);
    const [previous, step] = plan.forwardChain.slice(at - 1, at + 1) as [ChainStep, ChainStep];
    const amendments = [
      { step: "0134_dig_model_and_month_pause.sql", field: "function_definition",
        functions: ["identity.read_path_rewrite_turn(uuid)", "identity.path_rewrite_entry_json(identity.path_rewrite_turn)", "identity.path_rewrites_json(uuid)"],
        relations: ["identity.path_rewrite", "identity.path_rewrite_turn"], columns: ["attempt"],
        constraints: ["path_rewrite_attempt_check", "path_rewrite_one_per_attempt", "path_rewrite_turn_attempt_check", "path_rewrite_turn_pkey"] },
      { step: "0135_dig_picks.sql", field: "function_definition", functions: ["identity.read_unwritten_path_rewrites(timestamptz,integer)"] },
      { step: "0138_tree_updates.sql", field: "function_definition", functions: ["identity.path_line_entries(uuid,text)"] },
      { step: "0139_passage_retention.sql", field: "function_definition", functions: ["identity.debate_nothing_runs(uuid)"] },
      { step: "0149_public_report_team_month.sql", field: "function_definition", functions: ["identity.debate_nothing_runs(uuid)"] },
      { step: "0196_dig_step_attempts.sql", field: "function_definition",
        functions: ["identity.path_line_entries(uuid,text)", "identity.debate_nothing_runs(uuid)", "staff.read_failed_dig_steps(jsonb,text,integer,integer)",
          "staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)", "identity.read_data_export_dig_attempts(uuid,uuid)"],
        relations: ["identity.dig_attempt"], columns: ["contribution_run_id", "rewrite_run_id", "rewrite_first_attempt"],
        constraints: ["dig_attempt_contribution_fk", "dig_attempt_rewrite_fk", "dig_attempt_step_check"] }
    ];
    expect(JSON.parse((await bytesOf("lineage/private-dig-rewrite-attempts-forward0197.json")).toString("utf8"))).toEqual({
      version: "private-dig-rewrite-attempts-forward0197-v1",
      baseRecipeSha256: plan.recipeSha256,
      previous: { name: "0196_dig_step_attempts.sql", manifestSha256: sha256(await bytesOf("lineage/dig-step-attempts-forward0196.json")), verifierSha256: previous.verifierSha256 },
      migration: { name: "0197_private_dig_rewrite_attempts.sql", sha256: sha256(await bytesOf("0197_private_dig_rewrite_attempts.sql")) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: sha256(await bytesOf("lineage/verify-effective-capabilities-130.sql")) },
      amendsPostconditionsOf: amendments
    });
    expect(step.manifestSha256).toBe(sha256(await bytesOf("lineage/private-dig-rewrite-attempts-forward0197.json")));
    expect(step.previousName).toBe(previous.name);
    expect(step.previousManifestSha256).toBe(previous.manifestSha256);
    expect(step.n1).toEqual({ expand: false, drained: true, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(step.replayVerifierSql).toBeUndefined();
    expect(step.amendsPostconditionsOf).toEqual(amendments);
    const statements = step.sql.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("--")).join("\n");
    expect(statements).not.toMatch(/\bbilling\./u);
    expect(statements).not.toMatch(/\bTO\b[^;]*\bdebateai_erasure_runtime\b/u);
    expect(step.sql).not.toContain("current_setting");
    expect(step.sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.slice(readme.indexOf("## A private dig's rewrite gets another try (0197)"));
    expect(section.startsWith("## A private dig's rewrite gets another try (0197)")).toBe(true);
    for (const needle of ["0196", "0197_private_dig_rewrite_attempts.sql", "private-dig-rewrite-attempts-forward0197.json", "packages/db/src/migration-forward0197.ts",
      "MIGRATION_FORWARD0197_", "`STEPS`", "-- n1: drained", "-- n1: keeps-verifier", "-- n1: reviewed", "verify-effective-capabilities-130.sql", "replayVerifierSql",
      "previous.manifestSha256", "migration.sha256", "identity.dig_attempt", "path_rewrite_one_per_attempt", "debateai_rls_all_accounts",
      "tests/integration/private-dig-rewrite-attempts-0197.test.ts"
    ]) expect(section, needle).toContain(needle);
    // The step after it (0198) moved the list's end and the step-before pointer on; that step's own test pins them now.
    expect(readme.replace(/\s+/gu, " ")).toContain("(0196, below) the eighty-sixth, and a private dig's rewrite getting another try (0197, below) the eighty-seventh");
  });

  // The release before refuses, at its restart on a database ahead of it, an amendment recorded by a step it does not
  // know, and it checks that before the database-ahead rule. So a step that is uploaded beside the release before may
  // amend nothing. 0169 is the one earlier step that did (a grant on 0124's pointer reader) and stays as it was applied.
  it("no expand step amends an earlier step's recorded check, 0169 apart", async () => {
    const plan = await loadMigrationPlan();
    const amending = plan.forwardChain.filter((step) => step.n1.expand && (step.amendsPostconditionsOf ?? []).length > 0).map((step) => step.name);
    expect(amending).toEqual(["0169_piece_settings_version.sql"]);
  });

  it("refuses a changed 0111, 0113, 0114, 0117, 0118, 0119, 0120, 0121, 0122, 0123, 0124, 0126, 0128 or 0178, a manifest bound to the wrong previous step, and an undeclared file, before any database", async () => {
    const root = await mkdtemp(join(tmpdir(), "forward-chain-111-"));
    try {
      await mkdir(join(root, "packages/db/src"), { recursive: true });
      for (const name of (await readdir(DB_SOURCE)).filter((entry) => /^migration-.*\.ts$/u.test(entry))) {
        await cp(new URL(name, DB_SOURCE), join(root, "packages/db/src", name));
      }
      await cp(MIGRATIONS, join(root, "migrations"), { recursive: true });
      const script = join(root, "probe.mts");
      await writeFile(script, "import {loadMigrationPlan} from './packages/db/src/migration-lineage.ts'; await loadMigrationPlan();");
      const run = () => promisify(execFile)(process.execPath, ["--import", "tsx", script], { cwd: process.cwd(), timeout: 30_000, maxBuffer: 100_000 });
      const refusal = async (path: string, change: (text: string) => string, code: string): Promise<void> => {
        const file = join(root, "migrations", path);
        const original = await readFile(file, "utf8");
        await writeFile(file, change(original));
        try {
          await expect(run(), path).rejects.toMatchObject({ stderr: expect.stringContaining(code) });
        } finally {
          await writeFile(file, original);
        }
      };
      await run();
      // 0111's bytes changed by one character.
      await refusal("0111_billing_netopia.sql", (text) => text.replace("NETOPIA", "NETOPIa"), "MIGRATION_FORWARD111_SOURCE_DIGEST");
      await refusal("lineage/verify-effective-capabilities-111.sql", (text) => `${text} `, "MIGRATION_FORWARD111_VERIFIER_DIGEST");
      await refusal("lineage/billing-netopia-forward111.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.manifestSha256 = "0".repeat(64);
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD111_MANIFEST");
      // A manifest bound to the wrong previous step: 0108 (where 0109 was anchored before F10), with 0108's digest.
      const forward108Digest = sha256(await bytesOf("lineage/auth-dev-preview-20261006-forward108.json"));
      await refusal("lineage/billing-netopia-forward111.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0108_preview_recovery_verified_bindings.sql";
        manifest.previous.manifestSha256 = forward108Digest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD111_MANIFEST");
      // The same refusal when 0110's own manifest changes under 0111 (its bytes are what 0111 is bound to).
      await refusal("lineage/auth-dev-preview-20261006-forward110.json", (text) => `${text}\n`, "MIGRATION_FORWARD111_MANIFEST");
      // Part C's 0113 changed by one character, and its manifest bound to 0111 (where it was built) instead of 0112.
      await refusal("0113_billing_price_currencies.sql", (text) => text.replace("RON", "RoN"), "MIGRATION_FORWARD0113_SOURCE_DIGEST");
      const forward111Digest = sha256(await bytesOf("lineage/billing-netopia-forward111.json"));
      await refusal("lineage/billing-price-currencies-forward0113.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0111_billing_netopia.sql";
        manifest.previous.manifestSha256 = forward111Digest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0113_MANIFEST");
      // The same refusal when 0112's own manifest changes under 0113 (its bytes are what 0113 is bound to).
      await refusal("lineage/auth-db-batch-forward.json", (text) => `${text}\n`, "MIGRATION_FORWARD0113_MANIFEST");
      // Role rotation's 0114 changed by one character, and its manifest bound to 0112 instead of 0113.
      await refusal("0114_role_rotation.sql", (text) => text.replace("LEAST_SHARE_SEEDED_TIE_V1", "LEAST_SHARE_SEEDED_TIE_V2"),
        "MIGRATION_FORWARD0114_SOURCE_DIGEST");
      const batchDigest = sha256(await bytesOf("lineage/auth-db-batch-forward.json"));
      await refusal("lineage/role-rotation-forward0114.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0112_auth_db_batch.sql";
        manifest.previous.manifestSha256 = batchDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0114_MANIFEST");
      // The same refusal when 0113's own manifest changes under 0114 (its bytes are what 0114 is bound to).
      await refusal("lineage/billing-price-currencies-forward0113.json", (text) => `${text}\n`, "MIGRATION_FORWARD0114_MANIFEST");
      // The debate shape's map 0117 changed by one character, and its manifest bound to 0115 instead of 0116.
      await refusal("0117_debate_shape_map.sql", (text) => text.replace("MAP_GUARD_CONTRACT_INCOMPLETE", "MAP_GUARD_CONTRACT_INCOMPLETe"),
        "MIGRATION_FORWARD0117_SOURCE_DIGEST");
      const exportDigest = sha256(await bytesOf("lineage/data-export-forward115.json"));
      await refusal("lineage/debate-shape-map-forward0117.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0115_data_export.sql";
        manifest.previous.manifestSha256 = exportDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0117_MANIFEST");
      // The same refusal when 0116's own manifest changes under 0117 (its bytes are what 0117 is bound to): 0116's own
      // loader reads its manifest by content, so a trailing line break leaves 0116 valid and refuses 0117 alone.
      await refusal("lineage/mail-locale-forward0116.json", (text) => `${text}\n`, "MIGRATION_FORWARD0117_MANIFEST");
      // The language check's site cost 0118 changed by one character, and its manifest bound to 0116 instead of 0117.
      await refusal("0118_language_check_spend.sql", (text) => text.replace("LANGUAGE_CHECK_SPEND_GUARD_CONTRACT_INVALID", "LANGUAGE_CHECK_SPEND_GUARD_CONTRACT_INVALId"),
        "MIGRATION_FORWARD0118_SOURCE_DIGEST");
      const mailLocaleDigest = sha256(await bytesOf("lineage/mail-locale-forward0116.json"));
      await refusal("lineage/language-check-spend-forward0118.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0116_mail_locale.sql";
        manifest.previous.manifestSha256 = mailLocaleDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0118_MANIFEST");
      // The same refusal when 0117's own manifest changes under 0118 (its bytes are what 0118 is bound to): 0117's own
      // loader reads its manifest by content, so a trailing line break leaves 0117 valid and refuses 0118 alone.
      await refusal("lineage/debate-shape-map-forward0117.json", (text) => `${text}\n`, "MIGRATION_FORWARD0118_MANIFEST");
      // The reclaim resume 0119 changed by one character, and its manifest bound to 0117 instead of 0118.
      await refusal("0119_reclaim_resume.sql", (text) => text.replace("NODE_RETIRE_ONE_WAY", "NODE_RETIRE_ONE_WAy"),
        "MIGRATION_FORWARD0119_SOURCE_DIGEST");
      const mapDigest = sha256(await bytesOf("lineage/debate-shape-map-forward0117.json"));
      await refusal("lineage/reclaim-resume-forward0119.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0117_debate_shape_map.sql";
        manifest.previous.manifestSha256 = mapDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0119_MANIFEST");
      // The same refusal when 0118's own manifest changes under 0119: 0118 stays valid, 0119 alone refuses.
      await refusal("lineage/language-check-spend-forward0118.json", (text) => `${text}\n`, "MIGRATION_FORWARD0119_MANIFEST");
      // The reply measures 0120 changed by one character, and its manifest bound to 0118 instead of 0119.
      await refusal("0120_reply_measures.sql", (text) => text.replace("reply_form text", "reply_form varchar"), "MIGRATION_FORWARD0120_SOURCE_DIGEST");
      const languageDigest = sha256(await bytesOf("lineage/language-check-spend-forward0118.json"));
      await refusal("lineage/reply-measures-forward0120.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0118_language_check_spend.sql";
        manifest.previous.manifestSha256 = languageDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0120_MANIFEST");
      // The same refusal when 0119's own manifest changes under 0120: 0119 stays valid, 0120 alone refuses.
      await refusal("lineage/reclaim-resume-forward0119.json", (text) => `${text}\n`, "MIGRATION_FORWARD0120_MANIFEST");
      // The engine verdict 0121 changed by one character, and its manifest bound to 0119 instead of 0120.
      await refusal("0121_engine_verdict.sql", (text) => text.replace("ENGINE_VERDICT_GUARD_CONTRACT_INCOMPLETE", "ENGINE_VERDICT_GUARD_CONTRACT_INCOMPLETe"),
        "MIGRATION_FORWARD0121_SOURCE_DIGEST");
      const reclaimDigest = sha256(await bytesOf("lineage/reclaim-resume-forward0119.json"));
      await refusal("lineage/engine-verdict-forward0121.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0119_reclaim_resume.sql";
        manifest.previous.manifestSha256 = reclaimDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0121_MANIFEST");
      // The same refusal when 0120's own manifest changes under 0121: 0120 stays valid, 0121 alone refuses.
      await refusal("lineage/reply-measures-forward0120.json", (text) => `${text}\n`, "MIGRATION_FORWARD0121_MANIFEST");
      // The engine's map answer step 0122 changed by one character, and its manifest bound to 0120 instead of 0121.
      await refusal("0122_engine_map_check.sql", (text) => text.replace("ENGINE_MAP_CHECK_GUARD_CONTRACT_INCOMPLETE", "ENGINE_MAP_CHECK_GUARD_CONTRACT_INCOMPLETe"),
        "MIGRATION_FORWARD0122_SOURCE_DIGEST");
      const replyDigest = sha256(await bytesOf("lineage/reply-measures-forward0120.json"));
      await refusal("lineage/engine-map-check-forward0122.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0120_reply_measures.sql";
        manifest.previous.manifestSha256 = replyDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0122_MANIFEST");
      // The same refusal when 0121's own manifest changes under 0122: 0121 stays valid, 0122 alone refuses.
      await refusal("lineage/engine-verdict-forward0121.json", (text) => `${text}\n`, "MIGRATION_FORWARD0122_MANIFEST");
      // The side-by-side releases 0123 changed by one character, and its manifest bound to 0121 instead of 0122.
      await refusal("0123_side_by_side_releases.sql", (text) => text.replace("SIDE_BY_SIDE_RELEASE_STAMP_CONTRACT_INCOMPLETE", "SIDE_BY_SIDE_RELEASE_STAMP_CONTRACT_INCOMPLETe"),
        "MIGRATION_FORWARD0123_SOURCE_DIGEST");
      const verdictDigest = sha256(await bytesOf("lineage/engine-verdict-forward0121.json"));
      await refusal("lineage/side-by-side-releases-forward0123.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0121_engine_verdict.sql";
        manifest.previous.manifestSha256 = verdictDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0123_MANIFEST");
      // The same refusal when 0122's own manifest changes under 0123: 0122 stays valid, 0123 alone refuses.
      await refusal("lineage/engine-map-check-forward0122.json", (text) => `${text}\n`, "MIGRATION_FORWARD0123_MANIFEST");
      // The settings activation 0124 changed by one character, and its manifest bound to 0122 instead of 0123.
      await refusal("0124_settings_activation.sql", (text) => text.replace("SETTINGS_ACTIVATION_GUARD_CONTRACT_INCOMPLETE", "SETTINGS_ACTIVATION_GUARD_CONTRACT_INCOMPLETe"),
        "MIGRATION_FORWARD0124_SOURCE_DIGEST");
      const mapCheckDigest = sha256(await bytesOf("lineage/engine-map-check-forward0122.json"));
      await refusal("lineage/settings-activation-forward0124.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0122_engine_map_check.sql";
        manifest.previous.manifestSha256 = mapCheckDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0124_MANIFEST");
      // The same refusal when 0123's own manifest changes under 0124: 0123 stays valid, 0124 alone refuses.
      await refusal("lineage/side-by-side-releases-forward0123.json", (text) => `${text}\n`, "MIGRATION_FORWARD0124_MANIFEST");
      // The security fixes 0178 changed by one character, its manifest bound to 0175 instead of 0177, and its sections out
      // of step with the loader's list (the SQL re-digested in its manifest, so only the section check refuses).
      await refusal("0178_security_fixes_run3.sql", (text) => text.replace("mfa_recovery_start_bounded", "mfa_recovery_start_boundeD"),
        "MIGRATION_FORWARD0178_SOURCE_DIGEST");
      const aiReadVerdictDigest = sha256(await bytesOf("lineage/statement-ai-read-verdict-forward0175.json"));
      await refusal("lineage/security-fixes-run3-forward0178.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0175_statement_ai_read_verdict.sql";
        manifest.previous.manifestSha256 = aiReadVerdictDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0178_MANIFEST");
      // The same refusal when 0177's own manifest changes under 0178: 0177 reads its manifest by content and stays valid, 0178 alone refuses.
      await refusal("lineage/erased-owner-unlinked-forward0177.json", (text) => `${text}\n`, "MIGRATION_FORWARD0178_MANIFEST");
      {
        const sqlPath = join(root, "migrations/0178_security_fixes_run3.sql");
        const manifestPath = join(root, "migrations/lineage/security-fixes-run3-forward0178.json");
        const [originalSql, originalManifest] = [await readFile(sqlPath, "utf8"), await readFile(manifestPath, "utf8")];
        const changed = `${originalSql}\n-- ==== [NV-99] a section the loader does not list ====\n`;
        const manifest = JSON.parse(originalManifest);
        manifest.migration.sha256 = sha256(changed);
        try {
          await writeFile(sqlPath, changed);
          await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
          await expect(run()).rejects.toMatchObject({ stderr: expect.stringContaining("MIGRATION_FORWARD0178_SECTIONS") });
        } finally {
          await writeFile(sqlPath, originalSql);
          await writeFile(manifestPath, originalManifest);
        }
      }
      // Side-by-side §5 (A6 review): 0123 without its `-- n1: keeps-verifier` line, its manifest re-digested so 0123's own
      // loader accepts the bytes: the header now says the verifier changes while the manifest names the one before, so
      // the chain refuses the disagreement (an older release trusts keeps-verifier when it accepts a database ahead).
      {
        const sqlPath = join(root, "migrations/0123_side_by_side_releases.sql");
        const manifestPath = join(root, "migrations/lineage/side-by-side-releases-forward0123.json");
        const [originalSql, originalManifest] = [await readFile(sqlPath, "utf8"), await readFile(manifestPath, "utf8")];
        const changed = originalSql.replace("-- n1: keeps-verifier\n", "");
        expect(changed).not.toBe(originalSql);
        const manifest = JSON.parse(originalManifest);
        manifest.migration.sha256 = sha256(changed);
        try {
          await writeFile(sqlPath, changed);
          await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
          await expect(run()).rejects.toMatchObject({ stderr: expect.stringContaining("MIGRATION_FORWARD_CHAIN_N1_KEEPS_VERIFIER 0123_side_by_side_releases.sql") });
        } finally {
          await writeFile(sqlPath, originalSql);
          await writeFile(manifestPath, originalManifest);
        }
      }
      // The synthesis check 0126 changed by one character, and its manifest bound to 0123 instead of 0125.
      await refusal("0126_synthesis_check.sql", (text) => `${text} `, "MIGRATION_FORWARD0126_SOURCE_DIGEST");
      const releasesDigest = sha256(await bytesOf("lineage/side-by-side-releases-forward0123.json"));
      await refusal("lineage/synthesis-check-forward0126.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0123_side_by_side_releases.sql";
        manifest.previous.manifestSha256 = releasesDigest;
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0126_MANIFEST");
      // The same refusal when 0125's own manifest changes under 0126: 0125 stays valid, 0126 alone refuses.
      await refusal("lineage/italy-specific-approval-forward0125.json", (text) => `${text}\n`, "MIGRATION_FORWARD0126_MANIFEST");
      // The threat reports 0128 changed by one character, its manifest bound to 0126 instead of 0127, and 0127's manifest
      // changed under it.
      await refusal("0128_threat_reports.sql", (text) => `${text} `, "MIGRATION_FORWARD0128_SOURCE_DIGEST");
      await refusal("lineage/threat-reports-forward0128.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.previous.name = "0126_synthesis_check.sql";
        return `${JSON.stringify(manifest, null, 2)}\n`;
      }, "MIGRATION_FORWARD0128_MANIFEST");
      await refusal("lineage/publication-review-forward0127.json", (text) => `${text}\n`, "MIGRATION_FORWARD0128_MANIFEST");
      const extra = join(root, "migrations/0199_unbound_step.sql");
      await writeFile(extra, "SELECT 1;\n");
      await expect(run()).rejects.toMatchObject({ stderr: expect.stringContaining("MIGRATION_LINEAGE_REFUSED SOURCE_INVENTORY") });
      await rm(extra);
      await run();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);
  it("chains the threat reports 0128 after 0127 with 0127's manifest and effective verifier", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0128");
    const previous = atStep(plan.forwardChain, "0127");
    const manifest = JSON.parse((await bytesOf("lineage/threat-reports-forward0128.json")).toString("utf8"));
    expect(step?.name).toBe("0128_threat_reports.sql");
    expect(previous?.name).toBe("0127_publication_review.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/publication-review-forward0127.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(step?.replayVerifierSql).toBeUndefined();
  });

  it("documents the threat reports 0128 as the eighteenth chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## The threat reports (0128)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0127", "0128_threat_reports.sql", "threat-reports-forward0128.json",
      "verify-effective-capabilities-111.sql", "packages/db/src/migration-forward0128.ts",
      "replayVerifierSql", "staff.threat_report", "MIGRATION_FORWARD0128_", "`STEPS`", "renumber"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the publication review (0127, below) the seventeenth, the threat reports (0128, below) the eighteenth");
  });

  it("chains support deletion 0129 after 0128 and records its source digest", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0129");
    const previous = atStep(plan.forwardChain, "0128");
    const manifest = JSON.parse((await bytesOf("lineage/support-answer-scope-forward0129.json")).toString("utf8"));
    expect(step?.name).toBe("0129_support_answer_scope.sql");
    expect(previous?.name).toBe("0128_threat_reports.sql");
    expect(manifest.previous).toEqual({ name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/threat-reports-forward0128.json")),
      verifierSha256: previous?.verifierSha256 });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0129_support_answer_scope.sql")));
    expect(step?.replayVerifierSql).toBeUndefined();
  });

  it("chains the daily outbound mail limit 0170 after 0169 with 0169's manifest and effective verifier", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0170");
    const previous = atStep(plan.forwardChain, "0169");
    const manifest = JSON.parse((await bytesOf("lineage/outbound-mail-limit-forward0170.json")).toString("utf8"));
    expect(step?.name).toBe("0170_outbound_mail_limit.sql");
    expect(previous?.name).toBe("0169_piece_settings_version.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/piece-settings-version-forward0169.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0170_outbound_mail_limit.sql")));
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: true, drained: false, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
  });

  it("documents the daily outbound mail limit 0170 as the sixtieth chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## The daily outbound mail limit (0170)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0169", "0170_outbound_mail_limit.sql", "outbound-mail-limit-forward0170.json",
      "verify-effective-capabilities-130.sql", "packages/db/src/migration-forward0170.ts", "`STEPS`", "#234", "still owed"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the runner reading which settings are switched on (0169, below) the fifty-ninth, the daily outbound mail limit (0170, below) the sixtieth");
  });

  it("chains the moderation notice fixes 0172 after 0171 with 0171's manifest and effective verifier (0173 comes after it), drained, declaring 0151's CHECK and 0157's queue", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0172");
    const previous = atStep(plan.forwardChain, "0171");
    const manifest = JSON.parse((await bytesOf("lineage/moderation-notice-fixes-forward0172.json")).toString("utf8"));
    expect(step?.name).toBe("0172_moderation_notice_fixes.sql");
    expect(previous?.name).toBe("0171_security_review_hardening.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/security-review-hardening-forward0171.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0172_moderation_notice_fixes.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf).toEqual(manifest.amendsPostconditionsOf);
    expect(step?.amendsPostconditionsOf?.map(({ step: amended }) => amended)).toEqual(["0151_public_flag.sql", "0157_moderation_statements.sql"]);
  });

  it("documents the moderation notice fixes 0172 as the sixty-second chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## The moderation notice fixes (0172)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0171", "0172_moderation_notice_fixes.sql", "moderation-notice-fixes-forward0172.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0172.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "M5", "public_flag_notice_kind_check"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the security review's fixes in the database (0171, below) the sixty-first, the moderation notice fixes (0172, below) the sixty-second");
  });

  it("chains the settle on a closed report 0173 after 0172 with 0172's manifest and effective verifier, drained, declaring 0151's settle", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0173");
    const previous = atStep(plan.forwardChain, "0172");
    const manifest = JSON.parse((await bytesOf("lineage/settle-dismissed-flag-forward0173.json")).toString("utf8"));
    expect(step?.name).toBe("0173_settle_dismissed_flag.sql");
    expect(previous?.name).toBe("0172_moderation_notice_fixes.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/moderation-notice-fixes-forward0172.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0173_settle_dismissed_flag.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf).toEqual(manifest.amendsPostconditionsOf);
    expect(step?.amendsPostconditionsOf).toEqual([
      { step: "0151_public_flag.sql", functions: ["identity.settle_public_flag(uuid,text,text,text,text,integer,integer,numeric)"], field: "function_definition" }]);
  });

  it("documents the settle on a closed report 0173 as the sixty-third chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## The check's answer on a report a person already closed (0173)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0172", "0173_settle_dismissed_flag.sql", "settle-dismissed-flag-forward0173.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0173.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "identity.settle_public_flag", "PUBLIC_FLAG_WAITING"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the moderation notice fixes (0172, below) the sixty-second, the check's answer on a report a person already closed (0173, below) the sixty-third");
  });

  it("chains 0150's ungrounded door closed (0174) after 0173 with 0173's manifest and effective verifier, drained, declaring 0150's grant", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0174");
    const previous = atStep(plan.forwardChain, "0173");
    const manifest = JSON.parse((await bytesOf("lineage/public-review-ungrounded-door-forward0174.json")).toString("utf8"));
    expect(step?.name).toBe("0174_public_review_ungrounded_door.sql");
    expect(previous?.name).toBe("0173_settle_dismissed_flag.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/settle-dismissed-flag-forward0173.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0174_public_review_ungrounded_door.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf).toEqual(manifest.amendsPostconditionsOf);
    expect(step?.amendsPostconditionsOf).toEqual([{ step: "0150_public_review.sql", functions: ["staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)"],
      revokes: ["EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb) FROM debateai_runtime"], field: "function_acl_revoked" }]);
  });

  it("documents 0150's ungrounded door closed (0174) as the sixty-fourth chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## 0150's staff review door without a ground (0174)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0173", "0174_public_review_ungrounded_door.sql", "public-review-ungrounded-door-forward0174.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0174.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "`function_acl_revoked`", "privilegeRevocations"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toContain("the check's answer on a report a person already closed (0173, below) the sixty-third, 0150's staff review door without a ground closed to the runtime (0174, below) the sixty-fourth");
  });

  it("chains the statement's AI line (0175) after 0174 with 0174's manifest and effective verifier, drained, declaring 0157's statement ground", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0175");
    const previous = atStep(plan.forwardChain, "0174");
    const manifest = JSON.parse((await bytesOf("lineage/statement-ai-read-verdict-forward0175.json")).toString("utf8"));
    expect(step?.name).toBe("0175_statement_ai_read_verdict.sql");
    expect(previous?.name).toBe("0174_public_review_ungrounded_door.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/public-review-ungrounded-door-forward0174.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0175_statement_ai_read_verdict.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf).toEqual(manifest.amendsPostconditionsOf);
    expect(step?.amendsPostconditionsOf).toEqual([
      { step: "0157_moderation_statements.sql", functions: ["identity.moderation_statement_ground(uuid)"], field: "function_definition" }]);
  });

  it("documents the statement's AI line (0175) as the sixty-fifth chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## The statement to a debate's author says an AI read the report first only for a verdict (0175)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0174", "0175_statement_ai_read_verdict.sql", "statement-ai-read-verdict-forward0175.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0175.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "identity.moderation_statement_ground(uuid)", "`UNAVAILABLE`"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toMatch(listedAfter("0150's staff review door without a ground closed to the runtime (0174, below) the sixty-fourth",
      "the statement to a debate's author saying an AI read the report first only for a verdict (0175, below) the sixty-fifth"));
  });

  it("chains the final outcome of a review (0176) after 0175 with 0175's manifest and effective verifier, drained, declaring 0157's queue, reader and kind CHECK", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0176");
    const previous = atStep(plan.forwardChain, "0175");
    const manifest = JSON.parse((await bytesOf("lineage/moderation-final-outcome-forward0176.json")).toString("utf8"));
    expect(step?.name).toBe("0176_moderation_final_outcome.sql");
    expect(previous?.name).toBe("0175_statement_ai_read_verdict.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/statement-ai-read-verdict-forward0175.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0176_moderation_final_outcome.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(step?.amendsPostconditionsOf).toEqual(manifest.amendsPostconditionsOf);
    expect(step?.amendsPostconditionsOf).toEqual([{ step: "0157_moderation_statements.sql",
      functions: ["identity.queue_moderation_statements()", "identity.read_own_moderation_statements(uuid)"], field: "function_definition",
      relations: ["identity.moderation_statement"], constraints: ["moderation_statement_kind_check"] }]);
  });

  it("documents everyone told \"until the review ends\" hearing how it ended (0176) as the sixty-sixth chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## Everyone told \"until the review ends\" hears how it ended (0176)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0175", "0176_moderation_final_outcome.sql", "moderation-final-outcome-forward0176.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0176.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "`function_definition`", "`moderation_statement_kind_check`"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toMatch(listedAfter("the statement to a debate's author saying an AI read the report first only for a verdict (0175, below) the sixty-fifth",
      "everyone told \"until the review ends\" hearing how it ended (0176, below) the sixty-sixth"));
  });

  it("chains an erased account's owner reference leaving its debates (0177) after 0176 with 0176's manifest and effective verifier, drained, amending no step", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0177");
    const previous = atStep(plan.forwardChain, "0176");
    const manifest = JSON.parse((await bytesOf("lineage/erased-owner-unlinked-forward0177.json")).toString("utf8"));
    expect(step?.name).toBe("0177_erased_owner_unlinked.sql");
    expect(previous?.name).toBe("0176_moderation_final_outcome.sql");
    expect(manifest.previous).toEqual({
      name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/moderation-final-outcome-forward0176.json")),
      verifierSha256: previous?.verifierSha256
    });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0177_erased_owner_unlinked.sql")));
    expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
    expect(step?.verifierSha256).toBe(previous?.verifierSha256);
    expect(step?.n1).toMatchObject({ expand: false, drained: true, keepsVerifier: true });
    expect(step?.replayVerifierSql).toBeUndefined();
    expect(manifest.amendsPostconditionsOf).toEqual([]);
    expect(step?.amendsPostconditionsOf).toEqual([]);
  });

  it("documents an erased account's owner reference leaving its debates (0177) as the sixty-seventh chain step", async () => {
    const readme = (await bytesOf("lineage/README.md")).toString("utf8");
    const section = readme.split("## An erased account's owner reference leaves its debates (0177)")[1]?.split("\n## ")[0] ?? "";
    for (const needle of ["0176", "0177_erased_owner_unlinked.sql", "erased-owner-unlinked-forward0177.json", "verify-effective-capabilities-130.sql",
      "packages/db/src/migration-forward0177.ts", "`STEPS`", "`-- n1: drained`", "`-- n1: keeps-verifier`", "`identity.unlink_erased_owner_runs()`",
      "`core.reject_mutation_except_erased_owner()`", "`billing.run_charge_scope`", "tests/integration/erased-owner-unlinked-0177.test.ts"])
      expect(section, needle).toContain(needle);
    expect(readme.replace(/\s+/gu, " ")).toMatch(listedAfter("everyone told \"until the review ends\" hearing how it ended (0176, below) the sixty-sixth",
      "an erased account's owner reference leaving its debates (0177, below) the sixty-seventh"));
  });

  it("chains the V4 account memory 0131 after row-level security 0130 with 0130's manifest and effective verifier", async () => {
    const plan = await loadMigrationPlan();
    const step = atStep(plan.forwardChain, "0131");
    const previous = atStep(plan.forwardChain, "0130");
    const manifest = JSON.parse((await bytesOf("lineage/v4-account-memory-forward0131.json")).toString("utf8"));
    expect(step?.name).toBe("0131_v4_account_memory.sql");
    expect(previous?.name).toBe("0130_row_level_security.sql");
    expect(manifest.previous).toEqual({ name: previous?.name,
      manifestSha256: sha256(await bytesOf("lineage/row-level-security-forward0130.json")),
      verifierSha256: previous?.verifierSha256 });
    expect(manifest.migration.sha256).toBe(sha256(await bytesOf("0131_v4_account_memory.sql")));
    expect(step?.replayVerifierSql).toBeUndefined();
  });

  it("chains the web evidence store 0132 after 0131, the investigations 0133, the dig model 0134, the dig picks 0135, the investigation reports 0136, the public debates 0137, the tree updates 0138, the passage retention 0139, the funded spend kinds 0140, the path suggestions 0141 and the team's one limit 0142 last, each keeping 0130's effective verifier", async () => {
    const plan = await loadMigrationPlan();
    const [account, web, investigations, digModel, digPicks, reports, publicDebates, treeUpdates, passages, spendKinds, suggestions, team, handover, askClarifyCharge, researched, teamAllowances, publicTree, erasureKeepsPublic, publicReportTeamMonth, publicReview, publicFlag, reportExport, digTreeSettled, regionWiden, ownerAnswerWrites, moderationNotice, moderationStatements, preStartCharge, startPaths, pathResults, pathProgress, savedQuestions, carryOnDigs, pathAdded, preStartRelease, mainAnswerTimes, publicReportOwnCarrier, setAsideContinue, pieceSettingsVersion, outboundMail, securityReview] =
      plan.forwardChain.slice(stepIndex("0131"), stepIndex("0171") + 1);
    expect([account?.name, web?.name, investigations?.name, digModel?.name, digPicks?.name, reports?.name, publicDebates?.name,
      treeUpdates?.name, passages?.name, spendKinds?.name, suggestions?.name, team?.name, handover?.name, askClarifyCharge?.name, researched?.name, teamAllowances?.name, publicTree?.name, erasureKeepsPublic?.name, publicReportTeamMonth?.name, publicReview?.name, publicFlag?.name, reportExport?.name, digTreeSettled?.name, regionWiden?.name, ownerAnswerWrites?.name, moderationNotice?.name, moderationStatements?.name, preStartCharge?.name, startPaths?.name, pathResults?.name, pathProgress?.name, savedQuestions?.name, carryOnDigs?.name, pathAdded?.name, preStartRelease?.name, mainAnswerTimes?.name, publicReportOwnCarrier?.name, setAsideContinue?.name, pieceSettingsVersion?.name, outboundMail?.name, securityReview?.name])
      .toEqual(["0131_v4_account_memory.sql", "0132_web_evidence.sql", "0133_investigations.sql", "0134_dig_model_and_month_pause.sql",
        "0135_dig_picks.sql", "0136_investigation_reports.sql", "0137_public_debates.sql", "0138_tree_updates.sql",
        "0139_passage_retention.sql", "0140_internal_spend_kinds.sql", "0141_path_suggestions.sql", "0142_team_limit.sql", "0143_run_handover.sql", "0144_ask_clarify_charge.sql", "0145_web_researched_unsettled.sql", "0146_team_allowances.sql", "0147_public_tree.sql", "0148_erasure_keeps_public.sql", "0149_public_report_team_month.sql", "0150_public_review.sql", "0151_public_flag.sql", "0152_report_export_and_check_usage.sql", "0153_dig_tree_settled.sql", "0154_region_iceland_liechtenstein.sql", "0155_owner_answer_writes.sql", "0156_moderation_notice.sql", "0157_moderation_statements.sql", "0158_pre_start_charge.sql", "0159_start_paths.sql", "0160_path_results.sql", "0161_path_progress.sql", "0162_saved_questions.sql", "0163_carry_on_session_free_digs.sql", "0164_main_answer_path_added.sql", "0165_pre_start_release.sql", "0166_main_answer_times.sql", "0167_public_report_own_carrier.sql", "0168_set_aside_continue.sql", "0169_piece_settings_version.sql", "0170_outbound_mail_limit.sql", "0171_security_review_hardening.sql"]);
    for (const [step, previous, manifestPath, previousManifestPath] of [
      [web, account, "lineage/web-evidence-forward0132.json", "lineage/v4-account-memory-forward0131.json"],
      [investigations, web, "lineage/investigations-forward0133.json", "lineage/web-evidence-forward0132.json"],
      [digModel, investigations, "lineage/dig-model-forward0134.json", "lineage/investigations-forward0133.json"],
      [digPicks, digModel, "lineage/dig-picks-forward0135.json", "lineage/dig-model-forward0134.json"],
      [reports, digPicks, "lineage/investigation-reports-forward0136.json", "lineage/dig-picks-forward0135.json"],
      [publicDebates, reports, "lineage/public-debates-forward0137.json", "lineage/investigation-reports-forward0136.json"],
      [treeUpdates, publicDebates, "lineage/tree-updates-forward0138.json", "lineage/public-debates-forward0137.json"],
      [passages, treeUpdates, "lineage/passage-retention-forward0139.json", "lineage/tree-updates-forward0138.json"],
      [spendKinds, passages, "lineage/internal-spend-kinds-forward0140.json", "lineage/passage-retention-forward0139.json"],
      [suggestions, spendKinds, "lineage/path-suggestions-forward0141.json", "lineage/internal-spend-kinds-forward0140.json"],
      [team, suggestions, "lineage/team-limit-forward0142.json", "lineage/path-suggestions-forward0141.json"],
      [handover, team, "lineage/run-handover-forward0143.json", "lineage/team-limit-forward0142.json"],
      [askClarifyCharge, handover, "lineage/ask-clarify-charge-forward0144.json", "lineage/run-handover-forward0143.json"],
      [researched, askClarifyCharge, "lineage/web-researched-unsettled-forward0145.json", "lineage/ask-clarify-charge-forward0144.json"],
      [teamAllowances, researched, "lineage/team-allowances-forward0146.json", "lineage/web-researched-unsettled-forward0145.json"],
      [publicTree, teamAllowances, "lineage/public-tree-forward0147.json", "lineage/team-allowances-forward0146.json"],
      [erasureKeepsPublic, publicTree, "lineage/erasure-keeps-public-forward0148.json", "lineage/public-tree-forward0147.json"],
      [publicReportTeamMonth, erasureKeepsPublic, "lineage/public-report-team-month-forward0149.json", "lineage/erasure-keeps-public-forward0148.json"],
      [publicReview, publicReportTeamMonth, "lineage/public-review-forward0150.json", "lineage/public-report-team-month-forward0149.json"],
      [publicFlag, publicReview, "lineage/public-flag-forward0151.json", "lineage/public-review-forward0150.json"],
      [reportExport, publicFlag, "lineage/report-export-forward0152.json", "lineage/public-flag-forward0151.json"],
      [digTreeSettled, reportExport, "lineage/dig-tree-settled-forward0153.json", "lineage/report-export-forward0152.json"],
      [regionWiden, digTreeSettled, "lineage/region-iceland-liechtenstein-forward0154.json", "lineage/dig-tree-settled-forward0153.json"],
      [ownerAnswerWrites, regionWiden, "lineage/owner-answer-writes-forward0155.json", "lineage/region-iceland-liechtenstein-forward0154.json"],
      [moderationNotice, ownerAnswerWrites, "lineage/moderation-notice-forward0156.json", "lineage/owner-answer-writes-forward0155.json"],
      [moderationStatements, moderationNotice, "lineage/moderation-statement-forward0157.json", "lineage/moderation-notice-forward0156.json"],
      [preStartCharge, moderationStatements, "lineage/pre-start-charge-forward0158.json", "lineage/moderation-statement-forward0157.json"],
      [startPaths, preStartCharge, "lineage/start-paths-forward0159.json", "lineage/pre-start-charge-forward0158.json"],
      [pathResults, startPaths, "lineage/path-results-forward0160.json", "lineage/start-paths-forward0159.json"],
      [pathProgress, pathResults, "lineage/path-progress-forward0161.json", "lineage/path-results-forward0160.json"],
      [savedQuestions, pathProgress, "lineage/saved-questions-forward0162.json", "lineage/path-progress-forward0161.json"],
      [carryOnDigs, savedQuestions, "lineage/carry-on-forward0163.json", "lineage/saved-questions-forward0162.json"],
      [pathAdded, carryOnDigs, "lineage/main-answer-path-added-forward0164.json", "lineage/carry-on-forward0163.json"],
      [preStartRelease, pathAdded, "lineage/pre-start-release-forward0165.json", "lineage/main-answer-path-added-forward0164.json"],
      [mainAnswerTimes, preStartRelease, "lineage/main-answer-times-forward0166.json", "lineage/pre-start-release-forward0165.json"],
      [publicReportOwnCarrier, mainAnswerTimes, "lineage/public-report-own-carrier-forward0167.json", "lineage/main-answer-times-forward0166.json"],
      [setAsideContinue, publicReportOwnCarrier, "lineage/set-aside-continue-forward0168.json", "lineage/public-report-own-carrier-forward0167.json"],
      [pieceSettingsVersion, setAsideContinue, "lineage/piece-settings-version-forward0169.json", "lineage/set-aside-continue-forward0168.json"],
      [outboundMail, pieceSettingsVersion, "lineage/outbound-mail-limit-forward0170.json", "lineage/piece-settings-version-forward0169.json"],
      [securityReview, outboundMail, "lineage/security-review-hardening-forward0171.json", "lineage/outbound-mail-limit-forward0170.json"]
    ] as const) {
      const manifest = JSON.parse((await bytesOf(manifestPath)).toString("utf8"));
      expect(manifest.previous).toEqual({ name: previous?.name, manifestSha256: sha256(await bytesOf(previousManifestPath)),
        verifierSha256: previous?.verifierSha256 });
      expect(manifest.migration.sha256).toBe(sha256(await bytesOf(step!.name)));
      expect(step?.verifierPath).toBe("lineage/verify-effective-capabilities-130.sql");
      expect(step?.replayVerifierSql).toBeUndefined();
    }
  });

  it("keeps loadMigrationPlan's import closure self-contained: node built-ins and ./migration-*.js only (A6 ruling B)", async () => {
    // The plan is loaded by standalone probes (the temporary copies above, which hold only packages/db/src/migration-*.ts)
    // and by the preview's superuser JIT creator (deploy/preview-lifecycle/v1/jit-creator-actor.mjs). A package import
    // (for example @debateai/kernel for TypedDomainError) would break the first and widen the second, so the loader
    // family's refusals are plain Errors carrying `.code` (migration-n1.ts migrationRefusal). Type-only imports are erased.
    const seen = new Set<string>();
    const pending = ["migration-lineage.ts"];
    while (pending.length > 0) {
      const file = pending.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const source = await readFile(new URL(file, DB_SOURCE), "utf8");
      expect(source, file).not.toMatch(/\bimport\s*\(|\brequire\s*\(/u);
      for (const [statement, specifier] of [...source.matchAll(/^\s*(?:import|export)\s[^'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gmu)]
        .map((match) => [match[0], match[1] ?? match[2]!] as const)) {
        if (/^\s*(?:import|export)\s+type\s/u.test(statement)) continue;
        if (specifier.startsWith("node:")) continue;
        expect(specifier, `${file} imports ${specifier}`).toMatch(/^\.\/migration-[a-z0-9-]+\.js$/u);
        pending.push(specifier.slice(2).replace(/\.js$/u, ".ts"));
      }
    }
    // The walk reaches the n1 parser; the per-step transaction module (house TypedDomainError) stays outside it.
    expect(seen).toContain("migration-forward-chain.ts");
    expect(seen).toContain("migration-n1.ts");
    expect(seen).not.toContain("migration-transaction.ts");
  });

  it("refuses an outside-transaction step that names no plain index, before any SQL (A6 review)", async () => {
    const sent: string[] = [];
    const client = { query: async (text: string) => { sent.push(text); return { rows: [] }; } } as unknown as PoolClient;
    const step = (n1: ChainStep["n1"]): ChainStep => ({ name: "0199_probe.sql", n1 } as unknown as ChainStep);
    const declared = { expand: true, drained: false, keepsVerifier: true, outsideTransaction: true } as const;
    for (const n1 of [
      { ...declared, concurrentIndex: null },
      { ...declared, outsideTransaction: false, concurrentIndex: { schema: "core", table: "run", name: "probe_idx" } },
      { ...declared, concurrentIndex: { schema: "core; DROP TABLE core.run", table: "run", name: "probe_idx" } },
      { ...declared, concurrentIndex: { schema: "core", table: "run x", name: "probe_idx" } },
      { ...declared, concurrentIndex: { schema: "core", table: "run", name: "Probe" } }
    ]) {
      await expect(runOutsideTransactionStep(client, step(n1)), JSON.stringify(n1))
        .rejects.toMatchObject({ code: "MIGRATION_FORWARD_CHAIN_OUTSIDE_TRANSACTION_UNDECLARED", message: "MIGRATION_FORWARD_CHAIN_OUTSIDE_TRANSACTION_UNDECLARED 0199_probe.sql" });
    }
    expect(sent).toEqual([]);
  });

  it("writes every migration lock wait as MIGRATION_LOCK_TIMEOUT_MS (A6 review)", async () => {
    // The step transaction's SET LOCAL and the outside-transaction build's session SET: each module holds exactly one.
    const seconds = `${MIGRATION_LOCK_TIMEOUT_MS / 1000}s`;
    for (const file of ["migration-transaction.ts", "migration-forward-chain.ts"]) {
      const literals = [...(await readFile(new URL(file, DB_SOURCE), "utf8")).matchAll(/lock_timeout = '([^']*)'/gu)].map((match) => match[1]);
      expect(literals, file).toEqual([seconds]);
    }
  });
});
