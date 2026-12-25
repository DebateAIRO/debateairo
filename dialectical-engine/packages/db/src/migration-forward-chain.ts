import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { MigrationPlan } from './migration-lineage.js';
import { migrationRefusal, N1_GRANDFATHERED_THROUGH, parseN1Header, type N1Declaration } from './migration-n1.js';
import { loadForward111 } from './migration-forward111.js';
import { loadForwardAuthDbBatch } from './migration-forward-auth-db-batch.js';
import { loadForward0113 } from './migration-forward0113.js';
import { loadForward0114 } from './migration-forward0114.js';
import { loadForward115 } from './migration-forward115.js';
import { loadForward0116 } from './migration-forward0116.js';
import { loadForward0117 } from './migration-forward0117.js';
import { loadForward0118 } from './migration-forward0118.js';
import { loadForward0119 } from './migration-forward0119.js';
import { loadForward0120 } from './migration-forward0120.js';
import { loadForward0121 } from './migration-forward0121.js';
import { loadForward0122 } from './migration-forward0122.js';
import { loadForward0123 } from './migration-forward0123.js';
import { loadForward0124 } from './migration-forward0124.js';
import { loadForward0125 } from './migration-forward0125.js';
import { loadForward0126 } from './migration-forward0126.js';
import { loadForward0127 } from './migration-forward0127.js';
import { loadForward0128 } from './migration-forward0128.js';
import { loadForward0129 } from './migration-forward0129.js';
import { loadForward0130 } from './migration-forward0130.js';
import { loadForward0131 } from './migration-forward0131.js';
import { loadForward0132 } from './migration-forward0132.js';
import { loadForward0133 } from './migration-forward0133.js';
import { loadForward0134 } from './migration-forward0134.js';
import { loadForward0135 } from './migration-forward0135.js';
import { loadForward0136 } from './migration-forward0136.js';
import { loadForward0137 } from './migration-forward0137.js';
import { loadForward0138 } from './migration-forward0138.js';
import { loadForward0139 } from './migration-forward0139.js';
import { loadForward0140 } from './migration-forward0140.js';
import { loadForward0141 } from './migration-forward0141.js';
import { loadForward0142 } from './migration-forward0142.js';
import { loadForward0143 } from './migration-forward0143.js';
import { loadForward0144 } from './migration-forward0144.js';
import { loadForward0145 } from './migration-forward0145.js';
import { loadForward0146 } from './migration-forward0146.js';
import { loadForward0147 } from './migration-forward0147.js';
import { loadForward0148 } from './migration-forward0148.js';
import { loadForward0149 } from './migration-forward0149.js';
import { loadForward0150 } from './migration-forward0150.js';
import { loadForward0151 } from './migration-forward0151.js';
import { loadForward0152 } from './migration-forward0152.js';
import { loadForward0153 } from './migration-forward0153.js';
import { loadForward0154 } from './migration-forward0154.js';
import { loadForward0155 } from './migration-forward0155.js';
import { loadForward0156 } from './migration-forward0156.js';
import { loadForward0157 } from './migration-forward0157.js';
import { loadForward0158 } from './migration-forward0158.js';
import { loadForward0159 } from './migration-forward0159.js';
import { loadForward0160 } from './migration-forward0160.js';
import { loadForward0161 } from './migration-forward0161.js';
import { loadForward0162 } from './migration-forward0162.js';
import { loadForward0163 } from './migration-forward0163.js';
import { loadForward0164 } from './migration-forward0164.js';
import { loadForward0165 } from './migration-forward0165.js';
import { loadForward0166 } from './migration-forward0166.js';
import { loadForward0167 } from './migration-forward0167.js';
import { loadForward0168 } from './migration-forward0168.js';
import { loadForward0169 } from './migration-forward0169.js';
import { loadForward0170 } from './migration-forward0170.js';
import { loadForward0171 } from './migration-forward0171.js';
import { loadForward0172 } from './migration-forward0172.js';
import { loadForward0173 } from './migration-forward0173.js';
import { loadForward0174 } from './migration-forward0174.js';
import { loadForward0175 } from './migration-forward0175.js';
import { loadForward0176 } from './migration-forward0176.js';
import { loadForward0177 } from './migration-forward0177.js';
import { loadForward0178 } from './migration-forward0178.js';
import { loadForward0179 } from './migration-forward0179.js';
import { loadForward0180 } from './migration-forward0180.js';
import { loadForward0181 } from './migration-forward0181.js';
import { loadForward0182 } from './migration-forward0182.js';
import { loadForward0183 } from './migration-forward0183.js';
import { loadForward0184 } from './migration-forward0184.js';
import { loadForward0185 } from './migration-forward0185.js';
import { loadForward0186 } from './migration-forward0186.js';
import { loadForward0187 } from './migration-forward0187.js';
import { loadForward0188 } from './migration-forward0188.js';
import { loadForward0189 } from './migration-forward0189.js';
import { loadForward0190 } from './migration-forward0190.js';
import { loadForward0191 } from './migration-forward0191.js';
import { loadForward0192 } from './migration-forward0192.js';
import { loadForward0193 } from './migration-forward0193.js';
import { loadForward0194 } from './migration-forward0194.js';
import { loadForward0195 } from './migration-forward0195.js';
import { loadForward0196 } from './migration-forward0196.js';
import { loadForward0197 } from './migration-forward0197.js';
import { loadForward0198 } from './migration-forward0198.js';
import { loadForward0199 } from './migration-forward0199.js';
import { loadForward0200 } from './migration-forward0200.js';
import { loadForward0201 } from './migration-forward0201.js';
import { loadForward0202 } from './migration-forward0202.js';
import { loadForward0203 } from './migration-forward0203.js';
import { loadForward0204 } from './migration-forward0204.js';
import { loadForward0205 } from './migration-forward0205.js';
import { loadForward0206 } from './migration-forward0206.js';
import { loadForward0207 } from './migration-forward0207.js';
import { loadForward0208 } from './migration-forward0208.js';
import { loadForward0209 } from './migration-forward0209.js';
import { loadForward0210, loadForward0211, loadForward0212, loadForward0213, loadForward0214, loadForward0215, loadForward0216, loadForward0217, loadForward0218, loadForward0219, loadForward0220, loadForward0221, loadForward0222, loadForward0223, loadForward0224, loadForward0225, loadForward0226, loadForward0227, loadForward0228, loadForward0229, loadForward0230 } from './migration-forward-debate-indexes.js';
import { loadForward0231 } from './migration-forward0231.js';
import { loadForward0232 } from './migration-forward0232.js';
import { loadForward0233 } from './migration-forward0233.js';
import { loadForward0234 } from './migration-forward0234.js';
import { loadForward0235 } from './migration-forward0235.js';
import { loadForward0236 } from './migration-forward0236.js';
import { loadForward0237 } from './migration-forward0237.js';
import { loadForward0238 } from './migration-forward0238.js';
import { loadForward0240 } from './migration-forward0240.js';
import { loadForward0241 } from './migration-forward0241.js';
import { loadForward0242 } from './migration-forward0242.js';
import { loadForward0243 } from './migration-forward0243.js';
import { loadForward0245 } from './migration-forward0245.js';
import { loadForward0246 } from './migration-forward0246.js';
import { loadForward0247 } from './migration-forward0247.js';
import { loadForward0248 } from './migration-forward0248.js';
import { loadForward0249 } from './migration-forward0249.js';
import { loadForward0250 } from './migration-forward0250.js';
import { loadForward0251 } from './migration-forward0251.js';
import { loadForward0252 } from './migration-forward0252.js';
import { loadForward0253 } from './migration-forward0253.js';
import { loadForward0254 } from './migration-forward0254.js';
import { loadForward0255 } from './migration-forward0255.js';
import { loadForward0256 } from './migration-forward0256.js';
import { loadForward0257 } from './migration-forward0257.js';
import { loadForward0258 } from './migration-forward0258.js';
import { loadForward0259 } from './migration-forward0259.js';
import { loadForward0260 } from './migration-forward0260.js';
import { loadForward0261 } from './migration-forward0261.js';
import { loadForward0262 } from './migration-forward0262.js';
import { loadForward0263 } from './migration-forward0263.js';
import { loadForward0264 } from './migration-forward0264.js';
import { loadForward0265 } from './migration-forward0265.js';
import { loadForward0266 } from './migration-forward0266.js';
import { loadForward0267 } from './migration-forward0267.js';
import { loadForward0268 } from './migration-forward0268.js';
import { loadForward0269 } from './migration-forward0269.js';
import { loadForward0270 } from './migration-forward0270.js';
import { loadForward0271 } from './migration-forward0271.js';
import { loadForward0272 } from './migration-forward0272.js';
import { loadForward0273 } from './migration-forward0273.js';
import { loadForward0274 } from './migration-forward0274.js';
import { loadForward0275 } from './migration-forward0275.js';
import { loadForward0276 } from './migration-forward0276.js';
import { loadForward0277 } from './migration-forward0277.js';
import { loadForward0278 } from './migration-forward0278.js';
import { loadForward0279 } from './migration-forward0279.js';
import { loadForward0280 } from './migration-forward0280.js';
import { loadForward0281 } from './migration-forward0281.js';
import { loadForward0282 } from './migration-forward0282.js';
import { loadForward0292 } from './migration-forward0292.js';
import { loadForward0293 } from './migration-forward0293.js';
import { loadForward0294 } from './migration-forward0294.js';
import { loadForward0295 } from './migration-forward0295.js';
import { loadForward0296 } from './migration-forward0296.js';
import { loadForward0297 } from './migration-forward0297.js';
import { loadForward0298 } from './migration-forward0298.js';
import { loadForward0300 } from './migration-forward0300.js';
import { loadForward0301 } from './migration-forward0301.js';
import { loadForward0302 } from './migration-forward0302.js';
import { loadForward0303 } from './migration-forward0303.js';

