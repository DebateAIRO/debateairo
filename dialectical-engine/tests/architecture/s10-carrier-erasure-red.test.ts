import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const source = (relativePath: string): Promise<string> =>
  readFile(new URL(`../../${relativePath}`, import.meta.url), "utf8");

async function TypeScriptSources(relativePath: string): Promise<readonly string[]> {
  const root = new URL(`../../${relativePath}/`,import.meta.url);
  const visit = async (directory: URL, prefix: string): Promise<string[]> => {
    const result: string[] = [];
    for (const entry of await readdir(directory,{ withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) result.push(...await visit(new URL(`${entry.name}/`,directory),`${path}/`));
      else if (entry.isFile() && entry.name.endsWith(".ts")) result.push(`${relativePath}/${path}`);
    }
    return result;
  };
  return Object.freeze(await visit(root,""));
}

describe("S10 carrier erasure — RED acceptance contracts", () => {
  it("keeps provider parse details inside the run envelope and persists only a content-free code", async () => {
    const [providers, ledger] = await Promise.all([
      source("packages/providers/src/index.ts"),
      source("packages/ledger/src/index.ts")
    ]);

    expect(/parseErrorDetail:\s*input\.parseError\s*\?\?\s*null/.test(ledger)).toBe(true);
    expect(/parseErrorCode/.test(ledger)).toBe(true);
    expect(/JSON\.stringify\(input\.metadata\),\s*input\.parseStatus,\s*input\.parseError/
      .test(ledger)).toBe(false);
    // Provider detail is allowed to cross this in-memory boundary only because
    // the repository puts it inside the run envelope before persistence.
    expect(/parseError:\s*error instanceof Error\s*\?\s*error\.message\s*:\s*String\(error\)/
      .test(providers)).toBe(true);
  });

  it("does not persist an unkeyed query-set digest or copy it into memory", async () => {
    const [evidence, memory] = await Promise.all([
      source("packages/evidence/src/index.ts"),
      source("packages/memory/src/index.ts")
    ]);

    expect(evidence.includes("deriveContentLocatorForRun")).toBe(false);
    expect(evidence.includes("content_attestation")).toBe(true);
    expect(evidence.includes("content_hash_version")).toBe(true);
    expect(/frozenQuerySetHash:\s*row\.content_hash/.test(memory)).toBe(false);
    expect(/frozen_query_set_hash[^\n]*content_hash/.test(memory)).toBe(false);
  });

  it("does not copy fact-bundle or prior-pull locators across carrier domains", async () => {
    const memory = await source("packages/memory/src/index.ts");

    expect(memory.includes("content_attestation")).toBe(true);
    expect(memory.includes("deriveContentLocatorForRun")).toBe(false);
    expect(memory.includes("content_hash_version")).toBe(true);
  });

  it("does not persist shared raw-artifact and ledger-entry plaintext input hashes", async () => {
    const ledger = await source("packages/ledger/src/index.ts");

    expect(/input\.inputHash,\s*input\.contractHash,\s*input\.contentHash,\s*sequence/
      .test(ledger)).toBe(false);
    expect(ledger.includes("deriveContentLocatorsForRun")).toBe(false);
  });

  it("lets the trusted DB overwrite content-free critique receipts", async () => {
    const critique = await source("packages/critique/src/index.ts");

    expect(critique.includes("deriveContentLocatorsForRun")).toBe(false);
    expect(critique.includes("packet_fingerprint_version")).toBe(true);
  });

  it("refuses every encrypted v1 blind index instead of grandfathering equality bytes", async () => {
    const migration = await source("migrations/0040_account_erasure.sql");

    // Version 1 remains the migration default only so pre-S10 rows are never
    // silently relabelled as v2. The no-grandfather preflight below must reject
    // every encrypted v1 row before any forward writer is installed.
    expect(/question_blind_index_version\s+integer\s+NOT NULL\s+DEFAULT 2/
      .test(migration)).toBe(false);
    expect(/CONTENT_BLIND_INDEX_V1_ROWS_FORBIDDEN/.test(migration)).toBe(true);
    expect(/content_encryption_version\s*=\s*1[\s\S]{0,240}question_blind_index_version<>2/
      .test(migration)).toBe(true);
  });

  it("filters completed private tombstones before any external key load", async () => {
    const [liveness, memory, migration] = await Promise.all([
      source("packages/liveness/src/index.ts"),
      source("packages/memory/src/index.ts"),
      source("migrations/0040_account_erasure.sql")
    ]);

    // DEV-11E(3) / commit 2d1f86b8: the restricted runtime principal is denied
    // SELECT on the private erasure carriers, so liveness and memory naming
    // serve.private_run_erasure_tombstone themselves is now a 42501, not a
    // safeguard. The completed-tombstone filter moved into the SECURITY DEFINER
    // predicate core.run_private_content_is_live, which both owner-scoped reads
    // apply before any lease or key load. The filter is pinned at both call
    // sites AND in the predicate's body, so the whole path stays guarded; the
    // direct carrier read is now pinned ABSENT, which the old pair never did.
    expect(liveness.includes("core.run_private_content_is_live")).toBe(true);
    expect(memory.includes("core.run_private_content_is_live")).toBe(true);
    expect(liveness.includes("serve.private_run_erasure_tombstone")).toBe(false);
    expect(memory.includes("serve.private_run_erasure_tombstone")).toBe(false);

    const predicate = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION core.run_private_content_is_live"),
      migration.indexOf("REVOKE ALL ON FUNCTION core.run_private_content_is_live")
    );
    expect(predicate).toContain("SECURITY DEFINER");
    expect(predicate).toMatch(
      /NOT EXISTS \(\s*SELECT 1 FROM serve\.private_run_erasure_tombstone/
    );
  });

  it("holds a PostgreSQL session content lease across prepared decrypt and use", async () => {
    const db = await source("packages/db/src/index.ts");

    expect(/pg_advisory_lock/.test(db)).toBe(true);
    expect(/pg_advisory_unlock/.test(db)).toBe(true);
    expect(/CONTENT_LEASE/.test(db)).toBe(true);
    expect(/export function decryptPreparedContentForRun/.test(db)).toBe(false);
  });

  it("discovers complete related-run scopes at every production runner and Serve entrypoint", async () => {
    const [memory,runner,serve] = await Promise.all([
      source("packages/memory/src/index.ts"),
      source("apps/runner/src/index.ts"),
      source("packages/serve/src/index.ts")
    ]);
    expect(memory).toMatch(/async withDisclosureContentLease<T>/);
    expect(memory).toMatch(/CONTENT_LEASE_SCOPE_CHANGED/);
    expect(memory).toMatch(/attempt < 3/);
    expect(memory).toMatch(/return this\.withDisclosureContentLease\(\[runId\]/);
    expect(runner).toMatch(/this\.#memory\.withDisclosureContentLease\(\[claimedRunId\]/);
    expect(serve.match(/this\.#memory\.withDisclosureContentLease/g)).toHaveLength(3);
    expect(serve).toMatch(/readReviewCatchUpSource[\s\S]*withDisclosureContentLease\(\[runId\]/);
    expect(serve).toMatch(/readAnswerProjection[\s\S]*withDisclosureContentLease\(\[row\.run_id\]/);
    expect(serve).toMatch(/readAnswerIndex[\s\S]*withDisclosureContentLease\([\s\S]*page\.rows\.map/);
  });

  it("keeps the cross-run evaluator consumer on current public snapshots only", async () => {
    const [consumer,contract,adapter,worker] = await Promise.all([
      source("packages/evaluator/src/consumer-postgres.ts"),
      source("packages/evaluator/src/consumer.ts"),
      source("packages/evaluator/src/public-aggregate-provider.ts"),
      source("apps/evaluator-worker/src/index.ts")
    ]);

    expect(/decryptContentForRun/.test(consumer)).toBe(false);
    expect(consumer.includes("serve.publication_snapshot")).toBe(true);
    expect(/PUBLISHED/.test(consumer)).toBe(true);
    expect(/INSUFFICIENT_PUBLIC_SAMPLE|SKIPPED/.test(consumer)).toBe(true);
    expect(contract).toMatch(/interface PublicAggregateProvider/);
    expect(contract).not.toMatch(/import[^\n]*ProviderGateway/);
    expect(adapter).not.toMatch(/import[^\n]*(?:@debateai\/db|LedgerRepository|ProviderGateway)/);
    expect(worker).toMatch(/createPublicEvaluatorConsumerWorker/);
    expect(worker).toMatch(/createOpenAiPublicAggregateProvider/);
    expect(worker).toMatch(/publicationCipher/);
  });

  it("isolates run-key provisioning from the ordinary runtime principal", async () => {
    const [migration,db,environment,apiMain] = await Promise.all([
      source("migrations/0040_account_erasure.sql"),
      source("packages/db/src/index.ts"),
      source("packages/register/src/runtime-environment.ts"),
      source("apps/api/src/main.ts")
    ]);

    expect(migration).toMatch(/CREATE ROLE debateai_content_provision NOLOGIN NOINHERIT/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION core\.create_encrypted_run\(jsonb,uuid,uuid,jsonb\)[^;]*debateai_runtime/s);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION[^;]*core\.create_encrypted_run\(jsonb,uuid,uuid,jsonb\)[^;]*TO debateai_content_provision/s);
    expect(db).toMatch(/assertContentProvisionDatabaseRole/);
    expect(db).toMatch(/constructor\(\s*private readonly pool: Pool,\s*private readonly provisionPool: Pool = pool/);
    expect(environment).toMatch(/CONTENT_PROVISION_DATABASE_URL:\s*z\.string\(\)\.url\(\)/);
    expect(environment).toMatch(/CONTENT_PROVISION_DATABASE_URL_MUST_BE_SEPARATE/);
    // Connection budget (2026-10-10): the pool now names its size row.
    expect(apiMain).toMatch(/createPool\(environment\.CONTENT_PROVISION_DATABASE_URL, API_DATABASE_POOLS\.contentProvision\)/);
    expect(apiMain).toMatch(/assertContentProvisionDatabaseRole\(pool,contentProvisionPool\)/);
  });

  it("enumerates every private cipher and provider surface under an enforced lease", async () => {
    const paths = [...await TypeScriptSources("apps"),...await TypeScriptSources("packages")];
    const contents = new Map(await Promise.all(paths.map(async (path) => [path,await source(path)] as const)));
    const privatePrimitive = /prepareLeasedContentEncryptionForRun|prepareLeasedContentEncryptionForRuns|encryptAttestedContentForRun|decryptContentForRun/;
    const primitiveFiles = [...contents]
      .filter(([,body]) => privatePrimitive.test(body))
      .map(([path]) => path)
      .sort();
    expect(primitiveFiles).toEqual([
      // A cleaned version (0301): its owner's read opens the kept version under the debate's own key inside withRunContentLease, on their own
      // request; the site's own work seals the AIs' answers and the version inside withRunContentLease and opens them through
      // prepareLeasedContentEncryptionForRun (decryptContentForRun).
      "apps/api/src/cleaned-version/own.ts",
      "apps/api/src/cleaned-version/wiring.ts",
      // The data export (0132): one debate's web values are opened under its key inside one content lease
      // (prepareLeasedContentEncryptionForRun), and a debate erased meanwhile is exported UNRECOVERABLE.
      "apps/api/src/data-export/run-content.ts",
      // 0250: a dig's own refused text, its proposal and the owner's version, each opened or sealed under the dig's key inside its
      // content lease (withRunContentLease), on the person's own request.
      "apps/api/src/dig-check.ts",
      // V-6 (0069): the live event stream decrypts an encrypted run's
      // investigation-gap rows, and the value overlay seals the weight owner.
      // Both prepare the run's cipher through prepareLeasedContentEncryptionForRun,
      // which establishes or borrows the session content lease (checked below).
      "apps/api/src/index.ts",
      // The final report over an investigation (0136, R22 W5-1): each written version is opened under the investigation's
      // ROOT run key inside withRunContentLease (prepareLeasedContentEncryptionForRuns); a root erased meanwhile reads null.
      "apps/api/src/investigation-report.ts",
      // "Read this reply" (0235): one AI reply opened under its debate's own key inside withRunContentLease (X41), only after 0235's
      // door allowed the opening, wrote it down and handed the sealed reply back.
      "apps/api/src/main.ts",
      // A dig kept on the person's private copy (0256): its material and picks sealed under the dig's own key, and the copy's own rows
      // opened under the key of the dig that wrote each, each inside withRunContentLease, on the person's own request.
      "apps/api/src/private-copy.ts",
      // The public tree (0147): the page's copy sealed under a live run's key for the runner, and the runner's text opened for the page, each inside withRunContentLease.
      "apps/api/src/public-tree.ts",
    "apps/api/src/purpose-lines.ts",
      "apps/evaluator-worker/src/index.ts",
      // The owner's collided quotes (`pnpm ops:collided-quotes`): one debate's kept web texts opened under its own key in a short
      // lease of its own (prepareLeasedContentEncryptionForRun), in memory only; a debate erased opens nothing.
      "apps/runner/src/collided-quotes.ts",
      // The path rewrite switched on (dig-model revision W3-7): the composition seals each rewrite's text under the dig's
      // run key inside withRunContentLease; the sources open the parent's story, its nodes, the base rewrite and the
      // extracts each under its own run's key, inside withRunContentLease or through prepareLeasedContentEncryptionForRun.
      // W5-1: the closing's sources open the root's story, its nodes, each dig's rewrite, the extracts with reader 1's line
      // and the earlier report, each under its own run's key, inside withRunContentLease; each version is sealed under the
      // ROOT run key inside withRunContentLease.
      // W4-3 (0141): a set of suggestions sealed under the run that paid, inside withRunContentLease.
      "apps/runner/src/dig-suggestions-step.ts",
      // The end game: a page the answer builds on is named by its address, its sealed web row opened under the debate's own key inside
      // withRunContentLease (pageLinkReaderOf).
      "apps/runner/src/end-game.ts",
      // 0256: a dig kept on a person's private copy: its own paths, its line's rows and the copy's main-answer versions sealed under the
      // dig's key, and the copy's rows and what Start sealed for it opened under the key of the dig that wrote each, inside withRunContentLease.
      "apps/runner/src/held-copy-dig.ts",
      // The closing's sources, as described above the suggestions step.
      "apps/runner/src/investigation-close-sources.ts",
      // R22 decision 9: what the whole debate already investigated, for a dig's planners and its suggestions: each debate's story,
      // rewrite and web notes opened under its own run's key, inside withRunContentLease or through prepareLeasedContentEncryptionForRun.
      "apps/runner/src/investigation-digest.ts",
      // Late, not lost (0242): a late story's own material sealed under the debate's key, and opened again for a later try, each inside
      // withRunContentLease (prepareLeasedContentEncryptionForRun to open); a debate erased meanwhile opens nothing.
      "apps/runner/src/late-work-sources.ts",
      // R22 decision 7: the sweep writes a shown quote a stopped runner left out, its extract opened and the quote sealed under
      // that run's key, in a short lease of its own (prepareLeasedContentEncryptionForRun).
      "apps/runner/src/passage-sweep.ts",
      // The owner's past refusal reasons (`pnpm ops:past-refusal-reasons`): each refused reply's record opened under its debate's own
      // key in a short lease of its own (prepareLeasedContentEncryptionForRun), only the check's note kept; a debate erased opens nothing.
      "apps/runner/src/past-refusal-reasons.ts",
      "apps/runner/src/path-climb-sources.ts",
      "apps/runner/src/path-rewrite-composition.ts",
      "apps/runner/src/path-rewrite-sources.ts",
      // The public tree (0147): a dig's or a report's material opened, and a dig's paths and a report sealed, under the dig's or the carrier's key inside withRunContentLease.
      "apps/runner/src/public-contribution.ts",
      // A public dig's sources: its checked extracts, its pages and reader 1's notes opened under the dig's own key through
      // prepareLeasedContentEncryptionForRun, closed once the list is made, to list beside its paths' points on the page.
      "apps/runner/src/public-dig-sources.ts",
      "apps/runner/src/public-tree-sources.ts",
      // 0254: a prompt our own check refused, sealed under its debate's own key in a short lease of its own
      // (prepareLeasedContentEncryptionForRun), never opened by the runner.
      "apps/runner/src/refused-prompt.ts",
      // Reclaim resume (spec 2026-10-14): the replay book reads the run's recorded prompts and replies through
      // prepareLeasedContentEncryptionForRun, which borrows the lease the runner already holds when it is read.
      "apps/runner/src/run-replay.ts",
      // Web search W4-2: a dig reuses the pages its investigation already read; each other member's 0132 rows (page
      // address, reader 1's line, extracts, a kept text) are opened under that member's own key, one short lease each
      // (prepareLeasedContentEncryptionForRun), after the dig's searches and before any reader call.
      "apps/runner/src/web-reuse.ts",
      // Web search (plan 2026-10-30 W3-1): the web step seals and opens one debate's 0132 rows (search words, pages,
      // readings, extracts) under that run's own content lease (prepareLeasedContentEncryptionForRun), closed when the
      // step ends; page texts are opened only to fill the vendor's copy of a reader's prompt (W3-0).
      "apps/runner/src/web-step.ts",
      // A dig's picks (0135, dig-model revision W3-7): the picks and the path rewrite's material are sealed inside
      // withRunContentLease and opened through prepareLeasedContentEncryptionForRun, both under the dig's own run key.
      "packages/db/src/dig-picks.ts",
      "packages/db/src/index.ts",
      // V4 start step (0160, Task 21): each path's answer so far and the gap round are sealed inside withRunContentLease and opened through
      // prepareLeasedContentEncryptionForRun, both under the debate's own run key.
      "packages/db/src/path-results.ts",
      // V4 start step (0159, Task 20): the chosen paths and their menu are sealed inside withRunContentLease and opened through
      // prepareLeasedContentEncryptionForRun, both under the debate's own run key.
      "packages/db/src/start-paths.ts",
      "packages/evaluator/src/index.ts",
      "packages/evidence/src/index.ts",
      "packages/graph/src/index.ts",
      // Engine verdict (0121): the investigation and vote repositories seal and read ledger.point_investigation /
      // ledger.verdict_vote inside withRunContentLease, borrowed when the runner already holds it.
      "packages/judgement/src/engine-repository.ts",
      "packages/judgement/src/index.ts",
      "packages/ledger/src/index.ts",
      "packages/liveness/src/index.ts",
      // Debate shape (0117): the map repository seals and reads core.map_item / core.map_choice inside withRunContentLease.
      "packages/map/src/repository.ts",
      "packages/memory/src/index.ts",
      // V4 start step (Task 57): a path's findings show each found point's own words, opened under the debate's run key inside
      // withRunContentLease (prepareLeasedContentEncryptionForRun), as the served answer opens its nodes; nothing else is opened.
      "packages/serve/src/branches.ts",
      "packages/serve/src/index.ts",
      // The publication review (0127) seals the review copy and the decision reason.
      "packages/serve/src/publication-review.ts",
      // The synthesis check (0126) seals and reads serve.synthesis_check_result inside withRunContentLease.
      "packages/serve/src/synthesis-check.ts",
      "packages/settlement/src/index.ts",
      // Verdict story: the enrichment reader decrypts the judge's raw artifact and
      // the review reasons through prepareLeasedContentEncryptionForRun, which
      // borrows the lease the runner's post-settle hook already holds.
      "packages/story/src/enrichment.ts",
      // Verdict story (0074): the story repository seals and reads serve.answer_story
      // inside withRunContentLease, borrowed when the runner's hook already holds it.
      "packages/story/src/repository.ts",
      "packages/valuation/src/index.ts"
    ]);
    for (const path of primitiveFiles.filter((path) => path !== "packages/db/src/index.ts")) {
      const body = contents.get(path)!;
      expect(
        /withRunContentLease|prepareLeasedContentEncryptionForRun|prepareLeasedContentEncryptionForRuns/
          .test(body),
        `${path} must establish or borrow a session content lease`
      ).toBe(true);
    }

    const providerFiles = [...contents]
      .filter(([,body]) => /(?:provider|gateway)\.call\(/.test(body))
      .map(([path]) => path)
      .sort();
    expect(providerFiles).toEqual([
      // A classic debate's answer backups: a backup writer's or checker's call is handed, unchanged, to the run member's
      // gateway (lane-wrapped, leased, inside the runner's call), watched only for how it failed. It opens no lease and reads no
      // content of its own.
      "apps/runner/src/answer-backups.ts",
      // Parallel AI calls (spec 2026-10-12 §3.2): the debate's call lane hands each runner call, unchanged, to the
      // member's gateway it wraps, once a slot is free, in the caller's own async context (its lease and keep-alive).
      // It opens no lease and reads no content.
      "apps/runner/src/call-lane-gateway.ts",
      // Every check of the runner, held to its gate's count: sent, sent once more, or refused before anything is sent. It opens no lease and
      // reads no content.
      "apps/runner/src/checks-spare-gates.ts",
      // The end game: its writer, checker and attackers are called through the gateway the paths' serve step hands it (the run's leased
      // gateway, replaying the main answer's own record), on the served lane, naming the run; the pages it builds on are opened above.
      "apps/runner/src/end-game.ts",
      "apps/runner/src/index.ts",
      // W5-1: the closing sends each answer, story and check call through the configured member's gateway (or the replay
      // book over it), naming the investigation's root run. It reads no content itself; its sources and its seal open and
      // seal under the runs' keys inside withRunContentLease (investigation-close-sources.ts above).
      "apps/runner/src/investigation-close.ts",
      // Debate shape (0117, c5e0b2862): the map stage's caller sends each map call through the member gateway the
      // runner hands it (lane, sit-out book, keep-alive, the run-required leased gateway), naming the run. It opens
      // no lease and reads no content of its own; the map's storage goes through packages/map/src/repository.ts above.
      "apps/runner/src/map-stage.ts",
      // A one-company debate's checks by other companies' AIs: each call goes to the member's gateway it wraps, marked to be sent once, or is
      // refused before anything is sent. It opens no lease and reads no content.
      "apps/runner/src/other-company-checkers.ts",
      // The same for that debate's checks by its own company's AIs: sent, resent once, or refused before anything is sent.
      "apps/runner/src/own-company-checks.ts",
      // R22 decision 7: the bottom gateway's wrapper names a passage on record and passes the call on, leased as it came.
      "apps/runner/src/passage-record.ts",
      // Dig-model revision W3-5: the path rewrite sends each writer and checker call through the member gateway the
      // settled run's snapshot hands it (the run-required, leased gateway, or the replay book over it), inside the step
      // lease the runner's post-settle hook gives, naming the dig's run. Its text is sealed through the composition's seal.
      // R22 decisions 2 and 3: the climb and the answer update send their calls as the rewrite does, naming the dig's run; they read no
      // content themselves: their sources and seals open and seal under the lease.
      "apps/runner/src/path-climb.ts",
      // V4 start step, Task 49: each path's answer so far sends its writer and checker calls through the gateway its job
      // hands it (Task 54: the run's lane-wrapped, leased gateway), naming the run. It opens no lease and reads no content
      // of its own; the outcome is stored through the path results store (0160).
      "apps/runner/src/path-outcomes.ts",
      "apps/runner/src/path-rewrite.ts",
      // V4 start step, Task 50: the main answer of a path run sends its writer and checker calls through the gateway its
      // job hands it (Task 54: the run's leased gateway) on the served lane, naming the run. It opens no lease and reads no
      // content of its own; its dossier is built by code from the paths' stored outcomes.
      "apps/runner/src/paths-main-answer.ts",
      // The public tree (0147): the AI check on a contribution goes through the gateway the settled dig's snapshot hands it, naming the dig's run.
      "apps/runner/src/public-contribution.ts",
      // Places stay with the AI that filled them: each call is handed on, unchanged, to the member's gateway it wraps, or refused before
      // anything is sent. It opens no lease and reads no content.
      "apps/runner/src/recorded-places.ts",
      // L4-F9 repair: the keep-alive hands each runner call, unchanged, to the
      // gateway it wraps (the run-required, leased gateway), or refuses it before
      // anything is sent. It opens no lease and reads no content of its own.
      "apps/runner/src/run-keep-alive.ts",
      // Model scorecard A15: the seat caller's candidate stamp forwards the leased runner's request.
      "apps/runner/src/run-seats.ts",
      // Run resilience (spec 2026-10-12, fix (d)): the sit-out book hands each runner call, unchanged, to the
      // member's gateway it wraps, or refuses it before anything is sent. It opens no lease and reads no content.
      "apps/runner/src/run-sit-out.ts",
      // Side-by-side final review R1: the model-call counter hands each call, unchanged, to the member's gateway it
      // wraps, and counts it until it settles (the backstop never retires under a call in flight). It opens no lease
      // and reads no content of its own.
      "apps/runner/src/runner-retirement.ts",
      // The run's structure-repair choice hands each repair call, unchanged, to the repair route it wraps, or refuses it
      // before anything is sent. It reads only the run's stored receipt (envelope_basis, never content) and opens no lease.
      "apps/runner/src/structure-repair-choice.ts",
      // Web search W2-3: the planner sends its one call (and a backup's) through the member gateway the web step hands
      // it (the run's lane-wrapped, leased gateway), naming the run. It opens no lease and reads no content of its own;
      // the searches and pages it plans are stored through packages/db/src/web-evidence.ts by the web step.
      "apps/runner/src/web-planner.ts",
      // Web search W3-1: the web step sends readers 1, 2 and 3 through the member gateways the runner hands it (the run's
      // lane-wrapped, leased gateways), naming the run; each call's record holds page references only and its
      // vendorPacketOf fills the page texts into the vendor's copy (W3-0). The step's own lease is the one listed above.
      "apps/runner/src/web-step.ts",
      "packages/evaluator/src/index.ts",
      // Engine redesign R2b (B1): the comparing judges' call is sent through the gateway the runner hands it (the judge
      // seat's own lane-wrapped member gateway, never the arguing judge's, inside the leased runner, naming the run). It
      // opens no lease and reads no content of its own.
      "packages/judgement/src/comparing-judges.ts",
      "packages/judgement/src/index.ts",
      "packages/providers/src/preview-test.ts",
      // LG-A (L32): the structure-repair wrapper hands each call, routed, to the target gateway it wraps, and sends the
      // one structure-repair call through the repair model's own gateway, naming the original call's run. It opens no
      // lease and reads no content of its own (the runner's leased gateway does, around it).
      "packages/providers/src/structure-repair.ts",
      // Verdict story: the writer calls ONLY the gateway the runner hands it (the
      // run-required, leased gateway above), from the post-settle hook inside the
      // runner's lease, and every request names the run it belongs to.
      "packages/story/src/writer.ts"
    ]);
    expect(contents.get("apps/runner/src/index.ts")).toMatch(/withRunContentLease/);
    expect(contents.get("apps/runner/src/index.ts")).toMatch(/PROVIDER_RUN_REQUIRED/);
    // The map stage: every call names the run, it touches no cipher or lease itself, and only the leased runner uses it.
    expect(contents.get("apps/runner/src/map-stage.ts")).toMatch(/member\.provider\.call\(\{\s*runId: deps\.runId,/);
    expect(contents.get("apps/runner/src/map-stage.ts")).not.toMatch(privatePrimitive);
    expect(contents.get("apps/runner/src/map-stage.ts")).not.toMatch(/withRunContentLease|ContentCipher|@debateai\/db/);
    expect(contents.get("packages/judgement/src/comparing-judges.ts")).toMatch(/provider\.call\(\{\s*runId: input\.runId,/);
    expect(contents.get("packages/judgement/src/comparing-judges.ts")).not.toMatch(privatePrimitive);
    expect(contents.get("packages/judgement/src/comparing-judges.ts")).not.toMatch(/withRunContentLease|ContentCipher|@debateai\/db/);
    expect([...contents].filter(([,body]) => /from "\.\/map-stage\.js"/.test(body)).map(([path]) => path))
      .toEqual(["apps/runner/src/index.ts"]);
    expect(contents.get("packages/story/src/writer.ts")).toMatch(/runId: input\.story\.runId,/);
    expect(contents.get("packages/story/src/writer.ts")).toMatch(/lane: "story",/);
    expect(contents.get("packages/providers/src/preview-test.ts")).toMatch(/gateway\.call\(\{\s*\.\.\.request,/);
    expect(contents.get("packages/providers/src/structure-repair.ts")).toMatch(/route\.gateway\.call\(\{\s*runId: request\.runId,/);
    expect(contents.get("packages/providers/src/structure-repair.ts")).not.toMatch(privatePrimitive);
    expect(contents.get("packages/evaluator/src/consumer.ts")).toMatch(/withPublicSampleLease\(sample/);
    expect(contents.get("packages/evaluator/src/consumer.ts")).toMatch(/provider\.classify/);
    expect(contents.get("packages/evaluator/src/index.ts")).toMatch(/withRunContentLease/);
    // Judge is a pure prompt/parser object. Its production constructions are all
    // under the leased runner and the run-required gateway above: the runner's
    // own, and the seat book's (model scorecard A15), which builds a Judge around
    // a configured maker's gateway wrapped in the candidate stamp. run-seats.ts
    // opens no lease of its own, and only the leased runner imports it.
    expect([...contents].filter(([,body]) => /new Judge\(/.test(body)).map(([path]) => path).sort()).toEqual([
      "apps/runner/src/index.ts",
      "apps/runner/src/run-seats.ts"
    ]);
    // Paid plans S1a: the seat's judge is built over the stamped provider, or over the
    // gateway the runner's cheaper-model-while-arguing factory wraps around it.
    expect(contents.get("apps/runner/src/run-seats.ts")).toMatch(/new Judge\(judgeGateway\)/);
    // Only the leased runner imports run-seats' CODE. A type-only import (debate shape, 8b6bc71be: shape-select.ts
    // takes the SeatMember type) is erased at build and reaches no seat book, Judge or gateway. Every reference to the
    // module must be one of the import/export statements read here, so none escapes the classification.
    const seatStatements = [...contents].flatMap(([path, body]) =>
      [...body.matchAll(/^(?:import|export)\s[^;]*?from "\.\/run-seats\.js"/gmu)].map((match) => [path, match[0]] as const));
    expect([...new Set(seatStatements.map(([path]) => path))].sort())
      .toEqual([...contents].filter(([,body]) => /from "\.\/run-seats\.js"/.test(body)).map(([path]) => path).sort());
    expect([...new Set(seatStatements.filter(([, statement]) => !/^(?:import|export)\s+type\s/u.test(statement)).map(([path]) => path))])
      .toEqual(["apps/runner/src/index.ts"]);
  });

  it("classifies direct ContentCipher consumers as provisioning or public-corpus paths", async () => {
    const [db,apiMain,runnerMain,publication,evaluatorWorker,evaluatorPublicReader] = await Promise.all([
      source("packages/db/src/index.ts"),source("apps/api/src/main.ts"),
      source("apps/runner/src/main.ts"),source("apps/api/src/publications.ts"),
      source("apps/evaluator-worker/src/index.ts"),
      source("packages/evaluator/src/consumer-postgres.ts")
    ]);
    expect(db).toMatch(/run_key_provision_intent|prepare_run_key_provision/);
    expect(apiMain).toMatch(/configureContentEncryption/);
    expect(runnerMain).toMatch(/configureContentEncryption/);
    expect(publication).toMatch(/PublicationCipher|publicationCipher/);
    expect(publication).not.toMatch(/contentCipherFor|prepareLeasedContentEncryption/);
    expect(evaluatorWorker).toMatch(/publicationCipher/);
    expect(evaluatorPublicReader).toMatch(/serve\.publication_snapshot/);
    expect(evaluatorPublicReader).toMatch(/core\.run_visibility_event/);
    expect(evaluatorPublicReader).toMatch(/latest\.state='PUBLISHED'/);
    expect(evaluatorPublicReader).toMatch(/withPublicationContentLease/);
  });
});
