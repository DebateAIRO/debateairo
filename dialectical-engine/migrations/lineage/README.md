# Migration lineage: dev's sealed recipe, dev's 0110, then a chain of forward steps

Dev's lineage is sealed: `auth-dev-20261006.json` (the recipe), `verify-effective-capabilities.sql`, 0108 with
`auth-dev-preview-20261006-forward108.json` and `verify-auth108-recovery-bindings.sql`, and `../compatibility/`. Their
bytes never change. Dev's 0110 (#101, account deletion) is merged too and never changes either:
`0110_account_erasure_public_debates.sql`, `auth-dev-preview-20261006-forward110.json`,
`verify-dpd110-erasure-bindings.sql` and its own loader `packages/db/src/migration-forward110.ts`, applied by `migrate()`
right after 0108. 0110 keeps the sealed verifier in force (it runs it after its SQL, and its manifest names it as its
base verifier).

Every migration after 0110 is a forward step in an ordered chain anchored on 0110; 0111 (NETOPIA, PR-54, PR-58) is the
first, the auth DB batch (0112, below) the second, Part C's prices (0113, below) the third, role rotation (0114,
below) the fourth, the data export (0115, V-41) the fifth, the mail locale (0116, below) the sixth, the debate shape's map (0117, below) the seventh, the language check (0118, below) the eighth, the reclaim resume (0119, below) the ninth, the reply measures (0120, below) the tenth, the engine verdict (0121, below) the eleventh, the engine's map answer step (0122, below) the twelfth, the side-by-side releases (0123, below) the thirteenth, the settings activation (0124, below) the fourteenth, the Italy-specific approval (0125, below) the fifteenth, the synthesis check (0126, below) the sixteenth, the publication review (0127, below) the seventeenth, the threat reports (0128, below) the eighteenth, the support answer scope (0129, below) the nineteenth, row-level security (0130, below) the twentieth, the V4 account memory (0131, below) the twenty-first, the web evidence store (0132, below) the twenty-second, the investigations (0133, below) the twenty-third, the dig model with the month pause (0134, below) the twenty-fourth, the dig picks (0135, below) the twenty-fifth, the investigation reports (0136, below) the twenty-sixth, the public debates (0137, below) the twenty-seventh, the tree updates (0138, below) the twenty-eighth, the passage retention (0139, below) the twenty-ninth, the funded spend kinds (0140, below) the thirtieth, the path suggestions (0141, below) the thirty-first, the team's one limit (0142, below) the thirty-second, the hand-over (0143, below) the thirty-third, the small AI's quota charge (0144, below) the thirty-fourth, the pages waiting after "Add to researched" (0145, below) the thirty-fifth, the Owner's allowances for team members (0146, below) the thirty-sixth, the public tree (0147, below) the thirty-seventh, an erased account keeping its public debates (0148, below) the thirty-eighth, a funded person's public report in the team's month (0149, below) the thirty-ninth, a public debate under review (0150, below) the fortieth, the Report button with the sealed originals' six months (0151, below) the forty-first and a reporter's own reports in their export with what the AI checks on public rows used (0152, below) the forty-second, a finished dig's mark (0153, below) the forty-third, Iceland and Liechtenstein in the Region list (0154, below) the forty-fourth, the owner's two writes on their own answer (0155, below) the forty-fifth, the moderation notice (0156, below) the forty-sixth, the moderation statements (0157, below) the forty-seventh, the small AIs before Start in the person's quota (0158, below) the forty-eighth, the chosen paths sealed per run (0159, below) the forty-ninth, the path results per run (0160, below) the fiftieth, the path progress per run (0161, below) the fifty-first, the saved questions (0162, below) the fifty-second, the carry-on digs without a live sign-in (0163, below) the fifty-third, a dig under the main question updating the main answer (0164, below) the fifty-fourth, a failed question giving back its path-list charge (0165, below) the fifty-fifth, a later main-answer version revising the newest one, whichever table holds it (0166, below) the fifty-sixth, a visitor's report of a public debate carried by a run of their own (0167, below) the fifty-seventh, a debate an update set aside continuing where it stopped (0168, below) the fifty-eighth, the runner reading which settings are switched on (0169, below) the fifty-ninth, the daily outbound mail limit (0170, below) the sixtieth, the security review's fixes in the database (0171, below) the sixty-first, the moderation notice fixes (0172, below) the sixty-second, the check's answer on a report a person already closed (0173, below) the sixty-third, 0150's staff review door without a ground closed to the runtime (0174, below) the sixty-fourth, the statement to a debate's author saying an AI read the report first only for a verdict (0175, below) the sixty-fifth, everyone told "until the review ends" hearing how it ended (0176, below) the sixty-sixth, an erased account's owner reference leaving its debates (0177, below) the sixty-seventh, the security fixes of audit run 3 (0178, below) the sixty-eighth, the three recovery notice due indexes (0179, 0180 and 0181, below) the sixty-ninth to seventy-first, the MFA recovery control user index (0182, below) the seventy-second, a sign-up not finished within 24 hours being deleted (0183, below) the seventy-third, and the staff re-key permit (0184, below) the seventy-fourth, and the reader of the release switches (0185, below) the seventy-fifth, and the preview's approved buyers (0186, below) the seventy-sixth, and the passkeys a sign-in after the first step may use (0187, below) the seventy-seventh, and the recovery permit (0188, below) the seventy-eighth, and a Free debate the publication check kept private (0189, below) the seventy-ninth, and the check deleting a public debate with the Free sweep reading past waiting debates (0190, below) the eightieth, and the Owner adding a buyer with the security key alone (0191, below) the eighty-first, and the sign-up country read for prices (0192, below) the eighty-second, and a Google sign-in connecting to its account by itself (0193, below) the eighty-third, and upvotes on public debates (0194, below) the eighty-fourth, and where each report on a public debate stands (0195, below) the eighty-fifth, and a dig's last step getting another try (0196, below) the eighty-sixth, and a private dig's rewrite getting another try (0197, below) the eighty-seventh, and the report by email (0198, below) the eighty-eighth, and a passkey added right after a sign-in (0199, below) the eighty-ninth, and sign in with an emailed code (0200, below) the ninetieth, and a new passkey waits (0201, below) the ninety-first, and one dig per card under a public debate's main question (0202, below) the ninety-second, and a session survives a change of its browser line (0203, below) the ninety-third, and what the person's own lists need (0204, below) the ninety-fourth, and the publication check's record holds a refusal for personal details (0205, below) the ninety-fifth, and a refusal says why, and a public report's reservation (0206, below) the ninety-sixth, and what a debate really cost in AI money (0207, below) the ninety-seventh, and remember this device (0208, below) the ninety-eighth, and a gate re-opened from the Team page (0209, below) the ninety-ninth, and the indexes by debate (0210 to 0230, below) the hundredth to the one hundred and twentieth, and a session checked without a write (0231, below) the one hundred and twenty-first, and the list of public debates (0232, below) the one hundred and twenty-second, and the refusal record (0233, below) the one hundred and twenty-third, and the Owner's AI problems (0234, below) the one hundred and twenty-fourth, and reading the AIs' work (0235, below) the one hundred and twenty-fifth, and every AI call of one debate (0236, below) the one hundred and twenty-sixth, and publishing waits for its checks (0237, below) the one hundred and twenty-seventh, and cache writes (0238, below) the one hundred and twenty-eighth, and the backups the AI reads missed (0240, below) the one hundred and twenty-ninth, and the export's improve setting and publish waits (0241, below) the one hundred and thirtieth, and late, not lost (0242, below) the one hundred and thirty-first, and what a debate was expected to take (0243, below) the one hundred and thirty-second, and the key touch unlocks the team tools (0245, below) the one hundred and thirty-third, and the call records by debate (0246, below) the one hundred and thirty-fourth, and deleting a debate takes its digs (0247, below) the one hundred and thirty-fifth, and a dig is deleted alone only when the rule allows it (0248, below) the one hundred and thirty-sixth, and the list of public debates by language (0249, below) the one hundred and thirty-seventh, and one check for a dig, with a proposed version (0250, below) the one hundred and thirty-eighth, and the help chat's settings read by their own rows (0251, below) the one hundred and thirty-ninth, and the help chat's saved conversations (0252, below) the one hundred and fortieth, and a failed debate keeps its texts (0253, below) the one hundred and forty-first, and a failure says what and where (0254, below) the one hundred and forty-second, and nothing typed at Start (0255, below) the one hundred and forty-third, and a private copy of a public debate (0256, below) the one hundred and forty-fourth, and failed tasks and Reopen (0257, below) the one hundred and forty-fifth, and the failed task's door and the team alarms (0258, below) the one hundred and forty-sixth, and a report's story served not checked (0259, below) the one hundred and forty-seventh, and a dig's rewrite and a report's answer served not checked (0260, below) the one hundred and forty-eighth, and the end of a debate that cannot continue (0261, below) the one hundred and forty-ninth, and a private copy's way out (0262, below) the one hundred and fiftieth, and the public join refuses a private dig (0263, below) the one hundred and fifty-first, and the list of a person's private copies (0264, below) the one hundred and fifty-second, and a private copy when its public debate is hidden or closed (0265, below) the one hundred and fifty-third, and a private copy's material by review revision (0266, below) the one hundred and fifty-fourth, and support hearing of a set-up fault and what the site paid (0267, below) the one hundred and fifty-fifth, and a skipped turn on the team's list (0268, below) the one hundred and fifty-sixth, and a private copy after a review (0269, below) the one hundred and fifty-seventh, and how long a debate takes (0270, below) the one hundred and fifty-eighth, and a private copy's loose ends (0271, below) the one hundred and fifty-ninth, and a private copy's dig check (0272, below) the one hundred and sixtieth, and a gate re-opened from the Team page, OpenAI's too (0273, below) the one hundred and sixty-first, and when a running debate is usually ready (0274, below) the one hundred and sixty-second, and a one-company debate's points checked by the same company (0275, below) the one hundred and sixty-third, and what an open page is told the moment it changes (0276, below) the one hundred and sixty-fourth, and what was made before Start comes back when we stop the debate (0277, below) the one hundred and sixty-fifth, and Deletes by debate (0278, below) the one hundred and sixty-sixth, and a waiting debate or dig started in the new release on the same run (0279, below) the one hundred and sixty-seventh, and the result a debate hands over (0280, below) the one hundred and sixty-eighth, and the result on a public page (0281, below) the one hundred and sixty-ninth, and the counts of each minute (0282, below) the one hundred and seventieth, and what was given back counts when the debate finishes (0292, below) the one hundred and seventy-first, and a person taking back a debate or a dig that waits (0293, below) the one hundred and seventy-second, and a debate or dig that waits for AIs (0294, below) the one hundred and seventy-third, and a person's Delete as a request the site keeps (0295, below) the one hundred and seventy-fourth, and Make public is a request (0296, below) the one hundred and seventy-fifth, and several cards of a public debate in one dig, and which cards are being dug (0297, below) the one hundred and seventy-sixth, and the team hears of work that waits too long (0298, below) the one hundred and seventy-seventh, and the email of a debate that waits (0300, below) the one hundred and seventy-eighth, and a cleaned version is kept (0301, below) the one hundred and seventy-ninth, and one dig per open point of a public page (0302, below) the one hundred and eightieth, and an open point held as a card is (0303, below) the one hundred and eighty-first. A step is added with new files only; NNNN is its number, the step before's number plus one:

1. `migrations/NNNN_<name>.sql`: the SQL, forward-only and replayable.
2. A manifest in `lineage/`, shaped like `billing-netopia-forward111.json`: its version, the recipe's SHA-256,
   `previous` = the name, manifest SHA-256 and EFFECTIVE verifier SHA-256 of the step before (after 0303: 0303,
   `public-open-point-hold-forward0303.json`, and `verify-effective-capabilities-130.sql`, which supersedes 0111's,
   which 0112 to 0129 keep; 0131 to 0303 keep 0130's),
   and its own migration and verifier. (0111's own `previous` is 0110: `auth-dev-preview-20261006-forward110.json`
   and the sealed `verify-effective-capabilities.sql`.)
3. A new verifier `lineage/verify-effective-capabilities-NNNN.sql` only when the step adds billing relations or
   functions: copy the previous verifier and extend its closed lists. Otherwise the manifest names the previous one
   (as `auth-db-batch-forward.json` does).
4. A loader in `packages/db/src/`, in the style of `packages/db/src/migration-forward111.ts` or
   `packages/db/src/migration-forward-auth-db-batch.ts` (exact keys, fixed version and name, digests checked, its own
   refusal prefix, its postcondition evidence, and a `replayVerifierSql` when it carries checks of its own).
5. One loader entry: append it LAST to `STEPS` in `packages/db/src/migration-forward-chain.ts`.
6. On the preview the step is applied only by the native operator's `apply-and-plan` (with the owner's yes); its `verify`,
   `publish` and every start refuse while the step, or dev's 0110, is pending (`deploy/preview-auth-dev/v1/README.md`).
7. The SQL file's leading comment block carries its n1 header lines (side-by-side spec §5, "The N-1 rule"; below):
   `-- n1: expand` for every step after 0123 (only a drained upload, like 0123, may say `-- n1: drained`), and
   `-- n1: keeps-verifier` exactly when step 3 made no new verifier. CI's N-1 audit (`tools/orphan-audit`
   `auditMigrationN1Compatibility`, run by `auditSourceRules` on every `migrations/*.sql`; GitHub workflow
   `security.yml`, job `verify`, step `pnpm run test:ci-gate`, which runs `tests/architecture/migration-n1-audit.test.ts`
   and `scaffold.test.ts`) refuses a missing or wrong header, a `keeps-verifier` line the manifest contradicts, and,
   in an expand step, anything the release before cannot run beside. The SQL is read in one lexer pass (comments,
   literals, quoted names and dollar bodies in source order); a function body is not read (it runs when called), a
   `DO` body is (it runs when the step applies). A table or view is new only when this step creates it and no earlier
   step did; everything else is existing. Refused in an expand step:
   - `DROP`, `RENAME`, a column type change, `SET NOT NULL`, `ADD COLUMN … NOT NULL` without `DEFAULT`;
   - `REVOKE` on an existing object (an earlier function's name counts, even beside a new overload) and
     `CREATE OR REPLACE` of an earlier function or view (a new one supersedes it);
   - on an existing table: a new trigger, `ENABLE`/`DISABLE TRIGGER`, any row-level-security change or policy, a
     rule, and an `ADD CONSTRAINT` that is not `NOT VALID` or adds `UNIQUE`, `PRIMARY KEY` or `EXCLUDE`;
   - every strong lock on an existing table: `CREATE INDEX` without `CONCURRENTLY`, `VALIDATE CONSTRAINT` in the step
     that adds it, `UPDATE` / `DELETE` / `INSERT … SELECT`, `ADD COLUMN` with a default other than a constant (a
     literal, a number, `TRUE`/`FALSE`/`NULL`, `now()`, `CURRENT_TIMESTAMP`, each optionally cast) or a generated or
     serial value, `SET LOGGED` / `UNLOGGED` / `TABLESPACE`; and anywhere `TRUNCATE`, `LOCK TABLE`, `CLUSTER`,
     `VACUUM FULL`, `REINDEX` and `REFRESH MATERIALIZED VIEW` without `CONCURRENTLY`.
   A `-- n1: reviewed <reason>` line directly above a statement, the reason saying why the older release is
   unaffected, admits exactly four things: `DROP TRIGGER IF EXISTS t ON x` followed by `CREATE TRIGGER t … ON x`;
   `ALTER TABLE x DROP CONSTRAINT IF EXISTS c` followed by `ALTER TABLE x ADD CONSTRAINT c … NOT VALID` (same name,
   same table; on a table the step creates neither pair needs the line); any other `ADD CONSTRAINT … NOT VALID` on an
   existing table (a new restriction its writes meet); and a `DO` block that runs `EXECUTE` (its other statements are
   still read). A reviewed line without a reason is refused like a misspelled declaration. Files up to
   `0122_engine_map_check.sql` predate the rule and are not audited; their count is pinned
   (`N1_GRANDFATHERED_COUNT`), so a file slipped in before the cut-off is refused too.

`migrate()` then runs the base recipe, 0108, the sealed verifier and 0110 as before, then each pending step in order:
its SQL, its verifier, its ledger row and its receipt in `public.debateai_schema_migration_step`. A database at 0108
without 0110 gets 0110, then the chain. On a later run the verifier of the last applied step replaces the sealed one,
and applied steps are checked by their receipts and postconditions, never run again. A chain step recorded without 0110 is refused
(`MIGRATION_LINEAGE_REFUSED FORWARD_CHAIN_BASE`).

## The auth database batch (0112)

The second chain step, after NETOPIA's 0111.

- SQL: `../0112_auth_db_batch.sql` (design: `docs/superpowers/specs/2026-10-09-auth-db-batch-design.md`).
- Manifest: `auth-db-batch-forward.json` — its version, the recipe's SHA-256, `previous` (0111: its name,
  `billing-netopia-forward111.json`'s SHA-256 and the SHA-256 of 0111's effective verifier), its migration, the
  effective-capability verifier it keeps (it adds no billing object, so this is 0111's
  `verify-effective-capabilities-111.sql`, unchanged) and `supplementalVerifier`.
- Supplemental verifier: `verify-auth-db-batch.sql` — run inside the step's postcondition evidence and on every
  replay (below); refuses any drift of the security properties the step promises.
- Loader: `packages/db/src/migration-forward-auth-db-batch.ts` (exact keys, digests checked,
  `MIGRATION_FORWARD_AUTH_DB_BATCH_*` refusals, postcondition digest of every function, constraint, column and role it
  creates or replaces). Its number lives only in the SQL file name, the manifest and the loader's `NAME`/`PREVIOUS`.

## Part C's prices (0113)

The third chain step, after the auth DB batch's 0112 (spec 2026-10-05 §2.16.6). It was built after 0111 and re-chained
after 0112 when it merged with dev at 7db4a7b72, keeping its number, the next free one.

- SQL: `../0113_billing_price_currencies.sql` — the quote's `currency` column, the charge's currency CHECK widened to
  USD, EUR and RON, and CREATED's `data.currency` CHECK.
- Manifest: `billing-price-currencies-forward0113.json` — its version, the recipe's SHA-256, `previous` (0112: its
  name, `auth-db-batch-forward.json`'s SHA-256 and the SHA-256 of the effective verifier 0112 keeps, 0111's
  `verify-effective-capabilities-111.sql`), its migration, and that same verifier as its own (it adds no billing
  relation and no function).
- No supplemental verifier and no `replayVerifierSql`: its checks are its postcondition digest (the quote's column and
  the three CHECKs), which every later `migrate()` compares.
- Loader: `packages/db/src/migration-forward0113.ts` (exact keys, digests checked, `MIGRATION_FORWARD0113_*` refusals),
  appended last to `STEPS`. Unlike the batch's, its number is in many places: the SQL's file name, header comment,
  `$billing_0113_requires$` guard label and `BILLING_0113_REQUIRES_0111` refusal; the manifest's file name and
  `version`; the loader's file name, its `loadForward0113` (imported by `migration-forward-chain.ts`), its `NAME`,
  `VERSION` and `MANIFEST_PATH`, and the `MIGRATION_FORWARD0113_` prefix; and the tests that pin the chain. A renumber
  follows C1's recipe: rename every file and constant that carries the number, recompute the manifest's migration
  digest, and re-pin the chain lists.

## Role rotation (0114)

The fourth chain step, after Part C's 0113 (spec `docs/superpowers/specs/2026-10-11-role-rotation-design.md`, Part 3):
`0114_role_rotation.sql`, `role-rotation-forward0114.json`, `packages/db/src/migration-forward0114.ts`. It creates
`core.run_role_rotation` (insert-once, immutable; the four picked roles and the eligible model ids), adds
`serve.answer_story.storyteller_repairs`, and gives `serve.serve_disclosure` a fallback reason per role
(`writer_fallback_reason`, `checker_fallback_reason`: MONEY or ROLE_UNAVAILABLE), replacing 0076's one reason rule with
the per-role one (Task 11). No billing relation or function, so `verify-effective-capabilities-111.sql` stays the
verifier in force; no `replayVerifierSql`: its checks are its postcondition digest (the pin table's 16 columns, the
story column, the two disclosure columns and the twelve CHECKs, with 0076's replaced rule absent). If `origin/dev` takes 0114 first, renumber this step at merge time
(its manifest, loader name and `previous` follow), as C1's recipe above says.

## Mail locale (0116)

The sixth chain step, after the data export's 0115 (mission email-locale, S01-C05; SPEC-v3 R-11, D-95, V-20 and V-22):
`0116_mail_locale.sql`, `mail-locale-forward0116.json`, `packages/db/src/migration-forward0116.ts`. It also defines the erasure worker's reader `identity.account_erasure_schedule_locale` (C11.6, D-108) and its per-claim reader `identity.account_erasure_notification_mail_locale(uuid,uuid)` (C18.2, D-120; the claim function keeps its 0040 signature). It adds `mail_locale`
to the five queued-mail tables and to `identity.social_flow`, a BEFORE INSERT fill (`identity.fill_mail_locale`: the
transaction's setting when the INSERT names no value) and a BEFORE INSERT guard (`identity.require_mail_locale`:
MAIL_LOCALE_MISSING for a NULL or an unknown value). It redefines seven writers, four readers and the two social functions.
It does NOT redefine the six bodies that applied steps pin: `password_reset_start` (108), `schedule_account_erasure` with
five arguments and `prepare_account_erasure` (110), and `mfa_recovery_notice_event`, `mfa_recovery_begin_wait` and
`mfa_recovery_claim_notice` (0112). Their inserts take the carrier from the fill. The MFA worker reads its locale through
`identity.mail_locale_of_mfa_claim`, which carries no `mfa_recovery_` prefix, so the batch verifier's naming rules do not
see it. The step's replay verifier re-checks the writers, the sealed bodies and both triggers on every `migrate()`. No
earlier file is edited.

## The debate shape map (0117)

The seventh chain step, after the mail locale's 0116 (spec `docs/superpowers/specs/2026-10-12-debate-shape-design.md`
§3.4, plan `docs/superpowers/plans/2026-10-12-debate-shape-phase2b.md` Task 7): `0117_debate_shape_map.sql`,
`debate-shape-map-forward0117.json`, `packages/db/src/migration-forward0117.ts` (`loadForward0117`, appended last to
`STEPS`, `MIGRATION_FORWARD0117_*` refusals). It creates three append-only tables (UPDATE and DELETE refused, TRUNCATE
guarded, `debateai_runtime` may SELECT and INSERT, `debateai_replay` may SELECT): `core.map_item` and `core.map_choice`,
content carriers in 0063's mechanism (their own attestation and plaintext guards, 0040's erasure barrier), and
`core.map_position`, ids and codes only, which carries 0040's erasure barrier too, and whose root is a node of the same
run (foreign key `(run_id, root_node_id)` to `core.node(run_id, node_id)`). Every id in a readable column is code-minted
(ruling T7-PRIV): `map_item.angle_id` is `g1`..`g7`, `map_position.answer_id` `a1`..`a4` (packages/map renames the AIs'
own ids at its boundary; they stay only in the encrypted raw replies). No billing relation or function, so
`verify-effective-capabilities-111.sql` stays the verifier in force; no `replayVerifierSql`: its checks are its
postcondition digest (the three tables' columns, constraints, indexes, triggers and ACLs, and the four guard
functions' definitions and ACLs). Known limit: `maker` keeps 0069's code-token rule (no whitespace), so a maker with a
space needs a later step before it joins a provider set. Renumbered from 0116 at the merge of `origin/dev` 221d784db, whose 0116 (mail locale) took the number first; if `origin/dev`
takes 0117 first, renumber this step at merge time (its manifest, loader name and `previous` follow), as C1's recipe above says.

## The language check's site cost (0118)

The eighth chain step, after the debate shape map's 0117 (the question-language spec 2026-10-13, kept outside this
repository; plan `docs/superpowers/plans/2026-10-13-debate-shape-phase2-language.md` Task 19): `0118_language_check_spend.sql`,
`language-check-spend-forward0118.json`, `packages/db/src/migration-forward0118.ts` (`loadForward0118`, appended last
to `STEPS`, `MIGRATION_FORWARD0118_*` refusals). The fast language check runs before a debate exists, so its cost is a
SITE cost in the day's pot (`ledger.model_spend` summed by day), never a run's and never a person's. The step widens
0074's `model_spend_spend_source_check` by exactly `LANGUAGE_CHECK`, adds `model_spend_language_check_is_runless` (no
run, no phase, no attempt; both in one ALTER TABLE) and one writer, `ledger.record_language_check_spend(uuid,text,date,bigint,bigint,bigint)`: SECURITY
DEFINER, `search_path = pg_catalog`, owned by `debateai_staff_security_owner` (the role 0093 and 0107 gave column
INSERT on `ledger.model_spend` for their spend writers), EXECUTE revoked from PUBLIC and granted to `debateai_runtime`
alone; it refuses (23514) a day outside UTC today ±1 and a provider reference off
`^language-check:[a-z0-9-]+:[A-Za-z0-9._/-]{1,128}$`. It is the ONLY writer of such a row (pre-flight PF-L58, option
(a)), in the database too: the BEFORE INSERT trigger `language_check_spend_writer_only` (WHEN the source is
`LANGUAGE_CHECK`, function `ledger.refuse_language_check_spend_outside_writer()`) refuses (42501) any role but the
writer's owner. `PostgresModelSpendStore.recordSpend` refuses the source too (`MODEL_SPEND_LANGUAGE_CHECK_FUNCTION_ONLY`),
and the hosted API probes at boot that the function exists and its role may EXECUTE it, keeping the fast check off
until both hold (`HOSTED_BEFORE_SPEND_RECORD`). No billing relation or function, so
`verify-effective-capabilities-111.sql` stays the verifier in force; no `replayVerifierSql`: its checks are its
postcondition digest (the writer's and the guard's owners, rights, settings, definitions and ACLs, the guard's trigger,
and its own run-less CHECK by name and definition). It never pins 0074's shared source list
`model_spend_spend_source_check`: 0118 widens it but does not own it, and a later spend source must be able to widen it
again without a postcondition drift on 0118 (whole-branch review I-3). Renumbered from 0117 at the merge of `origin/dev` 221d784db (its mail locale took 0116 and the
map moved to 0117). If `origin/dev` takes 0118 first, renumber this step at merge time (its manifest, loader name and
`previous` follow), as C1's recipe above says.

## The reclaim resume (0119)

The ninth chain step, after the language check's site cost 0118 (spec
`docs/superpowers/specs/2026-10-14-reclaim-resume-design.md`, "The database change"): `0119_reclaim_resume.sql`,
`reclaim-resume-forward0119.json`, `packages/db/src/migration-forward0119.ts` (`loadForward0119`, appended last to
`STEPS`, `MIGRATION_FORWARD0119_*` refusals). A copy that takes a run over after a crash sets the dead copy's nodes
aside instead of deleting them. `debateai_runtime` gets `UPDATE (generation_status) ON core.node`, and the trigger
`reject_mutation_except_retire` (function `core.reject_node_mutation_except_retire()`, replacing 0000's
`reject_mutation` on `core.node`) decides for every role, the owner included: DELETE is refused, an UPDATE may change
nothing but `generation_status`, only to `stale` and never from `stale` (one way), not on an erased encrypted run
(`PRIVATE_CONTENT_ERASED`), and never once the run has a `serve.answer` (`NODE_RETIRE_AFTER_ANSWER`). An answer's map root moves in a NEW append-only table, `core.map_position_repoint`
(run, answer, the root moved from, the root moved to, maker; trigger `enforce_map_position_repoint`, 0040's erasure
barrier, `reject_mutation`, the TRUNCATE guard; `debateai_runtime` may SELECT and INSERT, `debateai_replay` may
SELECT): a move starts from the root in force (the position's own, or the last move's), which must be stale, and ends
on a live node of the same run. `core.map_position` itself is not touched, because 0117's postcondition digests its
ACL, column ACLs and triggers, and a grant or trigger there would read as drift of 0117. No billing relation or
function, so `verify-effective-capabilities-111.sql` stays the verifier in force; no `replayVerifierSql`: its checks
are its postcondition digest (the two trigger functions, core.node's guard trigger with 0000's `reject_mutation`
absent, the runtime's rights on core.node, and the new table whole). If `origin/dev` takes 0119 first, renumber this
step at merge time (its manifest, loader name and `previous` follow), as C1's recipe above says.

## The reply measures (0120)

The tenth chain step, after the reclaim resume's 0119 (length guidance and repair first, spec
`docs/superpowers/specs/2026-10-15-length-guidance-design.md` §3.6, L27, L34): `0120_reply_measures.sql`,
`reply-measures-forward0120.json`, `packages/db/src/migration-forward0120.ts` (`loadForward0120`, appended last to
`STEPS`, `MIGRATION_FORWARD0120_*` refusals). Six nullable columns on `ledger.raw_artifact` (`reply_repairs`,
`reply_failure_class`, `reply_form`, `cached_input_tokens`, `guided_words`, `actual_words`), codes and counts only, written
once at insert, and their six CHECKs. It also redefines `core.read_terminal_recorded_facts(uuid)` in place (0049's
signature, return table, `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER` and `search_path`; 0049's REVOKE and GRANT
re-asserted; the owner kept): an OK model call under the structure-repair key `REPAIR:STRUCTURE:<original key>` counts like
one under the original key in the judge, composer, conformance and post-compose counts. No billing relation or billing
function, so `verify-effective-capabilities-111.sql` stays the verifier in force; no supplemental verifier, so no
`replayVerifierSql`: its checks are its postcondition (the columns' types and nullability, the CHECKs by name and
definition, the function's owner, settings, definition digest and ACL). If `origin/dev` takes 0120 first, renumber this
step by C1's recipe (rename every file and constant that carries the number, recompute the manifest, re-pin the chain
lists).

## The engine verdict (0121)

The eleventh chain step, after the reply measures' 0120 (engine redesign R2, spec
`docs/superpowers/specs/2026-10-15-engine-redesign-design.md` §4.2b-§4.9): `0121_engine_verdict.sql`,
`engine-verdict-forward0121.json`, `packages/db/src/migration-forward0121.ts` (`loadForward0121`, appended last to
`STEPS`, `MIGRATION_FORWARD0121_*` refusals). Two append-only content carriers in 0117's form, `ledger.point_investigation`
and `ledger.verdict_vote` (their own guard functions, 0040's erasure barrier, codes only in readable columns), and four
CHECKs re-added on older tables: `serve.answer.verdict_state` and `serve.serve_disclosure.floor_verdict_state` admit
`SPLIT`, `serve.condition_mark.served_root_rule` admits `comparing-judges-votes-honest-strength-tiebreak`, and
`serve.condition_mark.review_outcome` admits the node mark `UNASSESSED-AT-REDUCED-WEIGHT`. No billing relation or
function, so `verify-effective-capabilities-111.sql` stays the verifier in force; no supplemental verifier, so no
`replayVerifierSql`: its postcondition is the two tables whole and the four functions. The four re-added CHECKs are
checked by the file's closing block and pinned by tests, not digested, so a later step may widen them again. If
`origin/dev` takes 0121 first, renumber this step by C1's recipe (rename every file and constant that carries the
number, recompute the manifest, re-pin the chain lists).

## The engine's map answer step (0122)

The twelfth chain step, after the engine verdict's 0121 (engine redesign R3, spec
`docs/superpowers/specs/2026-10-15-engine-redesign-design.md` §5.7): `0122_engine_map_check.sql`,
`engine-map-check-forward0122.json`, `packages/db/src/migration-forward0122.ts` (`loadForward0122`, appended last to
`STEPS`, `MIGRATION_FORWARD0122_*` refusals). Two new append-only code tables, `core.map_item_rests_on` and
`core.map_answer_check` (0040's erasure barrier, 0056's truncate guard, codes only, not content carriers); 0117's
tables are not altered (their digest is 0117's; see 0119's note). No billing relation or function, so
`verify-effective-capabilities-111.sql` stays the verifier in force; no supplemental verifier, so no
`replayVerifierSql`: its postcondition is the two tables whole. If `origin/dev` takes 0122 first, renumber this step
(rename every file and constant that carries the number, recompute the manifest, re-pin the chain lists).

## Side-by-side releases (0123)

The thirteenth chain step, after the engine's map answer step 0122 (side-by-side uploads, spec
`docs/superpowers/specs/2026-10-21-side-by-side-uploads-design.md` §1 and §5): `0123_side_by_side_releases.sql`,
`side-by-side-releases-forward0123.json`, `packages/db/src/migration-forward0123.ts` (`loadForward0123`, appended last
to `STEPS`, `MIGRATION_FORWARD0123_*` refusals). The transition release T's one migration, built in numbered sections
(plan A, tasks A1-A5), each checked by the file's closing contract block and digested by the loader's postcondition: §1
adds `core.run.release_key` (`text NOT NULL DEFAULT 'legacy'`, CHECK `run_release_key_shape`), the release that runs
each debate, written once at insert; §2 redefines `core.create_encrypted_run(jsonb,uuid,uuid,jsonb)` in place (0072's
body, plus `releaseKey` in its closed key list and the stamp in its INSERT), re-asserting SECURITY DEFINER, the pinned
`search_path` and EXECUTE for `debateai_content_provision` only; §3 adds the release table `core.release_event`
(append-only), its view `core.release_state_v`, the readers `core.read_current_release()` and
`core.read_release_state(text)` (EXECUTE for `debateai_runtime`; the latter also answers `still_draining`, a DRAINING
event with no later RETIRED one, so a draining release staged again reads true; final review A4) and the writers
`core.record_release_switch` and `core.record_release_event` (EXECUTE for `debateai_release_operator`, serialized on
the `debateai:release-switch` advisory lock), all four owned by the new NOLOGIN NOINHERIT role
`debateai_release_owner`; §4 adds the re-admission
record `core.run_supersession` (append-only; its row guard `core.guard_run_supersession()` refuses
`RUN_SUPERSESSION_INVALID` unless the old run still waits, also as `core.run_waiting_v` reads it after the guard's lock
(not FAILED, its content not erased, its account active: an erasure committed between the new run's write and START
refuses; final review P3), the new run has no edge of its own, no FAILED work item and no re-admission marker naming
another run, and both are the same person's; SELECT, INSERT for the API's role
`debateai_billing_runtime` only), the start guard `core.refuse_starting_superseded_run()` (a trigger on
`core.run_wait_start` refusing `RUN_SUPERSEDED`), `core.resolve_run_ref(uuid)` (owned by `debateai_release_owner`,
EXECUTE for `debateai_billing_runtime`, at most 16 hops), the readmitted run's key provision
`core.prepare_readmitted_run_key_provision(uuid,uuid)` (EXECUTE for `debateai_content_provision` only) with its commit
lock and the marker column `readmitted_from_run_id` on the intent and on the run's execution binding (one live
re-admission per old run), `core.list_unstarted_readmissions(uuid)` (a STABLE definer, EXECUTE for
`debateai_billing_runtime` only: the re-admissions of a waiting run whose START never committed, which the API records
FAILED under the old run's owner lease; plan C11 review), and redefines `core.run_waiting_v` (0083's view plus "not
superseded"); §5 widens
`core.run_wait_reason`'s `waits_for` CHECK with `SITE_BUSY` and `SWITCHING` (NOT VALID, then validated); §6 redefines in
place, same signature, owner, definer, path and grants, the five funding functions that tied a grant to the funding
selection's or the run's version (`billing.reserve_internal_provider_call`, `billing.read_internal_run_state`,
`billing.read_internal_allowance`, `billing.guard_internal_charge_scope`, `staff.revoke_internal_allowance`), so a grant
stays valid under the version it was issued with, and `staff.read_self_allowance_command` (a revoke names its grant's
own version), and adds `staff.read_internal_funding_policy_at(bigint)` (owned by `debateai_staff_security_owner`,
EXECUTE for `debateai_runtime`), the funding publication at a version; §7 adds the append-only spend waiver
`ledger.model_spend_waiver` (one row per run, reason `BACKSTOP`, `OWNER_STOPPED`, `SETTINGS_VERSION_UNSUPPORTED` or
`RELEASE_NOT_SERVED`; SELECT, INSERT for `debateai_runtime`, SELECT for `debateai_staff_security_owner` and
`debateai_replay`) and redefines `billing.read_internal_grant_spent` in place (same signature, owner, definer, path and
grants) so a waived run's spend leaves a funded person's window; site-day readers still count it; §8 adds
`core.private_erasure_run_chain(uuid)` (a STABLE definer, callable by no role: a debate's runs, linked by the
re-admission marker `identity.run_execution_binding.readmitted_from_run_id` between two encrypted runs of one account,
so the copies no edge links are included and an edge to a run that does not re-admit its old run joins nothing; a
plaintext run is a chain of one) and redefines in place, same signature, owner, definer, path, grants and 0099's
session clamp, the per-debate private erasure `core.prepare_private_run_erasure`, `core.resume_private_run_erasure` and
`core.finalize_private_run_erasure` (EXECUTE for `debateai_erasure_runtime` only), so deleting a debate erases every run
of its chain that the person owns: the step-up grant may be bound to any run of the chain, prepare marks them all in one
transaction (under a try of the site-wide supersession guard's lock, which every deletion now tries, and of the other
runs' content leases), and resume names each one still pending until the coordinator has completed them all (addendum
A-x3). Its header declares
`-- n1: drained` (T is uploaded with no debate waiting or running, so it may add a NOT NULL column and redefine earlier
functions, each such section saying why) and `-- n1: keeps-verifier`: no billing relation or function, so
`verify-effective-capabilities-111.sql` stays the verifier in force. No supplemental verifier, so no
`replayVerifierSql`: its postcondition is the three columns (type, NOT NULL, default), the CHECK (name, validation,
definition), the redefined and added functions whole (§6's six, §7's one and §8's three redefinitions excepted), the
release, supersession and waiver tables whole, the release view (owner, ACL, definition) and the two roles' attributes
and memberships. `core.run_waiting_v`, the `waits_for` CHECK, the marker indexes, the seven funding redefinitions of §6
and §7 and the three erasure redefinitions of §8 are checked by the closing block and by tests, not digested, so a
later drained step may widen or redefine them again. While the build is open each task appends its section and recomputes `migration.sha256` with the one-liner at the
end of this file; once merged, 0123 is never edited again. If `origin/dev` takes 0123 first, renumber this step (rename
every file and constant that carries the number, recompute the manifest, re-pin the chain lists).

## The settings activation (0124)

The fourteenth chain step, after the side-by-side releases' 0123 (side-by-side uploads, spec
`docs/superpowers/specs/2026-10-21-side-by-side-uploads-design.md` §13, settings changes without an upload; plan
2026-10-21-side-by-side-S-settings Task S1): `0124_settings_activation.sql`, `settings-activation-forward0124.json`,
`packages/db/src/migration-forward0124.ts` (`loadForward0124`, appended last to `STEPS`, `MIGRATION_FORWARD0124_*`
refusals). The first `-- n1: expand` step (with `-- n1: keeps-verifier`): three new append-only tables in schema
register, `register.settings_activation` (the activation pointer: the latest row's version is the active debate-settings
version; going back is a new row), `register.settings_verdict` (each dry boot's PASS or FAIL for a release and a
version; the latest row for the pair decides) and `register.settings_switch_check` (one row per release switch, checked
at COMMIT by the deferred constraint trigger `settings_switch_check_at_commit`), each with 0122's append-only trigger,
0056's truncate guard and a SECURITY INVOKER writer guard (only `debateai_release_owner` inserts, inside the definers);
and ten new functions owned by 0123's `debateai_release_owner`: `register.settings_version_passed(text,bigint)` (a
release passes its own site version, else its latest verdict must be PASS; EXECUTE for `debateai_runtime`),
`register.read_passed_settings_versions(text)` (the runner's preload; EXECUTE for `debateai_runtime`),
`register.read_active_settings_version()` (the pointer's one reader; EXECUTE for `debateai_billing_runtime`, the API's
role, never the runner's), `register.record_settings_verdict` and `register.activate_settings_version` (EXECUTE for
`debateai_release_operator`; the activation shares the release switch's advisory lock and refuses
`SETTINGS_ACTIVATION_CONFLICT`, `SETTINGS_VERSION_KIND_INVALID`, `SETTINGS_ACTIVATION_UNCHANGED` and
`SETTINGS_VERSION_NOT_PASSED`), `register.release_switch_settings_hook(text,bigint)` (which 0123's
`core.record_release_switch` already calls when it exists: 0123 is not touched), the commit check and the three insert
guards. No billing relation or function, so `verify-effective-capabilities-111.sql` stays the verifier in force; no
supplemental verifier, so no `replayVerifierSql`: its postcondition is the three tables whole and the ten functions
whole. If `origin/dev` takes 0124 first, renumber this step (rename every file and constant that carries the number,
recompute the manifest, re-pin the chain lists).

## The Italy-specific approval (0125)

The fifteenth chain step, after the settings activation's 0124 (mission italy-clause-approval, slice S01; the second,
unticked sign-up checkbox of the Italian Civil Code arts. 1341-1342, `docs/missions/italy-clause-approval/slices/S01/`):
`0125_italy_specific_approval.sql`, `italy-specific-approval-forward0125.json`, `packages/db/src/migration-forward0125.ts`
(`loadForward0125`, appended last to `STEPS`, `MIGRATION_FORWARD0125_*` refusals). The second `-- n1: expand` step
(with `-- n1: keeps-verifier`): two nullable columns without a default, `legal.acceptance.clauses` (smallint[], the
Terms clauses approved, 11, 12, 14, 15 and 18 in that order) and `legal.acceptance.leg` (text: `PICKED`, `IP` or
`BOTH`, which test placed the sign-up in Italy); three CHECKs, added `NOT VALID` behind a reviewed line each:
`acceptance_kind_check` (0080's inline kind list) and `acceptance_document_version_shape` (0080) widened with the kind
`ITALY_SPECIFIC_APPROVAL` (which carries the Terms' `N.M` version), and the new `acceptance_italy_fields` (the two
columns are set exactly on that kind, to that one list and a known leg, and are NULL on every other kind; null-safe);
and two new functions: `identity.record_signup_italy_approval(uuid,jsonb)` (the sign-up writer, EXECUTE for
`debateai_billing_runtime` only: inside the sign-up transaction it refuses `ITALY_APPROVAL_INVALID`,
`ITALY_APPROVAL_ACCOUNT_INVALID`, `ITALY_APPROVAL_TERMS_MISSING` and `ITALY_APPROVAL_DUPLICATE` in that order, then
writes one row whose document version, digest, locale and time are the account's sign-up TERMS row's) and
`identity.read_data_export_snapshot_v2(uuid,uuid)` (EXECUTE for `debateai_data_export_worker` only, owned by 0115's
export owner: it calls 0115's frozen `identity.read_data_export_snapshot`, lease check included, and adds `clauses` and
`leg` to every `legal_acceptances` element). The release before writes only kinds both CHECK versions accept and neither
new column, so it keeps running beside the step. No billing relation or function, so
`verify-effective-capabilities-111.sql` stays the verifier in force; no supplemental verifier, so no
`replayVerifierSql`: its postcondition is the two columns (type, NOT NULL, default) and the two functions whole. The
three CHECKs are checked by the file's closing block and by tests, not digested, so a later step may widen the kind list
again without a postcondition drift on 0125. If `origin/dev` takes 0125 first, renumber this step (rename every file and
constant that carries the number, recompute the manifest, re-pin the chain lists).

## The synthesis check (0126)

The sixteenth chain step, after the Italy-specific approval's 0125, is `0126_synthesis_check.sql` with
`synthesis-check-forward0126.json` and `packages/db/src/migration-forward0126.ts`. Its loader is appended to
`STEPS` and refuses altered inputs with `MIGRATION_FORWARD0126_` codes. It has no supplemental
`replayVerifierSql`; the effective `verify-effective-capabilities-111.sql` stays in force. Its postcondition
records its own seven tables: `serve.synthesis_check_request`, `serve.synthesis_check_attempt`,
`serve.synthesis_check_result`, `serve.synthesis_check_inheritance`,
`serve.synthesis_check_removal_request`, `serve.synthesis_check_removal_notice` and
`identity.synthesis_check_erasure_binding`, plus its own functions, triggers and constraint. It widens the
model-spend source list with `SYNTHESIS_CHECK` and grants the three erasure functions only to
`debateai_erasure_runtime`. If an earlier pending step takes 0126 first, renumber this step and recompute
its manifest and chain pins before merge.

## The publication review (0127)

The seventeenth step adds the request, decision and transient reviewer-copy tables in serve, plus the staff review event table.
It extends the staff capability and staff-action lists and installs two sever triggers so key destruction removes the run-linked review rows.
The Ask consumes a PUBLISH grant; no identity step-up object changes.
Its manifest is `publication-review-forward0127.json`, and its loader is `packages/db/src/migration-forward0127.ts`.
It keeps the previous effective verifier because it adds no billing relation or function.
A hosted deploy applies it with `pnpm db:migrate`.

## The threat reports (0128)

The eighteenth chain step, after the publication review's 0127 (synthesis-flag S04, `docs/missions/synthesis-flag/slices/S04/SPEC-v8.md` §5a): `0128_threat_reports.sql`, `threat-reports-forward0128.json`, `packages/db/src/migration-forward0128.ts` (`loadForward0128`, appended last to `STEPS`, `MIGRATION_FORWARD0128_` refusals).
It creates `staff.threat_report`, `staff.threat_report_event`, `staff.threat_report_alert`, eleven staff and export functions, and two ledger functions for the question-check spend writer and its invoker trigger.
The eight shared objects it changes are `model_spend_spend_source_check`, `subject_capabilities_check`, `staff.valid_capabilities`, `staff.authorize_action`, `staff.owned_action_allowed`, `staff.begin_owned_webauthn`, `staff.commit_owner_command` and `staff.read_audit_page`; it pins none of them (W-0117).
`verify-effective-capabilities-111.sql` stays the verifier in force; there is no `replayVerifierSql`.
If an earlier pending step takes 0128 first, renumber this step, recompute its manifest and re-pin the chain lists before merge.

## The support answer scope (0129)

The nineteenth step, after the threat reports (0128), is `0129_support_answer_scope.sql` with
`support-answer-scope-forward0129.json` and `packages/db/src/migration-forward0129.ts`.
It revokes `INSERT` on the fourteen support conversation and model-call tables from `debateai_support`.
It deletes every row in those tables and `support.shred_audit` in dependency order, with the thirteen
0065 mutation and delete guards temporarily disabled, then makes `support.support_shred_row_guard`
immediate and restores all thirteen guards. The terminal block checks the guards, the seventeen
truncate guards, the revoked privileges and empty tables. Its catalog-only postcondition binds
the support relation grants and guard definitions without retaining a row count: a later owner
seed followed by `migrate()` does not drift. The effective verifier remains
`verify-effective-capabilities-111.sql`; there is no `replayVerifierSql`. If an earlier pending
step takes 0129 first, renumber it and recompute the manifest and `STEPS` chain pins.

## Row-level security (0130)

The twentieth chain step, after the support answer scope's 0129 (mission row-level-security, slice S01:
`docs/missions/row-level-security/slices/S01/SPEC-v4.md`, `PLAN.md` steps S1.3-S1.6, `DECISIONS.md` D27-D33 and D38;
ADR-0033): `0130_row_level_security.sql`, `row-level-security-forward0130.json`,
`packages/db/src/migration-forward0130.ts` (`loadForward0130`, appended last to `STEPS`, `MIGRATION_FORWARD0130_*`
refusals). It enables row security (never forced) on the 115 in-scope tables, each with two permissive `FOR ALL`
policies: `rls_account` `TO debateai_runtime` (the per-account predicate of D32, `USING` = `WITH CHECK`) and
`rls_all_accounts` `TO` the eleven cross-account roles of D29 (`true`); it sets `security_invoker = true` on the three
in-scope views and moves `core.run_waiting_v`'s SELECT from `debateai_runtime` to `debateai_billing_runtime` (D33); and
it adds the schema `rls` (USAGE for `debateai_runtime` only) with five `STABLE SECURITY DEFINER` functions on
`search_path = pg_catalog` (`rls.session_credential_hash()`, callable by no role; `rls.context_user_id()`,
`rls.context_owner_ref()`, `rls.owns_run(uuid)`, `rls.owns_execution_ref(text)`, EXECUTE for `debateai_runtime`), which
derive the account from the session token in the setting `debateai.session_credential` by looking its hash up in
`identity.session`, and the NOLOGIN NOINHERIT marker role `debateai_rls_all_accounts` (no member until the provisioners
grant it to the system logins). Its postcondition digests, for every in-scope table, `relrowsecurity`,
`relforcerowsecurity` and every policy (name, command, roles, permissive flag, `USING`, `WITH CHECK`), the views'
options and ACLs, the five functions whole and the marker's attributes, so any unrecorded change refuses
`MIGRATION_FORWARD_CHAIN_POSTCONDITION_DRIFT 0130_row_level_security.sql`. No supplemental verifier, so no
`replayVerifierSql`.

Two earlier promises change by design, each by a recorded mechanism (D38; Ruling R-10, F-C1-1). (1) Seven earlier
postconditions digest the row-security flag of twenty-three tables (0111: its eight in-scope NETOPIA tables
`billing.card_token`, `billing.card_token_revocation`, `billing.hosted_payment`, `billing.notice_quarantine`,
`billing.payment_notice`, `billing.payment_notice_outcome`, `billing.payment_notice_raw`, `billing.status_read`; 0117: `core.map_choice`, `core.map_item`, `core.map_position`; 0119:
`core.map_position_repoint`; 0121: `ledger.point_investigation`, `ledger.verdict_vote`; 0122: `core.map_answer_check`,
`core.map_item_rests_on`; 0123: `core.run_supersession`, `ledger.model_spend_waiver`; 0126: the five `serve.synthesis_check_*` tables below). The step declares them in
`amendsPostconditionsOf` (loader and manifest, which must agree, else `MIGRATION_FORWARD0130_MANIFEST`), and
`applyForwardStep` stores one row per amended step in the migrator-private table
`public.debateai_schema_migration_step_amendment` (`source_name`, `amended_by`, `amendment` jsonb,
`postcondition_evidence_digest`, `recorded_at`; primary key `(source_name, amended_by)`; created on first use by
`replayForwardChain` and checked like the declaration table, `MIGRATION_FORWARD_CHAIN_AMENDMENT_ACL`) with that step's
digest re-measured right after 0130's SQL; from then on each amended step is compared against its latest amendment,
so any later unrecorded change to its objects, the flag included, still refuses `POSTCONDITION_DRIFT <step>`. An
amendment of a step not yet applied refuses `MIGRATION_FORWARD_CHAIN_AMENDMENT_ORDER`, and a row whose `amended_by` is
not an applied step refuses `MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT`. (2) 0111's verifier refused row security
on its NETOPIA tables; `verify-effective-capabilities-130.sql` supersedes it (R34), a byte copy except line 217 (its
comment) and line 221, where `OR c.relrowsecurity` becomes `OR c.relrowsecurity IS DISTINCT FROM (v_name <> 'tool_order')
OR c.relforcerowsecurity`: the eight in-scope NETOPIA tables must have row security on and not forced, and
`billing.tool_order` (out of scope, R3) must keep none. So the header declares `-- n1: drained` (uploaded with no debate
waiting or running, V-1: an expand step may not change row security) and no `-- n1: keeps-verifier`. `origin/dev`
took 0124 and 0125 first, so this step was renumbered from 0124 to 0126 at its merge (every file and constant that
carries the number, the manifest recomputed, the chain lists re-pinned); mission synthesis-flag then took 0126 to 0129,
so it was renumbered again, to 0130, at its merge onto that dev (2026-10-28). That merge added the five
`serve.synthesis_check_*` tables 0126 grants `debateai_runtime` SELECT on to the in-scope set (113 to 118 relations; each
keyed on its run, K4) and V-18's guard on `serve.synthesis_check_attempt.request_id`.

## The V4 account memory (0131)

The twenty-first step, after row-level security (0130), is `0131_v4_account_memory.sql` with
`v4-account-memory-forward0131.json` and `packages/db/src/migration-forward0131.ts` (`loadForward0131`, appended
last to `STEPS`, `MIGRATION_FORWARD0131_` refusals). Owner rulings N7 and N11 (2026-10-29, test-site release R22):
the V4 pages keep the reading level, each debate's last visit and each dig's link in the account, never in the
browser. It creates `identity.page_reading_level`, `identity.debate_last_visit` and `identity.dig_link`, each keyed
by the account's `owner_ref` with `ON DELETE CASCADE` (account erasure deletes the `identity."user"` row, so the
rows go with it), and nine functions: six for the API's own role `debateai_billing_runtime` (never the shared
runtime role), a private ownership helper, `identity.forget_erased_debate_page_memory(uuid)` for
`debateai_erasure_runtime` (R22 item 16: deleting one private debate also deletes its visit row and every dig link
where it is the parent or the child, in the transaction that writes the run's erasure tombstone, called by
`packages/db/src/erasure-page-memory.ts` from both finalize paths), and the export reader
`identity.read_data_export_page_memory(uuid,uuid)` for `debateai_data_export_worker` behind 0128's lease gate.
Tables and functions take 0115's export owner, as 0125's export reader does. Its postcondition records its own three
tables and nine functions. It declares `-- n1: expand` (new objects only; the erasure role's one new grant changes
the count the erasure boot check expects, which R22's drained upload makes moot) and `-- n1: keeps-verifier`: `verify-effective-capabilities-130.sql` (0130's) stays the
verifier in force and there is no `replayVerifierSql`. Row-level security (0130) leaves the three tables outside its
scope rule: no request role (`debateai_billing_runtime`, `debateai_authorization_runtime`) can SELECT them (every
role's table rights are revoked; only the definers, owned by the migrator as 0115's export owner, read and write them),
so row security stays off on them, as on every out-of-scope table, and the step stays expand-only. Written as 0130, it
was renumbered to 0131 at the merge of `origin/dev` 64ef40c21 (2026-10-30), whose row-level security took 0130 first
(C1's recipe: every file and constant that carries the number, `previous` now 0130's manifest and its verifier, the
manifest digests recomputed, the chain lists re-pinned). If an earlier pending step takes 0131 first, renumber this
step again by the same recipe before merge.

## The web evidence store (0132) and investigations (0133)

The twenty-second and twenty-third steps, after the V4 account memory (0131), carry the Perplexity plan's storage
(`docs/superpowers/plans/2026-10-30-perplexity-and-dig-map.md`, task W1-3; the owner's answers of 2026-10-29/30 override
it): `0132_web_evidence.sql` with `web-evidence-forward0132.json` and `packages/db/src/migration-forward0132.ts`
(`loadForward0132`, `MIGRATION_FORWARD0132_` refusals), then `0133_investigations.sql` with
`investigations-forward0133.json` and `packages/db/src/migration-forward0133.ts` (`loadForward0133`,
`MIGRATION_FORWARD0133_` refusals), appended in that order to `STEPS`. Each declares `-- n1: expand` (new tables and
functions only; the erasure role's one new function each changes the count its boot check expects, which R22's drained
upload makes moot, as 0131's did) and `-- n1: keeps-verifier`: no billing relation or function (the reserve lives in the
identity schema), so `verify-effective-capabilities-130.sql` stays in force and neither has a `replayVerifierSql`.

0132 keeps one debate's web step: `identity.web_search`, `identity.web_page`, the transient `identity.web_page_text`,
`identity.web_reading`, `identity.web_extract`, `identity.web_pick`, `identity.web_pack` and
`identity.web_researched`. Six of them are run content carriers (`CONTENT_CARRIERS` in `packages/crypto`): the search
words, a page's address, site, title and date, its whole text, a reading's line, an extract's quote and a pack are
encrypted under the run's key and attested by the runner; one trigger refuses a run without content encryption, an
erased run and a wrong attestation, so no web text is ever plaintext. The page text lives only in its own table: a
reader prompt kept in `ledger.call_prompt` names a page by its id and keyed digest (`webPageTextRef`,
`packages/db/src/web-evidence.ts`), never its text. 0133 keeps `identity.investigation`,
`identity.investigation_member` (the server-side dig parent; joining writes 0131's `identity.dig_link` too),
`identity.investigation_closing` (one row per report version, kept when the investigation reopens) and
`identity.investigation_reserve_event` (the person's one reserve as an event list: HELD, USED, RELEASED, BLOCKED until
the limit that ran out resets). Closing an investigation wipes its page texts in the same transaction, and the
scheduler's sweep wipes them 30 days after the investigation's last activity even while it is open.

Every row of both names its account's `owner_ref` with `ON DELETE CASCADE`, so account erasure removes them; deleting one
private debate calls `identity.forget_erased_debate_investigation(uuid)` and
`identity.forget_erased_debate_web_evidence(uuid)` for `debateai_erasure_runtime` in the finalize transaction, beside
0131's (`packages/db/src/erasure-page-memory.ts`). The export worker reads both through 0128's lease gate. Tables and
definers take 0115's export owner, as 0131's do; no role holds a table right, so row-level security (0130) leaves them
outside its scope rule and the steps stay expand-only. If an earlier pending step takes 0132 or 0133 first, renumber
these steps by the same recipe before merge (C1's: every file and constant that carries the number, `previous`, the
manifest digests, the chain lists).

## The dig model and the month pause (0134)

The twenty-fourth step, after the investigations (0133), carries the new dig model's storage and the money rule's
month pause (`docs/superpowers/plans/2026-10-30-dig-model-revision.md`, task W2-8 and "The money rule (owner, 31 Oct
2026)"): `0134_dig_model_and_month_pause.sql` with `dig-model-forward0134.json` and
`packages/db/src/migration-forward0134.ts` (`loadForward0134`, `MIGRATION_FORWARD0134_` refusals), appended last to
`STEPS`. It declares `-- n1: expand` (new tables and functions; `ledger.model_spend`'s shared source list re-added NOT
VALID with `PATH_REWRITE`, and that source's own run rule NOT VALID; the erasure role's one new function changes the
count its boot check expects, which R22's drained upload makes moot) and `-- n1: keeps-verifier`: no billing relation
or function, so `verify-effective-capabilities-130.sql` stays in force and it has no `replayVerifierSql`.

It keeps `identity.investigation_dig_level` (each dig's level, 1..10; the first debate is 0 and has no row; the members
0133 already held are filled in by walking their parents), `identity.path_rewrite_turn` (a settled dig's place in the
line of rewrites of the path it was dug from), `identity.path_rewrite` (one rewrite per dig, insert-once: outcome,
fates, the verdict's codes and lineage in clear; the path's new text, "What the dig changed", the verdict's reason and the
dig's own paths only in an envelope under the dig's run key, a `CONTENT_CARRIERS` entry) and
`identity.web_plan_path` (the search planner's decision for each path of a run, written once: PLANNED,
NO_SEARCH_PLANNED with its reason sealed under the run's key and checked by 0132's content trigger, NOT_ON_PLAN,
SWITCHED_OFF or FAILED, and the searches it sends) and `identity.run_pause_event` (PAUSED at the month wall with its reset and the planned work left, RESUMED on the person's
Continue). 0133's member table and join function are NOT altered or revoked: 0133's postcondition digests that table's
columns and the join's grants, so the level is a table of its own and `identity.join_investigation_nested` supersedes
the join (TOO_DEEP at level 11, under 0133's two locks); no source calls 0133's join any more. Day and week borrowing
keeps no record: it is derived from the spend windows (`packages/db/src/dig-model.ts`).

Every row names its account's `owner_ref` with `ON DELETE CASCADE`; deleting one private debate calls
`identity.forget_erased_debate_dig_model(uuid)` in the finalize transaction after 0133's (an erased dig takes its own
rewrite and turn; an erased debate the rewrites of its paths; a dig's level goes with its 0133 member row). The export
worker reads `identity.read_data_export_dig_model(uuid,uuid)` through 0128's lease gate. Tables and definers take
0115's export owner; no role holds a table right, so row-level security (0130) leaves them outside its scope rule. If
an earlier pending step takes 0134 first, renumber this step by the same recipe before merge (C1's: every file and
constant that carries the number, `previous`, the manifest digests, the chain lists).

## The dig picks (0135)

The twenty-fifth step, after the dig model (0134), carries what the path rewrite needs to run for real
(`docs/superpowers/plans/2026-10-30-dig-model-revision.md`, task W3-7: the path rewrite switched on):
`0135_dig_picks.sql` with `dig-picks-forward0135.json` and `packages/db/src/migration-forward0135.ts` (`loadForward0135`,
`MIGRATION_FORWARD0135_` refusals), appended last to `STEPS`. It declares `-- n1: expand` (three new tables and seven new
functions; no earlier function, table or trigger changes, 0132's content check is called by two new triggers and 0134's
turn and rewrite tables are only read; the erasure role's one new function changes the count its boot check expects,
which R22's drained upload makes moot) and `-- n1: keeps-verifier`: no billing relation or function, so
`verify-effective-capabilities-130.sql` stays in force and it has no `replayVerifierSql`.

It keeps `identity.dig_pick_set` (one per dig, insert-once: its parent, the path of the parent's map its picks are on,
null when they hang under the main question, and how many picks it holds), `identity.dig_pick` (each pick in the
person's order: its kind, the suggestion it chose, its place and who wrote it in clear; its text only in an envelope under
the dig's run key, a `CONTENT_CARRIERS` entry checked by 0132's content trigger) and `identity.path_rewrite_input` (the
dig's own paths as its settled run gave them to its rewrite, written once before the rewrite takes its turn, sealed the
same way, so a runner that stops mid-rewrite can build the same material again). The asks route writes the picks
(`identity.record_dig_picks`, the API's own role); the runner reads them, stores the material and lists the settled digs
whose rewrite has no row (`identity.read_unwritten_path_rewrites`, the sweep).

Every row names its account's `owner_ref` with `ON DELETE CASCADE`; deleting one private debate calls
`identity.forget_erased_debate_dig_picks(uuid)` in the finalize transaction after 0134's (an erased dig takes its own
picks and material; the digs dug from an erased debate keep theirs). The export worker reads
`identity.read_data_export_dig_picks(uuid,uuid)` through 0128's lease gate. Tables and definers take 0115's export owner;
no role holds a table right, so row-level security (0130) leaves them outside its scope rule. If an earlier pending step
takes 0135 first, renumber this step by the same recipe before merge (C1's: every file and constant that carries the
number, `previous`, the manifest digests, the chain lists).

## The investigation reports (0136)

The twenty-sixth step, after the dig picks (0135), carries the final report the runner writes over an investigation
(R22, plan task W5-1: the report the runner writes for a closing; owner answer F7 A: the report waits for the digs still
running and for their path rewrites): `0136_investigation_reports.sql` with `investigation-reports-forward0136.json` and
`packages/db/src/migration-forward0136.ts` (`loadForward0136`, `MIGRATION_FORWARD0136_` refusals), appended last to
`STEPS`. It declares `-- n1: expand` (one new table and eleven new functions; no earlier function, table or trigger
changes, 0133's `identity.record_investigation_report` is called by the new writer, not redefined, and 0133's to 0135's
tables are only read; `ledger.model_spend`'s shared source list is re-added `NOT VALID` in 0134's pattern with one more
source, `INVESTIGATION_REPORT`, whose run rule `model_spend_investigation_report_names_its_run` restricts only the new
source) and `-- n1: keeps-verifier`: no billing relation or function, so `verify-effective-capabilities-130.sql` stays
in force and it has no `replayVerifierSql`.

It keeps `identity.investigation_report` (one row per closing whose report the runner wrote, insert-once: the 0133
closing it answers, by investigation and report version, the id that closing records as its report, the
investigation's root debate, the outcome and the story's, the newest path rewrite the version covered, the dossier's
fingerprint, the ladder step and how many items were left out, the writer's and checker's lineage, rounds, artifact
refs and what it cost; its text only in an envelope under the ROOT's run key, a `CONTENT_CARRIERS` entry checked on
insert by this step's trigger in 0134's shape, 0132's checks called, not redefined). The runner lists the closings
still waiting for their report (`identity.read_unreported_closings`), reads the members a report still waits for,
writes the report (`identity.record_investigation_report_version`, which also records it on 0133's closing in the same
transaction), reads a debate's reports and when the newest closing without a report was made (the money seam sums that
closing's charges from then on); the API reads the person's reports (`identity.read_investigation_reports`, its own
role).

Every row names its account's `owner_ref` and its closing with `ON DELETE CASCADE`: an erased root takes its
investigation and closings with it (0133's `identity.forget_erased_debate_investigation`, in the finalize transaction
of the run's erasure), and so its reports; an erased dig leaves them, as they are sealed under the root's key and stay
with the root. So this step adds no deletion function and the erasure role's count is unchanged. The export worker
reads `identity.read_data_export_investigation_reports(uuid,uuid)` through 0128's lease gate. The table and ten of the
eleven definers take 0115's export owner (the content trigger keeps the migrator, as 0134's does); no role holds a
table right, so row-level security (0130) leaves it outside its scope rule. If an earlier pending step takes 0136
first, renumber this step by the same recipe before merge (C1's: every file and constant that carries the number,
`previous`, the manifest digests, the chain lists).

## The public debates (0137)

The twenty-seventh step, after the investigation reports (0136), carries digs by anyone on a public debate (R22, plan 2026-10-31-r22-owner-changes decision 13): `0137_public_debates.sql` with `public-debates-forward0137.json` and `packages/db/src/migration-forward0137.ts` (`loadForward0137`, `MIGRATION_FORWARD0137_` refusals). It declares `-- n1: expand` and `-- n1: keeps-verifier`: no earlier function, table or trigger changes, and `ledger.model_spend`'s shared source list is re-added `NOT VALID` with `PATH_CLIMB`, `ANSWER_UPDATE`, `CONTRIBUTION_CHECK` and `PUBLIC_REPORT`, whose run rule `model_spend_r22_sources_name_their_run` restricts only them.

It keeps `identity.public_contribution` (one dig on a public debate: its path, its AI check's outcome set once, and its digger, `SET NULL` on erasure so the name goes and the row stays), `identity.public_debate_update` (what an allowed contribution changed on the page, numbered per publication and sealed under the PUBLICATION's key, keyId `publication-snapshot:<ref>:v1`, so it is not a `CONTENT_CARRIERS` entry), `identity.free_public_ask` (a Free ask that showed the notice, and its outcome), `identity.public_report_writer` and `identity.public_report_charge` (who asked for a report on a public debate and who pays each of its charges). A stranger's dig joins through `identity.join_public_investigation`, which names the digger on 0133's member row; 0131's, 0133's and 0135's writers keep their one-owner rules, and the pick set's `position_ref` stays NULL so 0135's sweep and 0136's waiting list keep theirs. `core.publish_free_debate` writes the same rows as 0085's transition for a debate with no session present, making and consuming 0110's one-shot binding itself, so 0110's pinned trigger is unchanged. The erasure role calls `identity.forget_erased_debate_public(uuid)`; the export worker reads `identity.read_data_export_public_debates(uuid,uuid)` through 0128's lease gate. If an earlier pending step takes 0137 first, renumber this step by the same recipe before merge.

## The tree updates (0138)

The twenty-eighth step (decisions 2, 3, 5 and 13's report rule): `0138_tree_updates.sql` with `tree-updates-forward0138.json` and `packages/db/src/migration-forward0138.ts` (`loadForward0138`, `MIGRATION_FORWARD0138_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. 0134's `identity.path_rewrite` is one row per dig and frozen, so `identity.path_update_turn` and `identity.path_update` hold every other rewrite of a path, with its cause and turn: a CLIMB (a child rewrite really changed a path, so the path above is rewritten too) and a PUBLIC_DIG. A path's order is the time each turn was taken, under 0134's per-path lock, across both tables; `identity.record_path_rewrite_in_line` holds a dig's own rewrite to the whole line and then calls 0134's writer. `identity.main_answer_update` keeps the main answer's automatic versions, sealed under the ROOT's key, naming what triggered each and who paid; `identity.run_purpose_lines` a debate's place, time and purpose lines. Three `CONTENT_CARRIERS` entries, each checked by 0132's content trigger. `identity.close_public_investigation` and `identity.reopen_public_investigation` are the report on a public debate. The erasure role calls `identity.forget_erased_debate_tree_updates(uuid)`; the export worker reads `identity.read_data_export_tree_updates(uuid,uuid)`. If an earlier pending step takes 0138 first, renumber this step by the same recipe before merge.

## The passage retention (0139)

The twenty-ninth step (decisions 6 and 7): `0139_passage_retention.sql` with `passage-retention-forward0139.json` and `packages/db/src/migration-forward0139.ts` (`loadForward0139`, `MIGRATION_FORWARD0139_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. `identity.web_shown_quote` keeps the quote people see apart from the passage, and survives; `identity.web_reply_text` keeps a reader's whole saved reply, transient, so `ledger.raw_artifact` records only a reference (the W3-0 rule, for replies: the call records are append-only and replay byte for byte, so they never hold a passage); `identity.web_passage_wipe` records each deletion, codes and counts. `identity.wipe_debate_passages` deletes one debate's top page texts, extracts, packs and saved replies when nothing runs on it, refusing while a shown quote is missing; "other pages" stay for 0133's sweep. `identity.close_investigation_keeping_texts` is 0133's closing without its wipe. Two `CONTENT_CARRIERS` entries, each checked by 0132's content trigger. The erasure role calls `identity.forget_erased_debate_passages(uuid)`; the export worker reads `identity.read_data_export_passage_retention(uuid,uuid)`. If an earlier pending step takes 0139 first, renumber this step by the same recipe before merge.

## The funded spend kinds (0140)

The thirtieth step (the plan's known gap and decision 14): `0140_internal_spend_kinds.sql` with `internal-spend-kinds-forward0140.json` and `packages/db/src/migration-forward0140.ts` (`loadForward0140`, `MIGRATION_FORWARD0140_` refusals). It declares `-- n1: drained` (R22 is uploaded with no debate waiting or running) and `-- n1: keeps-verifier`: `billing.read_internal_grant_spent`, `billing.read_internal_grant_commitments` and `billing.reserve_internal_provider_call` are redefined in place, with the same names, signatures, owner and grants, and `billing.internal_provider_admission`'s two CHECKs are widened, so a funded person's window and admission know `PATH_REWRITE`, `INVESTIGATION_REPORT`, `PATH_CLIMB`, `ANSWER_UPDATE` and `CONTRIBUTION_CHECK`. `staff.read_team_internal_spent` reads the team's one limit's spend; the limit itself has been in the database since 0142 (decision 24), not a server setting (`packages/register/src/team-limit.ts`). If an earlier pending step takes 0140 first, renumber this step by the same recipe before merge.

## The path suggestions (0141)

The thirty-first step (decision 9): `0141_path_suggestions.sql` with `path-suggestions-forward0141.json` and `packages/db/src/migration-forward0141.ts` (`loadForward0141`, `MIGRATION_FORWARD0141_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. `identity.path_suggestions` keeps the AI's suggestions of what to dig into on one path of a debate's map, one row each time they are worked out, append-only, the newest of a path winning: `run_id` is the run whose key seals the content and who paid (the debate itself for a first debate's suggestions, the dig that rewrote the path for a refresh), `debate_run_id` the debate whose map holds the path. One `CONTENT_CARRIERS` entry, bound to `set_id` and checked by 0132's content trigger. The runner writes through `identity.record_path_suggestions` and reads the newest set per path through `identity.read_path_suggestions_of_run`. The erasure role calls `identity.forget_erased_debate_path_suggestions(uuid)`, which takes the rows on either run; the export worker reads `identity.read_data_export_path_suggestions(uuid,uuid)`. If an earlier pending step takes 0141 first, renumber this step by the same recipe before merge.

## The team limit (0142)

The thirty-second step (R22, decisions 14 and 24): `0142_team_limit.sql` with `team-limit-forward0142.json` and `packages/db/src/migration-forward0142.ts` (`loadForward0142`, `MIGRATION_FORWARD0142_` refusals), `-- n1: drained` (no debate may wait or run while it applies) and `-- n1: keeps-verifier`. The team's one limit is no server setting any more. It lives in an insert-only log, `staff.team_limit_event`, private to the staff security owner. Its holders are the Owner and one partner the Owner picks (`staff.team_limit_holder`: the database allows one partner, and a new Owner starts with none). `staff.team_practice_spend` records what each practice charged against the month, and `staff.team_limit_notice` the notices a change or a partner grant sends, leased as 0128's threat-report alerts are. The staff functions the API calls are granted to the runtime's role in section 9 of the step's SQL and disclosed in P3-01 with the other grants. The step replaces `staff.authorize_action`, `staff.owned_action_allowed`, `staff.begin_owned_webauthn` and `staff.read_audit_page` with versions that know the team's actions (`begin_owned_webauthn` also gains the two allowance actions it never had). A funded question waits past the team's month rather than being refused, a running debate is never stopped, and a funded debate counts as the top plan's features, web search among them. If an earlier pending step takes 0142 first, renumber this step by the same recipe before merge.

## The hand-over (0143)

The thirty-third step (decision 12): `0143_run_handover.sql` with `run-handover-forward0143.json` and `packages/db/src/migration-forward0143.ts` (`loadForward0143`, `MIGRATION_FORWARD0143_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. `identity.run_handover` keeps, append-only and in codes only, when a debate paused at the month wall moved to a newer release: core.run's stamps stay as they were written. `identity.run_release_now` and `identity.run_settings_version_now` read who owns a debate now; `identity.run_work_is_parked` says a work item is open only because its debate is paused; `identity.continue_paused_run_in_release` moves the debate and records 0134's RESUMED in one transaction; `identity.wipe_inactive_web_page_text_of_idle_debates` is 0133's 30-day sweep sparing a debate with open work and its investigation. Numbered 0143 by plan: this branch's step before is 0141. When 0142 lands first, renumber this step's `previous` by the same recipe before merge.

## The small AI's quota charge (0144)

The thirty-fourth step (decisions 29 and 31): `0144_ask_clarify_charge.sql` with `ask-clarify-charge-forward0144.json` and `packages/db/src/migration-forward0144.ts` (`loadForward0144`, `MIGRATION_FORWARD0144_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Step 2's small AI runs before a debate exists, so it has no run to pin its cost to. `identity.ask_clarify_charge` holds one row per call: the person, the cost, the time and, for a team member, the grant; never the question or the suggestions. `identity.record_ask_clarify_charge` writes that row and a run-less `ASK_CLARIFY` row in `ledger.model_spend` together. An erased account takes its rows by cascade. It redefines 0140's `billing.read_internal_grant_spent` and `staff.read_team_internal_spent`, and declares that (`amendsPostconditionsOf`, `field: function_definition`) because 0140's digest pins them. It stays numbered 0144 on its lane's branch and follows 0141 there; the coordinator will renumber or re-chain it at merge.

## The pages waiting after "Add to researched" (0145)

The thirty-fifth step (dig-model revision W4-4): `0145_web_researched_unsettled.sql` with `web-researched-unsettled-forward0145.json` and `packages/db/src/migration-forward0145.ts` (`loadForward0145`, `MIGRATION_FORWARD0145_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. `identity.read_unsettled_web_researched(integer)`, on `debateai_runtime`: the runner's list of the pages people added whose readers have not settled, oldest first, so a runner that stopped goes on from them. One function; no table.

## The Owner's allowances for team members (0146)

The thirty-sixth step (decision 32): `0146_team_allowances.sql` with `team-allowances-forward0146.json` and `packages/db/src/migration-forward0146.ts` (`loadForward0146`, `MIGRATION_FORWARD0146_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. It replaces `staff.configure_internal_allowance`, `staff.revoke_internal_allowance`, their binding and body functions and `billing.guard_internal_grant_commit` (same names and signatures, so 0130's verifier stays), and adds `staff.internal_grant_holder` and `staff.internal_grant_end`, append-only and private to the staff security owner, `staff.allowance_notice` with its three lease functions (0142's shape, its own table because 0142's postcondition pins that CHECK), the triggers on `staff.subject` and `staff.owner_designation` that end an allowance with the person or the Owner, and the two readers the Owner's page and ceremony use. The old self command and its proof bytes are unchanged.

## The public tree (0147)

The thirty-seventh step (decisions 13 and 22): `0147_public_tree.sql` with `public-tree-forward0147.json` and `packages/db/src/migration-forward0147.ts` (`loadForward0147`, `MIGRATION_FORWARD0147_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Number 0146 is held by another lane that merges later: on this branch the chain goes 0145, 0147, 0148. Every dig on a public debate, the author's too, lives on the publication, so the tree goes on when the first author leaves and a stranger's AI work reads only the public copy. Eight new tables, reached through definers only, none readable by a request role: `identity.public_material` (the page as the API read it, sealed again under a live run's key), `identity.public_dig_input` (a dig's own paths, for a stopped runner), `identity.public_contribution_check` (the AI check's pass), `identity.public_climb_done` (the climb's end), `identity.public_answer_update` (the main answer's version when the root's key is gone, under the dig's key), `identity.public_report` and `identity.public_debate_report` (a report, and the copy the page reads under the publication's key), and `identity.public_page_skip` (a text the page will never show). Four `CONTENT_CARRIERS` entries: `identity.public_material`, `identity.public_dig_input`, `identity.public_answer_update` and `identity.public_report`. The API's billing role starts things (`join_public_tree`, `record_public_material`, `open_public_report`, two readers), the runner's role does the rest, the erasure role calls `identity.forget_erased_debate_public_tree(uuid)` and the export worker reads `identity.read_data_export_public_tree(uuid,uuid)`. No earlier object changes: 0137's join and 0138's public turn stay in the database, unused by the feature.

## An erased account keeps its public debates (0148)

The thirty-eighth step (decision 21): `0148_erasure_keeps_public.sql` with `erasure-keeps-public-forward0148.json` and `packages/db/src/migration-forward0148.ts` (`loadForward0148`, `MIGRATION_FORWARD0148_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Rows only: a stored `delete_public_debates = true` that has not started is cleared, and the step refuses with `ERASURE_WITH_PUBLIC_REMOVAL_IN_FLIGHT` while such a request is already past prepare, because its keys are on their way out and it cannot be turned back. Drained because 0110's frozen function reads those rows at prepare; R22 is already a drained upload, so no erasure runs while it applies.

## A funded person's public report in the team's month (0149)

The thirty-ninth step (decisions 7, 13 and 24): `0149_public_report_team_month.sql` with `public-report-team-month-forward0149.json` and `packages/db/src/migration-forward0149.ts` (`loadForward0149`, `MIGRATION_FORWARD0149_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it redefines earlier steps' functions in place, and R22 is already a drained upload, so no debate runs while it applies. It adds three insert-only tables, none of them read by a request role: `staff.team_public_report_spend` (what a member with a live allowance at the moment of the charge paid for a report on a public debate, written in the charge's own transaction, so the team's month counts it once and a later end of the allowance or the member's erasure changes nothing), `identity.public_update_ref` (a random public reference for each update a page shows, because the row's own id is worked out from the digger's run id) and `identity.public_report_check` (the publication check's record of a report, naming the report and not a run). It adds `identity.team_public_report_record`, `identity.team_public_report_funded`, `identity.read_public_report_spent_by_funding` and `identity.record_public_report_check`; the last two are the runtime's, the first two are private to their callers' owner. It keeps 0130's verifier, and it amends with `amendsPostconditionsOf` (field `function_definition`) the receipts of four steps: 0137's `record_public_report_charge` (writes the team's row), `record_public_debate_update` (writes the reference) and `read_public_debate_updates` (a page's `update_id` is the reference); 0139's `debate_nothing_runs` (a settled contribution, `contribution.outcome IS NULL` no longer true, holds no passages); 0142's `read_team_month_spent` in `staff` (adds the new table); and 0147's `read_public_dig_parent` and `read_public_tree_of_run` (name the reference; `writing` stays in the answer, always false), `join_public_tree` (no wait for a report) and `public_tree_ongoing` (a dig with no work items yet holds no report back). Owners and grants of the redefined functions stay as they were. 0137's `join_public_investigation` and its other functions stay.

## A public debate under review (0150)

The fortieth step (decision 33): `0150_public_review.sql` with `public-review-forward0150.json` and `packages/db/src/migration-forward0150.ts` (`loadForward0150`, `MIGRATION_FORWARD0150_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it replaces functions every release calls (`core.run_is_published`, the proof's list of actions, `begin_owned_webauthn`) and readers the runner calls, and R22 is already a drained upload, so no debate runs while it applies. It adds five tables, none of them read by a request role: `identity.public_review_event` (the log: hide, put back, take out a dig, correct, hide a report), `identity.public_review_correction` (a new text for one piece under the publication's key; the newest per piece wins and nothing that exists changes), `identity.public_review_detached` (a dig cut off when its debate was hidden) and `identity.public_review_read` (what a reviewer read), these four insert-only, and `staff.public_review_notice` (one content-free notice per person per step, the same loop and tries as 0142's). Its definers are `public_review_held`, `public_review_dig_out`, `public_review_row_off`, `public_review_report_off`, `public_review_row_closed`, `read_public_review_overlay`, `public_review_replay`, `public_review_apply`, `public_review_material`, `public_review_mark_read` and `public_review_list` in `identity`, `core.public_review_snapshot`, and `queue_public_review_notices`, `claim_public_review_notices`, `complete_public_review_notice`, `public_review_notice_user`, `read_public_review_command`, `read_public_review`, `read_public_review_list`, `public_review_body` and `public_review_act` in `staff`; the runtime calls the three staff readers' doors, `public_review_act`, the notice loop's three, `read_public_review_overlay` and `public_review_held`. A step needs a passkey of one of the two accounts of 0142's `staff.team_limit_authority`; only a hide goes without the independent alert. It widens `staff.audit_event`'s event check by `PUBLIC_REVIEW_CHANGED`, and it replaces 0039's `core.run_is_published` in place (a hidden debate is not published; it is before this chain, so no receipt declares it, and its signature, owner and grants stay). It keeps 0130's verifier, and it amends with `amendsPostconditionsOf` (field `function_definition`) the receipts of five steps: 0137's `current_publication_of_run` (no publication while hidden), `read_public_debate_updates` (the corrected page) and `read_own_public_contributions` (says a dig was removed or kept private); 0138's `path_line_json`, `main_answer_updates_json` and `read_data_export_tree_updates` (a row a review closed has no content); 0142's `read_audit_page` (leaves the new event out as it leaves the team's own), `owned_action_allowed` and `begin_owned_webauthn` (the two new actions); 0147's `read_public_dig_parent`, `join_public_tree`, `read_public_tree_of_run`, `read_public_debate_reports`, `read_public_page_owed`, `take_public_path_turn` and `read_public_answer_updates`; and 0149's `read_public_debate_updates`, `read_public_dig_parent`, `join_public_tree` and `read_public_tree_of_run`, which 0149 had redefined too. Owners and grants of the redefined functions stay as they were.

## The Report button and the sealed originals' six months (0151)

The forty-first step (decisions 35 and 36): `0151_public_flag.sql` with `public-flag-forward0151.json` and `packages/db/src/migration-forward0151.ts` (`loadForward0151`, `MIGRATION_FORWARD0151_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it replaces the proof's action lists every release calls, and R22 is already a drained upload, so no debate runs while it applies. It adds four tables, none of them read by a request role: `identity.public_flag` (a report: its words sealed under the publication's key, the check's answer, the dismissal; `guard_public_flag` lets a row only move forward and refuses a delete; erasing the reporter takes the link with `ON DELETE SET NULL` and keeps the words), `identity.public_flag_event` (who read the queue, who dismissed what) and `identity.public_review_purged` (what went after six months, by digest, no text), these two insert-only, and `staff.public_flag_notice` (one content-free notice per person, the same loop and tries as 0150's, in the kinds `PUBLIC_FLAG_HIDDEN` and `PUBLIC_FLAG_WAITING`). Its definers are `guard_public_flag`, `read_public_flag_target`, `open_public_flag`, `settle_public_flag`, `public_flag_queue`, `public_flag_mark_read`, `public_flag_dismiss`, `public_flag_replay`, `delete_public_flag_words_due`, `read_public_review_purge_due` and `public_review_purge` in `identity`, `core.public_review_replace_snapshot`, and `queue_public_flag_notices`, `claim_public_flag_notices`, `complete_public_flag_notice`, `public_flag_notice_user`, `read_public_flag_queue` and `public_flag_dismiss` in `staff`; the runtime calls `read_public_flag_target`, `open_public_flag`, `settle_public_flag`, `delete_public_flag_words_due`, `read_public_review_purge_due`, `public_review_purge`, the notice loop's three and the two staff doors. The limits on reports are the API's and reach `open_public_flag` as arguments, so no number of theirs is in this file; the database counts them from its rows, under locks. `settle_public_flag` hides through 0150's `public_review_apply`, with the nil staff id for "the automatic check", only on `AGREE` and only for a debate never hidden. The six months' purge disables the `reject_mutation` trigger of the rows it replaces inside its own transaction, as 0129 does in a step, and only `public_review_purge` and `core.public_review_replace_snapshot` do. It keeps 0130's verifier, and it amends with `amendsPostconditionsOf` (field `function_definition`) the receipt of one step: 0142's `owned_action_allowed` and `begin_owned_webauthn` (the new action `PUBLIC_REPORT_DISMISS`). Owners and grants of the redefined functions stay as they were.

## A reporter's own reports in their export, and what the AI checks on public rows used (0152)

The forty-second step: `0152_report_export_and_check_usage.sql` with `report-export-forward0152.json` and `packages/db/src/migration-forward0152.ts` (`loadForward0152`, `MIGRATION_FORWARD0152_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: the release before reads and writes none of what it adds, so it needs no drain. It adds one table, read by no request role: `identity.public_check_usage` (per check of a public row, what the judge reported using: calls, tokens, cost when the vendor says; ids and numbers only; insert-only by `core.reject_mutation`), and two definers: `record_public_check_usage`, which the runtime calls, and `read_data_export_public_flags`, which only `debateai_data_export_worker` calls and which hands the export which debate, when, what became of the report and its sealed words. It reads no verdict, no reason, no judge and no token column, since what the AI answered is about other people's text and a cost is left out of every export. The words stay under the publication's key; the run id goes out only to find that key, and the archive leaves it out. It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## A finished dig stops counting in the test site's estimate (0153)

The forty-third step: `0153_dig_tree_settled.sql` with `dig-tree-settled-forward0153.json` and `packages/db/src/migration-forward0153.ts` (`loadForward0153`, `MIGRATION_FORWARD0153_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: the release before reads and writes neither its table nor its functions. `identity.dig_tree_settled` holds the runner's mark, ids and a time only, written through `identity.mark_dig_tree_settled`. `identity.dig_is_settled` is what `PREVIEW_UNFINISHED_RUNS_SQL` reads, and for a dig on a public debate it reads 0147's own marks. No mark keeps the hold, so an open rewrite, climb or answer update is never hidden.

## Iceland and Liechtenstein in the Region list (0154)

The forty-fourth step: `0154_region_iceland_liechtenstein.sql` with `region-iceland-liechtenstein-forward0154.json` and `packages/db/src/migration-forward0154.ts` (`loadForward0154`, `MIGRATION_FORWARD0154_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it only widens 0095's `registration_region_country_code_check` by `IS` and `LI` (dropped `IF EXISTS`, added `NOT VALID` under a `-- n1: reviewed` line, as 0125 widens its kind list): every code the release before writes stays accepted. It adds no table, function or grant. Its postcondition records the CHECK's name, table and kind, not its code list, which `registration-region-database.test.ts` B2 pins equal to `REGION_COUNTRY_CODES`, so a later step may widen it again without drift. It keeps 0130's verifier and amends no earlier step's receipt.

## The owner's two writes on their own answer (0155)

The forty-fifth step: `0155_owner_answer_writes.sql` with `owner-answer-writes-forward0155.json` and `packages/db/src/migration-forward0155.ts` (`loadForward0155`, `MIGRATION_FORWARD0155_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it only adds two definers, which the release before never calls: `core.record_owned_investigation_request` (the gap-investigation request's row) and `memory.unlink_owned_memory_link` (the memory link's UNLINKED event). On the real logins the runtime may neither insert the first nor lock the second's link, so both buttons answered 500. Each locks the run through 0040's `core.lock_owned_live_runs`, checks the owner again after the lock and answers NULL for every refusal. Both are owned by `core.lock_owned_live_runs`'s owner and granted to `debateai_runtime` only; no table right changes. Its postcondition records the two functions (owner, definer, settings, body, ACL). It keeps 0130's verifier and amends no earlier step's receipt.

## The moderation notice (0156)

The forty-sixth step: `0156_moderation_notice.sql` with `moderation-notice-forward0156.json` and `packages/db/src/migration-forward0156.ts` (`loadForward0156`, `MIGRATION_FORWARD0156_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it only adds, and touches no earlier object: two new tables, `identity.moderation_notice` (the email owed to the person whose content a review took off the public page) and `identity.moderation_notice_since` (one row, the time the step was applied, which `core.reject_mutation` and the truncate guard keep from being changed), and four definers owned by `identity.public_review_apply`'s owner. `identity.queue_moderation_notices()` is internal and granted to no login: it queues one notice per `HIDE`, `REMOVE_DIG` or `HIDE_REPORT` row of 0150's append-only `identity.public_review_event` recorded since that time, for that piece's author; it reads 0150's log and changes nothing of it. Three are granted to `debateai_runtime` only: `identity.claim_moderation_notices` (queues first, then claims), `identity.read_moderation_notice` and `identity.complete_moderation_notice`. The release before calls none of them. Its postcondition records the two tables and the four functions. It keeps 0130's verifier and amends no earlier step's receipt.

## The moderation statements (0157)

The forty-seventh step: `0157_moderation_statements.sql` with `moderation-statement-forward0157.json` and `packages/db/src/migration-forward0157.ts` (`loadForward0157`, `MIGRATION_FORWARD0157_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it only adds, under new names, and touches no earlier object: 0150's review log and 0151's Report button keep their tables, guards and functions, and the release before keeps calling them. Three new append-only tables, keyed by the log's `event_id` or the report's `flag_id`: `identity.moderation_ground` (the ground of each review step: one or more fixed codes, the source of the facts and the facts a person typed, sealed under the publication's key), `identity.moderation_decision` (the final ground of a debate that stays hidden) and `identity.public_flag_quote` (the automatic hide's quote, sealed), each under the truncate guard and a trigger that lets its sealed words go only forward. Eight identity functions owned by `identity.public_review_apply`'s owner, and staff's grounded body and change door (`staff.public_review_body_grounded`, `staff.public_review_act_grounded`) owned by `debateai_staff_security_owner`, under 0150's action names, so the proof's key set and action list do not move. The release before calls none of them. Its fourth section adds the statements of reasons (DSA Art 17; the owner's D1, D3, D7-D9 of 6 November 2026): `identity.moderation_statement` (one per person a step affects, the debate's author, a digger, a report's writer, or a person whose piece left with the review, gone with the account), `identity.moderation_statement_seen` and `identity.moderation_statement_since` (the start, 0156's own, so nothing before 0156 is told), and ten identity functions: the queue the sender runs when it claims, never the step itself, so a hide is never slowed or refused by it; the ground each statement gives; claim, read and complete, as 0156's; the person's own statements for the signed-in page; the twelve months' deletion of the typed facts and the quote; and the digger's own review line. 0156's queue is never written to: this release stops claiming it. `staff.public_review_act_grounded`, `identity.record_public_flag_quote` and section 4's six doors (`claim_moderation_statements`, `read_moderation_statement`, `complete_moderation_statement`, `read_own_moderation_statements`, `delete_moderation_words_due`, `read_own_contribution_review`) are granted to `debateai_runtime` only. Its sixth section answers the people who report (DSA Art 16(4)-(6); D4): `identity.public_flag_answer` (a close's outcome, NO_BREACH or ACTED, keyed by `flag_id`, beside 0151's dismissal, which the close still writes through `identity.public_flag_dismiss`), `identity.public_flag_mail` (one mail of each kind per report: the receipt, the automatic hide, the automatic not-found, and a person's decision, read to the reporter's own address at sending time, so an erased reporter is never mailed) and `identity.public_flag_mail_since`; eight identity functions (the mail locale, the queue, claim, read and complete, the five minutes' sweep of a report left CHECKING through 0151's own settle, the close's identity half, the queue with its outcomes) and staff's two doors, `staff.read_public_flag_queue_answered` and `staff.public_flag_close`, the latter 0151's Dismiss with the outcome in the passkey's body under the same action name, `PUBLIC_REPORT_DISMISS`. Its eighth section adds the person's own export of all of it, `identity.read_data_export_moderation` (the statements in full, 0156's earlier notices, and how each of their reports was closed and which mails went), granted to `debateai_data_export_worker` only, whose boot check now counts 23 functions. Its postcondition records the nine tables and the thirty-one functions. It keeps 0130's verifier and amends no earlier step's receipt.

## The small AIs before Start in the quota (0158)

The forty-eighth step (V4 start step, plan 2026-11-03 Task 18): `0158_pre_start_charge.sql` with `pre-start-charge-forward0158.json` and `packages/db/src/migration-forward0158.ts` (`loadForward0158`, `MIGRATION_FORWARD0158_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. The small AIs before Start (the angle planner, the list writers, the merges, the combine and the fit check) run before a debate exists, as step 2's small AI does, so they have no run to pin their cost to. `identity.pre_start_charge` holds one row per call: the person, the kind of call, the cost, the time and, for a team member, the grant; never the question, the lists or the paths. `identity.record_pre_start_charge` writes that row and a run-less `PRE_START` row in `ledger.model_spend` together, and refuses a reference that names another kind. An erased account takes its rows by cascade. The export gets the time and the kind of each call. It redefines 0144's `billing.read_internal_grant_spent` and `staff.read_team_internal_spent`, and declares that for both 0140's and 0144's digests, which pin them (`amendsPostconditionsOf`, `field: function_definition`).

## The chosen paths, sealed per run (0159)

The forty-ninth step (V4 start step, plan 2026-11-03 Task 19): `0159_start_paths.sql` with `start-paths-forward0159.json` and `packages/db/src/migration-forward0159.ts` (`loadForward0159`, `MIGRATION_FORWARD0159_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: three new core tables and seven new definers, which the release before neither reads nor writes. `core.start_path_set` (one per debate) and `core.start_path` (one per chosen path, b1..bN) hold codes in the clear and their words sealed under the debate's own key, bound by 0132's content check (called, not redefined) to the run and to the path id; there is no foreign key to `core.run`, so erasing the debate is shredding its key. `core.carry_on_mark` holds DUE, BEGUN and DONE, ids and codes only. Only `debateai_runtime` may run the seven definers; every one leaves PUBLIC first, because the API's boot check counts the core functions the content-provision login may run. It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## The path results per run (0160)

The fiftieth step (V4 start step, plan 2026-11-03 Task 21): `0160_path_results.sql` with `path-results-forward0160.json` and `packages/db/src/migration-forward0160.ts` (`loadForward0160`, `MIGRATION_FORWARD0160_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: four new core tables, four content guards of its own and six definers, which the release before neither reads nor writes. `core.path_root` (one per argued path, b1..b8, its root a node of the same debate) and `core.path_root_repoint` (a path's root moving from a root a reclaim set aside to a live one, as 0119's answer roots do) hold ids and codes only; `core.path_outcome` (each path's answer so far, its state in the clear) and `core.path_gap_round` (one per debate) hold their words sealed under the debate's own key, bound by this file's attestation guards (0117's model) to the path id and to the run. All four are append-only and behind 0040's erasure barrier; an erased debate answers `RUN_ERASED` to every writer and reads as nothing. Only `debateai_runtime` may run the six definers, and no role reads a table; every function leaves PUBLIC first, because the API's boot check counts the core functions the content-provision login may run. It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## The path progress per run (0161)

The fifty-first step (V4 start step, plan 2026-11-03 Task 53a): `0161_path_progress.sql` with `path-progress-forward0161.json` and `packages/db/src/migration-forward0161.ts` (`loadForward0161`, `MIGRATION_FORWARD0161_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: two new core tables and five definers, which the release before neither reads nor writes. `core.path_step` (each step a chosen path reached: finding sources, arguing, checking) and `core.path_point_mark` (each mark a point of the same debate got: put forward, being checked, checked, found with its trust word) hold ids and codes only, so nothing is sealed and neither is a carrier; both hang off 0159's `core.start_path_set`, take only the debate's own chosen paths and nodes, are append-only and behind 0040's erasure barrier; an erased debate answers `RUN_ERASED` to both writers and reads as nothing. `core.read_carry_on_mark` reads how far 0159's carry-on marks have gone, and `identity.count_public_reports` counts a public debate's reports that did not fail (0147's; one still being written counts as 0147 counts it, a press left unwritten does not), the owner's own and everyone's, so only a debate's very first report uses the kept reserve (owner answer Q20). Only `debateai_runtime` may run the four core definers and only the API's `debateai_billing_runtime` the counts, and no role reads a table; every function leaves PUBLIC first, because the API's boot check counts the core functions the content-provision login may run. It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## The saved questions (0162)

The fifty-second step (V4 start step, plan 2026-11-03 Task 39d; owner answers S3 A, S4 A and S5 A of 4 Nov): `0162_saved_questions.sql` with `saved-questions-forward0162.json` and `packages/db/src/migration-forward0162.ts` (`loadForward0162`, `MIGRATION_FORWARD0162_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. Expand because it is additive only: one new identity table and six definers, which the release before neither reads nor writes. `identity.saved_question` keeps a person's questions not started yet, at most 20 per account: ids, a revision, two times and two envelopes (a short title for the list, and the whole step 2), each sealed under the question's own key, whose name `saved-question:<id>:v1` both table CHECKs pin to the row's own id; the key itself is a file outside the database (`FileSavedQuestionKeyStore`, `packages/crypto`), and account closing destroys it in its own key step (`packages/db/src/account-erasure.ts`). No text, key, fingerprint, plan or version column and no link to `core.run`, so the table is not a content carrier; it is keyed by the account's `owner_ref` with ON DELETE CASCADE, so account erasure removes its rows with the account, and 0110 is not changed. Only the API's `debateai_billing_runtime` may run the five API functions (create, save, the list, one read, the delete) and only `debateai_data_export_worker` the export reader, behind 0128's lease; no role reads the table, row security stays off (outside 0130's scope rule), and 0115's export owner owns it all, as 0131's. It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## The carry-on digs without a live sign-in (0163)

The fifty-third step (V4 start step, plan 2026-11-03 Task 56a; decision record answer 11, owner ruling 3 Nov night): `0163_carry_on_session_free_digs.sql` with `carry-on-forward0163.json` and `packages/db/src/migration-forward0163.ts` (`loadForward0163`, `MIGRATION_FORWARD0163_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it redefines 0123's `core.create_encrypted_run` in place and adds CHECKs and a UNIQUE index to two existing tables; the V4 start step's release is a drained upload already (0158), so no debate runs while it applies. With "Let the AIs carry on to the report" ticked, the server digs each of the debate's chosen paths after the person has left, signed out or not. A dig is a new encrypted run, and 0040's provision needs a live session, so this step adds the second way 0123 added for a re-admitted run, with tighter limits. `core.prepare_carry_on_run_key_provision(parent, new, path)` (the content-provision role's only) copies the debate's binding (its user and identity session) to the new run, marked with the debate and the path, and its intent marked with the debate: `CARRY_ON_DIG_INVALID` unless the debate is an owner's encrypted run with that chosen path (`core.start_path`) whose carry-on is BEGUN and not DONE (0159's `core.carry_on_mark`) and whose content is still live (`core.run_private_content_is_live`: a debate the person deleted is never dug, as 0123's re-admission never takes one), `CARRY_ON_DIG_OWNER_GONE` when its binding is gone or the account is no longer active or no longer the debate's owner, `CARRY_ON_DIG_TAKEN`, after the account's lock, when a binding already names the debate and path, or the debate is Free and any binding names it (one dig in all). `core.lock_carry_on_run_key_provision_for_commit` is 0123's readmitted lock on that marker, ending on "BEGUN and not DONE, the content still live, and the debate's newest owner is still this one"; no role is granted it. `core.create_encrypted_run` is 0123's §2 byte for byte with one more branch, which sends a carry-on intent through that lock and only through it. The binding's two markers are both set or neither (a path b1..b8), never beside 0123's re-admission marker, and a UNIQUE index keeps one binding per debate and path, so a dig is never tried again. Ids and codes only. It keeps 0130's verifier and amends with `amendsPostconditionsOf` (field `function_definition`) the receipt of one step: 0123's `core.create_encrypted_run`. Its owner and grants stay as they were.

## A dig under the main question updates the main answer (0164)

The fifty-fourth step (V4 start step, plan 2026-11-03 Task 55e; spec 2026-11-03 §4.4): `0164_main_answer_path_added.sql` with `main-answer-path-added-forward0164.json` and `packages/db/src/migration-forward0164.ts` (`loadForward0164`, `MIGRATION_FORWARD0164_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Digging a path the person left out before Start ("+ N more") is a dig under the main question: it shows up as a new first-level path, and the main answer updates, as approved for first-level changes. Such a dig writes no rewrite and no climb's row, so its version names the dig itself: 0138's CHECK `main_answer_update_trigger_check` on `identity.main_answer_update.trigger_kind` is replaced, same name, with `PATH_ADDED` after `PATH_REWRITE` and `PATH_UPDATE` (validated: every stored row is one of the two). Nothing else changes: no column, function, grant or row; 0138's one version per trigger and its erasure rule (an erased dig leaves the version it triggered as written) stand. 0138's postcondition digest holds that CHECK's definition, so the step declares an amendment of 0138's postcondition, a new shape of `amendsPostconditionsOf` (field `constraint_definition`, with the table and the CHECK). Drained because of that amendment: a release that does not know this step refuses an amendment by it (`AMENDMENT_BINDING_DRIFT`), so it is never run beside one; the V4 start step's release is a drained upload already (0158). Its own postcondition digests the CHECK's name, table, kind and validation, not its list of kinds (as 0154), which the step's contract test and the v2 report suite pin. It keeps 0130's verifier.

## A failed question gives back its path-list charge (0165)

The fifty-fifth step (V4 start step, plan 2026-11-03 Task 57c; the owner's 5 Nov answer Q20 A and its second-round follow-up; Task 57d, the owner's 6 Nov answer "Random id", edited in place before any upload): `0165_pre_start_release.sql` with `pre-start-release-forward0165.json` and `packages/db/src/migration-forward0165.ts` (`loadForward0165`, `MIGRATION_FORWARD0165_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Each charge before Start (0158) now names the try it was made for, a random id the API mints once per reading before Start and carries inside the signed check (a combine over a dig's picks names that dig's try); nothing made from the question's words is stored: `identity.pre_start_try` (the charge, its person, its try, and from Start the debate it was given to, at most once; append-only but for that one link; an erased account takes its rows; no request role reads it), written with the charge by `identity.record_pre_start_try_charge` (0158's writer and the try's row in one transaction). At Start `identity.link_pre_start_try` gives the person's charges of that try not yet given to a debate to their new debate (the debate's latest owner only). 0158's three readers (`identity.read_pre_start_spent`, `billing.read_internal_grant_spent`, `staff.read_team_internal_spent`) leave out a charge whose debate has a FAILED work item, so the person's day, week and month, a team member's grant and the team's limit fall by exactly that charge, once; the site's day keeps it (the money was spent), as a debate set aside keeps its spend in the site's day (0123's waiver). Nothing is written when a debate fails, so a charge is given back once and never twice. `identity.read_run_quota_used` says whether a person's debate used any quota (its own counted spend, waiver respected, or a charge before Start not given back): `NONE` or `SOME`, for the failed debate's read. 0140's, 0144's and 0158's postconditions digest the readers, so the step declares those amendments; drained because it redefines them (no expand step could), and the V4 start step's release is a drained upload already (0158). Its own postcondition digests its tables and its functions; no billing relation or function is new, so verifier 130 stays in force.

Task 57e (the owner's 6 Nov rule for a failed question: re-use what was already paid for, give back only what cannot be re-used, one automatic retry; edited in place before any upload) changes what is given back and adds the retry's record. `core.run_pre_start_kept` (a codes-only definer of 0159's owner, granted to the readers' owner alone, so 0159's table and 0123's waiver keep their ACLs) says whether a debate keeps, for the person, paths they chose from the list (0159's set, from the menu; not a debate an upload set aside, whose waiver says it used none of their quota); the three readers and `identity.read_run_quota_used` give a charge back only when its debate FAILED and keeps no such paths, because "Ask this again" starts the question again on them, with its clarifying answers, and calls nothing before Start. A debate that built its own paths, a dig, or one with no set gives its charges back, as before; a debate the person deleted keeps them. `core.work_item_retry` (one insert-only row per work item: its run and when its retry is due, ids and times only; no role reads it) is written once by `core.record_work_item_retry` (the runner's role only, for a CLAIMED item): a debate that stopped on our side keeps its claim until then, the lapsed re-send hands it to a runner again, which resumes it (0119), and a work item that has a row is never retried again.

Task 57f (the owner's 7 Nov answers: "continue where it 'broke', and not charge the customer again ... Only if we can't re-use, then we need to pay for this ourselves"; edited in place before any upload) lets a failed debate continue where it stopped. `core.continue_failed_run` (the API's role only; owner-checked against the debate's latest owner, under 0134's lock) puts the person's own FAILED debate's newest work item back to be claimed (a lapsed claim, as a copy that let go of it leaves it, its terminal reason cleared: the API's wake hands it on, or the runner's re-send of lapsed claims if the wake fails), so a runner resumes it from what it saved (0119), and records each re-open in `core.work_item_reopen` (insert-only, ids and times only; no role reads it); a second press while it runs answers CONTINUING with nothing written. It refuses an erased debate, one an upload set aside (0123's waiver), one never queued as a debate, a settled one and one paused at the month wall; a debate of an older release is moved here in the same transaction, as 0143's hand-over. `core.read_run_continue` (the API's role only) gives the facts the API's one rule reads (whether the stop was ours is that rule's). The pre-Start readers keep their meaning: a continued debate is not FAILED while it runs (its charges count), one that ends DONE gives nothing back, one that fails again keeps the kept charges. `ledger.model_spend_call_waiver` is the waiver, call by call: an earlier copy's charged attempt for a call a later copy had to buy again (no answer, or an answer that no longer answers it), written once by `ledger.record_call_waiver` (the runtime role; only a charge recorded on that same debate) from the runner's replaying gateway; the two funded readers and `identity.read_run_quota_used` leave it out, and `ledger.call_waived_attempts` (the readers' owner's; for the runtime role) names the person's for the subscription reader in packages/budget, so the person pays each call once; the site's day and the debate's ceiling still count it. The postcondition digests the four tables and the thirteen functions.

## A later main-answer version revises the newest one, whichever table holds it (0166)

The fifty-sixth step (V4 start step, plan 2026-11-03 Task 56g; the coordinator's ruling of 7 Nov on the Task 56f review, option A): `0166_main_answer_times.sql` with `main-answer-times-forward0166.json` and `packages/db/src/migration-forward0166.ts` (`loadForward0166`, `MIGRATION_FORWARD0166_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. A public debate's main answer keeps its versions in 0138's `identity.main_answer_update` (under the debate's key, while its owner is here) and in 0147's `identity.public_answer_update` (under a dig's key, while the debate's key may not be used); the page shows the newest of either. With the owner suspended again after being back, or erased after a suspension, the runner reads 0147's versions only, since 0138's reader answers nothing for a debate that is not live, so the next version revised 0147's newest instead of the newer one written while the owner was back. `identity.read_main_answer_times(uuid)` lists the debate's finished versions 0147 does not hold, oldest first, whatever the debate's state: 0138's rows, each at its own time, and the page's copies (0137's `identity.public_debate_update`, never deleted) of versions neither table holds any more, as 0138's rows once an erasure took them, each at its copy's time, never earlier than the version's own. Ids and times only, never content. The runner then revises the page's copy when one is newer than 0147's newest. Expand because it is additive only: one new definer, owned by the owner of 0138's and 0147's readers and granted to `debateai_runtime` only (the API's roles hold it through `debateai_runtime`, as every runner reader of 0138 and 0147), which the release before never calls; no table, column or earlier grant changes. Its postcondition records the function (owner, definer, settings, body, ACL). It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## A visitor's report of a public debate carried by a run of their own (0167)

The fifty-seventh step (V4 start step, plan 2026-11-03 Task 56h; the owner's answer of 7 Nov afternoon, Q5, "Yes, from what is there"): `0167_public_report_own_carrier.sql` with `public-report-own-carrier-forward0167.json` and `packages/db/src/migration-forward0167.ts` (`loadForward0167`, `MIGRATION_FORWARD0167_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. A report on a public debate needs a carrier, a live run whose key seals the report and under which the runner records its calls (0147). 0147's four-argument press takes the debate's own run while its author is here, else the newest allowed dig whose digger is here, else answers NO_CARRIER, so with the author gone and nobody's dig on it nothing could carry a report. `identity.open_public_report_own_carrier(uuid,uuid,uuid,boolean,uuid)` is 0147's press, the same answers in the same order, with two more carriers after the dig, both the presser's own, never the author's and never another person's: the carrier of their earlier report of this debate, still theirs and live, on which no debate ever ran or waits; else the fifth argument, the run the API made for this report (the presser's own, live, not the debate's run, with no work item and no waiting-line row), so its ledger holds the report's calls and nothing else. Who pays is unchanged (the writer). Expand because it is additive only: one new name beside 0147's press, owned by the owner of 0147's four-argument press and granted to `debateai_billing_runtime` only, which the release before never calls; 0147's press, every table and every earlier grant stay as they are. Its postcondition records the function (owner, definer, settings, volatility, body, ACL). It keeps 0130's verifier and amends no earlier step's receipt (`amendsPostconditionsOf` is empty).

## A debate an update set aside continues where it stopped (0168)

The fifty-eighth step (V4 start step, plan 2026-11-03 Task 57j; the owner's answer of 7 Nov afternoon, "Continue, they pay the rest"): `0168_set_aside_continue.sql` with `set-aside-continue-forward0168.json` and `packages/db/src/migration-forward0168.ts` (`loadForward0168`, `MIGRATION_FORWARD0168_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. A debate an upload set aside (0123: FAILED with `RUN_SET_ASIDE:<reason>` and its one waiver row) used to offer only a new question. Now 0165's `core.continue_failed_run` re-opens it like any stop of ours, but only when the same step moves it to another release (the API's hand-over destination, current and with its settings version passed): a set-aside is bound to its own release, so there the same wall would meet it again. Each such Continue is a row of the new insert-only `ledger.set_aside_continue` (work item, re-open number, run, time; no role reads it). `ledger.spend_waived_until(uuid)` is the money bound: a waived debate's charges recorded before it are the site's: `infinity` while the debate is set aside now or was never continued from a set-aside (0123's waiver, exactly as before), else the newest such Continue's time; `-infinity` with no waiver. 0165's `identity.read_pre_start_spent`, `billing.read_internal_grant_spent`, `staff.read_team_internal_spent` and `identity.read_run_quota_used` read it beside 0123's waiver clause (charges before Start included), as packages/budget's subscription reader does; every site-day reader still counts everything. The waiver alone no longer refuses Continue. 0165's `core.read_run_continue` also says `failed_continues`, how many re-opens of the newest work item ended FAILED again on their own (a count only, for Task 57m): a re-open that ended in an update's set-aside is never counted (Task 57m-fix, the owner's answer of 8 Nov), an earlier one known by the next Continue of a set-aside (its `ledger.set_aside_continue` row, re-open number 2 or more), the newest by the debate set aside now. Drained because it redefines 0165's six functions in place (declared as amendments of the postconditions of 0140, 0144, 0158 and 0165); the V4 start step's release is drained already (0158). The bound is owned by the migrator, as 0165's §4a and §7a, and granted to `debateai_staff_security_owner` (the readers call it as their definer) and `debateai_runtime`. Its postcondition records the table (owner, ACL, columns, constraints, indexes, triggers) and the seven functions (owner, definer, settings, body, ACL). It keeps 0130's verifier.

## The runner reads which settings are switched on (0169)

The fifty-ninth step (V4 start step, plan 2026-11-03 Task 57o-fix; the owner's answers of 8 Nov, "Use today's settings" and "Your switched-on one (Recommended)": "Needs one small permission: the runner may read which settings are switched on (a number, nothing private), added in the same database step as the records (0169)"): `0169_piece_settings_version.sql` with `piece-settings-version-forward0169.json` and `packages/db/src/migration-forward0169.ts` (`loadForward0169`, `MIGRATION_FORWARD0169_` refusals), `-- n1: expand`, `-- n1: keeps-verifier`. When the runner writes a new piece of an older debate in the background (a report, a path rewrite, a tree update, a public check, "Add to researched") and refuses that debate's own settings version, the piece is written with the version the owners switched on (0124's activation pointer; an empty pointer is the release's own), exactly as Continue and new debates use it, or with the release's own if the runner refuses that one too. So `debateai_runtime` may now call 0124's `register.read_active_settings_version()` (side-by-side spec §13 D8 had kept it for the API's role and the release operator); the reader stays the release owner's definer, no runtime role reads the pointer's table, and the runner asks at most once a second. Expand because it is additive only: one grant, which the release before never needs; no table, function or earlier grant changes. 0124's postcondition digests the reader's grants, so the step declares that amendment with a new kind, `function_acl` (the step, the functions and the roles granted). Its postcondition records the reader (owner, definer, settings, volatility, body, ACL). It keeps 0130's verifier.

The same step, before it is released (Task 57p; the owner's answer of 8 Nov, "On each piece's record": "A new field on each of the eight records (report, rewrite, checks, …) saying which settings wrote that piece"), gives eight records a nullable `settings_version` (bigint, CHECK > 0 added NOT VALID, no default, nothing back-filled): `identity.web_reading` (0132), `identity.path_rewrite` (0134), `identity.investigation_report` (0136), `identity.path_update` and `identity.main_answer_update` (0138), `identity.public_answer_update`, `identity.public_contribution_check` (a public dig's check that passed) and `identity.public_report` (0147). Ten new writers, `<writer>_with_settings`, are the writers they supersede word for word with the version last, owned and granted as those (to `debateai_runtime` only); the runner passes the version of the run each piece's calls were charged to. The earlier writers stay, so the release before keeps writing (NULL) beside it: still expand. Those five steps' postconditions digest their tables' columns and CHECKs, so the step declares their amendments with a new kind, `column_added` (the step, the tables and the columns). Its postcondition also records the ten writers and the eight columns with their CHECKs. Rows written before the step keep NULL (unknown); nothing reads the column yet (the data export copies these records key by key).

## Replay: every applied step keeps its own checks

On a later `migrate()` EVERY applied step is checked by its receipt and by its postcondition digest (not only the
last one: after 0112, 0111's billing objects stay digest-checked), and every applied step that declares one runs its
own `replayVerifierSql` (the batch: `verify-auth-db-batch.sql`); both run again after each step a run applies, with
that step included, before that step's COMMIT — so a step's promises (for example the batch's "no runtime may publish
staff alert readiness") are still enforced after other steps are appended. A later step that deliberately
changes something an earlier step's verifier pins must change that verifier through its own reviewed step design; it
cannot silently pass. The effective-capability verifier of the last applied step (after 0129: 0111's, which the batch,
Part C's step, role rotation, the data export, the mail locale, the debate shape map, the language check's site cost,
the reclaim resume, the reply measures, the engine verdict, the engine's map answer step, the side-by-side releases,
the settings activation, the Italy-specific approval, the synthesis check, the publication review, the threat reports and the support answer scope keep; after 0130: `verify-effective-capabilities-130.sql`, which the V4 account memory (0131), the web evidence store (0132), the investigations (0133), the dig model (0134), the dig picks (0135), the investigation reports (0136), the public debates (0137), the tree updates (0138), the passage retention (0139), the funded spend kinds (0140), the path suggestions (0141), the team's one limit (0142), the hand-over (0143), the small AI's quota charge (0144), the pages waiting after "Add to researched" (0145), the public tree (0147), an erased account keeping its public debates (0148), a funded person's public report in the team's month (0149), a public debate under review (0150), the Report button with the sealed originals' six months (0151), a reporter's own reports in their export (0152), a finished dig's mark (0153), the security review's fixes (0171), the security fixes of audit run 3 (0178), the three recovery notice due indexes (0179 to 0181), the MFA recovery control user index (0182), a sign-up not finished within 24 hours being deleted (0183) and the staff re-key permit (0184) keep) still
runs at the end of every `migrate()`. A step that changes by design a field an earlier step's postcondition digests
declares it (`amendsPostconditionsOf`, 0130 below): the earlier step is then compared against its latest recorded
amendment instead of its receipt.

## One transaction per step (side-by-side §5)

`migrate()` no longer applies every pending step in one transaction (side-by-side uploads, spec
`docs/superpowers/specs/2026-10-21-side-by-side-uploads-design.md` §5, "Each step runs on its own"; plan A, task A6).
It takes the `debateai:schema-migrations` advisory lock for its session (tried with `pg_try_advisory_lock` every 50 ms,
holding no snapshot between tries, so a waiting migrator never deadlocks with a concurrent index step; released in `finally`;
a connection that cannot send the unlock is destroyed, which ends the lock with the session), then:

1. the prologue, one transaction: the ledger tables, the lineage and its receipts, the base recipe, the effective
   verifier, 0108, 0110 and `replayForwardChain` (the receipt table, its ACL, every applied step's binding, own checks
   and postcondition), which returns the applied prefix;
2. each pending step, its own transaction (`applyForwardStep`): the step's SQL, its verifier and postcondition, its
   ledger row and receipt, every applied step's own checks and postcondition with this step included, the receipt
   ACL, and the 0093 compatibility re-seal when the step moved `lineageEvidence`, all before that step's COMMIT.

Every transaction (`packages/db/src/migration-transaction.ts`) checks read committed and sets
`SET LOCAL lock_timeout = '2s'`: a step waits at most 2 s for a lock, so page reads that queue behind its waiting
`ALTER` wait at most that long too. A lock wait that ran out (SQLSTATE `55P03`) rolls the try back, logs
`[MIGRATION_LOCK_RETRY] <step> try <n>/5`, pauses 2 s and tries again; after the fifth it refuses
`MIGRATION_LOCK_TIMEOUT <step>` (or `PROLOGUE`) and nothing of that step remains. Any other failure is refused at once.
A step that fails, or a migrator killed between steps, leaves every earlier step committed with its receipt and its
re-sealed compatibility row; the next run replays them and continues at the next step.

Each step after `0122_engine_map_check.sql` declares its n1 header in its leading comment block
(`packages/db/src/migration-n1.ts` `parseN1Header`, the one parser A7 and A8 reuse): exactly one of `-- n1: expand` /
`-- n1: drained`, `-- n1: keeps-verifier` when its manifest names the verifier of the step before (the loader refuses
`MIGRATION_FORWARD_CHAIN_N1_KEEPS_VERIFIER` when the two disagree), and `-- n1: outside-transaction` for an expand step
whose whole body is one `CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ON <schema>.<table> …`. Such a step runs on
the session first with the same 2 s lock wait and retries (`runOutsideTransactionStep`: an INVALID index of that name
is dropped concurrently before the build); its step transaction then refuses
`MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID` unless an index of that name is valid and on the step's own table (the
header names it, `parseN1Header`'s `concurrentIndex`), and records the step like any other.
0122 and earlier declare nothing (all false). The modules `loadMigrationPlan` loads import only node built-ins and
`./migration-*.js` (standalone probes and the preview's superuser JIT creator load them), so their refusals are plain
Errors whose message starts with the code and which carry it as `.code`. The reviewed bytes of `migrate()`'s module
and of `migration-transaction.ts` are sealed in `tools/orphan-audit` (`NATIVE_MIGRATE_MODULE_SHA256`,
`NATIVE_MIGRATE_TRANSACTION_SHA256`) with their ordered controls.

## Database ahead (side-by-side §5)

During a side-by-side upload (spec `docs/superpowers/specs/2026-10-21-side-by-side-uploads-design.md` §5, "The N-1
rule"; plan A, task A7) the newer release migrates the shared database while the older release keeps running, and the
older release may restart. Its `migrate()` then meets ledger names it does not know. `splitLedger`
(`packages/db/src/migration-lineage.ts`) sets apart the **extra** ones: not known to this code, shaped like a step
name, and sorting after this code's last step. `identifyLineage` sees only the rest, so any other unknown name
(before this code's last step, or not shaped like a step) still refuses `MIGRATION_LINEAGE_REFUSED UNKNOWN_APPLIED_NAME`.

Each step after `0122_engine_map_check.sql` records its n1 header in the migrator-private declaration table
`public.debateai_schema_migration_step_n1` (`source_name` primary key with the step-name CHECK `fwdstep_source_check`,
`n1_expand`, `keeps_verifier`, `outside_transaction`, `chain_head_manifest_sha256` with a 64-hex CHECK, and
`recorded_at`; all NOT NULL). `applyForwardStep` writes the row in the step's own transaction, and its
`chain_head_manifest_sha256` is the manifest SHA-256 of the LAST step of the applying code's own chain, so one newer
release means one head. Steps up to 0122 have no row; 0123 has the first. `replayForwardChain` creates the table on first
use and checks its ACL like the receipt table's: owned by the installer, no grant, no column grant, no `debateai_` role
able to act as its owner, exact columns, three keys (`MIGRATION_FORWARD_CHAIN_DECLARATION_ACL_DRIFT`). It binds only the
receipts of this code's steps; the extra steps' receipts are left to the acceptance check.

Right after the replay, in the prologue transaction, `assertDatabaseAheadAccepted` (`packages/db/src/migration-ahead.ts`)
accepts the extra steps only when every rule holds, and otherwise refuses
`DATABASE_AHEAD_NOT_ACCEPTED <DETAIL> <name>` (the prologue rolls back):

1. every step of this code's chain is applied (`PENDING_KNOWN_STEP`);
2. every extra step has a receipt (`RECEIPT_MISSING`);
3. the receipts chain from this code's last manifest, one after the other, on the same base recipe (`CHAIN_BROKEN`);
4. every extra receipt names this code's last verifier, so the verifier this code runs is the one in force
   (`VERIFIER_CHANGED`);
5. every extra step has a declaration row (`NOT_DECLARED`) with `n1_expand` (`NOT_EXPAND`) and `keeps_verifier`
   (`NOT_KEEPS_VERIFIER`);
6. without `newerChain`: all extra steps carry one `chain_head_manifest_sha256`, so they come from at most one newer
   release (`MORE_THAN_ONE_RELEASE`);
7. with `migrate(pool, { newerChain })` (the newer release's `describeForwardSteps()`, from its root-owned plan): this
   code's chain is a prefix of it by name, manifest, source and verifier, and the extra steps are a prefix of the rest
   with the receipts' manifests and sources, each declared expand and keeps-verifier (`NEWER_CHAIN_MISMATCH`).

Rule 6 is skipped when `newerChain` is given (the preview always passes it; final review A1). A release T+1 that
applied 0124 and was rolled back, then its fix release T+1b that keeps 0124 byte for byte and adds 0125, leave two
chain heads (each `migrate()` records its own), yet rules 3 and 7 already prove one linear chain of that one newer
release, so T can still restart. Without the newer release's list the heads are the only proof of one release.

Accepted, `migrate()` has replayed every one of its own steps (receipts, own checks, postconditions, and its own last
verifier, which rule 4 shows is the one in force), applies nothing and returns
`{ appliedSteps: [], extraSteps: [<the extra names>] }`; on a database it is current with, `extraSteps` is empty and
`appliedSteps` lists the steps the run applied. Read-only helpers, for the release tooling: `verifyDatabaseAhead(pool,
options)` makes the same split, lineage and acceptance check in a `BEGIN READ ONLY` transaction and returns
`{ mode: "CURRENT" | "AHEAD", knownSteps, extraSteps }`; `readPendingForwardSteps(pool)` lists this code's steps the
database has not applied, with their n1 header (the release check refuses a side-by-side upload when one is not expand);
`describeForwardSteps()` describes this code's whole chain.

For as long as an older release can start on the database, two things are **frozen**: the declaration table's shape
(the older release checks its exact columns and keys before it trusts a row) and the SQL of `lineageEvidence()` in
`packages/db/src/migration-lineage.ts` (a newer step may re-seal the 0093 compatibility receipt with it, and the older
release compares that receipt with its own copy of the function). Changing either needs a drained upload, like 0123.

## Merge order: check the preview first

Before merging any branch with a forward step, read the live preview's applied steps (read-only):
`SELECT name FROM public.debateai_schema_migration ORDER BY name` and
`SELECT source_name FROM public.debateai_schema_migration_step`. **Whatever is applied there merges first** and keeps
its number: an applied step can never be renumbered (`migrate()` refuses an unknown applied name,
`MIGRATION_LINEAGE_REFUSED UNKNOWN_APPLIED_NAME`, unless it is a newer release's accepted step, above). Otherwise whichever branch merges first keeps its number and the
other renumbers just before its own merge (new file name, manifest `previous` and `migration`, the loader's two
constants, then every exact-chain test). The preview's native verify never applies a pending step (it refuses); only
the native operator's `apply-and-plan` applies one, with the owner's yes.

Recompute a digest with `node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' <file>`.

## The daily outbound mail limit (0170)

The sixtieth chain step, after the runner reading which settings are switched on, 0169 (owner's rulings of 2026-11-01; it replaces closed PR #113, whose
count lived in the API's memory): `0170_outbound_mail_limit.sql`, `outbound-mail-limit-forward0170.json`,
`packages/db/src/migration-forward0170.ts` (`loadForward0170`, appended last to `STEPS`, `MIGRATION_FORWARD0170_*` refusals). It
adds `identity.outbound_mail_daily_count` (one row per UTC day: counts and alert times only) and
`identity.outbound_mail_suppression` (keyed digests only), and four `SECURITY DEFINER` functions, EXECUTE for `debateai_runtime`
only. No login holds a right on the tables, so they are outside row-level security's rule (SPEC-v4 R1). The bounce and complaint
feed that fills the suppression list is still owed; until it lands the list stays empty. No billing object, so
`verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest.

It was built as 0153 on dev (#234). The owner moved it onto the V4 line on 2026-11-07, where 0153 is the finished dig's mark, so it
was renumbered to 0170 at that merge (every file and constant that carries the number, the manifest's `previous` re-chained to
0157, its digests recomputed, the chain lists re-pinned). Its number skips 0158 to 0169 on purpose: the start-step work holds
numbers there, and the chain only asks that each name sorts after the one before. If a step numbered below 0170 merges first, this
step keeps its number and its manifest's `previous` is re-chained to that step (recompute the manifest and the chain pins). If this
step reaches a database first, a later step must take a number above 0170, because an applied chain cannot take a step before one
it already holds.
That happened on 2026-11-09: the start-step steps 0158 to 0169 merged, so `previous` now names 0169 and its manifest
(`piece-settings-version-forward0169.json`); only this step's own manifest digest was recomputed.

## The security review's fixes in the database (0171)

The sixty-first step (the security review of 3 Nov 2026), after the daily outbound mail limit 0170: `0171_security_review_hardening.sql` with `security-review-hardening-forward0171.json` and `packages/db/src/migration-forward0171.ts` (`loadForward0171`, `MIGRATION_FORWARD0171_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it takes back and moves grants of 0132 to 0153, seven of 0128's and those of 0040, 0046, 0048, 0080, 0085, 0086, 0088, 0090, 0098, 0100, 0112, 0116, 0118, 0120 and 0126 and of the day's tables of 0066 and 0083 and the counter of 0000, makes 0000's sequence allocator a definer, adds an overload of 0085's verification delivery that the API calls in its place, and redefines in place functions of 0040, 0077, 0078, 0079, 0085, 0089, 0092, 0095, 0107, 0115, 0123, 0125, 0126, 0127, of 0131 to 0151 and of 0163 that the API, the runner and the erasure worker call, and the release that carries it must be a drained upload, so no debate runs while it applies. Keeps-verifier because it adds no effective-capability verifier: it creates no billing relation or billing function and changes no billing relation's or function's grants, owner, definer flag or settings, which `lineage/verify-effective-capabilities-130.sql` pins (it pins no billing body), so that verifier stays in force as it is; the owner checks it adds inside seven billing bodies (F5) move none of that. It is one step for every fix of the review the database must make, F2 to F5: each section of the file names its fix by its letter, and the file's contract checks each fix's end state as it applies. Once it is applied anywhere its bytes are fixed by its manifest and its receipt, so any later change is a step of its own. It changes an earlier body only by patching the live definition in place (`pg_get_functiondef`, one exact anchor counted first, as 0099 does; the function's owner, grants, definer flag, settings and volatility checked unchanged), and it drops nothing. F3: `identity.join_public_investigation`, 0137's first public join, which no code calls since 0147's `join_public_tree` took its place (`PostgresPublicDebateRepository` no longer offers it), is no longer the API billing role's to call (`REVOKE EXECUTE`); it stays in the database because 0137's postcondition digests it. The provisioner manifest records the revoke under its `privilegeRevocations` key, and 0137's own disclosure stays as 0137 granted it. F4a: the ten append-only guards of 0132 to 0147 let a row go inside their forget definer, and knew it by a setting the definer set for its own statements (`debateai.<scope>_forget`, nine settings), which any session may set for itself. The scope is now a row of the new `identity.private_forget_scope` (the transaction's id, from `pg_current_xact_id()`, which is the top-level transaction's inside a savepoint too, and the scope's name, one of the nine), written only through `open_forget_scope` and `close_forget_scope` and asked through `forget_scope_open`. No role holds a right on the table or may call the three; they take 0115's export owner, which owns every guarded table, every definer that opens a scope and nine of the guards (the tenth, 0132's, is the migrator's, the same role), and the contract checks that each owner may call what it calls. Each guard's reading of its setting is patched to the question, and each definer's setting on and off (the nine forget definers, 0139's `wipe_debate_passages`, 0151's `public_review_purge`) to the opening and the closing of its scope in the same places; the contract also refuses the step if any function still reads or sets such a setting. A setting opens nothing any more, and a scope never reaches another transaction. 0080's legal and 0084's billing retention guards keep their `debateai.retention_purge` setting: the billing purges set it by their SET clauses, which 0130's verifier pins, and this step moves no billing function's grants, owner, definer flag or settings. F4b: `staff.read_public_review` answers nothing, before it marks anything read, for a link that is no longer its debate's current publication (made private again, or published again under a new link), through the new `core.publication_is_current`, owned as 0039's tables are and callable only by `debateai_staff_security_owner`; a hidden debate still reads, as a hold writes no visibility event. F5: the owner-taking functions of 0131 to 0151 that the API's requests call believed the owner the API named, so a connection on the API's request login with no session, or with another's, could read and write any account's page memory, digs, pauses, purpose lines, reports and flags by naming it. The new `identity.request_owner_matches` (0115's export owner, callable only by `debateai_staff_security_owner`, whose `reserve_ask_clarify_charge`, `read_ask_clarify_spent` and five billing definers, 0092's `read_internal_allowance_for_run`, 0123's `read_internal_run_state` and `read_internal_allowance`, 0107's `settle_internal_provider_call` and 0140's `reserve_internal_provider_call`, ask it) answers whether the owner is the one the database sees for the connection: the account of the live session it presented (0130's `rls.context_owner_ref()`), or, with none, any owner for a login that holds the cross-account marker `debateai_rls_all_accounts` (the API's system logins, the runner, the scheduler) and none for any other. 0131's `page_memory_run_owned`, the ownership rule of eighteen of them, now asks it too; every other one the API's requests call refuses as its first statement with `REQUEST_OWNER_MISMATCH` (42501), but two plain SQL readers, `read_page_reading_level` and `read_own_public_contributions`, which ask in their WHERE and answer as for nothing stored, and 0144's `record_ask_clarify_charge`, which asks nothing of the connection. The charge is written after its AI call was paid, so it keeps 0144's rule that the site's ledger row is always written, and an owner question there could only leave a paid call out of its person's quota. The person is named before the call is paid, while the request's session is live: the API reserves each call's charge id for its person through the new `identity.reserve_ask_clarify_charge`, which refuses with `REQUEST_OWNER_MISMATCH` unless `request_owner_matches` agrees (and then the API makes no call), refuses an id already reserved for another owner with `ASK_CLARIFY_CHARGE_TAKEN` (23505; the same owner's repeat reserves nothing new, and the API's breaker counts the refusal without latching on it at once), and otherwise writes one row of the new `identity.ask_clarify_reservation` (ids and the time only; a row its charge never takes, as for a call the vendor refused, the day pot's gate stopped or that was abandoned, goes once it is an hour old with the reservations made after, whoever makes them, each taking up to 100 such rows of any owner, the oldest first, or with the API's hourly sweep, by an index on the time, so no row waits for its own owner to come back nor for anyone's next call, and none outlives about two hours; gone with the account by the cascade; outside the person's export, as it is a call's pending claim, gone with its charge or within about two hours, and the charge it leads to is exported as its time, and outside 0130's scope rule, as no request role can read it). The sweep is the new `identity.delete_ask_clarify_reservations_due`, which the API runs from a gated hourly timer and once each time its release becomes current, outside any request, so on its system login: it names no owner and takes any account's rows, in the batches it is asked (1 to 1000), so it is granted to `debateai_rls_all_accounts` alone, disclosed in the provisioner manifest. All three are the charge writer's owner's, `debateai_staff_security_owner`, so the writer needs no grant on the table; the table is no role's, and the reservation is granted to `debateai_runtime` as 0144 grants the charge, disclosed in the provisioner manifest. The writer takes the reservation of that very charge for that very owner, no older than an hour, and with none names the owner it is handed, whatever session its connection presents, as a login that holds the marker may name any owner, so its person row is always written and every paid call is in a person's quota. The writer is the cross-account marker's alone since this step (below), so the API calls it on its system login, which presents no session: the reservation, made on the request's own login while its session is live, is what names the person, and the API makes no call it could not reserve. An hour is ample: the API records every call within a minute of reserving it (its 8-second deadline aborts the call, a pool waits 5 s at most for a connection, production ends a statement at 30 s), so a reservation made with a token stolen and then revoked names no one past the hour; the writer's take, the prune and the sweep spell the one window, the take's the exact complement of theirs. It asks nothing about the session after the call, so a sign-out, an expiry or a step-up's replacement of the session's token while the call ran leaves the call in its person's quota, and a token that ended before the call reserves nothing, so no call is made. The writer also keeps the grant the API names only when it is that person's own, by its configured event, and was running when the call was reserved (with no reservation, when it is recorded): it reads 0092's `billing.internal_grant`, which its owner owns, and changes no billing object, so 0130's verifier stays in force. A grant that ended while the call ran still holds the call it admitted, as a run's admitted call settles on its grant; any other (another person's, made up, the wrong event, half a pair, or one ended before the reservation) leaves the call on the person's own plan, never refused, so the paid call is counted and nothing latches the API's breaker, and no account can fill a team's month by naming a member's grant. The site's day of spend is the system's to write. The three ledger writers that name no debate, 0118's `ledger.record_language_check_spend`, 0128's `ledger.record_question_check_spend` and 0144's charge writer, took any caller of `debateai_runtime` and any amount, so a request login with no session could fill today or tomorrow with one row and stop every paid call on the site until that day ended, and a member's own session could charge their own running grant any amount. They move to the marker (`REVOKE EXECUTE` from `debateai_runtime`, `GRANT EXECUTE` to `debateai_rls_all_accounts`): `apps/api/src/main.ts` records each paid call through its site, on its system login, inside the request that paid for it (X30 the language check, X31 the question check, X32 the clarify charge), and probes each writer there at boot, the clarify reservation on the request login (`askClarifyReservationPresent`). So does the `INSERT` on the day's tables, 0066's `ledger.model_spend`, 0083's `ledger.model_spend_hold` and 0066's `ledger.model_spend_reservation` (`REVOKE INSERT` from `debateai_runtime`, `GRANT INSERT` to the marker; `SELECT` stays), which a request login could write directly: a charge of any size on a debate of its own, a hold, or a reservation of any day that never expires, as row security never reached the reservations. Their writers in a request were the system login's already (the room's hold on its decision pool, the daily guard's reservation in its X23 frame), the synthesis check's charge goes through its own site (X33), and the runner, the scheduler and the waker hold the marker; the definers that write them write as their owners, and two a request login may call: 0107's `settle_internal_provider_call`, which asks the run's owner and writes only the call its admission reserved, and 0158's `identity.record_pre_start_charge`, the charge of a call before Start, which arrived with the second merge of the V4 line, writes the day for any owner it is handed (0165's try charge calls it) and stays open for a step of its own, in the census's fifth list (the step's contract and the integration suite census both). The room's count of the holds on the site's day (`readSiteCountedHoldsMicros`) runs in the X23 frame too, so inside a request it counts every account's holds, not the requester's alone. 0000's sequence counter (`ledger.sequence_allocator`), the one row every event's position is drawn from, which `debateai_runtime` could set back with no row security so that every event the site appended next collided with one already written, is written only through 0000's `ledger.allocate_sequence()`, a definer of the table's own owner now (`ALTER FUNCTION ... SECURITY DEFINER`, 0056's search path kept), with its callers as they were; `REVOKE UPDATE` takes the row from `debateai_runtime` (its `INSERT` stays: the one row's key admits no other). 0000's `core.work_item`, granted `UPDATE` on the same line, stays as it is: 0130's rule holds it to the connection's own debates, and the enqueue's `ON CONFLICT` needs it. Still open, for a step of its own: the logins that hold the marker may write the day at any size (the writers bound the day and the provider's name, not the amount); 0123's spend waiver, which a request writes for a debate of its own, sets that debate's spend aside from its owner's windows while the site's day still counts it; and the settlement watcher's and the evaluator's `UPDATE` on the counter (0015, 0023), logins no request holds. A person's own spend totals, 0144's `read_ask_clarify_spent` and 0149's `read_public_report_spent_by_funding`, refuse with `REQUEST_OWNER_MISMATCH` (42501) a connection that is not the owner's: each is a count that caps (the room, Continue, the clarify pool, the coarse fit, the usage page and the withdrawal add it into the person's windows), so a total answered as 0 would let that person spend more. Plain SQL readers before the step, each becomes plpgsql to refuse as its first statement and then returns the total its one `SELECT` reads. Every caller reads them for the session's own account inside its request (the clarify pool reads a refusal as an empty pool; the room, Continue, the usage page and the withdrawal fail before they decide or write), or on a login that holds the marker with no session (the runner's wall, the room's waker, the withdrawal command). Left out on purpose, and named so in the step and its tests: the billing functions `read_internal_grant_spent` and `read_internal_grant_commitments`, whose grants 0130's verifier pins and whose bodies this step leaves alone: 0140's admission and staff's allowance page (0146) read other members' totals through them as their owner, they hand back totals, and a request must name a member's owner, grant and configured event. A funded debate's grant and configured event can be read by its run id through 0092's `read_run_funding_basis` (left alone, as a refusal, below), so only the member's owner ref, which 0130's row rule keeps from every request (the ownership events, the charge scopes and the account rows show a request its own alone, and `billing.internal_grant` is no request role's), stands between a request and that member's totals: `tests/integration/security-review-hardening-database.test.ts` finds no definer either request login may call that hands back an owner ref for the ids a request can read, and no row of a relation it may read that holds one, but for 0159's `core.claim_carry_on_due` and `core.read_carry_on_begun` of the census's fifth list (below), which take only a limit. So since 0159 a request login can read the owner ref of any account with a carry-on due or begun, and those members' totals are open until the step that hardens them. A billing step of its own may split them. The functions only the runner or the API's system login call, with no owner, on any account's rows, move from `debateai_runtime`, which the API's request logins hold (through `debateai_billing_runtime` and `debateai_authorization_runtime`), to the marker (`REVOKE` from the one, `GRANT` to the other): the sweeps' readers and listers, and their settlements, wipes, marks and public page writers (among them the Free debates' `prepare_free_publication`, `publish_free_debate` and `refuse_free_publication`, the public dig's `settle_public_contribution`, `wipe_debate_passages`), the runner's own steps of one debate, which take only its run, turn or report: its web evidence, rewrites, turns, climbs, suggestions, month pause, closing's report and public dig writers, and their readers; the API calls five of them, only ever on its system login (the waker's list of stalled starts, the ask room's count of open work on its decision pool, the public page's sweep and its report check, the estimate's X21 read); and staff's notice and alert loops, which the API drains only from its gated timers, outside any request, so on its system login: 0128's threat report alerts (`threat_report_recipient_user`, the account of the staff holder each goes to, `claim_threat_report_alerts`, `complete_threat_report_alert`, and `erase_due_threat_reports`, the erasure of the reports due), and the claim, completion and recipient of 0142's team limit notices (`claim_team_limit_notices`, `complete_team_limit_notice`, `team_limit_notice_user`), 0146's allowance notices (`claim_allowance_notices`, `complete_allowance_notice`, `allowance_notice_user`), 0150's public review notices (`claim_public_review_notices`, `complete_public_review_notice`, `public_review_notice_user`) and 0151's flag notices (`claim_public_flag_notices`, `complete_public_flag_notice`, `public_flag_notice_user`). A request login with no session could claim every pending alert and notice and complete it as delivered, so none was sent; 0128's `hold_threat_report_email` stays as it was, as account erasure calls it for an erasure prepared and not yet committed. 0088's staff alert outbox moves too, which the staff runtime's dispatcher drains from its own gated timer, outside any request, on the API pool's system login: its claim (`claim_alert_delivery`, whose settings 0112 pinned), the claim's key mapping (`read_alert_key_mapping`), its settlement (`settle_alert_delivery`), the queue's status (`read_alert_delivery_status`) and 0090's `read_target_invitation_channel`, which needs a live claim's token, so a request login no longer claims a pending independent alert, with its key user's audit token, and settles it `DELIVERED` on a forged receipt. 0112's `release_alert_delivery` stays `debateai_runtime`'s, as 0112's verifier requires, and gives back only a live claim, which only the marker's claim hands out; the contract checks both. So do 0100's consumer security notice loop, a person's own takeover warnings (`claim_consumer_security_notices`, 0116's `read_consumer_security_notice`, `ack_consumer_security_notice` and `fail_consumer_security_notice`, which only the API's erasure reconciler calls, from its gated timer, on the authorization pool's system login; they were `debateai_authorization_runtime`'s, so the authorization request login could claim any person's warning and acknowledge it unsent), and the retention purges of rows already due, which the API runs only from its gated timers: 0046's `purge_expired_authentication_risk_signals`, 0126's `purge_expired_synthesis_check_removal_notices` and 0080's `legal.purge_expired_acceptance` (0094 made that one the API billing role's alone; 0130's verifier names no legal function, and the marker's other holders hold no right on the legal schema, so they can name it and not run it). The main census above sees such a loop, but tells it from an owner-keyed writer only by what it asks, as its arguments name only a limit, a notice, an alert or a claim; so the test keeps a loop census of the write-loops left (the three billing purges, the audit attempt, the three challenge prunes, 0000's sequence allocator and 0112's release of a claim), names apart the six such loops the two merges brought, each in the fifth list, and fails on a new one that asks nothing of the connection. The staff ceremonies and changes the API calls only through its staff repository, which `apps/api/src/main.ts` builds on the request pool's system login (the cross-account site X14), move as well: 0085's `grant`, `accept` and 0142's `authorize_action`, 0086's owned key ceremony (0142's `begin_owned_webauthn`, `read_owned_webauthn_challenge`, `fail_owned_webauthn`, `complete_owned_webauthn_registration` and 0094's `complete_owned_webauthn_assertion`), `identity.staff_read_owned_webauthn_key`, and 0088's `read_alert_user_mapping`, which a staff change's alert intent asks inside the staff member's request, now on the same site (`createStaffRuntime`'s `mappingPool`, the fourth X14 site). Each takes ids, a staff context or a ceremony handle and asks nothing of the session, so a request login could start any person's key ceremony, read any active account's audit token and ask any staff context's capability. Still open, for a step of its own: the owned ceremony's `ELEVATION` and `ACTION` purposes are bound to the user and the ordinary session's id, never to the session token's hash the API holds, as the team page's reader is, and binding them needs a new signature; 0085's `invite` and `disable`, which the same repository calls, stay `debateai_runtime`'s, as each consumes an action proof that only the owned assertion, the marker's now, writes. Those no code calls any more are taken back from the one role each had, 0133's `record_investigation_report` among them (0136's report writer marks a closing's report as its owner), and 0046's `read_authentication_risk_signals_for_recovery` (gated by the recovery's handle; nothing reads the signals back), 0140's `read_team_internal_spent` (0144's body; staff's month reader asks it as its owner) and 0085's first staff ceremonies, which 0086's owned ceremony replaced (`begin_registration_challenge`, `begin_invitation_challenge`, `begin_owner_possession_challenge`, and `complete_invitation_proof` and `complete_owner_possession`, which 0094's owned assertion completes as their owner); packages/db no longer offers them. 0085's `read_account_security_hold`, one bit of any user id, is taken from `debateai_runtime` alone: the authorization runtime keeps it, as the sign-in step-up asks it of the user row its login reads under 0130's row rule, and the owners of the definers that ask it of another account keep theirs (the contract checks both); it still answers the authorization login for any user id, which stays open. The marker's grants also reach the API's authorization system login and the scheduler's liveness login, which hold the marker and call none of them, as they reached them through `debateai_runtime` before. The run-keyed readers the API's answer read calls on its request login, which took only a run and asked only whether it was live (0132's `read_web_evidence`, 0133's `read_investigation_of_run`, 0134's `read_path_rewrites_of_run` and `read_web_plan`, 0135's `read_dig_picks_of_run`, 0136's `read_investigation_reports_of_run`, 0138's `read_path_line_of_run`, `read_main_answer_updates_of_run` and `read_run_purpose_lines_of_run`, 0139's `read_web_shown_quotes` and 0141's `read_path_suggestions_of_run`), now open with `page_memory_run_owned` of the run's own owner where they opened with its liveness alone, and the investigation's reader asks `request_owner_matches` of its member's owner, so a debate that is not the connection's answers as for nothing stored. `read_web_evidence` keeps its liveness question for the export worker's login alone (`debateai_data_export_worker`, which no request role holds): it reaches the reader only through 0132's `read_data_export_web_evidence`, under its lease of one account's export, which names only that account's debates. They stay `debateai_runtime`'s, as the answer read runs on that login, and the API only ever names its owner's own debates to them: the debate it read through 0130's row rule, the dig's parent and the investigation's digs, which 0134's rewrite turn and nested join keep to one owner; the rows another account's public dig climbed onto the owner's line are read through the owner's own debate and opened under the dig's key, and the public page reads 0147's and 0150's public readers, never these. 0147's `record_public_material`, the public copy the asks route and the report press write on the request login, refuses with `REQUEST_OWNER_MISMATCH` unless a dig's copy is keyed by the connection's own dig, by its run's own id, or a report's copy is for a report still open on this publication and carrier that the connection's owner opened; a login that holds the marker passes the owner half, and the shape holds for every caller. 0147's `read_public_path_line`, the runner's reader of a public debate's whole line (the author's private digs' turns and climbs, with their run ids, states, lineage and sealed texts, and held and refused public digs' rows), which the API's request login calls only for a digger's own rewrite, handed any request login every row of any published debate's line; its one `SELECT`, patched in place, now keeps only the rows of the connection's own runs, by `request_owner_matches` of each row's run's owner, so a request with no session, or another's, reads none, the digger still reads its own row, refused or held, and a login that holds the marker reads every row, a run whose key is gone included. 0151's `settle_public_flag`, which records the judge's verdict and hides a public debate on `AGREE`, believed the verdict of whoever called it, and 0151's `open_public_flag` counted against limits its caller passed, so a request connection with its own live session could open its own flag on any public debate never hidden before and settle it `AGREE`, which hid another account's debate until a person restored it. The settlement moves from `debateai_runtime` to `debateai_rls_all_accounts` (`REVOKE` and `GRANT`, recorded under `privilegeRevocations` and disclosed): the API's press calls it after the judge, inside the reporter's request, on its system login, through the cross-account site X38 (`apps/api/src/main.ts`), so no request login records a verdict of its own choosing, closes a flag or hides a debate (0157's `settle_stuck_public_flags`, which a request login may still run, records only `UNAVAILABLE`, sends the report to a person and hides nothing); the reporter is the one the opening named under the reporter's own session, and no settlement changes it. It still closes or hides only for a connection that presents the reporter's own session or none, and an `AGREE` now hides nothing for a report staff dismissed while the judge ran (its verdict is recorded and it goes to a person, `QUEUED`). The opening counts against the lower of the limits it is handed and the site's own: the new `identity.public_flag_site_limits` (0115's export owner, callable by no role; the opening asks it as its owner) reads the `abuseLimits` row (R22 decision 18) sealed at the settings version of the release `core.read_current_release()` names (its key's `r<N>`; a site row, the same in any version activated for it), so a request may tighten the API's numbers and never loosen them, and a `CURRENT` release whose version holds no such row, or one whose three flag members are not whole numbers from 1 to the schema's bound, refuses every opening with `PUBLIC_FLAG_LIMITS_UNRESOLVED` (55000), as an API whose own version holds none refuses to start (while a release older than the row, which has no Report button of its own, is `CURRENT`, every opening refuses so, until the switch away from it); no number of the limits is in the step. Still open, for a step of its own: a deployment that never switched to a release (a local one: a hosted site starts no debate before its first switch) counts against the caller's numbers, as before; and a flag a request opens outside the press, which nothing then settles, stays `CHECKING`, never judged and named to staff only in their queue, counting toward its debate's and the site's day of checks as a press does, now within the site's own limits. The `PUBLIC_FLAG_HIDDEN` notice an automatic hide queues reaches staff, as the flag notices' claim, completion and recipient are the marker's now (below), so no request login can mark it delivered unsent. The owner-taking functions older than 0131 that the API's requests call ask too, in place: 0126's `take_synthesis_check_removal_notice` and `synthesis_check_removal_notice_exists` and 0040's `core.lock_owned_live_runs` for an owner (its legacy asker's branch, which names no owner, as it was), each answering as for nothing stored; and 0127's `read_publication_review_state` (its own spelling of the owner, the run's asker id, kept as it is), which refuses with `REQUEST_OWNER_MISMATCH` a connection that is not the owner's, as its rows are read as refusals (an open ask, an approval or two asks leave the owner no ask), so no rows would read as never asked. A plain SQL reader, it becomes plpgsql to refuse first; its callers are the owner's own request (the review state's route and the answer index) and the export, on the system login with no session. 0128's `keep_threat_report` and `keep_threat_report_with_email`, which no product code calls and which let any runtime login file a report naming any account and alert staff, are taken back from `debateai_runtime`; `PostgresThreatReportRepository` no longer offers them. The billing functions keyed by a run or an owner that the request logins may call ask too, in their bodies, which 0130's verifier does not pin (it pins their grants, owners, definer flags and settings, and this step moves none of them). 0140's `reserve_internal_provider_call`, the admission of a funded debate's provider call, refuses (`REQUEST_OWNER_MISMATCH`) unless the helper agrees to the run's owner (its charge scope's, else its latest ownership event's), before it locks the owner or reads the grant, and 0107's `settle_internal_provider_call` refuses the same of the owner of the admitted call's run, before it compares the call's frame, locks or writes the ledger row: a request login with no session, or another account's, can no longer admit provider bytes on a member's grant, nor settle an admitted call at any amount and fill that grant's day, week and whole. The runner alone calls both (its provider gateway's store), on its login, which holds the marker. 0092's `record_internal_charge_scope`, the pin of a debate to a grant, refuses any login without the marker, so no request pins its own debate to another's grant; its one caller, the ask room, pins on its decision pool, the API's system login. 0092's `read_internal_allowance_for_run` and 0123's `read_internal_run_state` and `read_internal_allowance` answer as for nothing stored (null, `UNAVAILABLE`) unless the helper agrees to the run's or the person's owner: a request's own funded ask reads its own debate's grant with its own session, and the runner's funding admission, the room's waker and the site line (X22) read on their system logins. 0089's `pending_erasure_owner_refs` keeps only the rows whose owner it agrees to, so a request login does not page through the owners whose erasure is pending or committed or whose account is age-frozen; every billing sweep pages through it through the billing repository on the API's system login (X11), and the billing commands connect as that login. Left as they are: 0093's eight-argument settlement, which no role may call since 0107, billing's own purges of rows already due, which take no run or owner and clamp the clock they are handed to now, and four refusals, whose true their callers act on, so an owner question would read a connection that is not the owner's as not refused and turn each refusal into an allowance: 0089's `owner_erasure_pending` and `owner_age_frozen` and 0091's `owner_erasure_committed` (true refuses a quote, a checkout, an upgrade, a card change and a cancel's revocation, refunds a payment that arrives, stops every renewal, resubmission and dunning retry, ends the plan and revokes the saved cards), and 0092's `read_run_funding_basis` (its null is a legacy or billing-off debate's, which the runner's funding admission admits and the room's waker starts on the subscription path). Each answers any request login one boolean of an owner ref, or one debate's plan or its grant's ids by the run id it names, no amount and no content, as before the step; billing's routes and sweeps ask them on the API's system login (X11), and the runner and the waker on theirs. The engine's run-keyed functions older than 0131 that the API's requests call ask too, in place: 0123's `list_unstarted_readmissions` in its owner's branch (its legacy asker's branch, the copies of a legacy debate, names no owner and stays as it was) and 0127's `publication_review_approved` ask of the run's latest owner, each answering as for nothing stored, and 0126's `store_synthesis_check_result` asks of it inside its attempt match, so another account's attempt refuses before anything is written (a request may still store a verdict it made up under an attempt of its own debate, its own debate's record; the database ties no publication to a check's verdict). Those only the runner or the API's system login call move to the marker: 0120's `read_terminal_recorded_facts` (0049's, restated), which the runner's terminal activation reads, 0040's `evaluator.provider_call_request_is_authorized`, which the runner's provider gateway asks (the evaluator worker keeps its own grant, and 0040's ledger scope question asks it as its owner), and 0126's `record_synthesis_check_inheritance`, which the API's check worker calls from its gated timer. Three are left alone on purpose: 0040's `run_private_content_is_live`, one boolean of a run id, which the public report, the public copy's content trigger, the erasure barriers and `core.run_waiting_v` ask of other accounts' debates on the request login and the API's content leases ask directly, so neither a question nor a move would keep its callers; 0040's `ledger_entry_is_authenticated_scope`, one boolean of a ledger row, which the evaluator worker's ledger trigger asks with no marker and no session; and 0126's `run_removed_by_synthesis_check`, whether the check removed a debate, a refusal: each of its callers hides or refuses a debate it answers true for (0127's review queue and the owner's ask for one, the answer index and its count, the owner's answer read, the answer page's `REMOVED` state and the export), so an owner question would read a connection that is not the owner's, and every connection of a legacy debate (it names no owner), as not removed, and turn each refusal into an allowance; it answers one boolean of a run id and hands back nothing of the debate. `tests/integration/security-review-hardening-database.test.ts` censuses EVERY definer either request login may EXECUTE, with no name filter, each in one of five named lists: it asks the connection, it is gated by a secret, a token, a proof or its own transaction it is handed (the sign-in, enrollment, recovery, social, session and step-up flows among them, left for a review of their own, and the three sign-up writers), it is a public or site reader that hands back no account's private content (the three readers `core.run_is_published`, `read_public_dig_parent` and `read_public_tree_of_run` and the deployment metadata among them), or it is left alone on purpose, each with its reason in the test (the spend readers, billing's purges and its four refusals, 0126's removal question, the sign-in flows' prunes of dead rows, the audit attempt and the refusal audits, the pending-account creators, 0097's `has_phone_profile`, 0128's `hold_threat_report_email` and 0152's `record_public_check_usage`, a record of the site, among them); a request login may still append a refusal audit event to any account's trail, which the step's header names open. The fifth list, `ARRIVED_WITH_THE_V4_MERGE_NOT_REVIEWED`, is what the two merges of `feat/2026-10-28-v4-initial` brought and none of the four truly holds: sixty definers (seventeen of 0156, 0157 and 0170 at the first merge and forty-three of 0158 to 0169 at the second, classified in the paragraph that closes this entry), each with a reason that says what a request login can do with it (of the first merge's: claim, read and mark delivered unsent any account's moderation notice, statement or reporter's answer mail; read any person's statements by naming the owner ref; fill the day's count of outbound mail; and the rest), which this step does not harden and leaves open for a step of their own. So the census is exact, and it is complete only with that list. A new, a removed or a newly reachable definer fails it, as does one that changes which list it belongs in; a second census names the relations either request login may write whose row security is off (a table-level or column-level `INSERT`, `UPDATE` or `DELETE` on a table, a view, a materialized view or a foreign table, or `USAGE` or `UPDATE` on a sequence), the append-only content-free facts and 0000's one-row counter, so a new such writable relation fails too (neither merge brought one). 0048's `core.record_provider_probe` left the census: it took any caller and any date, though the API's ask-time discovery takes a provider's latest row (0040's `latest_provider_probes`, by `probed_at`) for healthy while it is `HEALTHY` and fresh and probes the others again, so a request login with no session kept a provider on the panel unprobed with a `HEALTHY` row dated now, one freshness window per row, or made every ask probe it again (a paid call when the vendor is hosted) with one dated later, until that date. It moves to `debateai_rls_all_accounts` (`REVOKE EXECUTE` from `debateai_runtime`, `GRANT EXECUTE` to the marker): the API records each probe its discovery makes, inside the asking request, on its pool's system login (the cross-account site X37, `apps/api/src/main.ts`), and reads the latest on the request login, as 0040's reader stays `debateai_runtime`'s; the runner records its claim-time probes on its own login, which holds the marker. A login that holds the marker may still date a probe as it likes, which the step's header names open: the API and the runner date theirs by their own clocks, so a bound on the date needs a margin for them. The provisioner manifest discloses the marker's grants and records every revoke under `privilegeRevocations`. F2: the owner decided that a dig, a debate dug from another, is never published (its question quotes its parent's and carries its parent's place, time and purpose lines). A dig is known by its own row of the new `identity.dig_run` (ids and the time only, keyed on the dig's own run and naming no parent; 0115's export owner, no role's, with the truncate guard; gone with the account by the cascade; outside the person's export, like 0153's mark of a settled dig, and outside 0130's scope rule, as no request role can read it). The statement that creates the dig's run writes it: 0123's `core.create_encrypted_run`, the one writer of every owner's run (the repository's `startRun` for a new ask, direct or the ask room's START and WAIT, and `startReadmittedRun` for a re-admission), patched in place, takes the dig's mark as one more key of its closed document, `digRun` (JSON `true` only; any other value refuses the document and writes nothing, as an unknown key does), and writes the row right after the run's ownership event, before the run's key provision is completed; a run that re-admits a dig gets its own row the same way. The API's submit sends `digRun` for an ask with a parent or a public parent, a private dig or a public one, on both of its run creations, and the repository refuses a legacy asker's dig (`RUN_DIG_REQUIRES_OWNER`) before any query, as a legacy asker owns no account. So the run and its row are one transaction: no sign-out, step-up, failure or crash between a dig's start and its join can part them, and a creation that fails writes neither. The row names the dig's run alone, never its parent, so it stays when the parent is erased or changes hands; no role may write it (the writer's caller, `debateai_content_provision`, holds no right on the table). 0131's `forget_erased_debate_page_memory`, patched in place, takes the erased debate's own row after its links (by its own run, never by its parent's), so only the dig's own deletion or its account's takes it. The digs already there are marked as the step applies, right after the table is made: each debate with picks, a public contribution, a place in an investigation under a parent, a link to its parent, 0163's binding of a carry-on dig to its parent or 0159's start paths made from a dig's picks gets its row, owned by its run's latest owner (its last ownership event), unless the debate was erased or that account is gone; the backfill writes nothing twice, and the contract refuses the step if any such live dig of a live account is still unmarked. Still open: a dig made before this step that left none of those records cannot be told from any other debate, as a run itself names no parent, so it stays unmarked (a carry-on dig is told by its binding, which 0163's key provision writes before the run exists, so it always leaves one); and a dig published before this step stays published, as unpublishing one in SQL would write visibility events and destroy keys outside the definers that own them. The step takes nothing published back: its contract raises a NOTICE (`SECURITY_REVIEW_0171 F2 <n> digs published before this step stay published`) with their count. The operator's step, after it applies and before the release opens: list them on the migrator's login (`SELECT DISTINCT snapshot.publication_ref FROM serve.publication_snapshot AS snapshot WHERE core.publication_is_current(snapshot.publication_ref) AND identity.run_is_dig(snapshot.run_id)`), then for each, staff hide it through the public review's `HIDE` (`POST /v1/admin/public-review/{id}/hide`, the hold that keeps the debate and its key), or its owner keeps it published, which the owner decides; record which in the release's log. The new `identity.run_is_dig` (0115's export owner, no role may call it) knows a dig by that row or by any one of the six other records a dig may leave: its picks (0135's `identity.dig_pick_set`), its public contribution (0137, written when a public dig's tree join took), its place in an investigation under a parent (0133), its link to its parent (0131), its binding to the debate it carries on from (0163's `identity.run_execution_binding.carry_on_parent_run_id`, written only by the carry-on's key provision) or its start paths made from its picks (0159's `core.start_path_set`, source `DIG_PICKS`), on the debate itself or on a run it re-admits, back along 0123's `core.run_supersession` at most 16 runs (the ask waker's re-admission makes a new run and copies none of them); the row, the picks, the binding and the start paths stay when the parent is erased, so a dig stays one. Both ways a snapshot is written refuse a dig. 0085's `serve.prepare_publication_key_provision`, whose live body is 0099's in-place patch, is patched again in place to refuse a dig right after its owner and live-content checks, before it writes the link's tombstone and the intent; the transition publishes only under that PREPARED intent. 0137's `claim_free_public_ask`, the first question of both of the Free path's own writers (`core.prepare_free_publication` and `core.publish_free_debate`), answers that a dig waits for nothing, so each answers NOT_WAITING before it writes anything. 0137's `read_free_debates_to_publish` leaves digs out of the Free debates' sweep as well, and 0137's `record_free_public_ask` records no Free notice for a dig (`NOT_OWNED`), so none waits for ever. 0127's `serve.ask_publication_review` refuses a dig (`NOT_ALLOWED`) before it consumes the grant or puts a request in the team's queue. The API asks first, through the new owner-scoped `identity.read_run_is_dig` (granted to `debateai_billing_runtime`, disclosed in the provisioner manifest; its true refuses, so it fails closed: a connection that is not the owner's, which F5's `request_owner_matches` asks first, reads every debate as a dig, one constant that tells nothing of the debate, and the owner's own session, or a marker login with no session, reads 0131's `page_memory_run_owned`, null for a debate that is not the owner's, which the grant's check asked before it refuses, and else the debate's own answer; every caller is an authenticated route asking of its session's own owner, so only a session that changed mid-request reads a plain debate as a dig, a 409 in place of a 404 or a publish): `POST /v1/runs/{id}/publish` answers 409 `DIG_NOT_PUBLISHABLE` right after the grant's check, before the answer is read, the synthesis gate runs or a key is made, `POST /v1/runs/{id}/publication-review` (the ask for the team's approval) answers the same right after the grant's check, before the answer or the verdict of record is read or anything is written, and `GET /v1/runs/{id}/visibility` carries `dig: true` so the page offers no Publish for it. It keeps 0130's verifier, and it amends with `amendsPostconditionsOf` (field `function_definition`, used for a grant taken back or moved alone too: the chain re-measures the amended step's whole digest, its grants included) the receipts of thirty-five steps, one entry a step (the chain records one amendment per amended and amending step): 0112's `claim_alert_delivery` (F5, moved) and `prove_consumer_recovery` and `consume_recovery_code_with_audit` (F5, moved for X36); 0115's `read_data_export_status` and `record_data_export_download` (F5, accounts); 0116's `read_consumer_security_notice` (F5, moved); 0118's `record_language_check_spend` (F5, moved); 0120's `read_terminal_recorded_facts` (F5, moved); 0123's `create_encrypted_run` (F2) and `list_unstarted_readmissions` (F5); 0125's `record_signup_italy_approval` (F5, accounts); 0126's `take_synthesis_check_removal_notice`, `synthesis_check_removal_notice_exists` and `store_synthesis_check_result` (F5) and `purge_expired_synthesis_check_removal_notices` and `record_synthesis_check_inheritance` (F5, moved); 0127's `read_publication_review_state` and `publication_review_approved` (F5) and `ask_publication_review` (F2); 0128's `keep_threat_report` and `keep_threat_report_with_email` (F5, taken back) and `threat_report_recipient_user`, `erase_due_threat_reports`, `claim_threat_report_alerts`, `complete_threat_report_alert` and `record_question_check_spend` (F5); 0131's `page_memory_run_owned`, `read_page_reading_level` and `save_page_reading_level` (F5) and `forget_erased_debate_page_memory` (F2); 0132's `guard_web_evidence_record` and `forget_erased_debate_web_evidence` (F4a), `record_web_researched`, `read_web_page_texts`, `settle_web_researched`, `record_web_search`, `record_web_page`, `record_web_reading`, `record_web_extract`, `record_web_picks`, `record_web_pack` and `read_web_evidence` (F5); 0133's `guard_investigation_record` and `forget_erased_debate_investigation` (F4a), `join_investigation`, `close_investigation`, `read_investigation`, `record_reserve_event`, `read_reserve`, `wipe_inactive_web_page_text` and `record_investigation_report` (F5, taken back) and `read_investigation_of_run` (F5); 0134's `guard_dig_model_record` and `forget_erased_debate_dig_model` (F4a), `resume_paused_run`, `read_run_pause`, `read_investigation_dig_levels`, `read_path_rewrites`, `read_paused_runs`, `read_dig_level_of_run`, `take_path_rewrite_turn`, `read_path_rewrite_turn`, `record_path_rewrite`, `record_web_plan_path`, `record_run_pause`, `read_run_pause_of_run`, `read_path_rewrites_of_run` and `read_web_plan` (F5); 0135's `guard_dig_pick_record` and `forget_erased_debate_dig_picks` (F4a), `record_dig_picks`, `read_unwritten_path_rewrites`, `record_path_rewrite_input` and `read_dig_picks_of_run` (F5); 0136's `guard_investigation_report_record` (F4a), `read_unreported_closings`, `read_investigation_waiting_of_run`, `record_investigation_report_version`, `read_closing_since_of_root` and `read_investigation_reports_of_run` (F5); 0137's `join_public_investigation` (F3, its grant), `guard_public_debate_record` and `forget_erased_debate_public` (F4a), `record_public_dig_picks`, `read_own_public_contributions`, `read_free_debates_to_publish` (F5, and F2 its body), `record_public_report_charge`, `read_public_report_spent`, `settle_public_contribution`, `record_public_debate_update`, `prepare_free_publication`, `publish_free_debate`, `refuse_free_publication` and `read_public_contribution_of_run` (F5), and `claim_free_public_ask` and `record_free_public_ask` (F2); 0138's `guard_tree_update_record` and `forget_erased_debate_tree_updates` (F4a), `record_run_purpose_lines`, `read_run_purpose_lines`, `record_main_answer_update`, `read_path_line`, `read_main_answer_updates`, `close_public_investigation`, `reopen_public_investigation`, `take_path_update_turn`, `read_path_update_turn`, `record_path_update`, `record_path_rewrite_in_line`, `read_path_climb_next`, `read_path_line_of_run`, `read_main_answer_updates_of_run` and `read_run_purpose_lines_of_run` (F5); 0139's `guard_passage_retention_record`, `wipe_debate_passages` and `forget_erased_debate_passages` (F4a, and F5 the wipe), `read_web_reply_texts`, `read_debates_holding_passages`, `record_web_shown_quote`, `record_web_reply_text` and `read_web_shown_quotes` (F5); 0140's `reserve_internal_provider_call` (F5) and `read_team_internal_spent` (F5, taken back); 0141's `guard_path_suggestions_record` and `forget_erased_debate_path_suggestions` (F4a) and `record_path_suggestions` and `read_path_suggestions_of_run` (F5); 0142's `authorize_action` and `begin_owned_webauthn` (F5, moved for X14) and `claim_team_limit_notices`, `complete_team_limit_notice` and `team_limit_notice_user` (F5); 0143's `continue_paused_run_in_release`, `wipe_inactive_web_page_text_of_idle_debates` and `run_work_is_parked` (F5); 0144's `record_ask_clarify_charge` (F5, and moved), `read_ask_clarify_spent` (F5) and `read_team_internal_spent` (F5, taken back); 0145's `read_unsettled_web_researched` (F5); 0146's `claim_allowance_notices`, `complete_allowance_notice` and `allowance_notice_user` (F5); 0147's `guard_public_tree_record` and `forget_erased_debate_public_tree` (F4a), `open_public_report`, `read_free_debate_owner`, `read_public_answer_updates`, `read_public_reports_unwritten`, `read_public_material`, `read_public_dig_input`, `read_public_checks_passed`, `read_public_page_owed`, `read_public_reports_owed`, `read_public_digs_unsettled`, `read_public_climbs_owed`, `mark_public_climb_done`, `record_public_check_passed`, `record_public_page_skip`, `record_public_debate_report`, `record_public_dig_input`, `take_public_path_turn`, `record_public_path_update`, `read_public_climb_next`, `record_public_answer_update`, `record_public_report`, `read_public_report_charged_until`, `record_public_material` and `read_public_path_line` (F5); 0149's `record_public_report_charge`, `record_public_debate_update`, `record_public_report_check` and `read_public_report_spent_by_funding` (F5); 0150's `read_public_review` (F4b) and `claim_public_review_notices`, `complete_public_review_notice` and `public_review_notice_user` (F5); 0151's `public_review_purge` (F4a, F5), `open_public_flag`, `read_public_review_purge_due`, `delete_public_flag_words_due`, `settle_public_flag`, `claim_public_flag_notices`, `complete_public_flag_notice` and `public_flag_notice_user` (F5); 0153's `mark_dig_tree_settled` and `dig_is_settled` (F5); and, at the second merge, 0158's, 0165's and 0168's `read_team_internal_spent` (F5, taken back: each restates it and digests its grants) and 0163's `create_encrypted_run` (F2). The account functions keyed by a user id that the API's requests call with their own session's account ask too, in place (F5, accounts), each answering as it does for an account with nothing to act on: 0040's two session revocations, 0077's age check and its confirmation, 0078's consent and its record, 0079's email settings and change resend, 0085's publication event refs and key provision abandonment, and 0115's export status and download record (which refuses `DATA_EXPORT_LINK_INVALID`), so a request login with another's session, or none, neither reads another account's age check, consent, export state or addresses nor acts in its name. 0077's age check record at sign-up (`record_registration_age_check`), 0095's sign-up region and 0125's Italy approval, written before any session, write only for an account the sign-up's own transaction created (the row's `xmin` is `pg_current_xact_id()`). 0085's `record_verification_delivery_with_audit`, which took any user id, is taken back and stays, no role's; the API records each delivery through a same-name overload that takes the hash of the token the mail carried and records nothing for a token that is not one of the account's own credentials. 0098's `read_consumer_passkey_credential` and `complete_consumer_passkey_login`, 0100's `read_consumer_recovery_proof` and `prove_consumer_recovery` and 0040's `consume_recovery_code_with_audit` move to `debateai_rls_all_accounts`: a request begins its own challenge or recovery with a token of its choosing and the API checks the signature and the code's argon2 hash, so no secret the database is handed gates them; the API calls each through its repositories on its pool's system login (X36). 0040's lock and 0085's key provision are no chain step's functions: their earlier bodies (0040's, and 0085's and 0099's in-place patch) are older than the chain, so no amendment names them, and this step's own postcondition digests them, as 0150's digests 0039's `core.run_is_published`, so a later step that restated either would have to declare an amendment of this one. Nor are the six billing functions that ask now but 0140's admission (0089's `pending_erasure_owner_refs`, 0092's `read_internal_allowance_for_run` and `record_internal_charge_scope` and 0107's `settle_internal_provider_call`, older than the chain, and 0123's `read_internal_run_state` and `read_internal_allowance`, which 0123 restated and its postcondition does not digest), which its own postcondition digests. Nor are the twelve account functions older than the chain that ask now or write only in the sign-up's own transaction (0040's `revoke_session_with_audit` and `revoke_all_sessions_with_audit`, 0077's `read_age_check_outcome`, `confirm_account_age_with_audit` and `record_registration_age_check`, 0078's `read_sensitive_data_consent` and `record_sensitive_data_consent`, 0079's `read_email_settings` and `resend_email_change_with_audit`, 0085's `reserve_publication_event_refs` and `abandon_publication_key_provision`, and 0095's `record_registration_region`), which its own postcondition digests. Nor are the thirty functions older than the chain whose grants it moves or takes back (0040's `provider_call_request_is_authorized` and 0048's `record_provider_probe`, and 0046's, 0080's, 0085's, 0086's, 0088's, 0090's, 0098's and 0100's, 0085's `record_verification_delivery_with_audit` and 0098's and 0100's sign-in and recovery readers among them), which its own postcondition digests too. Nor is 0000's `allocate_sequence`, which it makes a definer, and no step's postcondition digests the grants of the day's tables or the counter, which are older than the chain. Its postcondition records its own three tables and eleven functions (the delivery's overload among them), the lock, the key provision, the six billing functions, the twelve account functions, those thirty and the allocator.

It was built as 0154 on the security review's branch. The V4 line took 0154 (Iceland and Liechtenstein in the Region list) and went on to 0170 first, so at the merge of
`feat/2026-10-28-v4-initial` (2026-11-09) it was renumbered to 0171 (every file and constant that carries the number, its flag settlement's cross-account site X29 to X38, the
manifest's `previous` re-chained to 0170, its digests recomputed, the chain lists re-pinned). If a step numbered below 0171 merges first, this step keeps its number and its manifest's
`previous` is re-chained to that step. If this step reaches a database first, a later step must take a number above 0171, because an applied chain cannot take a step before one it
already holds.

At the second merge of `feat/2026-10-28-v4-initial` (the V4 line's start-step steps 0158 to 0169 came in below it; 2026-11-09) this step kept its number and every site id: 0170's manifest
had moved, so `previous` was re-pinned to its current digest; of the functions this step names, a database through 0170 differs at the merged chain only in 0163's
`core.create_encrypted_run` (one more commit branch; the three section-3 patches still find their one anchor each and the dig is still marked, a carry-on dig through the `digRun` mark of
its dig ask) and 0158/0165/0168's `billing.read_internal_grant_spent` and `staff.read_team_internal_spent` (bodies only; this step patches neither), so this step declares amendments of
0158, 0163, 0165 and 0168 as well. Section 5's two exact lists name what the start-step steps added beside them and do not review: 0158 and 0165's charges and readers before Start,
0161's report count, 0162's saved questions and 0167's report press believe the owner they are handed, and 0158's charge writes the site's day for it.

What each merge brought is classified by the census in `tests/integration/security-review-hardening-database.test.ts`, measured on a migrated database at the merged chain. Its fifth list, `ARRIVED_WITH_THE_V4_MERGE_NOT_REVIEWED`, names sixty definers a request login may call, each with one plain reason: seventeen of 0156, 0157 and 0170 (the first merge) and forty-three of 0158 to 0169 (the second merge), among them 0169's ten writers `<writer>_with_settings`, word-for-word twins of ten writers this step moves to the marker, so the same writes stay open through the twins as `FAILED` rows until a step of their own moves them. The second merge's other three definers, 0159's `core.record_start_paths` and 0160's `core.record_path_outcome` and `core.record_path_gap_round`, are in the census's gated list, as a row's own trigger refuses each without an attestation only the run's key can make. This step hardens none of the sixty: they are open. No writable relation with row security off arrived with either merge: the sixteen tables of 0158 to 0169 are no request login's to read or write. A later step's new definer still fails the census.

## The moderation notice fixes (0172)

The sixty-second step (the moderation notices' seven gaps after 0157, the owner's list of 10 November 2026, M1-M7; plan `docs/superpowers/plans/2026-11-10-moderation-notices-m1-m7.md`), after the security review's fixes 0171: `0172_moderation_notice_fixes.sql` with `moderation-notice-fixes-forward0172.json` and `packages/db/src/migration-forward0172.ts` (`loadForward0172`, appended last to `STEPS`, `MIGRATION_FORWARD0172_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Drained because it changes in place what 0151's and 0157's postconditions digest: it restates thirteen of 0157's functions under their exact signatures, owners, grants and settings (the statement queue, the two claims and two completes, the three ground functions, the reporters' mail queue and staff's reader of it, the page's reader, the reporter's answer reader and the statement's ground), swaps 0157's kind CHECK on `identity.moderation_statement` and 0151's kind CHECK on `staff.public_flag_notice`, adds four `NOT VALID` CHECKs to 0157's ground and decision tables, and revokes the runtime's right on 0157's staff door without the law, which the release before calls; the release that carries it must be a drained upload, and the release before's sender still works beside it for the moment after the upload, as claim, read and complete keep their signatures and results. Keeps-verifier because it adds no billing relation or billing function, so `lineage/verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest and the contract at the end of its file, which checks each gap's end state as it applies. Each section of the file is named by its gap, and each function is defined once in it. M5: one bad row never stops the moderation mail. `identity.queue_moderation_statements()` handles each log row and decision in its own block, so one that raises rolls back alone; it is set aside in the new `identity.moderation_statement_stuck` (its id, the SQLSTATE, when it first and last failed and how often; no login holds a right on it, under the truncate guard) and retried after an hour, and on its first failure the Owner and the team-limit holders get one staff alert, `MODERATION_MAIL_FAILED`, through 0151's `staff.queue_public_flag_notices`; a source that later succeeds takes its stuck row with it. 0151's kind CHECK on `staff.public_flag_notice`, unnamed there, is swapped under its catalog name, `public_flag_notice_kind_check`. M2: a failed send backs off. 0157's two claims and two completes keep their signatures and results; a `RETRY` sets the new nullable `next_attempt_at` (no default) on `identity.moderation_statement` and `identity.public_flag_mail` to `min(2^attempts_before minutes, 6 hours)` (1, 2, 4 minutes after tries 1, 2, 3; the 20 tries span about three days), each claim also requires it to be null or past, and the 20th retry gives up (`failed_at`) and queues one `MODERATION_MAIL_FAILED` alert per Owner and team-limit holder, keyed by the statement's or mail's id; `DROPPED` never alerts. M6, M4: a review step that acts on a report closes it, and the reporter hears one decision (decision C). The new `identity.close_public_flag_by_review(uuid,uuid,uuid)` (the ground functions' owner's, no login's) closes a report that is still open through 0151's own `identity.public_flag_dismiss`, under an operation derived from the step's log row or decision (`md5('review-close:' || source)`), and writes 0157's `ACTED` answer; it never raises (a failure goes back whole and logs only `PUBLIC_FLAG_REVIEW_CLOSE_SKIPPED`). 0157's `identity.record_hide_ground`, `identity.record_step_ground` and `identity.moderation_decide` keep their signatures and call it in one line after their own insert, when the ground names a report and the actor is a person (never 0151's automatic hide). 0157's `identity.queue_public_flag_mail()` never queues `NO_BREACH` once `ACTED` is queued, sent or due before it, and leaves a step's `ACTED` to the close's own answer, and (final review) queues no receipt or automatic answer after a person's decision on a report the check still read (a close's answer, a step's or a decision's ground naming it, or an `ACTED` or `NO_BREACH` mail at or before its moment), so 0151's later settle never follows "acted" with one; 0157's `identity.public_flag_queue_answered()` adds `closed_by_step`, recomputed from the rows that name the report. M3: the final decision reaches everyone whose content left with the debate (decision D). The decision loop of the same queue, after `DEBATE_DECIDED`, finds the hide the decision makes final (the latest `HIDE` up to the decision with no `REPUBLISH` after it) and tells each person who got `CONTRIBUTION_AFFECTED` or `REPORT_AFFECTED` for it one `CONTRIBUTION_DECIDED` or `REPORT_DECIDED` (once per person and kind, whatever the number of pieces; no places, no piece: the earlier statements name them; an erased account is skipped by `identity.state_moderation`). 0157's kind CHECK on `identity.moderation_statement` is swapped under its own name (nine kinds). M1: the reporter's answer reader `identity.read_public_flag_mail(uuid,uuid)` gives `aiReadFirst` (true when 0151's check gave a verdict AGREE, NOT_FOUND or UNSURE by the mail's moment, `judged_at` at or before its `happened_at`; UNAVAILABLE, none or a later verdict is false), so the receipt and the two decisions a person made say an automatic check read the report first. M7: an "illegal" ground names the law it relies on (decision E; DSA Art 17(3)(d)). 0157's `identity.moderation_ground` and `identity.moderation_decision` gain a nullable `law_ref` (no default) with two CHECKs each, `NOT VALID` so rows from before keep null: `*_law_length` (3 to 200 characters) and `*_law_required` (ILLEGAL needs a law; a hide's hold is exempt, or a row whose facts are gone (R13)). The new `identity.moderation_law_of(text[],text)` refuses `MODERATION_GROUND_LAW_MISSING` or `MODERATION_GROUND_LAW_INVALID` and returns the trimmed law; new overloads `identity.record_step_ground(...,text)` and `identity.moderation_decide(...,text)` (Task 3's bodies, the report's close kept, plus the law) and `staff.public_review_body_grounded(text,jsonb,text)` / `staff.public_review_act_grounded(...,text)` (0157's plus the law, bound in the proof's body as `law` and checked before `staff.consume_action`) carry it; a hide never does. 0157's `identity.moderation_statement_ground(uuid)` adds `law` to the ground (the distinct laws, "; "-joined, or null), so the page and the export show it; no mail does. The release before's `staff.public_review_act_grounded` without the law keeps existing and loses its runtime grant (recorded as the amendment's `revokes` and in the P3 manifest's `privilegeRevocations`). Its manifest declares two amendments: 0151's `constraint_definition` (`staff.public_flag_notice`, `public_flag_notice_kind_check`) and 0157's `function_definition` (the queue, the four M2 functions, M6's five, M1's reader and M7's statement ground, with the four tables, the columns `next_attempt_at` and `law_ref`, M3's `moderation_statement_kind_check`, M7's four CHECKs and its one revoke: one entry, because the chain records one amendment per step). Its postcondition records the stuck table, the close, and M7's law check and four overloads. If a step numbered 0172 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## The check's answer on a report a person already closed (0173)

The sixty-third step (the follow-up to 0172's M6), after the moderation notice fixes 0172: `0173_settle_dismissed_flag.sql` with `settle-dismissed-flag-forward0173.json` and `packages/db/src/migration-forward0173.ts` (`loadForward0173`, appended last to `STEPS`, `MIGRATION_FORWARD0173_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. Since 0172 a person's review step that names a report closes it, and it may do so while the automatic check still reads the report (CHECKING); 0151's `identity.settle_public_flag` then still queued the staff notice `PUBLIC_FLAG_WAITING` to the Owner and the team-limit holders for a report a person had closed. (0171's F5 already keeps the automatic hide off a dismissed report, and 0172 keeps the reporter's mails to the person's decision.) The step restates the settle in place, 0151's body as 0171's F5 left it, with one line more: once the check's answer is recorded (state, verdict, reason, model, tokens, cost, time), a report with `dismissed_at` set returns without queueing a staff notice; nothing is hidden for it. Its signature, result, owner, grants (the marker's, never the runtime's) and settings are 0171's, and a report no person closed settles exactly as before. Drained because 0151's postcondition digests the function (declared in `amendsPostconditionsOf`); the release before's press and 0157's sweep call the same signature and read the same results beside it. Keeps-verifier because it adds no billing relation or billing function, so `lineage/verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest (the settle's owner, definer, settings, volatility, body and ACL) and the contract at the end of its file. Its test is `tests/integration/settle-dismissed-flag-0173.test.ts`. If a step numbered 0173 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## 0150's staff review door without a ground (0174)

The sixty-fourth step (the final review of 0172, 11 November 2026), after the check's answer on a report a person already closed 0173: `0174_public_review_ungrounded_door.sql` with `public-review-ungrounded-door-forward0174.json` and `packages/db/src/migration-forward0174.ts` (`loadForward0174`, appended last to `STEPS`, `MIGRATION_FORWARD0174_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. 0150 granted `debateai_runtime` EXECUTE on its first staff review door, `staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)`, which records a hide, a put-back, a dig taken out, a correction or a report hidden, but no ground, no source of the facts, no facts and no law. Since 0157 every review step goes through `staff.public_review_act_grounded`, and since 0172 through its overload with the law, the only door the API calls (`packages/db/src/public-review.ts`); nothing in `apps/` or `packages/` calls the old one. Its grant stayed, so an outdated or compromised client on the runtime login could still take public content down with no recorded ground, and no statement of reasons could be given for that step (DSA Art 17(3)). The step is one statement, `REVOKE EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb) FROM debateai_runtime`, and a contract block: the old door still exists as 0150 left it (staff's owner, a definer with `search_path = pg_catalog`), only its owner may EXECUTE it, and the runtime keeps EXECUTE on 0172's door with the law. The function is kept, because 0150's postcondition digests it; only its grant changes. Drained because a REVOKE on an existing object is refused in an expand step (item 7); the release before calls only 0172's door with the law, which keeps its grant, so it still works beside it. Keeps-verifier because it adds no billing relation or billing function, so `lineage/verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest (the old door whole: owner, definer flag, settings, body and grants, so a grant back to any role reads as drift) and the contract at the end of its file. Its manifest declares one amendment of 0150, in a new kind, `function_acl_revoked` (`step`, `functions`, `revokes`): the step only takes a grant back and redefines nothing, so it is neither 0172's `function_definition` nor 0169's widening `function_acl`. The revoke is also recorded in the P3 manifest's `privilegeRevocations` (`docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json`). It was built as 0173 beside the settle on a closed report and renumbered 0174 onto it (both on 0172's branch). If a step numbered 0174 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## The statement to a debate's author says an AI read the report first only for a verdict (0175)

The sixty-fifth step (Q3 of the final review of 0172, 11 November 2026), after 0150's staff review door without a ground 0174: `0175_statement_ai_read_verdict.sql` with `statement-ai-read-verdict-forward0175.json` and `packages/db/src/migration-forward0175.ts` (`loadForward0175`, appended last to `STEPS`, `MIGRATION_FORWARD0175_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. 0157's `identity.moderation_statement_ground(uuid)`, as 0172 restated it, set `automated_detection` whenever the report the step relied on had a judge model recorded (`judge_model_id IS NOT NULL`); 0151's settle records the model it tried even when the call failed (`UNAVAILABLE`), so the statement to the debate's author (its page, its export and its mail) said "An AI read the report first. A person made this decision." when no AI had read it. The step restates the function in place, 0172's body with one line changed: `automated_detection` is true for 0151's automatic hide, as before, or when the check gave a verdict (`AGREE`, `NOT_FOUND` or `UNSURE`) at or before the statement's moment (`judged_at <= happened_at`), the rule 0172's M1 already gives the reporter's answer (`identity.read_public_flag_mail`); `UNAVAILABLE`, no verdict, or a verdict that came after a person's step reads as false. Its signature, result, owner, grants (its owner's alone) and settings are 0157's. Drained because 0157's postcondition digests the function (declared in `amendsPostconditionsOf`, `function_definition`); the release before's sender and page read the same signature and result beside it. Keeps-verifier because it adds no billing relation or billing function, so `lineage/verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest (the function's owner, definer, settings, volatility, body and ACL) and the contract at the end of its file. Its test is `tests/integration/statement-ai-read-verdict-0175.test.ts`. If a step numbered 0175 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## Everyone told "until the review ends" hears how it ended (0176)

The sixty-sixth step (what was left of 0172's M3, the owner, 11 November 2026), after the statement to a debate's author saying an AI read the report first only for a verdict 0175 (which restates 0157's statement ground, untouched here): `0176_moderation_final_outcome.sql` with `moderation-final-outcome-forward0176.json` and `packages/db/src/migration-forward0176.ts` (`loadForward0176`, appended last to `STEPS`, `MIGRATION_FORWARD0176_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. 0157 tells each person whose dig or report left the public page with someone else's content (D7) that it is off "until a person puts it back or the review ends", at a hide and at a dig taken out (0150's rule: the rows written after that dig's first row and before its removal, and the reports asked for in that time, go too). 0172's M3 told them the end only at DECIDE, and only those told at the hide; a review that ended by putting the debate back (REPUBLISH) told them nothing, although what a removal took off and nobody put back stays off the page for good. The step restates 0172's `identity.queue_moderation_statements()` so that a re-publish tells each person told at its review's hide or at a dig taken out during it, once per kind of piece, either what stays off (`CONTRIBUTION_KEPT_OFF`, `REPORT_KEPT_OFF`, measured at the re-publish's own revision with 0150's rules: a dig the hide detached, a row or a report after a dig taken out and not put back since, a report the hide stopped; its ground the steps that keep it off) or that it is back (`CONTRIBUTION_BACK`, `REPORT_BACK`); a decision tells those of a dig taken out too (the debate's owner excepted, whose `DEBATE_DECIDED` says it all); neither tells a piece the review took out itself (it was told `CONTRIBUTION_REMOVED` or `REPORT_REMOVED`), and both wait, unseen and not raised, until every hide and dig taken out of the review has its own statements. It restates 0172's `identity.read_own_moderation_statements(uuid)` so that only the owner's and the person's own step's kinds (`DEBATE_HIDDEN`, `DEBATE_DECIDED`, `CONTRIBUTION_REMOVED`, `REPORT_REMOVED`, `CORRECTED`) carry the facts and their deleted flag, and swaps 0157's `moderation_statement_kind_check` again for the thirteen kinds (validated). The mail and the page give each final notice its country and its duration, and name the other content's rule as such (`mail.statement.groundIntroOther`, `public.moderation.groundIntroOther`); a BACK notice has no ground, source or routes. Drained because 0157's postcondition digests the two functions and the CHECK, declared as one amendment of 0157 (`function_definition` with `relations` and `constraints`); both functions keep their signatures and results, so the release before's sender and page still work beside it. Keeps-verifier because it adds no billing relation or billing function, so `lineage/verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks are its postcondition digest (the two functions whole and the CHECK's definition) and the contract at the end of its file (each body by its digest, owner, settings and grants). Its tests are `tests/integration/moderation-final-outcome-0176.test.ts` and `tests/architecture/moderation-final-outcome-0176-contract.test.ts`. If a step numbered 0176 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## An erased account's owner reference leaves its debates (0177)

The sixty-seventh step, after everyone told "until the review ends" hearing how it ended 0176 (untouched here): `0177_erased_owner_unlinked.sql` with `erased-owner-unlinked-forward0177.json` and `packages/db/src/migration-forward0177.ts` (`loadForward0177`, appended last to `STEPS`, `MIGRATION_FORWARD0177_` refusals), `-- n1: drained`, `-- n1: keeps-verifier`. A public debate stays after its first author's account is erased, and so does a contribution to someone else's public debate. Until this step the erased account's owner reference stayed beside each of its debates, in rows that are never changed (`core.run.asker_id`, `core.run_ownership_event.owner_ref`, `core.legacy_run_claim.owner_ref`, `memory.question_key.asker_scope`, `memory.pull_record.asker_scope`, `memory.memory_link_event.actor_ref`) and on the usage row admission writes for every run (`billing.run_charge_scope`, kept ten years), while the same reference is on the records kept because the law asks for them (`legal.acceptance`, `legal.account_closure`, `billing.customer`, `billing.charge` and the other billing tables). So a kept debate could be joined to the person through those records, and all of one account's debates shared a value. The step adds `identity.unlink_erased_owner_runs()`, an AFTER DELETE trigger on `identity."user"` (the delete is the last statement of 0110's `identity.finalize_account_erasure`, which this step does not touch): every debate with a row naming the reference gets one new random reference, written over the old one in each of those rows (an account with no ownership record and no usage row has no debate and is left at once: both are read through an index, the ownership records through this step's `run_ownership_event_owner_ref`, so deleting a sign-up that never finished scans nothing); on the usage row the entitlement event id is replaced too (it points at `billing.entitlement_event`, which holds the reference), the plan and the admission time stay. The records the law asks for are not touched. A new ownership record would have left the old one in the table, so the old value is overwritten: `core.reject_mutation_except_erased_owner()` replaces 0000's `core.reject_mutation` under the same trigger name `reject_mutation` on the six core and memory tables, and on the usage row `billing.reject_charge_scope_mutation()` (the statement guard: 0084's rule for a DELETE, and an UPDATE let through only while the flag is on) with the row guard `billing.reject_charge_scope_update_except_erased_owner()` (trigger `reject_update_except_erased_owner`). Each guard refuses what was refused before, for every role, the tables' owner included, except one change: while the trigger function runs (its own `SET debateai.erased_owner_unlink = 'on'`, the shape of 0080's and 0087's retention purges), the owner column alone may go from a reference no account holds any more to a new version-4 reference no account holds. No role but the tables' owner may UPDATE these tables, so the flag set by hand opens nothing. A reference that matches no account already reads as owned by nobody (`core.run_is_owned_by`) and as "the author's name went" (the public page says "a contributor"), so no reader changes. Left as it was: a debate paid from an internal grant keeps its grant ids on the usage row (0092 already empties the grant's own owner reference when the account goes); rows that link two debates of one account to each other (a memory link, a re-admitted run's predecessor) still link them, with nothing on either that reaches a kept record; an account erased before this step keeps its old reference. Drained because it drops and re-creates the guard triggers of tables every release writes. Keeps-verifier because it adds no billing relation and no function a runtime role may call, so `lineage/verify-effective-capabilities-130.sql` stays in force; it amends no chain step (the seven tables are older than the chain, and no step's postcondition digests their triggers); no `replayVerifierSql`: its checks are its postcondition digest (the four functions' owner, definer, settings, volatility, body and ACL, the nine triggers by table and name, enabled state and definition, and the index). Its tests are `tests/integration/erased-owner-unlinked-0177.test.ts` (what the guards refuse and allow, what the deletion does), `tests/integration/s8-publication-database.test.ts` (the real erasure) and `tests/integration/public-tree-flow.test.ts` (two public debates of one account against its kept records, and a stranger's dig after). If a step numbered 0177 merges first, this step takes the next free number (every file and constant that carries it, its manifest's `previous` re-chained, its digests recomputed, the chain lists re-pinned).

## The security fixes of audit run 3 (0178)

The sixty-eighth chain step, after an erased account's owner reference leaving its debates 0177 (security audit run 3, the fix branch's one database
step): `0178_security_fixes_run3.sql`, `security-fixes-run3-forward0178.json`,
`packages/db/src/migration-forward0178.ts` (`loadForward0178`, appended last to `STEPS`, `MIGRATION_FORWARD0178_*`
refusals). Every SQL change of the branch goes into this one file, in one section per issue, each opened by a line
`-- ==== [<issue id>] <short title> ====` and holding only that issue's statements. Its header declares
`-- n1: expand` and `-- n1: keeps-verifier`: every section only adds (new functions as `CREATE OR REPLACE FUNCTION` of
names no earlier file defines, `REVOKE` only on objects this file creates, a reviewed `-- n1: reviewed <reason>` line
above any of the four admitted exceptions), and no section adds a billing relation or function, so
`verify-effective-capabilities-130.sql` stays the verifier in force. No supplemental verifier, so no
`replayVerifierSql`: its postcondition is one group per section, in section order (the loader's `SECTIONS` list: the
section's id, its functions whole and its tables whole, plus, only in a section that names them, its `tablePrivileges`
answers of `has_table_privilege` for grants it adds on an earlier step's table, its `schemas`: owner and ACL of a
schema it creates, its `triggers`: the enabled flag and definition of a trigger it re-creates on an earlier step's
table, and its `constraints`: the name, type and definition, without a trailing `NOT VALID`, of a constraint it adds
on an earlier step's table, never that table whole), and the loader refuses
`MIGRATION_FORWARD0178_SECTIONS` when the file's section headers and that list disagree. The fix branch built this step
and the four index steps after it as 0125 to 0129; `origin/dev` took 0125 to 0130 first, so they were renumbered to
0131 to 0135 at the merge onto that dev (2026-10-29: every file and constant that carries the number, the manifests
re-chained from 0130's, which also hands them 0130's verifier, and the chain lists re-pinned). The V4 line then took
0131 to 0176, so the five steps moved again, to 0177 to 0181, when the branch was brought onto that dev: every file
and constant that carries the number, the manifests re-chained from 0176's (whose verifier is still 0130's), and the
step lines added to the tests' one list of the chain. `origin/dev` then took 0177 (an erased account's owner reference
leaving its debates), so they moved once more, to 0178 to 0182, re-chained from 0177's, which keeps the same verifier. Two statements changed: `[NV-50]`'s shared source list,
rebuilt on the newest list (0158's) plus the two new sources, as the first renumber rebuilt it on 0128's; and
`[NV-12]`'s `identity.resend_email_change_bounded`, a copy of 0040's resend made before 0171, which now asks whether
the connection is the account's own (`identity.request_owner_matches`), as 0171 made the sealed resend ask. The sections:

- `[NV-16]` `identity.mfa_recovery_start_bounded(bytea,text,uuid,uuid[],text,text,jsonb,jsonb,bigint,uuid)`, owned by
  `debateai_mfa_recovery_owner` (SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for
  `debateai_mfa_recovery_runtime` only): under the account's security-subject lock it refuses silently once the
  account has three control rows for the requested destination's channel type that started in the last hour, and
  otherwise delegates to 0116's sealed `identity.mfa_recovery_start`, which keeps its grant for the release before.
- `[NV-18]` `identity.expire_stale_account_recovery_bindings(integer)`, owned by the installer (as
  `start_account_recovery` is; SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for `debateai_runtime`,
  which its member roles inherit, and no PUBLIC row): closes up to `p_batch` (1 to 1000, else `22023`) open
  `identity.account_recovery_binding` rows bound more than one hour ago, one subject lock at a time in `user_id`
  order, and appends `EXPIRED` for each. The API's one-minute authentication-risk pass calls it in rounds of 100;
  the new release's generic recovery start creates no binding, and `start_account_recovery` keeps its grant for the
  release before.
- `[NV-15]` `identity.mfa_recovery_record_failure(text,text,jsonb,jsonb)`, owned by `debateai_mfa_recovery_owner`
  (SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for `debateai_mfa_recovery_runtime` only), plus
  `GRANT INSERT ON identity.authentication_risk_signal TO debateai_mfa_recovery_owner` (recorded as a
  `tablePrivileges` answer, not as that table's ACL): under the account's subject lock it delegates to the pinned
  `identity.mfa_recovery_failure`, answers `REFUSED` while the sealed adverse rule holds, and for a link failure sums
  the failures of the account's never-paired challenges whose link was valid after the later of its latest sign-in and
  latest successful pairing; at the sealed `proof_failures_per_attempt` it writes one `RECOVERY_PROOF_FAILED` with the
  caller's encrypted context. Finish failures keep their own five tries. The old `mfa_recovery_failure` keeps its
  grant for the release before and for session failures.
- `[NV-40]` `identity.password_reset_claim_pending_notice(integer)`, owned by `debateai_password_reset_owner` (SECURITY
  DEFINER, `search_path=pg_catalog, pg_temp`, `plan_cache_mode=force_custom_plan`, EXECUTE for
  `debateai_password_reset_runtime` only): the claim the new release's `PostgresPasswordResetRepository.claimNotice`
  calls instead of 0116's sealed `identity.password_reset_claim_notice`, with the same argument, range check, error and
  result object. One `a.notice_id=ANY(ARRAY(… FOR UPDATE OF s SKIP LOCKED))` sweep (a primary-key probe; keep that form)
  first dead-letters every unleased PROOF whose control is no longer `EMAIL_REQUIRED` or has expired; a loop of at most
  64 rows then dead-letters a PROOF found stale in the race window and takes the next due row, so a NULL answer means
  nothing deliverable is due. A leased row is never touched, and the lease is taken after both. The old claim keeps its
  grant for the release before.
- `[NV-01]` `core.legacy_claim_lockout` (one counter row per account: `attempts`, `window_started_at`, `locked_until`;
  its `user_id` references `identity."user"` `ON DELETE CASCADE`; a `reject_truncate` guard and no table grant), with
  `core.legacy_claim_admit(uuid,bigint,integer,bigint)` and `core.legacy_claim_clear(uuid)`, owned by the installer (as
  `core.claim_legacy_runs` is; SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for `debateai_runtime`, no
  PUBLIC row): the new release's legacy-run claim admits each attempt first, in one upsert whose row lock serializes
  one account's concurrent admits, so at most five attempts per account per hour reach `core.claim_legacy_runs`; the
  attempt past the cap is refused and locks the account's claims for an hour, an elapsed window or an expired lock
  starts afresh, and a `CLAIMED` outcome clears the row unless a lock is active. `core.claim_legacy_runs` is unchanged
  and keeps its grant for the release before.
- `[NV-12]` `identity.email_change_send_window` (one row per account: `sends`, `window_started_at`; installer-owned,
  no grantee, a TRUNCATE guard, `ON DELETE CASCADE` from `identity."user"`) and
  `identity.request_email_change_bounded(uuid,uuid,text,uuid,bytea,jsonb,text,text,timestamptz,jsonb,integer,bigint)`
  and `identity.resend_email_change_bounded(uuid,uuid,text,timestamptz,bigint,jsonb,integer,bigint,bigint)`, owned by
  the installer (SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for `debateai_authorization_runtime`
  only): under the account lock both share one budget of at most `p_maximum_sends` (1 to 3) confirmation mails in a
  fixed window of `p_window_ms` from its first counted send, refusing `LIMIT` with a `SEND_LIMIT` audit and counting
  nothing when it is full. The request refuses before it delegates to 0079's `request_email_change_with_audit` (so
  the step-up grant survives) and counts only `PENDING`; the resend is the live post-0099 resend body (the 720-hour
  session ceiling) that also clamps `expires_at` to the change's `issued_at` plus `p_link_ttl_ms`, answering `NONE`
  with `PENDING_CHANGE_LAPSED` once that has passed. Out-of-range thresholds answer `REQUEST_INVALID`. Both 0079
  functions keep their grants for the release before.
- `[NV-08]` `erasure_reconcile.claim_run_key_provision_cleanup(integer)` and the schema `erasure_reconcile` (owned by
  the migration owner, like 0040's claim; the section's `schemas` entry digests its owner and ACL once, so it also
  records the USAGE for `debateai_erasure_runtime` that the later K02 sections grant; USAGE for
  `debateai_content_provision` here; SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for
  `debateai_content_provision` only): the 0040 claim plus an owner-state filter and a locked re-check, so an owner the
  intent trigger refuses is skipped instead of failing every owner's cleanup. The release before's exact-count
  witnesses do not count the schema; the new one counts it by catalog OID. The 0040 claim keeps its grant for the
  release before.
- `[NV-04]` `identity.totp_login_lockout` (one row per account and TOTP factor: `level` 0 to 30, `level_at`,
  `attempts`, `last_charged_at`, `last_failure_at`, `locked_until`; FK to `identity."user"` `ON DELETE CASCADE`, none on
  the factor; no grantee but its owner; a `reject_truncate` guard) with
  `identity.totp_login_admit(uuid,uuid,integer,bigint,bigint)` and `identity.totp_login_clear(uuid,uuid)`, all owned
  by the installer (as the rest of the login family is; SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE
  for `debateai_authorization_runtime` only): the new release's `SessionService.completeLogin` charges every login
  TOTP attempt before the code is checked, five per round; the next attempt closes the round, raises the level and
  sets a cooldown of `p_base_lock_ms` doubled per level, at most `p_max_lock_ms` (24 h), from the round's last charge,
  and a cooldown already over refuses nothing. A TOTP success clears only the round's count; the level falls one step
  per full 24 h with no failure. Parameters outside fixed bounds raise `22023`; a row removed while the admit waits
  for its lock raises `23503`. 0099's completion is unchanged, so the release before skips the budget.
- `[NV-38]` `identity.backup_email_claim_pending_notice(integer)`, owned by `debateai_backup_email_owner`, and
  `identity.mfa_recovery_claim_pending_notice(integer)`, owned by `debateai_mfa_recovery_owner`. Both are SECURITY
  DEFINER with `search_path=pg_catalog, pg_temp` and `plan_cache_mode=force_custom_plan`, and each grants EXECUTE
  only to its own runtime (`debateai_backup_email_runtime`, `debateai_mfa_recovery_runtime`). Each claim takes its
  lease from the clock at the claim's end. It dead-letters stale notices with one `SKIP LOCKED` sweep, re-checks a
  PROOF before claiming it, and returns `mail_locale`. The sealed `backup_email_claim_notice`,
  `mfa_recovery_claim_notice` and `identity.mail_locale_of_mfa_claim` keep their grants for the release before.
- `[NV-07]` the restore fence: the singleton table `identity.restore_fence` (the database half of the fence; no grant,
  listed as a mutable exception) and `identity.restore_fence_begin_v1()`,
  `identity.restore_fence_settle_v1(text,text)` (both SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE
  for `debateai_authorization_runtime` only) and `identity.restore_fence_release_public_hold_v1(text)` (SECURITY
  INVOKER, no grant: the owner's call as postgres). All are owned by `identity.authenticate_session_t9`'s owner, which
  must be a superuser (the DO block refuses otherwise). The settle compares the API host's fence file with the row
  under the row lock. On a mismatch it revokes every long-lived bearer and sets the public read hold, and in every
  case it advances the token.
- `[NV-17]` `identity.password_reset_retry_lock` (one counter row per account: `attempts`, `locked_until`; its `user_id`
  references `identity."user"` `ON DELETE CASCADE`; owned by `debateai_password_reset_owner`, a `reject_truncate`
  guard and no grantee) with `identity.password_reset_start_guarded(bytea,uuid,uuid[],jsonb,text,text,jsonb,jsonb,bigint)`,
  `identity.password_reset_proof_reserve(text,jsonb,bigint)`, `identity.password_reset_proof_refused(text,jsonb)` and
  `identity.password_reset_complete_guarded(text,text,uuid,jsonb,bigint,bigint,jsonb)`, owned by
  `debateai_password_reset_owner` (SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for
  `debateai_password_reset_runtime` only): under the account's subject lock the reservation charges the counter
  before the code is matched, across every attempt however it closes; each fifth reservation locks new starts and
  further proofs for `p_lock_ms` (60 000 to 3 600 000, else `PASSWORD_RESET_LOCK_INVALID`) doubled per round, at most
  24 hours. A refused reservation closes nothing; the settle of a mismatch closes the attempt `REFUSED` at the cap or
  under the lock, and the guarded complete deletes the account's row on `COMPLETED`. The guarded start writes the
  delegate's own `started` denial while the lock is live and otherwise delegates to 0108's sealed
  `identity.password_reset_start`; 0104/0108's start, read, failure and complete keep their grants for the release
  before.
- `[NV-13]` three installer-owned SECURITY DEFINER functions with `search_path=pg_catalog, pg_temp`:
  `identity.create_social_account_v2(jsonb,jsonb)` (EXECUTE for `debateai_billing_runtime` only),
  `identity.finish_social_callback_v2(jsonb,jsonb)` (EXECUTE for `debateai_authorization_runtime` only) and
  `identity.require_social_password_origin_v2()` (no EXECUTE grant), plus one reviewed swap of `social_password_origin`
  and `social_password_origin_link` onto the new origin function, which also admits a NULL-password, link-less
  `pending_verification` row (same names, tables, events and deferral; the section's `triggers` entry digests both
  bindings): an untrusted typed-email sign-up links no provider, whether the typed address was registered or free, and
  the callback answers a link to a `pending_verification` account like no link. The 0101, 0112 and 0116 functions keep
  their grants for the release before.
- `[NV-02]` `erasure_reconcile.fail_account_erasure_notification(uuid,uuid,text)` (owned by the migration owner, like
  0040's fail and the trusted appender `identity.append_audit_event_internal` it calls; SECURITY DEFINER,
  `search_path=pg_catalog`, EXECUTE for `debateai_erasure_runtime` only, plus that role's USAGE on the schema, which
  NV-08's `schemas` entry digests): the erasure-notice fail with a terminal state. `MAIL_RECIPIENT_UNDELIVERABLE`,
  which only the reconciler raises from its own pre-send check of the decrypted address, dead-letters at once; any
  other code dead-letters only from the 10th attempt and only while the user's erasure is PREPARED; every other
  failure re-queues 30 s doubling per attempt, at most 1 h. A dead letter keeps the claim token and sets
  `acknowledged_at` with `last_error_code` `DEAD:<code>` (no column is added: 0116 digests this table), so 0040's
  claim and readiness and 0110's FINALIZE read the row as settled, and appends an identifier-free
  `identity.account.erasure_notice_dead_lettered` audit event (target the erasure, actor the user's audit token, as
  FINALIZE's `identity.account.erased`) that survives FINALIZE. 0040's fail keeps its grant for the release before.
- `[NV-14]` `identity.consume_verification_set_password(text,timestamptz,jsonb,text)`, owned by the installer (as
  0096's `identity.consume_verification_with_audit` is; the section asserts that owner, and that it owns
  `identity.social_identity`; SECURITY DEFINER, `search_path=pg_catalog`, STRICT, EXECUTE for `debateai_runtime`,
  which its member roles inherit, and no PUBLIC row): the installed consume (0096's body with 0100's two `replace()`
  rewrites) that, on every valid consume (the `pending_verification` verification and the `pending_mfa` mail resume),
  also writes the password hash the new release's verify route checked against the registration policy, and on the
  `pending_verification` transition only deletes every `identity.social_identity` row on the account and appends one
  `identity.social.UNLINK` event when a row went. 0096's function is unchanged and keeps its grant for the release
  before and for a request without a password.
- `[NV-30]` `erasure_reconcile.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text)` (owned by the migration owner,
  like 0123's `core.prepare_private_run_erasure` and `core.private_erasure_run_chain` it calls; SECURITY DEFINER,
  `search_path=pg_catalog, pg_temp`, EXECUTE for `debateai_erasure_runtime` only, plus that role's USAGE on the schema,
  which NV-08's `schemas` entry digests): the private-debate delete's entry point. It repeats 0123's nonlocking
  preauthorization and answers `NOT_FOUND` before taking any lock. It then tries the named run's content lease as a
  transaction lock, answering `CONTENDED` when the lease is held, as 0123 does for the chain's other runs. Finally it
  delegates to 0123's `core.prepare_private_run_erasure`, which keeps its grant for the release before.
- `[NV-41]` `identity.prune_consumer_passkey_challenges_evicting(integer)` and `identity.prune_social_flows_evicting(integer)`,
  each owned by the owner of the cleanup it supersedes (0098's `prune_consumer_passkey_challenges`, 0101's
  `prune_social_flows`, read when the step applies; SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, EXECUTE for
  `debateai_authorization_runtime` only): the cleanups the new release's passkey and social begins run as a standalone
  statement first. Under the same capacity lock each deletes what the old cleanup deletes, then, once the store holds
  the high-water mark `capacity - GREATEST(1, capacity/256)` (8,160 at 8,192), gives up candidates down to the
  low-water mark `capacity - GREATEST(1, capacity/64)` (8,064), heaviest source first, oldest first, locked in that
  order with `SKIP LOCKED`. Candidates are anonymous pending rows only (passkey `user_id IS NULL AND consumed_at IS
  NULL`; social `purpose='LOGIN' AND claimed_at IS NULL AND consumed_at IS NULL`), re-checked by the DELETE. The begins
  and the old cleanups are unchanged and keep their grants for the release before, which behaves as today while only it
  takes traffic.
- `[NV-09]` `erasure_reconcile.account_erasure_preview(uuid)` and
  `erasure_reconcile.prepare_account_erasure(uuid,uuid[],uuid[],uuid[])` (owned by the migration owner, like their
  `identity.*` counterparts; SECURITY DEFINER, `search_path=pg_catalog`, EXECUTE for `debateai_erasure_runtime` only,
  plus that role's USAGE on the schema, which NV-08's `schemas` entry digests): copies of 0040's preview and 0110's
  PREPARE that also admit an owner the age gate froze after scheduling; PREPARE skips such an owner's expired orphan
  run-key intents and its COMPLETION notices. The `identity.*` pair keeps its grant for the release before.
- `[NV-39]` `identity.password_reset_admit_evicting(jsonb,bigint)` (owned by `debateai_password_reset_owner`),
  `identity.mfa_recovery_admit_evicting(jsonb,bigint)` (owned by `debateai_mfa_recovery_owner`) and
  `identity.backup_email_admit_evicting(uuid,text,jsonb,bigint)` (owned by `debateai_backup_email_owner`), each SECURITY
  DEFINER with `search_path=pg_catalog, pg_temp` and EXECUTE only for the matching recovery runtime
  (`debateai_password_reset_runtime`, `debateai_mfa_recovery_runtime`, `debateai_backup_email_runtime`): the three
  recovery source-window admits the new release's repositories call, keyed by the caller's /64 for IPv6 (the address
  digest stays the audit and risk evidence). Each is its 0104/0106/0105 admit, except that a new source at the 65,536-row
  capacity no longer refuses: under the v1 capacity lock it ranks 64 candidates in a sub-select with no row marks (one
  scan, a 64-row top-N sort; expired first, then budget left before spent, then the lowest count, then the oldest),
  locks only those with `SKIP LOCKED` and deletes them, so the next 63 new sources find room without a scan; it refuses
  only when all 64 are locked at that instant. The v1 admits keep their grants for the release before, which still
  refuses a new digest at capacity.
- `[NV-50]`, the LAST section: no function and no relation. On `ledger.model_spend` it replaces 0074's shared
  `model_spend_spend_source_check` (last widened by 0158; 0126, 0128, 0134, 0136, 0137 and 0144 widened it before) in
  place, wider, by name: every source those steps allow (`SYNTHESIS_CHECK`, `QUESTION_CHECK`, `PATH_REWRITE`,
  `INVESTIGATION_REPORT`, `PATH_CLIMB`, `ANSWER_UPDATE`, `CONTRIBUTION_CHECK`, `PUBLIC_REPORT`, `ASK_CLARIFY`, `PRE_START`)
  stays, and the two new sources `RUN_UNANSWERED` and `STORY_UNANSWERED` are added after them; it also adds `model_spend_unanswered_names_its_attempt` (an unanswered row names
  its run and its attempt and carries no phase). Each is a reviewed `DROP CONSTRAINT IF EXISTS` / `ADD … NOT VALID`
  pair, and a `DO` block checks both constraints and 0066's two append-only guards. The new release's gateway charges
  an attempt that was sent and never answered as one of these sources, at its reported usage or else its projected
  maximum; the run's or story's envelope and the site's day count it, and no person reader does. The loader's
  `constraints` entry digests the new restriction only: the shared list stays unpinned (W-0117), and a later
  contract step validates both. It stays last because the pair takes ACCESS EXCLUSIVE on `ledger.model_spend` until
  0178 commits, so every spend read and write of the release before waits for the rest of the step.

While the branch is open, each issue inserts its section, its entry in `SECTIONS` (keeping every earlier entry) and
its bullet above just before `[NV-50]`'s, which stays last, recomputes `migration.sha256` with the one-liner at the end of this file, and extends the
chain's tests; once the step is applied anywhere, 0178 is never edited again. If `origin/dev` takes 0178 first,
renumber this step (rename every file and constant that carries the number, recompute the manifest, re-pin the chain
lists).

## Recovery notice due indexes (0179-0181)

The sixty-ninth, seventieth and seventy-first chain steps, after the security fixes of audit run 3 (0178; security audit run
3, NV-38): the pending-only due indexes of the three recovery mail outboxes, in the shape 0103 gives
`identity.password_recovery_notice` (`(available_at, created_at, notice_id) WHERE sent_at IS NULL AND dead_at IS NULL`),
so that every claim on them, the release before's and this release's alike, reads only pending rows instead of the
whole retained history:

- `0179_password_reset_notice_due.sql`, `password-reset-notice-due-forward0179.json`,
  `packages/db/src/migration-forward0179.ts` (`loadForward0179`, `MIGRATION_FORWARD0179_*` refusals):
  `identity.password_reset_notice_due`;
- `0180_backup_email_notice_due.sql`, `backup-email-notice-due-forward0180.json`,
  `packages/db/src/migration-forward0180.ts` (`loadForward0180`, `MIGRATION_FORWARD0180_*`):
  `identity.backup_email_notice_due`;
- `0181_mfa_recovery_notice_due.sql`, `mfa-recovery-notice-due-forward0181.json`,
  `packages/db/src/migration-forward0181.ts` (`loadForward0181`, `MIGRATION_FORWARD0181_*`):
  `identity.mfa_recovery_notice_due`.

Each header declares `-- n1: expand`, `-- n1: keeps-verifier` and `-- n1: outside-transaction`, and each body is ONE
`CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ON identity.<table> …`. They cannot be sections of 0178: `CREATE INDEX`
without `CONCURRENTLY` on an existing table is refused in an expand step (step 7 above), and PostgreSQL refuses a
concurrent build inside a transaction block, which every other step runs in. `CONCURRENTLY` takes SHARE UPDATE
EXCLUSIVE only, so the release before keeps reading and writing the tables during a build. `migrate()` builds each
index on its session first (One transaction per step, below), then records the step in a step transaction that refuses
`MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID` unless the index is valid and on its table; a build that ran out of its
lock waits leaves an INVALID index, which the next run drops concurrently and builds again. The three steps share one
loader, `packages/db/src/migration-forward-concurrent-index.ts` (`loadConcurrentIndexStep`): it checks the manifest as
`loadForward0124` does, refuses `MIGRATION_FORWARD01NN_INDEX_DECLARATION` unless the header's index is the step's own,
and has no `replayVerifierSql`: the postcondition is the index row whole (its definition, valid, ready, not unique, its
owner). Each step keeps the verifier 0178 names (`verify-effective-capabilities-130.sql`), so its manifest names it as
both `previous.verifierSha256` and its own. A later index step on an existing table is one more such file, manifest and
three-line loader on the shared one (NV-15's `mfa_recovery_control_user_started`, 0182 below, is the next).

A test seed that applies steps with `applyForwardStep` inside one transaction (`tests/support/devLineage108.ts`,
`seedDevLineageThroughStep`) cannot seed through 0179 or later: nothing builds the index, so the step is refused
`MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID`. Such a seed stops at 0178, or runs `runOutsideTransactionStep` first.

**Re-sealing after a 0178 change.** Each manifest's `previous.manifestSha256` is the SHA-256 of the manifest of the
step before it, so any change to 0178 (a new section, then its `migration.sha256`) changes 0178's manifest and refuses
0179 (`MIGRATION_FORWARD0179_MANIFEST`), and with it 0180, 0181 and 0182. After the last 0178 edit, recompute 0178's
`migration.sha256`, then `previous.manifestSha256` of 0179, then of 0180, then of 0181, then of 0182 (NV-15's index
step, below; and of any later step after it), in that order. From the project root, this one command does all of it and prints
each manifest it re-chained:

```
node -e 'const fs=require("node:fs"),h=b=>require("node:crypto").createHash("sha256").update(b).digest("hex"),L="migrations/lineage/",all=fs.readdirSync(L).filter(f=>f.endsWith(".json")).map(f=>({f,m:JSON.parse(fs.readFileSync(L+f,"utf8"))})),put=e=>fs.writeFileSync(L+e.f,JSON.stringify(e.m,null,2)+"\n");let e=all.find(x=>x.m.migration?.name==="0178_security_fixes_run3.sql");e.m.migration.sha256=h(fs.readFileSync("migrations/"+e.m.migration.name));put(e);for(let n;(n=all.find(x=>x.m.previous?.name===e.m.migration.name));e=n){n.m.previous.manifestSha256=h(fs.readFileSync(L+e.f));put(n);console.log("re-chained",n.f);}'
```

If 0178 ever names a verifier of its own, set each later manifest's `previous.verifierSha256` and `verifier` to it too.
If `origin/dev` takes 0179, 0180 or 0181 first, renumber these steps (rename every file and constant that carries the
number, recompute the manifests, re-pin the chain lists).

## The MFA recovery control user index (0182)

The seventy-second chain step, after the recovery notice due indexes (0179-0181; security audit run 3, NV-15 and NV-16):
`identity.mfa_recovery_control_user_started` on `identity.mfa_recovery_control (user_id, email_expires_at)`. NV-15's
account-level count of unpaired link-password failures and its latest pairing (`identity.mfa_recovery_record_failure`)
and NV-16's per-destination start count (`identity.mfa_recovery_start_bounded`) read the table by `user_id`, which no
other index leads with (the only one is 0112's partial `mfa_recovery_control_one_waiting`), and the table only grows
(rows go only with erasure and the FK cascade). The second column bounds both counts' `email_expires_at` test. Neither
plan's SQL changes: the index only serves their reads.

- `0182_mfa_recovery_control_user_started.sql`, `mfa-recovery-control-user-started-forward0182.json`,
  `packages/db/src/migration-forward0182.ts` (`loadForward0182`, `MIGRATION_FORWARD0182_*` refusals):
  `identity.mfa_recovery_control_user_started`.

It is shaped like 0179-0181 (above): its header declares `-- n1: expand`, `-- n1: keeps-verifier` and
`-- n1: outside-transaction`, its body is ONE `CREATE INDEX CONCURRENTLY IF NOT EXISTS …`, its three-line loader runs on
the shared `packages/db/src/migration-forward-concurrent-index.ts` (the postcondition is the index row whole, and there
is no `replayVerifierSql`), and its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. Its `previous` is 0181, so its `previous.manifestSha256` is the SHA-256 of
`mfa-recovery-notice-due-forward0181.json`: a change to 0178 re-chains it too, and the one-liner of "Re-sealing after a
0177 change" (above) walks to it by `previous.name`. If `origin/dev` takes 0182 first, renumber this step (rename every
file and constant that carries the number, recompute the manifest, re-pin the chain lists).

## A sign-up not finished within 24 hours is deleted (0183)

The seventy-third chain step, after the MFA recovery control user index 0182 (owner's goal of 2026-11-11; built as 0176 on the dev
of that day and renumbered after the steps dev had by then, 0176 to 0182): `0183_unfinished_signup_expiry.sql`,
`unfinished-signup-expiry-forward0183.json`, `packages/db/src/migration-forward0183.ts` (`loadForward0183`, appended last to `STEPS`,
`MIGRATION_FORWARD0183_*` refusals). `-- n1: expand` and `-- n1: keeps-verifier`: one new table and four new functions, nothing
earlier redefined, no billing object, so `verify-effective-capabilities-130.sql` stays in force; no `replayVerifierSql`: its checks
are its postcondition digest. Its `previous` is 0182, so its `previous.manifestSha256` is the SHA-256 of
`mfa-recovery-control-user-started-forward0182.json`.

Why. A sign-up is finished when its account is active. Until then it is `pending_verification` (the mail's link not yet opened) or
`pending_mfa` (the link opened, the second factor not yet set up), and nothing ever removed such an account: it held its email address
and its public name for good, and signing up again with the address answers as a duplicate and sends nothing.

What it adds. An account still in one of those two states 24 hours after its sign-up began (`identity."user".created_at`), once no
link it was sent is still live, is deleted:

- `identity.read_unfinished_signups_due(integer)`: the accounts due, the oldest sign-up first, ids only, 1 to 1000.
- `identity.expire_unfinished_signup(uuid)`: deletes one, under the locks every sign-up step takes
  (`identity.lock_account_t9_internal`), asking the state, the 24 hours and the links again after them on the database's own clock;
  `EXPIRED` or `NOT_DUE`. One account a call, so one transaction holds one account's locks and the audit chain's lock for one row. It
  writes one audit row first (`identity.registration.expired`, in the account's own audit name). Everything that hangs on the account by
  a cascading key goes with it; the audit rows and the sign-up's legal acceptances stay, and 0080's `AFTER DELETE` trigger starts the
  acceptances' six years, as for an erased account. 0177's `AFTER DELETE` trigger finds no debate of a sign-up and stops. An account that
  was ever active is never in either state again, so it is never touched.
- `identity.unfinished_signup_key_cleanup` with `identity.read_unfinished_signup_key_cleanup(integer)` and
  `identity.complete_unfinished_signup_key_cleanup(uuid)`: the account's key (its wrapped DEK) is a file the API keeps, so the delete
  writes the owed key in its own transaction and the API destroys the file afterwards and takes the row; a pass that stops in between
  leaves the row, and the next pass finishes it.

A live link. A link (`identity.verification_token_credential`, on any of the account's channels) is live until it runs out, consumed or
not: an unconsumed one still verifies the address, a consumed one is a `pending_mfa` account's authority to set up its second factor
(0100's onboarding subject). Every link is 24 hours at most, but a resend issues a new one (0096's, and 0100's for `pending_mfa`), so
without this rule a link resent in the 24th hour would be cut short by the delete. With it, a sign-up goes 24 hours after it began or
when its last link runs out, whichever is later.

Checked against the steps after it was first written (0176 to 0182). Social sign-up: 0178's `identity.create_social_account_v2` (NV-13)
leaves the untrusted arm's account `pending_verification` with no password and no provider link until its mail's link is opened, and
the trusted arm's `pending_mfa` until its second factor is set up (a five-minute enrollment, 0101); both are unfinished sign-ups like any
other, and no step moves an account back into either state (0178's `identity.consume_verification_set_password`, NV-14, enters
`pending_mfa` from `pending_verification` or keeps it, as 0096's verification does). A passkey is only ever a second factor set up from
`pending_mfa` (0098). Every foreign key on `identity."user"`, 0178's new tables included, cascades or sets NULL, so nothing refuses the
delete; the integration test pins that. 0171's and 0178's role changes leave the marker and the owner of 0110's
`identity.finalize_account_erasure` as they were.

Who runs it. EXECUTE on the four functions is the cross-account marker's alone (`debateai_rls_all_accounts`), as 0171's sweep of the
clarify reservations: they name no owner and take any account's sign-up, and no request login holds the marker. They take the owner of
0110's `identity.finalize_account_erasure`, and the step refuses to apply where that owner could not delete an account, read its links,
take its locks or write the audit row (`UNFINISHED_SIGNUP_EXPIRY_OWNER_UNABLE`). No login holds a right on the table, so it is outside
row-level security's rule (SPEC-v4 R1). The API runs the pass outside any request, so on its system login
(`apps/api/src/unfinished-signup-expiry.ts`, wired in `apps/api/src/main.ts` like 0171's sweep): single flight, from a gated ten-minute
timer and once each time its release becomes current, 200 accounts a batch and five batches a pass at most. Its behaviour is
`tests/integration/unfinished-signup-expiry-database.test.ts` and `tests/unit/unfinished-signup-expiry.test.ts`; its contract is
`tests/architecture/unfinished-signup-expiry-0183-contract.test.ts`.

Why not the erasure login. `debateai_erasure_runtime` finalizes an account's erasure, but every release counts that role's functions
exactly when it starts (`assertAccountErasureDatabaseRole`), so one more function there would stop the release before from restarting
beside this step (0131's header says the same of its own grant). The marker's functions are counted by no release, so the step is
truly expand: the release before starts and runs beside it.

If `origin/dev` takes 0183 first, renumber this step (rename every file and constant that carries the number, re-chain its manifest's
`previous` to the step then last, recompute the manifest, re-pin the chain lists). If this step reaches a database first, a later step
must take a number above 0183.

## The staff re-key permit (0184)

The seventy-fourth chain step, after a sign-up not finished within 24 hours being deleted (0183): a way for a staff member to get a
working staff key again after the site's name changes. A staff key belongs to one site name: the database stores the
name and the origin with each key, and a ceremony is offered only the keys of the name the API answers as. After a
rename a staff member therefore has no key that works, and 0085's, 0086's and 0151's functions refuse to enrol a new
one from password and authenticator code alone once the account is staff, so that a stolen password and code can never
add a staff key. This step adds one opening, which an operator on the server arms for one person at a time:

- `staff.rekey_permit`: one row per opening. It names the staff member, the one sign-in the permit is for, the site
  name and origin the new key is for, and an expiry at most 15 minutes ahead. It is used once. No login may read or
  write the table.
- `staff.arm_rekey(uuid,text,text,text)` writes that row. Only the just-in-time staff recovery login may call it
  (`staff.require_owner_recovery_jit`), and it refuses unless the person is an ACTIVE staff member with no working
  staff key under the named site and no permit still open, and the operator names exactly one live sign-in of theirs by
  its code (the first eight characters of its id, which Settings shows to that sign-in's own browser).
- While a permit is current, the steps a new staff key always takes accept that person: the password and
  code check (`staff.step_up_prerequisite_v2`), the start of the key ceremony (`staff.begin_owned_webauthn_v2`, which
  uses the permit up, so one ceremony starts), the read between start and completion (`staff.read_owned_webauthn_challenge_v2`) and the
  completion (`staff.complete_owned_webauthn_registration_v2`, which writes the same `KEY_CHANGE` audit row and
  independent alert as every key change). Each of these four stands beside the older function of the same name without
  `_v2`, takes the permit's case itself and hands every other case to the older function unchanged. The start also
  takes a staff member who comes with a password-and-code receipt and no permit, and refuses it as the older one does.
- Four helpers the others share: `staff.rekey_key_present` (a working staff key of this person under this name),
  `staff.rekey_permit_current` (the permit a sign-in may use now), `staff.rekey_challenge_current` (whether a ceremony
  the permit started may still finish) and `identity.staff_insert_rekey_webauthn_key` (the key row, refused when the
  person already has a key under that name).

A permit is bound to the sign-in the operator named and to the account's and the staff record's security state at
that moment, so another sign-in made with a stolen password and code cannot use it, whenever it was made, and any
change to either ends it.

While the step applies, the new table's two references take SHARE ROW EXCLUSIVE on `identity."user"` and on
`staff.subject` until the step commits: writes to those two tables wait for it and reads do not. The step waits for
that lock 2 s at a time, five times, and then ends `MIGRATION_LOCK_TIMEOUT`; run it again.

Its files: `0184_staff_rekey_permit.sql`, `staff-rekey-permit-forward0184.json` and
`packages/db/src/migration-forward0184.ts` (`loadForward0184`, appended last to `STEPS`, `MIGRATION_FORWARD0184_*`
refusals). Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: it adds one table and nine functions and
alters, drops, renames, revokes and replaces nothing older (the older functions keep their bodies and grants, so the
release before runs beside this step as it did), and it adds no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new key insert the key table's owner, as 0086
does for its own, and that owner EXECUTE on the new challenge test. It amends no chain step and has no supplemental
verifier, so no `replayVerifierSql`: its checks are its postcondition digest, the table whole (owner, ACL, columns,
constraints, indexes, triggers) and each of the nine functions whole (owner, definer, settings, volatility, body and
ACL).

Its `previous` is 0183, so its `previous.manifestSha256` is the SHA-256 of
`unfinished-signup-expiry-forward0183.json`: a change to 0178 re-chains it too, and the one-liner of
"Re-sealing after a 0178 change" (above) walks to it by `previous.name`. Until the step is applied anywhere its SQL may
still change; after an SQL edit recompute `migration.sha256` in its manifest (nothing chains after it yet, so no other
manifest moves). From the project root:

```
node -e 'const fs=require("node:fs"),p="migrations/lineage/staff-rekey-permit-forward0184.json",m=JSON.parse(fs.readFileSync(p,"utf8"));m.migration.sha256=require("node:crypto").createHash("sha256").update(fs.readFileSync("migrations/"+m.migration.name)).digest("hex");fs.writeFileSync(p,JSON.stringify(m,null,2)+"\n");console.log(m.migration.sha256)'
```

A new or removed function or table also changes the loader's `FUNCTIONS` and `TABLES` lists. Once the step is applied
anywhere, 0184 is never edited again. If `origin/dev` takes 0184 first, renumber this step (rename every file and
constant that carries the number, recompute the manifest, re-pin the chain lists).

## The reader of the release switches (0185)

The seventy-fifth chain step, after the staff re-key permit (0184). A plan's limits
are settings, and a release serves the limits of its own settings version, the number in its release key. So that a
person's month keeps the numbers it started with (a lower limit reaches them from their next month, a higher one at
once; `packages/billing-core/src/plans-in-force.ts`), the API and the runner read which release took the traffic and
from which instant. 0123 records every switch (`core.release_event`, kind CURRENT, a way back included) but lets the
runtime read only the current release. This step adds the one reader of the whole list.

- `0185_release_history.sql`, `release-history-forward0185.json`, `packages/db/src/migration-forward0185.ts`
  (`loadForward0185`, `MIGRATION_FORWARD0185_*` refusals): `core.read_release_history()`, a STABLE definer owned by
  `debateai_release_owner` (the owner of 0123's readers, the one role that may SELECT `core.release_event`), EXECUTE
  for `debateai_runtime` only. It returns `event_seq`, `release_key` and `take_traffic_from`, oldest first: keys and
  instants only, one row per switch.
- Its one caller is `packages/register/src/billing-plans-in-force.ts` (`createBillingPlansInForce`), which reads the
  `billingPlans` row of each settings version the list names.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares. Its `previous` is 0184, so
its `previous.manifestSha256` is the SHA-256 of `staff-rekey-permit-forward0184.json`: a change to that step, or
to any step before it, re-chains this one too. If `origin/dev` takes 0185 first, or another step is chained before
this one, renumber or re-point this step (rename every file and constant that carries the number, set `previous` to
the step then before it, recompute the manifest, re-pin the chain lists).

## The preview's approved buyers (0186)

The seventy-sixth chain step, after the reader of the release switches (0185). While the site is open to everyone with
payments in test mode and buying kept to listed accounts (`PREVIEW_ASKS_OPEN_TO=everyone-with-listed-buyers` on NETOPIA's
sandbox), only an account on the team line in the server files could start a purchase, and changing that line restarted
the site. This step lets the Owner approve more buyers on the Team page, with no restart. The team line keeps its one
meaning; the list counts only under that value. A later release lets that value run with real payments too, and the list
then counts there as well (`MAIN-SITE.md` 8.1b); the step itself is unchanged.

- `staff.preview_buyer_event`: one append-only row per change (`ADDED` or `REMOVED`), with the account, the Owner's staff
  record, the operation, the digest of its request, whether an alert went with it, and the list's revision (one counter
  for the whole list). An account's latest row says whether it is listed. No address is stored. UPDATE and TRUNCATE are
  refused; there is no DELETE guard on purpose, so the account's erasure takes its rows with it (`ON DELETE CASCADE`), and
  no login holds DELETE. No login may read or write the table.
- `staff.preview_buyer_listed(uuid)`: one yes or no for one account, which the API asks at the pay button, only for an
  account not on the team line (`previewBuyerNeedsApproval` in `packages/providers/src/preview-test.ts`). Yes means the
  account's latest row is an addition and the account is active: the list follows the account while it is active. A
  listed account that is suspended cannot buy, stays on the Owner's list (so the Owner can remove it; the door asks the
  list itself, whatever the state), and can buy again once it is active, with no new approval. It takes the id rather
  than reading the session because the session's account is 0130's functions' to tell and this expand step changes no
  right of theirs; it answers nothing else of the account.
- `staff.read_preview_buyers(jsonb,text)`: the Owner's list (each listed account by the ref of its latest addition) and
  its revision, behind `staff.require_http_authority` with `TEAM_GRANT`.
- `staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)`: the one door. Under the two accounts' security-subject locks
  and one advisory lock it asks the Owner's `TEAM_GRANT`, refuses an addition without the independent alert
  (`STAFF_ALERT_UNAVAILABLE`, the team tools locked), checks the proof's binding (the action `TEAM_GRANT`, the account,
  the revision, the operation, and the body digest it computes again through `staff.preview_buyer_body(jsonb)`), answers
  a replay of the same operation with its receipt (`STAFF_OPERATION_CONFLICT` for another request under it), refuses a
  stale revision (`PREVIEW_BUYERS_STALE`), an account that is not active (`PREVIEW_BUYER_ACCOUNT_INVALID`), an account
  already listed (`PREVIEW_BUYER_ALREADY`), a 21st listed account (`PREVIEW_BUYERS_FULL`, the database's own backstop;
  the API counts the team line too) and the removal of an account not listed (`PREVIEW_BUYER_NOT_LISTED`), then uses the
  proof (0085's `staff.consume_action`), writes the row and, with an alert, 0085's `staff.record_mutation`
  (`PREVIEW_BUYER_ADDED` or `PREVIEW_BUYER_REMOVED`, reason `GRANT_CHANGE`, the Owner as actor and subject: the audit row
  names no account). A removal while the team tools are locked writes its row with `alerted` false and nothing else. Since 0191 an addition while they are locked does the same (its section below).
- `staff.read_audit_page_v2(jsonb,text,integer,timestamptz,uuid)`: 0150's audit page with the two events left out, as it
  leaves out the team limit's. The API's staff repository calls it; the release before keeps calling 0150's, which shows
  the two events as no event, so its audit list answers 503 while such rows exist (`GET /v1/admin/audit`).

The proof is made by the key ceremony as it is: `TEAM_GRANT` is an action 0151's start, 0086's read and 0094's
completion already offer the Owner alone (`staff.owned_action_allowed`), so the step adds no ceremony function. What the
proof means is in its body digest, which names the change; a proof made for 0085's grant or 0142's partner has another
action, target or body and does not open this door, and this door's proof opens neither of theirs
(`tests/integration/preview-buyers-0186.test.ts`).

The yes-or-no, the list and the door are EXECUTE for `debateai_billing_runtime` alone, which only the API's logins hold,
so the runner's login (the runtime role alone) can call none of them; the new audit page goes where 0142's went
(`debateai_runtime`).

Its files: `0186_preview_buyers.sql`, `preview-buyers-forward0186.json` and `packages/db/src/migration-forward0186.ts`
(`loadForward0186`, appended last to `STEPS`, `MIGRATION_FORWARD0186_*` refusals). Its header declares `-- n1: expand` and
`-- n1: keeps-verifier`: one new table and five new functions, nothing older altered, dropped, renamed, revoked or
replaced but for one `-- n1: reviewed` pair, last in the step: `ALTER TABLE staff.audit_event DROP CONSTRAINT IF EXISTS
audit_event_funded_event_type_check` and its `ADD CONSTRAINT ... NOT VALID`, 0150's event list plus the two of this list,
so every event the release before writes stays allowed. The pair takes ACCESS EXCLUSIVE on `staff.audit_event` until
the step commits, so staff changes wait for the rest of the step. It adds no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
It amends no chain step and has no supplemental verifier, so no `replayVerifierSql`: its checks are its postcondition
digest (the table whole, each of the five functions whole, and the widened constraint's definition).

Its `previous` is 0185, so its `previous.manifestSha256` is the SHA-256 of `release-history-forward0185.json`. Until the
step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0186 first, renumber this step (rename
every file and constant that carries the number, set `previous` to the step then before it, recompute the manifest,
re-pin the chain lists).

## The passkeys a sign-in after the first step may use (0187)

The seventy-seventh chain step, after the preview's approved buyers (0186). A person signs in with email and password
(or a social provider), and the site then asks for a passkey. The browser was told nothing about which passkeys belong
to that account, so it offered every passkey it holds for the site; a person with two accounts could pick the other
account's passkey, and the sign-in then failed with a general error. This step lets the API name the account's own
passkeys in the options (`allowCredentials`), so the browser offers only those.

- `0187_passkey_allow_credentials.sql`, `passkey-allow-credentials-forward0187.json`,
  `packages/db/src/migration-forward0187.ts` (`loadForward0187`, appended last to `STEPS`, `MIGRATION_FORWARD0187_*`
  refusals): `identity.read_consumer_passkey_allow_credentials(text,text)`, a STABLE definer with the owner and search
  path of `identity.read_consumer_passkey_credential`, which reads the same tables (the step refuses to apply,
  `PASSKEY_ALLOW_CREDENTIALS_OWNER_UNABLE`, where that owner could not read one of them). It takes a passkey sign-in
  challenge's handle hash and binding hash and returns `[{id, transports}]`, oldest first: the passkeys of the account
  the challenge is bound to that could pass the sign-in (not revoked, the challenge's site name and origin, the account
  active and not held, the conditions `identity.read_consumer_passkey_credential` applies). A challenge is bound to an
  account only when `identity.begin_consumer_passkey_login` accepted the first step's continuation; the function also
  asks that the challenge and that continuation are still unused and live and come from the same browser. For a
  challenge bound to no account (the "sign in with a passkey" button, where nothing has been proved) it returns an
  empty list, so no list is shown to someone who has proved nothing. It hands out ids and transports only, never a key
  or a password hash.
- EXECUTE is the cross-account marker's alone (`debateai_rls_all_accounts`), as `identity.read_consumer_passkey_credential`'s
  is: the API calls it through `PostgresConsumerAuthRepository.readAllowCredentials` (`packages/db/src/consumer-auth.ts`)
  on its authorization system login (the cross-account site X36), right after the challenge is written, and only when
  the request carries a continuation. No request login may call it, so the census of what they may call is unchanged.
  Its behaviour on real rows is `tests/integration/consumer-auth-database.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It
amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it, and the release before never calls it.

Its `previous` is 0186, so its `previous.manifestSha256` is the SHA-256 of `preview-buyers-forward0186.json`. Until the
step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0187 first, renumber this step (rename
every file and constant that carries the number, set `previous` to the step then before it, recompute the manifest,
re-pin the chain lists).

## The recovery permit (0188)

The seventy-eighth chain step, after the passkeys a sign-in after the first step may use (0187): the Owner's permit for a locked-out account.
An account whose passkey or authenticator app is lost and that has no saved recovery code had no way back in: `/recover`
(0100) asks for a saved code, and the email route for a lost authenticator app (0106, 0112) replaces only an authenticator
app. With this step the person proves the account's mailbox (a link emailed to its own sign-in address) and its password,
the Owner approves on the Team page with a fresh touch of the staff key, the account waits 72 hours while every verified
address is told and may cancel, and a finish link with the password opens the enrol-only step `/recover` already has
(`identity.consumer_recovery_gate`): one new passkey or authenticator app, the old ones revoked, every session signed out.

- `identity.recovery_permit`: one row per ask. Its stage (`LINK_SENT`, `REQUESTED`, `WAITING`, `OPENED`, then `USED`,
  `REFUSED`, `CANCELLED` or `EXPIRED`), a revision that rises with every change of stage, the digests of the mailbox,
  cancel and finish links, the account as it was when the password was proved, and the times each stage runs to. Its
  CHECKs hold the wait themselves: a row cannot be approved with less than 72 hours, nor opened before they are over. One
  ask before the Owner or running per account (`recovery_permit_one_open`).
- `identity.recovery_permit_notice_binding` and `identity.recovery_permit_notice`: the sealed recipient of each verified
  address, the sealed cancel link where the address may cancel, the sealed finish link on the proving address, and the
  mails to send, leased and retried as 0106's are. The API seals them when the person proves the password; the Owner's
  approval only switches them on.
- `staff.recovery_permit_decision`: one append-only row per decision of the Owner (`APPROVED` or `REFUSED`), with the
  operation, the digest of its request and whether an alert went with it. UPDATE and TRUNCATE are refused; a row leaves
  only with its account.
- The person's steps, owned by `debateai_mfa_recovery_owner` and EXECUTE for `debateai_mfa_recovery_runtime` alone (the
  login the email route already uses): `identity.recovery_permit_prepare` and `identity.recovery_permit_start` (the same
  answer for every address; at most three mailbox links an hour), `identity.recovery_permit_prepare_request` and
  `identity.recovery_permit_request` (the link and the password; only then is the ask one the Owner sees),
  `identity.recovery_permit_record_failure` (five wrong passwords end the ask and, at the mailbox link, give the account
  the `RECOVERY_PROOF_FAILED` mark 0106's rule reads), `identity.recovery_permit_cancel` (the one-click link),
  `identity.recovery_permit_prepare_finish` and `identity.recovery_permit_finish` (`TOO_EARLY` before the 72 hours whoever
  calls; the link opens the enrol-only step at most three times until one new sign-in method is set up),
  `identity.recovery_permit_claim_notice`, `identity.recovery_permit_finish_notice` and `identity.recovery_permit_expire`
  (the mail worker's and the sweeper's).
- What they share, callable by no login: `identity.recovery_permit_current` (the ask as it stands now; it ends the row
  itself when a time ran out, the account may no longer have a permit, the account is not what it was, or anybody signed
  in since), `identity.recovery_permit_close`, `identity.recovery_permit_notice_event`,
  `identity.recovery_permit_account_ok`, `identity.recovery_permit_startable`, `identity.recovery_permit_adverse` (0106's
  rule, word for word) and `identity.recovery_permit_channels`.
- Three functions over `/recover`'s own tables, owned by those tables' owner (the owner of 0079's
  `identity.read_email_settings`, set in a `-- n1: reviewed` `DO` block as 0100 sets its own) and EXECUTE for
  `debateai_mfa_recovery_owner` alone: `identity.recovery_permit_facts_internal` (the sign-in methods in force, unused
  saved codes, the enrol-only step's counter, the last change of the sign-in address, staff or former staff, erasure),
  `identity.recovery_permit_open_gate_internal` (what 0112's proof of a saved code does once the code is accepted,
  without a code) and `identity.recovery_permit_shut_gate_internal` (an opened step shut again when the permit ends
  before a new sign-in method is set up).
- The two internal doors the staff owner reaches, EXECUTE for `debateai_staff_security_owner` alone:
  `identity.recovery_permit_queue_internal` (the asks that wait, each with facts the database knows and nothing the
  person typed) and `identity.recovery_permit_decide_internal`.
- The Owner's side, owned by `debateai_staff_security_owner` and EXECUTE for `debateai_billing_runtime` alone, which only
  the API's logins hold: `staff.read_recovery_permits(jsonb,text)` (behind `staff.require_http_authority` with
  `TEAM_GRANT` and the active owner designation) and `staff.recovery_permit_act(jsonb,uuid,jsonb,jsonb,jsonb)`, the one
  door. Under both accounts' security-subject locks and one advisory lock it asks the Owner's `TEAM_GRANT` and the owner
  designation, refuses an approval without the independent alert (`STAFF_ALERT_UNAVAILABLE`), checks the proof's binding
  (the action `TEAM_GRANT`, the account, the revision, the operation, and the body digest it computes again through
  `staff.recovery_permit_body(jsonb)`, which names the decision and the ask), answers a replay of the same operation with
  its receipt (`STAFF_OPERATION_CONFLICT` for another request under it), refuses a fourth approval in any 24 hours
  (`RECOVERY_PERMITS_DAILY_CAP`), a stale revision or an ask that is over (`RECOVERY_PERMITS_STALE`) and an account under
  a security hold or with an adverse mark (`RECOVERY_PERMIT_NOT_ALLOWED`), then uses the proof (0085's
  `staff.consume_action`), writes its row and, with an alert, 0085's `staff.record_mutation`: the existing event `GRANT`
  (a grant made under `TEAM_GRANT`), reason `SECURITY_RESPONSE`, reference `account-recovery:approved` or
  `account-recovery:refused`, the Owner as actor and subject (the audit row names no account). A refusal while the team
  tools are locked writes its row with `alerted` false and nothing else.

The step writes no new kind of audit event on purpose. 0186's postcondition digests the event list of
`staff.audit_event` (`audit_event_funded_event_type_check`), and a release restarting on a database ahead of it refuses
an amendment recorded by a step it does not know (`MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT`, checked before the
database-ahead rule). A step that widened that list would therefore have to be a drained one. With the existing event
the general audit list (0186's `staff.read_audit_page_v2`, unchanged) shows a decision as a grant change with its
reference, on this release and on the one before.

The limits are the database's own and are asked again at every step: never an account that is or was staff
(`staff.consumer_security_affiliated`), never under a security hold, an erasure or an adverse mark, never without a
password, never within 30 days of a confirmed change of the sign-in address, one ask before the Owner or finished permit
in any 90 days, none within 24 hours of a cancelled or refused one. A sign-in, or a change of the password, an address or
a sign-in method after the ask, ends it (`tests/integration/recovery-permit-0188.test.ts`).

While the step applies, the new tables' references take SHARE ROW EXCLUSIVE on `identity."user"` and on `staff.subject`
until the step commits. The step waits for a lock 2 s at a time, five times, and then ends `MIGRATION_LOCK_TIMEOUT`; run it again.

Its files: `0188_recovery_permit.sql`, `recovery-permit-forward0188.json` and
`packages/db/src/migration-forward0188.ts` (`loadForward0188`, appended last to `STEPS`, `MIGRATION_FORWARD0188_*`
refusals). Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: four new tables and twenty-six new functions,
nothing older altered, dropped, renamed, revoked or replaced. One statement carries a `-- n1: reviewed <reason>` line:
the `DO` block that gives the three functions over `/recover`'s tables their owner. It adds no billing relation or
function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It amends no chain step (`amendsPostconditionsOf` is empty) and has no
supplemental verifier, so no `replayVerifierSql`: its checks are its postcondition digest (each of the four tables
whole and each of the twenty-six functions whole).

Its `previous` is 0187, so its `previous.manifestSha256` is the SHA-256 of
`passkey-allow-credentials-forward0187.json`. Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0188 first, renumber this step (rename
every file and constant that carries the number, recompute the manifest, re-pin the chain lists).

## A Free debate the publication check kept private (0189)

The seventy-ninth chain step, after the recovery permit (0188). A finished Free debate goes public after an AI check
(0137). When the check answers BLOCK or UNSURE, the debate stays private to its owner for good, and the Terms say so.
The website has a line for it under the question ("Kept private: it did not pass the check, so it has no public page.",
`v4.publicMark.KEPT_PRIVATE`), read from the visibility read's optional `public_stage`, but the API could not fill that
field: its request login may not read `identity.free_public_ask`. This step adds the one question the visibility read
needs.

- `0189_free_debate_refused_by_check.sql`, `free-debate-refused-by-check-forward0189.json`,
  `packages/db/src/migration-forward0189.ts` (`loadForward0189`, appended last to `STEPS`, `MIGRATION_FORWARD0189_*`
  refusals): `identity.read_free_debate_refused_by_check(uuid,uuid)`, a STABLE definer with the owner and search path of
  `identity.read_run_is_dig`, which asks the same two questions (the step refuses to apply,
  `FREE_DEBATE_REFUSED_BY_CHECK_OWNER_UNABLE`, where that owner could not read `identity.free_public_ask` or
  `serve.publication_check_record`, or ask those two questions). It takes an owner and a debate and returns true when the
  debate's Free ask is `REFUSED` and the publication check left a BLOCK or UNSURE record for that debate.
- Why both: the sweep (`publishFreeDebate` in `apps/api/src/publications.ts`) records `REFUSED` in two cases. After a
  BLOCK or UNSURE check, whose record (0081's `serve.publication_check_record`) is written before the refusal, or the
  attempt ends "check unavailable" and nothing is refused. And for an answer that ended blocked, with no check at all, so
  no such record. The website's words say "did not pass the check", so only the first case is true; the second is false,
  and so are an UNAVAILABLE record, a debate still waiting (outcome null), a published one and a debate with no Free ask
  (a paid debate, whatever its owner's own publish attempts recorded).
- Who may learn it: as `identity.read_run_is_dig`, the connection must be the owner's (`identity.request_owner_matches`)
  and the debate the owner's by 0131's rule (`identity.page_memory_run_owned`); otherwise it returns null. EXECUTE is
  the API's billing role's alone (`debateai_billing_runtime`): `PostgresPublicationRepository.readOwnedVisibility`
  (`packages/db/src/publication.ts`) asks it on the request login inside the owner's own request, and the API adds
  `public_stage: "KEPT_PRIVATE"` only for a private debate it says true of. Another account, a request with no session
  and staff get what they got before. The census of what the request logins may call names it among those that ask the
  connection (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on real rows, through the
  sweep's own code and the check's own recorder, is `tests/integration/free-debate-refused-by-check-0189.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It
amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it. The release before never calls it, so the step can
stay applied if the site goes back to that release. The contract's `RunVisibilitySchema` names `public_stage` (optional)
in the same change; a page an older release built reads a visibility answer that carries it as another release's answer
(its strict read fails, and its own release watch shows the "site was updated" note it already shows for every answer of a
newer release), so it shows no stage, as before.

Its `previous` is 0188, so its `previous.manifestSha256` is the SHA-256 of `recovery-permit-forward0188.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0189 first, renumber this
step (rename every file and constant that carries the number, set `previous` to the step then before it, recompute the
manifest, re-pin the chain lists).

## The check deletes a public debate, and the Free sweep reads past waiting debates (0190)

The eightieth chain step, after a Free debate the publication check kept private (0189). It closes two gaps.

The first. When a debate finishes, the end-of-debate check reads its conclusion (0126). One verdict deletes the debate with
no person involved, and the Terms say it is deleted even if it was already published. 0126's
`core.prepare_synthesis_check_erasures` answered `PUBLISHED` and waited while the debate was public, so its page stayed
readable and its keys were kept for as long as it was public.

- `core.take_down_check_deleted_debates(integer)` takes such a page down with the rows the owner's own unpublish writes (0039
  and 0085): the publication's key cleanup intent, a `PRIVATE` visibility event through 0040's one-shot binding (on the
  account's newest session row, as 0137's `core.publish_free_debate`; nothing authenticates by it), and the
  `debate.publication.unpublished` audit event. The API's publication key cleanup then destroys the publication's key, and
  0126's prepare, unchanged, erases the debate on a later pass as a private one. Outcomes: `TAKEN_DOWN`; `CONTENDED` (the
  debate, one of its pages' trees or a publish in flight is busy); `FAILED` with the SQLSTATE in `failure_code` (anything
  else went wrong for that request: its rows roll back, and the other requests of the pass still go).
- Its list holds only the requests it can act on now: the debate is stored encrypted, its first owner is its owner now, that
  account is `active` and keeps a session row, and no erasure of the debate is under way. So no number of other requests
  keeps a newer one from it. Those others are 0126's prepare's, which reports each as before (`OWNERSHIP_MOVED`,
  `LEGACY_PLAINTEXT_RETAINED`, `ERASED`, `PUBLISHED` for an account with no session row).
- An owner that is not active cannot be given 0040's one-shot binding (`identity.enforce_active_user_child` refuses it), so
  the takedown never acts for one, and 0126's prepare drops the request (`ACCOUNT_CLOSED`): the page stays. Two such owners
  can have a public page: one whose closing has prepared (`suspended`; that erasure, 0110, keeps or deletes the account's
  pages as the owner chose) and one frozen by the age check (`age_frozen`), which nothing ends. Taking such a page down needs
  another way than the owner's unpublish rows, and is not in this step.
- Only a final deletion verdict does this: 0126 writes a deletion request only for a final result that asks for one, never for
  a flag, an unavailable answer or an answer stored too late (the API stores it as unavailable). Any such verdict takes the page
  down, whichever version of the answer it was about, as 0126 erases a private debate on the same request: a later version of
  an answer keeps the first one's composed text (packages/serve's answer writer), so a verdict is always about what the page
  shows.
- `identity.close_public_page_of_deleted_debate(uuid)` closes one page, and the takedown calls it for every page the debate had
  (`serve.publication_snapshot`), the one public now and any its owner unpublished before. It ends what was running on the page
  with 0150's rules for a hide (a dig not settled is settled `UNAVAILABLE` and goes on as its person's own; an allowed dig's
  climb ends; a report being written ends `FAILED` with `PUBLIC_PAGE_DELETED`) and deletes the page's copies sealed for digs
  and reports (0147's `identity.public_material`), as 0151's purge does when an original goes. The page's own rows die with
  the publication's key. No 0157 statement is queued: those come from a review log row or a decision. A digger whose dig was
  on the page still reads `ON_THE_PAGE` ("This changed the public page."): no contribution state says the page was deleted.
  EXECUTE is the takedown's owner's alone.
- Not covered: a debate that is private when the verdict comes but was public before is erased by 0126 alone, as before this
  step, and the copies sealed for digs on its earlier pages stay.
- Why a function of its own on the cross-account marker (`debateai_rls_all_accounts`, the API's system login outside any
  request, as 0171 gave 0137's Free publish) and not a new prepare on the erasure login: the API attests at start that its
  erasure login can run exactly the functions it knows in identity, core, serve and erasure_reconcile
  (`assertAccountErasureDatabaseRole`), so one more there would stop the release before from starting.
- The coordinator (`SynthesisCheckErasureCoordinator`, `packages/db/src/synthesis-check-erasure.ts`) calls the takedown first
  through `PostgresCheckDeletedPublicPageRepository`, logs `[SYNTHESIS_CHECK_PUBLIC_DEBATE_TAKEN_DOWN]` once per page it
  takes down, `[SYNTHESIS_CHECK_PUBLIC_DEBATE_TAKEDOWN_FAILED] <SQLSTATE>` for a request that failed and
  `[SYNTHESIS_CHECK_PUBLIC_DEBATE_TAKEDOWN_PENDING]` when the whole call failed, and reports each such debate once, by what the
  takedown said.

The second. A finished Free debate goes public after two checks (0137, 0189). The API's sweep read the 100 oldest waiting
Free debates with no way to read past them, and a debate the end-of-debate check flagged waits there for a staff approval, as
does a deleted one whose erasure cannot finish. `identity.read_free_debates_to_publish_after(integer,timestamptz,uuid)` reads
0137's list as 0171 left it, after a given (notice time, run id) in that order; both null start from the first. The sweep
(`sweepFreePublications`, `apps/api/src/public-tree.ts`) keeps where its last pass stopped and starts again from the first
once a read comes back short, so every waiting debate is read once in each round, and a flagged one approved meanwhile goes
public on its next turn. A list that leaves out what cannot move now was not possible here: whether the check flagged a
debate is sealed under the debate's own key, and whether a check is in its own wait is known only to the API. EXECUTE is the
cross-account marker's, as 0137's list is since 0171.

- `0190_check_deletes_public_debate.sql`, `check-deletes-public-debate-forward0190.json`,
  `packages/db/src/migration-forward0190.ts` (`loadForward0190`, appended last to `STEPS`, `MIGRATION_FORWARD0190_*`
  refusals). Each function takes the owner of the older one it stands beside (the takedown 0137's
  `core.publish_free_debate`'s, the closing 0150's `identity.public_review_apply`'s, the list 0137's
  `identity.read_free_debates_to_publish`'s), and the step refuses to apply where an owner could not do what its function
  does (`CHECK_DELETES_PUBLIC_DEBATE_OWNER_UNABLE`). The behaviour on real rows, through the coordinator, the publication key
  cleanup and the sweep's own code, is in `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three new functions the release before never calls, no
table, no earlier function and no grant of an earlier object changed, the erasure login given nothing, and no billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the
three functions their owners. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest
(each function's owner, definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The release before keeps calling 0126's prepare and 0137's list, both unchanged. Beside this step it works as before: a public
debate's deletion waits there, and a debate this step took down is private, so its prepare erases it. The step can stay if the
site goes back to that release.

Its `previous` is 0189, so its `previous.manifestSha256` is the SHA-256 of `free-debate-refused-by-check-forward0189.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest
(the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0190 first, renumber this step (rename
every file and constant that carries the number, set `previous` to the step then before it, recompute the manifest, re-pin
the chain lists).

## The Owner adds a buyer with the security key alone (0191)

The eighty-first chain step, after the check deleting a public debate (0190). 0186's list of accounts that may buy while
payments are in test mode took a removal with the Owner's fresh hardware-key proof alone, also while the team tools were
locked, but refused an addition then: the door `staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)` answered
`STAFF_ALERT_UNAVAILABLE` to an addition without the independent alert, and the table's CHECK `(kind='REMOVED' OR alerted)`,
which Postgres named `preview_buyer_event_check`, refused such a row as well. The Owner decided that an addition works as a
removal does. This step drops that CHECK and restates the door with 0186's body but for the one line that refused an
addition without an alert. So:

- With the team tools unlocked, an addition is as before: the row with `alerted` true, 0085's `staff.record_mutation`
  (`PREVIEW_BUYER_ADDED`, reason `GRANT_CHANGE`) and the independent alert.
- With them locked, the API hands the door no alert (`apps/api/src/staff/preview-buyers.ts`, and `actionAuthority` in
  `apps/api/src/staff/routes.ts` lets `PREVIEW_BUYER_ADD` through as it lets `PREVIEW_BUYER_REMOVE`), and the door writes
  the row with `alerted` false, uses the proof, and writes no audit row and no alert, exactly as for a locked removal. The
  `alerted` column keeps its meaning: whether an audit row and an alert went with the change. The record of a quiet
  addition is that row alone.
- Everything else is 0186's: the Owner alone (`TEAM_GRANT`), the proof bound to the change, the account, the revision and
  the operation, the cap, the stale-revision check, the readers. An addition that does come with an alert whose operation
  was never opened is still refused (0088's guards on `staff.audit_event` and `staff.alert_outbox`). Every other Team page
  action still needs the team tools unlocked.
- The release before always sends an alert with an addition. The door accepts that as before and writes `alerted` true.

Its files: `0191_preview_buyer_add_key_only.sql`, `preview-buyer-add-key-only-forward0191.json` and
`packages/db/src/migration-forward0191.ts` (`loadForward0191`, appended last to `STEPS`, `MIGRATION_FORWARD0191_*`
refusals). Its header declares `-- n1: drained` and `-- n1: keeps-verifier`. Drained because 0186's postcondition digests
both the door and every constraint of its table, so the step declares one amendment of 0186 (`function_definition` with
`relations` and `constraints`), and the release before, at a restart on a database that holds this step, refuses an
amendment by a step it does not know (`AMENDMENT_BINDING_DRIFT`): the release that carries it is a drained upload. The
door keeps its signature, owner, grants and result, so calls the release before makes while it still runs work as before.
Keeps-verifier because it adds no billing relation or billing function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. No `replayVerifierSql`: its check
is its postcondition digest (the door's owner, definer flag, settings, volatility, body and ACL, and the table's whole list
of constraints, which pins that the dropped CHECK stays gone). `DROP CONSTRAINT` takes ACCESS EXCLUSIVE on
`staff.preview_buyer_event` until the step commits; the step is short. 0186's own file keeps its old comments, as an
applied step must; this section and 0191's header say what holds now. Its tests are
`tests/integration/preview-buyers-0186.test.ts` (the door on real rows, locked and unlocked),
`tests/integration/preview-buyers-http.test.ts` (the routes) and `tests/architecture/preview-buyers-0191-contract.test.ts`
(the restated body is 0186's minus the one refusal).

Its `previous` is 0190, so its `previous.manifestSha256` is the SHA-256 of `check-deletes-public-debate-forward0190.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest
(the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0191 first, renumber this step (rename
every file and constant that carries the number, set `previous` to the step then before it, recompute the manifest, re-pin
the chain lists).

## The sign-up country, read for prices (0192)

The eighty-second chain step, after the Owner adding a buyer with the security key alone (0191). A person chooses their country at sign-up (0095's Region field, `identity.registration_region`), and a signed-in
person's prices start from that country, not from where their connection seems to come from. The API's request login may
not read the region table, which only the sign-up writes. This step adds the one question the billing routes need.

- `0192_registration_country_read.sql`, `registration-country-read-forward0192.json`,
  `packages/db/src/migration-forward0192.ts` (`loadForward0192`, appended last to `STEPS`, `MIGRATION_FORWARD0192_*`
  refusals): `identity.read_registration_country(uuid)`, a STABLE definer with the owner and search path of
  `identity.read_age_check_outcome(uuid)`, another reader of one account's own record (the step refuses to apply,
  `REGISTRATION_COUNTRY_READ_OWNER_UNABLE`, where that owner could not read `identity.registration_region` or
  `identity."user"`, or ask `identity.request_owner_matches`). It takes an account's owner reference and returns the
  two-letter country the account chose, or null when it chose none (an account made before the Region field).
- What it returns: the country code only, never the US state. Prices are set per country, so the state is not the API's
  to learn here.
- Who may learn it: the connection must be the account's own (`identity.request_owner_matches`: a request login inside
  that account's own request, or a system login); otherwise it raises `42501` `REQUEST_OWNER_MISMATCH`, the same for every
  account, so another account's request, a request with no session and a revoked or expired session learn nothing. EXECUTE
  is the API's billing role's alone (`debateai_billing_runtime`), and no right on the table itself is granted.
  `PostgresRegistrationCountryReader` (`packages/db/src/registration-country.ts`) asks it on the request login inside the
  account's own request. The census of what the request logins may call names it among those that ask the connection
  (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on real rows, on the dev and the
  production logins, is `tests/integration/registration-country-0192.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It
amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it. The release before never calls it, so the step can
stay applied if the site goes back to that release.

Its `previous` is 0191, so its `previous.manifestSha256` is the SHA-256 of `preview-buyer-add-key-only-forward0191.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0192 first, renumber this
step (rename every file and constant that carries the number, set `previous` to the step then before it, recompute the
manifest, re-pin the chain lists).

## A Google sign-in connects to its account by itself (0193)

The eighty-third chain step, after the sign-up country read for prices (0192). A person who made their account with an
e-mail address and a password, and later pressed "Continue with Google" with the same address, got the sign-up form: the
account had no Google link, so the return answered `signup_required`, and the form then refused because the address was
taken. The owner ruled on 2026-11-26 that Google connects by itself. This step adds the return that does it.

- `0193_google_return_connects_account.sql`, `google-return-connects-account-forward0193.json`,
  `packages/db/src/migration-forward0193.ts` (`loadForward0193`, appended last to `STEPS`, `MIGRATION_FORWARD0193_*`
  refusals): `identity.finish_social_callback_v3(jsonb,jsonb)`, which is 0178's `identity.finish_social_callback_v2` with
  one more arm, a definer with the same owner and search path. 0178's function is sealed (its postcondition digest; the
  N-1 rule refuses replacing an earlier function), so this is a new function beside it.
- The arm. On a `LOGIN` flow through Google whose subject no account has, when the API passes `assertedEmailIndex` (it
  does only for an address Google itself answers for: a verified `gmail.com` address or a verified address of a Google
  Workspace domain, `google-authoritative` in `apps/api/src/social-providers/oidc.ts`) and an active account signs in
  with that address, the function makes that account's row in `identity.social_identity` and goes on into the linked
  sign-in: the answer is `mfa_required`, and the second step (authenticator code, passkey or saved code) is still asked.
  Google alone never opens an account. The connection writes what `LINK` writes: the row, the `METHOD_CHANGED` notice to
  the account's verified addresses, and the `identity.social.LINK` audit event.
- What is not connected, each answering `signup_required` exactly as v2: an account that is not active or is held; a
  staff account (`staff.consumer_security_affiliated`: those never sign in through a provider); an account that already
  has any Google link, live or removed (a removed link stays removed, and a second Google subject is never added beside
  a first); an account with no second step (`identity.login_method_current_internal`); an account 0107's known-password
  recovery still serves (`identity.mfa_recovery_eligible`: any provider row, even a removed one, closes that recovery for
  good, and this link is made before the second step is passed, so a person who lost their authenticator must not lose
  that way back by pressing the Google button; the step refuses to apply, `GOOGLE_RETURN_CONNECTS_ACCOUNT_OWNER_UNABLE`,
  where the function's owner could not ask it); another provider; an address the provider does not itself answer for.
  A subject another account took in the same moment refuses the return (`SOCIAL_FLOW_INVALID`). `LINK` and `PROVIDER_STEP_UP`, which name their account by a session, are
  unchanged.
- Locks. The account is found by its address before any lock, then locked with the flow's and the subject's accounts in
  the one order `identity.lock_security_subjects` gives every caller, and every condition is asked again under
  `identity.lock_account_t9_internal`.
- Who may learn what. Whoever reaches the arm has shown Google's proof for the address, in the browser that began the
  flow, in a flow this caller claimed, so the answer tells them nothing about an address they do not hold. NV-13's rule
  for a typed address (0178) is untouched: a typed address never reaches this arm.
- EXECUTE is the API's authorization role's alone (`debateai_authorization_runtime`), as the function it supersedes:
  `PostgresSocialIdentityRepository.callback` (`packages/db/src/social-identity.ts`) calls it. The census of what the
  request logins may call names it (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on
  real rows, through the API's own services and a signed provider answer, is in
  `tests/integration/social-auth-journey.test.ts` ("a Google sign-in for the address an account already signs in with").

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function the owner of the
function it supersedes. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest
(the function's owner, definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The release before keeps calling `identity.finish_social_callback_v2`, unchanged: beside this step it answers
`signup_required` for such a sign-in, as it did. A link this step made is an ordinary link, which the release before
signs in with like any other. The step can stay if the site goes back to that release.

Its `previous` is 0192, so its `previous.manifestSha256` is the SHA-256 of `registration-country-read-forward0192.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0193 first, renumber this
step (rename every file and constant that carries the number, set `previous` to the step then before it, recompute the
manifest, re-pin the chain lists).

## Upvotes on public debates (0194)

The eighty-fourth chain step, after a Google sign-in connecting to its account by itself (0193). A signed-in account
can upvote a debate that is public now, once; pressing again takes the vote back. Each row of the public list shows how
many accounts upvoted its debate. Nobody is shown who voted: no function of this step returns another account's vote.

- `0194_public_debate_upvotes.sql`, `public-debate-upvotes-forward0194.json`,
  `packages/db/src/migration-forward0194.ts` (`loadForward0194`, appended last to `STEPS`, `MIGRATION_FORWARD0194_*`
  refusals).
- The table `identity.public_debate_upvote`, one row per page and account: `publication_ref` (the page, a key to
  `serve.publication_snapshot`), `owner_ref` (the account, a key to `identity."user"`) and `created_at`. The primary key
  `(publication_ref, owner_ref)` is the one-vote rule. There is no counter and no log: the count is counted when it is
  read, and taking a vote back deletes its row. The account key is `ON DELETE CASCADE`: the votes go when 0110's
  `identity.finalize_account_erasure` deletes the account row, at the end of the closure grace period, and they count
  until then. The page key has no delete rule, because a snapshot row is never deleted. An index on
  `(owner_ref, created_at)` serves the cascade and the export. The table has 0056's truncate guard, no row security and no
  right for any role: every access goes through the six functions below. The table and the functions are owned by 0115's
  export owner (the owner of `identity.read_data_export_snapshot(uuid,uuid)`), and the step refuses to apply,
  `PUBLIC_DEBATE_UPVOTES_OWNER_UNABLE`, where that owner could not ask what the functions ask.
- Three functions for the API's request login, EXECUTE for `debateai_billing_runtime` alone (the API's own role, never the
  runtime role the runner and the scheduler share). Each takes the account's owner reference, asks
  `identity.request_owner_matches` and raises `42501` `REQUEST_OWNER_MISMATCH` unless the connection is the account's own
  (a request login inside that account's own request, or a system login). A null argument raises `22023`
  `PUBLIC_DEBATE_UPVOTE_INVALID`.
  - `identity.cast_public_debate_upvote(uuid,uuid)` answers `{outcome, upvotes}`: `CAST` or `ALREADY` with the page's
    count, or `NOT_PUBLIC` with a null count when the page is not public now. "Public now" is the list's rule,
    `core.run_is_published` of the page's debate and the page: the debate's latest visibility event is `PUBLISHED` under
    this very link and no review holds it. An unknown link, a debate made private again and a held page all answer
    `NOT_PUBLIC`. An account that is not `active` is refused with `22023` `PUBLIC_DEBATE_UPVOTE_ACCOUNT_INVALID`.
  - `identity.withdraw_public_debate_upvote(uuid,uuid)` answers `{outcome, upvotes}`: `WITHDRAWN` or `NONE`. It works
    whatever the page's state, because it asks nothing of the page before it deletes: a person may always take their own
    vote back. The count is null when the page is not public now.
  - `identity.read_own_public_debate_upvotes(uuid,uuid[])` answers which of at most 100 asked pages the account upvoted,
    sorted, and an empty array when none; more than 100 is `PUBLIC_DEBATE_UPVOTE_INVALID`. It does not ask whether a page
    is public.

  Cast and withdraw answer the fresh count themselves, because the count's reader is the marker's and a request login may
  not call it.
- Two functions for the cross-account marker, EXECUTE for `debateai_rls_all_accounts` alone (the API's system login outside
  any request, as 0190 gave the marker its two). Neither takes an owner.
  - `identity.read_public_debate_upvote_counts(uuid[])` answers `[{publication_ref, upvotes}]` for at most 100 asked
    pages: one entry per page that is public now (`core.run_is_published`), 0 when it has no votes, and no entry for any
    other page; a null list or more than 100 is `22023` `PUBLIC_DEBATE_UPVOTE_INVALID`. The answer is the same for every
    caller and names no account. The public list reads it.
  - `identity.delete_gone_public_debate_upvotes(integer)` is the sweep. It deletes the votes of a page that is no longer
    its debate's current publication (`core.publication_is_current`), in batches of at most 1000, and returns how many it
    deleted; a return equal to the limit means more may remain, and a limit that is null or outside 1 to 1000 is `22023`
    `PUBLIC_DEBATE_UPVOTE_INVALID`. Such a page never comes back: the owner's unpublish, the end-of-debate check's
    takedown (0190) and an account closing each write a `PRIVATE` event under the page's link, and every publish makes a
    new link. A page under a staff hold (`identity.public_review_held`) is still current, because a hold writes no
    visibility event: it is never swept, and its votes count again when the hold is lifted. A page that is held and
    then made private is swept. A vote another transaction holds is skipped and left for the next pass.
- The export reader `identity.read_data_export_public_debate_upvotes(uuid,uuid)`, EXECUTE for
  `debateai_data_export_worker` alone, behind 0128's lease gate (`identity.data_export_lease_user`): every vote of the
  leased export's account as `[{publication_ref, created_at}]`, oldest first, whatever its page's state.
- `debateai_erasure_runtime` gains nothing: the API counts at its start what that login may run, so one more function
  there would stop the release before from starting.
- Where it is tested: `tests/architecture/public-debate-upvotes-0194-contract.test.ts` (the text of the step, with no
  database) and `tests/integration/public-debate-upvotes-0194.test.ts` (real rows on the dev and the production logins).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and six new functions the release before
never reads or calls, no earlier table, function, trigger or grant changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the table and the six functions their
owner. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the table and the
six functions, each whole: the table's owner, ACL, columns, constraints, indexes and triggers, and each function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never reads the table and
never calls a function of this step, so the step can stay applied if the site goes back to that release.

Its `previous` is 0193, so its `previous.manifestSha256` is the SHA-256 of
`google-return-connects-account-forward0193.json`. Until the step is applied anywhere its SQL may still change; after an
SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with this step's manifest). If
`origin/dev` takes 0194 first, renumber this step (rename every file and constant that carries the number, set
`previous` to the step then before it, recompute the manifest, re-pin the chain lists).

## Where each report on a public debate stands (0195)

The eighty-fifth chain step, after upvotes on public debates (0194). On a public debate "Write my report" writes the
report on the public page (0147's `identity.public_report`), by the debate's owner or by anyone else, and the owner's map
and report page watch the owner's investigation read (`GET /v1/runs/{id}/investigation`). That read could learn only the
reports the page shows (0151's `identity.read_public_debate_reports`) and whether one is being written (0147's
`identity.read_public_dig_parent`): not a report that failed, nor one the page's check kept off the page, nor when a report
was asked for. So the owner's pages could not say "This report could not be written" with "Write it again", and their
"Started …" line said when the page was opened. This step adds the one read the owner's investigation read needs.

- `0195_public_report_states.sql`, `public-report-states-forward0195.json`, `packages/db/src/migration-forward0195.ts`
  (`loadForward0195`, appended last to `STEPS`, `MIGRATION_FORWARD0195_*` refusals): `identity.read_public_report_states(uuid,uuid)`,
  a STABLE definer owned by 0115's export owner (the owner of 0147's report tables and of `identity.request_owner_matches`; the
  step refuses to apply, `PUBLIC_REPORT_STATES_OWNER_UNABLE`, where that owner could not read the five tables or ask the six
  questions it asks). It takes an account and a publication and returns one entry per report version, oldest first:
  `{report_version, state, requested_at, recorded_at, own}`. `state` is `NOT_STARTED` (opened, its copy never sealed: the press
  answered `NO_CARRIER`), `WRITING` (0147's rule: no outcome, copy sealed, carrier alive), `FAILED` (the runner recorded FAILED, or
  the carrier went before it was written), `CHECKING` (written, the page's check has not decided), `ON_PAGE`, `KEPT_OFF` (0147's
  `identity.public_page_skip`: the check refused it, could not run for a day, or its copy could not be opened) or `TAKEN_OFF` (0150's
  `identity.public_review_report_off`). `own` says whether the asking account wrote it; no other account is named and no content
  leaves the function.
- Who may learn it: the connection must be the asking account's (`identity.request_owner_matches`), the debate public now
  (`core.run_is_published` under this very link), and the account the debate's owner by 0131's rule
  (`identity.page_memory_run_owned`) or the author of a dig on it (0137's `identity.public_contribution`); otherwise it returns
  null. EXECUTE is the API's billing role's alone (`debateai_billing_runtime`): `PostgresPublicTreeRepository.readReportStates`
  (`packages/db/src/public-tree.ts`) asks it on the request login inside the owner's own request, and
  `withPublicReports` (`apps/api/src/investigation-report.ts`) turns it into the read's versions. The census of what the request
  logins may call names it among those that ask the connection (`tests/integration/security-review-hardening-database.test.ts`).
  Its behaviour on real rows, and the owner's read through the real API, is `tests/integration/public-report-states-0195.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It
amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it. The release before never calls it, so the step can
stay applied if the site goes back to that release. The contract's `InvestigationReportsSchema` names `public_debate`
(optional) in the same change.

Its `previous` is 0194, so its `previous.manifestSha256` is the SHA-256 of `public-debate-upvotes-forward0194.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). If `origin/dev` takes 0195 first, renumber this
step (rename every file and constant that carries the number, set `previous` to the step then before it, recompute the
manifest, re-pin the chain lists).

## A dig's last step gets another try (0196)

The eighty-sixth chain step, after where each report on a public debate stands (0195). A dig on a public debate ends in its write-back: its
rewrite of the path it dug, the AI check on it, the page's copy, the climb above it and the main answer. When that ended
FAILED for good on our side nothing could write it again: 0138's turn table took one turn per dig and step, the rewrite's
id was worked out from the dig and the step, and 0137's guard let a contribution's outcome change only once. This step
gives that last step numbered attempts, at most three, opened by the runner's sweep once after a new release (14 days
back) or by the Owner on the Team page.

- `0196_dig_step_attempts.sql`, `dig-step-attempts-forward0196.json`, `packages/db/src/migration-forward0196.ts`
  (`loadForward0196`, in `STEPS` after `loadForward0195`, `MIGRATION_FORWARD0196_*` refusals). If `origin/dev` takes 0196
  first, renumber this step as 0193's section says, and set `previous` to the step then before it.
- `identity.path_update_turn.attempt` (smallint, 1 to 3, default 1, so every existing turn is attempt 1) and
  `path_update_turn_once` swapped from `UNIQUE (run_id, climb_step)` to `UNIQUE (run_id, climb_step, attempt)`. A later
  attempt's turn is taken at the end of the path's line by `identity.take_public_path_turn_attempt` (0150's rule, for an
  attempt whose row is there), so its text carries its own date; the earlier attempt's FAILED row stays as history.
- `identity.dig_attempt` (one row per attempt 2 or 3 of a public dig: CONTRIBUTION or CLIMB, SWEEP with its release or
  STAFF with its operation and the Owner, the writer and checker the Owner chose, the transaction that opened it) and
  `identity.dig_attempt_end` (when a CLIMB attempt ended, and how). Both append-only (0056's truncate guard and a
  statement trigger refusing UPDATE), no right for any role; they go with the contribution (`ON DELETE CASCADE` to
  `identity.public_contribution`) and with the account.
- Restated in place, each keeping its signature, owner and grants, so a dig with one attempt reads as before:
  0137's `identity.guard_public_debate_record()` (UNAVAILABLE back to unsettled only in the transaction that opened a
  CONTRIBUTION attempt for that dig; it still reads no setting, 0171's F4a), 0138's `identity.path_line_entries(uuid,text)`
  (a public dig's turn a later attempt superseded holds nothing), 0147's `identity.read_public_checks_passed(integer)` (the
  newest step-0 row only, the give-up counted from the newest attempt) and 0149's `identity.debate_nothing_runs(uuid)` (a
  dig settled UNAVAILABLE in the last 14 days with an attempt left keeps its passages).
- The runner's functions, EXECUTE for `debateai_rls_all_accounts` alone (the runner's sweeps are cross-account, as 0171's
  F5 moved 0147's): `identity.take_public_path_turn_attempt`, `identity.open_dig_attempt`, `identity.read_dig_attempts`,
  `identity.record_dig_attempt_end`, `identity.read_dig_attempt_candidates`, `identity.read_open_climb_attempts`.
  `identity.read_dig_attempts` is the API's billing role's too, for the digger's own line: on a request login it answers only the
  account's own dig (0171's `identity.request_owner_matches`), and nothing for anyone else's.
- The Owner's two doors, owned by `debateai_staff_security_owner` and EXECUTE for `debateai_billing_runtime`, as 0186's and
  0188's: `staff.read_failed_dig_steps(jsonb,text,integer,integer)` (codes, ids, models, times and what was charged, never
  the person's words, through `identity.failed_dig_steps`) and `staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)`
  (through `identity.open_dig_attempt`; with the team tools unlocked, the existing audit event of a change under TEAM_GRANT,
  GRANT with SECURITY_RESPONSE and the reference `dig-retry:<attempt>`, as 0188's decisions). Each asks TEAM_GRANT before and
  after. The staff owner may call those two identity functions and nothing else of this step.
- Where it is tested: `tests/integration/dig-step-attempts-0196.test.ts` (the attempt rules on real rows) and
  `tests/integration/public-tree-flow.test.ts` (the two live digs' shapes finished by a new attempt).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it swaps a UNIQUE constraint and adds a column on an
existing table and restates four earlier functions, which an expand step may not do, and it adds no billing relation or
function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It declares five amendments
(0137, 0138, 0139, 0147 and 0149, whose digests pin what it changes) and has no `replayVerifierSql`: its check is its
postcondition digest (the two tables, the turn table's two constraints and the thirteen functions it creates or restates,
each whole), which every later `migrate()` compares. One statement carries a `-- n1: reviewed <reason>` line: the owners of
the two doors.

The upload is drained, as 0123's and 0149's were: the runner and the API stopped, no debate waiting or running and no
sweep mid-pass, then the step, then the new release. The release before never reads the attempt column or the two tables;
a dig with one attempt reads the same through every restated function, so the step can stay applied if the site goes back.

Its `previous` is 0195, so its `previous.manifestSha256` is the SHA-256 of `public-report-states-forward0195.json`. Until
the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest), and then 0197's `previous.manifestSha256`, which names this manifest.

## A private dig's rewrite gets another try (0197)

The eighty-seventh chain step, after a dig's last step getting another try (0196). A dig on a person's own (private) debate ends in
its rewrite of the path it dug (0134's `identity.path_rewrite`, on the dig's turn in the path's line). When that rewrite ended
FAILED for good on our side nothing could write it again: 0134's turn table took one turn per dig, its rewrite table one row per
dig, and the rewrite's id was worked out from the dig alone. This step gives it the same three attempts 0196 gave a public dig,
counted and opened by 0196's rows: by the runner's sweep once after a new release (14 days back) or by the Owner on the Team page.

- `0197_private_dig_rewrite_attempts.sql`, `private-dig-rewrite-attempts-forward0197.json`,
  `packages/db/src/migration-forward0197.ts` (`loadForward0197`, appended last to `STEPS`, `MIGRATION_FORWARD0197_*` refusals).
  The report by email (0198) follows it, and its `previous` names this step.
- `identity.path_rewrite_turn.attempt` and `identity.path_rewrite.attempt` (smallint, 1 to 3, default 1, so every existing turn and
  row is attempt 1); the turn table's primary key swapped from `(run_id)` to `(run_id, attempt)`, the rewrite table's
  `path_rewrite_one_per_dig` (`UNIQUE (run_id)`) for `path_rewrite_one_per_attempt` (`UNIQUE (run_id, attempt)`). A later
  attempt's turn is taken at the end of the path's line by `identity.take_path_rewrite_turn_attempt` and its row written by
  `identity.record_path_rewrite_attempt` (0169's in-line writer's rules, for that attempt); the earlier attempt's FAILED row stays.
- `identity.dig_attempt` widened: step `REWRITE` is a private dig's rewrite. Its reference to the contribution is replaced by two
  on generated columns, each a copy of `dig_run_id` for its kind and null otherwise: `contribution_run_id` to
  `identity.public_contribution`, and `(rewrite_run_id, rewrite_first_attempt)` to the private dig's first turn, both
  `ON DELETE CASCADE`, so an attempt still goes with its dig, and with the account. A REWRITE attempt ends with its own turn's row.
- Restated in place, each keeping its signature, owner and grants, so a dig with one attempt reads as before: 0134's
  `identity.read_path_rewrite_turn`, `identity.path_rewrite_entry_json` and `identity.path_rewrites_json` (the newest attempt is the
  dig's rewrite), 0135's `identity.read_unwritten_path_rewrites` (the newest turn without its row, or an opened attempt with no turn
  yet), the line rule and the passage rule as 0196 restated them, 0196's `staff.read_failed_dig_steps` and `staff.open_dig_retry`
  (the private list and a REWRITE retry) and 0196's `identity.read_data_export_dig_attempts`.
- New: `identity.open_private_dig_attempt` and `identity.read_private_dig_attempt_candidates` (the runner's, on
  `debateai_rls_all_accounts`; the opener also the staff owner's) and `identity.failed_private_dig_steps` (the staff owner's).
- Where it is tested: `tests/integration/private-dig-rewrite-attempts-0197.test.ts` (the private dig's live shapes finished by a new
  attempt, the rules, the export and the erasure).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it swaps a primary key and a UNIQUE constraint and adds columns on
existing tables and restates earlier functions, which an expand step may not do, and it adds no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It declares six amendments (0134, 0135, 0138, 0139,
0149 and 0196) and has no `replayVerifierSql`: its check is its postcondition digest (the three tables and the fourteen functions it
creates or restates, each whole). One statement carries a `-- n1: reviewed <reason>` line: the new functions' grants.

The upload is 0196's, in the same stop and right after it: the runner and the API stopped, no debate waiting or running and no
sweep mid-pass, then 0196, then this step, then the new release. It adds one thing to 0196's order: no private dig's rewrite may be
writing either, which "no debate waiting or running" already covers. A dig with one attempt reads the same through every restated
function, so the step can stay applied if the site goes back.

Its `previous` is 0196, so its `previous.manifestSha256` is the SHA-256 of `dig-step-attempts-forward0196.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest, and then 0198's
`previous.manifestSha256`, which names this manifest.

## The report by email (0198)

The eighty-eighth chain step, after a private dig's rewrite getting another try (0197). Where a person presses "Write it" for their report they may
tick "Email me the report as a PDF when it is ready"; the tick is kept with the report version the press started or
joined, and when that version is ready the API mails the report once to the account's own sign-in address.

- `0198_report_mail_wish.sql`, `report-mail-wish-forward0198.json`, `packages/db/src/migration-forward0198.ts`
  (`loadForward0198`, appended last to `STEPS`, `MIGRATION_FORWARD0198_*` refusals): `identity.report_mail_wish`, one row per
  account per report version and only when the box was ticked (a second press that answers the same version keeps it):
  a private debate's closing (0133's `identity.investigation_closing`, ON DELETE CASCADE) or a public debate's report (0147's
  `identity.public_report`, ON DELETE CASCADE), the debate pressed, the mail language, the tries and how it ended. No
  address, no question and no report text. The account link deletes with the account (`identity."user"`, ON DELETE
  CASCADE); a settled row is deleted 30 days after it settled.
- Six functions, owned by 0115's export owner (the step refuses to apply, `REPORT_MAIL_WISH_OWNER_UNABLE`, where that owner
  could not read the tables or ask the questions they ask): `identity.wish_report_mail(uuid,uuid,uuid,integer,text)` for
  `debateai_billing_runtime` (the press of "Write my report", inside the person's own request: it asks
  `identity.request_owner_matches` and `identity.page_memory_run_owned` first); `identity.claim_report_mail_wishes(integer)`,
  `identity.read_report_mail_wish(uuid,uuid)` and `identity.complete_report_mail_wish(uuid,uuid,text)` for
  `debateai_rls_all_accounts` (the API's mail sweep on its system login: a version that will never be written settles
  NOT_WRITTEN and sends nothing, a ready one is claimed, a failed send waits 2, 4, 8 … minutes, at most 6 hours, and the
  eighth failed try ends GAVE_UP); `identity.read_data_export_report_mail_wishes(uuid,uuid)` for
  `debateai_data_export_worker` (the account's export); and `identity.report_mail_wish_state(uuid)`, which nobody may
  call: a private version is ready once written READY or READY_WITH_RESERVATION, a public one once it is on the page
  (0195's rule, asked of one report).
- The table is outside 0130's scope rule: no request role can SELECT it. The census of what the request logins may call
  names the write among those that ask the connection (`tests/integration/security-review-hardening-database.test.ts`);
  its behaviour on real rows is `tests/integration/report-mail-wish-0198.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and six new functions the release before
never reads, writes or calls, no earlier table, function or grant changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new objects their owner. The
closing `DO` block checks the contract the file claims and changes nothing. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings, volatility, body
and ACL, and the table's owner, ACL, columns, constraints, indexes and triggers), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never calls them, so the step
can stay applied if the site goes back to that release. The contract's `InvestigationCloseRequestSchema` names
`email_report` (optional) in the same change.

Its `previous` is 0197, so its `previous.manifestSha256` is the SHA-256 of `private-dig-rewrite-attempts-forward0197.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0198 first on `origin/dev`,
renumber this step as 0193's section says and set `previous` to the step then before it.

## A passkey added right after a sign-in (0199)

The eighty-ninth chain step, after the report by email (0198). An account that has only a passkey signs in on a second
device with email, password and one of its recovery codes. Adding a passkey in Settings asks the person to confirm it is
them first (a passkey, or password and authenticator code), which that device cannot do, so every later sign-in there
spent another recovery code. For 10 minutes after a completed sign-in, whichever second step it used, the session may now
add a passkey on this device without a second check, as large sites do; every address on the account gets the same "a
sign-in method was added" mail as for a passkey added in Settings.

- `0199_passkey_after_sign_in.sql`, `passkey-after-sign-in-forward0199.json`, `packages/db/src/migration-forward0199.ts`
  (`loadForward0199`, appended last to `STEPS`, `MIGRATION_FORWARD0199_*` refusals): two new definers.
  `identity.grant_passkey_after_sign_in(jsonb,jsonb)` writes the single-use ADD_PASSKEY grant into
  `identity.step_up_grant` through `identity.insert_consumer_grant_internal`, as `identity.complete_consumer_security_step_up`
  does, so the grant is bound to the session and its current token (`issuing_session_token_hash`) and
  `identity.begin_consumer_passkey_enrollment` spends it unchanged. It refuses, by the database clock, unless the session
  is live and current (`identity.assert_session_current`: an active account, not on a security hold, not in a recovery),
  no erasure is asked for the account, and the session's `last_mfa_at` is at most 10 minutes old. The grant lives 5
  minutes from when it is given, every consumer grant's lifetime, so a person who asks at minute 9 still has the full
  time to finish; it neither rotates the session nor touches `last_mfa_at`. Its audit row is
  `identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN`, apart from a confirmation's. Every refusal is
  `CONSUMER_SECURITY_INVALID`. `identity.read_consumer_auth_methods_v2(jsonb)` answers what
  `identity.read_consumer_auth_methods(jsonb)` answers, with `synced` on each method (a passkey's `backed_up`; null for an
  authenticator app); the release before keeps calling the older reader, whose answer does not change.
- Each belongs to the owner of the function it stands beside (`identity.complete_consumer_security_step_up` and
  `identity.read_consumer_auth_methods`); the step refuses to apply, `PASSKEY_AFTER_SIGN_IN_OWNER_UNABLE`, where that owner
  could not run what the function runs. EXECUTE is `debateai_authorization_runtime`'s alone, the API's authorization login,
  on the person's own request. The census of what the request logins may call names both among those gated by the
  session's token (`tests/integration/security-review-hardening-database.test.ts`); their behaviour on real rows is
  `tests/integration/passkey-after-sign-in-0199.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own.
One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new functions their owners. It
amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner,
definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never calls them, so the
step can stay applied if the site goes back to that release.

Its `previous` is 0198, so its `previous.manifestSha256` is the SHA-256 of `report-mail-wish-forward0198.json`. Until the
step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0199 first on `origin/dev`, renumber
this step as 0193's section says and set `previous` to the step then before it.

## Sign in with an emailed code (0200)

The ninetieth chain step, after a passkey added right after a sign-in (0199). After the right email and password, on a
device with no passkey for the account, the second step may be a 6-digit code emailed to the account's sign-in address:
10 minutes, only in the browser that typed the password, only after a password (never after a provider's first step).
Each sign-in finished with a code mails "a new sign-in" to every verified address. Emailed codes are on unless the
account switched them off in Settings; switching them back on needs a fresh passkey, or password and authenticator code,
confirmation. Accounts that are or were staff are never offered a code. Every new session also gets a row saying which
second step signed it in.

- `0200_emailed_sign_in_code.sql`, `emailed-sign-in-code-forward0200.json`, `packages/db/src/migration-forward0200.ts`
  (`loadForward0200`, appended last to `STEPS`, `MIGRATION_FORWARD0200_` refusals): five tables and twenty-nine definers.
  - `identity.email_code_setting` (no row means on), `identity.email_sign_in_code` (a keyed hash of each code, never the
    code; its sign-in, 10 minutes, tries and end; kept 24 hours for the daily limit), `identity.email_sign_in_mail` (the
    code's mail to the sign-in address, the code sealed under the account's key and erased once sent or useless, and the
    `NEW_SIGN_IN` notice to every verified address; leased and retried as 0188's), `identity.email_code_grant` (the
    single-use ENABLE_EMAIL_CODES permission, bound to the session and its rotated token) and
    `identity.session_sign_in_step` (first step, second step, which passkey; written only by
    `identity.record_session_sign_in_internal`, which no login may call; read by `identity.read_session_sign_in_step_internal`).
  - The limits are the database's: 5 tries per code, counted before the code is compared under the code row's lock; 3
    codes per sign-in; 60 seconds between codes; 10 codes per account in any 24 hours. A new code ends the one before.
    `identity.request_email_sign_in_code` moves the sign-in's `expires_at` to the code's end, at most 20 minutes after
    the sign-in began. `identity.complete_email_code_login` makes the session with `identity.insert_consumer_session_internal`,
    writes `EMAIL_CODE` and queues the notices. `identity.switch_off_email_codes` ends any live code.
  - New functions stand beside the earlier ones that must answer differently: `identity.read_secure_login_identity_v2`
    (`email_code` among the methods, an account with no other method admitted), `identity.create_login_challenge_v2`,
    `identity.read_consumer_auth_methods_v3` (0199's reader plus `email_codes`: on, off or not_offered), and seven
    wrappers that call the unchanged sign-in completions and then write the session's sign-in step:
    `identity.complete_totp_login_v2`, `identity.complete_recovery_login_v2`, `identity.complete_social_login_v2`,
    `identity.complete_consumer_passkey_login_v2`, `identity.complete_consumer_passkey_enrollment_v2`,
    `identity.complete_secure_totp_enrollment_v2`, `identity.complete_recovery_enrollment_v2`. The release before keeps
    calling the older functions; a session it makes has no sign-in step row.
  - The new notice kind and the new permission have tables of their own instead of a widened CHECK: a new kind on
    `identity.consumer_security_notice` or a new action on `identity.step_up_grant` would change what 0112's and 0115's
    postcondition digests recorded, which only an amendment row can carry, and a release already out refuses an
    amendment made by a step it does not know (`AMENDMENT_BINDING_DRIFT`), which would make this a stop-first upload.
- Everything belongs to the identity owner of 0099's sign-in readers and 0115's export (the owner of
  `identity.read_email_settings`); the step refuses to apply, `EMAILED_SIGN_IN_CODE_OWNER_UNABLE`, where that owner could
  not run what the functions run. EXECUTE goes to `debateai_authorization_runtime` for the sign-in, switch and
  confirmation functions, to `debateai_rls_all_accounts` for the passkey sign-in wrapper (as 0098's completion) and the
  mail worker's `identity.claim_email_sign_in_mail`, `identity.finish_email_sign_in_mail` and `identity.prune_email_sign_in`,
  and to `debateai_data_export_worker` for `identity.read_data_export_email_sign_in`. Their behaviour on real rows is
  `tests/integration/emailed-sign-in-code-0200.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new tables and functions the release before never
reads or calls, no earlier table, function, CHECK or grant changed, and no billing relation or function, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One
statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new objects their owner. It amends no
earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag,
settings, volatility, body and ACL; the tables' owner, ACL, columns, constraints, indexes and triggers), which every
later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never calls them, so the
step can stay applied if the site goes back to that release.

Its `previous` is 0199, so its `previous.manifestSha256` is the SHA-256 of `passkey-after-sign-in-forward0199.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0200 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## A new passkey waits (0201)

The ninety-first chain step, after sign in with an emailed code (0200). With 0199 and 0200 together, someone who knows the
password and can read the mailbox could sign in with an emailed code, add a passkey of their own through 0199's window, and
confirm everything with it. A passkey added through that window by a session whose sign-in was weak (an emailed code, or a
passkey that was itself still new) is now born "new": it signs in and confirms the everyday actions (PUBLISH,
DELETE_PRIVATE_DEBATE, EXPORT_DATA) at once, and anything else only once it is 7 days old. "It was me" trusts it at once,
"Remove it" removes it and ends the sessions it let in, and an emailed code may confirm the everyday actions.

- `0201_new_passkey_wait.sql`, `new-passkey-wait-forward0201.json`, `packages/db/src/migration-forward0201.ts`
  (`loadForward0201`, appended last to `STEPS`, `MIGRATION_FORWARD0201_` refusals): four tables and twenty-nine definers.
  - `identity.passkey_wait` (one row per passkey born new: the session that added it, `trusted_from` 7 days later by the
    database clock, or the moment of "It was me" with `vouched_at`; a passkey without a row was trusted from the start),
    `identity.passkey_wait_grant` (0199's grant given to a weak session, then the enrollment it began),
    `identity.passkey_trust_grant` (the single-use TRUST_PASSKEY permission for one new passkey, bound to the session and
    its rotated token as 0200's `identity.email_code_grant` is) and `identity.email_confirm_code` (a keyed hash of each
    confirmation code, never the code; the session, the everyday action, 10 minutes, 5 tries; its mail to the sign-in
    address, the code sealed under the account's key and erased once sent or useless; kept 24 hours for the daily limit).
  - The 7 days and the 10 minutes are each one function, `identity.new_passkey_wait_internal()` and
    `identity.new_passkey_vouch_window_internal()`; the everyday actions are `identity.everyday_action_internal(text)`.
    A session's sign-in is strong (`identity.session_sign_in_strong_internal`) when 0200's recorded second step was an
    authenticator code, a recovery code, a method set up in the same step, or a passkey already trusted when it signed in;
    a session with no recorded step is strong unless one of the account's passkeys was new when it was made.
  - Born new: `identity.grant_passkey_after_sign_in_v2` gives 0199's grant and, in a weak session, writes it down;
    `identity.begin_consumer_passkey_enrollment_v2` carries that mark to the enrollment the grant begins;
    `identity.complete_consumer_passkey_enrollment_v3` writes the passkey's `identity.passkey_wait` row. The API cannot say
    "trusted": the database decides from the session's recorded sign-in.
  - Confirmations: `identity.begin_consumer_security_step_up_v2` and `identity.complete_consumer_security_step_up_v2` take
    every action (the consumer ones, 0200's ENABLE_EMAIL_CODES, TRUST_PASSKEY). A new passkey proven for a serious action
    is refused `CONSUMER_SECURITY_PASSKEY_WAITING`, its detail the time it becomes trusted; for an everyday one it is granted
    without moving `identity.session.last_mfa_at`, so 0199's window never reopens. `identity.complete_social_step_up_v2`
    does the same for the provider confirmation, and `identity.rotate_passkey_trust_step_up` gives TRUST_PASSKEY to
    password and authenticator code.
  - "It was me" is `identity.trust_new_passkey` (a TRUST_PASSKEY grant, or no further check from a session whose sign-in
    was strong and at most 10 minutes old, measured from the sign-in); "Remove it" is `identity.remove_new_passkey` (a
    REMOVE_AUTH_METHOD grant, or no further check from a strong session), which also ends the sessions signed in with the
    passkey and the session that added it, as `identity.remove_consumer_auth_method_v2` now does for a passkey still new.
  - `identity.read_consumer_auth_methods_v4` adds `trusted_from`, `email_code` among the confirmation methods and
    `new_passkey_actions`; `identity.read_new_passkeys` is the light reader a page may call on every load (no lock).
  - The emailed confirmation code: `identity.read_email_confirm_code`, `identity.request_email_confirm_code` (60 seconds
    between codes, 10 per account in 24 hours, apart from the sign-in codes' ten) and `identity.complete_email_confirm_code`
    (the try counted before the comparison, the grant bound to the session and its current token, no rotation, no move of
    `last_mfa_at`). Its mail rides 0200's worker through `identity.claim_email_sign_in_mail_v2`,
    `identity.finish_email_sign_in_mail_v2` and `identity.prune_email_sign_in_v2`, which call 0200's functions first.
  - The release before keeps calling 0199's and 0200's functions and the older ones beside them, whose answers do not change.
- Everything belongs to the identity owner of 0200's objects (the owner of `identity.read_email_settings`); the step refuses
  to apply, `NEW_PASSKEY_WAIT_OWNER_UNABLE`, where that owner could not run what the functions run. EXECUTE goes to
  `debateai_authorization_runtime` for the fifteen request functions, to `debateai_rls_all_accounts` for the mail worker's
  three, and to `debateai_data_export_worker` for `identity.read_data_export_new_passkeys`. Their behaviour on real rows is
  `tests/integration/new-passkey-wait-0201.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new tables and functions the release before never reads or
calls, no earlier table, function, CHECK or grant changed, and no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new objects their owner. It amends no earlier
step and has no `replayVerifierSql`: its check is its postcondition digest, which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never calls them, so the
step can stay applied if the site goes back to that release.

Its `previous` is 0200, so its `previous.manifestSha256` is the SHA-256 of `emailed-sign-in-code-forward0200.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest), and after an edit of 0200 recompute this
manifest's `previous.manifestSha256`. When another branch takes 0201 first on `origin/dev`, renumber this step as 0193's
section says and set `previous` to the step then before it.

## One dig per card under a public debate's main question (0202)

The ninety-second chain step, after a new passkey waits (0201). On a public debate a dig on a card under the main question
("what would change the answer", an objection, a path left out before Start) adds one new path to the page, its reference
named after the card (`added:w`, `added:o:<n>`, `added:more-<id>`). One card adds one path: while a dig on the card runs, or
while its path is on the page, nobody may start another dig on that card, and people dig the new path instead. The API's
request login cannot see another person's dig (0137's `identity.public_contribution` is no request role's to read), so this
step adds the one definer the asks route needs.

- `0202_public_card_dig.sql`, `public-card-dig-forward0202.json`, `packages/db/src/migration-forward0202.ts`
  (`loadForward0202`, appended last to `STEPS`, `MIGRATION_FORWARD0202_` refusals): one definer owned by 0115's export owner
  (the owner of 0147's `identity.join_public_tree` and of 0137's contributions; the step refuses to apply,
  `PUBLIC_CARD_DIG_OWNER_UNABLE`, where that owner could not read what the read reads or run what it runs).
  - `identity.read_public_card_state(uuid,text)`: for one publication and one card reference, `FREE`, `DIGGING` or `DUG`;
    null when the debate is not public now or the reference names no card. Only the three kinds the contract's
    `publicAddedPathRefOf` makes have a state: `added:w`, `added:o:<n>` (no leading zero) and `added:more-` with the start
    menu's item (the kernel's `MENU_PATH_REF_PATTERN`), at most 150 characters. Nothing else leaves it: no run, no account, no
    text. `DIGGING`: a dig joined on that reference under the debate itself has no decided result, its run still belongs to
    a live account (`identity.web_evidence_run_owner`), its own debate has not failed, it is not paused at the month wall and
    no review took it out. `DUG`: such a dig is allowed, no review took it out (0150's `identity.public_review_dig_out`), and
    its own rewrite of the path (its newest step-0 row, 0196) is on the page or about to be: the page's copy of that row is
    there and the page shows it (0150's `identity.public_review_row_off`, the rule the page's reader uses), or no copy is
    there yet and none was given up on (0147's `identity.public_page_skip`). A dig the check kept private, one a review took
    out, one whose debate failed, one settled UNAVAILABLE, and an allowed one whose row the page hides (a review took out an
    earlier dig, until the row is put back) or will never copy free the card; a failed dig a later release reopens (0196) is
    undecided again and holds the card again from then on.
- A card dig joins as every public dig joins: `PostgresPublicTreeRepository.join`, 0147's `identity.join_public_tree`, under
  the debate itself, on the card's reference. The asks route refuses a press while the card is not `FREE` (409, before
  anything is charged); two presses in the same instant both read `FREE` and both join, and the first allowed adds the path
  while the later one changes it through the path's line, so each person's dig reaches the page.
- EXECUTE is the API's billing role's alone (`debateai_billing_runtime`), as 0147's join and its read of a dig's parent:
  `PostgresPublicTreeRepository.readCardState` (`packages/db/src/public-tree.ts`) calls it on the request login. The census
  of what the request logins may call names it among those that hand back public state
  (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on real rows is
  `tests/integration/public-card-dig-0202.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner, definer flag, settings,
volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it. The release before never calls it, so the step can
stay applied if the site goes back to that release.

Its `previous` is 0201, so its `previous.manifestSha256` is the SHA-256 of `new-passkey-wait-forward0201.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0202 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## A session survives a change of its browser line (0203)

The ninety-third chain step, after one dig per card under a public debate's main question (0202). A browser sends a
User-Agent line with every request. At sign-in the session row keeps a keyed hash of that line
(`identity.session.binding_context->>'user_agent_hash'`), and until this step every request's session lookup also asked the
request's hash to be the same. The line changes on its own (a phone's "Desktop site" switch, a browser update), and the
person was then signed out for no reason of theirs. This step adds the two lookups the API calls from now on, each the same
as the one before it without that comparison.

- `0203_session_survives_browser_line_change.sql`, `session-survives-browser-line-change-forward0203.json`,
  `packages/db/src/migration-forward0203.ts` (`loadForward0203`, appended last to `STEPS`, `MIGRATION_FORWARD0203_`
  refusals): two definers owned by the owner of the two they supersede (one owner, which 0178 already required to be a
  superuser; the step refuses to apply, `SESSION_BROWSER_LINE_OWNER_UNABLE`, where the two older ones have different owners
  or that owner could not read, write or run what the new ones do).
  - `identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)`: `identity.authenticate_session_t9` as 0087 wrote it
    and 0099 capped it at 30 days, without `p_binding_hash` and its comparison: the session token's hash, not revoked, a CSRF
    hash set, its idle end and its absolute end (at most 30 days after it was made) still ahead, the account active and not
    held; the idle end slides forward and the last use moves, as before. Same columns back.
  - `identity.authenticate_account_erasure_status_session_v2(text,timestamptz)`:
    `identity.authenticate_account_erasure_status_session` as 0040 wrote it and 0099 capped it, without `p_binding_hash` and
    its comparison: only the session that scheduled the deletion of a suspended account, with a prepared request neither
    cancelled nor committed; it changes nothing.
- The two older functions stay exactly as they are: the release before calls them while an upload runs, and keeps
  refusing a changed line until the new release takes over. `PostgresSessionRepository.authenticateSession` and
  `authenticateAccountErasureStatusSession` (`packages/db/src/sessions.ts`) call the new ones and no longer take a binding
  hash; `SessionService.authenticate` and `authenticateErasureStatus` (`apps/api/src/sessions.ts`) no longer derive one.
- Unchanged: the session row still keeps its hash (sign-in and the step-up rotation write it, as 0098 and 0099 require),
  and the short sign-in and confirmation steps that tie two requests of one ceremony to the same browser line still compare
  it on their own rows (login challenge, emailed code, passkey, authenticator and step-up challenges).
- EXECUTE is the API's authorization login's alone (`debateai_authorization_runtime`), the only login 0040 granted the two
  older ones to; every other login is refused them. The census of what the request logins may call names them among those
  gated by a secret they are handed (the session token's hash; `tests/integration/security-review-hardening-database.test.ts`).
  Their behaviour on real rows, and the proof that each is its older twin without the comparison, is
  `tests/integration/session-browser-line-0203.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new functions their owner. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (each function's owner, definer flag, settings,
volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the new functions never runs on a database without them. The release before never calls them, so the
step can stay applied if the site goes back to that release.

Its `previous` is 0202, so its `previous.manifestSha256` is the SHA-256 of `public-card-dig-forward0202.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0203 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## What the person's own lists need (0204)

The ninety-fourth chain step, after a session survives a change of its browser line (0203). A card in the person's own
lists ("Your debates" on the home page, "My questions") says the same totals line as its debate's page: how many AIs, AI calls,
web searches and pages read, the debate and its digs counted together. The debate's page counts them one debate at a time from
0133's `identity.read_investigation_of_run`, 0132's `identity.read_web_evidence` and the ledger read on the request login under
0130's row rule; a list asking those for every row would send hundreds of queries for one page. This step adds the one definer
that answers the same for a page of debates in one call.

- `0204_own_list_totals.sql`, `own-list-totals-forward0204.json`, `packages/db/src/migration-forward0204.ts`
  (`loadForward0204`, appended last to `STEPS`, `MIGRATION_FORWARD0204_` refusals): one definer owned by 0115's export owner
  (the owner of 0133's and 0132's tables and of 0137's contributions). The step refuses to apply, `OWN_RUN_TOTALS_OWNER_UNABLE`,
  where that owner could not run a function the read calls, or could not read, with every row, a table the read reads itself or
  through a helper that runs as its caller: `identity.investigation_member`, `identity.investigation`,
  `identity.public_contribution`, `identity.web_search`, `identity.web_reading`, `ledger.ledger_entry`, `ledger.raw_artifact`,
  `core.run`, `core.run_ownership_event`, `identity."user"` and `serve.private_run_erasure_tombstone`. "With every row": the
  table has no row security, or the owner bypasses it (a superuser or `BYPASSRLS`), or owns the table and row security is not
  forced on its owner.
  - `identity.read_own_run_totals(uuid,uuid[])`: for one owner and the first 256 runs named (an array of any shape is read flat,
    in order), each run that is that owner's (0131's `identity.page_memory_run_owned`: the run's newest ownership event names
    that owner, the account is live, the debate not erased). For each: whether it was dug from another; the run it was dug
    from and its investigation's first debate, each only while that run is that owner's too, so no other account's run id is
    handed back for a row; and, for a dig, whether its first place is a path's (what its name needs off English), read from the
    dig's own member row whoever's run it was dug from. For a run that is no
    dig: every member of its investigation, read through the run's own member row of that owner, as 0133's
    `identity.read_investigation_of_run` gives them to the debate's page since 0171, so the list walks the same tree the page
    walks; and, for that run and those members, each web search's outcome and each reading's page, maker and outcome, while
    each is that owner's (0132's reader's rule since 0171); and their AI calls, each try once by its newest ledger row, counted
    by run, provider ref and recorded maker, the evaluator's own calls left out as on the page (0040's
    `evaluator.ledger_entry_is_authenticated_scope`, asked only of the evaluator provider's rows, the only ones it holds for).
    For that owner's dig on a public debate: whether that page is still
    the debate's current publication (0137's `core.current_publication_of_run`). A run that is not that owner's and one that
    does not exist are both simply absent. A connection whose request names another owner gets nothing (0171's
    `identity.request_owner_matches`). Nothing else leaves it: no text, no sealed content, no amount.
- The ledger, past its row rule. The function reads `ledger.ledger_entry` and `ledger.raw_artifact` as their owner, so 0130's
  row rule (`rls.owns_run` of each row's run, asked on the request login) is not applied for it. These checks stand in for it,
  the rule's own question (`core.run_is_owned_by`) asked with the owner named, which `identity.request_owner_matches` makes
  the request's owner: a ledger row only for a run found that owner's, asked once per run rather than once per row; a try's
  recorded reply (its maker) only when recorded under that same run or another run found that owner's, so a reply recorded
  under no run or another account's run reads as no reply, as on the page.
- EXECUTE is `debateai_runtime`'s, as 0132's and 0133's run-keyed readers: the answer list (`GET /v1/answers`) reads it on the
  request login, in one query per page of rows (`readOwnRunListFacts`, `packages/serve/src/run-totals.ts`). The census of what the request logins may call names it among
  the owner's own readers (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on real rows is
  `tests/integration/own-list-totals-0204.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no
table, no earlier function and no grant of an earlier object changed, and no billing relation or function, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner, definer flag, settings,
volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the function never runs on a database without it. The release before never calls it, so the step can
stay applied if the site goes back to that release.

Its `previous` is 0203, so its `previous.manifestSha256` is the SHA-256 of
`session-survives-browser-line-change-forward0203.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0204 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## The publication check's record holds a refusal for personal details (0205)

The ninety-fifth chain step, after what the person's own lists need (0204). The publication check's AI now judges by rules 1 and
2 of the content rule and by the check's own personal-details rule: personal details of a private person never go public. The
judge names that rule by the token `PERSONAL`; the record names it by the code 3. An UNSURE now names the rules it doubts, and a
BLOCK or an UNSURE whose every refused or doubted part was under that rule alone has the ground `PERSONAL_DATA`. 0081's
`serve.publication_check_record` and 0082's CHECKs refused such rows, so this step widens three CHECKs of that table and nothing
else.

- `0205_publication_check_personal_data.sql`, `publication-check-personal-data-forward0205.json`,
  `packages/db/src/migration-forward0205.ts` (`loadForward0205`, appended last to `STEPS`, `MIGRATION_FORWARD0205_` refusals).
  Each CHECK is dropped if it exists and added again under the same name, wider, `NOT VALID` (the rows already there meet the
  narrower rule, so nothing is scanned):
  - `publication_check_record_rules_check`: rules within {1,2,3}, on a BLOCK or an UNSURE;
  - `publication_check_record_ground_check`: `PERSONAL_DATA` beside `TERMS` and `TERMS_AND_POSSIBLY_ILLEGAL`, only on a BLOCK
    or an UNSURE whose rules are {3} (a doubt that named no rule beside the personal-details rule keeps a Terms ground);
  - `publication_check_record_distinct_check`: rule 3 at most once, as 1 and 2.
- 0081's and 0082's CHECKs on the judge's names and on the count of calls are not touched: every row still names its judge and
  counts at least one call unless the check was unavailable.
- A report's check is recorded apart, in 0149's `identity.public_report_check`, which holds no CHECK on rules or ground; it
  takes rule 3 and the new ground unchanged.
- The release before writes only rows every widened CHECK takes, and reads the table in one place: 0189's
  `identity.read_free_debate_refused_by_check`, which counts any BLOCK or UNSURE row, so a Free debate the judge kept private
  under the personal-details rule reads as kept private there too (`tests/integration/public-tree-flow.test.ts`). The runbook's
  AICHECK groups by outcome and cause only.
- The table's behaviour: `tests/integration/hs-s02-check-record-database.test.ts` (what it now takes, what each widened CHECK
  still refuses, and the record of every pair of answers the check can be given), and the paths that write it:
  `tests/integration/hs-s02-publish-database.test.ts`, `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three CHECKs replaced wider under their own names, NOT VALID,
each pair under a `-- n1: reviewed <reason>` line; no table, column, function or grant; no billing relation or function, so
its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It
amends no earlier step (0081 and 0082 are in the base recipe, which checks file digests, not these CHECKs) and has no
`replayVerifierSql`: its check is its postcondition digest (the three CHECKs' definitions and that each is not validated), which
every later `migrate()` compares.

The database step goes first: without it, the API's record of a refusal under the personal-details rule fails, the check answers
"unavailable" and nothing is published. The release before never writes such a row, so the step can stay applied if the site
goes back.

Its `previous` is 0204, so its `previous.manifestSha256` is the SHA-256 of `own-list-totals-forward0204.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of
0184's section, with this step's manifest). When another branch takes 0205 first on `origin/dev`, renumber this step as 0193's
section says and set `previous` to the step then before it.

## A refusal says why, and a public report's reservation (0206)

The ninety-sixth chain step, after the publication check's record holds a refusal for personal details (0205). What an AI check
keeps off a public page stays private, and the person was told only that it "did not pass the check". The reasons were kept as
codes, never as text, but no read handed them to the person: 0081's `serve.publication_check_record` (the publication check of a
Free debate, of a dig's contribution and of what an allowed dig changed above itself, each under the debate's or the dig's run),
0149's `identity.public_report_check` (the same check of a report on a public debate) and 0147's `identity.public_page_skip` (what
the page's sweep left off the page, and why). The runner's own check of a contribution returns a reason too (`CONTENT`,
`PERSONAL`, `OFF_TOPIC` or `UNSURE`), which was only logged. And the page's stored copy of a report keeps no reservation
(`publicReportCopyOf`, read strictly by the release before), so a public report served from it showed none, although the
report's own row records its outcome.

- `0206_refusal_reasons_and_report_reservation.sql`, `refusal-reasons-forward0206.json`,
  `packages/db/src/migration-forward0206.ts` (`loadForward0206`, appended last to `STEPS`, `MIGRATION_FORWARD0206_` refusals).
  - `identity.public_contribution_refusal`: one row per contribution the runner's check refused, its reason as a code. Insert
    only (`core.reject_mutation` on UPDATE, the truncate guard), and it goes with its contribution (`ON DELETE CASCADE`), so the
    erasure of a refused dig (0137's forget deletes its contribution) takes it. No other delete: its guard,
    `identity.guard_public_contribution_refusal()`, lets a delete through only from inside another trigger (the cascade's) and
    refuses one asked of the table itself, 55000 `PUBLIC_DEBATE_APPEND_ONLY`, whoever asks.
  - `identity.settle_public_contribution_refused(uuid,uuid,text)`: the runner's refusal. 0137's
    `identity.settle_public_contribution` with REFUSED under the check's id, and the reason kept beside it only when that settle
    is the one that records it (an ALREADY adds nothing). The cross-account marker's (`debateai_rls_all_accounts`), as 0137's settle
    since 0171.
  - `identity.read_free_debate_refusal(uuid,uuid)`: for one debate of one owner, the newest BLOCK or UNSURE record of a debate
    whose Free ask was refused: its outcome, rules and ground. It asks 0189's two questions in 0189's order
    (`identity.request_owner_matches`, then `identity.page_memory_run_owned`). Null otherwise.
  - `identity.read_own_dig_refusals(uuid,uuid)`: for one owner, their own contributions around a debate (the scope of 0137's
    `identity.read_own_public_contributions` since 0171): each one refused, with the runner's reason when the runner's check
    refused it (the contribution then names that check), else the dig's newest BLOCK or UNSURE record from before it was
    settled; and each update of an allowed one the page's check refused (a skip `REFUSED` of the climb's path or of the main
    answer it wrote), with the dig's newest BLOCK or UNSURE record from before that skip.
  - `identity.read_own_public_report_refusals(uuid,uuid)`: for one owner and one public debate, while it is public under that
    link (`core.run_is_published`, the question the page's own readers ask; a page no longer public reads as one that does not
    exist), each report they pressed for (the report's writer) that the page's check refused, with its newest BLOCK or UNSURE
    record of 0149's: the newest 100, the most the contract lists.
  - `identity.read_public_debate_report_outcomes(uuid)`: for one public debate, each report its page shows (0150's
    `identity.read_public_debate_reports`' own rows) with the outcome the runner recorded, `READY` or
    `READY_WITH_RESERVATION`: no text, no person. `debateai_runtime`'s, as that reader.
- A climb's or a main answer's record names the dig's run, not the update, so an update kept off is matched to the dig's newest
  record from at or before its skip, by time alone. Two updates of one dig refused in the same pass are each told the right
  reason only while the API's clock and the database's agree; around a release switch, when two processes may check updates of
  the same dig, one update can be told with the reason of another update of that dig. It is a reason the check really gave
  that dig, never another person's.
- Not in the person's export: a refusal's reason is a code the checks keep about what the site did with a person's text, as the
  check records it sits beside (0081's and 0149's, which no export reads either), not something the person gave. The person reads
  it on the page of the debate, the dig or the report it is about.
- Each reason goes only to its own person: the Free debate's owner, the digger, the person who pressed for the report. Another
  person's request, a request with no session, and a debate, run or report that does not exist all read alike (null for the Free
  debate's read, an empty list for the two others). The three readers are the API's billing role's alone
  (`debateai_billing_runtime`), asked on the request login inside the person's own request. The step refuses to apply,
  `REFUSAL_REASONS_OWNER_UNABLE`, where an owner could not read a table its functions read or run a function they call.
- The release before never touches the new table or functions. It keeps settling a refusal with 0137's settle, so a
  contribution it refuses has no reason, and the person is told it was kept private without one. Nothing it reads or writes
  changes, and nothing new goes into a stored copy of the page (`tests/unit/way-back-release-reads-public-copies.test.ts`).
- The census of what the request logins may call names the three readers among those that ask the connection and the
  outcomes' reader among the public ones, and the runner's settle among the marker's
  (`tests/integration/security-review-hardening-database.test.ts`). The behaviour on real rows is
  `tests/integration/refusal-reasons-0206.test.ts` and `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table, its guard and five new functions, no earlier function,
column or grant changed, and no billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement carries a
`-- n1: reviewed <reason>` line: the `DO` block that gives the new table and functions their owners. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the table's owner, ACL, columns, constraints, indexes and
triggers; each function's owner, definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so the
runner and the API that call the new functions never run on a database without them. The release before never calls them, so
the step can stay applied if the site goes back to that release.

Its `previous` is 0205, so its `previous.manifestSha256` is the SHA-256 of `publication-check-personal-data-forward0205.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0206 first on `origin/dev`, renumber this step
as 0193's section says and set `previous` to the step then before it.

## What a debate really cost in AI money (0207)

The ninety-seventh chain step, after a refusal says why, and a public report's reservation (0206). Every AI call and
web search is one row of 0066's `ledger.model_spend`: what it was charged. When a call is settled the code also knows what it
would have cost at the list price and on what basis it was charged (`SettledCharge` in `packages/budget/src/cost-envelope.ts`),
but only a log line kept that. This step keeps it beside the charge and gives the Owner two reads of the money for the "AI cost"
tab of the Team page.

- `0207_ai_cost.sql`, `ai-cost-forward0207.json`, `packages/db/src/migration-forward0207.ts` (`loadForward0207`, appended last
  to `STEPS`, `MIGRATION_FORWARD0207_` refusals).
  - `ledger.model_spend_basis`: one row per charge, written once: `spend_id` (the charge), `list_micros` (what it would have cost
    at the list price, never below what it was charged), `charge_basis` (`VENDOR_FIGURE`, `VENDOR_PRICES`, `LIST_PRICE`,
    `LIST_FALLBACK`) and `recorded_at`. Ids, amounts and one code. Append-only as the ledger: 0056's truncate guard and 0066's
    `reject_mutation` on UPDATE and DELETE. A side table, so `ledger.model_spend` gains no column, trigger, key or reference and
    every billing function stays as it is; a charge settled before the step, or by the release before, simply has no row. No
    login has any right on it, so it is outside 0130's scope rule, as 0165's `ledger.model_spend_call_waiver` and 0196's tables.
  - `ledger.record_spend_basis(uuid,bigint,text)`: the writer. true when written; false when no charge has that id or it has its
    row already (a settle that runs twice writes once); `SPEND_BASIS_INVALID` (22023) for a missing value, a negative amount, an
    unknown basis or a list price below the charge. EXECUTE is `debateai_rls_all_accounts`'s alone: 0171 moved the INSERT on
    `ledger.model_spend` to that cross-account marker, which the runner's login and the API's system login hold, so the logins
    that write a charge are the ones that write its basis.
  - `ledger.ai_cost_roots(uuid[])` and `ledger.ai_cost_trees(uuid[])`: a debate is a tree of runs, its root and every dig under
    it, linked by 0133's `identity.investigation_member.parent_run_id` and 0137's `identity.public_contribution.parent_run_id`
    (a dig someone else made on a public debate). The first climbs from each run to its root (a run with no link is its own
    root), the second walks down from each root by both links; both stop at 32 levels, the second at the first 500 runs of a
    tree. No grant: only the two reads call them.
  - `ledger.read_ai_cost_span(integer,integer)`: the last 1 to 90 UTC days and at most 1 to 50 dearest debates
    (`AI_COST_INPUT_INVALID`, 22023, otherwise): every charge of the span; the debates charged in it, each with its whole cost
    (every run of its tree, every day), their median and ninetieth percentile rounded to whole millionths, and the dearest with
    when the root was asked (`core.run.as_of`), its plan, its current public page (0137's `core.current_publication_of_run`),
    how many digs, and the list-price sums over the charges that have a basis row; the span's charges with no run, by source;
    and every charge of this UTC month and the two before it, by month and provider ref.
  - `ledger.read_ai_cost_debate(uuid)`: one debate, named by the id of its run, of one of its digs or of its public page
    (`serve.publication_snapshot`), tried in that order; SQL NULL when the id names none of them. Its runs (the root first, then
    by when each was asked, each with the run it was dug from and whether it is someone's dig on a public debate), and its charges
    added up as `groupsSql` in `packages/budget/src/cost-readout.ts` adds them up, rule for rule, and by run as well, beside the
    list-price sums and the count of `LIST_FALLBACK` charges.
  - `staff.read_ai_cost(jsonb,text,integer,integer)` and `staff.read_ai_cost_debate(jsonb,text,uuid)`: the Owner's two doors,
    0196's form: `staff.require_http_authority` for `TEAM_GRANT` before and after, owned by `debateai_staff_security_owner`
    (which alone may call the two reads), EXECUTE for `debateai_billing_runtime` alone.
  - Nothing a person or a model wrote is stored or returned: ids, codes, counts, amounts and times only.
- Its behaviour on real rows: `tests/integration/ai-cost-0207.test.ts`. The census of what the request logins may call names
  the two doors among those that ask staff authority (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and seven new functions the release before never
calls; no column, no earlier function and no grant of an earlier object changes; no billing relation or function, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no
earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the table and every function it creates,
whole), which every later `migrate()` compares.

The database step goes first: the release that writes the basis and reads the tab calls functions only this step creates. The
release before never calls them, so the step can stay applied if the site goes back.

Its `previous` is 0206, so its `previous.manifestSha256` is the SHA-256 of `refusal-reasons-forward0206.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0207 first on `origin/dev`, renumber this
step as 0193's section says and set `previous` to the step then before it.

## Remember this device (0208)

The ninety-eighth chain step, after what a debate really cost in AI money (0207). After the right email and password and a second
step (an authenticator code or an emailed code), the person may tick "Remember this device for 30 days". That browser then
keeps a random device token in its own cookie (`__Host-debateai-device`: HttpOnly, Secure, SameSite=Strict, 30 days), and on
it, for 30 days, the right password alone finishes the sign-in. Everywhere else the second step is asked as before. The
database keeps only the token's keyed hash.

- `0208_remembered_device.sql`, `remembered-device-forward0208.json`, `packages/db/src/migration-forward0208.ts`
  (`loadForward0208`, appended last to `STEPS`, `MIGRATION_FORWARD0208_` refusals): two tables and seven definers, all owned by
  the owner of 0200's `identity.complete_email_code_login` (the identity owner of 0099's sign-in readers and 0115's export).
  The step refuses to apply, `REMEMBERED_DEVICE_OWNER_UNABLE`, where that owner could not run a function the definers call or
  read a table they read.
  - `identity.remembered_device`: one row per remembered browser: the token's keyed hash (`hashToken("remembered-device")`),
    the account, what it was remembered under (the password hash, the sign-in address ciphertext, for `TOTP` the
    authenticator, and 0100's recovery epoch and 0085's hold epoch), the second step it was remembered with (`TOTP` or
    `EMAIL_CODE`), when it was remembered, its end (at most 30 days later, a CHECK) and its last use.
  - `identity.remembered_device_session`: one row per session a remembered device made, which device made it. A forgotten, replaced or ended row is deleted;
    the audit log keeps the history (`identity.consumer_security.DEVICE_REMEMBERED`, `DEVICES_FORGOTTEN`, and
    `identity.session.created` with the reason `REMEMBERED_DEVICE`).
  - `identity.remember_device(jsonb,jsonb)`: right after a sign-in, for the session by its id and token hash: only a current
    session made in the 5 minutes before, signed in by a password and an authenticator or emailed code (0200's
    `identity.session_sign_in_step`), of an account that may have one (`identity.remembered_device_ready_internal`: active, a
    password, not held, not in a recovery, no deletion asked and not cancelled, never staff), never by a session a remembered
    device made (so a device cannot renew itself). The browser's earlier token of the same account is replaced, ended rows
    leave, and at most 10 rows per account are kept (the oldest leave first).
  - `identity.complete_remembered_device_login(jsonb,jsonb)`: the password sign-in (0099's login challenge) a remembered
    browser finishes, locked as 0200's `identity.lock_email_code_challenge_internal` locks one
    (`identity.lock_remembered_device_challenge_internal`). The row must be this account's and not ended, and everything it
    was remembered under must still hold: the same password, the same sign-in address, no recovery started and no hold since,
    no authenticator of the account revoked since, for `TOTP` the same authenticator still active, and for `EMAIL_CODE`
    emailed codes still on. A session made so had no second step today, so it is never a strong one: its sign-in step is
    written `PASSWORD` and `EMAIL_CODE` (0201's weak step: a passkey it adds waits 7 days, and it cannot vouch for or remove a
    waiting one), its `last_mfa_at` is moved back past 0199's 10-minute window (no passkey without a confirmation), and
    `identity.remembered_device_session` says which device made it. No "new sign-in" mail is sent.
  - `identity.forget_remembered_devices(jsonb,jsonb)`: the signed-in session forgets every remembered device of its account,
    from Settings (`FORGOTTEN`) or before "Sign out everywhere" revokes every session (`SIGNED_OUT_EVERYWHERE`).
  - `identity.read_remembered_devices(jsonb)`: the signed-in session's count of rows not yet ended.
  - `identity.read_data_export_remembered_devices(uuid,uuid)`: the export worker's reader, into `security.json`: each row's
    id, second step, start, end, last use and the sessions it made; never the token's hash.
- EXECUTE on the first four is `debateai_authorization_runtime`'s (the API's authorization login, as 0200's sign-in steps),
  and on the export reader `debateai_data_export_worker`'s. The two internals are granted to no login. Its behaviour on real
  rows is `tests/integration/remembered-device-0208.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new tables and seven new functions the release before
never calls, no earlier table, function or grant changed, and no billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement carries a
`-- n1: reviewed <reason>` line: the `DO` block that gives the new tables and functions their owner. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings,
volatility, body and ACL; the tables' owner, ACL, columns, constraints, indexes and triggers), which every later `migrate()`
compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so
the API that calls the functions never runs on a database without them. The release before never calls them, so the step
can stay applied if the site goes back to that release; a device cookie it never reads is harmless there.

Its `previous` is 0207, so its `previous.manifestSha256` is the SHA-256 of `ai-cost-forward0207.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0208 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## A gate re-opened from the Team page (0209)

The ninety-ninth chain step, after remember this device (0208). Each spending gate is a small root-owned service on the server
that caps what one AI vendor (or the web search) may be paid; when something goes wrong it halts until root opens it again.
For a few halts where no money is in doubt the gate now lets the website open it again, and the Owner's "Gates" tab on the
Team page has a button for it (`apps/api/src/staff/gates.ts`). The button needs the Owner's fresh touch of the staff key, and
each press is written to the staff audit trail before the gate is asked. The gate itself decides whether it opens and keeps
its own record of what it did; this step is only the database's part: two functions and no table.

- `0209_gate_reopen.sql`, `gate-reopen-forward0209.json`, `packages/db/src/migration-forward0209.ts` (`loadForward0209`,
  appended last to `STEPS`, `MIGRATION_FORWARD0209_` refusals).
  - `staff.gate_reopen_body(jsonb,uuid)`: the body a re-open's proof binds, the same canonical JSON the API digests
    (`canonicalGateReopenBinding`): the action `TEAM_GRANT`, the intent `GATE_REOPEN`, the Owner's own account as the target,
    the gate, the time and reason of the halt the page showed, revision 0 and the operation. A proof for one gate or one halt
    never opens another, and no proof made for 0085's grant, 0186's buyers or 0188's decisions matches it.
  - `staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)`: the one door. The command is exactly
    `{gate, haltedAt, reason, operationId}` (`GATE_REOPEN_COMMAND_INVALID` otherwise); the Owner alone (`TEAM_GRANT` and the
    active owner designation, `STAFF_AUTHORITY_INVALID`); the team tools unlocked (`STAFF_ALERT_UNAVAILABLE` without the
    independent alert); the binding's action, target, revision, operation and body digest checked again
    (`STAFF_PROOF_INVALID`); then 0085's `staff.consume_action` uses the proof once and `staff.record_mutation` writes the
    audit row and its alert: the existing event `GRANT`, the reason `SECURITY_RESPONSE`, the reference `gate-reopen:<gate>`,
    actor and subject the Owner, as 0188's decisions and 0196's retries, so the list of staff audit events stays the one the
    release before knows. Nothing is replayed: the same proof or the same operation a second time is refused, so every press
    needs a new touch.
- Both are owned by `debateai_staff_security_owner`; EXECUTE on the door is `debateai_billing_runtime`'s alone (the API's
  request login, as 0188's door) and the body is no login's. Its behaviour on real rows: `tests/integration/gate-reopen-0209.test.ts`.
  The census of what the request logins may call names the door among those gated by the Owner's key proof
  (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls; no table,
column, earlier function or grant of an earlier object changes, and no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier
step and has no `replayVerifierSql`: its check is its postcondition digest (each function's owner, definer flag, settings,
volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending (`apply-and-plan`, above), so the
API that calls the door never runs on a database without it. The release before never calls it, so the step can stay applied
if the site goes back to that release.

Its `previous` is 0208, so its `previous.manifestSha256` is the SHA-256 of `remembered-device-forward0208.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0209 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## Indexes by debate (0210-0230)

The hundredth to the one hundred and twentieth chain steps, after a gate re-opened from the Team page (0209). Each row of these
tables belongs to one debate, one answer or one point of a debate, and the pages read them that way: a debate's progress,
its ledger entries, an answer's marks. Until these steps no index led with that column, so each such read went through the
whole table, every debate's rows, and took longer with each new debate. With them a read of one debate's rows reads that
debate's alone. Twenty-one steps, one index each:

- `0210_ledger_entry_run.sql`, `ledger-entry-run-forward0210.json` (`loadForward0210`, `MIGRATION_FORWARD0210_*`): `ledger.ledger_entry_run` on `ledger.ledger_entry (run_id, subject_item_id)`;
- `0211_run_progress_event_run.sql`, `run-progress-event-run-forward0211.json` (`loadForward0211`, `MIGRATION_FORWARD0211_*`): `core.run_progress_event_run` on `core.run_progress_event (run_id, at_seq)`;
- `0212_work_item_run.sql`, `work-item-run-forward0212.json` (`loadForward0212`, `MIGRATION_FORWARD0212_*`): `core.work_item_run` on `core.work_item (run_id)`;
- `0213_work_item_settled_artifact.sql`, `work-item-settled-artifact-forward0213.json` (`loadForward0213`, `MIGRATION_FORWARD0213_*`): `core.work_item_settled_artifact` on `core.work_item (settled_artifact_ref)`;
- `0214_answer_run.sql`, `answer-run-forward0214.json` (`loadForward0214`, `MIGRATION_FORWARD0214_*`): `serve.answer_run` on `serve.answer (run_id)`;
- `0215_answer_work_item.sql`, `answer-work-item-forward0215.json` (`loadForward0215`, `MIGRATION_FORWARD0215_*`): `serve.answer_work_item` on `serve.answer (work_item_id)`;
- `0216_abstention_answer.sql`, `abstention-answer-forward0216.json` (`loadForward0216`, `MIGRATION_FORWARD0216_*`): `serve.abstention_answer` on `serve.abstention (answer_id)`;
- `0217_condition_mark_answer.sql`, `condition-mark-answer-forward0217.json` (`loadForward0217`, `MIGRATION_FORWARD0217_*`): `serve.condition_mark_answer` on `serve.condition_mark (answer_id, answer_version)`;
- `0218_served_number_answer.sql`, `served-number-answer-forward0218.json` (`loadForward0218`, `MIGRATION_FORWARD0218_*`): `serve.served_number_answer` on `serve.served_number (answer_id)`;
- `0219_served_number_event_number.sql`, `served-number-event-number-forward0219.json` (`loadForward0219`, `MIGRATION_FORWARD0219_*`): `serve.served_number_event_number` on `serve.served_number_event (served_number_id, at_seq)`;
- `0220_reduced_judgement_node.sql`, `reduced-judgement-node-forward0220.json` (`loadForward0220`, `MIGRATION_FORWARD0220_*`): `ledger.reduced_judgement_node` on `ledger.reduced_judgement (node_id)`;
- `0221_stranger_restatement_subject.sql`, `stranger-restatement-subject-forward0221.json` (`loadForward0221`, `MIGRATION_FORWARD0221_*`): `core.stranger_restatement_subject` on `core.stranger_restatement (subject_id)`;
- `0222_node_review_run.sql`, `node-review-run-forward0222.json` (`loadForward0222`, `MIGRATION_FORWARD0222_*`): `ledger.node_review_run` on `ledger.node_review (run_id)`;
- `0223_propagation_run_run.sql`, `propagation-run-run-forward0223.json` (`loadForward0223`, `MIGRATION_FORWARD0223_*`): `ledger.propagation_run_run` on `ledger.propagation_run (run_id)`;
- `0224_value_hinge_run.sql`, `value-hinge-run-forward0224.json` (`loadForward0224`, `MIGRATION_FORWARD0224_*`): `core.value_hinge_run` on `core.value_hinge (run_id)`;
- `0225_reversal_point_hinge.sql`, `reversal-point-hinge-forward0225.json` (`loadForward0225`, `MIGRATION_FORWARD0225_*`): `core.reversal_point_hinge` on `core.reversal_point (value_hinge_id)`;
- `0226_run_row_activation_event_run.sql`, `run-row-activation-event-run-forward0226.json` (`loadForward0226`, `MIGRATION_FORWARD0226_*`): `core.run_row_activation_event_run` on `core.run_row_activation_event (run_id)`;
- `0227_memory_link_source_run.sql`, `memory-link-source-run-forward0227.json` (`loadForward0227`, `MIGRATION_FORWARD0227_*`): `memory.memory_link_source_run` on `memory.memory_link (source_run_id)`;
- `0228_memory_link_event_link.sql`, `memory-link-event-link-forward0228.json` (`loadForward0228`, `MIGRATION_FORWARD0228_*`): `memory.memory_link_event_link` on `memory.memory_link_event (memory_link_id, at_seq)`;
- `0229_candidate_record_source_run.sql`, `candidate-record-source-run-forward0229.json` (`loadForward0229`, `MIGRATION_FORWARD0229_*`): `memory.candidate_record_source_run` on `memory.candidate_record (source_run_id, at_seq)`;
- `0230_pull_record_link.sql`, `pull-record-link-forward0230.json` (`loadForward0230`, `MIGRATION_FORWARD0230_*`): `memory.pull_record_link` on `memory.pull_record (memory_link_id)`.

Which reads they serve was measured, not guessed: the statements the debate's list, its page, its live stream and the
public pages send were recorded from the database tests, and PostgreSQL was asked for each one's plan with whole-table
reads made the last choice; every table above was still read whole by a per-debate condition.
`tests/integration/debate-indexes-0210.test.ts` holds one such read per index and refuses a plan that does not use it.

Each header declares `-- n1: expand`, `-- n1: keeps-verifier` and `-- n1: outside-transaction`, and each body is ONE
`CREATE INDEX CONCURRENTLY IF NOT EXISTS <index> ON <schema>.<table> (…)`, for the reasons the recovery notice due indexes
give (0179-0181, above): without `CONCURRENTLY` an index on an existing table is refused in an expand step, and a
concurrent build cannot run inside a transaction block. `CONCURRENTLY` takes SHARE UPDATE EXCLUSIVE only, so the release
before keeps reading and writing the tables during a build, and its own reads use the indexes too. `migrate()` builds each
on its session first, then records the step in a step transaction that refuses
`MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID` unless the index is valid and on its table.

The steps share the loader of 0179 (`packages/db/src/migration-forward-concurrent-index.ts`, `loadConcurrentIndexStep`)
and are named in one file, `packages/db/src/migration-forward-debate-indexes.ts`: a step is its number and its index
(`NNNN_<index>.sql`, `lineage/<index with dashes>-forwardNNNN.json`, the version that stem and `-v1`). None has a
`replayVerifierSql`: the postcondition is the index row whole (its definition, valid, ready, not unique, its owner). Each
keeps 0130's verifier (`verify-effective-capabilities-130.sql`), so its manifest names it as both
`previous.verifierSha256` and its own. No table, column, function or grant changes, and no earlier step is amended.

Two more tables are read the same way and get no index here: `serve.synthesis_check_result` and
`serve.synthesis_check_inheritance`, by answer and version. Their step (0126) holds its tables whole in its postcondition,
their index list included, so an index added by a later step is refused `MIGRATION_FORWARD_CHAIN_POSTCONDITION_DRIFT
0126_synthesis_check.sql` unless that step declares an amendment of 0126's postconditions, which the shared loader of a
concurrent index does not carry. Both hold a few rows per answer; an index for them is its own, later step.

The release before never needs them and is not harmed by them, so the steps can stay applied if the site goes back.

**Re-sealing.** Each manifest's `previous.manifestSha256` is the SHA-256 of the manifest of the step before it (0210's is
`gate-reopen-forward0209.json`'s), so a change to one step's SQL changes its `migration.sha256`, then its manifest,
then the `previous.manifestSha256` of every step after it, in order. When another branch takes 0210 first on
`origin/dev`, renumber these steps as 0193's section says (the files, the manifests' names and versions, the loaders'
numbers) and set 0210's `previous` to the step then before it.

## A session checked without a write (0231)

The one hundred and twenty-first chain step, after the indexes by debate (0210 to 0230). Every signed-in request asks
`identity.authenticate_session_t9_v2` (0203) whose session it carries. That lookup locks the account
(`identity.lock_account_t9_internal`: a per-account advisory lock, the account's address rows, its row and its verification
tokens, all `FOR UPDATE`), locks the session row and writes the session's last use and its sliding idle end, on every
request. One page sends 10 to 15 requests at once: they waited for one another on those locks, and every read of the site
was also a write. This step adds the lookup the API calls from now on.

- `0231_session_check_without_a_write.sql`, `session-check-without-a-write-forward0231.json`,
  `packages/db/src/migration-forward0231.ts` (`loadForward0231`, appended last to `STEPS`, `MIGRATION_FORWARD0231_`
  refusals): one definer owned by the owner of v2 (a superuser, as 0178 requires; the step refuses to apply,
  `SESSION_CHECK_OWNER_UNABLE`, where that owner could not read the session, the account and its hold, or run v2).
  - `identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)`: the same arguments and the same columns back as
    v2. In one statement, without a lock, it reads what v2 checks after its locks: the session by its token's hash, not
    revoked, a CSRF hash set, its idle end and its absolute end (at most 30 days after it was made) still ahead (v2's
    `UPDATE` conditions); the account there, `active` and with its audit token; and its hold (`identity.account_security_hold`)
    not set. `identity.lock_account_t9_internal` refuses in exactly those account states and writes nothing, so a read of the
    same rows leaves nothing out. When all of it holds and the session's last use is less than a minute old by the
    database's clock, it answers from the stored row (the idle end shown capped at the absolute end, as v2's write caps it)
    and writes nothing. Otherwise it returns what v2 returns for the same arguments: v2 locks, checks again and writes.
- The minute is one constant in the function, `c_seen_within`. It trades two things: the last use a person's session list
  shows is at most a minute behind, and because the idle end slides only when the row is written, an idle session can time
  out up to a minute earlier than under v2, never later. A sign-out, a revoked session, a held, suspended or deleted account
  is refused on the very next request: those checks are made each time.
- What the quick answer skips is the locks alone. They made a request wait for a security change still being written (a
  sign-out, a hold, a deletion) and then see it; without them a request that reads before that change commits is answered as
  it would have been an instant earlier, and the next one sees it.
- `identity.authenticate_session_t9_v2` stays exactly as it is: the release before calls it while an upload runs, and v3
  calls it. `PostgresSessionRepository.authenticateSession` (`packages/db/src/sessions.ts`) calls v3. The status page's lookup
  while an account waits to be deleted, `identity.authenticate_account_erasure_status_session_v2`, already reads without a
  lock or a write, is asked only by `GET /v1/account/erasure` after the ordinary lookup refused, and is unchanged.
- EXECUTE is the API's authorization login's alone (`debateai_authorization_runtime`), as v2's; every other login is refused
  it. The census of what the request logins may call names it among those gated by a secret they are handed
  (`tests/integration/security-review-hardening-database.test.ts`). Its behaviour on real rows (the quick answer is v2's row
  with nothing written and no lock taken, an older last use written as v2 writes it, every refusal seen at once) is
  `tests/integration/session-check-0231.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no table,
no earlier function and no grant of an earlier object changed, and no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement
carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the new function its owner. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the function's owner, definer flag, settings,
volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending, so the API that calls v3 never
runs on a database without it. The release before never calls it, so the step can stay applied if the site goes back.

Its `previous` is 0230, so its `previous.manifestSha256` is the SHA-256 of `pull-record-link-forward0230.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0231 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## The list of public debates (0232)

The one hundred and twenty-second chain step, after a session checked without a write (0231). The public list
(`GET /v1/public/debates`) chose its debates with one statement (`listPublicRefs`, `packages/db/src/publication.ts`) that took
the newest visibility event of every debate ever made, private ones too, kept the PUBLISHED ones not held by moderation,
sorted and counted them all, on every visit: each visit cost more with every debate on the site. From this step the database
keeps the list, and a visit reads one page of it and one stored number.

- `0232_public_listing.sql`, `public-listing-forward0232.json`, `packages/db/src/migration-forward0232.ts`
  (`loadForward0232`, appended last to `STEPS`, `MIGRATION_FORWARD0232_` refusals). Three tables, identifiers and counts
  only (no question, pseudonym, verdict or other text), and two definers, all owned by the owner of `core.run_is_published`
  (it keeps `core.run_visibility_event`'s owner; the step refuses to apply, `PUBLIC_LISTING_OWNER_UNABLE`, where that owner
  could not read the events or the review log, or ask `identity.public_review_held`):
  - `serve.public_listing`: one row per debate whose newest visibility event is PUBLISHED: `publication_ref` (key), `run_id`
    (unique) and `listed_seq` (that event's `at_seq`, the list's order). Index `public_listing_page (listed_seq DESC,
    publication_ref)`, the list's read.
  - `serve.public_listing_count`: one row (its key is a boolean that must be true): the table's number of rows at its last
    update. `serve.public_listing_change`: +1 or -1 per row added or removed since. A single counter row that the trigger
    updated would be locked by each publish, unpublish, takedown and erasure until its commit, so one of them would wait for
    another, and could time out, where it never waited before; the trigger only appends, and the list's read folds the
    changes into the count (`FOR UPDATE SKIP LOCKED`: a read never waits for another).
  - `serve.public_listing_follow_visibility()`, after each insert into `core.run_visibility_event` (trigger
    `public_listing_follow`): the debate's row is made to match the debate's newest event (by `at_seq`, index
    `run_visibility_event_latest`), the rule the old statement applied: deleted, then listed again when that event is
    PUBLISHED. Every writer of visibility events locks the debate's `core.run` row first, so two never run side by side for
    one debate.
  - `serve.read_public_listing(integer,integer)`: the page's publication ids in the old order (`listed_seq DESC,
    publication_ref`) and the total, one row with no id when the page is empty. EXECUTE is the cross-account marker's alone
    (`debateai_rls_all_accounts`, the API's system login, site X10), as 0194's count; no role reads or writes the tables.
- No hold is stored. Whether moderation holds a publication is decided by 0150's append-only review log
  (`identity.public_review_held`: its newest HIDE or REPUBLISH). Keeping a stored flag current would need a trigger on
  `identity.public_review_event`, and 0150's postcondition digest holds its tables' triggers: the next `migrate()` would refuse
  with `POSTCONDITION_DRIFT 0150_public_review.sql`, and declaring it as an amendment would make the step drained, since a
  release that does not know the step refuses an amendment by it. So the read asks `identity.public_review_held` for each row
  it walks, newest first, and skips the held ones, so `LIMIT` and `OFFSET` count only the debates shown, as before. Each call
  is one search of 0150's key `public_review_event_once (publication_ref, revision)` from the newest revision down; a
  publication never moderated costs one search that finds nothing. The total is the stored count minus the listed
  publications held now, counted from the review log's side (only publications that ever had a HIDE or REPUBLISH are asked),
  so it grows with the number of moderated publications, never with the number of debates.
- The trigger function cannot fail the transaction it runs in, whatever the rows hold: every insert has its values, a key
  conflict does nothing, the change rows are +1 or -1 and the tables have no other constraint, no foreign key and no lock
  beyond the row they change. It runs inside the release before's publish, unpublish, takedown and erasure transactions, so a
  failure there would block an erasure.
- The fill runs after the trigger exists (creating it locks `core.run_visibility_event` against writes until the step
  commits, so no event falls between): it empties the step's tables, inserts every debate whose newest event is PUBLISHED by
  the old statement, and sets the count from the table.
- `PostgresPublicationRepository.listPublicRefs` calls the read; inputs, outputs and order are unchanged, and so is the
  response. `tests/integration/public-listing-0232.test.ts` keeps the old statement as the reference and checks the table,
  the count and the read against it after each publish, unpublish, HIDE, REPUBLISH, takedown and erasure (both the old
  request that removes the public debates and today's that keeps them), the fill for debates made before the step, the
  columns and the grants.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new tables and functions, and one trigger on an existing
table that writes only the new ones and raises nothing; no billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. Two statements carry a
`-- n1: reviewed <reason>` line: the `DO` block that gives the new objects their owner and the `DROP TRIGGER IF EXISTS` before
the `CREATE TRIGGER` on `core.run_visibility_event`. It amends no earlier step and has no `replayVerifierSql`: its check is its
postcondition digest (the functions, the tables with their columns, constraints, indexes and triggers, and the trigger on
`core.run_visibility_event`, each whole), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending, so the API that calls the read
never runs on a database without it. The release before never reads the tables, and the trigger keeps them current under it,
so the step can stay applied if the site goes back.

Its `previous` is 0231, so its `previous.manifestSha256` is the SHA-256 of `session-check-without-a-write-forward0231.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0232 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## The refusal record (0233)

The one hundred and twenty-third chain step, after the list of public debates (0232). When a step's own check refuses an AI's
reply, the gateway seals the reply and the refusal's whole detail with the run (a refusal's detail can quote the reply's
words), and `parse_error` keeps only `CONTENT_PARSE_FAILED` or `CONTENT_SCHEMA_FAILED` readable. So which rule a refused reply
broke, and where, could not be read afterwards without opening the reply. This step keeps that much readable.

- `0233_refusal_record.sql`, `refusal-record-forward0233.json`, `packages/db/src/migration-forward0233.ts`
  (`loadForward0233`, appended last to `STEPS`, `MIGRATION_FORWARD0233_` refusals). One nullable column on
  `ledger.raw_artifact`, without a default, written once with the row and never updated:
  - `refusal_issues text[]`: for a reply its step's check refused, at most eight entries, each `code` or `code@path`. The
    code is the broken rule's machine code (the schema library's issue code such as `invalid_type`, `unrecognized_keys` or
    `too_big`, or the step's own code such as `TEXT_NOT_IN_QUESTION_LANGUAGE`): letters, digits and underscore, 1 to 64
    characters. The path is where in the reply: segments joined by dots, each a field name the step's own answer form
    states, a list position (at most six digits), or `?` for any other name (a key the AI invented), 1 to 96 characters.
    An entry without a path names no place (a reply no JSON could be read from records its status alone, `PARSE_FAILED`).
    NULL for a reply not refused, and for every row written before this step.
  - CHECK `raw_artifact_refusal_issues_shaped`, added `NOT VALID` on the new column only: one dimension, 1 to 8 entries, no
    NULL entry, no space in any entry, and, joined with one space, each entry a code of 1 to 64 characters with an optional
    `@` and path of 1 to 96 characters whose segments are each a list position, a name or `?`.
- Who writes it: the gateway (`packages/providers/src/refusal-record.ts`, `refusalIssuesOfRefusal`) on every attempt of every
  lane whose reply its check refused, before the reply is sealed. It reads only each issue's code and path, never a value of
  the reply, and keeps a name only when the step's answer form states it (`answerFormNames`; a structure-repair call's names
  are those of the form it was handed). `LedgerRepository.appendRawArtifact` (`packages/ledger`) writes it through
  `refusalIssuesColumn` (`packages/kernel/src/refusal-record.ts`), which leaves out an entry that does not fit, so a reply
  already billed is never lost to the CHECK. The column is read back with `refusalIssuesOf` (exported by `@debateai/ledger`).
  A cut-off needs nothing new: the finish reason, the limit and the thinking tokens are already on the row.
- The reply and the refusal's whole detail stay sealed exactly as before; `parse_error` is unchanged. The Owner's AI problems
  (0234, below) read the column for the Team page; no other page, API answer or data export names it.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: a new nullable column without a default (no row rewritten)
and its CHECK added `NOT VALID`; the release before never names the column, so its inserts write NULL, which the CHECK admits.
No billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. One statement pair carries a `-- n1: reviewed <reason>` line: the
`DROP CONSTRAINT IF EXISTS` before the `ADD CONSTRAINT … NOT VALID`. It amends no earlier step: 0120's postcondition digests
its own six columns and CHECKs by name, and 0130's the table's row security, which this step leaves alone. It has no
`replayVerifierSql`: its check is its postcondition digest (the column's type, nullability, default and ACL, and the CHECK by
name and definition), which every later `migrate()` compares. The CHECK's behaviour on real rows is
`tests/integration/refusal-record-0233.test.ts`.

The database step goes first: a release's start refuses while one of its steps is pending, and this release's runner writes
the column on every model-call attempt, so it never runs on a database without it. The release before never names the column,
so the step can stay applied if the site goes back.

Its `previous` is 0232, so its `previous.manifestSha256` is the SHA-256 of `public-listing-forward0232.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its
manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0233 first on
`origin/dev`, renumber this step as 0193's section says and set `previous` to the step then before it.

## The Owner's AI problems (0234)

The one hundred and twenty-fourth chain step, after the refusal record (0233). Every send of every AI call is one `MODEL_CALL`
row of `ledger.ledger_entry`, its reply's facts on `ledger.raw_artifact` and its charge on `ledger.model_spend`. When a send is cut
off at its output limit, refused by its step's own check or not answered by the vendor, the call goes on (a later send, a backup
AI) or its task ends failed; until now only a reading of the server by hand could say which, at which step, by which AI, at what
cost. This step gives the Owner one read of a span of days for the "AI problems" tab of the Team page.

- `0234_ai_problems.sql`, `ai-problems-forward0234.json`, `packages/db/src/migration-forward0234.ts` (`loadForward0234`,
  appended last to `STEPS`, `MIGRATION_FORWARD0234_` refusals).
  - `ledger.read_ai_problems(integer)`: the last 1 to 30 UTC days (`AI_PROBLEMS_INPUT_INVALID`, 22023, otherwise). Every send
    of the span counted by call site (the key with each uuid read as `#`, as 0207's read of one debate reads it) and AI (the
    provider ref sent); the problem sends added up by call site, AI and kind, with how they ended, their charges (by attempt,
    from the day before the span on), the thinking levels they ran at, the largest limit and the thinking share of a cut-off,
    the rules a refused reply broke (0233's `refusal_issues`, each entry with how many refused sends named it) and the refused
    replies with no rule on record; the newest 200 problem sends one by one, each with its debate (the root of its run by
    0207's `ledger.ai_cost_roots`, when that debate was asked, its plan and its current public page), its tokens, limit and
    charge, and the id of its stored reply; and the report versions (0136's `identity.investigation_report`), first-debate
    stories (0074's `serve.answer_story`) and debates (`core.work_item`, a dig's left out, its reason only when it is a code)
    that ended `FAILED` in the span, each source's count and newest 50.
    - A send's kind, the first that fits: `CUT_OFF` (its row is `FAILED`, `TIMED_OUT` or `REFUSED` and its reply ended at its
      output limit: finish reason `length` or reply class `CUT_OFF`), `FORM_REFUSED` (one of those three, and its reply was
      refused by the step's check: `PARSE_FAILED` or `SCHEMA_FAILED`), `NO_ANSWER` (one of those three with no such reply),
      `BACKUP_ASKED` (its row is `OK` and its key is a backup checker's, the first checker's key with `:BACKUP` after it once).
    - How a problem send ended, from the later `OK` rows of the same run and subject, the first that fits: `UNKNOWN` (it names
      no run), `BACKUP` (a backup's own answer), `ASKED_AGAIN` (the same AI at the same key; or, for web reader 1's batch
      `WEB:read1:<answer>:<batch>`, asked again in smaller pieces: the same AI at the same answer with a higher batch index, in a
      send that started at or after the problem send finished, since reader 1 starts its next round only once every answer of the
      round before is in; a batch of the same round that merely finished later does not count), `REPAIRED` (the repair AI at
      `REPAIR:STRUCTURE:` and its key, 0120's pairing), `BACKUP` (another AI at the same key, at its backup checker's key, at its
      seat's other key, or, for a write-and-check loop's writer, at a later round of the same writer), `NOT_ANSWERED`.
    - Each reply is read by its own key (a `LATERAL` with `LIMIT 1`), so the whole table of replies is never read; each send's
      later rows by 0210's `ledger_entry_run` index; the charges by 0066's `model_spend_day_idx`. The sends of the span are read
      from `ledger.ledger_entry` as a whole, which has no index by time.
  - `staff.read_ai_problems(jsonb,text,integer)`: the Owner's door, 0207's form: `staff.require_http_authority` for `TEAM_GRANT`
    before and after, owned by `debateai_staff_security_owner` (which alone may call the read), EXECUTE for
    `debateai_billing_runtime` alone.
  - Nothing a person or a model wrote is read into the answer: never `raw_text`, `parse_error` or a sealed column; ids, codes,
    counts, amounts, token counts and times only.
- Its behaviour on real rows: `tests/integration/ai-problems-0234.test.ts`. The census of what the request logins may call names
  the door among those that ask staff authority (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls; no table,
column, index, earlier function or grant of an earlier object changes; no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (both functions, whole), which every later `migrate()`
compares.

The database step goes first: the release that shows the tab calls a function only this step creates. The release before never
calls it, so the step can stay applied if the site goes back.

Its `previous` is 0233, so its `previous.manifestSha256` is the SHA-256 of `refusal-record-forward0233.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0234 first on `origin/dev`, renumber this
step as 0193's section says and set `previous` to the step then before it.

## Reading the AIs' work (0235)

The one hundred and twenty-fifth chain step, after the Owner's AI problems (0234). Every reply an AI sends in a debate is stored
with its run, its text sealed under the debate's own key (`packages/ledger` `appendRawArtifact`), so nobody reads it, the team
included. This step lets the team open one reply, good or failed, with its technical facts, to find faults and make the answers
better: the Owner, and each team member the Owner gave "may read AI work" on the Team page during the Owner's current
designation. A public Free debate (published and on its page now), a dig allowed onto that page, and a public debate's report
call while its page is public, may be opened; any other run (a paid-plan debate, a Free debate or dig not on a public page now)
only while its person's "Help us improve" is on, which it is unless they turned it off in Settings.
Nothing at all while the server's setting `IMPROVE_READING_OFFERED` is off.

- `0235_ai_work_reading.sql`, `ai-work-reading-forward0235.json`, `packages/db/src/migration-forward0235.ts` (`loadForward0235`,
  appended last to `STEPS`, `MIGRATION_FORWARD0235_` refusals): three tables and sixteen functions.
  - What is public, asked by every function below: `identity.ai_work_public_run_internal(uuid)` is true only when the run's root
    (0207's `ledger.ai_cost_roots`) has `plan_tier` `free`, 0137's `identity.free_public_ask` outcome `PUBLISHED` and a page
    now (`core.current_publication_of_run`, which a takedown such as 0190's and a review's hold empty), and the run is that root
    or a dig whose own `identity.public_contribution` outcome is `ALLOWED`. No ask row, no outcome yet, `REFUSED`, a failed
    debate, a private dig, an unsettled, `REFUSED` or `UNAVAILABLE` contribution: not public. `identity.ai_work_basis_internal
    (uuid,uuid)` answers `PUBLIC_REPORT` for a reply whose call site key starts `PUBLIC_REPORT:` (after an optional
    `REPAIR:STRUCTURE:`) while the root's page is public now, `FREE` when the run is public, and `PAID` otherwise.
  - `identity.improve_setting`: one row per account that turned "Help us improve" off at least once; no row means on. Whether it
    is on now, when it was last turned off (`off_at`, always set) and last turned back on. Only the person's own two functions
    write it, each under the person's advisory lock (`improve-setting:<user id>`, exclusive), with the time taken after the lock.
  - `identity.ai_work_opening`: one row per opening while it is made, keyed by the staff audit row's operation id: the account
    (`ON DELETE CASCADE`), the run, the reply, the staff member, the basis (`FREE`, `PUBLIC_REPORT` or `PAID`, a CHECK) and when.
    Ids, a code and a time only, shown to nobody: the confirmation reads it, `ai_work_opening_immutable` refuses an UPDATE, and
    a row older than an hour is deleted at the next opening.
  - `staff.ai_work_reader`: the members the Owner gave "may read AI work": who, given by whom, under which designation of the
    Owner (`granted_designation_id`, 0085's `staff.owner_designation.designation_id`), under which operation and when, and when
    and by whom it was taken back. One open row per member (`ai_work_reader_one_open`); `ai_work_reader_kept` refuses a
    DELETE or TRUNCATE. Not a capability of `staff.subject` on purpose, as 0142's partner: adding one replaces 0128's
    `staff.valid_capabilities` and `staff.authorize_action`, a drained step. A gift counts only while its member is active and not
    held and its designation is the active one, so it lapses when the member is disabled and when the Owner changes, and stays
    lapsed when the same person becomes Owner again (a new designation row).
  - The person's three, on `debateai_authorization_runtime`, gated by the session's current token as 0200's switch:
    `identity.read_improve_setting(jsonb)`, `identity.turn_off_improve_setting(jsonb,jsonb)` (always, whatever the server's
    setting) and `identity.turn_on_improve_setting(jsonb,jsonb)` (only while the API hands in `offered: true`; else
    `IMPROVE_SETTING_NOT_OFFERED`). Each change writes the person's own audit event, `identity.improve_setting.OFF` or
    `identity.improve_setting.ON`. What all three answer is `identity.improve_setting_state_internal(uuid)`'s: on or off, since
    when it is off, and `shown` (a row exists, or the person owns a run that is not public by the test above), nothing about
    openings. A person on a paid plan with no debate yet is shown the switch by the Settings page, which reads the plan.
  - The team's five doors, owned by `debateai_staff_security_owner`, EXECUTE for `debateai_billing_runtime` alone:
    - `staff.ai_work_access_internal(jsonb,text)` (no login's) answers `OWNER` (`staff.read_current_context`, then 0142's
      `staff.authorize_action` for `TEAM_GRANT`), `READER` (a gift as above for the context's staff member and account) or null.
    - `staff.read_ai_problems_v2(jsonb,text,integer,boolean)`: 0234's `ledger.read_ai_problems` for the Owner always (`money`
      true), and for a reader only while the API hands in the server's setting as on, with every `charge_micros` of the lines
      and of the newest sends left out (`money` false); asked before and after. 0234's `staff.read_ai_problems` stays as it is,
      the Owner's alone; the API now calls this one.
    - `staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)`: the Owner or a reader, the alert intent required
      (`STAFF_ALERT_UNAVAILABLE`), then `identity.ai_work_open_internal`'s checks in this order: the server's setting
      (`NOT_OFFERED`), an AI's reply (a `MODEL_CALL` row of the reply's own run names it and no other kind of row does;
      `NOT_AI_WORK`), a live account owning the run with no closing asked for (`ACCOUNT_CLOSED`), one owner in all the run's
      ownership events (`CHANGED_HANDS`), the debate live by 0040's `core.run_private_content_is_live` (`DEBATE_GONE`); then the
      basis by `identity.ai_work_basis_internal` (above). For `PAID` the person's advisory lock is taken shared until the
      transaction ends and an off row refuses (`TURNED_OFF`). A refusal writes nothing and hands back nothing sealed. Then the opening's row, then the
      audit row by `staff.record_mutation` (event `GRANT`, reason `SECURITY_RESPONSE`, reference `ai-work-read:<reply id>`, the
      request hash binding the staff member, the reply, the run, the basis and the operation, with the independent alert, whose
      sealed metadata carries the same reference), and only then `identity.ai_work_sealed_internal` hands back the sealed reply
      (or, for a reply stored before sealing, its text) and its facts: parse status, failure class, finish reason, limit,
      thinking tokens, the broken rules' codes, and the newest model call naming it (call site, model, outcome, thinking level,
      start and finish). The database holds no key and never opens a seal.
    - `staff.confirm_ai_work(jsonb,text,uuid,boolean)`: after the API opened the seal, the Owner or a reader still, and
      `identity.ai_work_confirm_internal` asks again: the server's setting, the opening's row by this staff member and at most two
      minutes old (`EXPIRED`), a live account with no closing asked for, still the run's only owner, the debate live, and for
      `PAID`, or whose basis is `PAID` now (a page taken down or held meanwhile), the setting on and not turned off since the opening began
      (`off_at` at or after the opening refuses, even if on again). The API shows nothing unless it answers `OPEN`.
    - `staff.read_ai_work_readers(jsonb,text)`: the Owner's list (`TEAM_GRANT` before and after, and the owner designation):
      each active member but the Owner, by `staff-<id>` as 0146's page names them, with since when they may read AI work.
    - `staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)`: 0186's form under the existing action `TEAM_GRANT`; the command
      is `{intent: AI_WORK_READER_GIVE | AI_WORK_READER_TAKE_BACK, targetId, operationId}` and the proof's body
      (`staff.ai_work_reader_body`, IMMUTABLE, no login's) the canonical `{action, intent, target_id, expected_revision: 0,
      operation_id}` the API digests too. The Owner, the alert required, the proof bound to the change, then the member: a gift
      needs an active member, not held, not the Owner, without one (`AI_WORK_READER_ALREADY`); a taking back needs one
      (`AI_WORK_READER_NOT_GIVEN`). The proof is used once; the audit row is event `GRANT`, reason `GRANT_CHANGE`, reference
      `ai-work-reader:give` or `ai-work-reader:take-back`, the member as its subject.
- The identity tables and functions belong to the identity owner of 0200's objects (the owner of `identity.read_email_settings`);
  the step refuses to apply, `AI_WORK_READING_OWNER_UNABLE`, where that owner could not run or read what the functions run and
  read (0207's `ledger.ai_cost_roots` included). The staff owner may call the three opening functions its doors call and reads
  neither identity table. No login reads or writes a table. Its behaviour on real rows:
  `tests/integration/ai-work-reading-0235.test.ts`. The census of what the request logins may call names the person's three among
  those gated by the session's token and the doors among those that ask staff authority
  (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three new tables and sixteen new functions the release before
never reads or calls; no earlier table, function, CHECK or grant changes (the audit rows use 0085's existing event and reasons); no
billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. One statement carries a `-- n1: reviewed <reason>` line: the `DO` block that gives the
identity objects their owner. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the
functions' owner, definer flag, settings, volatility, body and ACL; the tables' owner, ACL, columns, constraints, indexes and
triggers), which every later `migrate()` compares. It is replay-safe in the repository's form (`CREATE TABLE IF NOT EXISTS`,
`CREATE INDEX IF NOT EXISTS`, `DROP TRIGGER IF EXISTS` before `CREATE TRIGGER` on its own tables, `CREATE OR REPLACE FUNCTION`,
the idempotent truncate guard), and its integration test applies it a second time.

The database step goes first: the release that offers the reading calls functions only this step creates. The release before
never calls them, so the step can stay applied if the site goes back.

Its `previous` is 0234, so its `previous.manifestSha256` is the SHA-256 of `ai-problems-forward0234.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0235 first on `origin/dev`, renumber this
step as 0193's section says and set `previous` to the step then before it.

## Every AI call of one debate (0236)

The one hundred and twenty-sixth chain step, after reading the AIs' work (0235). The "One debate" view of the AI cost tab adds up
one debate's charges by part, step and AI, and the AI problems tab lists the calls that went wrong; neither lists every call of one
debate, so a reply that had no problem could be opened ("Read this reply", 0235) only by someone who already knew its id. This
step gives one read of every AI call of one debate's whole tree, a page at a time, behind the same door rule as 0235's door to the
AI problems.

- `0236_debate_ai_calls.sql`, `debate-ai-calls-forward0236.json`, `packages/db/src/migration-forward0236.ts` (`loadForward0236`,
  appended last to `STEPS`, `MIGRATION_FORWARD0236_` refusals).
  - `ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)`: one debate named as 0207's `ledger.read_ai_cost_debate` names it
    (the id of a debate run, of one of its digs, or of its public page, tried in that order), about the root of that run's tree
    (0207's `ledger.ai_cost_roots` and `ledger.ai_cost_trees`: the root and every dig under it, a dig made on its public page
    included, at most 500 runs). SQL NULL when the id names none. The answer: the tree's runs (the root first, then each dig by
    when it was asked, with the run it was dug from and whether it was dug on a public page), how many calls and how many problem
    calls the whole tree holds, and one page of its calls: the next 500 after the call the second argument names (null for the
    first page; a call of this tree, else `DEBATE_AI_CALLS_INPUT_INVALID`, 22023), in the order they were recorded: by the
    ledger's `sequence` alone, which a call's row takes when the call ends. The allocator hands sequences out under one row lock,
    so they commit in their own order and a call recorded after a page was read always comes after it: paging never skips a call
    of a debate still running, as paging by `started_at` would skip one that started before a listed call and ended after its
    page was read. `next` is the `sequence` of the last call listed when more follow. With the third argument true, the count of
    the pages and the pages hold the problem calls alone, so no problem call is lost behind the healthy ones; the fourth says
    whether each call carries its charge (`charge_micros`); without it no call carries the key at all.
    - A call's charge and tokens are shown once, on the newest ledger row of its attempt (`attempt_place`), as 0207's read takes
      a call's newest row: no key holds an attempt to one `MODEL_CALL` row, and the other readers of a debate's calls read each
      attempt once. So the Owner's column adds up to what 0207's `ledger.read_ai_cost_debate` charges the same debate's calls.
    - Each call: when it started and finished, its run, the call site (the key with each uuid read as `#`, as 0207's and 0234's
      reads read it), the AI (the provider ref sent), the thinking level, how its row ended (`outcome`), its kind by 0234's rule
      (`CUT_OFF`, `FORM_REFUSED`, `NO_ANSWER`, `BACKUP_ASKED`, or none; a problem call is one with a kind), its tokens in and out and
      its charge (what its charges add up to by attempt, null with none), its thinking and cached tokens and its limit (from its
      reply, null with none), and the id of its stored reply.
    - How it was sent, where the key or the ledger says so: `second_send` (an earlier call of the same run and subject at the same
      key by the same AI, a composer's numbered `:RETRY:<n>`, or 0120's `reply_form` `PATCH`, `FULL` or `LENGTH_RETRY` on its
      reply), `backup` (a backup checker's key, a seat's `:seat:runnerUp`, an earlier call of the same run and subject at the same
      key by another AI, or a write-and-check loop's writer whose earlier round another AI wrote, 0234's writer rule) and `repair`
      (`REPAIR:STRUCTURE:` and the key, 0120's pairing, or `reply_form` `STRUCTURE`).
    - The tree's calls are read by 0210's `ledger_entry_run` index (`run_id = ANY` of the tree's runs), each listed call's reply
      by its own key (a `LATERAL` with `LIMIT 1`), the listed calls' charges by 0066's `model_spend_run_idx`, each run's own row by
      its key, and a page's start by the ledger's unique `sequence`. 0207's walk itself reads the two link tables
      (`identity.investigation_member`, `identity.public_contribution`) whole, as it does for the AI cost tab.
  - `staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)`: the door, 0235's form for the AI problems: 0235's
    `staff.ai_work_access_internal` before and after; the Owner always, with each call's charge (`money` true); a member the Owner
    gave "may read AI work" only while the API hands in the server's setting `IMPROVE_READING_OFFERED` as on, and with no charge
    (`money` false); anyone else `STAFF_AUTHORITY_INVALID`. Owned by `debateai_staff_security_owner` (which alone may call the
    read), EXECUTE for `debateai_billing_runtime` alone. The Owner is known, as in 0235's function, by `TEAM_GRANT` and the active
    owner designation.
  - Nothing a person or a model wrote is read into the answer: never `raw_text`, `parse_error` or a sealed column; ids, codes,
    counts, amounts, token counts and times only. The list shows a stored reply's id only: opening it is 0235's
    `staff.open_ai_work`, which asks every one of its checks again, so the list opens nothing 0235 would refuse.
- Its behaviour on real rows: `tests/integration/debate-ai-calls-0236.test.ts`, which also counts, on a ledger crowded with another
  debate's calls, that the read reads none of the three ledger tables whole. The census of what the request logins may call names
  the door among those gated by the staff context and session token they are handed
  (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls; no table,
column, index, earlier function or grant of an earlier object changes; no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (both functions, whole), which every later `migrate()`
compares. It is replay-safe (`CREATE OR REPLACE FUNCTION` of names no earlier step defines), and its integration test applies it a
second time.

The database step goes first: the release that shows the table calls a function only this step creates. The release before never
calls it, so the step can stay applied if the site goes back.

Its `previous` is 0235, so its `previous.manifestSha256` is the SHA-256 of `ai-work-reading-forward0235.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0236 first on `origin/dev`, renumber this
step as 0193's section says and set `previous` to the step then before it.

## Publishing waits for its checks (0237)

The one hundred and twenty-seventh chain step, after every AI call of one debate (0236). A person presses Publish on their own
finished debate, and two AI checks must pass first: the end-of-debate check and the publication check. Until this step, when a check
could not run at all (no verdict, only failures, a money stop at the gate among them), Publish was refused and the person had to
press again later. Now the press is kept as a wait: the API's sweep tries the checks again by itself and publishes the debate when
they pass. Nothing is public while it waits. A verdict that refuses ends the wait at once, and the debate's page shows why; the
person's list marks a wait, and an ending until they open the debate's page. The person can stop the wait.

- `0237_publish_waits.sql`, `publish-waits-forward0237.json`, `packages/db/src/migration-forward0237.ts` (`loadForward0237`,
  appended last to `STEPS`, `MIGRATION_FORWARD0237_` refusals): one table and sixteen functions.
  - `identity.publish_wait`: one row per debate, the latest wait only: the owner (`ON DELETE CASCADE`), the session that pressed
    (`session_id`), the answer id and version and the `public_copy_digest` the person pressed Publish on, when, how many tries were
    made (`tries`, a CHECK of 0 to 12) and when the next may start, how it ended (`PUBLISHED` with its publication, `REFUSED` with
    the publication check's statement of reasons, codes and part names only, at most 1024 bytes, `APPROVAL_REQUIRED`,
    `NOT_CHECKED` when the tries ran out, `CHANGED`, `ENDED` or `CANCELLED`) and when the owner saw that ending
    (`ended_seen_at`). A new press after an ended wait replaces the row and its refusal codes. No question, answer or report text.
  - What must hold whenever a wait is tried and again inside the publishing transaction, `identity.publish_wait_holds(uuid)`: the
    wait is open, the debate is still the same owner's (0132's `identity.web_evidence_run_owner`: the account active, the debate
    not erased), no closing of the account was asked for, the session that pressed was not signed out or revoked
    (`identity.session.revoked_at`: a sign-out, a sign-out everywhere, a recovery, a password reset, the removal of a passkey that
    signed it in, the team; a session that merely ran out by time or idleness keeps the wait), no passkey of the account was
    removed since the press (`identity.consumer_passkey_credential.revoked_at`, which a removal stamps and nothing clears: any
    passkey, since the step-up grant does not record which key gave it; a key removed before the press, or added after it, changes
    nothing; every account recovery already revokes all the account's sessions, so it ends the wait by the session rule), it is
    not public, it is not a dig (0171's `identity.run_is_dig`), it was not asked on the Free plan (`core.run.plan_tier`, the
    rule the owner's page offers Publish by) and its content is under `content_encryption_version` 1 (0085's transition's
    rule). The API ends a wait `CHANGED`
    when the debate's answer version or the digest of the copy it would publish differs from the press's.
  - The press, on `debateai_billing_runtime` inside the owner's own request: `core.open_publish_wait(...)` asks F5's question
    (`identity.request_owner_matches`), then in 0085's `core.transition_run_publication`'s order the account's security subjects,
    the run (live, encryption version 1), the account's lock (`lock_account_t9_internal`: active, not held, this owner), the live
    session and the unconsumed `PUBLISH` step-up grant for this debate on it; on `WAITING` (written by
    `identity.publish_wait_open_internal`, bound to that session and digest) it consumes the grant, which is the person's yes from
    then on. `ALREADY_WAITING` (a second press starts nothing) and `NOT_ALLOWED` leave the grant as it was. The owner's page reads
    `identity.read_own_publish_wait(uuid,uuid)` (null for anyone else, by 0189's two questions) and, having shown an ending, writes
    `identity.mark_publish_wait_seen(uuid,uuid)`; the owner's list reads `identity.read_own_publish_waits(uuid,uuid[])` (WAITING, or
    NOT_PUBLISHED for an ending not seen); "Stop waiting" is `identity.cancel_publish_wait(uuid,uuid)`.
  - The sweep, on `debateai_rls_all_accounts` (the API's system login outside any request): `identity.read_publish_waits_due`
    lists the waits whose next try may start, with the digest pressed on; `identity.take_publish_wait_try` counts a try before it
    calls any AI and sets the next a minute later, doubling to an hour (the spacing of the Free debates' own turns), ends a wait
    that no longer holds (`ENDED`) and ends one whose tries ran out (`NOT_CHECKED`); `identity.end_publish_wait` writes `REFUSED`,
    `APPROVAL_REQUIRED`, `NOT_CHECKED`, `CHANGED` or `ENDED`; `core.prepare_waiting_publication` and `core.publish_waiting_debate`
    write what 0137's `core.prepare_free_publication` and `core.publish_free_debate` write (the snapshot, visibility event, audit
    event and one-shot binding), bound to the session that pressed, and take the press's locks in the press's order
    (`identity.publish_wait_subject_internal` names the account before any lock); the publish also asks the run's encryption
    version, the account's lock and its pen name (`CHANGED` when it is not the one the copy was made with), then
    `identity.claim_publish_wait` (the row locked, the conditions above), and marks the wait `PUBLISHED`
    (`identity.mark_publish_wait_published`) in the same transaction.
  - The erasure, on `debateai_erasure_runtime`: `identity.forget_erased_debate_publish_wait(uuid)` deletes an erased debate's wait
    and its refusal codes, in the erasure's own transaction (`packages/db/src/erasure-page-memory.ts` `finalizeWithPageMemory`,
    beside 0137's `identity.forget_erased_debate_public`); without the tombstone it refuses, `PUBLIC_DEBATE_NOT_ERASED`.
- The table and the thirteen identity functions belong to 0115's export owner (as 0137's `identity.free_public_ask`); the step
  refuses to apply, `PUBLISH_WAIT_OWNER_UNABLE`, where that owner could not read or call what they read and call. The three core
  functions keep the migrator, who owns the publication tables they write, and may call the press's own row, the subject, the claim
  and the mark. No login reads or writes the table. This step left the waits out of the person's export as a pending state whose
  outcome the debate's page shows; 0241 adds them, by the account that pressed. Its behaviour on real rows:
  `tests/integration/publish-waits-0237.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and sixteen new functions the release before never
reads or calls; no earlier table, function, CHECK or grant changes; no billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement carries a
`-- n1: reviewed <reason>` line: the `DO` block that gives the identity objects their owner. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings, volatility, body and ACL;
the table's owner, ACL, columns, constraints, indexes and triggers), which every later `migrate()` compares. It is replay-safe in the
repository's form (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, the idempotent truncate
guard), and its integration test applies it a second time.

The database step goes first: the release that keeps waits calls functions only this step creates. The release before never calls
them, so the step can stay applied if the site goes back; a wait left open then is not tried until a release that knows it returns.

Its `previous` is 0236, so its `previous.manifestSha256` is the SHA-256 of `debate-ai-calls-forward0236.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another branch takes 0237 first on `origin/dev`, renumber this
step as 0193's section says and set `previous` to the step then before it.

## Cache writes (0238)

The one hundred and twenty-eighth chain step, after publishing waits for its checks (0237). Every AI call's reply is one row of
`ledger.raw_artifact`, which keeps the tokens the vendor read from its prompt cache (`cached_input_tokens`, 0120). The tokens the
vendor wrote to its prompt cache are billed too, but were kept nowhere, so nobody could tell whether a model pays to write its cache
on every call and never reads it back. This step keeps them beside the cache reads, and shows them in the Team page's "Every AI
call" table.

- `0238_cache_write_tokens.sql`, `cache-write-tokens-forward0238.json`, `packages/db/src/migration-forward0238.ts`
  (`loadForward0238`, appended last to `STEPS`, `MIGRATION_FORWARD0238_` refusals).
  - Two nullable `integer` columns on `ledger.raw_artifact`, without a default, written once with the row and never updated:
    `cache_write_tokens`, the tokens the vendor reported written to its prompt cache by the call, every lifetime together; and
    `cache_write_1h_tokens`, of those the ones reported as written to last one hour, for a vendor that splits its writes by how
    long they last (Anthropic's `cache_creation.ephemeral_1h_input_tokens`). NULL when the vendor reported none (never 0 for "not
    reported"; the one-hour part NULL unless the vendor split the write), and for every row written before this step.
  - CHECK `raw_artifact_cache_write_tokens_non_negative` (NULL or at least 0) and CHECK
    `raw_artifact_cache_write_1h_tokens_within_total` (NULL, or at least 0 with `cache_write_tokens` present and not below it),
    each added `NOT VALID` on the new columns only.
  - `ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)`: 0236's `ledger.read_debate_ai_calls`, word for word but for its
    name and one more key on each call, right after `cached_tokens`: `cache_write_tokens`, read from the call's reply in the same
    `LATERAL` as its cached tokens (null with no reply, and where the reply records none). Its arguments, its other keys, its
    order and pages, its cursor, its refusal (`DEBATE_AI_CALLS_INPUT_INVALID`, 22023) and the indexes it reads by
    (`ledger_entry_run`, `model_spend_run_idx`, each reply by its own key) are 0236's.
  - `staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)`: 0236's door, word for word but for its name and the
    read it calls: `staff.ai_work_access_internal` before and after; the Owner always, with each call's charge (`money` true); a
    member the Owner gave "may read AI work" only while the API hands in `IMPROVE_READING_OFFERED` as on, and with no charge
    (`money` false). Owned by `debateai_staff_security_owner` (which alone may call the read), EXECUTE for
    `debateai_billing_runtime` alone, as 0236's.
  - 0236's two functions stay exactly as they are: the release before calls them, and an expand step defines a new function
    rather than replacing one an earlier step defines (the N-1 rule above). The API's `PostgresAiProblemsRepository.readDebateCalls`
    (`packages/db/src/ai-problems.ts`) calls the new door.
- Who writes the columns: the gateway hands each attempt's counts to `LedgerRepository.appendRawArtifact` (`packages/ledger`,
  `cacheWriteTokens` and `cacheWriteOneHourTokens`), which makes them fit the CHECKs (`cacheWriteTokensColumns`), so a reply
  already billed is never lost to them: a count that is not a whole number from 0 to the column's largest is written NULL, and
  so is a one-hour part above the whole or without it. Who reads them: the table's new column, through `buildAiCallsPage`
  (`packages/budget`), which reads a missing key as unknown.
- Nothing a person or a model wrote is read into the answer: token counts, ids, codes, amounts and times only; never `raw_text`,
  `parse_error` or a sealed column.
- Its behaviour on real rows: `tests/integration/cache-write-tokens-0238.test.ts` (the ledger's write and its fitting, the CHECKs
  refusing a negative count, a part above the whole and a part without it, rows written without the columns, and the step
  applied a second time) and `tests/integration/debate-ai-calls-0236.test.ts` (the new read and door beside 0236's: the same
  answer with the one more key, the count where the reply has one and null where it has none or there is no reply, and the same
  door rule). The census of what the request logins may call names the new door among those gated by the staff context and
  session token they are handed (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new nullable columns without a default (no row rewritten)
and their CHECKs added `NOT VALID`; the release before never names the columns, so its inserts write NULL, which both CHECKs
admit; and two new functions the release before never calls. No billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. Two statement pairs carry a
`-- n1: reviewed <reason>` line: each `DROP CONSTRAINT IF EXISTS` before its `ADD CONSTRAINT … NOT VALID`. It amends no earlier
step: 0120's postcondition digests its own six columns and CHECKs by name, 0130's the table's row security, and 0236's its own two
functions, none of which this step touches. It has no `replayVerifierSql`: its check is its postcondition digest (both columns'
type, nullability, default and ACL, both CHECKs by name and definition, and both functions whole), which every later `migrate()`
compares.

The database step goes first: a release's start refuses while one of its steps is pending, and this release's runner writes the
columns and its API calls the new door, so it never runs on a database without them. The release before never names the columns
and calls 0236's door, so the step can stay applied if the site goes back.

Its `previous` is 0237, so its `previous.manifestSha256` is the SHA-256 of `publish-waits-forward0237.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0238 first, renumber this step as 0193's section says and set `previous` to the
step then before it.

## Backups in the AI reads (0240)

The one hundred and twenty-ninth chain step, after cache writes (0238); 0239 is another branch's, which chains after this one or
before it, whichever reaches `origin/dev` first. The team's "AI problems" tab (0234's read, 0235's door) says how each failed AI
call ended, and the "Every AI call" table (0236's read, 0238's next version) marks each call a second send or a backup. Their backup
rules knew the backup checkers (`:BACKUP`), a seat's runner-up beside its main, another AI at the same key (a classic debate's
answer and checker backups answer there) and a story's or a report's backup writer at a later round. Three of today's backups
answer at keys those rules did not know, so a call another AI took over was counted as "not answered":

- A path debate's main answer (apps/runner `paths-main-answer.ts`): the first writer at `COMPOSER:SYNTHESIZER:INITIAL:1`, then
  `RETRY:<r>`; when its first draft cannot be had, another maker's AI writes at `COMPOSER:SYNTHESIZER:RETRY:<r>`, on the rounds
  after the first writer's (the report's writer rule, packages/story `backup.ts` `runWithBackupWriters`). Every call of that answer
  names the subject `paths-main-answer`, and the rule reads that subject alone: a classic debate's answer uses the same keys, its
  numbered rounds are its own writer's, and its backups answer at the planned key, which 0234's rule already reads.
- The web planner and web readers 2 and 3: the first key has no seat suffix and the backup answers at the same key with
  `:seat:runnerUp` after it (`WEB:plan`, `WEB:plan:<pick>`, `WEB:read-top:<answer>:<reader>`, `WEB_RESEARCHED:read-top:<reader>`).
  0234's seat rule paired only `:seat:main` with `:seat:runnerUp`.
- The check of a contribution to a public debate (apps/runner `public-contribution.ts`): the first maker at
  `CONTRIBUTION_CHECK:CHECKER:1`, every other maker in turn at `CONTRIBUTION_CHECK:CHECKER:2`.

The "Every AI call" read had the gap twice: a path debate's backup writer was neither a backup (0238's writer rule did not know its
keys) and its first round was "the same AI again" (every `:RETRY:<n>` was); and a contribution check's first backup at `:2` was no
backup (its later ones were, as another AI at the same key). Its runner-up rule (`:seat:runnerUp`) already marked the web backups.

- `0240_backups_in_ai_reads.sql`, `backups-in-ai-reads-forward0240.json`, `packages/db/src/migration-forward0240.ts`
  (`loadForward0240`, appended last to `STEPS`, `MIGRATION_FORWARD0240_` refusals): four new functions.
  - `ledger.read_ai_problems_v2(integer)`: 0234's `ledger.read_ai_problems`, word for word but for its name and three more ways a
    backup AI answered: a path debate's main answer is one writer (`COMPOSER:SYNTHESIZER`) by its subject, and another AI's later
    `OK` round of it answers the first writer's failed send; a key with no seat suffix has its runner-up at the same key with
    `:seat:runnerUp` after it; and another AI's `OK` at `CONTRIBUTION_CHECK:CHECKER:2` answers a failed `:1`. What makes a send a
    problem, its kind, the counts, the charges, the newest sends, the tasks and its refusal (`AI_PROBLEMS_INPUT_INVALID`) are 0234's.
  - `staff.read_ai_problems_v3(jsonb,text,integer,boolean)`: 0235's `staff.read_ai_problems_v2`, word for word but for its name
    and the read it calls: `staff.ai_work_access_internal` before and after; the Owner always, with every charge (`money` true);
    a member the Owner gave "may read AI work" only while the API hands in `IMPROVE_READING_OFFERED` as on, with each line's and
    each send's charge left out (`money` false).
  - `ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)`: 0238's `ledger.read_debate_ai_calls_v2`, word for word but for
    its name and two rules: the path debate's main answer is one writer by its subject, so its backup writer is a `backup` and a
    `:RETRY:<n>` is a `second_send` only when the same AI wrote an earlier round of it; and a call at `CONTRIBUTION_CHECK:CHECKER:2`
    is a `backup`. Its arguments, keys, order, pages, cursor, refusal (`DEBATE_AI_CALLS_INPUT_INVALID`) and the indexes it reads by
    are 0236's and 0238's.
  - `staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)`: 0238's door, word for word but for its name and the
    read it calls.
  - Each read keeps the migration's owner and is `debateai_staff_security_owner`'s alone to call; each door is owned by
    `debateai_staff_security_owner`, EXECUTE for `debateai_billing_runtime` alone, as the versions before. The API's
    `PostgresAiProblemsRepository` (`packages/db/src/ai-problems.ts`) calls the two new doors.
  - 0234's, 0235's and 0238's functions stay exactly as they are: the release before calls them, and an expand step defines a new
    function rather than replacing one an earlier step defines (the N-1 rule above).
- Nothing a person or a model wrote is read into the answers: ids, codes, counts, amounts, token counts and times only; never
  `raw_text`, `parse_error` or a sealed column.
- Its behaviour on real rows: `tests/integration/backups-in-ai-reads-0240.test.ts` (a path debate whose first writer is refused
  and whose backup writer answers, in both reads; one whose backup writer is refused too, still "not answered"; the same keys in a
  classic debate's answer read as before; a classic debate's answer and checker backups at the planned key; the web runner-ups;
  the contribution check; the earlier versions' answers unchanged; the doors' rule; the step applied a second time). The census
  of what the request logins may call names the two new doors among those gated by the staff context and session token they
  are handed (`tests/integration/security-review-hardening-database.test.ts`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: four new functions the release before never calls; no table,
column, index, earlier function or grant of an earlier object changes; no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step
and has no `replayVerifierSql`: its check is its postcondition digest (the four functions, whole), which every later `migrate()`
compares. It is replay-safe in the repository's form (`CREATE OR REPLACE FUNCTION` of names no earlier step defines).

The database step goes first: a release's start refuses while one of its steps is pending, and this release's API calls the new
doors. The release before calls the earlier doors, so the step can stay applied if the site goes back.

Its `previous` is 0238, so its `previous.manifestSha256` is the SHA-256 of `cache-write-tokens-forward0238.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When 0239 or another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0240 first, renumber this step as 0193's section says and set `previous` to the
step then before it.

## The export's improve setting and publish waits (0241)

The one hundred and thirtieth chain step, after the backups the AI reads missed (0240). The person's data export reads only
through `identity.read_data_export_*` functions granted to the export worker (`packages/db/src/data-export.ts` checks at boot that
the worker reaches exactly its list). Two things of the person's own were in no reader: the "Help us improve" switch of Settings
(0235's `identity.improve_setting`, to which 0235 gave the worker no right) and the waits a Publish keeps while its checks cannot
run (0237's `identity.publish_wait`, which 0237 left out of the export as a pending state). The export now holds both.

- `0241_export_improve_setting_and_publish_waits.sql`, `export-improve-setting-and-publish-waits-forward0241.json`,
  `packages/db/src/migration-forward0241.ts` (`loadForward0241`, appended last to `STEPS`, `MIGRATION_FORWARD0241_` refusals):
  two new functions.
  - `identity.read_data_export_improve_setting(uuid,uuid)`: a list of one row, as 0200's switch is read for the export:
    `state` (`on` or `off`) and `turned_off_at` (since when it is off; null while on), read through 0235's own
    `identity.improve_setting_state_internal`, the function Settings reads, so the export and Settings never disagree on the
    choice; `changed_at`, when the account last changed it, null when it never did (no row: on); and `applies_to_a_debate_now`,
    whether the account owns a debate whose AI work is not public now (0235's `identity.ai_work_public_run_internal`, asked as that
    state asks it). Not whether Settings draws the switch: that also hangs on the plan and the server's setting, which the export
    does not compute. Nothing of `identity.ai_work_opening`, the team's private record of openings: the person is shown no count
    and no record.
  - `identity.read_data_export_publish_waits(uuid,uuid)`: every wait the account pressed (the latest per debate, as 0237 keeps
    them), by the account that pressed whether or not the debate is still its, oldest press first: `run_id`, `asked_at` (when the
    person pressed), `state`
    (`WAITING`, or how it ended), `ended_at`, and `refusal` (the publication check's statement of reasons, codes and part names
    only, for `REFUSED`; null otherwise). Never `session_id`, `answer_id`, `public_copy_digest`, `tries`, `next_try_at`,
    `ended_seen_at` or `publication_ref`.
  - Both behind 0128's lease gate (`identity.data_export_lease_user`: `DATA_EXPORT_LEASE_INVALID` for a worker without the
    export's live lease). Each is owned by the owner of the table it reads (0235's identity owner, 0115's export owner); the step
    refuses to apply, `EXPORT_IMPROVE_WAITS_OWNER_UNABLE`, where that owner could not call the lease gate or what its reader calls,
    or read what its reader reads. EXECUTE is `debateai_data_export_worker`'s alone; the worker still reads neither table itself.
- The export (`apps/api/src/data-export`): `RAW_SECTIONS` gains `improve_setting` and `publish_waits`, `KEEP_COLUMNS` their
  columns, and `account.json` its last two sections, `help_us_improve` (the one row, or null) and `publish_waits` (each wait with
  its debate reference, `pressed_at`, `state`, `ended_at` and `refusal`; `[]` for an account with none); the README names them on
  account.json's line, and manifest.json counts them as every section is counted. The worker's role witness lists 33 functions.
- Erasure: both tables' rows already leave with the account (`ON DELETE CASCADE` from `identity."user"`), and an erased debate's
  wait in the erasure's own transaction (0237's `identity.forget_erased_debate_publish_wait`); the step adds nothing there, and its
  contract checks both cascades.
- Its behaviour on real rows: `tests/integration/export-improve-setting-and-publish-waits-0241.test.ts` (the choice on, off and
  back on, as Settings reads it, and whether it applies to a debate now; the waits, another account's left out, no session, key, digest or try; the
  lease gate; who may call what; the account's deletion; the step applied a second time) and `tests/integration/data-export-e2e.test.ts`
  (the two sections in a real archive).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls; no table,
column, index, earlier function or grant of an earlier object changes; no billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement carries a
`-- n1: reviewed <reason>` line: the `DO` block that gives the two functions their owners. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (both functions, whole), which every later `migrate()` compares. It is
replay-safe in the repository's form (`CREATE OR REPLACE FUNCTION` of names no earlier step defines).

The database step goes first: a release's export worker refuses to start unless it reaches exactly its list of functions, and this
release's list holds the two readers. The release before never calls them; its worker's check counts the functions of its own
list, so the step can stay applied if the site goes back.

Its `previous` is 0240, so its `previous.manifestSha256` is the SHA-256 of `backups-in-ai-reads-forward0240.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When 0239 or another step reaches `origin/dev` before it, re-chain as
0240's section says; when another branch takes 0241 first, renumber this step as 0193's section says and set `previous` to the
step then before it.

## Late, not lost (0242)

The one hundred and thirty-first chain step, after the export's improve setting and publish waits (0241); the chain has no 0239.
A debate ends with its story; an investigation ends with its report, and a public debate with its public report. Each is written by
one AI and checked by another, and other makers' AIs stand in when those fail. Until this step, when every one of them failed, a story
was stored FAILED and could never be written again, and a report version was stored FAILED at once. Now a failure on our side is not
final: the item is kept as late and tried again by itself, spaced as a dig's steps are, for a day, each try going on from where the
last stopped. The same failure twice at the same step (every AI's draft refused for the same reason) will not heal by itself, so the
tries stop at once (`REPEATED`); a money stop stops them too. When the tries stop, one email per round goes to the team's support
mailbox. A story then waits for the Owner's "Try again" on the Team page, which starts one more round; a report is stored FAILED as
before, and its person may write it again.

The stored final state is the truth: an item reads as over the moment its story row (`serve.answer_story`) or its report
(`identity.investigation_report`, `identity.public_report`) is stored, in that same write, whatever its own row still says; the row's
own end follows. So no item can be over without the final state the page knows, and no stored story or report can still read as late.
What ends an item and what pauses it: the debate erased (its rows go in the erasure's own transaction; a take that comes first ends
it), the account deleted (the cascade), the account not active or a closing of it asked for (`PAUSED`: no try and nothing counted,
asked again hourly, resumed when the account holds again, a cancelled closing included), the debate in other hands (the ordinary
FAILED state is stored, then the item ends), the investigation reopened (a report: that closing is never written). There is no way for
a person to stop an ended debate; reopening its investigation is the one step of theirs that makes a late report moot.

- `0242_late_work.sql`, `late-work-forward0242.json`, `packages/db/src/migration-forward0242.ts` (`loadForward0242`, appended last
  to `STEPS`, `MIGRATION_FORWARD0242_` refusals): one table and thirty-three functions.
  - `identity.late_work`: one row per late item, keyed by its kind (`STORY`, `REPORT`, `PUBLIC_REPORT`) and its id (a story's answer
    id, a report's id): the run whose calls it makes and its account (`ON DELETE CASCADE`), a story's answer version or a report's
    closing, when it first failed, its `round` (1, one more for each press, at most 20), how many tries failed in all (`tries`) and in
    this round (`round_tries`), the last failure's code and step, when the next try may start (`next_try_at`), its `state`
    (`RETRYING`, `GIVEN_UP`, `FINISHED`, `ENDED`) with why it gave up (`DAY`, `REPEATED`, `FINAL`) or ended, the Owner's last press
    (when, the staff operation, who) and the team's email for the round that gave up (`mail_round`, `mail_state` `QUEUED`, `SENT` or
    `FAILED`, its claim and its claims counted). For a story only, the story's own material as the debate handed it to its writer,
    sealed under the debate's own key: a content carrier (`identity.late_work` in packages/crypto `CONTENT_CARRIERS`), bound to the item
    id, checked on insert by `identity.enforce_late_work_content()` (0132's three checks) and written once (`identity.guard_late_work()`:
    what a row is never changes, and its material may only go). Ids, codes and times otherwise: no question, answer or report text.
  - Two internal reads the others use: `identity.late_work_standing_internal` (HOLDS, PAUSED, GONE, MOVED, from 0131's ownership
    events, the account's state and closing request, and 0132's erasure tombstone) and `identity.late_work_settled_internal` (null,
    DONE, FAILED or REOPENED, from the stored story or report and the closing); `identity.late_work_try_running_internal`, whether a
    taken try still runs (its lease on, and taken in the last 30 minutes or a call of its item finished in the last 30 minutes: every
    call ends within its sealed deadline of at most 15 minutes); and `identity.late_work_wait_internal`, the spacing: 5 minutes, twice
    as long each time, at most 2 hours, as apps/runner/src/dig-retry.ts `DIG_RESULT_RETRY`.
  - The runner, on `debateai_rls_all_accounts` (as 0171 gave it the closings and the rewrites): `identity.open_late_work` at the
    first failure (`OPENED`, `ALREADY` while late, `CLOSED` once over so the caller stores as before, `NOT_LIVE`);
    `identity.read_late_stories_due` (a round the team started by pressing "Try again" first, oldest press first, then oldest due
    first) and `identity.read_late_reports_due` (their own due time); `identity.read_unreported_closings_v2`
    and `identity.read_public_reports_unwritten_v2`, 0136's and 0147's lists less the late items, so a late report never takes the
    place of a newer one; `identity.take_late_work_try` before a try calls any AI (`SETTLED`, `ENDED`, `PAUSED`, `END_FAILED`, `EXPIRED`,
    `GIVEN_UP` once the round's 24 hours are over, `NOT_DUE`, `TAKEN` with a two-hour lease); `identity.wait_late_work_try` when the
    gates have no room (nothing counted); `identity.record_late_work_failure` (a try that failed, at its step: `RETRYING`, or
    `GIVEN_UP` for the day, the same failure twice at the same step, or a money stop); `identity.end_late_work` (`FINISHED` only when
    the stored state says written); `identity.retire_late_work` (30 days on: ended rows go; a given-up report's row ends, sooner once
    its person wrote a newer version; and a try whose runner died, no longer running by the rule above, is given back at once, so it
    neither holds room nor waits out its two hours). A story given up 30 days ago is listed due once more: its FAILED story is stored and its
    material goes (`EXPIRED`); a later press answers `MATERIAL_GONE`.
  - The person's pages, on `debateai_billing_runtime` inside the owner's own request: `identity.read_own_late_work(uuid,uuid)`, the
    debate's items still late (`identity.request_owner_matches` and 0131's `identity.page_memory_run_owned`, null otherwise), and
    `identity.read_own_late_public_reports(uuid,uuid)`, their own reports on a public page still late (the report's writer alone).
  - The admission estimate (X21), on the marker: `identity.run_story_is_late(uuid)`, so a late story is never held among the
    unfinished debates and late stories can never fill that bound and refuse anyone's new debate; a try asks the gates for room
    when it is taken instead, and each of its calls is reserved by its gate before it is sent.
  - The team, on `debateai_billing_runtime` through three doors owned by `debateai_staff_security_owner`. `staff.read_late_work`
    (0235's door, `staff.ai_work_access_internal`: the Owner, who holds TEAM_GRANT, or a member who may read AI work while
    `IMPROVE_READING_OFFERED` is on; asked before and after) over `identity.late_work_list_internal`, which names who pressed and
    when. `staff.press_late_work` under the same rule, before and after, with the independent alert, over
    `identity.press_late_work_internal`: a given-up story starts one more round at once (`PRESSED`); a press while a try is queued or
    running, or the same operation again, is `ALREADY`; a report is `NOT_STUCK`; a story given up more than 30 days ago is
    `MATERIAL_GONE`. A press that did something is written down as 0235's opening of a reply is: 0085's change event (GRANT) whose
    actor is the staff member who pressed, reason `SECURITY_RESPONSE`, reference `late-work:<item>`, standing before the press is
    answered. `staff.read_site_share`, the Owner's alone, over `identity.late_work_site_share_internal`: what the site took over on a
    debate's runs (0165's call waiver: a later try's call at a step its first write already paid for, and a call a Continue bought
    again) beside all they were charged, for the AI cost tab and "Every AI call".
  - The email, on `debateai_rls_all_accounts` (the API's system login): `identity.claim_late_work_mail` (five-minute claims, each
    counted, at most three, at most 20 a UTC day) and `identity.complete_late_work_mail` (`SENT`, or queued again; `FAILED` once its
    claims are used). One email per round that gave up.
  - The erasure, on `debateai_erasure_runtime`: `identity.forget_erased_debate_late_work(uuid)`, an erased debate's rows in the
    erasure's own transaction (`packages/db/src/erasure-page-memory.ts` `finalizeWithPageMemory`, beside 0237's forget); without the
    tombstone it refuses, `LATE_WORK_DEBATE_NOT_ERASED`.
- Who pays (the runner, apps/runner/src/late-work.ts `lateSiteShareOf`): the person's month counts each step of a late story or report
  at most once. For each call site, the charged attempts of the first subject (the first write, then `:try-<n>` in order, across every
  round a press starts) that called it stay the person's; a later subject's charged attempts at the same site are the site's, written
  through 0165's `ledger.record_call_waiver`, which every person's window, a funded grant's and the team's leave out. The story's own
  ceiling and a closing's reserve still bound every charge, the site's included, as 0165's waiver keeps them. Only attempts a person is
  charged for count (never a `*_UNANSWERED` one). The handover is certain: each take of a try is remembered (`last_taken_at`), each
  handover marked up to the take time it read before it began, never the time it ended (`identity.mark_late_work_site_settled`, so a
  try taken meanwhile stays owed), a try's own handover only once its calls are made, and the runner's sweep makes every one still
  owed once no try runs (`identity.read_late_work_site_owed`, its own partial index), even after the item ended or a runner died
  mid-try; a row is not removed while one is owed.
- The estimate holds a late story's try only from its grant of room until it ends (`identity.run_story_late_try_running`), never between
  tries, and never counts it towards the unfinished debates' bound. The number of late holds never refuses a Start: the room loop
  grants nothing once the late holds it reads, with its grant, would reach 32, and the read always brings at least 33 of them, so it is
  never cut short in a state the loop can make; past 32 read, a Start is judged with every one read and one line says so to the
  operator. A try taken that does not run ends its hold at once (`identity.wait_late_work_try`). The grant is the API's (apps/api
  late-work-room.ts): it reads each gate's figure first, then under the Starts' own admission lock, with its own short bounds, it runs
  the database part of the check a Start gets for one write of the story and grants (`identity.grant_late_work_room`), valid two
  minutes; the runner takes a story's try only on a fresh grant (`NO_ROOM` otherwise, noted as its ask, `room_asked_at`). Grants follow
  the runner (`identity.read_late_work_room_due`): one at a time, none while a story's try runs, only for a story the runner asked for
  within a grant's life and whose account holds, a pressed round first, none after a grant ran out untaken until the runner asks again. A late report's try is not granted: the estimate cannot
  price a closing's calls today, so it stays bounded by its closing's reserve. A story given up for money is not pressed (`MONEY_USED`); an item paused for 30
  days ends with its ordinary final state; the team's email counts claims a day, not rows.
- Retention: a story's material goes when the story is written, when the item ends, and 30 days after it was given up; rows that
  ended keep ids and codes only and go 30 days later. Not in the person's export: a row is a pending state the debate's page shows,
  and the only content it holds is a working copy of the debate's own material, which the export carries as the debate. Its
  behaviour on real rows: `tests/integration/late-work-0242.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and thirty-three new functions the release before never
reads or calls; no earlier table, function, CHECK or grant changes (the two `_v2` lists are new functions; 0136's and 0147's stay as
they are); no billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. No statement needs a `-- n1: reviewed <reason>` line: its one trigger pair is on its own new
table. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer
flag, settings, volatility, body and ACL; the table's owner, ACL, columns, constraints, indexes and triggers), which every later
`migrate()` compares. It is replay-safe in the repository's form, and its integration test applies it a second time.

The database step goes first: the release that keeps stories and reports late calls functions only this step creates. The release
before never calls them, so the step can stay applied if the site goes back; a story left late then is not tried until a release that
knows it returns.

Its `previous` is 0241, so its `previous.manifestSha256` is the SHA-256 of
`export-improve-setting-and-publish-waits-forward0241.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0242 first, renumber this step as 0193's section says and set `previous` to the
step then before it.

## What a debate was expected to take (0243)

The one hundred and thirty-second chain step, after late, not lost (0242). Before Start a person is shown what a debate or a dig
will take of their month: "Usually about x%", or, for a kind of debate the site has not measured five times yet, "between x% and
y%". The room holds room for it at Start by the same figure's high member (apps/api/src/ask-room.ts, packages/budget
expected-estimate.ts). Until this step the figure shown was stored nowhere: the page could not show it again while the debate ran or
after it ended, and nothing compared it with what the debate really took. This step keeps it, once per debate or dig asked after it.

- `0243_run_expected_figure.sql`, `run-expected-figure-forward0243.json`, `packages/db/src/migration-forward0243.ts`
  (`loadForward0243`, appended last to `STEPS`, `MIGRATION_FORWARD0243_` refusals): one table and ten functions.
  - `ledger.run_expected_figure`: one row per run (`core.run`), written once in the transaction that writes the ask's hold or its
    place in line, and never changed (`ledger.reject_run_expected_figure_update()`, `RUN_EXPECTED_FIGURE_WRITTEN_ONCE`): the expected
    figure's typical, low and high members in millionths of a dollar, its basis (`MEASURED` from 5 to 1000 finished runs of its kind,
    or `FIRST` with none), how many runs it was measured from, and the shares the person was shown, in tenths of a percent of their
    month and, on a plan with a day, of their day (none at all for a team-funded person, who is shown none). No login has any right
    on it.
  - The ask, on `debateai_rls_all_accounts` (the room's decision login, which writes the hold): `ledger.record_run_expected_figure`
    (`RUN_EXPECTED_FIGURE_INPUT_INVALID` for a run that is not there; the key refuses a second row, the table's checks a figure out of
    its rules). The waiting line, on the same login: `ledger.read_run_expected_high(uuid)`, the room a waiting run's start holds and
    the start time it is measured with.
  - The estimator, on the same login: `ledger.read_expected_samples`, one kind's finished runs for every number of paths at once (its
    plan tier, panel, depth, depth mode, scrutiny, answer length, web part, and whether it is a dig, told by `identity.run_is_dig` and
    never by where its paths came from; no premium debate its synthesis check removed), at most 1 to 20 of one width and 1 to 5 of one
    owner (`EXPECTED_SAMPLES_INPUT_INVALID` otherwise), only charges since the window's start joined, each with its own work; and
    `ledger.read_expected_call_charges`, the recent answered calls of those sources with their call sites, less what the site took over.
    The estimator reads them in a read-only transaction, the wait for a connection and the statements under one time limit.
  - `ledger.run_own_work_micros(uuid)`, no login's, called only by the samples and the comparison: what one run's own work was charged
    to its person (its debate, its story and what follows a dig on it: the six sources of packages/budget `TYPICAL_RUN_SPEND_SOURCES`,
    less 0123's waiver of the run through 0168's `ledger.spend_waived_until` and 0165's waived calls; never a report, a check before
    Start or a call never answered; 0 for a premium debate its synthesis check removed, through 0126's
    `serve.run_removed_by_synthesis_check`, as the person's own spend readers leave it out).
  - The person's page, on `debateai_billing_runtime` inside the owner's own request: `ledger.read_own_run_expected(uuid,uuid)`, the
    month's shares and the basis, never an amount, only for the person the debate's charges count against, as the shares are read
    (`identity.request_owner_matches` and 0084's `billing.run_charge_scope`: its owner, a subscription run; a debate handed to someone
    else, an internal grant's run or anyone else's: null). It reads the charge scope only; it adds no billing object.
  - The Owner, on `debateai_billing_runtime` through `staff.read_expected_comparison`, owned by `debateai_staff_security_owner`,
    behind TEAM_GRANT asked before and after, as 0207's money: `ledger.read_expected_comparison(integer,integer)`, the runs whose
    figure was written in the last 1 to 90 UTC days, each with what it was expected to take, what its own work was charged
    (`ledger.run_own_work_micros`, the scope the figure predicts), and
    whether it is running, stopped or finished, and one summary line over the finished ones (how many, the median of what each took
    over its typical figure, how many took more than their high figure, how many were `FIRST`).
  - The erasure, on `debateai_erasure_runtime`: `identity.forget_erased_debate_expected_figure(uuid)`, an erased debate's row in the
    erasure's own transaction (`packages/db/src/erasure-page-memory.ts` `finalizeWithPageMemory`, beside 0242's forget); without the
    tombstone it refuses, `RUN_EXPECTED_FIGURE_DEBATE_NOT_ERASED`.
- A debate asked before this step has no row: every reader answers nothing for it, and its pages read as before. Ids, codes, counts,
  amounts, shares and times only. Its behaviour on real rows: `tests/integration/run-expected-figure-0243.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and ten new functions the release before never reads
or calls; no earlier table, function, CHECK or grant changes; no billing relation or function is added, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. No statement needs a `-- n1: reviewed <reason>`
line: its one trigger is on its own new table. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition
digest (the functions' owner, definer flag, settings, volatility, body and ACL; the table's owner, ACL, columns, constraints, indexes
and triggers), which every later `migrate()` compares. It is replay-safe in the repository's form, and its integration test applies it
a second time.

The database step goes first: the release that stores the figure calls functions only this step creates. The release before never
calls them, so the step can stay applied if the site goes back; a debate asked meanwhile simply has no row.

Its `previous` is 0242, so its `previous.manifestSha256` is the SHA-256 of `late-work-forward0242.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0243 first, renumber this step as 0193's section says and set `previous` to the
step then before it.

## The key touch unlocks the team tools (0245)

The one hundred and thirty-third chain step, after what a debate was expected to take (0243); the chain has no 0244.
Every change on the Team page sends an independent security alert, and the site refuses a change unless the alert path was
proven a moment ago; only root's unlock service on the server renews that proof, for one hour (`debateai-preview-team-unlock`).
Root used to start it by hand. Now the key touch that opens the Team page asks for the hour by itself: the API writes a note, pokes root's request service through a socket, and that service
asks this database for a fresh note, takes it once and starts the hour. The socket carries no authority; the note is the authority,
and only a member's fresh key touch writes one (deploy/preview-lifecycle/v1/README.md "The key touch starts the hour (KEYTOUCH)").

- `0245_team_tools_unlock.sql`, `team-tools-unlock-forward0245.json`, `packages/db/src/migration-forward0245.ts` (`loadForward0245`,
  appended last to `STEPS`, `MIGRATION_FORWARD0245_` refusals): one table and seven functions, all owned by
  `debateai_staff_security_owner`.
  - `staff.tools_unlock_request`: one row per note (who: the staff member and the staff session the key touch opened; the audit row's
    operation; when it was asked, taken by root and alerted). Ids and times only. It moves forward only
    (`staff.guard_tools_unlock_request()`) and is never deleted (a statement guard on DELETE and TRUNCATE).
  - `staff.tools_unlock_standing_internal(timestamptz)`: what the others read, at one instant: a note waits (asked at most 2 minutes
    ago, not taken), an hour is starting (taken at most 5 minutes ago), until when the newest taken note's hour lasts (60 minutes,
    the unlock service's `WINDOW_MS`), how many were taken this UTC day, and the day's limit of 10.
  - The member's two doors, on `debateai_billing_runtime` inside the member's own request: `staff.request_tools_unlock(jsonb,text)`
    (0087's `staff.read_current_context`: an active member with a current staff session, the Owner or not; the staff session opened
    by a key touch at most 5 minutes ago, else `TOOLS_UNLOCK_TOUCH_STALE`; then `PENDING` while a note waits,
    `TOOLS_UNLOCK_DAY_LIMIT` at 10 taken this UTC day, `STARTING` while an hour starts, else a note, `REQUESTED`) and `staff.read_tools_unlock(jsonb,text)`.
    It does not ask for the alert proof: the hour is what brings it.
  - Root's take, granted to no login (root runs it as the postgres administrator on the server's own socket):
    `staff.take_tools_unlock_request()`: `DAY_LIMIT` at 10 taken this UTC day, `STARTING` while an hour starts, else the newest note
    asked at most 2 minutes ago whose member and staff session still pass 0092's `staff.context_internal`, the check every staff door
    makes (the member active; the staff session not ended and unchanged; 0085's `staff.live_account`: the account active and not
    held, its email verified, its authenticator active, no erasure asked, its sign-in session neither signed out nor expired), taken
    once (`TAKEN`), or `NO_REQUEST`.
  - The audit row, on `debateai_rls_all_accounts` (the API's system login outside any request, as 0088's alert claim since 0171):
    `staff.read_tools_unlock_unalerted(integer)` (taken in the last 24 hours, not alerted, newest first) and
    `staff.record_tools_unlock_alert(uuid,jsonb)`: 0085's change event (GRANT) by the member who touched the key, reason
    `SECURITY_RESPONSE`, reference `team-tools-unlock`, with its independent alert, once per note root took. The row says what always
    happened: a key touch asked for the team tools to be unlocked, and root took the ask. 0088's guards refuse it while the tools are
    locked, so the API writes it at the next unlock within a day of the take: normally the hour that note started; if that hour did
    not start, or the site's program was down for all of it, a later one. The dispatcher then sends the alert at once.
- Why the audit row is not written with the note: 0088's guards on `staff.audit_event` and `staff.alert_outbox` refuse every event but
  DISABLE without the alert proof, and redefining them is no expand step.
- Its behaviour on real rows: `tests/integration/team-tools-unlock-0245.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and seven new functions the release before never reads or
calls; no earlier table, function, CHECK or grant changes; no billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. No statement needs a `-- n1: reviewed <reason>`
line: its two triggers are on its own new table. It amends no earlier step and has no `replayVerifierSql`: its check is its
postcondition digest (the functions' owner, definer flag, settings, volatility, body and ACL; the table's owner, ACL, columns,
constraints, indexes and triggers), which every later `migrate()` compares.

Its `previous` is 0243, so its `previous.manifestSha256` is the SHA-256 of `run-expected-figure-forward0243.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section,
with this step's manifest). When another step reaches `origin/dev` before it, renumber this step as 0193's section says and set
`previous` to the step then before it.

## Call records by debate (0246)

The one hundred and thirty-fourth chain step, after the key touch unlocks the team tools (0245). A spending gate keeps, for at most an
hour, an answer it paid for but could not hand to the runner (the runner died or restarted while the call ran), so that a later
send of exactly the same bytes gets it without paying again. A copy of the debate that takes the debate up again after its runner
died finds those sends by its own call records: `ledger.call_prompt` rows of this debate from the last 80 minutes whose send got no
answer (no row of `ledger.ledger_entry` with a stored reply or an unbilled refusal for that attempt). Until this step no index led
with the debate, so that read went through the whole table, every attempt of every debate. One step, one index:

- `0246_call_prompt_run_recorded.sql`, `call-prompt-run-recorded-forward0246.json` (`loadForward0246` in
  `packages/db/src/migration-forward0246.ts`, `MIGRATION_FORWARD0246_*`): `ledger.call_prompt_run_recorded` on
  `ledger.call_prompt (run_id, recorded_at)`.

Its header declares `-- n1: expand`, `-- n1: keeps-verifier` and `-- n1: outside-transaction`, and its body is ONE
`CREATE INDEX CONCURRENTLY IF NOT EXISTS call_prompt_run_recorded ON ledger.call_prompt (run_id, recorded_at);`, for the reasons
the indexes by debate give (0210-0230, above): `CONCURRENTLY` takes SHARE UPDATE EXCLUSIVE only, so the release before keeps reading
and writing the table during the build, and `migrate()` builds the index on its session first, then records the step in a step
transaction that refuses `MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID` unless the index is valid and on its table. It uses the
shared loader of 0179 (`packages/db/src/migration-forward-concurrent-index.ts`, `loadConcurrentIndexStep`); it has no
`replayVerifierSql`, its postcondition is the index row whole. It keeps 0130's verifier (`verify-effective-capabilities-130.sql`),
named as both `previous.verifierSha256` and its own. No table, column, function or grant changes, no earlier step is amended (0130
pins `ledger.call_prompt`'s policies, not its indexes), and `tests/integration/call-prompt-run-recorded-0246.test.ts` checks the
index and that a read of one debate's call records searches it.

The release before never needs it and is not harmed by it, so the step can stay applied if the site goes back.

Its `previous` is 0245, so its `previous.manifestSha256` is the SHA-256 of `team-tools-unlock-forward0245.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step; when
another branch takes 0246 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## Deleting a debate takes its digs (0247)

The one hundred and thirty-fifth chain step, after the call records by debate (0246). A dig is its own run with its own key, tied to
the debate it was dug from only by account-side records: 0131's dig link, 0133's place in the investigation, 0135's picks, 0134's
path rewrite turn and 0163's carry-on binding. Until this step the person's Delete erased the debate and its re-admitted copies
(0123's chain) and then forgot those records, so each dig stayed a readable private run that nothing listed. From this step one
Delete, under the same one-time confirmation, also erases every dig made from the debate, at every level, each with its own
re-admitted copies; and the end-of-debate check's deletion of a private debate does the same.

- `0247_delete_takes_the_digs.sql`, `delete-takes-the-digs-forward0247.json`, `packages/db/src/migration-forward0247.ts`
  (`loadForward0247`, appended last to `STEPS`, `MIGRATION_FORWARD0247_` refusals): one schema, `erasure_digs`, and six functions
  in it, owned by the migration executor as 0178's `erasure_reconcile` is. The schema is new so that the release before can still
  start beside it: that release counts every function the erasure login may run in `identity`, `core`, `serve` and
  `erasure_reconcile`, and never looks in `erasure_digs`; the release that calls these counts and pins them there by catalog OID.
  - `erasure_digs.private_erasure_dig_runs(uuid[],uuid)`, no login's: the digs of a set of runs, generation by generation
    through the five records, each kept only when it carries a dig's own mark (0171's `identity.dig_run`, written by the statement
    that creates a dig's run, carry-on digs and re-admitted copies of a dig included, and by no login), is not erased, is an
    encrypted run whose first and latest ownership events name the owner, was never published, has no publication copy and is no
    public contribution (`identity.public_contribution`); a kept dig's re-admitted copies follow it under the same rule. A record
    alone proves nothing: a signed-in page can link two of its own debates (0131's `identity.record_dig_link`), and a debate so
    linked is never taken. Another account's run, anything ever public, a public contribution and a dig erased before (it lost its
    mark and links with its own erasure) are excluded and not followed, never a reason to refuse. At most 64 generations and 1024
    runs, else `PRIVATE_ERASURE_DIGS_UNBOUNDED`.
  - `erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)`, no login's: inside a prepare, never waiting (any lock it
    cannot take at once is `lock_not_available`): a carry-on dig still being made (its key provision waits, its run does not exist
    yet), the digs' run rows, their owners read again under the lock, their private-content leases, a publication key being made
    for one, a publication copy not destroyed yet; it answers the digs neither erased nor marked already.
  - The person's Delete, on `debateai_erasure_runtime`: `erasure_digs.prepare_private_run_erasure_with_digs` (0178's entry
    point, then 0123's `core.prepare_private_run_erasure` unchanged, then the digs, unless a run of the debate is itself a dig
    (`identity.run_is_dig`): a dig deleted alone takes no other run, as before), all in one subtransaction, so a dig in use rolls
    back the debate's marks and the grant's consumption and answers `CONTENDED`; any other failure of the digs' part (the limit, a
    dig without its attestation secret, a broken chain) rolls back the same way and answers `DIGS_UNRESOLVED` with a code (the
    coordinator logs `[PRIVATE_ERASURE_DIGS_UNRESOLVED] <code>`; the route answers 404, which the page says it could not confirm);
    each dig's audit binding carries the grant and the
    instant 0123's prepare marked the debate's own runs. `erasure_digs.resume_private_run_erasure_with_digs`: 0123's resume
    first, then the oldest pending dig of the same grant marked at that same instant as a run of the debate, with every check of
    0123's resume in its order. `erasure_digs.finalize_private_run_erasure_with_digs`: a run of the debate's own chain goes to
    0123's `core.finalize_private_run_erasure` unchanged; a dig takes 0123's finalize body with every check and write, its one grant
    check being that a run of the grant's debate was marked under this grant at the same instant; the audit row is the same
    `debate.private.erased`.
  - The end-of-debate check, on `debateai_erasure_runtime`: `erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)`,
    0126's `core.prepare_synthesis_check_erasures` request by request with every check and write in its order, and, for a debate
    that was never public (no `PUBLISHED` visibility event, no publication copy) and is no dig, its digs marked in the same request's
    subtransaction, each with its own 0126 binding; a request whose digs' part fails for a reason other than contention is undone,
    kept for the next pass and answered `DIGS_UNRESOLVED` (logged `[SYNTHESIS_CHECK_ERASURE_DIGS_UNRESOLVED] <code>`), and the
    batch goes on. 0126's `core.finalize_synthesis_check_erasure` finishes each one unchanged
    (`debate.system.erased`). A debate that was public is taken down first (0190) and erased as before, its digs left as they are.
- The API calls the four entry points (`packages/db/src/account-erasure.ts`, `packages/db/src/synthesis-check-erasure.ts`) and
  attests them by catalog OID with 0178's. Its behaviour on real rows: `tests/integration/delete-takes-the-digs-0247.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new schema and six new functions the release before never
calls or counts; no earlier table, function, CHECK or grant changes, and 0123's and 0126's functions are called, not redefined. No billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. No statement
needs a `-- n1: reviewed <reason>` line: its one `DO` block reads the catalog and runs no SQL of its own. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag,
settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first, together with the switch: the release that deletes the digs calls functions only this step creates.
The release before never calls or counts them, so it keeps starting beside the step and the step can stay applied if the site goes
back. A deletion the release before serves takes no dig, as before. A dig the new release marked but did not finish is left to the
release before's background pass, which destroys its key and then cannot finish it (0123's finalize does not know a dig's grant):
the dig is unreadable, without its tombstone, until the new release finishes it; a dig the check marked is finished by 0126's
finalize, which both releases share.

Its `previous` is 0246, so its `previous.manifestSha256` is the SHA-256 of `call-prompt-run-recorded-forward0246.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step; when
another branch takes 0247 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## A dig is deleted alone only when the rule allows it (0248)

The one hundred and thirty-sixth chain step, after deleting a debate takes its digs (0247). A dig is part of its debate: deleting the
debate deletes its digs (0247), and a person cannot delete one dig on its own. Until this step the person's Delete erased any private
run the person owned, a dig too: a dig whose text is on a public page could be deleted alone (its run went, its text stayed on the
page without the person's name, 0137's `identity.forget_erased_debate_public`), and a dig of the person's own private debate as well.
From this step the person's Delete goes through one new entry point that applies the rule inside the deletion's own transaction,
under the run's locks, before the one-time confirmation is used.

- `0248_dig_deleted_alone_rule.sql`, `dig-deleted-alone-rule-forward0248.json`, `packages/db/src/migration-forward0248.ts`
  (`loadForward0248`, appended last to `STEPS`, `MIGRATION_FORWARD0248_` refusals): one schema, `erasure_dig_rule`, and two functions
  in it, owned by the migration executor as 0247's `erasure_digs` is. The schema is new so that the release before can still start
  beside it: that release counts every function the erasure login may run in `identity`, `core`, `serve`, `erasure_reconcile` and
  `erasure_digs`, and never looks in `erasure_dig_rule`; the release that calls the entry point counts and pins it there by catalog
  OID, and checks that no login may run the rule.
  - `erasure_dig_rule.private_erasure_dig_verdict(uuid[],uuid)`, no login's: for a run's re-admission chain and its owner,
    `NOT_A_DIG`, `DELETABLE` or `NOT_DELETABLE`.
    - Is it a dig: only from facts the server writes, on the run or any re-admitted copy of it: the mark (`identity.dig_run`), a public
      contribution (`identity.public_contribution.dig_run_id`) or a carry-on binding
      (`identity.run_execution_binding.carry_on_parent_run_id`). Never 0131's dig link, which a signed-in page may write between any two
      of its own debates.
    - A dig is deletable alone only (a) when every contribution of its chain is the person's and the check refused it (`REFUSED`), or
      (b) when it is a certain orphan: no contribution row at all, at least one carry-on parent, and every run of every such parent's
      chain gone (no run row, or the tombstone of a finished erasure; a deletion started but not finished is not gone). A dig known only
      by its mark names no parent and stays. In both cases nothing may have been dug from it: no marked run that a link, a place in an
      investigation, picks or a rewrite turn names as dug from its chain, no carry-on binding naming its chain whose run exists or is
      still being made (its key provision waits), no public contribution naming its chain as parent; a child already erased does not
      count.
  - `erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)`, on `debateai_erasure_runtime`: 0178's opaque
    preauthorization (nothing locked before it answers); then the rule with no lock, which may only refuse, so a dig that is not
    deletable is refused at once, even while the runner holds it; then the locks, none waited for (any busy answers `CONTENDED`):
    the run's private-content lease, the person's security subject and the run's row (0247's and 0123's, in their order), and for
    every run of the chain the page-memory lock (`identity:page-memory:<run>`, every join writer's: 0131's `record_dig_link`, 0133's
    `join_investigation`, 0134's `join_investigation_nested`, 0137's `join_public_investigation`) and the dig-model lock
    (`identity:dig-model:<run>`, the picks and rewrite-turn writers': 0135's `record_dig_picks`, 0137's `record_public_dig_picks`,
    0134's `take_path_rewrite_turn`, 0197's `take_path_rewrite_turn_attempt`); then the rule again, the only read that may allow;
    then 0247's `erasure_digs.prepare_private_run_erasure_with_digs` unchanged in the same transaction.
  - A deletion already started is not judged: when every run of the chain already has a cleanup intent (which only a prepare
    writes) or a tombstone, the call goes straight to 0247's prepare, which answers that it is erased, as before; it marks nothing
    then (0123's prepare finds no run left to mark), so nobody can start a deletion this way.
  - A dig not deletable answers `DIG_NOT_DELETABLE`; a read of the rule that fails answers `DIG_RULE_UNREAD` with a code (the
    raise's own name, else its SQLSTATE). Either way nothing is marked, nothing deleted, the confirmation is not used. The coordinator
    logs `[PRIVATE_ERASURE_DIG_RULE_UNREAD] <code>` for a failed read; the route answers 409 `DIG_NOT_DELETABLE` or 409
    `DELETE_NOT_CHECKED`.
  - What stays open: a dig whose run is made but not yet joined to this run is not seen, and its join may still be written after the
    deletion commits. Closing it needs every join writer to refuse a parent whose deletion has started, a later step.
- Not touched: 0247's resume and finalize, the end-of-debate check's deletion and account deletion. The API still calls resume before
  this prepare, so a deletion marked before the rule (or before the rule refuses its run now) finishes as before. Its behaviour on
  real rows: `tests/integration/dig-deleted-alone-rule-0248.test.ts`, and a dig refused by the real check and then deleted in
  `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new schema and two new functions the release before never calls
or counts; no earlier table, function, CHECK or grant changes, and 0247's prepare is called, not redefined. No billing relation or
function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its
own. No statement needs a `-- n1: reviewed <reason>` line: its one `DO` block reads the catalog and runs no SQL of its own. It amends
no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings,
volatility, body and ACL, and the schema's owner and ACL), which every later `migrate()` compares.

The database step goes first, together with the switch: the release that applies the rule calls a function only this step creates.
The release before never calls or counts it, so it keeps starting beside the step and the step can stay applied if the site goes
back; while it serves, the person's Delete has no rule for a dig, as before.

Its `previous` is 0247, so its `previous.manifestSha256` is the SHA-256 of `delete-takes-the-digs-forward0247.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step; when
another branch takes 0248 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## The list of public debates by language (0249)

The one hundred and thirty-seventh chain step, after a dig is deleted alone only when the rule allows it (0248). The Debates library
shows each reader the public debates in their own site language and in the languages they added (design of 11 Dec 2026,
`docs/superpowers/specs/2026-12-11-debate-languages-design.md`). Every debate's language is already saved with it when it is made:
`core.run.argument_language_tag` (0072), set by the question-language check, `und` when no language could be told. This step reads
0232's list by that saved language, in the database; it stores nothing new.

- `0249_public_listing_languages.sql`, `public-listing-languages-forward0249.json`, `packages/db/src/migration-forward0249.ts`
  (`loadForward0249`, appended last to `STEPS`, `MIGRATION_FORWARD0249_` refusals): two functions, `SECURITY DEFINER` and owned
  by the owner of 0232's `serve.read_public_listing`, granted to `debateai_rls_all_accounts` alone (the API's system login inside
  the public list's cross-account frame, X10, as 0232's read):
  - `serve.read_public_listing_languages()`: each language with public debates not held by moderation now, and how many,
    `(language, total)`, most debates first. A language whose every debate is held is left out.
  - `serve.read_public_listing_in(text[],integer,integer)`: one page of the list in the languages asked, newest first (ties by
    publication id), each row with its language, and the total in those languages; one row with no id when the page is empty.
    No language asked reads an empty page and a total of 0.
  - A debate's language is the first part of its saved tag (`pt-BR` is `pt`), so it matches a site language. Both reads join
    0232's list to `core.run` by its key and ask moderation's hold as 0232's read asks it (per row of the page; for the totals only
    the publications the review log ever hid or republished), so they grow with the number of public debates, never with the
    number of debates. Storing the language as a column of `serve.public_listing` would replace 0232's trigger function, which only
    a drained step may do.
  - Its `DO` block gives both functions the owner of 0232's read and refuses to apply (`PUBLIC_LISTING_LANGUAGES_OWNER_UNABLE`,
    42501) where that owner could not read the list, `core.run`'s `run_id` and `argument_language_tag`, 0150's review log, or ask
    `identity.public_review_held`. It runs `EXECUTE`, so it carries a `-- n1: reviewed <reason>` line.
- Its behaviour on real rows: `tests/integration/public-listing-languages-0249.test.ts` (each language's count and a page in some
  languages equal what the list holds, by the saved language; a held debate left out of both; who may call the reads; the step
  applied twice).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new functions the release before never calls; no earlier table,
trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings, volatility, body and ACL),
which every later `migrate()` compares.

The database step goes first: the release that reads the list by language calls functions only this step creates. The release
before never calls them, so the step can stay applied if the site goes back.

Its `previous` is 0248, so its `previous.manifestSha256` is the SHA-256 of `dig-deleted-alone-rule-forward0248.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step; when
another branch takes 0249 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## One check for a dig, with a proposed version (0250)

The one hundred and thirty-eighth chain step, after the list of public debates by language (0249). A dig on a public debate was judged twice
before it could change the page: the runner's contribution check, then the general publication check on the same texts. From this
step one AI check (`public.dig-check.v1`) judges every text of the dig that would go public, one kind of text a call (the rewritten
path, the dig's own paths and points, the web sources), each answer bound to its call's one-time value. When it does not allow them it
names which texts are the problem and, unless the dig is off topic, offers one version of exactly those texts. The refusal is recorded
as it always was: the dig is private and the path is free at once. The person may send a version: each named text as offered, in their
own words, or taken out where the page can do without it; only that re-opens the refused dig. The re-opened dig takes a new turn at the
end of its path's line, is written again onto the newest text if the path moved, and is judged again, fresh; the offer as it was, on a
path that did not move, is read by one small call (only the texts the offer changed, beside their neighbours, never what the person
wrote) and, allowed, lands as OFFER_CHECKED. Every part of a round must be judged: a part no AI could judge makes the round
UNAVAILABLE, never a refusal with an offer. The small check reads each text the offer rewrote beside its whole group, and judges again
whole a group a text was taken out of or a source dropped from. Three versions in the person's own words may be refused; then only
the offer as it was may be sent. A round whose check could not run is tried again as a first check is (0196's attempts). A dig for
which the person typed nothing and that read no web page goes public with no check, and so do the rewrites above it and the main
answer it changes; each is recorded so.

- `0250_one_check_with_a_proposed_version.sql`, `one-check-with-a-proposed-version-forward0250.json`,
  `packages/db/src/migration-forward0250.ts` (`loadForward0250`, appended last to `STEPS`, `MIGRATION_FORWARD0250_` refusals):
  - One schema, `dig_check`, the migration executor's, as 0247's `erasure_digs` is, and in it four append-only tables and twenty
    functions, owned by the owner of 0137's contributions, as 0206's refusal table and settle are (that owner may use the schema). The
    release before counts the functions some logins may run in `identity`, `core`, `serve`, `erasure_reconcile` and `erasure_digs`,
    and never looks in `dig_check`. Of these functions, the cross-account marker may run seven and the API's billing role three; no
    other login (the request roles, the erasure login, the replay login and the export worker included) may run any.
    - `dig_check.verdict`: one row per round (ALLOWED, REFUSED, NOTHING_NEW, or OFFER_CHECKED with the round whose offer it was), its
      reason, whether the check found a refused text possibly illegal, the row it judged, the path's text that row was written on, the
      pointers of the texts it named, its offer sealed under the dig's key (carrier `dig_check.verdict`) and the settings version its
      calls were charged under. `dig_check.submission`: each version the owner sent (carrier `dig_check.submission`), the pointers in
      their own words, and when it was opened (only by the transaction that opens it). `dig_check.part_answer`: each part of a round's check its AI
      answered (carrier `dig_check.part_answer`), so a later try of the round asks again only the parts that did not answer.
      `dig_check.page_unchecked`: each text above a
      NOTHING_NEW dig copied with no check. Each goes with its contribution (and a submission with its account); when a contribution's
      name goes (0137's forget), a trigger on 0137's contributions clears the owner's reference from its versions; when a contribution is
      settled with a round's turn still unwritten, a second trigger ends that turn FAILED in the same step.
    - The runner's, on the cross-account marker: `record_verdict` (the verdict and the contribution's settle in one transaction; a
      first refusal keeps 0206's reason row; the path's text a row was written on is read from the row; NOTHING_NEW and OFFER_CHECKED only
      when what the database stored agrees), `read_rounds`,
      `take_round_turn`, `record_part_answer` and `read_part_answers`. The API sweep's: `read_nothing_new`, `record_page_unchecked` (only a text of the dig's own). The owner's, on
      the request login, answering only inside the owner's own signed-in request: `read_own_rounds`, `submit` and `open_own_waiting`.
      No login's: `current_round`, `may_take_version`, `round_turn_id`, `open_round`, `open_waiting`,
      `own_edits_left`, `other_round_open` (one re-check of a person's open at a time, under the owner's own lock) and the triggers'
      `forget_owner` and `close_unwritten_round`.
  - The turn table's attempt CHECK also takes 102 and on (round r's try t is attempt 102 + 3 x (r - 2) + t; 1 to 3 stay 0196's).
  - Restated in place: 0137's contribution guard as 0196 left it (REFUSED may go back to unsettled only in the transaction that
    opened its owner's submission), 0138's line rule as 0197 left it (a turn a later round of the same dig superseded is hidden, and a
    public dig's turn with no row whose contribution is settled reads FAILED, so it never makes a later turn wait), 0147's
    page list as 0150 left it (a dig's own row goes on the page only from its newest round) and 0206's reader of a person's dig
    refusals (the newest round's reason). Each keeps its signature, and its results for every dig with no submission.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it swaps 0196's CHECK, adds two triggers to 0137's contributions
and restates four earlier functions, so it is uploaded the drained way (`deploy/vps/README.md`, "A drained upgrade"). Its runner
seals a new contract (`public.dig-check.v1`), so the release must also publish a settings version whose `engineContractHash` is the
release's engine seal: `settings:check-runner` refuses the live row otherwise (ENGINE_CONTRACT_HASH_MISMATCH,
apps/runner/src/engine-boot.ts).

Going back. Once this step is applied, the release before cannot run on the database. Its own `migrate()`, which its database
command runs and which the preview kit's every start runs (its prestart `verify`, `deploy/preview-auth-dev/v1/verify-native.ts`),
refuses a database on which a step it does not know changed earlier steps' objects: `MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT
0250_one_check_with_a_proposed_version.sql`; behind it the same code would refuse `POSTCONDITION_DRIFT` for 0137, 0138, 0147, 0196,
0197 and 0206, and `DATABASE_AHEAD_NOT_ACCEPTED NOT_EXPAND`. On the main site its API and runner start without running `migrate()`,
but they would then run on functions the release before never checked, and the release guide forbids it (after a drained upgrade's
migrations "the older release cannot run on the new database"). So the only way back is the database as it was: the online backup
taken just before the step (the drained upgrade's D3), restored, then that guide's "After any restore" before any API starts. What
was written since the backup (debates, digs, versions sent) goes with it. The upload's order therefore is: every debate finished and
the older release stopped (D1, D2), the backup, then the step, then the new release (D3), with no overlap of the two releases; the
older release is started again only before the step, or after that restore.

The release before reads and writes the same through every restated function for a dig with no version sent: run on this schema with
those three refusals lifted (a scratch check, 11 December, the N-1 job's eleven suites of r47), its suites pass. That is why the step's
rows do no harm to a restore's older data, not a way back. While both releases were ever to serve the same database, the older
"Failed steps" tab would answer 503 once any listed dig has a round's turn (its contract caps an attempt at 3); a drained upload has no
such overlap.

A version and the dig's deletion never cross: `submit` and `open_waiting` take the
owner's own lock, then the public page's (0150's order), then the dig's private-content lease in shared mode, which the deletion takes alone and without waiting (0123's prepare,
0247's for a dig), and a dig whose deletion has started (its key's cleanup intent) takes no version. No billing relation or function, so
its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends
0137's, 0138's, 0147's, 0196's, 0197's and 0206's postconditions (`amendsPostconditionsOf`) and has no `replayVerifierSql`: its check is
its postcondition digest, which every later `migrate()` compares. Its behaviour on real rows: `tests/integration/one-check-0250.test.ts`.

Its `previous` is 0249 (the list of public debates by language, an expand step that adds two functions beside 0232's list and touches
nothing this step restates or reads), so its `previous.manifestSha256` is the SHA-256 of `public-listing-languages-forward0249.json`. The
checked Delete of a single dig (0248's `erasure_dig_rule.prepare_private_run_erasure_checked`) and a version never cross: both take the
dig's private-content lease, the Delete alone and without waiting. Until the step is applied anywhere its SQL may still change; after an SQL
edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with this step's manifest). When another step reaches
`origin/dev` before it, set this step's `previous` to that step; when another branch takes 0250 first, renumber this step as 0193's section
says and set `previous` to the step then before it.

## The help chat's settings read by their own rows (0251)

The one hundred and thirty-ninth chain step, after one check for a dig, with a proposed version (0250). The API answers the help chat
only while it reads the help chat's settings as sound, through 0055's `register.read_support_configuration_status()`, on its own
pool that cancels a statement after 700 ms (`createSupportControlPlanePool`). That read's `integrity_valid` also worked out the
hash of the whole register version again (`register._snapshot_sha256`), each row's JSON re-read by the PL/pgSQL canonical parser,
so its cost grew with the whole register. On a register of about a hundred rows and seventy thousand characters it took about one
and a half seconds; the pool cancelled it every time and the help chat stayed off.

- `0251_support_status_read.sql`, `support-status-read-forward0251.json`, `packages/db/src/migration-forward0251.ts`
  (`loadForward0251`, appended last to `STEPS`, `MIGRATION_FORWARD0251_` refusals): `register.read_support_configuration_status()`
  replaced in place, same signature, result columns, owner (`debateai_register_publication_owner`), `SECURITY DEFINER`,
  volatility, search_path and grants (`debateai_runtime` and `debateai_support_config_operator`). `integrity_valid` keeps every
  other term: the marker's schema version, shape, eight fields, target, source and recorded time; the stored row count; the
  sixteen help chat rows; and their own hash (`register._support_snapshot_sha256`) worked out again on every read. The whole
  register's hash is still worked out again where a version is written: 0055's seal guard (`_register_version_seal_guard`)
  refuses a seal whose stored hash differs, and `_assert_register_base_integrity` checks the base before a publication builds on
  it; a sealed version's rows cannot change afterwards (0000's `reject_mutation`, 0056's TRUNCATE guard, 0055's row guard).
- Its closing `DO` block refuses to apply (`SUPPORT_STATUS_READ_DEFINITION_DRIFT`, 42501) where the replaced function's owner,
  definer flag, volatility, search_path or grants are not 0055's.
- Where it is tested: `tests/integration/register-support-publication.test.ts` (a register version of about a hundred rows and
  seventy thousand characters with the help chat's settings on it, read as the API reads it: the read calls the whole register's
  hash not once and the canonical parser only for the sixteen help chat rows, and the API's reader answers AVAILABLE). That file
  and `tests/integration/support-upgrade-catalog.test.ts` also replay 0055's own SQL; 0055 refuses any body of the read but its
  own, so they put 0055's body back first, and the replay that commits runs this step's SQL again after it.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it replaces an earlier function in place, which an expand step
may not do, and it adds no billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`)
as both `previous.verifierSha256` and its own. 0055 is not a chain step, so it declares no amendment, and it has no
`replayVerifierSql`: its check is its postcondition digest (the function whole: owner, definer flag, settings, volatility, body
and ACL), which every later `migrate()` compares.

The release before reads the same columns from the replaced function, so the step can stay applied if the site goes back. It
goes in with a drained upload, as the main-site uploads of `deploy/preview-auth-dev/v1/MAIN-SITE.md` are.

Its `previous` is 0250, so its `previous.manifestSha256` is the SHA-256 of `one-check-with-a-proposed-version-forward0250.json`. Until the
step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner
of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to
that step; when another branch takes 0251 first, renumber this step as 0193's section says and set `previous` to the step then
before it.

## The help chat's saved conversations (0252)

The one hundred and fortieth chain step, after the help chat's settings read by their own rows (0251). Since 0129 the help chat kept
nothing; from this step it saves each conversation, encrypted: what the person wrote, with the passwords, codes and keys the API's
filter recognises masked, and what the chat showed back. Each turn is sealed by the API under the conversation's own data key, and
that key is stored only wrapped under the support master key. Nothing of a message the chat answered with help numbers is saved,
and nothing is saved for a message refused before the chat admits it.

- `0252_help_chat_conversations.sql`, `help-chat-conversations-forward0252.json`, `packages/db/src/migration-forward0252.ts`
  (`loadForward0252`, appended last to `STEPS`, `MIGRATION_FORWARD0252_` refusals).
- A new schema, `support_chat`, owned by the owner of `support.session`, with `support_chat.conversation` (the digest of the token
  the browser holds, the account's `owner_ref` or none, the language, when it started, its last message and its turn count, at
  most 400), `support_chat.conversation_key` (61 bytes, version 1) and `support_chat.turn` (who, how the message was answered,
  when, the sealed text; a turn is never changed), and `support_chat.erasure_audit` (each deletion an operator ran on request: when,
  the operating-system user, the account's owner reference or the conversation's id, how many; never changed). No login holds a
  privilege on any of them; each has the TRUNCATE guard.
- `staff.help_chat_reader`: the members the Owner gave "may read help chats", a permission of its own, kept as 0235's
  `staff.ai_work_reader` is.
- The API's support login (`debateai_support`) calls `resolve`, `append`, `expire_due`, `erase_orphans`, `erase_by_operator`,
  `erase_owner`, `live_owner_count`, `list_wrapped_keys`, `replace_wrapped_key` and `assert_key_coverage`. The 12 months are
  `expire_due`'s own, not a setting's. `append` saves for an account only while it is active, holding the account's row shared
  until it commits; an account's closing marks it suspended first (0178's prepare), so a save and a closing never cross.
  `erase_orphans`, on the same daily pass, deletes conversations whose account's row is gone. `erase_by_operator` is
  `pnpm support:shred --help-chats-owner <owner_ref> --yes` and `--help-chat <id or reference> --yes`.
- The staff owner's doors call `list_internal`, `hold_internal` and `sealed_internal`; the team's doors on the API's billing role
  are `staff.read_help_chats`, `staff.open_help_chat` (the audit row, reason SECURITY_RESPONSE and reference
  `help-chat-read:<id>`, before the sealed turns), `staff.confirm_help_chat`, `staff.read_help_chat_readers` and
  `staff.change_help_chat_reader` (reason GRANT_CHANGE), as 0235's.
- The export worker calls `identity.read_data_export_help_chats`, owned by 0115's export owner, behind 0128's lease gate, which
  reads through `support_chat.export_internal`.
- Its closing `DO` block refuses to apply (`HELP_CHAT_0252_CONTRACT`) where an owner, a definer flag, a search_path or a grant is
  not as above, where PUBLIC holds anything in the schema, or where any login role holds a privilege on its tables.
- Where it is tested: `tests/integration/help-chat-0252.test.ts`.

Nothing in the schema `support` changes: no grant, table or function there. The release before counts the support login's
privileges in that schema exactly at boot (`assertSupportPrincipalRole`), and they are the same, so it still starts on a database
that has this step; it never calls the new functions.

Going back to a release without this step leaves the tables in place and the release before neither saves nor reads them. It also
closes accounts without deleting their saved conversations, and it does not run the daily deletion; the first pass of a release
with this step that becomes current again (the pass runs each time a release becomes current, then daily) deletes the
conversations past their 12 months and those whose account was closed meanwhile (`erase_orphans`).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: a new schema, tables and functions, grants only on new objects,
no earlier CHECK widened (the audit rows use 0085's event GRANT with the reasons SECURITY_RESPONSE and GRANT_CHANGE), and no billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It amends nothing and has no `replayVerifierSql`: its check is its postcondition digest (the
schema's owner and ACL, the twenty-two functions and the five tables whole), which every later `migrate()` compares.

Its `previous` is 0251, so its `previous.manifestSha256` is the SHA-256 of `support-status-read-forward0251.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of
0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that
step; when another branch takes 0252 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## A failed debate keeps its texts (0253)

The one hundred and forty-first chain step, after the help chat's saved conversations (0252). 0139's passage sweep deletes a
debate's whole page texts, its quotes (extracts), its packs and its readers' saved replies once nothing runs on it, and 0139's rule
(`identity.debate_nothing_runs`, as 0197 restated it) counted a FAILED work item as "nothing runs". So a debate that failed lost them
within five minutes, and a Continue could not reuse the web reading already paid for. From this step a debate whose work failed keeps
them for 30 days from when it failed; after that it is swept as before. A continued debate is running again (0139's rule keeps it) and is
swept as usual once it finishes; deleting the debate takes everything as before.

- `0253_failed_debate_keeps_its_texts.sql`, `failed-debate-keeps-its-texts-forward0253.json`, `packages/db/src/migration-forward0253.ts`
  (`loadForward0253`, appended last to `STEPS`, `MIGRATION_FORWARD0253_` refusals):
  - `core.work_item.failed_at`: one nullable column without a default, written when an item is written FAILED by the code that records
    a failure (packages/battery `WorkItemRepository`: the terminal failure, the call budget's, the setup failure, both set-asides; the
    runner's team gate). A reason written again on an item already FAILED keeps the first time; an item a Continue re-opened is dated
    again at its next failure. NULL for an item that never failed and for one that failed before this step: such an item holds nothing.
  - Six functions. Five are owned by the owner of 0139's `identity.wipe_debate_passages` (0115's export owner, as 0139's):
    - `identity.failed_debate_passage_hold()`: the 30 days, the one place the length is written. No login's.
    - `identity.failed_debate_holds_passages(uuid)`: a work item of the debate is FAILED and failed within the 30 days. No login's.
    - `identity.debate_nothing_runs_after_hold(uuid)`: 0139's rule called as it is, and no recent failure holds the debate, in one
      statement. Every other case of the rule (the month pause, a page added to researched, the private and public dig holds) is the
      rule itself. No login's.
    - `identity.wipe_debate_passages_after_hold(uuid,text)`: STILL_RUNNING for a live debate within its hold, else 0139's deletion
      called as it is, under the same per-run lock. Granted to `debateai_rls_all_accounts` alone, as 0171 left 0139's.
    - `identity.read_debates_holding_passages_after_hold(integer)`: 0139's list with the new rule. Granted to
      `debateai_rls_all_accounts` alone.
  - Its `DO` block gives the five functions that owner and refuses to apply (`FAILED_DEBATE_KEEPS_TEXTS_OWNER_UNABLE`, 42501) where
    that owner could not read the work items' `run_id`, `state` and `failed_at`, or run 0139's rule, deletion and the readers they use.
    It runs `EXECUTE`, so it carries a `-- n1: reviewed <reason>` line.
  - The runner of the release that carries it calls the last two in place of 0139's (`packages/db/src/passage-retention.ts`). 0139's
    rule, deletion and list stay as they are; a runner of the release before keeps sweeping with them until it stops.
  - The sixth, `ledger.call_waived_attempts_of_run(uuid)`: 0165's `ledger.call_waived_attempts` for one run instead of one owner, owned by its
    owner (`debateai_staff_security_owner`, the one role that reads 0165's table) and granted to `debateai_rls_all_accounts` alone (only
    the runner's ceilings read it; no request login may). The run's
    own ceilings (packages/budget: its money and its attempts) leave out a charge the site took over, so a call made again because the
    sweep took its answer, or an earlier copy's call bought again, is counted against them once; the site's day still counts it.
- Its behaviour on real rows: `tests/integration/failed-debate-keeps-texts-0253.test.ts` (every writer of FAILED dates it, a reason
  written again keeps the first date, a failure after a Continue is dated anew; a failed debate held at once and at 29 days, swept at 31;
  an undated failure held by nothing; a continued debate held while it runs and swept once done; a paused debate held as before; a failed
  dig held for its 30 days, then swept even with its rewrite unwritten; a deleted debate leaving nothing; who may call the functions;
  the step applied twice). `tests/integration/r22-foundation-database.test.ts` pins the same rule beside 0139's other cases.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one nullable column the release before never names (its writes leave
it NULL, which reads as before) and six new functions it never calls; no earlier table, trigger, function or grant changes. No billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest
(the functions' owner, definer flag, settings, volatility, body and ACL, and the column's type, nullability, default and comment), which
every later `migrate()` compares.

The database step goes first and can be applied beside the serving release: the release that reads the hold calls functions only this
step creates and writes a column only this step adds. The release before never names either, so the step can stay applied if the site
goes back. Until the last runner of the release before stops, its sweep keeps deleting a failed debate's passages at once, as today.

Its `previous` is 0252, so its `previous.manifestSha256` is the SHA-256 of `help-chat-conversations-forward0252.json`. Until
the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of
0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step;
when another branch takes 0253 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## A failure says what and where (0254)

The one hundred and forty-second chain step, after a failed debate keeps its texts (0253). When a debate or a dig failed
on our side, its first failure, before its one automatic retry, left one journal line with two ids, and its second left a work item
reason that named a code from the runner's fixed list or `UNRECOGNIZED_DOMAIN_ERROR`. Nothing recorded the step, the call or the place
in our program, and a prompt our own check refused before it was sent existed nowhere. From this step each failure says what and where,
and the refused prompt is kept with the debate.

- `0254_failure_says_what_and_where.sql`, `failure-says-what-and-where-forward0254.json`, `packages/db/src/migration-forward0254.ts`
  (`loadForward0254`, appended last to `STEPS`, `MIGRATION_FORWARD0254_` refusals): two tables and eight functions.
  - `core.run_failure`: one row per failure of a run's work, appended in the transaction that parks the work item for its retry or
    records it FAILED (packages/battery `WorkItemRepository.parkForRetry` and `recordTerminalFailure`, inside a savepoint, so a row the
    database refuses never stops them), or on its own when neither took (`recordUnsettledFailure`, outcome `NOT_RECORDED`). Every other
    writer of FAILED writes one too, with the reason written as its code and no step, call or place: a set-aside and the backstop
    (`RUN_SET_ASIDE:…`), a step's tries used up (`CALL_BUDGET_EXHAUSTED`), a setup that did not finish (`RUN_SETUP_FAILED:…`: the API
    writes its FAILED on its request login, which may not run the writer, so it writes the row once that has committed, on its system
    login, cross-account site X42) and the runner's team gate (on its own statement right after). Its running number per run, when,
    the outcome, the code (a typed error's own code when it is on the runner's list, `apps/runner/src/recorded-codes.ts`, else the
    runner's bounded diagnostic), the step and the path (a path debate's or a dig's FINDING_SOURCES, ARGUING or CHECKING), the call-site key, the place
    (at most eight `file:line function` frames of our own code, 2 KiB, never the error's message) and the id of the refused prompt
    kept for it, which no wipe or later number reuses. Never changed: `core.reject_run_failure_change()` refuses an UPDATE or a DELETE (`RUN_FAILURE_APPEND_ONLY`). No login
    has any right on it.
  - `identity.refused_prompt`: a prompt our own check refused before it was sent (the passage record's swap, the gateway's frame door,
    its sent form, its input line), as it was handed to the check, sealed under the debate's key (carrier `identity.refused_prompt`, the
    attestation bound to `prompt_id` by 0132's `identity.enforce_web_evidence_content`), with its code and call-site key. The first five
    of a run keep the prompt (`refused_prompt_kept_check`), later ones up to 200 the code and the key only, and past 200 nothing. It goes
    with the debate's page texts and with the debate: `identity.guard_refused_prompt()` lets a row go only when its run's attestation
    secret is gone, its account is gone, its private content is no longer live, or nothing runs on it and no failure of it in the
    last 30 days holds its texts (0253's `identity.debate_nothing_runs_after_hold`, 0139's rule with the failed debate's hold: a
    failed debate keeps its refused prompts as long as its page texts), and refuses an UPDATE (`REFUSED_PROMPT_APPEND_ONLY`). Its foreign key names its run's attestation
    secret ON DELETE CASCADE: every deletion of a debate removes that secret when it marks the run (0040, 0110, 0123, 0126, 0178, 0247's
    digs, and 0248 through 0247), so no new erasure function is needed and the erasure login's attested list is unchanged. It is not in
    the person's data export, as no prompt is. No login has any right on it.
  - The runner's writers, on `debateai_rls_all_accounts` (the API's system login runs `core.record_run_failure` too, for a setup
    failure): `identity.read_refused_prompt_room(uuid)`, asked first (PROMPT, COUNT,
    FULL, NOT_LIVE), so a prompt is sealed and sent only when it would be kept; `core.record_run_failure` (`RUN_FAILURE_INPUT_INVALID` for a work item of
    another run) and `identity.record_refused_prompt` (STORED, COUNTED, FULL, NOT_LIVE; `REFUSED_PROMPT_INVALID`), the latter under the
    run's web-evidence lock as 0132's writers. The passage sweep's, on the same login: `identity.read_debates_holding_refused_prompts(integer)`, the
    debates holding refused prompts on which nothing runs and no failure of the last 30 days holds the texts, or that are no live
    private debate (`REFUSED_PROMPT_WIPE_INVALID` out of 1 to 500), then `identity.wipe_refused_prompts(uuid)` for each, under that run's lock and asking again, one run per call so a lock is held
    only for its own statement.
  - `core.read_run_failures(integer,integer)`, no login's: the runs with a failure in the last 1 to 90 days, each with its failures and
    its refused prompts' ids, numbers, codes and keys (`RUN_FAILURES_INPUT_INVALID`), for a later Team page door to call as its owner.
- A failure before this step has no row, and a debate with no refused prompt has none: every reader answers nothing for it. Ids, codes,
  keys and positions only in plain columns. Its behaviour on real rows: `tests/integration/failure-says-what-and-where-0254.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new tables and eight new functions the release before never reads,
writes or calls; no earlier table, function, CHECK or grant changes (0132's content check, 0132's `identity.web_evidence_run_owner` and
0253's `identity.debate_nothing_runs_after_hold` are called, not changed; the two foreign keys add only the database's internal triggers); no
billing relation or function is added, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. Its one `-- n1: reviewed <reason>` line stands before the block that gives its two tables and eight
functions the owner of 0139's deletion (0115's export owner, as 0253 does for its functions) and refuses to apply
(`FAILURE_SAYS_WHAT_AND_WHERE_OWNER_UNABLE`) where that owner could not read the work items, the attestation secrets and the accounts, or
run 0253's reading of 0139's rule (`identity.debate_nothing_runs_after_hold`) and 0132's owner read, or where the runner's role (`debateai_runtime`) could not reach the two schemas; the contract
block after it checks that the cross-account marker, and no other login, may run each writer; its triggers are on its own new
tables. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag,
settings, volatility, body and ACL; the tables' owner, ACL, columns, constraints, indexes and triggers), which every later `migrate()`
compares. It is replay-safe in the repository's form, and its integration test applies it a second time.

The database step may go first, beside the serving release: the release that writes the rows calls functions only this step creates,
and the release before never calls them, so the step can stay applied if the site goes back. A release that writes the rows on a
database without the step loses nothing else: each row is written in a savepoint of its own and refused alone, and a refused prompt that
cannot be stored is one journal line.

Its `previous` is 0253, so its `previous.manifestSha256` is the SHA-256 of `failed-debate-keeps-its-texts-forward0253.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0254 first, renumber this step as 0193's section says and set `previous` to the step
then before it.

## Nothing typed at Start (0255)

The one hundred and forty-third chain step, after a failure says what and where (0254). A dig on a public debate goes public with no check only when the person typed
nothing in it and it read no web page (0250's NOTHING_NEW). Whether the person typed anything is decided once, at Start, by the API,
from what the server holds; until this step that decision lived only in the runner's sealed copy of the page, which the database
cannot read. This step makes it one fact of the database, and 0250's verdict requires it.

- `0255_nothing_typed_at_start.sql`, `nothing-typed-at-start-forward0255.json`, `packages/db/src/migration-forward0255.ts`
  (`loadForward0255`, appended last to `STEPS`, `MIGRATION_FORWARD0255_` refusals).
- `identity.dig_pick_set.nothing_typed` (boolean, required, default false): true only when Start found nothing typed. Every set
  written before this step, by the release before, by a private dig (0135's writer) or for the server's own carry-on dig reads false
  (typed). 0135's guard refuses every UPDATE of the set, for every role, so the fact never changes after the join.
- `identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)`: 0137's writer word for word as 0171 left it (the request owner's check
  first), with the decision stored in the same INSERT as the set; it refuses true beside a pick that is not an AI suggestion
  (`DIG_PICKS_INVALID`), and a second write changes nothing (ALREADY). Owned as 0137's writer; only the API's billing role may run it.
  0137's three-argument writer stays for the release before and writes false.
- `dig_check.read_nothing_typed(uuid)`: the runner's read (false with no set), owned as 0250's functions, on the cross-account marker.
- `dig_check.record_verdict` (0250's, restated): NOTHING_NEW also needs the dig's set to say `nothing_typed`, beside 0250's re-check of
  the pick authors and the web rows.
- `dig_check.record_page_unchecked` (0250's, restated): a text above a NOTHING_NEW dig is recorded as copied unchecked only while the dig
  has no web search, page or extract; otherwise NOT_NOTHING_NEW, and the API's sweep sends the text through the publication check.
- Its closing `DO` block refuses to apply (`NOTHING_TYPED_0255_DRIFT`) where the column, the set's guard, an owner, a definer flag, a
  search_path or a grant is not as above, or where any login may write or change the set directly.
- Where it is tested: `tests/integration/nothing-typed-0255.test.ts` (and `tests/integration/one-check-0250.test.ts`, whose "nothing
  new" case now stores the decision).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it restates two of 0250's functions in place and adds a column with a
default to 0135's table, so its `amendsPostconditionsOf` names 0135 (`column_added`, `identity.dig_pick_set`, `nothing_typed`) and 0250
(`function_definition`, the two functions). The release before keeps working on it: it never names the column, so its writers store
false, and its runner's NOTHING_NEW is then refused and the dig checked. No billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check
is its postcondition digest (the column, the set's guard trigger and the four functions whole), which every later `migrate()` compares.

Its `previous` is 0254, so its `previous.manifestSha256` is the SHA-256 of `failure-says-what-and-where-forward0254.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step and recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's
name and `version`, the loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal
above, and the tests that name the file).

## A private copy of a public debate (0256)

The one hundred and forty-fourth chain step, after nothing typed at Start (0255). A person on a paid plan may dig on a public debate and
keep it to themselves. Such a dig changes nothing on the public page: it lands on the person's own private copy of that debate, one copy
per person and public debate, which grows with each dig made on it. On the copy a dig rewrites its path, climbs through the paths above it
and writes a new main answer, on the copy only. The copy is the private thing, not each dig. This step adds the store and its doors;
nothing calls them yet.

- `0256_private_copy.sql`, `private-copy-forward0256.json`, `packages/db/src/migration-forward0256.ts` (`loadForward0256`, appended last
  to `STEPS`, `MIGRATION_FORWARD0256_` refusals).
- A schema of its own, `held_copy`, owned by the migration executor; its tables and functions are owned by the owner of 0137's
  contributions. Tables: `held_copy.copy` (the copy: publication, the page moment it rests on, its version, its first dig; one live copy
  per person and page), `held_copy.dig` (each dig on it: order, parent, level, the copy's version, "holds private text"), `held_copy.turn`
  and `held_copy.line_update` (the copy's own line, in the shape of 0138's public turn and row), `held_copy.answer` (its main-answer
  versions), `held_copy.input` (each dig's own paths), `held_copy.material` (what the dig's AI reads at Start) and `held_copy.finished`.
  Every text is sealed under the key of the dig that wrote it (0132's content check on each table that holds one).
- The API's, on `debateai_billing_runtime`, each only inside the person's own signed-in request: `held_copy.join_dig` (the copy made or
  reused, the dig joined, under the public tree's own lock `identity:public-tree:<publication>`: JOINED, ALREADY, NOT_OWNED, NOT_PUBLIC,
  HIDDEN, CONFLICT, NOT_A_DIG (no dig mark), NOT_FRESH (picks or ended work already), PARENT_UNKNOWN (also a public dig staff took off the
  page), NEWER_THAN_COPY, TOO_DEEP, NOT_LIVE),
  `held_copy.record_picks` (into 0135's tables as 0255's writer stores them; "nothing typed" refused for a dig that holds private text,
  `HELD_COPY_NOTHING_TYPED_REFUSED`), `held_copy.record_material`, `held_copy.read_own_copy` (the copy, its state OPEN, UNDER_REVIEW or
  TAKEN_DOWN, its digs in order and, while open, its rows) and `held_copy.delete_copy` (the one Delete: the whole copy with every dig on
  it; RUNNING while a dig of the copy runs).
- The runner's, on `debateai_rls_all_accounts`: `held_copy.read_dig`, `held_copy.read_material`, `held_copy.record_input`,
  `held_copy.read_input`, `held_copy.read_line`, `held_copy.read_answers`, `held_copy.read_climb_next`, `held_copy.take_turn`,
  `held_copy.read_turn`, `held_copy.record_update`, `held_copy.record_answer`, `held_copy.mark_finished`, `held_copy.read_unfinished`; and
  `held_copy.take_down` for the later take-down sweep (only once the page is no longer public). The export worker's:
  `held_copy.read_data_export`. Helpers no login runs: `held_copy.guard_record`, `held_copy.page_state`, `held_copy.line_front`,
  `held_copy.line_json`, `held_copy.answers_json`, `held_copy.digs_json`, `held_copy.copy_running`, `held_copy.mark_deleted`.
- Insert only (`HELD_COPY_APPEND_ONLY`, read from no setting): a copy may only be marked deleted, once, by the transaction that marks it,
  which then takes every text of the copy and its digs' picks in 0135's tables (inside 0171's `dig_picks` scope). What stays, with no
  text: the copy's and its digs' rows, naming the dig runs, and the dig runs themselves; each run's own deletion removes its attestation
  secret, which takes its row (`ON DELETE CASCADE`), the copy with its first dig's. Closing the account takes every row (owner_ref
  `ON DELETE CASCADE`). No erasure grant: the cascades do it. After a take-down no door writes on a copy or reads its material.
- Two hard requirements on the pull requests that use the step. (1) The Delete route must not ship before a run-deletion entry point for a
  copy's dig debates exists: 0248's rule refuses a marked dig today, and deleting the copy deletes everything of it in one press, the dig
  debates included. (2) A dig of a copy is never also a public contribution: `held_copy.join_dig` refuses a run already in the public tree,
  but 0147's `identity.join_public_tree` does not look at this schema, and a guard on `identity.public_contribution` would change 0137's
  postcondition digest (an amendment the release before refuses, so not an expand step). Until a later drained step makes
  `join_public_tree` refuse such a run itself, the API's Start must refuse a public join for any run `held_copy.read_dig` finds on a copy.
- `held_copy.copy.version` stays 1 until "bring my copy up to date" (a later step), which raises it and restates the guard to allow that.
- Nothing outside the schema names it; `tests/architecture/private-copy-0256-contract.test.ts` fails if a function of another step, or a
  public module of the API or the runner, does.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_0256_DRIFT`) where the schema, an owner, a definer flag, a search_path, a guard,
  a content check, a cascade or a grant is not as above, or where any login holds a right on a table.
- Where it is tested: `tests/integration/private-copy-0256.test.ts` (its "applied again" case does as 0255's: `migrate()` again replays the
  step by its receipt and postcondition; the SQL never runs twice in the chain).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new
objects their owner. Nothing earlier changes, so it amends no postcondition. No billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check
is its postcondition digest (the schema, the eight tables and the twenty-eight functions whole), which every later `migrate()` compares.

Its `previous` is 0255, so its `previous.manifestSha256` is the SHA-256 of `nothing-typed-at-start-forward0255.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and
recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the
loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests
that name the file).

## Failed tasks and Reopen (0257)

The one hundred and forty-fifth chain step, after a private copy of a public debate (0256). A debate or a dig that stopped on our side
gets its one automatic retry, then its person may press Continue twice; after that its page offered nothing, and nobody, the team
included, could start it again. From this step the team sees every debate and dig that stopped, presses Reopen once the cause is fixed and the person's
own two Continues are used, and the person may ask for one email when it has finished; each failure of ours is emailed to support, and
failure rows are kept 12 months.

- `0257_failed_tasks_list_and_reopen.sql`, `failed-tasks-list-and-reopen-forward0257.json`, `packages/db/src/migration-forward0257.ts`
  (`loadForward0257`, appended last to `STEPS`, `MIGRATION_FORWARD0257_` refusals): three tables, twenty-two new functions, and 0254's
  `core.reject_run_failure_change()` restated.
  - `core.reject_run_failure_change()` (0254's, restated, declared as an amendment of 0254, field `function_definition`): a DELETE of a
    failure row older than 12 months passes; every UPDATE and every younger DELETE is still refused (`RUN_FAILURE_APPEND_ONLY`). No login
    holds DELETE on the table, so only `core.retire_run_failures` ever asks.
  - `core.team_reopen`: one row per team press that did something (REOPENED, with the `core.work_item_reopen` number it made; WAITING,
    its person's month had no room, with when room is expected back if known and when the sweep last looked at it; DROPPED, a waiting
    one that ended without a re-open, with why). `core.guard_team_reopen()` keeps what a press is (`TEAM_REOPEN_FIXED`) and lets a row
    go only 12 months on (`TEAM_REOPEN_KEPT`).
  - `identity.finished_mail_wish`: the person's tick "Email me when it has finished", one row per account per debate or dig, removed when
    unticked; its account's cascade and its run's attestation secret ON DELETE CASCADE take it with the account and with every deletion
    of the debate, as 0254's refused prompt. No address. In the person's data export (`identity.read_data_export_finished_mail_wishes`).
  - `core.run_failure_mail`: the support email of one failure row (QUEUED, SENT, FAILED after eight tries, or SKIPPED: written before this
    step, an upload's set-aside, a stop that is not ours, a failure recorded nowhere, or waiting more than 7 days, `TOO_OLD`), with its
    claim, its tries and when the next may start (2, 4, 8 … minutes, as 0198's), and the claims of its UTC day; it goes with its failure
    row (ON DELETE CASCADE); `core.guard_run_failure_mail()` keeps which failure a row is (`RUN_FAILURE_MAIL_FIXED`). Every failure row
    already there when the step applies is written SKIPPED (`BEFORE_STEP`).
  - The team's three doors, on `debateai_billing_runtime`, owned by `debateai_staff_security_owner` (0242's who-may rule: the Owner, or
    a member given "may read AI work" while the server offers the reading): `staff.read_failed_tasks` (the list, through
    `core.failed_tasks_list_internal` and `core.failed_run_facts_internal`), `staff.read_failed_run_reopen` (one debate's facts, its
    owner for the API's room check) and `staff.reopen_failed_run` (the press, through `core.reopen_failed_run_internal`: 0168's own
    `core.continue_failed_run` asked with the debate's own owner, past the person's limit of two, after 0168's other refusals read as
    `core.failed_run_blocked_internal` reads them; refused while the person may still press Continue, CAN_CONTINUE, since a team Reopen
    that failed would use up one of theirs; at most five team presses per work item, none while one runs; a press of "Reopen all" waits
    for one lock and starts nothing once 20 team Reopens started in the last minute, BULK_FULL; the audit row GRANT, reason
    SECURITY_RESPONSE, reference `failed-run-reopen:<run>`, written and checked before the answer).
  - The API's sweeps, on `debateai_rls_all_accounts`: `core.read_waiting_reopens` (the presses the sweep looked at longest ago first, each
    marked as looked at, so a press whose person has room never waits behind others), `core.take_waiting_reopen` and
    `core.drop_waiting_reopen`; `identity.claim_finished_mails`, `identity.read_finished_mail` and `identity.complete_finished_mail`
    (0198's shape: once the newest work item is DONE); `core.claim_run_failure_mails` (the newest failure first, at most 20 claims a UTC
    day) and `core.complete_run_failure_mail`, with `core.run_stop_is_ours`, the API's own rule for "is the stop ours" (stopIsOurs)
    restated word for word; `core.retire_run_failures` (rows older than 12 months).
  - The person's tick, on `debateai_billing_runtime` inside the person's own request: `identity.wish_finished_mail` and
    `identity.read_finished_mail_wish`.
- No grant on 0254's `core.read_run_failures` is made: the list reads `core.run_failure` through 0257's own reader, owned by the owner of
  0254's rows. Its behaviour on real rows: `tests/integration/failed-tasks-0257.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it restates 0254's guard in place, so its `amendsPostconditionsOf`
names 0254 (`function_definition`, `core.reject_run_failure_change()`). The release before keeps working on it: it never deletes a failure
row, and every UPDATE and every younger DELETE is refused as before. Everything else is new and never read, written or called by the
release before (0168's `core.continue_failed_run` and `core.read_run_continue` and 0207's `ledger.ai_cost_roots` are called by their own
owner; the foreign keys add only the database's internal triggers); no billing relation or function is added, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. Its one `-- n1: reviewed <reason>` line
stands before the block that gives its tables and nineteen functions the owner of 0254's failure rows and refuses to apply
(`FAILED_TASKS_OWNER_UNABLE`) where that owner could not read or call what they do. It has no `replayVerifierSql`: its check is its
postcondition digest (its tables, and its functions with the restated guard), which every later `migrate()` compares. It is replay-safe in
the repository's form, and its integration test applies it a second time.

The upload: the step is drained, as 0250's and 0255's are, so it is applied in the same stopped upload as they are and costs no extra stop:
no debate runs while it applies. The API's sweeps of the release that carries it start on their own; set `LATE_WORK_NOTICE_TO` for the
support emails (none set: none sent, the team page still lists every failure).

Its `previous` is 0256, so its `previous.manifestSha256` is the SHA-256 of `private-copy-forward0256.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest. When another
step reaches `origin/dev` before it, set this step's `previous` to that step; when another branch takes 0257 first, renumber this step
as 0193's section says and set `previous` to the step then before it.
## The failed task's door and the team alarms (0258)

The one hundred and forty-sixth chain step, after failed tasks and Reopen (0257). Two things for the Team page's "AI problems"
tab: a door to the content of a debate or a dig that stopped on our side, and the team alarm lines kept as rows.

- `0258_failed_task_door_and_team_alarms.sql`, `failed-task-door-and-team-alarms-forward0258.json`,
  `packages/db/src/migration-forward0258.ts` (`loadForward0258`, appended last to `STEPS`, `MIGRATION_FORWARD0258_` refusals): three
  tables and fourteen functions.
  - The door extends 0235's reading of AI work, with the same who-may (the Owner; a member the Owner allowed to read AI work, while the
    server offers the reading), the same unlock (the independent alert) and the same order: the checks, the opening's row, the staff
    audit row (0085's GRANT by the staff member who opened, reason SECURITY_RESPONSE, reference `failed-task-read:<run>:<kind>:<item>`,
    `FAILED_TASK_NOT_AUDITED` if it is missing), then the sealed item handed to the API, which opens it under the debate's own key
    (cross-account site X45), then the confirmation. It opens what 0235 cannot: the message sent to an AI (`ledger.call_prompt`, by its
    attempt), an AI's reply of the task (`ledger.raw_artifact`), a page's text with its quotes (`identity.web_page_text` and
    `identity.web_extract`) and the message our own check stopped (0254's `identity.refused_prompt`), one item per opening. For failed
    tasks only: the run's newest work item is FAILED, written FAILED less than 0253's 30 days ago, with a 0254 failure row for that work
    item; the API judges whether the stop was ours (`stopIsOurs`) and hands the reason it judged in, and the opening refuses when the
    work item no longer carries it; the opening and the confirmation also judge the stop again with 0257's `core.run_stop_is_ours` and
    the API's lists of stops that are not ours, which may not be left out (`NOT_OURS`). Off means off: a person who turned "Help us improve" off (0235's `identity.improve_setting`) has
    nothing opened (`TURNED_OFF`), at the opening and at the confirmation, and nothing of what the task holds listed: only its stop's
    codes and times. A debate erased, its key gone, its account closed or closing, or in other hands is one refusal, `GONE`. The
    confirmation also refuses (`NOT_FAILED`) when the work item failed again, was continued or changed its stop since the opening.
    - `identity.failed_task_opening`: one row per opening while it is made (the operation, the account, the run, its work item with
      when it failed and its stop, the kind and id of the item, the staff member, when); immutable, gone after an hour or with its account. 0235's `identity.ai_work_opening`
      could not take these kinds without widening its CHECK, which an expand step does not do.
    - `identity.failed_task_state_internal(uuid)`, `identity.failed_task_items_internal(uuid)`, `identity.failed_task_open_internal`,
      `identity.failed_task_sealed_internal`, `identity.failed_task_confirm_internal`: the inner functions, the staff owner's to call.
    - `staff.list_failed_task_content`, `staff.open_failed_task`, `staff.confirm_failed_task`: the doors, on the API's billing role.
  - The team alarms: `core.team_alarm`, one row per alarm (when, its name, the run its facts name, the facts exactly as the journal line
    carries them, at most 2 KiB, and RUNNER or API), never changed and deleted only once 90 days old (`core.guard_team_alarm()`,
    `TEAM_ALARM_APPEND_ONLY`; `core.team_alarm_keep()` is the one place the 90 days are written); `core.team_alarm_day`, per UTC day and
    alarm name, the rows listed and the alarms only counted. `core.record_team_alarm(text,uuid,jsonb,text)` (LISTED, or COUNTED past 200
    rows of one name or 2,000 in all that day; `TEAM_ALARM_INVALID` for a fact that is not a code, an id, a whole number or a yes or no)
    and `core.retire_team_alarms(integer)` on `debateai_rls_all_accounts` (the runner's login and the API's system login, through their
    background writers, packages/db `team-alarm-rows.ts`); `core.team_alarm_list_internal(integer,boolean)` and the door
    `staff.read_team_alarms` on the API's billing role, under the late-work list's rule, a member's list without the facts that are
    amounts of money (names ending in `Micros`).
- Ids, codes, counts and times only in plain columns. Its behaviour on real rows:
  `tests/integration/failed-task-door-and-team-alarms-0258.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three new tables and fourteen new functions the release before never
reads, writes or calls; no earlier table, function, CHECK or grant changes (0235's `staff.ai_work_access_internal`, 0085's
`staff.record_mutation`, 0253's `identity.failed_debate_passage_hold`, 0040's `core.run_private_content_is_live` and 0257's
`core.run_stop_is_ours` are called, not changed); no billing relation or function is added, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as
both `previous.verifierSha256` and its own. Its one `-- n1: reviewed <reason>` line stands before the block that gives its three tables
and ten inner functions the owner of 0139's deletion (as 0254 does) and refuses to apply (`FAILED_TASK_DOOR_OWNER_UNABLE`) where that
owner could not read what the door reads, read past row security the rows it reads, or run 0253's hold and 0040's liveness; the four
doors are the staff owner's, as 0235's are; the contract block after it checks the tables' guards, that no login has any right on them,
and that each function has exactly the one caller it is meant for. It amends no earlier step and has no `replayVerifierSql`: its check
is its postcondition digest, which every later `migrate()` compares. It is replay-safe in the repository's form, and its integration test
applies it a second time.

The database step may go first, beside the serving release: the release before never calls its functions and writes no alarm row,
which only means no alarm of that release is listed. The release that carries it writes alarm rows from a background queue that drops a
row (and counts it in one journal line) when the database refuses it, so a database without the step loses nothing else.

Its `previous` is 0257, so its `previous.manifestSha256` is the SHA-256 of `failed-tasks-list-and-reopen-forward0257.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step; when
another branch takes 0258 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## A report's story served not checked (0259)

The one hundred and forty-seventh chain step, after the failed task's door and the team alarms (0258). A report is written in two checked
steps, its answer and then its story. When the second AI that checks the story could never be asked, because our own 100,000-token line on
the checker's packet refused the call before anything was sent (`StoryCheckNeverAsked`, packages/story `path-final.ts`), the story the
person had paid for was thrown away and the version kept its answer alone. From the release that carries this step and 0260 that story is
served, and the report says that a second AI could not check it, as a debate's own story does with its reservation code `NOT_CHECKED`. A
story a checker answered (accepted, or found fault with) is stored exactly as before. The report's own row cannot say "not checked" apart
from a story a checker objected to, and the columns and CHECKs of 0136's and 0147's tables are pinned by those steps' postconditions (and
0169's amendments), so the mark is a row of its own beside the report.

- `0259_report_story_served_not_checked.sql`, `report-story-served-not-checked-forward0259.json`,
  `packages/db/src/migration-forward0259.ts` (`loadForward0259`, appended to `STEPS`, `MIGRATION_FORWARD0259_` refusals): two tables
  and their guard.
  - `identity.report_story_not_checked` and `identity.public_report_story_not_checked`: one row per private report (0136's
    `identity.investigation_report`) or report on a public debate (0147's `identity.public_report`) whose story was served not checked,
    keyed by the report's id with a foreign key to it ON DELETE CASCADE, with the code that kept the checker from being asked and when.
    No new erasure function is needed. No login has any right on them. They are not in the person's data export: a mark is a code about
    how the site served a report, which the person reads on the report itself.
  - `identity.guard_report_story_not_checked()`, on both: a mark only for a written report (READY or READY_WITH_RESERVATION) whose story
    is kept with a reservation, whoever writes it (`REPORT_STORY_MARK_INVALID`; the report's row is written first in the same
    transaction); an UPDATE and any DELETE but the cascade's refused (`REPORT_STORY_MARK_APPEND_ONLY`), so a mark goes only with its
    report, whatever deletes the report (its closing, its account, its debate).
- Its writers and readers are 0260's (`identity.record_investigation_report_with_checks`, `identity.record_public_report_with_checks`,
  `identity.read_report_checks`, `identity.read_public_debate_report_outcomes_v3`), which carry the report's answer's mark too: the step
  creates no function but the guard, so nothing it adds stands unused once 0260 is applied. A report written before this step, or by the
  release before it, has no mark and reads as before. Ids, codes and times only in plain columns. Its behaviour on real rows:
  `tests/integration/report-story-not-checked-0259.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new tables and their guard, which the release before never reads or
writes; no earlier table, column, CHECK, function or grant changes (the two foreign keys add only the database's internal triggers to
0136's and 0147's tables, which their digests leave out); no billing relation or function is added, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. Its one `-- n1: reviewed <reason>` line stands
before the block that gives each table the owner of the report table its key names and the guard the private mark's owner; the guard
runs as whoever writes a mark, and 0260 refuses to apply where its writers' owners could not read the report's row or write the mark. The
contract block checks the tables' guards and foreign keys and that no login may touch the tables or run the guard. It amends no earlier
step and has no `replayVerifierSql`: its check is its postcondition digest (the guard's owner, settings, volatility, body and ACL; the
tables' owner, ACL, columns, constraints, indexes and triggers), which every later `migrate()` compares. It is replay-safe in the
repository's form, and its integration test applies it a second time.

The step is additive: the release before never reads or writes its tables, so it could go first beside that release. It is uploaded with
0260, which comes right after it in the same drained upload (0260's section).

Its `previous` is 0258, so its `previous.manifestSha256` is the SHA-256 of `failed-task-door-and-team-alarms-forward0258.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest) and then 0260's `previous.manifestSha256`. When another step reaches `origin/dev`
before it, set this step's `previous` to that step; when another branch takes 0259 first, renumber this step as 0193's section says and
set `previous` to the step then before it.

## A dig's rewrite and a report's answer served not checked (0260)

The one hundred and forty-eighth chain step, after a report's story served not checked (0259). A report's story whose checker could never
be asked (our own 100,000-token line refused the checker's call before anything was sent) is served and marked in 0259's tables. A dig's
rewritten answer of a path, a public dig's own rewrite and a report's own answer are checked the same way, but their rows could not be
stored without a checker: 0134's `path_rewrite_outcome_shape`, 0138's `path_update_outcome_shape` and 0136's `investigation_report_shape`
require every written row to name the checker that passed it. This step loosens exactly those three rules by a mark on the row itself, and
nothing else in them.

- `0260_rewrite_and_answer_served_not_checked.sql`, `rewrite-and-answer-served-not-checked-forward0260.json`,
  `packages/db/src/migration-forward0260.ts` (`loadForward0260`, appended last to `STEPS`, `MIGRATION_FORWARD0260_` refusals).
  - Four nullable columns, the code that kept the checker from ever being asked: `identity.path_rewrite.not_checked`,
    `identity.path_update.not_checked` (a public dig's own rewrite), `identity.investigation_report.answer_not_checked` and
    `identity.public_report.answer_not_checked`, each with a CHECK on its code's shape. No row is rewritten or filled.
  - `path_rewrite_outcome_shape`, `path_update_outcome_shape` and `investigation_report_shape`, same names, every clause as before but the checker's: a written row
    names its checker or is marked, never both (`(checker_lineage IS NULL) = (… IS NOT NULL)`), and only a row kept with a reservation
    (READY_WITH_RESERVATION) is marked. "No checker" is impossible without the mark, the mark impossible with a checker. Validated: every
    stored row names its checker and none is marked. A report on a public debate never had to name its checker;
    `public_report_answer_not_checked_check` lets its mark stand only with a reservation and no checker (`outcome IS NOT DISTINCT FROM`,
    so a row still being written, its outcome NULL, carries none). The other three tables' outcomes are never NULL.
  - Six writers on `debateai_rls_all_accounts`, each the writer it twins word for word with the mark:
    `identity.record_investigation_report_with_checks` and `identity.record_public_report_with_checks` (0169's, with 0259's story mark
    kept in 0259's table in the same transaction), `identity.record_path_rewrite_with_check`,
    `identity.record_path_rewrite_in_line_with_check` (0169's), `identity.record_path_rewrite_attempt_with_check` (0197's) and
    `identity.record_public_path_update_with_check` (0169's writer of a public dig's line; the mark only on the dig's own turn, PUBLIC_DIG,
    never on a climb's). A mark the rules refuse is refused before anything is written (`INVESTIGATION_REPORT_RECORD_INVALID`,
    `PUBLIC_REPORT_INVALID`, `PATH_REWRITE_INVALID`, `PATH_UPDATE_INVALID`).
  - `identity.path_rewrite_entry_json`, 0197's shape of a turn and its row, restated in place with `not_checked` (whether the row is
    marked), so a dig's page and its map carry it; the data export's reader returns it too, and the archive leaves it out
    (`DIG_KEEP_COLUMNS`), as it leaves out 0259's mark.
  - The readers: `identity.read_report_checks(uuid,uuid)` on the API's billing role (0136's owner rule: each report whose story or answer
    was served not checked) and `identity.read_public_debate_report_outcomes_v3(uuid)` on the runtime role (0206's rows with both marks).
  - `dig_check.record_verdict`, 0255's, word for word (NOTHING_NEW still needs 0255's `identity.dig_pick_set.nothing_typed` for the dig,
    beside the pick-author and web-row checks), with one more clause: a dig whose own rewrite carries the mark never takes NOTHING_NEW
    (`NOT_NOTHING_NEW`), so the one check reads a text no AI read. The runner skips that shortcut for such a row too (`nothingNewCameIn`).
    0255's `record_page_unchecked` is left as 0255 restated it.
- A public dig's own rewrite served not checked still goes through the publication check (0250's one check of a dig's own texts) before
  anything reaches the page, never the nothing-new shortcut: a refused or unsettled check keeps it off the page, as before; a version its
  owner sends after a refusal with an offer is written from the marked row and keeps the mark; the contribution's own check and the public
  report's page check are not loosened. Its sealed text carries `not_checked`, which the page's copy keeps (a path copy is read member by
  member, so the release before reads it as before), so the public page and the digger's own page say "A second AI could not check this
  answer." A climb's level is never served unchecked. Codes and booleans only in plain columns. Its behaviour on real rows:
  `tests/integration/rewrite-and-answer-not-checked-0260.test.ts` and the 0260 cases of `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it swaps 0134's, 0136's and 0138's CHECKs, adds the mark's column and
CHECK to those three tables and to 0147's `identity.public_report`, and restates 0197's rewrite shape in place, all pinned by those steps'
postconditions, and restates 0255's `dig_check.record_verdict`, which 0250's and 0255's postconditions digest, so it amends 0134's,
0136's, 0138's, 0147's, 0197's, 0250's and 0255's (`amendsPostconditionsOf`, `function_definition` with the relations, columns and
constraints it changes). It keeps 0130's verifier (`verify-effective-capabilities-130.sql`, as both
`previous.verifierSha256` and its own) and has no `replayVerifierSql`: its check is its postcondition digest (its ten functions whole; the
four columns; the seven CHECKs with whether each is validated). Its one `-- n1: reviewed <reason>` line stands before the block that gives each new function the
owner of the function it twins or stands beside and refuses to apply (`REWRITE_AND_ANSWER_NOT_CHECKED_OWNER_UNABLE`) where an owner could
not run what it calls, write or read 0259's marks, or (a report writer's owner) read the report's row, as 0259's guard does on its behalf;
the contract block after it checks the four rules and who may run each function. It is
replay-safe in the repository's form, and its integration test applies it a second time.

The upload. It is uploaded the drained way (`deploy/vps/README.md`, "A drained upgrade"): every debate finished and the older release
stopped (D1, D2), the backup, then 0259 and this step in that order (the chain applies them in order in one `migrate()`; 0259 is expand
and could go first on its own, this one never beside an older release), then the new release (D3), with no overlap of the two releases.
The release that carries 0250 is a drained upload already.

Going back. Once this step is applied, the release before cannot run on the database: its own `migrate()` refuses a database on which a
step it does not know amended earlier steps' objects (`MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT`). Had it run, it would have read a
marked rewrite as an ordinary READY_WITH_RESERVATION rewrite naming no checker (0197's shape without `not_checked`; a rewrite's page shows
no reservation line, so with no line at all), a public dig's marked rewrite on the page as an ordinary contribution (its copy's mark is
not read), a marked report as a written report kept with a reservation (the line "Parts of this summary could not be fully
double-checked."), and its writers would still have stored only checked rows, which the three rules accept. The only way back
is the database as it was: the online backup taken just before the steps, restored, then that guide's "After any restore" before any API
starts; what was written since the backup goes with it.

Its `previous` is 0259, so its `previous.manifestSha256` is the SHA-256 of `report-story-served-not-checked-forward0259.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the
one-liner of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's
`previous` to that step; when another branch takes 0260 first, renumber this step as 0193's section says and set `previous` to the step
then before it.

## The end of a debate that cannot continue (0261)

The one hundred and forty-ninth chain step, after a dig's rewrite and a report's answer served not checked (0260). A debate or a dig that
stopped on our side waits for the team's Reopen once its person's two Continues failed (0257), and its page says it goes on by itself
once fixed. Some never will. Until this step nothing ended the wait: the page promised for ever, the "Email me when it has finished" tick
waited for ever, and the person's month kept what the failed work was charged. From this step the team ends such a debate or dig, End is
final, the site takes the whole run over, and the wait also ends by itself at the fifth failed Reopen and at twelve months.

- `0261_failed_run_end.sql`, `failed-run-end-forward0261.json`, `packages/db/src/migration-forward0261.ts` (`loadForward0261`, appended
  last to `STEPS`, `MIGRATION_FORWARD0261_` refusals): two tables, seven new functions, five restated and one CHECK changed.
  - `core.run_end`: one row per ended debate or dig (its newest work item, when, `ended_by` TEAM with the staff member and the audit
    operation, or the site, FIFTH_REOPEN or YEAR, with no member; one reason code: NO_FIX, RECORD_BROKEN, MODEL_GONE, SETTINGS_GONE,
    TEAM_DECISION for a press, FIFTH_REOPEN_FAILED and WAITED_A_YEAR for the site). `core.guard_run_end()` refuses every UPDATE and every
    DELETE but the cascade's (`RUN_END_FINAL`): the foreign key to the run's attestation secret ON DELETE CASCADE takes the end with every
    deletion of the debate, as 0257's tick goes.
  - The give-back. At End the whole run becomes the site's, as an upload's set-aside does: 0123's `ledger.model_spend_waiver` gets a row
    with a new reason, RUN_ENDED (0123's CHECK `model_spend_waiver_reason_closed` restated with it; a set-aside's own row stays as it is
    when it came first), and `ledger.run_end_waiver` (run id and time, insert-only, no foreign key) gets one too; 0168's
    `ledger.spend_waived_until`, restated, reads that row as "everything the run spent". Every person reader already leaves a waived run's
    charges out up to that bound: the subscription windows and the month wall (packages/budget `readOwnerSpentMicros`,
    `readOwnerSpentInRangesMicros`, `readOwnerChargesMicros`, `readWithdrawalSpend`), a funded person's grant
    (`billing.read_internal_grant_spent`), the team's pot (`staff.read_team_internal_spent`), the failed page's quota line
    (`identity.read_run_quota_used`) and the charges before Start (`identity.read_pre_start_spent`): every charge of the run whatever its
    kind, a web search with no attempt id included, and its path list. The site's day still counts it. Neither row goes with the debate's
    deletion, so deleting an ended debate puts nothing back.
  - `core.end_failed_run_internal`: the end of one debate, under 0257's lock and 0134's lock in the order 0257's press takes them, its
    newest work item held as 0168's re-open holds it. Only a debate whose stop is ours (0257's `core.run_stop_is_ours` with the API's lists),
    which 0257's `core.failed_run_blocked_internal` finds nothing else in the way of, and whose person's two Continues failed (CAN_CONTINUE
    otherwise). It drops a press waiting for room, writes the give-back and the end, in one transaction. ENDED, ALREADY, ALREADY_ENDED,
    RUNNING, NOT_FAILED, CHANGED, NOT_CONTINUABLE (NOT_OURS, GONE, ACCOUNT, NOT_CONTINUABLE), CAN_CONTINUE.
  - `staff.end_failed_run`: the team's door, on `debateai_billing_runtime`, owned by `debateai_staff_security_owner`, under 0242's who-may
    rule as 0257's press (the Owner, or a member given "may read AI work" while the server offers the reading), with the independent
    alert; one of the team's five reasons; the audit row GRANT, reason SECURITY_RESPONSE, reference `failed-run-end:<run>`, written and
    checked before the answer (`FAILED_RUN_END_NOT_AUDITED`); a refused press writes nothing.
  - `core.end_waiting_runs` (the API's sweep, on `debateai_rls_all_accounts`): every debate still waiting whose fifth team Reopen of its
    work item failed (FIFTH_REOPEN) or whose failure rows are all older than 12 months, the rows 0257's `core.retire_run_failures` deletes
    (YEAR; never a debate with no failure row), ended exactly as a press would with no member. Each end's team alarm row
    (`FAILED_RUN_ENDED_BY_ITSELF`, 0258's `core.record_team_alarm`, source API) is written in the same transaction, so it is never lost;
    the staff audit trail takes no row without the independent alert. The API calls it before each retire.
  - `identity.claim_ended_mails` (the API's sweep, on `debateai_rls_all_accounts`): the ticks of ended debates, claimed as 0257's claim
    does; 0257's `identity.read_finished_mail` and `identity.complete_finished_mail` read and settle them, so each is sent once
    (`RUN_ENDED`), never for an account that is not active; a deleted debate's tick went with it.
  - `core.read_failed_run_end` (on `debateai_billing_runtime`, inside the person's own request; it asks `identity.request_owner_matches`):
    whether the person's own debate was ended, and whether their account is closing.
  - `identity.read_data_export_run_ends` (on `debateai_data_export_worker`, behind 0128's lease gate): each end of the account's debates
    and digs in the person's data export (which one, when, by the team or by itself, the reason's code), never the staff member or the
    audit operation.
  - Restated: 0168's `core.continue_failed_run` (an ended debate is NOT_CONTINUABLE: the person's Continue, the team's Reopen and the
    waiting press's sweep all re-open through it) and `ledger.spend_waived_until` (above), each word for word with one clause; 0257's
    `core.failed_run_facts_internal` (its `end`), `core.reopen_failed_run_internal` (ENDED, before a press could wait) and
    `core.failed_tasks_list_internal` (an ended debate no longer waits; and a debate or dig waiting for the team with no failure row,
    because it failed before 0254 wrote them, is listed, dated by its newest re-open, so it can be reopened or ended like any other).
- Ids, codes and times only. Its behaviour on real rows: `tests/integration/failed-run-end-0261.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it changes earlier objects in place, so its `amendsPostconditionsOf`
names 0123 (`constraint_definition`, `ledger.model_spend_waiver` and `model_spend_waiver_reason_closed`), 0165
(`function_definition`, `core.continue_failed_run(uuid,uuid,text,bigint)`), 0168 (`ledger.spend_waived_until` and
`core.continue_failed_run`) and 0257 (`core.failed_run_facts_internal`, `core.failed_tasks_list_internal`,
`core.reopen_failed_run_internal`). No billing relation or function is added (both new tables are core's and ledger's), so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. Its one
`-- n1: reviewed <reason>` line stands before the block that gives its two tables and seven new functions their owners and refuses to
apply (`FAILED_RUN_END_OWNER_UNABLE`, naming each missing right) where that owner could not write 0123's waiver, the give-back row or
0258's alarm, hold the work item or read what the end reads, or where the owners of the restated 0168 functions could not read what they
read now. It has no `replayVerifierSql`: its check is its postcondition digest (its two tables, and its twelve functions with the five
restated), which every later `migrate()` compares. It is replay-safe in the repository's form, and its integration test applies it a
second time.

The upload. It is uploaded the drained way (`deploy/vps/README.md`, "A drained upgrade"): every debate finished and the older release
stopped, the backup, then this step, then the new release, with no overlap of the two releases. The release before would re-open an ended
debate. Nothing needs a setting: the API's sweeps of the release that carries it end the waits on their own, and the ended email goes
through the finished email's class (no LATE_WORK_NOTICE_TO needed for it).

Going back. Once this step is applied, the release before cannot run on the database: its own `migrate()` refuses a database on which a
step it does not know amended earlier steps' objects (`MIGRATION_FORWARD_CHAIN_AMENDMENT_BINDING_DRIFT`). The only way back is the
database as it was: the online backup taken just before the step, restored, then that guide's "After any restore" before any API starts;
what was written since the backup goes with it, the ends and the runs given back included.

Its `previous` is 0260, so its `previous.manifestSha256` is the SHA-256 of `rewrite-and-answer-served-not-checked-forward0260.json`.
Until the step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner
of 0184's section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step;
when another branch takes 0261 first, renumber this step as 0193's section says and set `previous` to the step then before it.

## A private copy's way out (0262)

The one hundred and fiftieth chain step, after the end of a debate that cannot continue (0261). It closes what had to be closed before a
private copy may be offered. A dig kept private is decided before it is paid for, so its join after the run is made cannot leave a paid
dig on no copy; a dig that ends with nothing on the copy is recorded and can be tried again; and the copy's one Delete takes the dig
debates too.

- `0262_private_copy_way_out.sql`, `private-copy-way-out-forward0262.json`, `packages/db/src/migration-forward0262.ts`
  (`loadForward0262`, appended to `STEPS`, `MIGRATION_FORWARD0262_` refusals).
- New tables in 0256's `held_copy`, owned as 0256's: `held_copy.reservation` (a Start's decided place on the copy before its run is
  made: the run it is for, whose id the API chooses and gives to the run's creation; the copy it was decided on, or the moment a new copy
  will rest on; the parent, the place, the level; no text), `held_copy.stray` (a run that could not join its copy: its run, the page and
  why, `COPY_GONE`, `PAGE_TAKEN_DOWN` or `READMITTED`; a run in another tree or without the dig mark is never one),
  `held_copy.dig_end` (how each round of a dig's work on the
  copy ended: WRITTEN, PARTLY or UNWRITTEN with its code), `held_copy.reopen` (the owner's re-opens, rounds 1 and 2) and
  `held_copy.trouble` (when a round's first failed try happened). Codes, ids and times only.
- The API's, on `debateai_billing_runtime`, each only inside the person's own signed-in request: `held_copy.reserve_dig` (under the
  public tree's lock, the person's lock on the page and the copy's: RESERVED, NOT_PUBLIC, HIDDEN, PARENT_UNKNOWN, NEWER_THAN_COPY,
  TOO_DEEP, BUSY; a public dig parent is named by the page's public reference, `identity.public_update_ref`, as 0150's
  `read_public_dig_parent` resolves it; a place newer than the moment a copy or a waiting reservation rests on is refused),
  `held_copy.join_reserved` (the reservation's run joins its copy or is kept as a stray, whatever the run's state: JOINED, ALREADY,
  STRAYED, ELSEWHERE, NOT_RESERVED, NOT_YET, GONE, NOT_OWNED; a helper no login runs, `held_copy.settle_reservation`, does it for the API and the
  runner alike), `held_copy.release_reservation` (a reservation its Start did not use; RUN_MADE, kept, once its run exists),
  `held_copy.reopen_dig` (REOPENED, NOT_FOUND, HIDDEN, NOT_ENDED, WRITTEN, NOT_REOPENABLE, NO_MORE, RUNNING) and `held_copy.read_own_page`
  (the copy as 0256 reads it, each dig's current round and end, the strays, whether a reservation waits, the Delete's target).
- The runner's, on `debateai_rls_all_accounts`: `held_copy.record_end` (the round's end, with 0256's end mark), `held_copy.read_round`,
  `held_copy.read_reopened`, `held_copy.note_trouble` (the round's first failed try, written once), `held_copy.clear_trouble` (the round
  made progress), `held_copy.is_copy_dig` (whether a run belongs to a copy, from its own rows only: a dig, a reserved run, a re-admitted
  run of either), `held_copy.read_bound` (the runs still owed a place) and `held_copy.join_bound` (places one: the reservation settled as
  the API would, or a re-admitted run kept as a stray with its dig ended `HELD_COPY_DIG_READMITTED`). The export worker's
  `held_copy.read_data_export_way_out` (each round's end, the re-opens, the strays). Helpers no login runs:
  `held_copy.guard_reservation`, `held_copy.end_reopenable`, `held_copy.settle_reservation` and `held_copy.readmitted_from`.
- A dig is re-opened twice at most: the copy's line allows three attempts per step (0256), the first round's and one per re-open. A
  material of another shape, a card not in the material and a main-answer version (written once per cause) are not re-opened.
- The copy's one Delete is the erasure login's `erasure_held_copy.prepare_copy_erasure`, in a schema of its own owned by the migration
  executor (as 0248's `erasure_dig_rule`; the release before never looks in it, and `packages/db/src/account-erasure.ts` counts and pins it
  with 0247's and 0248's). Under one step-up confirmation for one dig debate of the person's copy (or a stray) of the page it calls 0247's
  prepare unchanged for that debate and marks every other debate hanging on the person's copies of the page as 0247 marks a debate's digs
  (same confirmation, same instant), so 0247's resume and finalize finish each one: each dig of every copy (live or marked deleted), each
  stray, each run made for a reservation, and for each its re-admission chain and every dig made from it, keeping only what 0247 itself
  would erase as a dig (marked a dig, never published, no public contribution, the person's from first to last). RUNNING, with nothing marked and
  the confirmation unused, while any of those runs works or a reservation of the page is less than an hour old; a run paused at the month
  wall goes with the rest.
  Each run's attestation secret goes when it is marked, and 0256's cascades take every row of the copy.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_WAY_OUT_0262_DRIFT`) where an owner, a definer flag, a search_path, a guard, a
  cascade or a grant is not as above, where any login holds a right on a new table, or where the migration executor could not do the
  Delete's work.
- Where it is tested: `tests/integration/private-copy-way-out-0262.test.ts` (its "applied again" case replays the step by its receipt and
  postcondition) and `tests/integration/private-copy-routes-e2e.test.ts` (Start to Delete through the API's routes).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new
objects their owner. Nothing earlier changes, so it amends no postcondition. No billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check
is its postcondition digest (the erasure schema, the five tables and the nineteen functions whole), which every later `migrate()` compares.

Its `previous` is 0261, so its `previous.manifestSha256` is the SHA-256 of `failed-run-end-forward0261.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's
`NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## The public join refuses a private dig (0263)

The one hundred and fifty-first chain step, after a private copy's way out (0262). A dig a person keeps on their private copy must never
also join the public tree. 0256's join to the copy refuses a run already public; until this step the other way round was only the API's
rule. Now `identity.join_public_tree` refuses it itself.

- `0263_public_join_refuses_a_private_dig.sql`, `public-join-refuses-a-private-dig-forward0263.json`,
  `packages/db/src/migration-forward0263.ts` (`loadForward0263`, appended last to `STEPS`, `MIGRATION_FORWARD0263_` refusals).
- `identity.join_public_tree(uuid,uuid,uuid,uuid,text)`: 0150's, word for word, with one more refusal beside its CONFLICT for the debate
  itself or a debate in an investigation: a run that is a dig of a copy (`held_copy.dig`), a stray of a page (`held_copy.stray`) or a run
  a reservation on a copy names (`held_copy.reservation`). Same
  owner, definer flag, path and grants (CREATE OR REPLACE keeps them).
- Its closing `DO` block refuses to apply (`PUBLIC_JOIN_REFUSES_A_PRIVATE_DIG_0263_DRIFT`) where the join's owner, definer flag, path or
  grants are not as 0147 left them, or where that owner could not read the copies' digs, strays and reservations.
- Where it is tested: `tests/integration/private-copy-way-out-0262.test.ts` and `tests/integration/private-copy-0256.test.ts` (whose case
  "copy first, then the public join" now expects CONFLICT).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it restates one function of 0147's public tree in place, whose body
0147's and 0149's postconditions digest, so its `amendsPostconditionsOf` names 0147 and 0149 (`function_definition`,
`identity.join_public_tree(uuid,uuid,uuid,uuid,text)`). The release before keeps working on it: its API calls the join with the same
arguments and reads the same answers. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its
postcondition digest (the function whole), which every later `migrate()` compares.

Its `previous` is 0262, so its `previous.manifestSha256` is the SHA-256 of `private-copy-way-out-forward0262.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and
recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the
loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that
name the file).

## The list of a person's private copies (0264)

The one hundred and fifty-second chain step, after the public join refuses a private dig (0263). Until it, every read of a person's
private copy needed the public debate up front, and nothing listed them; the page "My questions" shows one line per public debate the
person keeps something private on. It also gives the API the page's public name of the row a copy's dig hangs under, so the copy is drawn
by the names the page shows and never by the row's own id, which 0149 keeps on the server.

- `0264_private_copy_list.sql`, `private-copy-list-forward0264.json`, `packages/db/src/migration-forward0264.ts`
  (`loadForward0264`, appended last to `STEPS`, `MIGRATION_FORWARD0264_` refusals).
- Two new functions in 0256's `held_copy`, owned as 0256's, both the API's on `debateai_billing_runtime`, each only inside the person's
  own signed-in request (null outside one):
  `held_copy.list_own_copies(uuid)` (one entry per public debate on which the person still has something the copy's one Delete would
  take, the debates 0262's `read_own_page` answers for: the page's state as 0256's `page_state` gives it, LIVE or GONE, when the live copy
  was made and the moment it rests on, its dig count, whether a dig of it or a stray runs now, whether a dig is just starting, the strays,
  what else is left to delete, and the newest activity; newest activity first, at most 50, with `more` when there are more; ids, codes,
  counts and times only, and no copy's text or sealed envelope is read) and `held_copy.read_own_parent_refs(uuid,uuid)` (for each dig of
  the person's live copy of one page made under a place a public dig found, 0149's `identity.public_update_ref.public_ref` of that row).
  0256's `read_own_copy`, 0262's `read_own_page` and everything the runner reads stay as they are.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_LIST_0264_DRIFT`) where an owner, a definer flag, a search_path or a grant is not
  as above, where any other login may run either function, or where their owner could not read what they read.
- Where it is tested: `tests/integration/private-copy-list-0264.test.ts` (its "applied again" case replays the step by its receipt and
  postcondition) and `tests/integration/private-copy-routes-e2e.test.ts` (the list and the copy's debate through the API's routes).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new
functions their owner. Nothing earlier changes, so it amends no postcondition. No billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its
check is its postcondition digest (the two functions whole), which every later `migrate()` compares.

Its `previous` is 0263, so its `previous.manifestSha256` is the SHA-256 of `public-join-refuses-a-private-dig-forward0263.json`. Until the
step is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and
recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the
loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that
name the file).

## A private copy when its public debate is hidden or closed (0265)

The one hundred and fifty-third chain step, after the list of a person's private copies (0264). It decides what happens to a person's private
copy of a public debate while the team reviews the debate and once the debate is closed for good, and mends two defects of the copy's digs.

- `0265_private_copy_closed_pages.sql`, `private-copy-closed-pages-forward0265.json`, `packages/db/src/migration-forward0265.ts`
  (`loadForward0265`, appended last to `STEPS`, `MIGRATION_FORWARD0265_` refusals).
- Closed for good: 0256's `held_copy.page_state(uuid)`, word for word, but a debate hidden for a review whose hide carries the team's decision
  to keep it hidden (0157's `identity.moderation_decision`, at or after the newest HIDE's revision; DECIDE writes no review row) answers
  TAKEN_DOWN; a later REPUBLISH answers OPEN again. Every door that reads the state follows.
- No work while hidden for a review: 0256's `take_turn`, `record_update`, `record_answer` and `record_input`, word for word, each with one more
  answer, HIDDEN (nothing written; a turn taken before the hide is not answered ALREADY). 0262's
  `erasure_held_copy.prepare_copy_erasure`, word for word, with one more answer, UNDER_REVIEW, after the person's confirmation is checked and
  before it is spent. Closing the account is not affected: its rows go by cascade whatever the page's state.
- A dig closed cleanly: `held_copy.close_dig(uuid)` gives each turn of the dig left with no row a FAILED row (code HELD_COPY_PAGE_CLOSED on a
  page closed for good, HELD_COPY_PAGE_REVIEWED when a review made its material out of date), the round its end and its end mark, and
  clears the round's give-up clock; the round's end says what the rows say and keeps the round's own earlier failure's code;
  `held_copy.read_closed_owed(integer)` lists the digs on pages closed for good still owed it.
- Retries: a round the page ended (HELD_COPY_PAGE_CLOSED, HELD_COPY_PAGE_REVIEWED) uses up none of the person's two retries: 0262's
  `held_copy.reopen_dig` and `held_copy.read_own_page` restated to count them with `held_copy.retries_used` (a helper), within seven rounds;
  0256's `turn_attempt_check` (1 to 7) and 0262's `dig_end_round_check`, `reopen_round_check` and `trouble_round_check` (rounds 0 to 6)
  widened. A page closed for good and opened again lets the person try such a dig again (reopen_dig still asks for an OPEN page).
- The sweep: 0256's `read_unfinished` and 0262's `read_reopened` restated to leave out the digs of a page under review.
- 0256's `held_copy.take_down(uuid)` is no longer the runner's login's to run (the function stays; nothing calls it).
- Review time: 0262's `note_trouble` and `read_round` restated so a round's give-up clock, and a step's own clock in the runner, start no
  earlier than the page's newest REPUBLISH (`held_copy.review_ended_at`, a helper). The doors that seal or confirm material take the page's
  text revision the API read it at (`held_copy.text_revision`, a helper) and answer READ_AGAIN when a review step came after it.
- Material after a review: `held_copy.fresh_material` (insert only, under 0256's guard, 0132's content check, carrier
  `held_copy.fresh_material`) keeps material sealed again beside the dig's first, which stays; `held_copy.record_fresh_material` (the API's,
  inside the person's own request) writes it only when a review step that changes what the page shows (CORRECT, REMOVE_DIG, PUT_BACK,
  HIDE_REPORT) came after the dig's newest material (`held_copy.material_reviewed`, a helper); `held_copy.read_newest_material(uuid)` (the
  runner's) gives the newest and whether it is out of date (`held_copy.dig_material_reviewed`, a helper). The copy's doors `take_turn`,
  `record_update` and `record_answer` answer REVIEWED for a dig whose material is out of date. On a "try again" the API asks
  `held_copy.read_own_newest_material` first, and only after a review compares the page as it reads now with that material, opened: the
  same words are confirmed (`held_copy.confirm_material`, a row of `held_copy.material_check`), other words sealed again. 0256's
  `mark_deleted` takes both with the copy.
- One runner per dig: `held_copy.dig_hold` with `held_copy.take_dig_hold(uuid,uuid)` and `held_copy.release_dig_hold(uuid,uuid)`, a hold for
  two hours at most under the dig's own lock, never changed in place (0262's guard).
- The person's list: `held_copy.read_own_copy_digs(uuid,uuid[])` (the API's, inside the person's own request, at most 1,000 run ids): each
  run that is a dig of a copy of theirs or the run a reservation of theirs names, with its public debate, so the list of their debates never
  shows such a dig as a debate of its own. A stray is not named. Ids only.
- A dig's own rewrite kept unchecked: `held_copy.line_update.not_checked` with `line_update_not_checked_check`, and 0256's
  `line_update_outcome_shape` with 0260's rule (a written row names its checker or is marked, never both; a mark only with a reservation);
  `held_copy.record_update_with_check` takes the mark, only on a dig's own turn.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT`) where a count, an owner, a definer flag, a search_path or a
  grant is not as above, where the owner of 0256's objects could not read the review log and the decisions, or where the migration executor
  that owns the copy's Delete could not ask the page's state.
- Where it is tested: `tests/integration/private-copy-closed-pages-0265.test.ts` (its last case replays the step by its receipt and
  postcondition), `tests/integration/private-copy-runner.test.ts` (a dig hidden mid-step, a review that changed the page, a take-down
  mid-step, two runners at once, a rewrite kept unchecked) and `tests/integration/private-copy-0256.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new tables
and functions their owner. It restates seven functions of 0256 and six of 0262 in place, takes back one grant of 0256 and changes CHECKs
and a column of 0256's and 0262's tables, which their postconditions digest, so its `amendsPostconditionsOf` names 0256
(`function_definition`: the seven functions, with `relations`, `columns`, `constraints` and `revokes`) and 0262 (`function_definition`:
the six functions, with `relations` and `constraints`). The release before has private copies switched off and never runs beside it. No billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its
check is its postcondition digest, which every later `migrate()` compares.

Its `previous` is 0264, so its `previous.manifestSha256` is the SHA-256 of `private-copy-list-forward0264.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with this
step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's `NAME`,
`VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## A private copy's material by review revision (0266)

The one hundred and fifty-fourth chain step, after a private copy when its public debate is hidden or closed (0265). It closes two holes 0265
left in telling whether a dig's material is out of date after a review, and makes a round's failed steps the rows written in that round.

- `0266_private_copy_review_revision.sql`, `private-copy-review-revision-forward0266.json`, `packages/db/src/migration-forward0266.ts`
  (`loadForward0266`, appended last to `STEPS`, `MIGRATION_FORWARD0266_` refusals).
- The revision kept with each material: `read_at_revision` (with a CHECK, never negative) on 0256's `held_copy.material` and on 0265's
  `held_copy.fresh_material` and `held_copy.material_check`: the page's text revision (0265's `held_copy.text_revision`) the API read BEFORE
  the page text the material was built from. 0265's `held_copy.dig_material_reviewed` restated: a dig's material is out of date when the
  page's newest text revision is greater than the newest one its material or check was read at, so a review step whose moment was taken
  before it committed is never missed; a row with no revision (none on any server) is judged by its moment, as 0265 judged.
- The first material: `held_copy.read_own_text_revision(uuid,uuid)` (the API's, inside the person's own request) gives the revision for the
  person's own dig, read first; `held_copy.record_material(...,integer)` is 0256's, word for word, keeping that revision; 0256's
  five-argument `record_material` is taken back from the billing role (the function stays; nothing calls it). 0265's
  `held_copy.record_fresh_material` and `held_copy.confirm_material`, word for word, keep the revision they are given.
- A row belongs to the round it was written in: 0265's `held_copy.close_dig` restated so the round's failed steps are its rows written
  since the round opened (a turn left with no row is taken up again by the next round and keeps its first moment).
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT`) where a count, an owner, a definer flag, a search_path,
  a grant or a CHECK is not as above.
- Where it is tested: `tests/integration/private-copy-review-revision-0266.test.ts` (its last case replays the step by its receipt and
  postcondition), `tests/integration/private-copy-runner.test.ts` (a card's corrected sentence, a turn taken up by the next round, a card
  left out before Start) and `tests/integration/private-copy-closed-pages-0265.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new
functions their owner. It restates four functions of 0265 in place, takes back one grant of 0256 and adds a column with its CHECK to a table
of 0256 and two of 0265, which their postconditions digest, so its `amendsPostconditionsOf` names 0256 (`function_definition`: no function,
with `relations`, `columns`, `constraints` and `revokes`) and 0265 (`function_definition`: the four functions, with `relations`, `columns`
and `constraints`). The release before has private copies switched off and never runs beside it. No billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no
`replayVerifierSql`: its check is its postcondition digest, which every later `migrate()` compares.

Its `previous` is 0265, so its `previous.manifestSha256` is the SHA-256 of `private-copy-closed-pages-forward0265.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section,
with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's `NAME`,
`VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## Support hears of a set-up fault, and what the site paid (0267)

The one hundred and fifty-fifth chain step, after a private copy's material by review revision (0266). Two additions, each beside what is
there. A debate whose set-up failed right after Start (`RUN_SETUP_FAILED:<step>`, before any AI was asked) through a fault of ours now
sends the support email other failures of ours send; Continue, Reopen and End read 0257's rule as before, so nothing about them changes.
And the Owner's AI cost tab shows, beside each total, what the site paid of it instead of the person.

- `0267_setup_fault_mail_and_site_paid.sql`, `setup-fault-mail-site-paid-forward0267.json`, `packages/db/src/migration-forward0267.ts`
  (`loadForward0267`, appended last to `STEPS`, `MIGRATION_FORWARD0267_` refusals).
- `core.run_stop_told_to_support(text,text[],text[])` (private, the owner of 0257's objects): 0257's `core.run_stop_is_ours` with the API's
  lists, or `RUN_SETUP_FAILED:<code>` with `<code>` on the API's list of set-up faults (`RUN_SETUP_FAULTS`, `apps/api/src/run-continue.ts`,
  where every code is classified and `stopToldToSupport` says the same).
- `core.claim_run_failure_mails_v2(integer,text[],text[])` (the cross-account marker, as 0257's): 0257's two-argument claim word for word, but a
  failure is written SKIPPED (NOT_OURS) only when the rule above does not tell support of it, and set-up failures have at most 5 of
  the day's 20 claims (the rest stay QUEUED for a later day); a call looks at the 200 newest due rows at most.
- `core.setup_mail_held_internal()` (the owner of 0257's objects, for the staff owner) and `staff.read_setup_mail_held(jsonb,text,boolean)`
  (the team's door under 0257's list rule, on `debateai_billing_runtime`): the set-up failures held back today because the day's share
  is used, so the team's list says so only of those. 0257's two-argument claim stays for the release
  before; both take the same lock. Rows already written are not written again.
- `ledger.ai_cost_site_paid_runs(uuid[],date,date)` (a helper, the migration's owner, as 0207's reads): by run, the charges a person's
  quota would have counted and a give-back took out of it, read as the month readers read them (a source a quota counts on a run
  with a charge scope, and 0165's call waiver, 0123's waiver within 0168's bound on either funding, or a premium run its synthesis
  check removed on a subscription; never an unanswered call, a safety check, a public report its writer pays or a charge with no run). `ledger.read_ai_cost_span_v2(integer,integer)` and `ledger.read_ai_cost_debate_v2(uuid)`: 0207's reads, then in the same
  snapshot `site_paid_micros` and `site_paid_charges` in the span's total and each listed debate, and `site_paid` for one debate.
  `staff.read_ai_cost_v2` and `staff.read_ai_cost_debate_v2`: the Owner's doors, as 0207's (TEAM_GRANT before and after, the staff owner's,
  on `debateai_billing_runtime`). 0207's reads and doors stay for the release before.
- Its closing `DO` block refuses to apply (`SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT`) where an owner, a definer flag, a search_path or a grant
  is not as above, where any other login may run one of the functions, or where an owner could not read or call what its body uses.
- Where it is tested: `tests/integration/setup-fault-mail-site-paid-0267.test.ts` (the rule against the API's, the email for a set-up fault
  and none for a refusal, the team list's reasons, the Owner's figures adding up to the person's month, and "applied again").

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the rule and
the claim their owner. Nothing earlier changes, so it amends no postcondition. No billing relation or function is added, so its manifest
names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no
`replayVerifierSql`: its check is its postcondition digest (the nine functions whole), which every later `migrate()` compares.

Its `previous` is 0266, so its `previous.manifestSha256` is the SHA-256 of `private-copy-review-revision-forward0266.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and
recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the
loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that
name the file).

## A skipped turn on the team's list (0268)

The one hundred and fifty-sixth chain step, after support hearing of a set-up fault and what the site paid (0267). When our own code fails on one AI
turn of a debate (while the turn is prepared, sent or read, or after the AI answered, while its answer is filed), the runner skips only that
turn and the debate goes on. This step gives each such skip one row on the team's list of failures, beside the failed debates, with the
outcome "turn skipped": the debate, the step, the turn's call-site key, the real reason code and the place in our program. It is a table of
its own, not a new outcome of 0254's `core.run_failure`: every reader of that table (0257's list, support emails and facts, 0258's door,
0261's End) would read a new outcome as a failed debate, and the release before, which runs beside this step, cannot be changed.

- `0268_skipped_turn_rows.sql`, `skipped-turn-rows-forward0268.json`, `packages/db/src/migration-forward0268.ts`
  (`loadForward0268`, appended last to `STEPS`, `MIGRATION_FORWARD0268_` refusals).
- `core.run_turn_skip`: one row per skipped turn, never changed (its guard refuses every UPDATE and lets a DELETE go only for a row older
  than 12 months, as 0257's restated guard of the failure rows): the run, its work item, a running number, when, `TURN_SKIPPED`, the cause
  (`IN_TURN` or `NOT_SAVED`), the step (`MAKER_POSITION`, `EXPANSION` or `REVIEW`), and 0254's code, path, call-site key and place. One
  row per run, step and call-site key, so a retry or a Continue that meets the same skip adds none. Owned as 0254's failure rows; no login
  has any right on it and it has no row security (outside 0130's scope rule, as 0254's tables).
- `core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)`: the runner's writer on the cross-account marker; the new row's
  number, or null when that turn already has its row; a work item of another run is refused (22023 `RUN_TURN_SKIP_INPUT_INVALID`).
- `core.skipped_turns_list_internal(integer)` (the rows of the last 1 to 30 UTC days, 0257's day rule, newest first, at most 500, each with
  its debate and whether it is a dig, by 0207's `ledger.ai_cost_roots` as 0257's facts read them), for the door's owner;
  `staff.read_skipped_turns(jsonb,text,integer,boolean)`, the team's door on `debateai_billing_runtime`, owned by
  `debateai_staff_security_owner`, word for word the rule of 0257's `staff.read_failed_tasks`.
- `core.retire_run_turn_skips(integer)`: the API's twelve months' sweep on the cross-account marker, called right after 0257's
  `core.retire_run_failures`.
- Its closing `DO` blocks refuse to apply (`SKIPPED_TURN_ROWS_OWNER_UNABLE`, `SKIPPED_TURN_ROWS_CONTRACT`) where the owner could not read
  what the definers read, or where an owner, a definer flag, a search_path, a guard or a grant is not as above.
- Where it is tested: `tests/integration/skipped-turn-rows-0268.test.ts` (its last case replays the step by its receipt and postcondition).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new table
and functions their owner. Nothing earlier changes, so it amends no postcondition, and it is applied beside the serving release. No billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and
its own. It has no `replayVerifierSql`: its check is its postcondition digest (the table and the five functions whole), which every later
`migrate()` compares.

Its `previous` is 0267, so its `previous.manifestSha256` is the SHA-256 of `setup-fault-mail-site-paid-forward0267.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section,
with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute

## A private copy after a review (0269)

The one hundred and fifty-seventh chain step, after a skipped turn on the team's list (0268). It decides what a person's private
copy keeps and shows after the team reviews the public debate it rests on, and tells the person.

- `0269_private_copy_after_a_review.sql`, `private-copy-after-a-review-forward0269.json`, `packages/db/src/migration-forward0269.ts`
  (`loadForward0269`, appended last to `STEPS`, `MIGRATION_FORWARD0269_` refusals).
- The page text a copy keeps: `held_copy.material_drop` (a record per material row deleted: which material and dig, why, its transaction;
  no text) and 0256's `held_copy.guard_record()` restated with one more branch, so a row of `held_copy.material` or `held_copy.fresh_material`
  may go only in the transaction that wrote its record. `held_copy.settle_copy_pages(integer)` (the runner's, at most 100 pages a call)
  drops every stale row of the copies of each owed page: all of them once the page is closed for good, and once a review that changed text
  has ended (the page OPEN again) every row whose known revision (its own `read_at_revision`, or a check's) is older than the page's; for a
  row with no revision, by moment (`held_copy.material_stale`). While a later review is open, only text stale against the reviews that
  have ended (`held_copy.settled_revision`), and nobody is told until it ends. A page is owed (`held_copy.page_owed`, a cheap read) when its
  text revision, closed state or closure moved since its newest `held_copy.page_seen` row, or material kept since that row
  (`held_copy.page_material_stale`) is stale. Each page settles in a subtransaction of its own: one that throws is rolled back alone and
  its code returned (`failures`), and the runner logs it. 0266's `dig_material_reviewed` restated: a dig a review hid, or one whose every
  material was dropped, reads as reviewed, so every door that writes for it refuses it and its round ends with no retry used; 0265's
  `read_newest_material` restated likewise.
- Which public row a copy row was built on: 0256's `held_copy.line_update` and `held_copy.answer` gain `page_base_id` (internal, never in a
  read), set on insert by `held_copy.fill_page_base()` (a trigger on both): for a line row on the page, the newest public row of that path
  as 0256's newer-than-copy rule finds a path's rows (a row whose turn wrote that path, as a public dig's or a sub-dig's rewrite of it; on
  a public dig's path also that dig's own row there) the copy rests on that the page shows when the row is written (at that moment the doors have already refused a dig whose material a
  review made out of date, so it is the row the dig's AIs read); for a main-answer version built on the public answer, the newest public
  main-answer row so shown; null for the public debate's own text. Rows written before this step carry none and are never hidden by it
  (no copy rows exist anywhere, and which rows the page showed at a past moment cannot be read back).
- What a review hid, computed at every read: `held_copy.hidden_digs` (a dig made on a public row the page itself no longer shows, 0150's
  `public_review_row_off`, or with a row or main-answer version of its own built on such a row, or made on a hidden dig of the copy, or
  whose own rewrite is hidden; digs and rows found together in `held_copy.hidden_set` until nothing more is; a
  public dig merely held back during a review hides nothing, and neither does public text a dig's AIs only read as background), `hidden_rows`
  (a hidden dig's turns, and every row built on or caused by one) and `hidden_answers` (helpers). 0256's `read_dig` says whether a
  review hid the dig; the API serves no direct read of such a dig's run (its run, its answer and what hangs on them read as not found).
  0262's `reserve_dig` also refuses a public row that is off (PARENT_UNKNOWN), before anything is reserved. 0256's `line_front`,
  `line_json` and `answers_json` leave out what a review hid; `digs_json` says which digs are hidden; `read_own_copy` carries the copy's
  review facts (`held_copy.review_facts`: hidden_by_review, changed_by_review, closed_at, delete_on). 0262's `reserve_dig` and 0265's
  `reopen_dig` answer HIDDEN_BY_REVIEW; 0265's `read_own_page` marks a hidden dig and never offers it again; 0265's `record_answer` builds on
  the newest version a review did not hide; 0264's `list_own_copies` counts no hidden dig and carries each live copy's review facts.
- The days a closed copy is kept: `held_copy.closed_copy_keep_days()` (30), the one place the number lives. They count from the moment the
  person was told: the moment her closed notice for this closure was queued (whatever became of its delivery); with no such notice nothing
  is due. `held_copy.copy_delete_day` gives the day shown, D (the UTC day of that moment plus the keep days and twelve hours), and
  `held_copy.copy_due_at` the moment it is due (12:00 UTC on D: at least the keep days in full after she was told, at most a day more,
  never before D has begun anywhere), in UTC whatever the session's zone. The closure (`held_copy.page_closed_at`) is the unbroken stretch
  the page has been closed for good, found by walking back through every take-down (until the page is published again) and every team
  decision (until that hide's REPUBLISH, which 0150's step allows while a take-down holds): a take-down after a decision, or a decision
  lifted while a take-down holds, moves nothing; one closure, one mail, one day. `held_copy.person_page_facts` gives `closed_at` and
  `delete_on` by person and page, so a person with only strays or a reserved run sees them on her page and in her list too. The closed
  notices of a closure that ended are marked (`ended_at`) and never looked at again; after the site's deletion her closed notice stays
  marked done (`site_deleted_at`), so she is never told of that closure again, and anything of hers seen there later is taken by the next
  pass with no new mail and no new 30 days. Something of hers the run set cannot take (a run not marked a dig, or one that changed
  hands) is refused with CLOSED_COPY_ERASURE_LEFT_BEHIND and nothing is deleted. The runner's sweep takes owed pages least recently looked
  at first (`held_copy.page_attempt`), so a page that throws every time keeps no other waiting. Those told are everyone in `held_copy.page_owners`: each owner
  of a live copy, and each person with a stray or a reservation whose run was made and no copy; one not yet told (a stray that joined
  after the closure, or a first switch-on) is told by the next sweep.
- The site's deletion once those days are over: `erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)` (the erasure
  login's, called by the API's erasure loop only while copies are offered). Its candidates are the closed notices of the closure in force
  queued at least the keep days ago, people whose account is not active left out (named once a pass); it looks at a bounded number of
  them after a cursor and deletes at most one copy a call, so a pass goes on past what it cannot act on and one call holds one copy's
  locks only. Every lock is tried at once (the page's review lock, the person's page lock, the copy's, the debate's run shared, so neither
  a REPUBLISH nor its author's Publish can land meanwhile), any other wait is two seconds at most, and every answer but a deletion rolls
  its part back, locks with it. Under those locks it checks everything again, then marks each run the person's Delete would take (the run set both read,
  `erasure_held_copy.copy_erasure_runs`, moved out of 0265's `prepare_copy_erasure`, which is restated to call it) as 0126 marks a run
  the site erases; 0126's own finalize then destroys each key (`debate.system.erased`). 0126's `identity.synthesis_check_erasure_binding`
  gains `reason` (SYNTHESIS_CHECK, every earlier row, or CLOSED_COPY) and 0126's `serve.run_removed_by_synthesis_check` counts only the
  first, so nothing of the check (its notice, its REMOVED state, its spend and export readers) ever applies to such a run.
  `held_copy.site_deletion` keeps one row per deletion (no text, reason SITE_CLOSED_FOR_GOOD, copy_id null for strays only, twelve months:
  the runner's sweep removes older rows too, so they go also while the API's deletion is off; with the account).
- Notices: `held_copy.notice`, in 0156's shape, queued by the sweep (COPY_CLOSED with the deletion day, once per closure;
  COPY_PART_CHANGED with the number of hidden digs, also when a page closed by a review that changed text comes back; COPY_OPEN_AGAIN after
  the COPY_CLOSED of that closure, and sent only once that one was delivered), one per person, page, kind and recorded state;
  `held_copy.claim_notices`, `read_notice` and `complete_notice` are the cross-account marker's, asked by the API's mail loop on its
  system login, never a request login's. `held_copy.notice_verdict` decides at send time: SEND, WAIT (the page under a new review, or the
  closed notice not yet decided; no try used) or why not (ACCOUNT_GONE, COPY_GONE, OVERTAKEN, CLOSED_NOT_TOLD; the sender adds
  ADDRESS_REFUSED, the twentieth failure MAIL_FAILED, kept in `dropped_reason`). A failed send waits from one minute, doubling, up to six
  hours, so twenty tries span about three days; the give-up is logged. A crash between a send and its settle may send that mail twice, as
  0156's notices. 0265's `mark_deleted` restated: the copy's notices go with the copy, by any Delete. A person's data export does not carry these notices (they hold a kind, a date and a count, and the copy itself is in the export).
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT`) where a count, an owner, a definer flag, a search_path,
  a grant or a trigger is not as above, or the owner of 0256's objects could not read what the helpers read.
- Where it is tested: `tests/integration/private-copy-after-a-review-0269.test.ts` (its last case replays the step by its receipt and
  postcondition) and `tests/integration/private-copy-runner.test.ts`.

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new tables
and functions their owner. It restates seventeen functions in place (0126's run_removed_by_synthesis_check; 0256's guard_record, line_front,
line_json, answers_json, digs_json, read_own_copy and read_dig; 0262's reserve_dig and prepare_copy_erasure; 0264's list_own_copies; 0265's
read_newest_material, reopen_dig, read_own_page, record_answer and mark_deleted; 0266's dig_material_reviewed); every step whose postcondition digests one of them is named in its `amendsPostconditionsOf` (`function_definition`):
0126 (with the binding's reason), 0256 (with record_answer, mark_deleted, read_dig, and the page_base_id column and trigger on its line_update
and answer), 0262 (with reopen_dig, read_own_page and prepare_copy_erasure), 0264, 0265
(with dig_material_reviewed, prepare_copy_erasure and mark_deleted) and 0266. The release before has private copies switched off and never runs
beside it. No billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its postcondition digest, which every later `migrate()`
compares.

Its `previous` is 0268, so its `previous.manifestSha256` is the SHA-256 of `skipped-turn-rows-forward0268.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's `NAME`,
`VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## How long a debate takes (0270)

The one hundred and fifty-eighth chain step, after a private copy after a review (0269). Before Start the ask page says what a debate of
the chosen kind usually takes of the person's quota (0243's expected figure). UX review finding 22 (design C of 14 Dec 2026) adds how long
such a debate usually takes until its answer is ready ("Usually ready in 4 to 7 minutes."), measured from the same finished runs, never
guessed. Nothing stored records when a run started or ended, but every AI call's ledger row does (`ledger.ledger_entry.started_at` and
`finished_at`, indexed by run since 0210), so this step reads those; it stores nothing new.

- `0270_run_ready_minutes.sql`, `run-ready-minutes-forward0270.json`, `packages/db/src/migration-forward0270.ts`
  (`loadForward0270`, appended last to `STEPS`, `MIGRATION_FORWARD0270_` refusals): one function, `SECURITY DEFINER` and kept by the
  migration's owner as 0243's estimator reads are, granted to `debateai_rls_all_accounts` alone (the API's system login inside the
  room estimator's cross-account frame, X20, as 0243's `ledger.read_expected_samples`):
  - `ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])`: the finished runs of one kind exactly as 0243's `ledger.read_expected_samples` finds them (the same inputs, filters,
    owner and width limits and order), each with the whole seconds from its first AI call's start to the end of its last AI call that
    is not its story's (a call site starting `STORY:`; the story is written after the answer is shown). A run with no call on record,
    or one that took longer than six hours (a month pause, a Continue after a failure), is left out. Out-of-range sizes or a missing
    input: 22023 `EXPECTED_READY_SAMPLES_INPUT_INVALID`.
  - Ids, kinds, counts and times only: nothing a person or a model wrote.
- The API (`packages/budget`'s `RecentRunsReadyEstimator` and `PostgresExpectedReadySampleSource`) turns five or more runs of a width into
  whole minutes, the 10th percentile rounded down and the 90th rounded up, and the room read sends them as
  `start_step.ready_minutes_by_paths`. Fewer runs: no figure, and the page says it cannot tell yet.
- Its behaviour on real rows: `tests/integration/run-ready-minutes-0270.test.ts` (a kind's runs timed to the answer, the story's calls
  left out; a run with no call or one past six hours left out; the sizes checked; who may call the read; the step applied twice).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls; no earlier table,
trigger, function or grant changes (0243's read is read, never replaced). No billing relation or function, so its manifest names 0130's
verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the function's owner, definer flag, settings, volatility, body and ACL),
which every later `migrate()` compares.

The database step goes first: the release that says the minutes calls a function only this step creates. The release before never calls
it, so the step can stay applied if the site goes back.

Its `previous` is 0269, so its `previous.manifestSha256` is the SHA-256 of `private-copy-after-a-review-forward0269.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0270 first, renumber this step as 0193's section says.

## A private copy's loose ends (0271)

The one hundred and fifty-ninth chain step, after how long a debate takes (0270). Since 0269 the site deletes what a person keeps on a
public debate closed for good, 30 days after she was told. This step makes what is kept after that deletion match the Privacy Policy, and
closes three gaps.

- `0271_private_copy_loose_ends.sql`, `private-copy-loose-ends-forward0271.json`, `packages/db/src/migration-forward0271.ts`
  (`loadForward0271`, appended last to `STEPS`, `MIGRATION_FORWARD0271_` refusals).
- Twelve months, in one place: `held_copy.site_record_expired(timestamptz)` says whether a moment is twelve months or more before now,
  counted in UTC. After a site deletion, the deletion record (0269's `held_copy.site_deletion`), her notices of that page (marked done,
  `site_deleted_at`), the mark that she was told and the note of runs left behind all go twelve months after they were written, removed
  both by the runner's sweep (0269's `held_copy.settle_copy_pages`, restated; it runs while the API's switch is off too) and by the site's
  deletion (0269's `erasure_held_copy.prepare_closed_copy_erasures`, restated, at the start of a pass).
- A leftover no longer keeps the whole copy: `held_copy.left_behind` (who, which page, which run, why: NOT_A_DIG, OWNER_CHANGED or
  PUBLIC; no text). Before, a run the site's deletion could not take refused the whole deletion (CLOSED_COPY_ERASURE_LEFT_BEHIND) and kept
  everything. Now what can be taken is deleted, the deletion record written and her notice marked done; each run left where it is is
  noted, and the answer's code says how many and why (`CLOSED_COPY_ERASURE_LEFT_BEHIND_<n>_NOT_A_DIG_<n>_OWNER_CHANGED_<n>_PUBLIC`, with
  the outcome PREPARED). A noted run brings the notice back no more and gets no new mail. `held_copy.owner_has_takeable(uuid,uuid)` says
  whether a person has on a page something the deletion could take (a live copy, or a stray or a made reserved run not noted as left
  behind); 0269's `held_copy.page_owed` is restated so a person already told is owed a pass only for that.
- Nobody is told of a deletion that cannot come: a closed notice is queued only for someone with something on the page the deletion can
  take (`held_copy.owner_has_takeable`), and a deletion that took nothing writes no record. The note of a run left behind
  (`held_copy.left_behind`) stays while that run is kept there, noted before her reservations go, with its true reason (a run whose first
  or last owner is not her is OWNER_CHANGED). The mark carries whether her closed mail was delivered; a notice re-made from it counts as
  delivered exactly then, so an open-again mail follows the usual rule. The revoke names the same logins as 0269's, the team's owner
  login included.
- The mark is kept by `held_copy.keep_closure_told()`, a trigger before a row of 0269's `held_copy.notice` is deleted: her own Delete
  takes the copy row, and its notices with it by their foreign key, so the mark is written there and not only in `mark_deleted`. It is
  not written for a notice already marked done (its twelve months are over), nor when her account goes (its rows are gone by then).
- Told once, also after her own Delete: `held_copy.closure_told` (who, which page, which closure, when told, when marked; no mail and no
  text). 0269's `held_copy.mark_deleted` is restated: before her notices go with the copy, a mark of each closed notice of a closure still
  in force stays. The site's deletion leaves the same mark when it finds nothing of hers left (GONE). When a run of hers turns up on that
  page later, the sweep turns the mark into a closed notice that is not mailed (`dropped_reason` TOLD_BEFORE, 0269's
  `notice_dropped_reason_check` on `held_copy.notice` replaced with that one more reason), counted from when she was told, so the site
  takes it at once; and nobody with a mark is queued a new closed notice.
- The two new tables and two new helpers are owned by the owner of 0256's objects, carry the truncate guard (tables) and are granted to no
  login; the four restated functions keep their owners and grants.
- Codes, ids and times only: no question, answer, path or page text is read or written in the clear.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_LOOSE_ENDS_0271_DRIFT`) where a count, an owner, a definer flag, a search_path,
  a restated body, the CHECK or a grant is not as above.
- Where it is tested: `tests/integration/private-copy-loose-ends-0271.test.ts` (its last case replays the step by its receipt and
  postcondition).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new tables
and helpers their owner. It restates four functions in place (0269's page_owed, settle_copy_pages and prepare_closed_copy_erasures, and
mark_deleted, last restated by 0269) and replaces 0269's CHECK on `held_copy.notice`; every step whose postcondition digests one of them
is named in its `amendsPostconditionsOf` (`function_definition`): 0256 (mark_deleted), 0265 (mark_deleted) and 0269 (the four functions,
with `held_copy.notice` and `notice_dropped_reason_check`). The release before has private copies switched off and never runs beside it.
No billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its postcondition digest (its two tables, its six
functions and the CHECK, each whole), which every later `migrate()` compares.

Its `previous` is 0270, so its `previous.manifestSha256` is the SHA-256 of `run-ready-minutes-forward0270.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's `NAME`,
`VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## A private copy's dig check (0272)

The one hundred and sixtieth chain step, after a private copy's loose ends (0271). Before a dig starts, the page asks for its brief: an AI
reads the place being dug and says what the dig will try to settle. The brief is never written for a dig Start would refuse. For a dig on
a person's private copy of a public debate, Start decides the place once, by 0262's reservation (`held_copy.reserve_dig`, last restated by
0269); part of what it checks (whether a place of the public page changed after the copy's moment, whether the public dig named is still
allowed and not taken off by a review) reads tables the API cannot read. This step gives the API the same checks, read only, for the brief
of a dig started inside a private copy.

- `0272_private_copy_dig_check.sql`, `private-copy-dig-check-forward0272.json`, `packages/db/src/migration-forward0272.ts`
  (`loadForward0272`, appended last to `STEPS`, `MIGRATION_FORWARD0272_` refusals).
- One new function in 0256's `held_copy`, owned as 0256's (and as `reserve_dig`), the API's on `debateai_billing_runtime`, only inside
  the person's own signed-in request (outside one it refuses, 42501 `REQUEST_OWNER_MISMATCH`, as `reserve_dig` does):
  `held_copy.check_dig(uuid,uuid,uuid,uuid,text)` (outcome and dig level for the same owner, page, parent run, parent's public reference
  and position as `reserve_dig` takes, without its run id): `reserve_dig`'s checks in its order and with its answers (`NOT_PUBLIC`,
  `HIDDEN`, `PARENT_UNKNOWN`, `HIDDEN_BY_REVIEW`, `TOO_DEEP`, `NEWER_THAN_COPY`), `ALLOWED` with the level where `reserve_dig` would
  reserve. It takes no lock, makes no reservation and tidies no old one; the one answer of `reserve_dig` it never gives is `BUSY`, which
  counts reservations. `STABLE`; ids, codes and a level only, no text of the copy or the page.
- The API (`apps/api/src/private-copy.ts`, `privateCopyCheck`) answers a refused check as Start answers the same refusal, and
  `POST /v1/asks/dig-brief` asks it before any AI call for a dig inside a private copy. Start itself still decides with `reserve_dig`.
- Its closing `DO` block refuses to apply (`PRIVATE_COPY_DIG_CHECK_0272_DRIFT`) where the owner (0256's, and `reserve_dig`'s), the definer
  flag, the volatility, the search_path or the grant is not as above, where any other login may run the function, or where its owner could
  not call or read what it calls or reads.
- Where it is tested: `tests/integration/private-copy-dig-check-0272.test.ts` (each answer beside `reserve_dig`'s for the same place,
  nothing written, the request's owner only, and the step applied again by its receipt and postcondition).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed` line above the block that gives the new
function its owner. Nothing earlier changes, so it amends no postcondition, and the release before never calls the function, so the step
can stay applied if the site goes back. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its
postcondition digest (the function whole), which every later `migrate()` compares.

Its `previous` is 0271, so its `previous.manifestSha256` is the SHA-256 of `private-copy-loose-ends-forward0271.json`. Until the step
is applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the loader's `NAME`,
`VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that name the file).

## A gate re-opened from the Team page, OpenAI's too (0273)

The one hundred and sixty-first chain step, after a private copy's dig check (0272). The site gains one more spending gate, `openai`,
which caps what OpenAI's own service may be paid, as the other gates cap theirs. The Owner re-opens a halted gate from the Team page
through 0209's door, and that door checks the gate's name against a fixed list that knew only the gates of its day. This step adds
`openai` to the list and changes nothing else.

- `0273_gate_reopen_openai.sql`, `gate-reopen-openai-forward0273.json`, `packages/db/src/migration-forward0273.ts`
  (`loadForward0273`, appended last to `STEPS`, `MIGRATION_FORWARD0273_` refusals).
- `staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)`: 0209's, word for word, with `'openai'` added to the names its
  `GATE_REOPEN_COMMAND_INVALID` check takes (`deepinfra`, `anthropic`, `perplexity`, `bedrock` and `nanogpt` stay). A name outside the
  list is still refused. Same owner (`debateai_staff_security_owner`), definer flag, path and grants (CREATE OR REPLACE keeps them): the
  API's `debateai_billing_runtime` alone. `staff.gate_reopen_body` carries the gate's name as given, so it is not restated.
- Its closing `DO` block refuses to apply (`GATE_REOPEN_OPENAI_0273_DRIFT`) where the door's owner, definer flag, volatility, path or
  grants are not as 0209 left them.
- Where it is tested: `tests/integration/gate-reopen-0209.test.ts` (it applies every step, so it runs on this one's door: the `openai`
  gate re-opened as the others are, and a made-up gate name still refused).

Its header declares `-- n1: drained` and `-- n1: keeps-verifier`: it restates one function of 0209 in place, whose body 0209's
postcondition digests, so its `amendsPostconditionsOf` names 0209 (`function_definition`,
`staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)`). The release before keeps working on it: its API sends only the gate names it
knows, which are still taken, with the same arguments and the same answers. No billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`:
its check is its postcondition digest (the function whole), which every later `migrate()` compares.

Its `previous` is 0272, so its `previous.manifestSha256` is the SHA-256 of `private-copy-dig-check-forward0272.json`. Until the step is
applied anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's
section, with this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and
recompute `previous.manifestSha256`; to renumber it, do as 0193's section says (the file name, the manifest's name and `version`, the
loader's `NAME`, `VERSION`, `MANIFEST_PATH`, `PREVIOUS` and refusal prefix, `STEPS`, this section, the ordinal above, and the tests that
name the file).

## When a running debate is usually ready (0274)

The one hundred and sixty-second chain step, after a gate re-opened from the Team page, OpenAI's too (0273). UX review finding 24 (design C as the owner picked it
on 14 Dec 2026, at the foot of every page): while a person's debate runs, a bar at the foot of every page says how far it is and
"Usually ready by 14:38". That clock time is measured, never guessed: the debate's first AI call, plus the 90th percentile of how long the
finished debates of the same kind took until their answer was ready (0270's read). The API needs the debate's kind exactly as 0270 groups
the finished runs, and when its first AI call started; nothing stored says either to the person's own request, so this step reads them.
It stores nothing new.

- `0274_run_ready_by.sql`, `run-ready-by-forward0274.json`, `packages/db/src/migration-forward0274.ts`
  (`loadForward0274`, appended last to `STEPS`, `MIGRATION_FORWARD0274_` refusals): one function, `SECURITY DEFINER` and kept by the
  migration's owner as 0261's person read is, granted to `debateai_billing_runtime` alone (the API's request login inside the person's
  own request):
  - `ledger.read_own_run_ready_kind(uuid,uuid)`: `{plan_tier, panel, depth, depth_mode, scrutiny, answer_length, web, dig, paths,
    first_call_at}`, the debate's own columns as 0270 reads the finished runs' (each as stored, null where the debate has none) and the
    start of its first AI call that is not its story's (null before any call). SQL NULL when the connection is not the owner's or the
    debate is not theirs (its latest owner), as 0261's `core.read_failed_run_end`.
  - Ids, kinds and one time only: nothing a person or a model wrote.
- The API (`apps/api/src/run-ready-by.ts`) asks 0270's estimator for that kind and sends `ready_by` on the owner's GET /v1/runs/{id} while
  the debate runs: the first call plus the figure's high minutes. No figure for the kind (fewer than five finished), no call yet, or a read
  that fails: no `ready_by`, and the bar says no time.
- Its behaviour on real rows: `tests/integration/run-ready-by-0274.test.ts` (the owner's debate's kind and first call, the story's calls
  left out, null before any call; nothing to another person or outside the owner's request; who may call the read; the step applied
  twice).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls; no earlier table,
trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the function's owner, definer flag, settings, volatility, body and ACL), which
every later `migrate()` compares.

The database step goes first: the release that sends `ready_by` calls a function only this step creates. The release before never calls
it, so the step can stay applied if the site goes back.

Its `previous` is 0273, so its `previous.manifestSha256` is the SHA-256 of `gate-reopen-openai-forward0273.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0274 first, renumber this step as 0193's section says.

## A one-company debate's points checked by the same company (0275)

The one hundred and sixty-third chain step, after when a running debate is usually ready (0274). A point's review (agree, dispute, cannot
assess) comes from an AI of another company than the point's author, and 0019's trigger on `ledger.node_review` refuses one whose two
texts come from the same company (`PRODUCER_GRADING_FORBIDDEN`). A debate that could only start on the AIs of one company has no other
company to ask, so its points could never be reviewed. This step lets the same company review a point there, and only there.

- `0275_same_company_review.sql`, `same-company-review-forward0275.json`, `packages/db/src/migration-forward0275.ts`
  (`loadForward0275`, appended last to `STEPS`, `MIGRATION_FORWARD0275_` refusals).
- `ledger.reject_same_maker_node_review_v2()`, new: 0019's function, word for word, except that equal makers are taken when all of this
  holds:
  - the review's own run row says, in its receipt, that it is a one-company debate: `core.run.envelope_basis` holds the member
    `one_company` with exactly the JSON value `true`. A receipt without it, with `false` or with the text "true", and a run row that is
    missing or that row security hides from the writer, are a refusal;
  - the review's text is another record than the author's, and both were written in that same run.
- What stays refused everywhere: a missing maker on either side, and a point that is not that run's or not that text's
  (`NODE_REVIEW_AUTHOR_LINEAGE_MISMATCH`). A review by another company is taken in both kinds of debate, exactly as before: the two new
  conditions on the texts are asked only when the makers are equal, so no answer changes for a debate of several companies.
- The trigger `reject_same_maker_node_review` on `ledger.node_review` is 0019's (same name, table, timing and event), re-created on the new
  function. A second trigger beside it could only refuse more, and the rule about who may review a point must stand in one place.
- `ledger.reject_same_maker_node_review()`, 0019's function, stays as 0019 and 0056 left it and nothing calls it: a step that runs beside the
  release before drops nothing. A later step may drop it once no release older than this one can run on the database.
- Why the receipt can be trusted: it is written once, by `core.create_encrypted_run` at admission; no application role may insert into
  `core.run` or update it, and 0177's guard refuses every later change of the receipt, the table's owner included. The database keeps the
  receipt it is handed: that a debate really had one company to ask is the rule of the API's admission code, whose login is the only one
  that can hand one over. `packages/budget` refuses a malformed receipt when it reads it, not when it is written.
- Writer's rights (`SECURITY INVOKER`), 0056's path and no grant (a trigger function needs none; `PUBLIC`'s default one is revoked). The
  table keeps one review per point (`UNIQUE (node_id)`) and its append-only guards. The step's closing `DO` block refuses to apply
  (`SAME_COMPANY_REVIEW_0275_DRIFT`) where the new function's rights, path or grants or its trigger are not as said here, or where 0019's
  function is missing, changed or still called.
- Its behaviour on real rows: `tests/integration/same-company-review-0275.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: it adds one function, and swaps one trigger's function under a
`-- n1: reviewed` line, as 0178 does. The release before starts on a database that has it and writes its reviews there: no receipt it writes
says one company, so each review gets the answer 0019's function gives. The swap takes the table's strongest lock until the step commits,
so a read or write of a review waits that long, as in 0178 and 0232. 0019 and 0056 are in the sealed base, whose steps have no
postcondition, and no step of the chain digests this trigger, so its `amendsPostconditionsOf` is empty. No billing relation or function, so
its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no
`replayVerifierSql`: its check is its postcondition digest (the new function whole, and the trigger that calls it with whether it is on),
which every later `migrate()` compares.

The database step goes first: a release that writes such a review is refused by a database without this step.

Its `previous` is 0274, so its `previous.manifestSha256` is the SHA-256 of `run-ready-by-forward0274.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0275 first, renumber this step as 0193's section says.

## What an open page is told the moment it changes (0276)

The one hundred and sixty-fourth chain step, after a one-company debate's points checked by the same company (0275). A page that stays open
holds one line to the API (`GET /v1/public/debates/{id}/live`, `GET /v1/live`), which says only that something changed; the page then reads
again through its normal route. To know that something changed, the API compares MARKS every few seconds: digests of what a page is made of.
This step adds the reads of the marks.

- `0276_live_marks.sql`, `live-marks-forward0276.json`, `packages/db/src/migration-forward0276.ts`
  (`loadForward0276`, appended last to `STEPS`, `MIGRATION_FORWARD0276_` refusals): four reads and three helpers no login runs, `SECURITY
  DEFINER` and kept by the migration's owner, as 0274's read. No table, index or trigger: a mark is worked out from rows the product writes anyway, so a write by the
  release before moves it exactly as one by this release does.
  - `identity.read_live_public_marks(uuid[])`: one row for each asked publication that is public now under that very reference, `SHOWN` with
    the mark of what its page shows, or `HELD` with one fixed word. The mark moves when, and only when, the public read's answer changes
    (the number of upvotes aside): it holds the names, contributions, main answer, reports, corrections and notices the page shows, and
    leaves out what the page does not show (a dig that runs or was refused, a report being written, votes, complaints, a team action with no
    result on the page, a newer sealing of the same words).
  - `identity.read_live_own_marks(uuid[])`: one row for each asked account, the mark of its own list, its private copies with it: what a
    review of a public debate did to a copy there moves it.
  - `identity.read_live_debate_marks(uuid[],uuid[])`: an account and a debate in pairs; one row for each pair where the account is the
    debate's latest owner, the mark of the debate with its digs, and the public page it has now. Whether the owner is still served the debate
    is the API's read to decide; whatever that depends on moves the mark. For a dig of a private copy the mark holds the copy's page too, with
    the public part it rests on.
  - `identity.read_live_sessions(text[])`: the sign-ins among the asked token hashes that are good now, under 0231's conditions and without
    its writes, so an open page never keeps anyone signed in.
  - `identity.live_page_mark(uuid,boolean,integer,timestamptz)`, `identity.live_private_things(uuid)`, `identity.live_private_page(uuid,uuid)`:
    the helpers: a public page's digest, now or as of a copy's moment; what a person keeps beside public debates; what they are told of one.
  - Digests only: no text and no name leaves a function, and no id that was not asked with, except a debate's own public reference and a
    sign-in's own ids.
- Grants: the three mark reads go to `debateai_rls_all_accounts` alone (they read across accounts; the API's system login), the sign-ins'
  read to `debateai_authorization_runtime` alone, as 0231's.
- Its behaviour on real rows: `tests/integration/live-marks-0276.test.ts`. `tests/integration/public-tree-flow.test.ts` holds every look it
  takes at a public page against that page's mark, and fails when one of the two moves without the other.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: seven new functions the release before never calls; no earlier table,
trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (each function's owner, definer flag, settings, volatility, body and ACL), which
every later `migrate()` compares.

The database step goes first: the release that keeps the line open calls functions only this step creates. The release before never calls
them, so the step can stay applied if the site goes back. A later step that adds something a page shows restates the mark it belongs to.

Its `previous` is 0275, so its `previous.manifestSha256` is the SHA-256 of `same-company-review-forward0275.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0276 first, renumber this step as 0193's section says.

## What was made before Start comes back when we stop the debate (0277)

The one hundred and sixty-fifth chain step, after what an open page is told the moment it changes (0276). Before a debate or a dig exists,
small AI calls already work for the person: the clarifying questions and a dig's brief (0144's `identity.ask_clarify_charge`) and the path
list (0158's `identity.pre_start_charge`). All of them count in the person's quota the moment they are made, and stay counted when the
person never starts. When we stop the debate they were for, they are given back; until this step only the path list's could be, through
0165's try. This step gives the small calls the same, and readers that give both back.

- `0277_before_start_link.sql`, `before-start-link-forward0277.json`, `packages/db/src/migration-forward0277.ts`
  (`loadForward0277`, appended last to `STEPS`, `MIGRATION_FORWARD0277_` refusals).
- `identity.ask_clarify_try`: which question a small call was made for (a keyed hash of a random id, never of its words).
  `identity.before_start_link`: each time a call was given to a debate, numbered, the highest number the one that counts. A path list's first
  debate stays in 0165's own row; only a later one is written here. Both append-only (`BEFORE_START_APPEND_ONLY`), read by no login, and gone
  with their account.
- `identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text)`: 0144's writer and the question's row, or
  neither. It takes the person it is handed, so only `debateai_rls_all_accounts` (the system login) may call it, as 0171 made 0144's.
- `identity.link_before_start_calls(uuid,text,uuid)`: at Start, the question's calls given to the new debate: those no debate has (the path
  list's through 0165's `identity.link_pre_start_try`), and those whose debate the person took back while it waited. A call another debate
  used stays that debate's, and so does one we had given back before the person took its debate back: moved, it would count again.
- The rule, `core.before_start_given_back_until(uuid,boolean)`, is asked of the newest run of the debate (`core.run_line(uuid)`, over 0123's
  `core.run_supersession`): a debate that waits through an upload is re-admitted as a new run and its calls stay linked to the old one, which
  0168's readers never follow.

| The debate's newest run | Small calls | Path list |
|---|---|---|
| `RUN_SETUP_FAILED:` any code but the one below; `PATHS_SET_MISSING`, `START_MENU_INVALID`, `PATHS_OVER_RECEIPT` | given back | given back |
| set aside (0123's waiver, one company at pickup included), also after a Continue | what was recorded before 0168's bound: given back | the same |
| ended (0261's `ledger.run_end_waiver`) | given back | given back |
| failed on our side and can still continue; stopped at a limit (the person's quota, the debate's own, the site's day), which no Continue takes up | counted | counted (0168's readers give it back while failed, unless `core.run_pre_start_kept`) |
| stopped by the person: `RUN_SETUP_FAILED:CANCELLED_BY_PERSON`, or one of the three `DELETED_BY_PERSON` codes of `core.run_stop_is_the_persons(text)`; also when a waiver is written for it | counted, but for what a set-aside gave back before a Continue | the same (0168's readers would give it back) |
| deleted by the person (`core.run_deleted_by_person_at(uuid)`, over `identity.private_erasure_audit_binding`) | as it stood at the Delete: given back only for a stop of ours before it | the same |
| none, waiting, running, finished | counted | counted |

- The readers, beside the older ones and never instead of them in the database: `identity.read_before_start_spent(uuid,timestamptz,timestamptz)`
  (for `identity.read_ask_clarify_spent` and `identity.read_pre_start_spent` together),
  `identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean)` (what to subtract from
  `billing.read_internal_grant_spent`), `identity.read_run_quota_used_v2(uuid,uuid)` (for `identity.read_run_quota_used`), and
  `staff.read_team_before_start_given_back(timestamptz,timestamptz)` (what to subtract from `staff.read_team_internal_spent`; no login may call
  it, for it is a team amount). Those that take a person refuse another connection (0171's `identity.request_owner_matches`).
- A step that runs beside the release before replaces nothing, so 0140's `billing.reserve_internal_provider_call`, 0142's
  `staff.read_team_room` and the two staff pages still count a small call that was given back. A later drained step may restate them.
- A give-back counts in the window its call was made in, as 0165's, so the current month is not credited for an older call. A month that has
  ended may be lowered by a give-back of ours, never raised (the test over random histories in the file below). The one exception is an
  instant long: a stop of ours written while the person's Delete of the same debate is being written counts again once that Delete commits.
- Its behaviour on real rows: `tests/integration/before-start-link-0277.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new tables and new functions, which the release before never names. The
foreign key to 0144's table is the new table's own constraint, and 0144's postcondition digests only the constraints of its own table, so its
`amendsPostconditionsOf` is empty. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its
postcondition digest (both tables and every function, whole), which every later `migrate()` compares.

The database step goes first: a release that calls these functions is refused by a database without this step.

"Never raised" relies on two things the step cannot enforce:

- Work that puts a set-aside or stopped debate back in line keeps the same run. The rule reads the newest run, and a replacement run has no
  waiver: a debate set aside, continued and then replaced by a new run would count again what the set-aside gave back.
- `core.continue_failed_run` refuses the person's own codes. Today it refuses only those that begin with `RUN_SETUP_FAILED:`, and no code
  writes the others: whatever first writes `DELETED_BY_PERSON` or `RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON` makes Continue refuse them. A
  waiver written with such a stop would otherwise give everything back at the Continue, and the next stop would count it again.

Its `previous` is 0276, so its `previous.manifestSha256` is the SHA-256 of `live-marks-forward0276.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0277 first, renumber this step as 0193's section says.

## Deletes by debate (0278)

The one hundred and sixty-sixth chain step, after what was made before Start comes back when we stop the debate (0277). 0277's rule asks of each
debate a person's calls before Start were given to when its person deleted it (`core.run_deleted_by_person_at(uuid)`, the earliest row of
`identity.private_erasure_audit_binding` for that debate). No index led with the debate, so each such question went through every person's
Deletes, and took longer with each new one.

- `0278_private_erasure_audit_binding_run.sql`, `private-erasure-audit-binding-run-forward0278.json`,
  `packages/db/src/migration-forward0278.ts` (`loadForward0278`, appended last to `STEPS`, `MIGRATION_FORWARD0278_` refusals):
  `identity.private_erasure_audit_binding_run` on `identity.private_erasure_audit_binding (run_id)`.

Its header declares `-- n1: expand`, `-- n1: keeps-verifier` and `-- n1: outside-transaction`, and its body is ONE
`CREATE INDEX CONCURRENTLY IF NOT EXISTS …`, for the reasons the recovery notice due indexes give (0179-0181, above): it cannot be a section of
0277, because `CREATE INDEX` without `CONCURRENTLY` on an existing table is refused in an expand step, and a concurrent build cannot run inside
a transaction block. `CONCURRENTLY` takes SHARE UPDATE EXCLUSIVE only, so people keep deleting debates during the build. `migrate()` builds it
on its session first, then records the step in a step transaction that refuses `MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID` unless the index is
valid and on its table.

It shares the loader of 0179 (`packages/db/src/migration-forward-concurrent-index.ts`, `loadConcurrentIndexStep`) and has no
`replayVerifierSql`: the postcondition is the index row whole (its definition, valid, ready, not unique, its owner). It keeps 0130's verifier
(`verify-effective-capabilities-130.sql`), so its manifest names it as both `previous.verifierSha256` and its own. No table, column, function or
grant changes, and no earlier step is amended. `tests/integration/private-erasure-audit-binding-run-0278.test.ts` asks for that read's plan and
refuses one that does not search the index.

The release before never needs it and is not harmed by it, so the step can stay applied if the site goes back.

Its `previous` is 0277, so its `previous.manifestSha256` is the SHA-256 of `before-start-link-forward0277.json`: an edit to 0277's SQL changes
that manifest, and then this step's. Until the step is applied anywhere its SQL may still change; after an SQL edit recompute
`migration.sha256` in its manifest (the one-liner of 0184's section, with this step's manifest). When another branch takes 0278 first,
renumber this step as 0193's section says.

## A waiting debate or dig starts in the new release on the same run (0279)

The one hundred and sixty-seventh chain step, after Deletes by debate (0278). Work can wait in line while the site is uploaded: a person's
month is spent, or there is no room yet. The new release could start such a run only by asking its
question again as a NEW run (0123's re-admission), and nothing of what makes a run a dig is copied to a new run: not its link to the
debate it was dug from (0131), its place in the investigation (0133), its picks (0135), its place on a public debate (0137), its copy of
that page (0147) or its place on a private copy (0256); nor, for a debate and a dig alike, the small charges made before it started (0165)
and the figure it was asked with (0243). From this step the new release starts the SAME run, moved as a paused debate is when its person
presses Continue (0143's `identity.run_handover`, one row per move). Nothing is copied, because nothing changes hands.

- `0279_waiting_run_handover.sql`, `waiting-run-handover-forward0279.json`, `packages/db/src/migration-forward0279.ts` (`loadForward0279`,
  appended last to `STEPS`, `MIGRATION_FORWARD0279_` refusals).
- `identity.record_run_handover(run, to release, to settings version)`, new: one hop, with 0143's own checks (the release is the current one
  and has passed the version) under 0143's own lock of the run. MOVED; ALREADY; VERSION_FIXED (it is this release's on another version:
  0143 records moves between releases only); NOT_CURRENT; VERSION_NOT_PASSED; NOT_FOUND. It decides nothing about the run's state, so NO
  ROLE may call it: a definer that has found its own reason why the run may move calls it in the transaction that acts on the move.
- `identity.start_waiting_run_in_release(run, started at, to release, to settings version)`, new, the API's login's: the hop and 0083's
  `core.run_wait_start` row, both or neither, under a lock of the run's own row in line. The caller places the hold and queues the first job
  in the same transaction. So a run that still waits was never moved: when an upload is undone before the start, the release before finds
  the run as it left it; and of two processes that start it at once the second reads NOT_WAITING.
- `identity.read_waiting_dig(run)`, new, the API's login's, read only: OPEN, UNDER_REVIEW, NOT_PUBLIC or PARENT_GONE, so a dig whose public
  debate was hidden, deleted or taken back while it waited is closed with that reason and never started; NULL for a debate, and for a dig
  that is not the caller's to read.
- 0277's rule about the calls made before Start needs nothing here: it asks the newest run of the debate, and a run started by this step is
  the run it was, so its calls stay linked to it, counted while it waits, runs or has finished and given back when we stop it.
- When an upload is undone after the start, the run is the newer release's: that release's retirement sets its open work aside (0123), and
  the person's Continue in the release before moves the same run back by 0165's function.
- Its behaviour on real rows, with two releases' applications on one database: `tests/integration/waiting-run-handover-0279.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three functions the release before never calls, and rows in 0143's and
0083's own shapes, which that release already reads (its lists, claims, retirement and Continue read `identity.run_release_now`). No table,
column, trigger, index, earlier function or grant of an earlier object changes, so its `amendsPostconditionsOf` is empty. No billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and
its own. It has no `replayVerifierSql`: its check is its postcondition digest (the three functions whole), which every later `migrate()`
compares, and its closing `DO` block (`WAITING_RUN_HANDOVER_0279_DRIFT`) refuses to apply where their rights, path or grants are not as said.

The database step goes first: without it a release that carries this code finds no function to start a waiting run with, and the run waits.

Its `previous` is 0278, so its `previous.manifestSha256` is the SHA-256 of `private-erasure-audit-binding-run-forward0278.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0279 first, renumber this step as 0193's section says.

## The result a debate hands over (0280)

The one hundred and sixty-eighth chain step, after a waiting debate or dig started in the new release on the same run (0279). Intent first, part 3a,
and stage 1 "one answer": when the person asked for a thing (a recipe, a plan, a letter), the debate does not only judge. At its end one AI writes the thing
itself, and that is the answer. The answer's plain text stays where answers always were; its structure (the end game) and the notebook it
was written from are kept beside it, once per version of the answer, sealed under the debate's own key as 0160's gap round is, where the
release before never looks.

- `0280_path_result.sql`, `path-result-forward0280.json`, `packages/db/src/migration-forward0280.ts`
  (`loadForward0280`, appended last to `STEPS`, `MIGRATION_FORWARD0280_` refusals): one table and six functions, copied from 0160's sealed
  tables trigger for trigger:
  - `core.path_result_part`: one sealed insert-once row per (`run_id`, `part`), `run_id` referencing `core.run`, with its envelope
    (`content_ciphertext`), its 32-byte attestation and `recorded_at`. Its `part` is checked by name, one of four kinds:
    - `endgame:first` or `endgame:<update id>`, the end game of the first answer or of the version that update wrote, and
      `notebook:first` or `notebook:<update id>`, the notebook that version was written from; the two are written in one statement;
    - `settled:b1`..`settled:b8`, what a path settles (0160's answer so far holds the rest; both are written in one statement, the part
      only when the row is);
    - `report:<report id>`, what a private report's answer was told of (never in 0136's content).

    The size of an envelope as text is at most 262144 bytes for `settled:`, the gap round's bound, and 1048576 for the other three, which
    hold whole texts that are never cut. Truncate guard, `reject_mutation` (append-only), 0040's erasure barrier, and its own two content
    guards: the plaintext guard (`core.enforce_content_ciphertext_path_result_part()`) and the attestation guard
    (`core.enforce_content_attestation_v2_path_result_part()`, `SECURITY DEFINER`), bound to `part`.
  - `core.record_path_result_part(uuid,text,jsonb,bytea)`: `RECORDED`, `ALREADY` (the first stays) or `RUN_ERASED`; `PATH_RESULTS_INVALID`
    for a part name outside the four kinds, before any read.
  - `core.read_path_result_parts(uuid,text)`: the parts of one kind (`settled`, `report`, `endgame` or `notebook`), `[{part, content}]` in
    part order, `[]` when none, NULL when the debate is erased; `PATH_RESULTS_INVALID` for another kind, before any read.
  - `core.read_end_game_turn(uuid)`: how often this copy of the debate began again, the rows its newest task has in 0165's
    `core.work_item_retry` and `core.work_item_reopen`; 0 when it has no task. Beside it, what decides whether it can begin again after
    this turn: whether its one automatic retry is used, and 0168's `core.read_run_continue` facts of its latest owner's Continue (re-opened,
    how many continues failed). Numbers and flags only.
  - `core.run_has_end_game(uuid)`: whether the debate has a part whose name starts with `endgame:`. It reads the names alone and, unlike the
    parts' reader, answers for an erased debate too: an erased debate's names stay, and nothing opens.
  - Grants as 0160's gap-round functions stand after 0171: the writer and the three reads `SECURITY DEFINER`, kept by the migration's owner
    and granted to `debateai_runtime` alone; the guards to no role; the table to no role.
- The carrier `core.path_result_part` joins `CONTENT_CARRIERS` (packages/crypto). `PostgresPathResultsRepository`
  (`packages/db/src/path-results.ts`) writes and reads the parts: `recordEndGame`, `readEndGame` and `readNotebook`; `recordPathOutcome` and
  `readPathOutcomes` (a path's settled part); `readReportEndGames`. A report's part is written by the report's own writer, in its statement
  (`writeReportWithEndGame`, `packages/db/src/end-game-parts.ts`). A later version's two parts are written by that
  version's own writer, in its statement (`packages/db/src/end-game-parts.ts`), which also measures each part before it is sent.
- Its contract, read from the SQL: `tests/architecture/path-result-0280-contract.test.ts` (insert-once, refuses plaintext, refuses a
  wrong attestation, refuses after erasure, one kind to a read, the grants).

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and six new functions the release before never reads or
calls; no earlier table, trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer flag, settings, volatility, body and ACL, and
the table's owner, ACL, columns, constraints, indexes, triggers and rules), which every later `migrate()` compares.

The database step goes first: the release that keeps an end game calls functions only this step creates. The release before never calls
them, so the step can stay applied if the site goes back.

Its `previous` is 0279, so its `previous.manifestSha256` is the SHA-256 of `waiting-run-handover-forward0279.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0280 first, renumber this step as 0193's section says.

## The result on a public page (0281)

The one hundred and sixty-ninth chain step, after the end game a debate writes (0280). Stage 1 "one answer", Task 13 (design 2026-12-22): a
published debate that asked for a thing shows that thing, its end game, on its public page. The page's first copy
(`serve.publication_snapshot`) cannot hold it, because the release before parses that copy strictly and would skip the whole page over one
member it does not know. So it is kept beside the page's copies, in rows of its own, each sealed under the publication's own key as 0147's
report copy (`identity.public_debate_report`) is. A row is a piece: `first` (the first copy's end game, what its paths settled and the
page's own notebook), an update's id (that later main answer's end game and notebook) and `advice` (whether the page carries the line that
the answer is no professional advice), which outlives the others.

- `0281_public_debate_result.sql`, `public-debate-result-forward0281.json`, `packages/db/src/migration-forward0281.ts`
  (`loadForward0281`, appended last to `STEPS`, `MIGRATION_FORWARD0281_` refusals): one table, four definers and the table's own delete
  guard, modelled on 0147's `identity.public_debate_report`:
  - `identity.public_debate_result`: one row per piece of a publication (`publication_ref`, referencing `serve.publication_snapshot`, and
    `piece`, its key), its sealed value (`content_ciphertext`, 0147's content check: the publication's own key id
    `publication-snapshot:<ref>:v1`, a nonce, a ciphertext and a tag, at most 2097152 bytes, 0147's own 2 MiB bound for a report's copy;
    the whole check false where 0147's is NULL, so an object without the envelope's members is refused) and `recorded_at`. Truncate guard
    and `reject_mutation` on UPDATE (append-only), as 0147's copy; DELETE goes through the table's own guard,
    `identity.public_debate_result_delete_guard()` (trigger `reject_unpurged_delete`, a row trigger, not a definer), which refuses with
    0000's SQLSTATE 55000 any DELETE of a row whose copy has no 0151 receipt (the SNAPSHOT's for `first`, that UPDATE's for an update's
    piece; `advice` never has one), the superuser's and the table owner's included.
  - `identity.record_public_debate_result(uuid,uuid,jsonb,jsonb)` (the publication, its debate's owner, the `first` envelope or null, the
    `advice` envelope): `RECORDED`, `ALREADY` (the first ones stay) or `NOT_FOUND` (no such publication, it is not public now, its first copy
    was purged, or the caller is not that owner: 0206's two questions, 0171's `identity.request_owner_matches` then 0131's
    `identity.page_memory_run_owned`, so only the owner in their own request or a login with 0130's cross-account marker, the API's
    publishing sweeps, writes it); `PUBLIC_RESULT_INVALID` before any read.
  - `identity.record_public_debate_result_update(uuid,uuid,jsonb)` (the publication, the version's id, the envelope): written by the API's
    page sweep before it puts that version on the page. `NOT_FOUND` unless the page is public now and the version is one it may show, as
    0250's reader of what is owed asks: not failed, caused by an allowed contribution on this very page, not closed by a review, not purged.
  - `identity.read_public_debate_result(uuid)`: the pieces `[{piece, recorded_at, content}]` while the debate is public (0039's
    `core.run_is_published`, as 0147's reader of the page's reports asks), else `[]`: `first` until its copy's 0151 receipt
    (`identity.public_review_purged`), an update's piece only while its version is on the page and not purged, named by its public reference
    (0149), never by its own id; `advice` always. Unpublished or erased, no row is read again, and the publication's key cleanup destroys
    the key they are sealed under, as for every copy of the page.
  - `identity.purge_public_debate_results(integer)`: decision 36 reaches the pieces. It deletes the piece beside every copy 0151's six-month
    purge took, never `advice` (at most the limit, 1 to 100; `PUBLIC_RESULT_INVALID` otherwise) and returns how many went. It deletes under
    the table's own guard, which lets exactly those rows go, and switches no trigger: 0065's law
    (`tests/architecture/security-migration-0065.test.ts`) allows no definer but 0151's two to switch a guard off. Idempotent. The API's
    purge sweep (`sweepPublicReviewPurge`, apps/api/src/public-flag.ts) calls it on its system login after each pass's pieces; a failed call
    is logged with its code and the next pass finds what is left.
  - Owners and grants: the table and the four definers are the owner's of 0147's `identity.read_public_debate_reports` (a closing check
    refuses an owner that could not read or run what they use); the delete guard is the creator's and leaves PUBLIC, as 0280's guards; no
    role reads or deletes from the table; the writer of a debate's own pieces and the reader leave PUBLIC and are granted to
    `debateai_runtime` alone, the role of the publish transition and of the public page's read; an update's writer and the purge are granted
    to `debateai_rls_all_accounts` alone, the cross-account marker, as 0171 made 0137's page writer and 0151's purge.
- The API writes a debate's own pieces right after each publish and a version's in the page's sweep
  (`PostgresPublicPageRepository.recordResult` and `recordUpdateResult`, packages/db/src/public-tree.ts) and reads them in the public page's
  read (`readResult`), opening each with the publication's key.
- Its contract, read from the SQL: `tests/architecture/public-debate-result-0281-contract.test.ts` (insert-once, refused for a publication
  that is not live and for a version the page may not show, unreadable after unpublish or after its copy's purge, the purge, the grants),
  and on a real database `tests/integration/public-debate-result-0281.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new table and five new functions the release before never reads or
calls; no earlier table, trigger, function or grant changes (its one `-- n1: reviewed` line sets the owner of what it creates). No billing
relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and
its own. It amends no earlier step and has no `replayVerifierSql`: its check is its postcondition digest (the functions' owner, definer
flag, settings, volatility, body and ACL, and the table's owner, ACL, columns, constraints, indexes, triggers and rules), which every later
`migrate()` compares.

The database step goes first: the release that keeps the end game calls functions only this step creates. The release before never calls
them, so the step can stay applied if the site goes back.

Its `previous` is 0280, so its `previous.manifestSha256` is the SHA-256 of `path-result-forward0280.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0281 first, renumber this step as 0193's section says.

## The counts of each minute (0282)

The one hundred and seventieth chain step, after the result on a public page (0281). Once a minute the API
writes down how many debates and digs wait and why, how each company's gate stands and what share of its day it has used, and how many
calls each company answered. The Team page's "Right now" read and the alarm emails are made from these rows.

- `0282_right_now_counts.sql`, `right-now-counts-forward0282.json`, `packages/db/src/migration-forward0282.ts` (`loadForward0282`, appended
  last to `STEPS`, `MIGRATION_FORWARD0282_` refusals).
- Five tables: `core.right_now_minute`, `core.right_now_waiting`, `core.right_now_gate`, `core.right_now_calls`, `core.right_now_mail`. None
  has a column for a question, an answer, a person, an account, a debate's or a call's id, or an amount of money: a gate's use of its
  day is a share, in hundredths of a percent (`used_share` of the calls that have ended, `held_share` with the ones still running). `tests/architecture/right-now-counts-content-free.test.ts` pins every column.
- `core.right_now_measure` and `core.right_now_usual` read the waiting line, the running work, the newest rows of the call record (by its own
  order, so no index is added) and the newest checks, and give back counts only. The call record names no reason for a failure, so no
  failed call is ever read as the gate's refusal: a gate is at its limit by its own figures, or by a check it refused. A run that
  `core.run_waits_for_ais(uuid)` says waits for AIs is counted under `AIS`, never under its person's own quota, which is what the line keeps for
  it; the function comes with a later step and is looked up at each call, so before that step nothing changes. `core.right_now_record` writes one minute whole; the
  minute is the primary key, so of two writers one gets `true` and the other `false`. `core.right_now_mail_step` keeps the early email to
  one a company a day, and a try that failed to five, further and further apart. `core.right_now_retire` removes what is older than 30 days, and refuses a moment later than the clock.
- `core.right_now_read_internal` is the read; `staff.read_right_now` is the team's door to it, for any current member of the team
  (0087's `staff.read_current_context`, asked before and after). It writes nothing.
- No login reads or writes a table. The writer's functions and the inner read are `debateai_rls_all_accounts`'s (the API's system login), the
  door is `debateai_billing_runtime`'s. The tables and the definers keep the migration's owner; the closing `DO` block refuses to apply
  (`RIGHT_NOW_OWNER_UNABLE`) where that owner could not read, past row security, what the definers count from, and (`RIGHT_NOW_CONTRACT`)
  where a privilege is not as said here.
- Its behaviour on real rows: `tests/integration/right-now-counts-0282.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new objects only, and the release before calls none of them. It amends no
earlier step, so its `amendsPostconditionsOf` is empty. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its
postcondition digest (the seven functions and the five tables, each whole), which every later `migrate()` compares.

The database step goes first: the release that counts calls functions only this step creates. The release before never calls them, so the step
can stay applied if the site goes back; the minutes nobody counted are then a gap.

Its `previous` is 0281, so its `previous.manifestSha256` is the SHA-256 of `public-debate-result-forward0281.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0282 first, renumber this step as 0193's section says.

## What was given back counts when the debate finishes (0292)

The one hundred and seventy-first chain step, after the counts of each minute (0282). It changes how
0277's rule ends, in three ways: what a set-aside gave back counts again when the debate finishes after all; a waiting debate that is closed
because its person's plan changed or their team funding ended keeps its calls counted; and a month that had ended when the step ran never reads
higher because of 0277's rule. 0277 is chained into every step after it, so it is not edited: this step puts new versions beside its functions,
and 0277's `identity.link_before_start_calls`, `identity.before_start_calls`, `identity.read_before_start_spent`,
`identity.read_before_start_given_back`, `identity.read_run_quota_used_v2` and `staff.read_team_before_start_given_back` are then called only by
the other setting of packages/budget's `BEFORE_START_RULE`, or by nobody. A later drained step may take them out.

- `0292_set_aside_finish.sql`, `set-aside-finish-forward0292.json`, `packages/db/src/migration-forward0292.ts` (`loadForward0292`, appended last
  to `STEPS`, `MIGRATION_FORWARD0292_` refusals). The numbers between 0282 and it belong to steps still on their way; the chain asks only that
  each name sorts after the one before.
- `ledger.set_aside_finish`: one row per debate, its id and the time it finished. `ledger.record_set_aside_finish(uuid)`, the system login's
  alone, writes it in the transaction that records the debate's work as done, and only then: for a work item that very transaction wrote, of a
  debate with a Continue of a set-aside (0168's `ledger.set_aside_continue`) that its person has not deleted. Insert-only.
- `ledger.counted_again_at(uuid)`: that time, or NULL, also when the end-of-debate check took the answer away
  (`serve.run_removed_by_synthesis_check`). `ledger.set_aside_finishes(uuid,timestamptz,timestamptz)`: a person's such debates in a window, each
  with 0168's bound; `ledger.read_set_aside_finishes`, the same on the person's own connection, for packages/budget's subscription readers.

| A call of a debate, or one made before its Start | Where it counts |
|---|---|
| never given back | the time it was made |
| given back by a set-aside (recorded before 0168's bound) | nowhere, until the debate finishes; then once, at the time of the finish |
| set aside twice | everything before the last Continue, once, at the one finish |
| the debate fails again, is ended (0261), is deleted by its person before it finishes, or its answer is taken away by the check | it stays given back |
| bought again because of us (0165's call waiver) | the earlier copy never, the finish included |
| the debate finished before this step, or the release before recorded its end | as it was: given back |

- `core.before_start_given_back_until_v2(uuid)`: 0277's rule, with `RUN_SETUP_FAILED:PLAN_CHANGED` and `RUN_SETUP_FAILED:FUNDING_ENDED` read as
  the person's own `CANCELLED_BY_PERSON`. `core.run_question_is_open_again(uuid)`: those three, after which
  `identity.link_before_start_calls_v2(uuid,text,uuid)` may give the calls to the next debate from the same question, which then decides.
- `identity.before_start_frozen`: the path lists' calls 0168's readers had given back and these rules count, listed once, when the step creates
  the table. A window that had ended by then keeps leaving them out; a window still open follows the rule. A call listed there that comes back
  later and counts at a finish counts there like any other. A debate that stops between this step and the start of the release that reads by it
  is not listed: a month that ends between the two could read higher, once, by that debate's path lists. That is a matter of minutes, unless
  the site goes back to the release before for a while: the list is not taken again when the new release returns.
- The readers `identity.before_start_calls_v2`, `identity.read_before_start_spent_v2`, `identity.read_before_start_given_back_v2` (which also
  subtracts, as a negative amount, a team member's own debate calls that count again) and `identity.read_run_quota_used_v3`. Those that take a
  person refuse another connection (0171's `identity.request_owner_matches`).
- As after 0277, 0140's `billing.reserve_internal_provider_call`, 0142's `staff.read_team_room` and the two staff pages keep the older totals:
  they now also leave out what counts again at a finish. The drained step that restates them must read by this step's rules, not 0277's.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`. No earlier table, column, trigger, function or grant changes, so no earlier step
is amended (`amendsPostconditionsOf` is empty). It keeps 0130's verifier (`verify-effective-capabilities-130.sql`), so its manifest names it as
both `previous.verifierSha256` and its own, and it has no `replayVerifierSql`: the postcondition is its two tables and eleven functions whole
(owner, ACL, columns, constraints, indexes, triggers, bodies). The SQL also checks its own claims as it runs (`SET_ASIDE_FINISH_0292_CONTRACT`).
`tests/integration/set-aside-finish-0292.test.ts` proves it on a real database, and `tests/integration/before-start-switch-database.test.ts` the
application on it.

The release before runs beside the step and never names its objects, so it can stay applied if the site goes back; that release then reads the
older rule, and a debate it finishes has no row.

Its `previous` is 0282, so its `previous.manifestSha256` is the SHA-256 of `right-now-counts-forward0282.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with this
step's manifest). When another branch lands a step before it, point `previous` at that one, or renumber this step as 0193's section says.

## A person takes back a debate or a dig that waits (0293)

The one hundred and seventy-second chain step, after what was given back counts when the debate finishes (0292). Work can
wait in line for hours or days: the person's month is spent, or there is no room yet. From this step the person can take it back. The run
never starts, and the question it was started from is again among the ones they have not started, with its answers and its paths, and no AI
is asked anything.

- `0293_waiting_run_cancel.sql`, `waiting-run-cancel-forward0293.json`, `packages/db/src/migration-forward0293.ts` (`loadForward0293`,
  appended last to `STEPS`, `MIGRATION_FORWARD0293_` refusals).
- `identity.cancel_waiting_run(owner, run)`, new, the API's login's: CANCELLED (a second press answers the same), STARTED (the start came
  first, or the run never waited), CLOSED (closed for another reason before it started, also when that closing is written at the same moment)
  or NOT_FOUND, and whether the question is back. Only CANCELLED writes, once: the run's first job, FAILED with `RUN_SETUP_FAILED:CANCELLED_BY_PERSON`, the code 0277's
  `core.run_stop_is_the_persons` knows. A run with a FAILED job has left `core.run_waiting_v`, so no release starts it (0083), admits it
  again (0123) or continues it (0165). It writes no row of 0254: a person's own act is no failure of ours. The calls made before Start stay
  counted by the readers in force (0292's, on 0277's rule), which know the code, and go with the question to its next debate
  (`identity.link_before_start_calls_v2`); 0168's readers read any `RUN_SETUP_FAILED` as ours and give the path list's calls back, so a
  release that offers Cancel must count by 0292's.
- A cancel and a start exclude each other here, not in the API: the function takes the person's lock of a spend decision
  (`packages/budget/src/spend-lock.ts`, the same key), under which this release and the one before decide every start of a waiting run and
  ask whether it still waits, and then locks the run's own row in line, as 0279's start and 0123's re-admission do.
- `identity.waiting_question`, new: the kept question (0162) a waiting run was started from. The question itself stays where it is while the
  run waits, so it never loses its place among the account's twenty. It leaves with the kept question and with the account.
- `identity.hold_waiting_question(owner, question, run)`, new, the API's login's: writes that row when an ask is taken into the line.
- `identity.waiting_question_state(run)`, new, which NO role may call: WAITING, RETURNED (taken back, or closed before it started) or STARTED.
- `identity.read_waiting_questions(owner)`, new, the API's login's: the person's kept questions to leave out of the ones not started.
- `identity.read_started_questions(limit)`, new, the cross-account marker's: the kept questions whose run has started, by whichever release,
  which the API then removes as Delete does (the key first, in the key store, then the row).
- Its behaviour on real rows, with two releases' applications on one database: `tests/integration/waiting-run-cancel-0293.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: a table and functions the release before never names, and one row in
`core.work_item` in a shape it already reads. That release lists a run taken back as a debate that did not start, and lists a held question
as one not started; neither starts anything. No earlier object changes, so its `amendsPostconditionsOf` is empty. No billing relation or
function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It
has no `replayVerifierSql`: its check is its postcondition digest (the table and the five functions whole), which every later `migrate()`
compares, and its closing `DO` block (`WAITING_RUN_CANCEL_0293_DRIFT`) refuses to apply where their rights, path or grants are not as said.

The database step goes first: without it a release that carries this code can neither take a waiting run back nor hold its question.

Its `previous` is 0292, so its `previous.manifestSha256` is the SHA-256 of `set-aside-finish-forward0292.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0293 first, renumber this step as 0193's section says.

## A debate or dig that waits for AIs (0294)

The one hundred and seventy-third chain step, after a person takes back a debate or a dig that waits (0293). When too few
companies' AIs answer at Start, the question was refused. From this step it can wait in line and start on its own when they answer again.
0083's line keeps why a run waits, but none of its reasons fits: SITE and SITE_BUSY hold back everybody's new debates, and the list of
reasons is a closed CHECK, whose change would not be an expand step. So such a run keeps 0083's own PERSON reason with its next look ahead,
which holds back nobody and which the release before knows how to pick up, and this step keeps the true reason beside it.

- `0294_waiting_for_ais.sql`, `waiting-for-ais-forward0294.json`, `packages/db/src/migration-forward0294.ts` (`loadForward0294`, appended last
  to `STEPS`, `MIGRATION_FORWARD0294_` refusals).
- `core.run_ais_wait`, a new table, never changed (`reject_mutation`, and 0128's truncate guard): one row when a waiting run begins to wait
  for AIs (BUSY, or ONE_COMPANY when the person chose to wait for the others) and one when it is found to wait for them no more (REACHED). NO
  ROLE holds a right on it; a run's rows end with its place in line, which is never deleted. Codes and moments only.
- `core.record_run_ais_wait(run, what it waits for, evaluated at)`, new, the system login's: the one writer, under a lock of the run's own row
  in line, as 0279's start. FALSE, and nothing written, for a run that waits no more, for the same answer again, and for REACHED on a run
  that never waited for AIs.
- `core.run_waits_for_ais(run)`, new, the API's login's: BUSY, ONE_COMPANY or NULL. Inside a request it answers only the run's owner.
- `core.count_ais_wait(at)`, new, the system login's: how many debates and digs wait for AIs, of how many people, and for how many seconds
  the oldest does, counted from when it began to wait for AIs and not from when it entered the line. The team's counts by waiting reason
  must take these runs out of PERSON, where 0083's reason puts them.
- `core.provider_absent_since(provider)`, new, the shared runtime role's, as 0040's `latest_provider_probes`: when an AI's checks began to fail
  (its first ABSENT one after its last HEALTHY one), or NULL. No person, no debate.
- A run that started may find its AIs away again at its first look at each, before it asked any. It goes back in line. 0083 keeps one start a
  run, and a change to 0123's view would not be an expand step, so the way back stands beside them:
  - `core.run_line_return` and `core.run_line_restart`, new tables, never changed, no role's: one row for each way back and one for the start
    after it. A run is back in line while its newest return has no restart; `core.run_is_back_in_line(run)` says so.
  - `core.run_in_line_v`, a new view: 0123's `core.run_waiting_v`, word for word but for that one rule, read with the reader's own rights. The
    release before keeps `core.run_waiting_v`, where such a run is a started one without a job: it leaves it alone, and this release finds it
    again. Whatever counts the line in this release reads the new view.
  - `core.return_run_to_line(run, job, worker, at)`, new, the system logins' (the runner's): under this worker's live claim, for a run that asked
    no AI yet, it deletes the job, keeps the job's id in the return, and puts the run in its place waiting for AIs, all or nothing. Without a
    job no place, hold or runner is taken for it. A run that started at once gets the place of that moment.
  - `core.start_returned_run(run, at, release, settings version)`, new, the API's login's: such a run starts again, where it stands or moved to
    the current release by 0279's rule. `core.runs_restarted_since(at)`, new, the system login's, counts the tries that are out.
  - It is never admitted again as another run (0123's guard refuses a started one): where this release cannot start it as it stands, it is
    closed and nothing is counted.
- Its person may take back such a run too, and the question it was started from must be there. 0293 reads a run that started once as one that
  goes on (STARTED), so its question would count as used and be removed. Beside 0293's functions, which only the new ones call now:
  - `identity.take_back_waiting_run(owner, run)`, new, the API's login's: 0293's answer. A run that is not back in line is given to
    `identity.cancel_waiting_run` under the same locks; one that is back is closed with the person's own code.
  - `identity.hold_run_question(owner, question, run)`, new: 0293's row for a run that started at once as well, which may go back in line.
  - `identity.run_question_state(run)`, new, nobody's: WAITING, STARTING (it asked no AI yet), SERVED or RETURNED, read of the run that took its
    place (`core.run_last_successor(run)`, new, nobody's). `identity.read_away_questions(owner)` and `identity.read_served_questions(limit)`, new,
    are 0293's two reads by it: a question has served only when its run can go back in line no more. Taken back or closed
    while it waited is asked first, so that question stays its person's when they delete the debate afterwards.
- `core.run_is_leaving(run)`, new, nobody's: whether its person is deleting the run. It asks `debate_deletion.is_leaving(run)` by name when a step
  has brought that function, and says no until then, so this step stands alone and needs no change when that one comes. A run that is being
  deleted is not started from the line, its Cancel says NOT_FOUND, and its question has served.
- Its behaviour on real rows: `tests/integration/waiting-for-ais-0294.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three tables, one view and fifteen functions the release before never reads or calls. No
earlier table, column, trigger, index, function or grant changes, so its `amendsPostconditionsOf` is empty. It writes 0293's table and one FAILED first job of the shape 0293's Cancel writes. No billing relation or function,
so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no
`replayVerifierSql`: its check is its postcondition digest (the tables, the view and the functions whole), which every later `migrate()` compares,
and its closing `DO` block (`WAITING_FOR_AIS_0294_DRIFT`) refuses to apply where their rights, path or grants are not as said.

The database step goes first: a release that carries this code asks for the table's functions on every look at the line.

Its `previous` is 0293, so its `previous.manifestSha256` is the SHA-256 of `waiting-run-cancel-forward0293.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0294 first, renumber this step as 0193's section says.

## A person's Delete is a request the site keeps (0295)

The one hundred and seventy-fourth chain step, after a debate or dig that waits for AIs (0294). Until this step a debate whose work
was still running could not be deleted: the Delete marked every run in one transaction or none, and answered "not now" while one was in use.
From this step the press is kept first, in one transaction with the person's confirmation, and the runs are erased piece by piece after it.

- `0295_debate_deletion_request.sql`, `debate-deletion-request-forward0295.json`, `packages/db/src/migration-forward0295.ts`
  (`loadForward0295`, appended last to `STEPS`, `MIGRATION_FORWARD0295_` refusals): a schema of its own, `debate_deletion`, as 0247's
  `erasure_digs`: the release before counts what the erasure login may run in the schemas it knows when it starts. Three tables with ids,
  codes and times only, no login's to touch, and twenty-four functions, `SECURITY DEFINER`, kept by the migration's owner.
  - `debate_deletion.request`, `debate_deletion.member`, `debate_deletion.question_request`: a debate its person asked to delete; the runs
    that go with it, its own and its digs; a kept question whose Delete was pressed.
  - `debate_deletion.press(uuid,uuid,uuid,uuid,text,integer)`: uses the confirmation once, closes the work of every run, ends an open wait to
    become public and a half made publication, marks what is free. It takes the person's own lock first, as every start does, then a
    publish's locks in a publish's order: of a Delete and a start, a publish or a Continue pressed at the same moment, one wins. When one
    of those locks does not come in time it is kept all the same (`keep_for_the_passes`), and the passes do what needed the lock.
  - `debate_deletion.advance(uuid)`, `debate_deletion.due(integer)`: one pass over one request, and which are due.
  - `debate_deletion.is_leaving(uuid)`: asked before anything is done for a debate; true from the press on and for good. `debate_deletion.publish_may_go_on(uuid)`: the same
    question under the debate's row lock, inside the publishing transaction.
  - `debate_deletion.read_own(uuid,uuid)`, `debate_deletion.leaving_of(uuid)`, `debate_deletion.leaving_questions(uuid)`,
    `debate_deletion.ask_question(uuid,uuid,integer)`, `debate_deletion.keep_question(uuid,uuid)`: the person's own, inside their own request.
  - `debate_deletion.live_list_marks(uuid[])`, `debate_deletion.live_debate_marks(uuid[],uuid[])`, `debate_deletion.overdue(integer)`,
    `debate_deletion.take_questions(integer)`: across accounts, on the API's system login: what an open page is told by, the alarm's count,
    the kept questions whose moment has come.
  - `debate_deletion.retire(integer)`: across accounts too: the note of a deletion goes 30 days after the deletion was finished. What tells of the
    erasure itself (0040's records) stays as it was, and `is_leaving` and the person's own read answer from it then.
  - `debate_deletion.read_data_export(uuid,uuid)`: the person's data export, behind 0128's lease: each Delete the person asked for, which debate,
    when, how far it got and when it was finished; from the erasure's own record where the note is gone.
  - `debate_deletion.find_members(uuid,uuid)`, `debate_deletion.close_work(uuid)`, `debate_deletion.stop_publishing(uuid)`,
    `debate_deletion.mark_run(uuid,boolean)`, `debate_deletion.settle(uuid)`, `debate_deletion.state_of(timestamptz,timestamptz,text)`,
    `debate_deletion.write_down(uuid,uuid[],uuid,uuid,uuid,uuid,timestamptz)`, `debate_deletion.keep_for_the_passes(uuid,uuid,uuid,uuid,text)`: the
    others' helpers; no login runs them. A new way to ask for a publication is stopped in `stop_publishing`, and nowhere else. A Make public
    kept as a request of its own is ended there by its own step's `identity.end_publish_request_internal(uuid,text,jsonb)`, where the
    database has it.
- The step refuses to apply (`DEBATE_DELETION_OWNER_UNABLE`) where its owner could not read, write or call what its functions need on
  earlier objects.
- A run is marked with the rows 0123 and 0247 write, under one confirmation and one instant for all the runs of a debate, so 0247's resume and
  finalize finish it, called by this release or by the one before. 0247 finishes a dig only beside a run of its debate marked under the same
  confirmation at the same instant, so a dig is marked only after its debate, under the confirmation and instant of that mark, whoever made
  it: the release before, when it deletes the debate while this request waits, included. When the end-of-debate check deletes the debate,
  its digs go under 0126's record, as that check marks them itself. Until its debate is marked a dig is whole. A run whose attestation secret is already gone is marked too, and
  `member.proof_missing` says so.
- Grants: the press and the passes to `debateai_erasure_runtime`; the two questions about leaving to `debateai_runtime`; the person's own to
  `debateai_billing_runtime`; the export's reader to `debateai_data_export_worker`; the rest to `debateai_rls_all_accounts`.
- Its behaviour on real rows: `tests/integration/debate-deletion-0295.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new objects only, in a schema the release before never names; no earlier
table, trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the functions, the tables and the schema's own grants), which every later
`migrate()` compares.

The database step goes first: the release that keeps a Delete calls functions only this step creates. The release before never calls them and
finishes what was marked, so the step can stay applied if the site goes back; a request whose runs were still busy then waits, closed to
work, until a release that knows it runs again.

Its `previous` is 0294, so its `previous.manifestSha256` is the SHA-256 of `waiting-for-ais-forward0294.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0295 first, renumber this step as 0193's section says.

## Make public is a request (0296)

The one hundred and seventy-fifth chain step, after a person's Delete as a request the site keeps (0295). A person presses Make public and
confirms; the site keeps the request and carries it to its end by itself, with the page closed, across a restart and however long the AIs
are busy. Signing out stops nothing; a removed passkey, a password reset or a recovery, and an account that is closing or locked do.

- `0296_publish_requests.sql`, `publish-requests-forward0296.json`, `packages/db/src/migration-forward0296.ts`
  (`loadForward0296`, appended last to `STEPS`, `MIGRATION_FORWARD0296_` refusals): the table `identity.publish_refusal`, one row per copy of a debate the
  publication check said no to (its digest, the reasons in codes, when that press was made and when the check said no; it goes with the debate and with the account), so
  the same copy pressed again is refused at once and no AI is asked; the table `identity.publish_request`, one row per debate,
  the latest request only (ids, codes, digests and times; no question, answer or report text, and no name), and thirty-two functions, all
  `SECURITY DEFINER`.
  - the press and the owner's own reads (`debateai_billing_runtime`, inside the owner's request): `core.open_publish_request(uuid,uuid,uuid,uuid,text,text,integer,text,text)`,
    `identity.read_own_publish_request(uuid,uuid)`, `identity.mark_publish_request_seen(uuid,uuid)`, `identity.read_own_publish_requests(uuid,uuid[])`,
    `identity.cancel_publish_request(uuid,uuid)`;
  - the sweep (`debateai_rls_all_accounts`): `identity.settle_publish_requests(integer)` moves what needs no AI (the tries whose AI answers
    could not be used are counted in the row, and the API ends the request at the eighth),
    `identity.read_publish_requests_due(integer)`, `identity.take_publish_request_try(uuid,integer)`, `identity.hold_publish_request_try(uuid,uuid,integer)`,
    `identity.keep_publish_request_checks(uuid,uuid,text,text[])`, `identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer)`,
    `core.prepare_requested_publication(uuid,uuid,uuid)`, `core.publish_requested_debate(uuid,uuid,uuid,text,jsonb,timestamptz,text)`;
  - the team's alarm and the open pages (`debateai_rls_all_accounts`): `identity.read_publish_requests_waiting()`,
    `identity.read_publish_request_list_marks(uuid[])`, `identity.read_publish_request_debate_marks(uuid[],uuid[])`, read beside 0276's marks;
  - `erasure_publish_request.forget_erased_debate(uuid)` (`debateai_erasure_runtime`), over `identity.forget_publish_request_internal(uuid)`,
    in a schema of its own owned by the migration executor (as 0262's `erasure_held_copy`): every release counts each function that login may
    run in the schemas it knows when it starts, so one more in `identity` would keep the release before from starting beside this step;
    `packages/db/src/account-erasure.ts` counts and pins this one. And
    `identity.read_data_export_publish_requests(uuid,uuid)` (`debateai_data_export_worker`): each debate's latest press, and each earlier refused
    one whose text's digest is still kept, never the digest;
  - the helpers no login runs: `identity.publish_request_stop_reason(uuid)`, every condition of an open request in one place;
    `serve.publish_request_review(uuid,text,integer,timestamptz)`, what the team said, and
    `serve.publish_request_approved_since(uuid,text,timestamptz)`, whether it approved the answer since a time (after a kept refusal it lifts it), both
    kept by the review tables' owner; `core.publish_request_debate_leaving(uuid)`, whether 0295 is deleting the debate, kept by the
    migrator, who owns 0295's functions, and asked by the stop reason as the export owner;
    `identity.publish_request_stage_shown(identity.publish_request)`, `identity.publish_request_name_digest(text)`,
    `identity.publish_request_pause(integer)`, `identity.end_publish_request_internal(uuid,text,jsonb)`,
    `identity.finish_publish_request_internal(uuid,uuid)`, `identity.open_publish_request_internal(uuid,uuid,uuid,uuid,text,integer,text,text)`,
    `identity.publish_request_open_already_internal(uuid)`, `identity.publish_request_subject_internal(uuid)`,
    `identity.claim_publish_request_internal(uuid,uuid)`.
- The tables and the `identity` functions take 0115's export owner, as 0237's do; the four `core` functions and the review's reads keep the
  migrator.
- Beside 0295: a debate being deleted never goes public. The press and the publish ask `debate_deletion.publish_may_go_on` under the debate's
  row lock, and every look at an open request (the sweep's, a try's, the two publish steps') asks whether the debate is leaving and ends it as
  DELETED. The step refuses to apply (`PUBLISH_REQUEST_DELETE_UNABLE`) where the owner of 0295's functions may not end a request.
- Beside 0237: its table and functions stay, the waits open there are finished by their own sweep, and a debate with an open wait there takes
  no request here. The release before never reads this table; a request it leaves unfinished waits for this release, one whose debate it
  published meanwhile is found public, and one whose debate its owner pressed there meanwhile gives way to that newer press, open or over.
- The stages `PREPARING_VERSION`, `NEEDS_ANSWER` and `KEPT_PRIVATE` are named in the table's check and written by no function of this step.
- Its behaviour on real rows: `tests/integration/publish-requests-0296.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two new tables and new functions the release before never calls; no earlier
table, trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (the tables whole, and each function's owner, definer flag, settings, volatility,
body and ACL), which every later `migrate()` compares.

The database step goes first: the release that keeps requests writes a table only this step creates.

Its `previous` is 0295, so its `previous.manifestSha256` is the SHA-256 of `debate-deletion-request-forward0295.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0296 first, renumber this step as 0193's section says.

## Several cards of a public debate in one dig, and which cards are being dug (0297)

The one hundred and seventy-sixth chain step, after Make public is a request (0296). A dig on a card under a public debate's main question adds
one path named after its card (0202). From here a dig may be made of two to four such cards that a person linked: one path, named after the
first of them, with the others recorded beside it. And a page can say, on the card itself, that a card is being dug.

- `0297_linked_public_cards.sql`, `linked-public-cards-forward0297.json`, `packages/db/src/migration-forward0297.ts`
  (`loadForward0297`, appended last to `STEPS`, `MIGRATION_FORWARD0297_` refusals): two tables and eleven functions, kept by the owner of
  0137's contributions, which owns 0147's join.
  - `identity.public_card_hold`: the cards of a Start between its last check and its dig's join, under the id its run will have. A hold
    nobody took away stops counting after ten minutes, and the next hold on that debate deletes it.
  - `identity.public_dig_also_card`: the second to fourth card of a dig, with its contribution's row and gone with it
    (`identity.guard_public_dig_also_card()` refuses every other delete).
  - `identity.hold_public_cards(uuid,uuid,uuid,text[])`, `identity.join_public_cards(uuid,uuid,uuid,uuid,text[])`,
    `identity.release_public_cards(uuid,uuid)`: Start's three steps, under 0147's advisory lock of the public tree. The join calls 0147's own
    (0263's body) with the first card and writes the others in the same transaction.
  - `identity.read_public_cards(uuid)`: every card that is not free, `DIGGING`, `ARRIVING` (allowed, its path about to reach the page) or
    `DUG`, and, by the public reference (0149) of each page row a dig of several cards wrote, that dig's cards: two digs can land on one path
    (one paused at the month wall frees its cards, and goes on later), and each row says its own. `identity.read_live_card_marks(uuid[])`: a digest of the cards not `DUG`.
  - `identity.count_public_dig_cards(uuid)`: how many cards a dig was made of. The page's sweep keeps the number in the copy of the path. After
    the account of the dig's person is deleted the page's read no longer gives which cards; their rows stay, with no owner.
  - `identity.public_cards_taken(uuid)`: 0202's rule for every card of a dig, and the holds; `identity.public_cards_now(uuid)` and
    `identity.public_card_list_valid(text[])`: helpers no login runs.
  - `identity.read_data_export_linked_cards(uuid,uuid)`: the other cards of the person's own digs, for their data export, behind 0128's gate.
- Grants: Start's three to `debateai_billing_runtime`, each asking `identity.request_owner_matches`; the page's read to `debateai_runtime`,
  as 0206's; the mark and the count to `debateai_rls_all_accounts`, as 0276's; the export's read to `debateai_data_export_worker`, as 0261's.
- Its behaviour on real rows: `tests/integration/linked-public-cards-0297.test.ts`; through the API's routes:
  `tests/integration/public-tree-flow.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new tables and functions the release before never uses; no earlier table,
trigger, function or grant changes. No billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It amends no earlier step and has no
`replayVerifierSql`: its check is its postcondition digest (each table whole; each function's owner, definer flag, settings, volatility, body
and ACL), which every later `migrate()` compares.

The database step goes first. The release before asks 0202's `identity.read_public_card_state`, which knows a dig by its first card alone: while
it still serves, somebody could dig one of the other cards of a linked dig, a second path and nothing lost. That release cannot read a linked
dig's copy either, so it cannot finish one: while a linked dig runs, or waits at its month's wall, this release is not taken back for it. The one
switch is `LINKED_PUBLIC_CARDS_OFFERED` in `packages/contract/src/web.ts`. A later step that changes when a card is taken restates
0202's function and `identity.public_cards_taken` together.

Its `previous` is 0296, so its `previous.manifestSha256` is the SHA-256 of `publish-requests-forward0296.json`. Until the step is applied anywhere
its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with this step's
manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute `previous.manifestSha256`;
when another branch takes 0297 first, renumber this step as 0193's section says.

## The team hears of work that waits too long (0298)

The one hundred and seventy-seventh chain step, after several cards of a public debate in one dig, and which cards are being dug (0297). A debate that
waits for busy AIs has no time limit, so the team must hear when the line stands still: when the oldest has waited ten minutes, when one has
waited an hour, once a day while it lasts, and once that it is over if an email had gone out.

- `0298_waiting_alarms.sql`, `waiting-alarms-forward0298.json`, `packages/db/src/migration-forward0298.ts` (`loadForward0298`, appended last
  to `STEPS`, `MIGRATION_FORWARD0298_` refusals).
- `core.work_alarm`, new: one row per spell, a stretch of time in which something of one `kind` waited too long. At most one spell of a kind
  is open. The row begins at the first look that finds something, so that the all clear can say when the line began and the most that waited
  at once; if the line empties before anything waited long enough, the row goes and nothing is said. An open spell closes once nothing at all
  has waited for the quiet time its caller names, so a line that empties for a minute and fills again is one spell. Kept 90 days after it closes (0258's time for the team alarms); the next look, of any kind, removes older ones.
- `core.work_alarm_notice`, new: what was raised in a spell (`TEN_MINUTES`, `ONE_HOUR` and `ALL_CLEAR` at most once, `DAILY` once a round) and
  what became of its email. No question, person or account in either table: a kind, counts, moments and the id of the debate that had waited
  longest.
- `core.work_alarm_look(kind, at, items, oldest since, run, first, loud, daily, quiet)`, new: one look at a kind. It opens, updates or closes
  the spell and raises at most one level, under one lock for each kind, so of two releases that look at the same minute one raises it.
- `core.claim_work_alarm_notice(kind, at)` and `core.settle_work_alarm_notice(claim, at, sent)`, new: the one email its caller must send now
  and the line it is about (from when, to when, the most at once),
  handed to one caller. An email known to have failed is handed out again (five times in all); one whose sender stopped in between is not,
  because it may have gone out.
- `core.read_waiting_line_counts(at)`, new, read only: what waits in the line for anything but its own person, by reason, and on each row how many
  people wait for the site in all (one who waits for two reasons counts once). What waits for busy
  AIs it takes from `core.count_ais_wait`, the line's own count, and the line from `core.run_in_line_v`, both looked up at each call: until
  the step that makes them is there, it reads 0123's `core.run_waiting_v` and nothing waits for AIs. A run that waits
  for its own person (PERSON) is left out, and so is one whose funding is held while its person's account is under a security hold. A run that
  waited for its own person first counts from the first other reason after that, not from when it entered the line.
- A new kind of waiting work needs no step: it calls the same functions with its own kind. The times are the caller's too
  (`apps/api/src/work-alarms.ts`).
- Its behaviour on real rows: `tests/integration/waiting-alarms-0298.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: two tables and four functions the release before never reads or calls. No
earlier table, column, trigger, index, function or grant changes, so its `amendsPostconditionsOf` is empty. No billing relation or function
is made, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has
no `replayVerifierSql`: its check is its postcondition digest (the two tables and the four functions whole), which every later `migrate()`
compares, and its closing `DO` block (`WAITING_ALARMS_0298_DRIFT`, `WAITING_ALARMS_OWNER_UNABLE`) refuses to apply where their rights, path or
grants are not as said.

The database step goes first: without it a release that carries this code finds no function to look with, and nobody is told.

Its `previous` is 0297, so its `previous.manifestSha256` is the SHA-256 of `linked-public-cards-forward0297.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0298 first, renumber this step as 0193's section says.

## The email of a debate that waits (0300)

The one hundred and seventy-eighth chain step, after the team hears of work that waits too long (0298). A person whose debate waits may close the
page. From this step the waiting page offers 0257's tick, "Email me when it has finished", and one email goes: when the debate or dig has
finished, or when it was closed before it could start.

- `0300_waiting_mail.sql`, `waiting-mail-forward0300.json`, `packages/db/src/migration-forward0300.ts` (`loadForward0300`, appended last
  to `STEPS`, `MIGRATION_FORWARD0300_` refusals).
- `identity.wish_waiting_mail(owner, run, language, on)`, new, the API's login's: 0257's tick, for the person's own debate or dig that waits for
  AIs, or has started since the page looked. ON, OFF, NOT_WAITING or NOT_OWNED. The row is 0257's, `identity.finished_mail_wish`; no table is new.
- `identity.follow_waiting_mails()`, new, the system login's: a tick goes with a debate that was admitted again as another run (0123), and one
  whose person took the debate back is dropped, so nobody is written to about their own Cancel.
- `identity.claim_unstarted_mails(limit)`, new, the system login's: 0257's claim, for ticks whose debate or dig was closed with a
  RUN_SETUP_FAILED code, which it gives back so the email can say why. 0257's `identity.read_finished_mail` and `identity.complete_finished_mail`
  read and settle it, with its eight tries.
- Its behaviour on real rows: `tests/integration/waiting-mail-0300.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: three functions the release before never calls. No earlier table, column,
trigger, index, function or grant changes, so its `amendsPostconditionsOf` is empty. No billing relation or function, so its manifest names
0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no `replayVerifierSql`: its
check is its postcondition digest (the functions whole), which every later `migrate()` compares, and its closing `DO` block
(`WAITING_MAIL_0300_DRIFT`) refuses to apply where their rights, path or grants are not as said.

Its `previous` is 0298, so its `previous.manifestSha256` is the SHA-256 of `waiting-alarms-forward0298.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0300 first, renumber this step as 0193's section says.

## A cleaned version is kept (0301)

The one hundred and seventy-ninth chain step, after the email of a debate that waits (0300). The check before
a debate goes public can find a private person's details in it. The site then prepares a version without them, and this step keeps that
version until the debate's owner answers: publish it, change the words, or keep the debate private. Until their yes it is as private as the
debate: sealed under the debate's own key, read by its owner and by the site's own work, and gone with the debate and with the account.

- `0301_cleaned_versions.sql`, `cleaned-versions-forward0301.json`, `packages/db/src/migration-forward0301.ts` (`loadForward0301`,
  appended last to `STEPS`, `MIGRATION_FORWARD0301_` refusals); its reader and writer is `packages/db/src/cleaned-version.ts`.
- Schema `cleaned_version`, four tables no login may touch: `cleaned_version.proposal` (one round per version of the debate and set of refused
  parts), `cleaned_version.part_answer` (the AIs' answers while one is prepared), `cleaned_version.answer` (what the person answered) and
  `cleaned_version.public_mark` (which places of a public page were changed, under that page's own key). In the clear: ids, codes, digests,
  counts and times. Every text is sealed and attested for its own row (carriers `cleaned_version.proposal`, `cleaned_version.part_answer`,
  `cleaned_version.answer`).
- A proposal is good for one exact version of the debate: the digest of the copy the check refused, and `cleaned_version.stand_of(uuid)`, a
  digest computed here of the rows that a landed dig, a new answer, story or main answer, or a review of its public page writes. The database compares it again when the
  version is stored, answered and published, and what it finds out of date loses its texts in the same call.
- Thirty-two functions, all `SECURITY DEFINER`:
  - the site's own work (`debateai_rls_all_accounts`): `cleaned_version.read_stand`, `cleaned_version.begin`, `cleaned_version.read_due`,
    `cleaned_version.take_try`, `cleaned_version.hold_try` and `cleaned_version.end_try` (one server at a time), `cleaned_version.record_part_answer`,
    `cleaned_version.note_unanswered`, `cleaned_version.finish`, `cleaned_version.read_current`, `cleaned_version.record_words_result`,
    `cleaned_version.mark_out_of_date`, `cleaned_version.may_publish`, `cleaned_version.mark_published` (in the publishing transaction, which it
    undoes by raising), `cleaned_version.settle`, and beside 0276's marks `cleaned_version.read_list_marks` and `cleaned_version.read_debate_marks`;
  - the owner (`debateai_billing_runtime`, inside their own request): `cleaned_version.read_own`, `cleaned_version.read_own_list`,
    `cleaned_version.answer_own`;
  - a public page (`debateai_runtime`): `cleaned_version.read_public_mark`; the export (`debateai_data_export_worker`):
    `cleaned_version.read_data_export`;
  - the erasure (`debateai_erasure_runtime`): `erasure_cleaned_version.forget_erased_debate`, in a schema of its own (as 0262's
    `erasure_held_copy`): every release counts at its start the functions that login may run in the schemas it knows, so one more in
    `identity` would keep the release before from starting beside this step;
  - no login: `cleaned_version.refused_codes`, `cleaned_version.enforce_content`, `cleaned_version.guard_proposal`, `cleaned_version.guard_answer`,
    `cleaned_version.guard_written_once`, `cleaned_version.lock_debate`, `cleaned_version.drop_texts`, `cleaned_version.hold_proposal`, and
    `cleaned_version.stand_of`.
- The tables and functions take 0115's export owner, as 0237's do; the two schemas stay the migration executor's.
- The release before erases a debate without knowing these tables. What it leaves nobody can open (the debate's key is gone, and every
  reader refuses an erased debate), and `cleaned_version.settle` removes it. An account's own deletion takes its proposals by cascade.
- Its behaviour on real rows: `tests/integration/cleaned-versions-0301.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: new schemas, tables and functions the release before never reads or calls;
no earlier table, trigger, function or grant changes, so its `amendsPostconditionsOf` is empty. No billing relation or function, so its
manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. It has no
`replayVerifierSql`: its check is its postcondition digest (the schemas, tables and functions whole), which every later `migrate()` compares.

The database step goes first: the release that prepares these versions writes tables only this step creates.

Its `previous` is 0300, so its `previous.manifestSha256` is the SHA-256 of `waiting-mail-forward0300.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when another branch takes 0301 first, renumber this step as 0193's section says.

## One dig per open point of a public page (0302)

The one hundred and eightieth chain step, after a cleaned version is kept (0301). The end game, stage 2 "nothing lost", Task 31c. Its
number is a working number: a step takes the next free number on the day its branch joins `origin/dev`, and no number is promised to
anybody, so it is looked at again on that day. The answer of
a public debate can leave points open ("butter: 180 g or 200 g"). A dig on such a point adds one new path to the page, its reference named
after the point (`added:op:` and the point's 32 hexadecimal signs), as a dig on a card under the main question does (0202). One point adds
one path: while a dig on it runs, or while its path is on the page, nobody may start another dig on it. 0202's
`identity.read_public_card_state` answers null for any reference but its three kinds of card, and it was the one place of the database that
refused the new kind: the public join (newest body in 0263), the contributions, the page's rows and the private copy take any printable
reference of up to 150 signs.

- `0302_public_open_point_dig.sql`, `public-open-point-dig-forward0302.json`, `packages/db/src/migration-forward0302.ts`
  (`loadForward0302`, appended last to `STEPS`, `MIGRATION_FORWARD0302_` refusals): one definer owned by 0115's export owner, as 0202's
  (the step refuses to apply, `PUBLIC_OPEN_POINT_DIG_OWNER_UNABLE`, where that owner could not read what the read reads or run what it
  runs).
  - `identity.read_public_point_state(uuid,text)`: 0202's function word for word but for its pattern, which has a fourth kind,
    `op:[0-9a-f]{32}`. For one publication and one reference, `FREE`, `DIGGING` or `DUG`, with the meaning 0202's section gives them; null
    when the debate is not public now (taken down, erased, or hidden for a review) or the reference is none of the four kinds. Nothing else
    leaves it: no run, no account, no text.
- `FREE` is no proof that the page has that point: every well-formed reference on a public page that nobody dug reads `FREE`, so whoever
  starts a dig looks for the point on the public page first.
- The function answers and holds nothing, so two people can both pay for a dig on one point, as on a card (0202). The ways in which both digs
  can still reach the page:
  - both press within the seconds a start takes, and both read `FREE`;
  - a dig stopped at its person's month limit frees the point, somebody else digs it, and the first goes on later;
  - a dig whose debate failed frees the point, and its person continues it (0168) or the team reopens it (0257); so does a dig whose text
    for the path, or the check on it, could not be made, which may get another try (0196);
  - a dig its check refused frees the point, and its owner then sends their own version, which is checked again (0250);
  - staff took out an earlier dig, which hid this path too and freed the point, and put the path back after somebody else's dig (0150). A dig
    that staff take out itself stays out.

  In the first four the later dig is written on the earlier one's text, on the same path (`path_line_front`, 0138). In the last it is not: a
  dig made while a path was hidden did not read it. A dig that never reaches the page (kept private, taken out, or its path never copied)
  frees the point too, though its person paid; somebody else then pays for a dig on it.
- Beside 0297. 0297 stands before this step: Start holds the cards of a dig (`identity.hold_public_cards`) and the page reads which are
  taken (`identity.read_public_cards`), and both take 0202's three kinds of card alone. An open point is held by 0303's functions, which
  ask this one.
- Why a new function. The release before runs beside the new one and calls 0202's function; the N-1 rule refuses an expand step that
  replaces an earlier function. So 0202's file and function stay as they are, and the new one answers the same for the three old kinds.
- EXECUTE is the API's billing role's alone (`debateai_billing_runtime`), as for 0202's: `PostgresPublicTreeRepository.readCardState`
  (`packages/db/src/public-tree.ts`) calls it on the request login. The census of what the request logins may call names it among those
  that hand back public state (`tests/integration/security-review-hardening-database.test.ts`).
- Its contract, read from the SQL: `tests/architecture/public-open-point-dig-0302-contract.test.ts`; on a real database, on the product's
  own logins: `tests/integration/public-open-point-dig-0302.test.ts`; over rows the step before it left:
  `tests/integration/migration-per-step.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`: one new function the release before never calls, no table, no earlier
function and no grant of an earlier object changed, and no billing relation or function, so its manifest names 0130's verifier
(`verify-effective-capabilities-130.sql`) as both `previous.verifierSha256` and its own. One statement carries a `-- n1: reviewed <reason>`
line: the `DO` block that gives the new function its owner. It amends no earlier step and has no `replayVerifierSql`: its check is its
postcondition digest (the function's owner, definer flag, settings, volatility, body and ACL), which every later `migrate()` compares.

The database step goes first: the API that calls the function never runs on a database without it, because a release's start refuses while
one of its steps is pending. The way back: the step stays applied, and there is no script to take it out, because the release before never
calls the function.

Its `previous` is 0301, so its `previous.manifestSha256` is the SHA-256 of `cleaned-versions-forward0301.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, that step stands first: put its loader before `loadForward0302` in
`STEPS`, set this step's `previous` to it in the loader and in the manifest, recompute `previous.manifestSha256`, and move this step's place
in words on by one; this step then takes the next number after the highest there, as 0193's section says how to renumber. That holds only
while no server has run this step: a server that has run it refuses a step with a lower number (`MIGRATION_FORWARD_CHAIN_ORDER`), and
the step that arrives takes a higher one.

## An open point is held as a card is (0303)

The one hundred and eighty-first chain step, after one dig per open point of a public page (0302). The end game, stage 2 "nothing lost",
Task 31d. Its number is a working number, as 0302's. Two people can press on the same open point in the same second. The owner's answer of
25 December 2026 is "One goes on": one dig starts, and the other person is told that somebody is already digging that point, and
nothing of the dig is charged to them. (The small call that writes a dig's brief when its box opens is counted when the box opens.) So Start
holds an open point as it holds a card since 0297.

- `0303_public_open_point_hold.sql`, `public-open-point-hold-forward0303.json`, `packages/db/src/migration-forward0303.ts` (`loadForward0303`,
  appended last to `STEPS`, `MIGRATION_FORWARD0303_` refusals). One table and five functions, all owned by the owner of 0137's contributions,
  as 0297's (the step refuses to apply, `PUBLIC_OPEN_POINT_HOLD_OWNER_UNABLE`, where that owner could not read or run what they need):
  - `identity.public_point_hold`: the point of a Start that has not joined yet, under the id of the run Start makes next. The join takes the row
    away, and so does a Start that ends without a run. After ten minutes, 0297's time for a card, a row nobody took away stops counting.
  - `identity.public_point_taken(uuid,text)`: the one rule, a helper no login runs. FREE, DIGGING or DUG: what 0302's
    `identity.read_public_point_state` says, and DIGGING while a hold stands on a point that function calls free.
  - `identity.hold_public_point(uuid,uuid,uuid,text)`: HELD; NOT_PUBLIC; CARD_TAKEN with the point's state.
  - `identity.join_public_point(uuid,uuid,uuid,uuid,text)`: 0147's join on the point's reference. A run whose hold stands joins, however old the
    hold is; one with no hold joins only while the point is free.
  - `identity.release_public_point(uuid,uuid)`: a Start that made no contribution gives its point back.
  - `identity.read_public_points(uuid)`: every point of the debate that is not free, by its reference, with DIGGING, ARRIVING or DUG (0297's words).
- The hold and the join take 0297's lock, the public tree's, so a point's holds wait for each other and for the cards' of the same debate.
- A dig on an open point is on that point alone. It is never linked with cards, so `identity.public_dig_also_card` keeps nothing of it.
- Why beside 0297 and not in it. 0297's postcondition digest holds its tables' CHECKs and its functions. A step that changed them would have
  to declare an amendment of 0297, and a release that does not know the step refuses to start on such a database
  (`AMENDMENT_BINDING_DRIFT`); the N-1 rule also refuses an expand step that replaces an earlier function (`N1_FORBIDDEN_REPLACE`). So
  nothing of 0297 or 0302 changes, and every answer about a card is the one it was.
- The releases before it on this database. Both start: the step is expand, keeps the verifier and amends nothing. Neither reads the new
  table. Stage 1 with its repairs (`8abc4fc320`) knows three kinds of added path: its page's list of held cards never names an open point.
  The first part of stage 2 (`33cc8d2e17`) knows the fourth and shows such a path, and still refuses to start a dig on an open point of no path.
- EXECUTE: the hold, the join and the release are the API's billing role's (`debateai_billing_runtime`), the page's read is `debateai_runtime`'s.
  No login has a right on the table.
- Its contract, read from the SQL: `tests/architecture/public-open-point-hold-0303-contract.test.ts`; on a real database, on the product's own
  logins: `tests/integration/public-open-point-hold-0303.test.ts`; the releases before it starting on it, with a held and a joined point:
  `tests/integration/migration-database-ahead.test.ts`.

Its header declares `-- n1: expand` and `-- n1: keeps-verifier`, with one `-- n1: reviewed <reason>` line above the `DO` block that gives the new
objects their owner. No billing relation or function, so its manifest names 0130's verifier (`verify-effective-capabilities-130.sql`) as both
`previous.verifierSha256` and its own. It has no `replayVerifierSql`: its check is its postcondition digest (the table and the functions
whole), which every later `migrate()` compares.

The database step goes first: a release's start refuses while one of its steps is pending. The way back: the step stays applied, and there
is no script to take it out.

Its `previous` is 0302, so its `previous.manifestSha256` is the SHA-256 of `public-open-point-dig-forward0302.json`. Until the step is applied
anywhere its SQL may still change; after an SQL edit recompute `migration.sha256` in its manifest (the one-liner of 0184's section, with
this step's manifest). When another step reaches `origin/dev` before it, set this step's `previous` to that step and recompute
`previous.manifestSha256`; when 0302 moves on by a number, this step moves with it: renumber it as 0193's section says.