/**
 * The forward steps after dev's sealed lineage, its 0108 and its 0110 (PR-54, PR-58, migrations/lineage/README.md): an
 * ordered chain. Each step has its own manifest, bound to the base recipe, to the step before it (0110's manifest for
 * the first) and to the effective-capability verifier it supersedes (the sealed one for the first: 0110 keeps it in
 * force); its own loader; and its own receipt row in public.debateai_schema_migration_step. The verifier of the last
 * applied step replaces dev's sealed verifier at the end of every migrate(). A new step appends its loader to STEPS and
 * edits no earlier step's file. Side-by-side spec 2026-10-21 §5: migrate()'s prologue replays the applied prefix
 * (replayForwardChain), then each pending step commits on its own (applyForwardStep inside its own transaction), so a
 * step's locks never outlive it and a step that fails leaves every earlier step applied. Each step after 0122 also
 * records its n1 header in public.debateai_schema_migration_step_n1, so an older release can accept a database at most
 * one release ahead (migration-ahead.ts, side-by-side §5 "database ahead"). A step that deliberately changes a field an
 * earlier step's postcondition digests declares it (amendsPostconditionsOf, row-level-security 0124, D38): the chain
 * records the amended step's digest re-measured right after it in public.debateai_schema_migration_step_amendment, and
 * every later migrate() compares that step against its latest amendment instead of its receipt.
 */
export type ForwardStepAnchor=Readonly<{baseRecipeSha256:string;previousName:string;previousManifestSha256:string;previousVerifierSha256:string}>;
/** One recorded amendment of an earlier step's postcondition: which step, which relations, which field, its new value, the policies added; or which functions it redefined; or which CHECKs it replaced; or which functions' grants it widened, to whom, or took back; or which columns it added to which tables. */
export type PostconditionAmendment=Readonly<{step:string;relations:readonly string[];field:'relrowsecurity';value:true;policies:readonly string[]}>
 // 0144: a step that redefines functions an earlier step's digest pins names them.
 // 0172 (M2): a step that redefines functions of a step and adds columns to that step's tables (one amendment per step, so one entry) names both.
 // 0172 (M3, M7): and the CHECKs it adds or swaps on those tables, and the grants it takes back from a function that step granted (a drained step's).
 |Readonly<{step:string;functions:readonly string[];field:'function_definition';relations?:readonly string[];columns?:readonly string[];constraints?:readonly string[];revokes?:readonly string[]}>
 // 0169: a step that grants a role EXECUTE on a function an earlier step's digest pins (0124's pointer reader) names the function and the roles.
 |Readonly<{step:string;functions:readonly string[];grantees:readonly string[];field:'function_acl'}>
 // 0174: a drained step that only takes back a role's grant on a function an earlier step's digest pins (0150's door without a ground) names the function and the revoke.
 |Readonly<{step:string;functions:readonly string[];revokes:readonly string[];field:'function_acl_revoked'}>
 // 0169 (Task 57p): a step that adds a column (and its CHECK) to tables an earlier step's digest pins names the tables and the columns.
 |Readonly<{step:string;relations:readonly string[];columns:readonly string[];field:'column_added'}>
 // 0164: a step that replaces a CHECK an earlier step's digest pins (0138's on identity.main_answer_update) names its table and the CHECK.
 |Readonly<{step:string;relations:readonly string[];constraints:readonly string[];field:'constraint_definition'}>;
export type ForwardStepPlan=Readonly<{
 name:string; version:string; manifestSha256:string; sourceSha256:string; sql:string;
 previousName:string; previousManifestSha256:string; previousVerifierSha256:string;
 verifierPath:string; verifierSha256:string; verifierSql:string;
 /** A digest of the catalog objects the step creates, recorded at apply and compared on every later migrate(). */
 postconditionEvidence(client:PoolClient):Promise<string>;
 /**
  * The step's own security checks (SQL that raises on drift), re-run on EVERY later migrate() for as long as the step
  * is applied — not only while it is the last one — so appending a step never retires an earlier step's promises.
  */
 replayVerifierSql?:string;
 /**
  * The earlier steps whose postcondition this step changes by design (row-level-security 0124: the row-security flag of
  * eighteen tables of six steps, D38 and F-C1-1); each is recorded with that step's digest re-measured after this step, and compared from then on.
  */
 amendsPostconditionsOf?:readonly PostconditionAmendment[];
}>;
type StepLoader=(anchor:ForwardStepAnchor)=>Promise<ForwardStepPlan>;
/**
 * A loaded chain step with its n1 header (side-by-side spec 2026-10-21 §5; migration-n1.ts), parsed once from the
 * step's own reviewed SQL: whether it is expand or drained, keeps the verifier in force, or builds one index outside a
 * transaction.
 */
export type ChainStep=ForwardStepPlan&Readonly<{n1:N1Declaration}>;

