import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFile(new URL(path, root), "utf8");

describe("Accounts S8 publication architecture", () => {
  it("adds private-default append-only latest-wins visibility without mutating core.run", async () => {
    const migration = await read("migrations/0039_publication_visibility.sql");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS core.run_visibility_event");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS serve.publication_snapshot");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS identity.step_up_grant");
    expect(migration).not.toMatch(/target_run_id uuid[^\n]*REFERENCES core\.run/i);
    expect(migration).toContain("core.run_is_published");
    expect(migration).toMatch(/ORDER BY event\.at_seq DESC[\s\S]*LIMIT 1/i);
    expect(migration).toMatch(/run_visibility_event[\s\S]*reject_mutation/i);
    expect(migration).toMatch(/publication_snapshot[\s\S]*reject_mutation/i);
    expect(migration).toMatch(/BEFORE TRUNCATE ON core\.run_visibility_event/i);
    expect(migration).toMatch(/BEFORE TRUNCATE ON serve\.publication_snapshot/i);
    expect(migration).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core\.run_visibility_event FROM debateai_runtime/i);
    expect(migration).toContain("core.transition_run_publication");
    expect(migration).toContain("identity.audit_publication_preflight_denial");
    const preflightDenial = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION identity.audit_publication_preflight_denial"),
      migration.indexOf("-- Session rotation and optional grant minting")
    );
    expect(preflightDenial).not.toContain("p_run_id");
    expect(preflightDenial).not.toContain("p_publication_ref");
    expect(preflightDenial).not.toContain("p_grant");
    expect(preflightDenial).toContain("'debate.publication_attempt'");
    expect(preflightDenial).toContain("'OMITTED_FOR_PREFLIGHT_DENIAL'");
    expect(migration).not.toContain("serve.append_publication_snapshot");
    expect(migration).not.toContain("core.append_run_visibility_event");
    expect(migration).not.toContain("core.lock_run_for_publication");
    expect(migration).toMatch(/transition_run_publication[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = pg_catalog/i);
    expect(migration).toContain("core.run_uses_content_encryption(p_run_id)");
    expect(migration).toMatch(/REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON identity\.step_up_grant FROM debateai_runtime/i);
    expect(migration).toContain("debateai_authorization_runtime");
    expect(migration).toMatch(/rotate_session_after_step_up[\s\S]*TO debateai_authorization_runtime/i);
    expect(migration).not.toMatch(/ALTER TABLE core\.run[\s\S]*(?:visibility|published)/i);
    expect(migration).not.toMatch(/UPDATE core\.run/i);
  });

  it("uses a publication-only key domain and performs key I/O outside database locks", async () => {
    const [crypto, publication, environment, main, erasureMigration] = await Promise.all([
      read("packages/crypto/src/index.ts"),
      read("packages/db/src/publication.ts"),
      read("packages/register/src/runtime-environment.ts"),
      read("apps/api/src/main.ts"),
      read("migrations/0040_account_erasure.sql")
    ]);
    expect(crypto).toContain("export interface PublicationKeyStore");
    expect(crypto).toContain("export class FilePublicationKeyStore");
    expect(crypto).toContain("export class PublicationCipher");
    expect(crypto).toContain("publication-key:");
    expect(crypto).toContain("publication-snapshot:");
    expect(environment).toContain("CORPUS_KEK_PATH");
    expect(environment).toContain("PUBLICATION_KEY_STORE_PATH");
    expect(environment).toContain("AUTHORIZATION_DATABASE_URL");
    expect(environment).toContain("AUTHORIZATION_DATABASE_URL_MUST_BE_SEPARATE");
    expect(main).toContain("assertPublicationDatabaseRoleSeparation");
    expect(main).toContain("authorizationPool");
    // DL7-F7: registered with the boot custody ledger as it is made.
    expect(main).toContain(
      "const authorizationPool = boot.hold(createPool(environment.AUTHORIZATION_DATABASE_URL!, API_DATABASE_POOLS.authorization))"
    );
    expect(main).not.toMatch(
      /const authorizationPool = environment\.PUBLICATION_ENABLED === "true"/
    );
    // V-3 (A-C2): the corpus key is loaded as a ring — current, plus the
    // previous one for the length of a changeover — through the same
    // custody-checked loader, and only when publication is enabled.
    expect(main).toContain("loadKekRing(environment.CORPUS_KEK_PATH!, environment.CORPUS_KEK_PREVIOUS_PATH");
    expect(main).toContain("FilePublicationKeyStore");
    const domainAttestation = main.slice(
      main.indexOf("assertPublicationSecretDomains({"),
      main.indexOf("});", main.indexOf("assertPublicationSecretDomains({"))
    );
    for (const secretPath of [
      "BLIND_INDEX_KEY_PATH",
      "AUDIT_SOURCE_IP_SALT_PATH",
      "AUDIT_KEY_STORE_PATH"
    ]) expect(domainAttestation).toContain(secretPath);
    expect(publication).toContain("session_user");
    expect(publication).toContain("rolsuper");
    expect(erasureMigration).toContain("debate.publication.denied");
    expect(publication).not.toContain("FileRunContentKeyStore");
    expect(publication).not.toContain("FileUserDekStore");
    expect(publication).not.toMatch(/INSERT INTO serve\.publication_snapshot/i);
    expect(publication).not.toMatch(/INSERT INTO core\.run_visibility_event/i);
    expect(publication).toContain("core.transition_run_publication");
    expect(publication).toContain("identity.publication_grant_is_live");

    const publish = publication.slice(
      publication.indexOf("async publish("),
      publication.indexOf("async unpublish(")
    );
    const unpublish = publication.slice(
      publication.indexOf("async unpublish("),
      publication.indexOf("async readPublic(")
    );
    expect(publish).not.toMatch(/(?:preparePublication|\.create\(|\.open\(|\.destroy\()/);
    expect(unpublish).not.toMatch(/(?:preparePublication|\.create\(|\.open\(|\.destroy\()/);
    expect(publication).not.toContain("this.pool.connect");
  });

  it("requires a one-use action/target/session-bound grant and an affirmative public warning", async () => {
    const [sessions, databaseSessions, api, contract] = await Promise.all([
      read("apps/api/src/sessions.ts"),
      read("packages/db/src/sessions.ts"),
      read("apps/api/src/index.ts"),
      read("packages/contract/src/index.ts")
    ]);
    expect(sessions).toContain("grantToken");
    expect(databaseSessions).toContain("identity.rotate_session_after_step_up");
    expect(databaseSessions).toContain("grantTokenHash");
    expect(api).toContain("PublishDebateRequestSchema");
    expect(api).toContain("step_up_grant");
    // Every path that turns a confirmation away leaves a record: a press the site keeps, a press it answers itself, and the owner's ask.
    expect(api.match(/auditPreflightDenial\(/g)).toHaveLength(3);
    expect(contract).toContain("warning_acknowledged");
    expect(contract).toContain("z.literal(true)");
  });

  // Stage 2, Task 31f: what the public read answers with, and a person's own copy of the page. The stored shape, pinned below, refuses the two members.
  it("the read of a public page is the stored shape with two places on an open point of its answer, and nothing else", async () => {
    const [contract, endGame, api] = await Promise.all([read("packages/contract/src/index.ts"), read("packages/contract/src/end-game.ts"), read("apps/api/src/index.ts")]);
    const between = (text: string, from: string, to: string) => {
      expect([text.split(from).length, text.split(to).length], from).toEqual([2, 2]);
      return text.slice(text.indexOf(from), text.indexOf(to)).replace(/\s+/gu, " ").trim();
    };
    expect(between(contract, "export const PublicDebatePageSchema", "export type PublicDebatePage =")).toBe(
      "export const PublicDebatePageSchema = PublicDebateSchema.extend({ end_game: z.union([PageEndGameSchema, CorrectedEndGameSchema]).optional() }).strict();");
    // A place (a version and a number) and a path's reference, each held to its pattern: neither can hold a text, a person or a run.
    expect(between(endGame, "export const PageEndGameSchema", "export type PageEndGame =")).toBe(
      "export const PageEndGameSchema = EndGameSchema.extend({ open: z.array(EndGameSchema.shape.open.element.extend({ dig_place: z.string().regex(PLACE).optional(), "
      + "dig_lands_on: z.union([PathIdSchema, z.string().regex(/^added:op:[0-9a-f]{32}$/u)]).optional() }).strict()) }).strict();");
    expect(api).toContain("return reply.send(PublicDebatePageSchema.parse({");
  });

  it("exposes a dedicated strict public contract and no anonymous owner-only carriers", async () => {
    const [contract, story, api, disclosure, mapView] = await Promise.all([
      read("packages/contract/src/index.ts"),
      read("packages/contract/src/story.ts"),
      read("apps/api/src/index.ts"),
      read("packages/contract/src/disclosure.ts"),
      read("packages/contract/src/map-view.ts")
    ]);
    const schema = contract.slice(
      contract.indexOf("export const PublicDebateSchema"),
      contract.indexOf("export type PublicDebate =")
    );
    const ownerOnly = [
      "asker_id", "owner_ref", "user_id", "run_ref", "answer_id", "memory_disclosure",
      "ledger_digest_handle", "inspection_handle", "cost_envelope", "tier_provenance_ref"
    ];
    expect(schema).toContain(".strict()");
    for (const forbidden of ownerOnly) expect(schema).not.toContain(forbidden);
    // Verdict story (Task 11): the snapshot's short story is its own strict
    // schema in story.ts, so the same guard reads it there. It names exactly
    // the short version (R1: with its confidence sentence) and the reviewer's
    // note; the checker's reservation, the point numbers, the verdict basis, the
    // lineages, the pack and the reasons (full report only) stay owner-only.
    expect(schema).toContain("story_short: PublicStoryShortSchema.optional()");
    // R2 (spec §14.3): the question's language tag rides on the snapshot, not in
    // the short story: optional (old snapshots parse), the story's own bounded
    // tag schema, copied at publish time from the run by the owner-scoped read.
    expect(schema).toContain("language: StoryLanguageTagSchema.optional()");
    // Engine money rule, Task M5 (spec §14.4.4): a components-only answer's
    // floor rides on the snapshot, optional (old snapshots parse), copied at
    // publish time from the owner's record: the label, the published position
    // it rests on and whether that label's basis was thin (M5 review, I2) —
    // never the reason code (owner-only `floor_reason`), a model or a count.
    expect(schema).toContain("floor: AnswerFloorSchema.optional()");
    // Debate shape P2c (Task 4): the debate page's map view rides on the snapshot, optional (old
    // snapshots parse), its own strict schema in map-view.ts: argued answers keyed by root node id
    // and the also-raised claims, never a maker, a count, a mark or a map id.
    expect(schema).toContain("map_view: DebateMapViewSchema.optional()");
    // V4 start step (Task 16): a path debate's paths ride on the snapshot, optional (old snapshots parse), their own strict
    // public schema in branches.ts: never the "more" list, the point-of-view line, the carry-on box, the evidence or the root id.
    expect(schema).toContain("branches: PublicBranchesSchema.optional()");
    // V4 start step, Task 75d (owner, 5 Nov): the level the debate was asked at rides on the snapshot, last and optional (old
    // snapshots parse), one of the three levels only, copied at publish time from the run by the owner-scoped read: no words.
    expect(schema).toContain("reading_level: ReadingLevelSchema.optional()");
    // Each path's AI calls ride on the snapshot, last and optional (old snapshots parse): counts by kind only, never an amount.
    expect(schema).toContain("calls: PublicRunCallsSchema.optional()");
    // Only AIs from one company took part: a flag only, added at each read from the debate's first run's receipt, never sealed in
    // the snapshot.
    expect(schema).toContain("one_company: z.literal(true).optional()");
    // The newest report is older than a change on the page: a flag only, worked out at each read, never sealed in the snapshot.
    expect(schema).toContain("report_older: z.literal(true).optional()");
    // The owner's decision of 30 Nov 2026 (design frames PublicDebate and PublicDebateSignedIn): the page's upvote count, a number
    // only and never who, last and optional. It is never sealed in the snapshot: the read route adds it at each read.
    expect(schema).toContain("vote_count: z.number().int().nonnegative().optional()");
    // Details were taken out before it was published (0301): a flag only, never which or where, added at each read, never sealed in the snapshot.
    expect(schema).toContain("details_taken_out: z.literal(true).optional()");
    // What the digs gave back, worked out by the API at each read from the page's own copies, never sealed in the snapshot: the cards
    // under the main question a dig took (a card's place, the added path's reference, a result word) and what would change the answer
    // now (texts the page already shows, a place, a path reference). Their own strict schemas in dig-result.ts, pinned below.
    expect(schema).toContain("dug_cards: DugCardsSchema.optional()");
    expect(schema).toContain("open_now: OpenNowSchema.optional()");
    // Stage 1 "one answer": the thing the person asked for, as the answer, optional (old snapshots parse), its own strict schema in
    // end-game.ts: the texts the AIs wrote, the person's chosen answer, the pages it builds on, fixed codes and the harm mark. No run,
    // account, model or amount of money.
    // Once staff corrected its text, the corrected shape instead: the two texts as corrected and none of the structure.
    expect(schema).toContain("end_game: z.union([EndGameSchema, CorrectedEndGameSchema]).optional()");
    // The advice line of a page that serves no end game now: a fixed yes, worked out at each read, never sealed in the snapshot.
    expect(schema).toContain("advice_line: z.literal(true).optional()");
    // That no AI could check the answer shown: a fixed yes, worked out at each read, never sealed in the snapshot.
    expect(schema).toContain("answer_unchecked: z.literal(true).optional()");
    expect([...schema.matchAll(/^  ([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["public_ref", "author_pseudonym", "question", "published_at", "answer", "story_short", "language", "floor", "map_view", "contributions", "main_answer_update", "author_name_gone", "changed_after_review", "reports", "branches", "reading_level", "calls", "details_taken_out", "one_company", "other_company_checked", "report_older", "vote_count", "dug_cards", "open_now", "end_game", "advice_line", "answer_unchecked"]);
    // Their schemas: every level strict, their keys pinned, nothing owner-only, no run, account, model or amount.
    const digResult = await read("packages/contract/src/dig-result.ts");
    const slice = (from: string, to: string) => digResult.slice(digResult.indexOf(from), digResult.indexOf(to));
    const openNow = slice("export const OpenNowItemSchema", "export type OpenNowItem =");
    const stillOpen = slice("export const DigStillOpenSchema", "export type DigStillOpen =");
    const dugCard = slice("export const DugCardSchema", "export type DugCard =");
    expect(openNow.match(/\.strict\(\)/gu)).toHaveLength(2);
    expect(stillOpen.match(/\.strict\(\)/gu)).toHaveLength(1);
    expect(dugCard.match(/\.strict\(\)/gu)).toHaveLength(1);
    expect([...openNow.matchAll(/(?:\{ |, |^\s+)([a-z_]+): /gmu)].map((match) => match[1]))
      // A still-open point carries the place a dig of it sends ("open:<path>"), a map reference as a card's place is.
      .toEqual(["kind", "text", "would_settle", "under", "place", "kind", "place", "text"]);
    expect([...stillOpen.matchAll(/^\s+([a-z_]+):/gmu)].map((match) => match[1])).toEqual(["text", "would_settle"]);
    expect([...dugCard.matchAll(/^\s+([a-z_]+):/gmu)].map((match) => match[1])).toEqual(["place", "position_ref", "result"]);
    for (const part of [openNow, stillOpen, dugCard]) {
      for (const forbidden of [...ownerOnly, "run_id", "model", "provider", "maker", "micros", "price", "writer", "checker"]) expect(part, forbidden).not.toContain(forbidden);
    }
    const floorStart = disclosure.indexOf("export const AnswerFloorSchema");
    const floorEnd = disclosure.indexOf("export type AnswerFloor =");
    expect(floorStart).toBeGreaterThan(-1);
    expect(floorEnd).toBeGreaterThan(floorStart);
    const floorSchema = disclosure.slice(floorStart, floorEnd);
    expect(floorSchema).toContain(".strict()");
    expect([...floorSchema.matchAll(/^\s*([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["verdict_state", "leading_node_id", "basis_incomplete"]);
    for (const forbidden of [...ownerOnly, "reason", "model", "provider", "writer", "checker", "cut_short", "digest"]) {
      expect(floorSchema).not.toContain(forbidden);
    }
    // Debate shape P2c (fix wave, Task 11 follow-up): the map view's own keys are pinned like the floor's, both
    // levels strict, so a new field (a maker, a count, a mark, a map id) needs a deliberate edit here.
    const mapViewStart = mapView.indexOf("export const DebateMapViewSchema");
    const mapViewEnd = mapView.indexOf("export type DebateMapView =");
    expect(mapViewStart).toBeGreaterThan(-1);
    expect(mapViewEnd).toBeGreaterThan(mapViewStart);
    const mapViewSchema = mapView.slice(mapViewStart, mapViewEnd);
    expect(mapViewSchema.match(/\.strict\(\)/gu)).toHaveLength(2);
    expect([...mapViewSchema.matchAll(/^\s*([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["positions", "node_id", "answer", "also_raised"]);
    for (const forbidden of [...ownerOnly, "maker", "raised_by", "count", "mark", "map_id", "model", "provider", "reason"]) {
      expect(mapViewSchema, forbidden).not.toContain(forbidden);
    }
    // Task M6 (fix round 2): the public list's summary is pinned the same way, so a new field needs a
    // deliberate edit here. The floor rides on it as its label only (`floor_verdict`): never the
    // position, the thin-basis flag or the owner-only cause.
    const summaryStart = contract.indexOf("export const PublicDebateSummarySchema");
    const summaryEnd = contract.indexOf("export type PublicDebateSummary =");
    expect(summaryStart).toBeGreaterThan(-1);
    expect(summaryEnd).toBeGreaterThan(summaryStart);
    const summarySchema = contract.slice(summaryStart, summaryEnd);
    expect(summarySchema).toContain(".strict()");
    // The owner's decision of 30 Nov 2026 (design frame LibraryPublic): the row's "how sure" mix, counts only, in its own strict
    // shape (web.ts), counted by the page's own rule.
    expect(summarySchema).toContain("trust_counts: PublicTrustCountsSchema.optional()");
    // The row's totals line: the page's own totals (counts only, run-calls.ts RunTotals), so the row and its page say one line.
    expect(summarySchema).toContain("totals: RunTotalsSchema.optional()");
    // The Debates library's languages (11 Dec 2026): the debate's language, a language code only, last.
    expect(summarySchema).toContain("language: PublicDebateLanguageSchema.optional()");
    // Whether the answer its page shows now was rewritten by a dig of one company: a yes alone, from the page, last.
    expect(summarySchema).toContain("main_answer_one_company: z.literal(true).optional()");
    expect(summarySchema).toContain("  one_company: z.literal(true).optional()");
    expect(summarySchema).toContain("answer_unchecked: z.literal(true).optional()");
    expect([...summarySchema.matchAll(/^  ([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["public_ref", "author_pseudonym", "question", "published_at", "models", "verdict", "confidence_band", "floor_verdict", "vote_count", "trust_counts", "totals", "language", "main_answer_one_company", "one_company", "answer_unchecked"]);
    for (const forbidden of [...ownerOnly, "leading_node_id", "basis_incomplete", "floor_reason"]) {
      expect(summarySchema).not.toContain(forbidden);
    }
    // The row's mix is pinned the same way: strict, the four trust words and the points not checked, nothing else.
    const web = await read("packages/contract/src/web.ts");
    const trustStart = web.indexOf("export const PublicTrustCountsSchema");
    const trustEnd = web.indexOf("export type PublicTrustCounts =");
    expect(trustStart).toBeGreaterThan(-1);
    expect(trustEnd).toBeGreaterThan(trustStart);
    const trustSchema = web.slice(trustStart, trustEnd);
    expect(trustSchema).toContain(".strict()");
    expect([...trustSchema.matchAll(/^  ([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["sure", "sure_for_case", "still_argued", "didnt_hold", "unchecked", "same_company_agreed"]);
    for (const forbidden of [...ownerOnly, "node", "score", "strength", "model", "maker", "claim"]) {
      expect(trustSchema, forbidden).not.toContain(forbidden);
    }
    const storyStart = story.indexOf("export const PublicStoryShortSchema");
    const storyEnd = story.indexOf("export type PublicStoryShort =");
    expect(storyStart).toBeGreaterThan(-1);
    expect(storyEnd).toBeGreaterThan(storyStart);
    const storySchema = story.slice(storyStart, storyEnd);
    expect(storySchema).toContain(".strict()");
    // Final review, Important 2: `double_checked`, an optional boolean set only
    // for a story the checker was not fully satisfied with, so the public page
    // shows the same gentle catalogue line as the owner's page and the PDF. It
    // is a flag, never the checker's own text.
    expect([...storySchema.matchAll(/^\s*([a-z_]+):/gmu)].map((match) => match[1]))
      .toEqual(["headline", "summary", "confidence", "paths", "change", "reviewer_note", "double_checked"]);
    expect(storySchema).toContain("double_checked: z.boolean().optional()");
    for (const forbidden of [
      ...ownerOnly, "answer_version", "reservation", "point_numbers", "verdict_basis", "storyteller",
      "checker", "lineage", "pack", "fingerprint", "shape_id", "long", "rounds", "written_at", "why"
    ]) expect(storySchema).not.toContain(forbidden);
    // The question's language is not private; it is published once, on the
    // snapshot itself (above), never inside the short story.
    expect(storySchema).not.toContain("language");
    expect(api).toContain('GET /v1/public/debates/{id}');
    expect(api).not.toContain('GET /v1/public/debates/{id}/inspection');
    expect(api).not.toContain('GET /v1/public/debates/{id}/ledger-digest');
    expect(api).not.toContain('GET /v1/public/debates/{id}/events');
  });

  it("ships the deliberate controls and public-only reader in the UI composition", async () => {
    const [applicationControl, applicationHome, applicationPublic, englishHome, englishPublic] = await Promise.all([
      read("apps/ui/components/PublicationControl.tsx"),
      read("apps/ui/app/page.tsx"),
      read("apps/ui/app/public/debate/[id]/page.tsx"),
      readFile(join(process.cwd(), "apps/ui/messages/en/home.json"), "utf8"),
      readFile(join(process.cwd(), "apps/ui/messages/en/public.json"), "utf8")
    ]);
    const englishHomeCatalog = JSON.parse(englishHome) as Readonly<Record<string, string>>;
    const englishPublicCatalog = JSON.parse(englishPublic) as Readonly<Record<string, string>>;
    for (const control of [applicationControl]) {
      expect(control).toContain("<SecurityConfirmation");
    expect(control).toContain("authorization={{action,target_run_id:runId}}");
      // The press is the one shared publish (lib/publication/publishDebate.ts), with the confirmed grant.
      expect(control).toContain("publishDebate(client, runId, result.step_up_grant.token)");
      expect(await read("apps/ui/lib/publication/publishDebate.ts")).toContain("client.publishRun(runId, grantToken)");
      expect(control).not.toContain("unpublishRun");
      expect(control).toContain('type="checkbox"');
      expect(control).toContain('t(catalog, "public.publication.publishWarning")');
      expect(englishPublicCatalog["public.publication.publishWarning"]).toBe(
        "Publishing makes this debate readable by anyone and may allow search engines to index it. " +
        "Publishing is for good: you cannot take it back, and anyone with credit can add to it. " +
        "If you erase your account your name comes off it, and personal details in the text are removed if you ask."
      );
    }
    // The home surface fetches the published list and states the indexing
    // warning; the row component owns the per-debate public link.
    const publicRows = await read("apps/ui/components/DebatesBuffer.tsx");
    for (const home of [applicationHome]) {
      expect(home).toContain("readPublicDebates(50, 0)");
      expect(home).toContain('t(catalog, "home.publicDebates")');
      expect(englishHomeCatalog["home.publicDebates"]).toBe("Public debates");
      expect(home).toContain("PublicDebatesBuffer");
      expect(home).toContain('t(catalog, "home.publicIndexingNotice")');
      expect(englishHomeCatalog["home.publicIndexingNotice"]).toBe(
        "Published debates may be indexed by search engines, and copies may remain elsewhere."
      );
    }
    expect(publicRows).toContain("/public/debate/");
    expect(publicRows).toContain("author_pseudonym");

    // RESTORED 2026-09-20. Merge 690ebe14 resolved this file by taking one side
    // whole and discarded 10 of 10 lines of the branch side, among them the two
    // STRUCTURAL laws below. What survived is presence only, so a home page that
    // printed the indexing disclosure five times, above the list, satisfied this
    // contract completely. A discarded test cannot notice its own absence, and
    // the one other guard on this property (tests/render/t3-library.test.tsx) is
    // itself red because the same merge dropped the `data-library-row` attribute
    // it selects on -- so the law was guarded by a red test and nothing else.
    //
    // ADAPTED, not pasted. The discarded lines anchored on an inline
    // `published.items.map` and the `</article>` that closed each card. That
    // markup is gone for a real reason: the rows moved into
    // apps/ui/components/DebatesBuffer.tsx and the page now composes
    // `<PublicDebatesBuffer debates={published.items} />` inside `div.libList`.
    // The laws are therefore expressed against the list CONTAINER that replaced
    // the inline map. Both indices are pinned > -1 so the ordering cannot decay
    // into the vacuous shape swept in round 3: indexOf returns -1 for a missing
    // needle, and -1 is less than every real position.
    const disclosure = 't(catalog, "home.publicIndexingNotice")';
    const cardListStart = applicationHome.indexOf("<PublicDebatesBuffer");
    // The redesign (build/app/screens/20-lists-report.js, LibraryPublic, 28 Nov 2026): the list is the design's card list with
    // no wrapper of its own, and the note follows it; the list ends where its element closes.
    const cardListEnd = applicationHome.indexOf("/>", cardListStart);
    const disclosureAt = applicationHome.indexOf(disclosure);
    expect(cardListStart).toBeGreaterThan(-1);
    expect(cardListEnd).toBeGreaterThan(cardListStart);
    expect(disclosureAt).toBeGreaterThan(-1);
    // LAW 1 — stated exactly once, so the page cannot repeat the warning.
    expect(applicationHome.match(/t\(catalog, "home\.publicIndexingNotice"\)/g) ?? [])
      .toHaveLength(1);
    // LAW 2 — stated AFTER the card list, so it reads as a note on the list.
    expect(disclosureAt).toBeGreaterThan(cardListEnd);
    const applicationPublicClient = await read("apps/ui/app/public/debate/[id]/PublicDebatePageClient.tsx");
    for (const page of [applicationPublic + applicationPublicClient]) {
      expect(page).toContain("readPublicDebate(id)");
      expect(page).toContain("PublicAnswerDisclosure");
      for (const forbidden of ["readInspection", "readLedgerDigest", "readEvents", "memory_disclosure"]) {
        expect(page).not.toContain(forbidden);
      }
    }
  });

  it("a public dig's path carries its points, their sources and its checked points: strict, optional, no word or score", async () => {
    const web = await read("packages/contract/src/web.ts");
    const contribution = web.slice(web.indexOf("export const PublicContributionSchema"), web.indexOf("export type PublicContribution ="));
    const digPath = contribution.slice(contribution.indexOf("dig_paths: z.array(z.object({"), contribution.indexOf("}).strict()).max(WEB_CONTRACT_LIMITS.pathsMax).optional()"));
    expect([...digPath.matchAll(/^\s+([a-z_]+): /gmu)].map((match) => match[1])).toEqual(["position_ref", "line", "fate", "points", "sources", "checked"]);
    // The "checked on the web" mark: a point's place and the code of the page its locator names, its own strict schema, optional so every
    // contribution stored before it parses and marks nothing, never empty, never a trust word, a review or a score.
    expect(digPath).toContain("checked: z.array(PublicDigCheckedPointSchema).min(1).max(WEB_CONTRACT_LIMITS.publicPointsMax).optional()");
    const mark = web.slice(web.indexOf("export const PublicDigCheckedPointSchema"), web.indexOf("export type PublicDigCheckedPoint ="));
    expect(mark.match(/\.strict\(\)/gu)).toHaveLength(1);
    expect([...mark.matchAll(/^\s+([a-z_]+): /gmu)].map((match) => match[1])).toEqual(["place", "extract_id"]);
    for (const forbidden of ["trust", "review", "score", "outcome", "agree", "model"]) {
      expect(digPath.replace(/\/\/.*$/gmu, ""), forbidden).not.toContain(forbidden);
      expect(mark, forbidden).not.toContain(forbidden);
    }
    // One rule decides which marks are drawn (each names a listed page that cites the point; none on a result resting on reasoning
    // alone): the runner seals, the API copies and serves, and the page draws only those.
    expect(web).toContain("export function publicDigCheckedPoints(");
    const [copy, page, climb] = await Promise.all([read("apps/api/src/public-tree.ts"), read("apps/ui/lib/v4/publicPage.ts"), read("apps/runner/src/path-climb.ts")]);
    expect(copy.match(/publicDigCheckedPoints\(/gu)).toHaveLength(2);
    expect(page).toContain("publicDigCheckedPoints(path, basis)");
    expect(climb).toContain("publicDigCheckedPoints(");
  });

  it("the public dig's page read is told apart as unavailable: main.ts passes the caller's wish on, which its type alone would let it drop", async () => {
    const main = await read("apps/api/src/main.ts");
    const publicTree = main.slice(main.indexOf("publicTree: {"));
    const wired = publicTree.slice(0, publicTree.indexOf("readOwnLateReports"));
    expect(wired).toContain("publications.readPublicDebate(publicationRef, read)");
    // Without the mark no earlier read ever stands in: optional in the type, wired here.
    expect(wired).toContain("publicReviewRepository.readPageMark(publicationRef)");
  });
});