/**
 * The chain, in order: 0111 (NETOPIA), then the auth DB batch (0112), then Part C's prices (0113, spec 2026-10-05
 * §2.16.6), then role rotation (0114, spec 2026-10-11 Part 3), then the data export (0115, V-41), then the mail locale carrier
 * (0116, mission email-locale S01-C05), then the debate shape's map (0117, spec 2026-10-12 §3.4), then the language
 * check's site cost (0118, spec 2026-10-13), then the reclaim resume (0119, spec 2026-10-14), then the reply measures
 * (0120, spec 2026-10-15 length guidance), then the engine verdict (0121, spec 2026-10-15 engine redesign R2), then the
 * engine's map answer step (0122, spec 2026-10-15 engine redesign R3), then the side-by-side releases (0123, spec
 * 2026-10-21 side-by-side uploads), then the settings activation (0124, side-by-side spec §13: settings changes without
 * an upload), then the Italy-specific approval (0125, mission italy-clause-approval), then mission synthesis-flag's
 * synthesis check (0126, S01), publication review (0127, S02), threat reports (0128, S04) and support answer scope
 * (0129, S05), then row-level security (0130, mission row-level-security S01), then the V4 account memory (0131, owner
 * rulings N7 and N11), then the web evidence store (0132) and investigations (0133) of the Perplexity plan (2026-10-30,
 * task W1-3), then the new dig model and the month pause (0134, dig-model revision task W2-8), then a dig's picks and its
 * path rewrite's material (0135, task W3-7), then the final report over an investigation (0136, task W5-1), then the owner's changes of
 * 31 Oct: public debates (0137), tree updates (0138), passage retention (0139) and the drained spend kinds (0140), then a path's suggestions (0141), the team's one limit (0142, drained), then the hand-over of a paused debate (0143), then the drained step that puts step 2's small AI in the person's quota (0144), then the runner's list of pages added to researched (0145), then the Owner's allowances for team members (0146), then the steps of
 * 0147-0161 the README lists, then the V4 start step's saved questions (0162, plan 2026-11-03 Task 39d: a person's questions not started
 * yet, each under its own key), then the carry-on digs without a live sign-in (0163, plan 2026-11-03 Task 56a, drained: it redefines
 * 0123's core.create_encrypted_run and declares that amendment), then a dig under the main question of a path debate updating the main
 * answer (0164, plan 2026-11-03 Task 55e, drained: it widens 0138's CHECK on what made a main-answer version and declares that
 * amendment), then a failed question giving back its path-list charge (0165, plan 2026-11-03 Task 57c, drained: it redefines 0158's
 * three readers and declares those amendments), then a later main-answer version revising the newest one, whichever table holds it
 * (0166, plan 2026-11-03 Task 56g, expand: one runner definer), then a visitor's report of a public debate carried by a run of their own
 * (0167, plan 2026-11-03 Task 56h, expand: one API definer), then a debate an update set aside continuing where it stopped, the person
 * paying only for what runs after Continue (0168, plan 2026-11-03 Task 57j, drained: it redefines 0165's four person readers and its
 * re-open and declares those amendments), then the runner reading which settings are switched on, for a new piece of an older debate whose
 * own version it refuses (0169, plan 2026-11-03 Task 57o-fix, expand: one grant on 0124's pointer reader, declared as an amendment of 0124's
 * postcondition; and, Task 57p, each piece's record noting which settings wrote it: a nullable column on eight tables of five steps, declared
 * as their amendments, and ten new writers), then the daily outbound mail limit (0170, owner's rulings of 2026-11-01; built as 0153 on
 * dev, #234, renumbered onto the V4 line and re-chained after 0169 at the merge of 2026-11-09), then the security review's
 * drained step (0171, built as 0154 and renumbered at the merge of the V4 line; it stays last after the second merge of 2026-11-09), then the moderation
 * notices' seven gaps after 0157 (0172, the owner's list of 10 November 2026, drained: 0157's queue restated, 0151's alert kind CHECK widened, both
 * declared as amendments), then the check's answer on a report a person already closed (0173, the follow-up to 0172's M6, drained: 0151's settle
 * restated so it queues no staff notice for a closed report, declared as an amendment), then 0150's staff review door without a ground closed to the
 * runtime (0174, the final review of 0172, drained: one revoke, declared as an amendment of 0150), then the statement to a debate's author saying
 * an AI read the report first only for a verdict (0175, Q3 of 0172's final review, drained: 0157's statement ground restated, declared as an amendment),
 * then everyone told "until the review ends" hearing how it ended (0176, what was left of 0172's M3, drained: 0172's queue and page reader restated,
 * 0157's kind CHECK widened, one amendment of 0157), then an erased account's owner reference leaving its debates (0177, drained: when the
 * account row is deleted each of its debates gets a new reference of its own, on the run's rows and on billing's usage row; the guards of
 * seven tables that never change allow that one change; no amendment),
 * then the security fixes of audit run 3 (0178, one section per issue; built as 0131 and
 * renumbered after the steps dev had by then, 0131 to 0177), then the three recovery notice due indexes (0179 to 0181, outside-transaction steps on one
 * shared loader, NV-38), then the MFA recovery control user index (0182, on the same loader, NV-15 and NV-16), then a sign-up not
 * finished within 24 hours being deleted (0183, owner's goal of 2026-11-11, expand: one table and four definers of the cross-account
 * marker; built as 0176 and renumbered after the steps dev had by then), then the staff re-key permit (0184, expand: one table and
 * nine functions, so a staff member can enrol a key under a new site name), then the reader of the release switches (0185,
 * expand: one function, so a person's month keeps the plan numbers it started with), then the preview's approved buyers (0186,
 * expand: one table and five functions, so the Owner approves buyers on the Team page with no restart; staff.audit_event's
 * event list widened NOT VALID under a reviewed pair), then the passkeys a sign-in after the first step may use (0187,
 * expand: one function of the cross-account marker, so the browser offers only the bound account's own passkeys), then the
 * Owner's permit for a locked-out account (0188, expand: four tables and twenty-six functions, so a person with no passkey
 * and no saved code can set up one new sign-in method after the Owner's approval and a 72-hour wait; no earlier object
 * changed, so the release before restarts beside it), then a Free debate the publication check kept private (0189,
 * expand: one function of the API's billing role, so the owner's visibility read can say the check kept the debate
 * private), then the check deleting a public debate and the Free sweep reading past waiting debates (0190, expand: three
 * new functions beside 0126's prepare and 0137's list, which the release before keeps calling unchanged), then the Owner
 * adding a buyer with the security key alone (0191, drained: 0186's door restated without its refusal of an addition
 * without an alert, and 0186's CHECK that only a removal may go unalerted dropped, one amendment of 0186), then the
 * sign-up country read for prices (0192, expand: one function of the API's billing role), then a Google sign-in connecting
 * to its account by itself (0193, expand: one function beside 0178's identity.finish_social_callback_v2, which the release
 * before keeps calling unchanged), then upvotes on public debates (0194, expand: one table and six functions; the API's
 * billing role casts, withdraws and reads its own, the cross-account marker counts and sweeps, the export worker reads),
 * then where each report on a public debate stands (0195, expand: one function of the API's billing role, so the owner's
 * investigation read can say a public report is being written, written, failed or kept off the page), then a dig's last step
 * getting another try (0196, drained: the attempt on 0138's turns, two tables, 0137's guard, 0138's line rule, 0147's passed
 * checks and 0149's passage rule restated, five amendments; the runner's sweeps on the marker, the Owner's two doors), then a
 * private dig's rewrite getting another try (0197, drained: the attempt on 0134's turns and rows, 0196's attempts widened, six
 * amendments), then the report by email (0198, expand: one table and six functions; the API's billing role keeps a person's wish, the
 * cross-account marker's mail sweep claims and settles it, the export worker reads it), then a passkey added right after a
 * sign-in (0199, expand: two functions of the API's authorization login, the grant without a second check while the sign-in
 * is at most 10 minutes old, and the sign-in methods' reader with whether each passkey syncs), then sign in with an emailed
 * code (0200, expand: five tables and twenty-nine functions; the code after a password, its mails, the switch in Settings,
 * and what signed each session in, written by new wrappers around the unchanged sign-in completions), then a new passkey
 * waits (0201, expand: four tables and twenty-nine functions; a passkey added through 0199's window after a weak sign-in
 * confirms only the everyday actions for 7 days, "It was me" and "Remove it", and an emailed code confirming the everyday
 * actions), then one dig per card under a public debate's main question (0202, expand: one function of the API's billing role,
 * the card's state; a card dig joins with 0147's join, as every public dig does), then a session survives a change of its
 * browser line (0203, expand: two functions of the API's authorization login, the session lookups without the comparison of
 * the request's User-Agent hash; the two older ones stay for the release before), then what the person's own lists need (0204,
 * expand: one function of debateai_runtime, for a page of the owner's debates their investigation members, web outcomes and AI
 * calls), then the publication check's record holds a refusal for personal details (0205, expand: three CHECKs of 0081's record
 * widened by name, NOT VALID, for the personal-details rule, an UNSURE that names its rules, and the ground PERSONAL_DATA), then
 * a refusal says why to its own person and a public report keeps its reservation line (0206, expand: one insert-only table for
 * the runner's reason, its settle on the cross-account marker, three readers of a refusal's codes for the API's billing role and
 * the outcomes of a public page's reports for debateai_runtime), then
 * what a debate really cost in AI money (0207, expand: one append-only table of each charge's list price and basis, its writer
 * for the cross-account marker, and the Owner's two reads of the AI cost on the Team page behind TEAM_GRANT), then remember
 * this device (0208, expand: two tables and seven functions; after a password and an authenticator or emailed code a
 * browser may be remembered for 30 days, and on it the password alone signs in), then a gate re-opened from the Team page
 * (0209, expand: two functions and no table; the Owner's door consumes the re-open's key proof and writes the staff audit row
 * before the API asks the gate), then the indexes by debate (0210 to 0230, expand, outside transaction: twenty-one steps,
 * one concurrent index each, so a read of one debate's rows reads that debate's alone and not every debate's), then a session
 * checked without a write (0231, expand: one function of the API's authorization login, the session lookup that reads the same
 * checks without a lock and writes the last use at most once a minute; the lookup before it stays for the release before),
 * then the list of public debates (0232, expand: three tables of identifiers and counts kept current by two triggers on the
 * visibility and review events, and one read for the cross-account marker, so the public list reads one page and one number
 * however many debates the site holds), then the refusal record (0233, expand: one nullable column on ledger.raw_artifact
 * with its CHECK added NOT VALID, so what a refused reply broke is kept readable, in codes and the answer form's own names,
 * beside the sealed reply), then the Owner's AI problems (0234, expand: one read of a span of days and the Owner's door to it,
 * so the Team page shows where AI calls are cut off, refused or not answered and how each ended), then reading a problem reply
 * with the person's consent (0235, expand: the person's switch, off unless they turn it on, the record of each opening, and the
 * Owner's two doors that write an opening down before the sealed reply is handed out and ask again once it was opened), then
 * every AI call of one debate (0236, expand: one read of a debate's whole tree of calls, a page at a time, and its door for the
 * Owner or a member who may read AI work, so a reply that had no problem can be found and opened too), then
 * publishing waits for its checks (0237, expand: one table and twelve functions; a press whose checks could not run is kept as a
 * wait, tried again by the API's sweep at most a set number of times, and published by the Free debates' own way of publishing),
 * then cache writes (0238, expand: two nullable columns on ledger.raw_artifact, with their CHECKs added NOT VALID, for what a
 * call wrote to the vendor's prompt cache, and 0236's read and door under new names with that count on each call), then the
 * backups the two AI reads missed (0240, expand: the next versions of the AI problems read and of the read of one debate's calls,
 * and their doors, which also know a path debate's backup writer, a runner-up after a key with no seat suffix and a contribution
 * check's second maker), then the export's improve setting and publish waits (0241, expand: two readers for the person's data
 * export, the "Help us improve" choice with whether it applies to a debate now, and the account's presses of Publish that waited), then
 * late, not lost (0242, expand: one table and twenty-five functions; a story or a report whose writers all failed on our side is
 * kept as late and tried again by the runner for a day from its own due time, or less when the same failure comes twice, then the
 * team is emailed and, for a story, the Owner may press "Try again"; the stored story or report is the truth), then what a debate
 * was expected to take (0243, expand: one table and seven functions; the expected figure each debate or dig was asked with, written
 * once with its hold, read again by its waiting start, its person's page and the Owner's comparison, and gone with an erased debate),
 * then the key touch unlocks the team tools (0245, expand: one table and seven functions; a team member's fresh key touch writes a
 * note that root's request service takes once to start the hour of unlocked team tools, at most ten a UTC day, and the note's audit
 * row and alert are written once that hour has started), then the call records by debate (0246, expand, outside transaction: one concurrent index on ledger.call_prompt by debate and time,
 * so a debate taken up after its runner died reads its own sends of the last 80 minutes that got no answer, and no other debate's),
 * then deleting a debate takes its digs (0247, expand: a schema of its own, erasure_digs, and six functions in it; the person's Delete and the check's deletion
 * of a private debate mark every dig made from it in the same transaction as the debate, under the same confirmation, and finish each
 * as a run of the debate is finished), then a dig is deleted alone only when the rule allows it (0248, expand: a schema of its own,
 * erasure_dig_rule, and one function in it; the person's Delete refuses a dig unless the check refused its public contribution or it is a
 * certain orphan, and nothing was dug from it, then hands over to 0247's prepare), then the list of public debates read by
 * language (0249, expand: two functions beside 0232's list; each language with public debates and how many, and one page in some
 * languages, by the language saved with each debate), then one check for a dig on a public debate with a
 * proposed version (0250, drained: the dig_check schema with each round's verdict, the owner's versions, each part's kept answer and the
 * texts copied unchecked; a refused dig re-opened only by its owner's submission, on a new turn at the end of its path's line; four earlier
 * functions, two triggers on the contributions and the turn table's attempt CHECK restated), then the help chat's settings read by
 * their own rows (0251, drained: 0055's register.read_support_configuration_status replaced in place, its check no longer working out
 * the whole register's hash again), then the help chat's saved conversations (0252, expand: the support_chat schema with each
 * conversation, its wrapped key and its sealed turns, the Owner's list of who may read help chats, the support login's writers, the
 * team's doors and the export's reader; nothing in the schema support changes), then a failed debate keeps its texts (0253,
 * expand: one nullable column on core.work_item, when an item was written FAILED, and six functions; a debate whose work failed keeps
 * its page texts, quotes, packs and readers' saved replies for 30 days from then, the sweep's deletion and list read that hold, and the
 * run's own ceilings leave out the attempts whose charge the site took over), then a failure says what and where (0254,
 * expand: two tables and eight functions; each failure of a run's work appended with its code, step, call and place in our program, and a
 * prompt our own check refused kept sealed under the debate's key, gone with its page texts and with the debate), then nothing typed at
 * Start (0255, drained: the API's decision that the person typed nothing in a public dig, one yes/no on 0135's identity.dig_pick_set written
 * once with the picks, which 0250's record_verdict, restated, now requires for NOTHING_NEW; 0250's record_page_unchecked restated to read the
 * web rows again), then a private copy of a public debate (0256, expand: the held_copy schema with the person's copy of a public debate,
 * each dig on it, the copy's own line and main answer, each dig's input and material, the API's, the runner's, the take-down's and the
 * export's doors; nothing earlier changes), then failed debates and digs on the Team page, and Reopen
 * (0257, drained: three tables and twenty-two functions; the team's list of what stopped on our side, its Reopen through 0168's own
 * re-open for a debate whose person's two Continues failed, a press that waits for room, the person's "email me when it has finished" tick
 * and its mail, one support email per failure, and failure rows kept 12 months: 0254's guard restated so a row that old may go, declared
 * as an amendment of 0254), then the failed task's door and the team alarms
 * (0258, expand: three tables and fourteen functions; the Owner and the members allowed to read AI work open a failed task's prompts,
 * replies, page texts and refused prompts one at a time, each opening in the staff audit trail, and each team alarm is kept as a row for
 * 90 days, a burst counted past a daily cap), then a report's story served not checked (0259, expand: two tables and their guard; a
 * report whose story's checker could never be asked keeps that story, marked beside its row), then a dig's rewrite and a report's
 * answer served not checked (0260, drained: 0134's, 0136's and 0138's rules that a written rewrite, a written report's answer and a public
 * dig's own rewrite name their checker loosened by a mark on the row alone, the mark on 0147's public reports too, six writers twinned
 * with the mark, 0197's rewrite shape restated, two readers, and 0255's record_verdict restated so a marked dig never takes NOTHING_NEW),
 * then the end of a debate that cannot continue (0261, drained: one table and six functions; the team's End of a debate or a dig whose
 * person's two Continues failed, final, with every charged call of it taken over by the site, the ends by themselves at the fifth failed
 * Reopen and at twelve months, the email to a person who ticked, and the person's read; 0165's run_pre_start_kept, 0168's
 * continue_failed_run and 0257's facts, list and press restated, each with one clause, declared as amendments of 0165, 0168 and 0257),
 * then a private copy's way out (0262, expand: a dig's place reserved before it is paid for, a
 * stray kept when its copy was gone, each round's end, the owner's re-open and the round's trouble clock in held_copy, and the copy's one
 * Delete of its dig debates in erasure_held_copy; nothing earlier changes), then the public join refusing a private dig (0263, drained:
 * 0150's identity.join_public_tree restated to refuse a dig of a copy or a stray, amending 0147's and 0149's postconditions), then the
 * list of a person's private copies (0264, expand: two functions in held_copy for the API, the list for "My questions" and the page's
 * public references of the rows a copy's digs hang under; nothing earlier changes), then a private copy when its public debate is hidden or
 * closed (0265, drained: 0256's page state, runner doors and Delete mark and 0262's end rule and Delete restated, a mark on 0256's row, the
 * material sealed again after a review, a dig closed cleanly and one runner's hold on a dig, amending 0256's and 0262's postconditions),
 * then a private copy's material by review revision (0266, drained: a revision kept with each material and check, 0256's first material
 * kept with it, 0265's out-of-date test, material doors and close restated, amending 0256's and 0265's postconditions), then support
 * hearing of a set-up fault and what the site paid (0267, expand: the support email's rule and claim for a set-up failure that is a fault
 * of ours, and the AI cost tab's reads and doors with what the site paid; nothing earlier changes), then a
 * skipped turn on the team's list (0268, expand: one row per AI turn the runner skipped because our own code failed on it, its writer,
 * the team's door and the twelve months' retire, in a table no earlier reader of the failure rows reads; nothing earlier changes), then a private copy after a
 * review (0269, drained: the page text a copy keeps dropped, digs on removed parts hidden at read time, the copy's review facts and its
 * owner's notices, and the site's deletion of a copy closed for good, amending 0126's, 0256's, 0262's, 0264's, 0265's and 0266's
 * postconditions), then how long a debate takes until its answer is ready (0270, expand: one read beside 0243's estimator reads, the
 * same finished runs of one kind each with the seconds until its answer was ready; nothing earlier changes), then a private copy's loose
 * ends (0271, drained: what the site keeps after deleting a closed copy goes twelve months later, a run its deletion cannot take is noted and
 * no longer keeps the rest, and a mark that a person was told of a closure outlives her notices; 0269's page_owed, settle_copy_pages and
 * prepare_closed_copy_erasures and mark_deleted restated and 0269's CHECK on held_copy.notice widened, amending 0256's, 0265's and 0269's
 * postconditions), then a private copy's dig check (0272, expand: one read in held_copy giving 0262's reservation's answer for a place
 * without reserving it, so a dig's brief on a copy is never written for a dig Start would refuse; nothing earlier changes), then a gate
 * re-opened from the Team page, OpenAI's too (0273, drained: 0209's staff.record_gate_reopen restated with the OpenAI gate among the names
 * it takes, amending 0209's postcondition), then when a running debate is usually ready (0274, expand: the person's own read of their
 * debate's kind and its first AI call; nothing earlier changes), then a one-company debate's points checked by the same company (0275,
 * expand: a second form of 0019's trigger function on ledger.node_review, and its trigger pointed at it, so a same-company review is taken
 * inside a run whose receipt says one company and everything else gets 0019's answer; no step of the chain digests the trigger, so it
 * amends none), then what an open page is told the moment it changes (0276, expand: the marks of public debates, accounts and own debates, and
 * a read of sign-ins that never counts as a use; nothing earlier changes), then what was made before Start comes back when we stop the
 * debate (0277, expand: a table that names the question of 0144's small calls and one that links a call before Start to its debate, their
 * writer and link, and new readers that leave out what is given back; nothing earlier changes), then Deletes by debate (0278, expand,
 * outside transaction: one concurrent index on identity.private_erasure_audit_binding by debate), then a waiting debate or dig started in
 * the new release on the same run (0279, expand: one hop of 0143's hand-over, the start in line that writes it, and what became of a
 * waiting dig's place; nothing earlier changes), then what is kept beside a debate's answer (0280, expand: one sealed insert-once table, its
 * two guards, its writer and its three reads; nothing earlier changes), then the result on a public page (0281, expand: one sealed
 * insert-once table beside the page's copies, its delete guard, its two writers, its reader and its purge; nothing earlier changes), then the
 * counts of each minute (0282, expand: five tables of counts and gate states kept 30 days, the writer's functions, the
 * removal, the read and the team's door to it; nothing earlier changes),
 * then what was given back counts when the debate finishes (0292, expand: when a debate that
 * had been set aside finished, the calls whose ended months stay as they were, and new versions of 0277's link and readers beside them;
 * nothing earlier changes),
 * then a person taking back a debate or a dig that waits (0293, expand: a table that names the kept question a waiting run was started from,
 * the person's Cancel and the reads of both; nothing earlier changes),
 * then a debate or dig that waits for AIs (0294, expand: one table beside the waiting line that says so, its writer, its read and its
 * count, how long an AI has been away, and the way back in line of a run that started and found its AIs away; nothing earlier changes),
 * then a person's Delete as a request the site keeps (0295, expand:
 * a schema of its own with the request, the runs that go with it and the pressed Delete of a kept question, and the functions that keep,
 * carry out and tell of it; the runs are marked with the rows every release writes; nothing earlier changes),
 * then Make public as a request the site keeps and finishes by itself (0296, expand: a table of its own beside 0237's and the functions
 * that read and move it; nothing earlier changes),
 * then several cards of a public debate in one dig, and which cards are being dug (0297, expand: the cards a Start holds and the other
 * cards of a dig made of several; nothing earlier changes),
 * then the team hears of work that waits too long (0298, expand: the spells in which something waited too long, what was raised in each and
 * what became of its email, and the waiting line's own counts; nothing earlier changes),
 * then the email of a debate or dig that waits (0300, expand: the tick while it waits, the pass that keeps the tick with a debate admitted
 * again, and the claim of the email that it could not start; nothing earlier changes),
 * then a cleaned version of a debate, kept sealed until its owner answers (0301, expand: two schemas, four tables and the functions that
 * move them; nothing earlier changes),
 * then one dig per open point of a public page (0302, expand: 0202's read of a card's state for one more kind of
 * reference, in a function of its own; nothing earlier changes),
 * then an open point of a public page held as a card is (0303, expand: the open point a Start holds, its join, its release and the page's
 * read of the points, beside 0297's; nothing earlier changes).
 * A new step appends its loader here (README).
 */
const STEPS:readonly StepLoader[]=Object.freeze([loadForward111,loadForwardAuthDbBatch,loadForward0113,loadForward0114,loadForward115,loadForward0116,loadForward0117,loadForward0118,loadForward0119,loadForward0120,loadForward0121,loadForward0122,loadForward0123,loadForward0124,loadForward0125,loadForward0126,loadForward0127,loadForward0128,loadForward0129,loadForward0130,loadForward0131,loadForward0132,loadForward0133,loadForward0134,loadForward0135,loadForward0136,loadForward0137,loadForward0138,loadForward0139,loadForward0140,loadForward0141,loadForward0142,loadForward0143,loadForward0144,loadForward0145,loadForward0146,loadForward0147,loadForward0148,loadForward0149,loadForward0150,loadForward0151,loadForward0152,loadForward0153,loadForward0154,loadForward0155,loadForward0156,loadForward0157,loadForward0158,loadForward0159,loadForward0160,loadForward0161,loadForward0162,loadForward0163,loadForward0164,loadForward0165,loadForward0166,loadForward0167,loadForward0168,loadForward0169,loadForward0170,loadForward0171,loadForward0172,loadForward0173,loadForward0174,loadForward0175,loadForward0176,loadForward0177,loadForward0178,loadForward0179,loadForward0180,loadForward0181,loadForward0182,loadForward0183,loadForward0184,loadForward0185,loadForward0186,loadForward0187,loadForward0188,loadForward0189,loadForward0190,loadForward0191,loadForward0192,loadForward0193,loadForward0194,loadForward0195,loadForward0196,loadForward0197,loadForward0198,loadForward0199,loadForward0200,loadForward0201,loadForward0202,loadForward0203,loadForward0204,loadForward0205,loadForward0206,loadForward0207,loadForward0208,loadForward0209,loadForward0210,loadForward0211,loadForward0212,loadForward0213,loadForward0214,loadForward0215,loadForward0216,loadForward0217,loadForward0218,loadForward0219,loadForward0220,loadForward0221,loadForward0222,loadForward0223,loadForward0224,loadForward0225,loadForward0226,loadForward0227,loadForward0228,loadForward0229,loadForward0230,loadForward0231,loadForward0232,loadForward0233,loadForward0234,loadForward0235,loadForward0236,loadForward0237,loadForward0238,loadForward0240,loadForward0241,loadForward0242,loadForward0243,loadForward0245,loadForward0246,loadForward0247,loadForward0248,loadForward0249,loadForward0250,loadForward0251,loadForward0252,loadForward0253,loadForward0254,loadForward0255,loadForward0256,loadForward0257,loadForward0258,loadForward0259,loadForward0260,loadForward0261,loadForward0262,loadForward0263,loadForward0264,loadForward0265,loadForward0266,loadForward0267,loadForward0268,loadForward0269,loadForward0270,loadForward0271,loadForward0272,loadForward0273,loadForward0274,loadForward0275,loadForward0276,loadForward0277,loadForward0278,loadForward0279,loadForward0280,loadForward0281,loadForward0282,loadForward0292,loadForward0293,loadForward0294,loadForward0295,loadForward0296,loadForward0297,loadForward0298,loadForward0300,loadForward0301,loadForward0302,loadForward0303]);

/** A forward step's file name; the receipt and declaration tables CHECK the same shape. */
export const FORWARD_STEP_NAME=/^\d{4}_[a-z0-9_]+\.sql$/;
const fail=(detail:string):never=>{throw Error(`MIGRATION_FORWARD_CHAIN_${detail}`);};
const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');

export async function loadForwardChain(first:ForwardStepAnchor):Promise<readonly ChainStep[]>{
 const chain:ChainStep[]=[];let anchor=first;
 for(const load of STEPS){
  const step=await load(anchor);
  if(!FORWARD_STEP_NAME.test(step.name)||step.name<=anchor.previousName||step.previousName!==anchor.previousName
   ||step.previousManifestSha256!==anchor.previousManifestSha256||step.previousVerifierSha256!==anchor.previousVerifierSha256)fail('ORDER');
  // side-by-side §5: after 0122 the header says whether the step keeps the verifier in force, and its manifest must
  // agree (it names the verifier of the step before it exactly when it keeps it).
  const n1=parseN1Header(step.name,step.sql);
  if(step.name>N1_GRANDFATHERED_THROUGH&&n1.keepsVerifier!==(step.verifierSha256===step.previousVerifierSha256)){
   throw migrationRefusal('MIGRATION_FORWARD_CHAIN_N1_KEEPS_VERIFIER',step.name);
  }
  chain.push(Object.freeze({...step,n1}));
  anchor={baseRecipeSha256:first.baseRecipeSha256,previousName:step.name,previousManifestSha256:step.manifestSha256,previousVerifierSha256:step.verifierSha256};
 }
 return Object.freeze(chain);
}

/** The applied prefix of the chain; any other applied subset is refused. */
export function appliedForwardSteps(plan:Pick<MigrationPlan,'forwardChain'>,applied:ReadonlySet<string>):readonly ChainStep[]{
 const done=plan.forwardChain.filter(step=>applied.has(step.name));
 if(done.some((step,index)=>step!==plan.forwardChain[index]))return fail('ORDER');
 return done;
}

/** The effective-capability verifier of the last applied step, or undefined while no step is applied (dev's sealed one holds). */
export function effectiveForwardVerifierSql(plan:MigrationPlan,applied:ReadonlySet<string>):string|undefined{
 return appliedForwardSteps(plan,applied).at(-1)?.verifierSql;
}

async function executor(client:PoolClient):Promise<Readonly<{oid:string;name:string;attributes:unknown}>>{
 const row=(await client.query<{oid:string;name:string;attributes:unknown;valid:boolean}>(`
  SELECT r.oid::text oid,r.rolname name,jsonb_build_object('login',r.rolcanlogin,'super',r.rolsuper,'inherit',r.rolinherit,'createdb',r.rolcreatedb,'createrole',r.rolcreaterole,'replication',r.rolreplication,'bypassrls',r.rolbypassrls) attributes,
   r.oid IS NOT DISTINCT FROM(SELECT relowner FROM pg_class WHERE oid='public.debateai_schema_migration'::regclass)
   AND r.oid IS NOT DISTINCT FROM(SELECT nspowner FROM pg_namespace WHERE oid='billing'::regnamespace) valid
  FROM pg_roles r WHERE r.rolname=current_user
 `)).rows[0];
 if(row?.valid!==true)return fail('EXECUTOR_DRIFT');return {oid:row.oid,name:row.name,attributes:row.attributes};
}

const RECEIPT_COLUMNS=['source_name','base_recipe_sha256','previous_manifest_sha256','forward_manifest_sha256','source_sha256','verifier_sha256','precondition_evidence_digest','postcondition_evidence_digest','executed_at'] as const;
type Column=Readonly<{name:string;type:string;required:boolean}>;
const RECEIPT_SHAPE:readonly Column[]=RECEIPT_COLUMNS.map(name=>({name,type:name==='executed_at'?'timestamp with time zone':'text',required:true}));
/**
 * Side-by-side §5 ("database ahead"): one row per applied step after 0122, written in that step's own transaction:
 * its n1 header and the manifest SHA-256 of the LAST step of the chain of the code that applied it (one newer release =
 * one head). An older release reads these rows for the steps it does not know, so this shape is frozen for as long as
 * an older release can start (migrations/lineage/README.md).
 */
const DECLARATION_SHAPE:readonly Column[]=[{name:'source_name',type:'text',required:true},{name:'n1_expand',type:'boolean',required:true},
 {name:'keeps_verifier',type:'boolean',required:true},{name:'outside_transaction',type:'boolean',required:true},
 {name:'chain_head_manifest_sha256',type:'text',required:true},{name:'recorded_at',type:'timestamp with time zone',required:true}];
async function assertPrivateTable(client:PoolClient,owner:Readonly<{oid:string}>,table:string,shape:readonly Column[],keys:number,drift:string):Promise<void>{
 // The receipt and the declaration tables are private to the installer, as 0108's receipt is (migration-forward108.ts,
 // the same principal gate): no grant to anyone, no column grant, and no debateai_ role or runtime alias (indirect and
 // SET-only included) able to act as their owner; exact columns and CHECK/PRIMARY KEY count.
 const row=(await client.query<{valid:boolean}>(`
  WITH RECURSIVE runtime_aliases(oid) AS (
   SELECT oid FROM pg_roles WHERE rolname=ANY(ARRAY[
    'debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime',
    'debateai_erasure_runtime','debateai_publication_cleanup','debateai_content_provision',
    'debateai_replay','debateai_settlement_watch','debateai_evaluator_worker',
    'debateai_evaluator_api','debateai_evaluator_reader','debateai_support',
    'debateai_support_config_operator','debateai_staff_recovery',
    'debateai_password_reset_runtime','debateai_backup_email_runtime','debateai_mfa_recovery_runtime'
   ])
   UNION
   SELECT membership.member FROM pg_auth_members membership JOIN runtime_aliases parent ON parent.oid=membership.roleid
  )
  SELECT c.relowner IS NOT DISTINCT FROM $1::oid AND c.relkind='r' AND c.relpersistence='p' AND NOT c.relrowsecurity
   AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
   AND NOT EXISTS(SELECT 1 FROM pg_attribute col CROSS JOIN LATERAL aclexplode(NULLIF(col.attacl,'{}'::aclitem[])) a WHERE col.attrelid=c.oid AND col.attnum>0 AND NOT col.attisdropped AND a.grantee<>c.relowner)
   AND NOT EXISTS(SELECT 1 FROM pg_roles service WHERE service.oid<>c.relowner
    AND (left(service.rolname,9)='debateai_' OR service.oid IN(SELECT oid FROM runtime_aliases))
    AND pg_has_role(service.oid,c.relowner,'MEMBER'))
   AND (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)=$2::jsonb
   AND (SELECT count(*) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype IN('c','p'))=$4::bigint
   AND NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype NOT IN('c','p','n'))
  AS valid FROM pg_class c WHERE c.oid=to_regclass($3)
 `,[owner.oid,JSON.stringify(shape),table,keys])).rows[0];
 if(row?.valid!==true)return fail(drift);
}
const assertReceiptAcl=(client:PoolClient,owner:Readonly<{oid:string}>):Promise<void>=>
 assertPrivateTable(client,owner,'public.debateai_schema_migration_step',RECEIPT_SHAPE,9,'RECEIPT_ACL_DRIFT');
/** The declaration table: its primary key and its two CHECKs (the step-name shape and the 64-hex head). */
const assertDeclarationAcl=(client:PoolClient,owner:Readonly<{oid:string}>):Promise<void>=>
 assertPrivateTable(client,owner,'public.debateai_schema_migration_step_n1',DECLARATION_SHAPE,3,'DECLARATION_ACL_DRIFT');
/**
 * Row-level security 0124 (D38): one row per earlier step whose postcondition a later step changed by design — the
 * amended step, the step that amended it, the declaration, and the amended step's digest re-measured right after the
 * amending step. Private to the installer like the declaration table: its primary key and its three CHECKs.
 */
const AMENDMENT_SHAPE:readonly Column[]=[{name:'source_name',type:'text',required:true},{name:'amended_by',type:'text',required:true},
 {name:'amendment',type:'jsonb',required:true},{name:'postcondition_evidence_digest',type:'text',required:true},
 {name:'recorded_at',type:'timestamp with time zone',required:true}];
const assertAmendmentAcl=(client:PoolClient,owner:Readonly<{oid:string}>):Promise<void>=>
 assertPrivateTable(client,owner,'public.debateai_schema_migration_step_amendment',AMENDMENT_SHAPE,4,'AMENDMENT_ACL');

/**
 * Read-only, for the "database ahead" check (migration-ahead.ts, side-by-side §5), which also runs outside migrate():
 * the executor is the installer, and the receipt and declaration tables, where they exist, pass the checks
 * replayForwardChain makes. Says which of the two exist.
 */
export async function assertForwardRecordsPrivate(client:PoolClient):Promise<Readonly<{receipts:boolean;declarations:boolean}>>{
 const owner=await executor(client);
 const present=(await client.query<{receipts:boolean;declarations:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step') IS NOT NULL receipts,to_regclass('public.debateai_schema_migration_step_n1') IS NOT NULL declarations")).rows[0];
 const receipts=present?.receipts===true,declarations=present?.declarations===true;
 if(receipts)await assertReceiptAcl(client,owner);
 if(declarations)await assertDeclarationAcl(client,owner);
 return Object.freeze({receipts,declarations});
}

function preconditionDigest(plan:MigrationPlan,step:ChainStep,owner:unknown):string{
 const index=plan.forwardChain.indexOf(step);
 return sha(JSON.stringify({version:step.version,baseRecipeSha256:plan.recipeSha256,baseTerminal:[...plan.manifest.order].sort(),
  forward108:{name:plan.forward108.name,manifestSha256:plan.forward108.manifestSha256},
  forward110:{name:plan.forward110.name,manifestSha256:plan.forward110.manifestSha256},
  prior:plan.forwardChain.slice(0,index).map(({name,manifestSha256})=>({name,manifestSha256})),owner,
  step:{name:step.name,manifestSha256:step.manifestSha256,sourceSha256:step.sourceSha256,verifierSha256:step.verifierSha256,previousVerifierSha256:step.previousVerifierSha256}}));
}

type Receipt=Readonly<Record<(typeof RECEIPT_COLUMNS)[number],string>>;
const readReceipts=async(client:PoolClient):Promise<readonly Receipt[]>=>
 (await client.query<Receipt>('SELECT * FROM public.debateai_schema_migration_step ORDER BY source_name')).rows;
type Amendment=Readonly<{source_name:string;amended_by:string;postcondition_evidence_digest:string}>;
const readAmendments=async(client:PoolClient):Promise<readonly Amendment[]>=>
 (await client.query<Amendment>('SELECT source_name,amended_by,postcondition_evidence_digest FROM public.debateai_schema_migration_step_amendment')).rows;
/**
 * Every applied step's postcondition digest is compared, not only the last one's: appending a step must not retire the
 * check of an earlier step's objects (a later step never changes an earlier step's objects without its own design).
 * That design is a recorded amendment (D38): an amended step is compared against its amendment with the greatest
 * amended_by, every other step against its receipt; an amendment made by a step that is not applied is refused.
 */
async function assertPostconditions(client:PoolClient,applied:readonly ChainStep[],receipts:readonly Receipt[],amendments:readonly Amendment[]):Promise<void>{
 const names=new Set(applied.map(({name})=>name));
 for(const row of amendments)if(!names.has(row.amended_by))return fail(`AMENDMENT_BINDING_DRIFT ${row.amended_by}`);
 for(const [index,step] of applied.entries()){
  const latest=amendments.filter(({source_name})=>source_name===step.name).reduce<Amendment|undefined>((found,row)=>found===undefined||row.amended_by>found.amended_by?row:found,undefined);
  const expected=latest===undefined?receipts[index]?.postcondition_evidence_digest:latest.postcondition_evidence_digest;
  if(expected!==await step.postconditionEvidence(client))return fail(`POSTCONDITION_DRIFT ${step.name}`);
 }
}

/**
 * Runs in migrate()'s prologue transaction, after applyForward110: 0108 and 0110 are applied and the effective
 * verifier has passed. It creates the private receipt table on first use, checks its ACL, binds every applied step to
 * its receipt, and runs every applied step's own checks and postcondition. Applied steps are replayed only by their
 * receipts; their SQL never runs twice. Returns the applied prefix of the chain (side-by-side spec 2026-10-21 §5). It
 * also creates the private declaration table on first use and checks its ACL. `extra` names the applied steps a newer
 * release added (splitLedger, "database ahead"): their receipts are left to the acceptance check (migration-ahead.ts),
 * and every other receipt binds to this code's applied prefix exactly.
 */
export async function replayForwardChain(client:PoolClient,plan:MigrationPlan,applied:ReadonlySet<string>,extra:readonly string[]=[]):Promise<readonly ChainStep[]>{
 const done=appliedForwardSteps(plan,applied);
 if(plan.forwardChain.length===0)return done;
 // applyForward110 has just replayed or applied 0110 (after 0108) in this transaction; its ledger row is the chain's base.
 const base=(await client.query<{present:boolean}>('SELECT EXISTS(SELECT 1 FROM public.debateai_schema_migration WHERE name=$1) AND EXISTS(SELECT 1 FROM public.debateai_schema_migration WHERE name=$2) present',[plan.forward108.name,plan.forward110.name])).rows[0];
 if(base?.present!==true)return fail('BASE_STATE');
 const owner=await executor(client);
 const exists=(await client.query<{present:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step') IS NOT NULL present")).rows[0]?.present===true;
 if(done.length>0&&!exists)return fail('RECEIPT_MISSING');
 if(!exists){
  await client.query(`CREATE TABLE public.debateai_schema_migration_step(
   source_name text PRIMARY KEY CONSTRAINT fwdstep_source_check CHECK(source_name ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$'),
   base_recipe_sha256 text NOT NULL CONSTRAINT fwdstep_base_sha_check CHECK(base_recipe_sha256 ~ '^[0-9a-f]{64}$'),
   previous_manifest_sha256 text NOT NULL CONSTRAINT fwdstep_previous_sha_check CHECK(previous_manifest_sha256 ~ '^[0-9a-f]{64}$'),
   forward_manifest_sha256 text NOT NULL CONSTRAINT fwdstep_manifest_sha_check CHECK(forward_manifest_sha256 ~ '^[0-9a-f]{64}$'),
   source_sha256 text NOT NULL CONSTRAINT fwdstep_source_sha_check CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
   verifier_sha256 text NOT NULL CONSTRAINT fwdstep_verifier_sha_check CHECK(verifier_sha256 ~ '^[0-9a-f]{64}$'),
   precondition_evidence_digest text NOT NULL CONSTRAINT fwdstep_pre_sha_check CHECK(precondition_evidence_digest ~ '^[0-9a-f]{64}$'),
   postcondition_evidence_digest text NOT NULL CONSTRAINT fwdstep_post_sha_check CHECK(postcondition_evidence_digest ~ '^[0-9a-f]{64}$'),
   executed_at timestamptz NOT NULL
  )`);
  await client.query('REVOKE ALL ON public.debateai_schema_migration_step FROM PUBLIC');
 }
 await assertReceiptAcl(client,owner);
 // Side-by-side §5: the declaration table, created on first use (a database migrated before it has no row to carry:
 // steps up to 0122 declare nothing).
 if((await client.query<{present:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step_n1') IS NOT NULL present")).rows[0]?.present!==true){
  await client.query(`CREATE TABLE public.debateai_schema_migration_step_n1(
   source_name text PRIMARY KEY CONSTRAINT fwdstep_source_check CHECK(source_name ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$'),
   n1_expand boolean NOT NULL,
   keeps_verifier boolean NOT NULL,
   outside_transaction boolean NOT NULL,
   chain_head_manifest_sha256 text NOT NULL CONSTRAINT fwdstep_head_sha_check CHECK(chain_head_manifest_sha256 ~ '^[0-9a-f]{64}$'),
   recorded_at timestamptz NOT NULL
  )`);
  await client.query('REVOKE ALL ON public.debateai_schema_migration_step_n1 FROM PUBLIC');
 }
 await assertDeclarationAcl(client,owner);
 // Row-level security 0124 (D38): the amendment table, created on first use (no step before 0124 amends anything).
 if((await client.query<{present:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step_amendment') IS NOT NULL present")).rows[0]?.present!==true){
  await client.query(`CREATE TABLE public.debateai_schema_migration_step_amendment(
   source_name text NOT NULL CONSTRAINT fwdamend_source_check CHECK(source_name ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$'),
   amended_by text NOT NULL CONSTRAINT fwdamend_amended_by_check CHECK(amended_by ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$'),
   amendment jsonb NOT NULL,
   postcondition_evidence_digest text NOT NULL CONSTRAINT fwdamend_post_sha_check CHECK(postcondition_evidence_digest ~ '^[0-9a-f]{64}$'),
   recorded_at timestamptz NOT NULL,
   PRIMARY KEY(source_name,amended_by)
  )`);
  await client.query('REVOKE ALL ON public.debateai_schema_migration_step_amendment FROM PUBLIC');
 }
 await assertAmendmentAcl(client,owner);
 const ahead=new Set(extra);
 const receipts=(await readReceipts(client)).filter(receipt=>!ahead.has(receipt.source_name));
 if(receipts.length!==done.length)return fail('RECEIPT_BINDING_DRIFT');
 for(const [index,step] of done.entries()){
  const receipt=receipts[index];
  if(receipt?.source_name!==step.name||receipt.base_recipe_sha256!==plan.recipeSha256||receipt.previous_manifest_sha256!==step.previousManifestSha256
   ||receipt.forward_manifest_sha256!==step.manifestSha256||receipt.source_sha256!==step.sourceSha256||receipt.verifier_sha256!==step.verifierSha256
   ||receipt.precondition_evidence_digest!==preconditionDigest(plan,step,owner))return fail(`RECEIPT_BINDING_DRIFT ${step.name}`);
 }
 // Every applied step's own checks run on every replay, whichever step is last.
 for(const step of done)if(step.replayVerifierSql!==undefined)await client.query(step.replayVerifierSql);
 await assertPostconditions(client,done,receipts,await readAmendments(client));
 return done;
}

/** The steps after the replayed prefix `done`, in chain order. */
export function pendingForwardSteps(plan:Pick<MigrationPlan,'forwardChain'>,done:readonly ChainStep[]):readonly ChainStep[]{
 if(done.some((step,index)=>step!==plan.forwardChain[index]))return fail('ORDER');
 return plan.forwardChain.slice(done.length);
}

/**
 * Applies ONE pending step inside the caller's transaction (migrate()'s step transaction, side-by-side spec §5): its
 * SQL (or, for an outside-transaction step, the check that runOutsideTransactionStep left a valid index), its
 * superseding verifier and its postcondition; then its ledger row, its receipt and (after 0122) its declaration row;
 * then every applied step's own checks and postcondition with this step included, and both tables' ACL, so a step that
 * breaks an earlier step's rules is rolled back before its COMMIT instead of caught on the next migrate().
 */
export async function applyForwardStep(client:PoolClient,plan:MigrationPlan,step:ChainStep,done:readonly ChainStep[]):Promise<void>{
 if(done.some((entry,index)=>entry!==plan.forwardChain[index])||plan.forwardChain[done.length]!==step)return fail('ORDER');
 const owner=await executor(client);
 // replayForwardChain created the receipt table in the prologue, before any step.
 if((await client.query<{present:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step') IS NOT NULL present")).rows[0]?.present!==true)return fail('RECEIPT_MISSING');
 if((await client.query<{present:boolean}>("SELECT to_regclass('public.debateai_schema_migration_step_n1') IS NOT NULL present")).rows[0]?.present!==true)return fail('DECLARATION_MISSING');
 if(step.n1.outsideTransaction)await assertConcurrentIndexValid(client,step);
 else await client.query(step.sql);
 await client.query(step.verifierSql);
 // D38: each earlier step this one amends by design is recorded with its digest re-measured now, after this step's SQL.
 for(const amendment of step.amendsPostconditionsOf??[]){
  const amended=done.find(({name})=>name===amendment.step);
  if(amended===undefined)return fail('AMENDMENT_ORDER');
  await client.query('INSERT INTO public.debateai_schema_migration_step_amendment(source_name,amended_by,amendment,postcondition_evidence_digest,recorded_at) VALUES($1,$2,$3::jsonb,$4,statement_timestamp())',
   [amended.name,step.name,JSON.stringify(amendment),await amended.postconditionEvidence(client)]);
 }
 const post=await step.postconditionEvidence(client);
 await client.query('INSERT INTO public.debateai_schema_migration(name,applied_at) VALUES($1,statement_timestamp())',[step.name]);
 await client.query(`INSERT INTO public.debateai_schema_migration_step(source_name,base_recipe_sha256,previous_manifest_sha256,forward_manifest_sha256,source_sha256,verifier_sha256,precondition_evidence_digest,postcondition_evidence_digest,executed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp())`,
  [step.name,plan.recipeSha256,step.previousManifestSha256,step.manifestSha256,step.sourceSha256,step.verifierSha256,preconditionDigest(plan,step,owner),post]);
 // Side-by-side §5: the step's n1 header and this code's chain head, so an older release can tell expand steps of ONE
 // newer release from anything else. 0122 and earlier predate the header and record nothing.
 if(step.name>N1_GRANDFATHERED_THROUGH){
  await client.query('INSERT INTO public.debateai_schema_migration_step_n1(source_name,n1_expand,keeps_verifier,outside_transaction,chain_head_manifest_sha256,recorded_at) VALUES($1,$2,$3,$4,$5,statement_timestamp())',
   [step.name,step.n1.expand,step.n1.keepsVerifier,step.n1.outsideTransaction,plan.forwardChain.at(-1)!.manifestSha256]);
 }
 // This step must keep every earlier step's rules too: all applied steps' own checks, this one's included, before COMMIT.
 const applied=[...done,step];
 for(const entry of applied)if(entry.replayVerifierSql!==undefined)await client.query(entry.replayVerifierSql);
 const receipts=await readReceipts(client);
 if(receipts.length!==applied.length||receipts.some((receipt,index)=>receipt.source_name!==applied[index]?.name))return fail(`RECEIPT_BINDING_DRIFT ${step.name}`);
 await assertPostconditions(client,applied,receipts,await readAmendments(client));
 await assertReceiptAcl(client,owner);
 await assertDeclarationAcl(client,owner);
 await assertAmendmentAcl(client,owner);
}

const PLAIN_NAME=/^[a-z_][a-z0-9_]*$/;
/** The index an outside-transaction step builds and its table; their names are plain, as parseN1Header admits them. */
const concurrentIndexOf=(step:ChainStep):Readonly<{schema:string;table:string;name:string}>=>{
 const index=step.n1.concurrentIndex;
 if(!step.n1.outsideTransaction||index===null||!PLAIN_NAME.test(index.schema)||!PLAIN_NAME.test(index.table)||!PLAIN_NAME.test(index.name)){
  throw migrationRefusal('MIGRATION_FORWARD_CHAIN_OUTSIDE_TRANSACTION_UNDECLARED',step.name);
 }
 return index;
};

/** A valid index of that name ON the step's own table (A6 review: a same-named index elsewhere is not the step's). */
async function assertConcurrentIndexValid(client:PoolClient,step:ChainStep):Promise<void>{
 const index=concurrentIndexOf(step);
 const row=(await client.query<{valid:boolean}>('SELECT indisvalid valid FROM pg_index WHERE indexrelid=to_regclass($1) AND indrelid=to_regclass($2)',
  [`${index.schema}.${index.name}`,`${index.schema}.${index.table}`])).rows[0];
 if(row?.valid!==true)throw migrationRefusal('MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID',step.name);
}

/**
 * The one statement of an outside-transaction step (n1 `outside-transaction`: a concurrent index build, which cannot
 * run inside a transaction), on the migration session with the same 2 s lock wait. An INVALID index of that name on
 * the step's table, left by a build that was interrupted or timed out, is dropped concurrently first, so the build
 * starts clean (IF NOT EXISTS would keep the invalid one). migrate() then records the step in a normal step
 * transaction, which refuses unless that index is valid and on that table. The caller retries a lock wait that ran out
 * (withMigrationLockRetry).
 */
export async function runOutsideTransactionStep(client:PoolClient,step:ChainStep):Promise<void>{
 const index=concurrentIndexOf(step);
 const qualified=`${index.schema}.${index.name}`;
 await client.query("SET lock_timeout = '2s'");
 try{
  const invalid=(await client.query<{invalid:boolean}>('SELECT EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass($1) AND indrelid=to_regclass($2) AND NOT indisvalid) invalid',
   [qualified,`${index.schema}.${index.table}`])).rows[0]?.invalid===true;
  if(invalid)await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${qualified}`);
  await client.query(step.sql);
 }finally{
  await client.query('RESET lock_timeout');
 }
}
