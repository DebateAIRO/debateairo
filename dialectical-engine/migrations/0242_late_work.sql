-- 0242 · Late, not lost (migrations/lineage/README.md "Late, not lost (0242)").
--
-- Plain words. A debate ends with its story (the readable account of the debate); an investigation ends with its report, and a
-- public debate with its public report. Each is written by one AI and checked by another, and when those fail other makers' AIs
-- are asked in their place. Until this step, when every one of them failed, a story was stored FAILED and could never be written
-- again, and a report version was stored FAILED at once. Now a failure on our side is not final. The item is kept here as late:
-- the runner tries it again by itself, spaced like a dig's steps (5 minutes, then twice as long each time, at most 2 hours apart),
-- for one day from its first failure, each try continuing where the last stopped (the calls already answered are read back from
-- the record, never bought again). The same failure twice at the same step (every AI's draft refused for the same reason) will not
-- heal by itself: the tries stop at once. After the day, or that early stop, one email goes to the team's support address, with ids
-- and codes only. A story then stays late until the Owner, or a member the Owner allowed to read AI work, presses "Try again" on the
-- team page, which starts one more day of the same tries (and one more email if that day fails too), unless its money was used up; a
-- report is stored FAILED as before, and the person may write it again.
--
-- The stored final state is the truth. A late item reads as over the moment its story row (serve.answer_story) or its report
-- (identity.investigation_report, identity.public_report) is stored, in that same write, whatever this table's own row still
-- says; the row's own end is bookkeeping that follows. So no late item can be over without the final state the page knows, and no
-- stored final state can still read as late.
--
-- What ends an item, and what pauses it:
--   the debate erased                  its rows go in the erasure's own transaction; a take that comes first ends it (nothing to store);
--   the account deleted                its rows go with the account (the cascade);
--   the account not active, or a       paused: no try and nothing counted until the account is active and not closing again (a
--   closing of the account asked for   cancelled closing resumes it); its day goes on meanwhile;
--   the debate in other hands          the runner stores the ordinary FAILED state, then ends the item;
--   the investigation reopened         (a report) the person digs on, the closing will not be written: the item ends.
-- There is no way for a person to stop a debate that has ended; reopening its investigation is the one step of theirs that makes a
-- late report moot.
--
-- What is kept, one row per late item:
--   identity.late_work   the item (a STORY by its answer id; a REPORT or a PUBLIC_REPORT by its report id), the run whose calls it
--                        makes and its account, which closing a report is, when it first failed, its round (1, and one more for each
--                        press), how many tries failed in all and in this round, the last failure's code and the step it stopped
--                        at, when the next try may start, its state (RETRYING, GIVEN_UP, FINISHED or ENDED) and why it gave up or
--                        ended, the last press (when, the staff operation, who), and the team's email for the round that gave up
--                        (queued, claimed or sent). For a story only, the story's own material as the debate handed it over, sealed
--                        under the debate's key (carrier identity.late_work, bound to the item id), so a later try in another process
--                        writes the same story from the same words. Ids, codes and times otherwise: no question, answer or report text.
--
-- The runner (the cross-account marker, debateai_rls_all_accounts, as 0171 gave it the closings and the rewrites):
--   identity.open_late_work(...)                 the first failure of an item: OPENED, ALREADY (late now), CLOSED (it was late
--                                                and is over: the caller stores as before) or NOT_LIVE.
--   identity.read_late_stories_due(limit)        the late stories whose next try may start, and those given up 30 days ago.
--   identity.read_late_reports_due(kind, limit)  the late reports whose next try may start, and those given up but not yet stored.
--   identity.read_unreported_closings_v2(limit), identity.read_public_reports_unwritten_v2(limit)
--                                                0136's and 0147's lists less the late items, which never take their places.
--   identity.take_late_work_try(kind, item)      before a try calls any AI (below).
--   identity.wait_late_work_try(kind, item)      the gates had no room for a try: it waits, and nothing is counted.
--   identity.record_late_work_failure(...)       a try that failed: RETRYING, or GIVEN_UP (its day is over, the same failure at the
--                                                same step as the try before, or a money stop): the round's email is queued.
--   identity.end_late_work(kind, item, outcome, reason)  FINISHED or ENDED; the sealed material goes.
--   identity.retire_late_work(limit)             30 days on: ended rows go, a given-up report's row ends, as does one written again.
-- The person's page (debateai_billing_runtime, the API's request login inside the owner's own request):
--   identity.read_own_late_work(owner, run)      the debate's items still late: kind, item, state; null for anyone else.
--   identity.read_own_late_public_reports(owner, publication)  their own reports on a public page still late.
-- The admission estimate (the cross-account marker, X21):
--   identity.run_story_is_late(run)              whether the debate's story is late: the estimate holds none of it (below).
-- The team (debateai_billing_runtime, through the staff doors):
--   staff.read_late_work(...)                    the Owner, or a member the Owner gave "may read AI work" (0235) while the server
--                                                offers the reading: every item late now and those of the last 1 to 30 days.
--   staff.press_late_work(...)                   "Try again": the Owner, or a member the Owner gave "may read AI work" while the
--                                                server offers the reading (the list's own rule): a given-up story starts one more
--                                                day of tries at once; a press while one is queued or running does nothing twice.
--                                                Its audit row is 0085's change (GRANT) by the staff member who pressed, reason
--                                                SECURITY_RESPONSE, reference "late-work:<item>", with the independent alert.
--   staff.read_site_share(...)                   the Owner alone: what the site took over on a debate's runs for late repeats (the
--                                                calls a later try bought again at a step an earlier one had paid for).
-- The email (the API's system login outside any request, the cross-account marker):
--   identity.claim_late_work_mail(limit), identity.complete_late_work_mail(kind, item, claim, sent): each claim counts as a try,
--   so a send that crashed before it was marked is sent again at most twice more; at most 20 claims a UTC day.
-- The erasure (debateai_erasure_runtime):
--   identity.forget_erased_debate_late_work(run)  an erased debate's items, in the erasure's own transaction.
--
-- Deleting. The account's rows go with it (the cascade); an erased debate's rows in the erasure's own transaction. A story's
-- material goes when the story is written, when the item ends, and 30 days after it was given up (a later "Try again" then answers
-- that it is gone). Rows that ended keep ids and codes only and go 30 days later. Not in the person's export: a row is a pending
-- state the debate's page shows, and the only content it holds is a sealed working copy of the debate's own material, which the
-- export already carries as the debate.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and thirty-three new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger or grant changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier
-- migration defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own table, and core.install_truncate_guard (idempotent,
-- 0056).

-- 1. The late items -------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.late_work (
  kind text NOT NULL CONSTRAINT late_work_kind_check CHECK (kind IN ('STORY','REPORT','PUBLIC_REPORT')),
  -- A story's answer id; a report's id (0136's, or a public report's 0147 id).
  item_id uuid NOT NULL,
  -- The run whose calls the item makes: the debate's for a story, the investigation's root for a report, the carrier for a public one.
  run_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  answer_version integer CONSTRAINT late_work_answer_version_check CHECK (answer_version IS NULL OR answer_version >= 1),
  -- A report's closing (0133): its investigation and version. A public report's investigation is its own report id.
  investigation_id uuid,
  report_version integer CONSTRAINT late_work_report_version_check CHECK (report_version IS NULL OR report_version >= 1),
  first_failed_at timestamptz NOT NULL,
  round smallint NOT NULL DEFAULT 1 CONSTRAINT late_work_round_check CHECK (round BETWEEN 1 AND 20),
  round_started_at timestamptz NOT NULL,
  tries integer NOT NULL CONSTRAINT late_work_tries_check CHECK (tries BETWEEN 1 AND 1000),
  round_tries integer NOT NULL CONSTRAINT late_work_round_tries_check CHECK (round_tries BETWEEN 0 AND 100),
  last_tried_at timestamptz NOT NULL,
  -- Codes only: a failure code is never model text, and its step is the runner's short name for where the try stopped.
  last_failure_code text NOT NULL CONSTRAINT late_work_failure_code_check CHECK (last_failure_code ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  last_failure_step text NOT NULL CONSTRAINT late_work_failure_step_check CHECK (last_failure_step ~ '^[a-z0-9][a-z0-9:._-]{0,63}$'),
  -- The subject the first write's calls name (a story's work item, a report's `investigation-report:<id>`); each later try's is
  -- `<base_subject>:try-<n>`. When a try was last taken, and the take time up to which the site has been handed its share of the item's
  -- calls (the last_taken_at the handover read before it began, never the time it ended): a try taken after that owes one, which the
  -- runner's sweep makes once no try runs.
  base_subject text NOT NULL CONSTRAINT late_work_base_subject_check CHECK (pg_catalog.length(base_subject) BETWEEN 1 AND 200),
  last_taken_at timestamptz,
  site_settled_at timestamptz,
  -- Since when its account has not held (not active, or closing): after 30 days paused the item ends with its ordinary final state.
  paused_since timestamptz,
  -- When the API last found room for the next try of a late story (the same check a Start gets, against every hold): a try is taken
  -- only on a grant at most two minutes old, and the grant holds that room from when it is given.
  room_granted_at timestamptz,
  -- When the runner last came to take the story's try and found no fresh grant: the API grants only a story the runner asked for
  -- within a grant's life, so no room is held for a runner that is down, paused or busy.
  room_asked_at timestamptz,
  next_try_at timestamptz NOT NULL,
  state text NOT NULL CONSTRAINT late_work_state_check CHECK (state IN ('RETRYING','GIVEN_UP','FINISHED','ENDED')),
  state_at timestamptz NOT NULL,
  -- Why the tries stopped: the day was over, the same failure came twice at the same step, or no later try could help (money).
  given_up_reason text CONSTRAINT late_work_given_up_reason_check CHECK (given_up_reason IS NULL OR given_up_reason IN ('DAY','REPEATED','FINAL')),
  -- Why it ended: written, stored as FAILED, the debate erased, the investigation reopened, its material gone or unreadable,
  -- or written again by its person.
  end_reason text CONSTRAINT late_work_end_reason_check CHECK (end_reason IS NULL
    OR end_reason IN ('WRITTEN','FAILED_STORED','GONE','REOPENED','EXPIRED','UNREADABLE','WRITTEN_AGAIN')),
  pressed_at timestamptz,
  press_operation_id uuid,
  press_staff_id uuid,
  -- The team's email, one per round that gave up: its round, its state, its claim and how many claims it took.
  mail_round smallint CONSTRAINT late_work_mail_round_check CHECK (mail_round IS NULL OR mail_round BETWEEN 1 AND 20),
  mail_state text CONSTRAINT late_work_mail_state_check CHECK (mail_state IS NULL OR mail_state IN ('QUEUED','SENT','FAILED')),
  mail_claim uuid,
  mail_claimed_until timestamptz,
  mail_claimed_at timestamptz,
  -- The UTC day of this row's claims and how many it had that day: the day's twenty count claims, not rows.
  mail_claim_day date,
  mail_claims_that_day smallint NOT NULL DEFAULT 0 CONSTRAINT late_work_mail_claims_check CHECK (mail_claims_that_day BETWEEN 0 AND 3),
  mail_tries smallint NOT NULL DEFAULT 0 CONSTRAINT late_work_mail_tries_check CHECK (mail_tries BETWEEN 0 AND 3),
  -- A story's material, sealed under the run's key and bound to the item id (the carrier identity.late_work).
  content_ciphertext jsonb CONSTRAINT late_work_content_size CHECK (content_ciphertext IS NULL OR octet_length(content_ciphertext::text) <= 4194304),
  content_attestation bytea,
  CONSTRAINT late_work_pkey PRIMARY KEY (kind, item_id),
  CONSTRAINT late_work_shape CHECK ((kind = 'STORY') = (answer_version IS NOT NULL)
    AND (kind = 'STORY') = (investigation_id IS NULL) AND (kind = 'STORY') = (report_version IS NULL)
    AND (kind = 'STORY' OR content_ciphertext IS NULL)
    AND (content_ciphertext IS NULL) = (content_attestation IS NULL)
    AND (state IN ('RETRYING','GIVEN_UP') OR content_ciphertext IS NULL)
    AND (state <> 'GIVEN_UP' OR given_up_reason IS NOT NULL)
    AND ((state IN ('FINISHED','ENDED')) = (end_reason IS NOT NULL))
    AND (pressed_at IS NULL) = (press_operation_id IS NULL) AND (pressed_at IS NULL) = (press_staff_id IS NULL)
    AND (round = 1 OR pressed_at IS NOT NULL)
    AND (mail_state IS NULL) = (mail_round IS NULL)
    AND (mail_claim IS NULL) = (mail_claimed_until IS NULL))
);
-- The runner's queues, the account's cascade, the erasure's read, the mail, the handovers owed and one row per staff operation.
CREATE INDEX IF NOT EXISTS late_work_due ON identity.late_work (next_try_at, item_id) WHERE state = 'RETRYING';
CREATE INDEX IF NOT EXISTS late_work_given_up ON identity.late_work (state_at, item_id) WHERE state = 'GIVEN_UP';
CREATE INDEX IF NOT EXISTS late_work_ended ON identity.late_work (state_at) WHERE state IN ('FINISHED','ENDED');
CREATE INDEX IF NOT EXISTS late_work_owner ON identity.late_work (owner_ref);
CREATE INDEX IF NOT EXISTS late_work_run ON identity.late_work (run_id);
CREATE INDEX IF NOT EXISTS late_work_closing ON identity.late_work (investigation_id, report_version) WHERE investigation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS late_work_mail ON identity.late_work (item_id) WHERE mail_state = 'QUEUED';
CREATE INDEX IF NOT EXISTS late_work_site_owed ON identity.late_work (last_taken_at, item_id)
  WHERE last_taken_at IS NOT NULL AND (site_settled_at IS NULL OR site_settled_at < last_taken_at);
CREATE UNIQUE INDEX IF NOT EXISTS late_work_press_operation ON identity.late_work (press_operation_id) WHERE press_operation_id IS NOT NULL;
SELECT core.install_truncate_guard('identity.late_work');

-- 2. The guards -----------------------------------------------------------------------------------------------------------
-- A story's material: 0132's three content checks (the run uses content encryption, its private content is live, the envelope
-- carries the runner's attestation under the run's secret, bound to the item id), applied when a row is written with one. A row
-- with none (a report, or a story whose material went) carries no attestation either.
CREATE OR REPLACE FUNCTION identity.enforce_late_work_content() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_secret bytea;
  v_expected bytea;
BEGIN
  IF NEW.content_ciphertext IS NULL THEN
    IF NEW.content_attestation IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_STATE_INVALID'; END IF;
    RETURN NEW;
  END IF;
  IF NOT COALESCE(core.run_uses_content_encryption(NEW.run_id), false) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_ENCRYPTION_REQUIRED';
  END IF;
  IF NOT core.run_private_content_is_live(NEW.run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_CONTENT_ERASED';
  END IF;
  IF NOT core.is_content_envelope(NEW.content_ciphertext)
    OR NEW.content_attestation IS NULL OR pg_catalog.octet_length(NEW.content_attestation) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_REQUIRED';
  END IF;
  SELECT secret.secret INTO v_secret FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = NEW.run_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED'; END IF;
  v_expected := audit_crypto_internal.hmac(
    core.content_envelope_attestation_bytes(NEW.run_id, 'identity.late_work', NEW.item_id::text, 'content_ciphertext', NEW.content_ciphertext),
    v_secret, 'sha256');
  IF audit_crypto_internal.digest(NEW.content_attestation, 'sha256') <> audit_crypto_internal.digest(v_expected, 'sha256') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_INVALID';
  END IF;
  NEW.content_attestation := v_expected;
  RETURN NEW;
END
$$;

-- What a row is never changes (its kind, item, run, account and closing), and its material is written once and may only go.
CREATE OR REPLACE FUNCTION identity.guard_late_work() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.kind <> OLD.kind OR NEW.item_id <> OLD.item_id OR NEW.run_id <> OLD.run_id OR NEW.owner_ref <> OLD.owner_ref
    OR NEW.answer_version IS DISTINCT FROM OLD.answer_version OR NEW.investigation_id IS DISTINCT FROM OLD.investigation_id
    OR NEW.report_version IS DISTINCT FROM OLD.report_version OR NEW.first_failed_at <> OLD.first_failed_at
    OR (NEW.content_ciphertext IS NOT NULL AND NEW.content_ciphertext IS DISTINCT FROM OLD.content_ciphertext)
    OR (NEW.content_attestation IS NOT NULL AND NEW.content_attestation IS DISTINCT FROM OLD.content_attestation) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='LATE_WORK_IDENTITY_FIXED';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS aaa_enforce_late_work_content ON identity.late_work;
CREATE TRIGGER aaa_enforce_late_work_content BEFORE INSERT ON identity.late_work
FOR EACH ROW EXECUTE FUNCTION identity.enforce_late_work_content();
DROP TRIGGER IF EXISTS guard_late_work ON identity.late_work;
CREATE TRIGGER guard_late_work BEFORE UPDATE ON identity.late_work
FOR EACH ROW EXECUTE FUNCTION identity.guard_late_work();

-- Where the item's debate stands, for its account: HOLDS (its latest ownership is this account's, active, and no closing of the
-- account asked for), PAUSED (the account is not active, or a closing of it is asked for and not cancelled), GONE (the debate is
-- erased) or MOVED (it is another account's now). 0131's ownership events, 0132's erasure tombstone.
CREATE OR REPLACE FUNCTION identity.late_work_standing_internal(p_run_id uuid, p_owner_ref uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id) THEN 'GONE'
    WHEN (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id
          ORDER BY event.at_seq DESC LIMIT 1) IS DISTINCT FROM p_owner_ref THEN 'MOVED'
    WHEN NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = p_owner_ref AND identity_user.state = 'active')
      OR EXISTS (SELECT 1 FROM identity."user" AS identity_user
        JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
        WHERE identity_user.owner_ref = p_owner_ref) THEN 'PAUSED'
    ELSE 'HOLDS' END
$$;

-- Whether the item's final state is stored: null (not yet), DONE (written), FAILED (stored as failed) or REOPENED (a report's
-- investigation was reopened before its report: that closing is never written). The stored state is the truth: a late item whose
-- final state is stored reads as over in the same write.
CREATE OR REPLACE FUNCTION identity.late_work_settled_internal(p_kind text, p_item_id uuid, p_answer_version integer,
  p_investigation_id uuid, p_report_version integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE p_kind
    WHEN 'STORY' THEN (SELECT CASE WHEN story.outcome = 'FAILED' THEN 'FAILED' ELSE 'DONE' END FROM serve.answer_story AS story
      WHERE story.answer_id = p_item_id AND story.answer_version = p_answer_version)
    WHEN 'REPORT' THEN COALESCE(
      (SELECT CASE WHEN report.outcome = 'FAILED' THEN 'FAILED' ELSE 'DONE' END FROM identity.investigation_report AS report
        WHERE report.investigation_id = p_investigation_id AND report.report_version = p_report_version),
      (SELECT 'REOPENED' FROM identity.investigation_closing AS closing WHERE closing.investigation_id = p_investigation_id
        AND closing.report_version = p_report_version AND closing.reopened_at IS NOT NULL))
    WHEN 'PUBLIC_REPORT' THEN (SELECT CASE WHEN report.outcome = 'FAILED' THEN 'FAILED' ELSE 'DONE' END FROM identity.public_report AS report
      WHERE report.report_id = p_item_id AND report.outcome IS NOT NULL)
    END
$$;

-- The wait after the n-th failed try of a round: 5 minutes, twice as long each time, at most 2 hours (a dig step's spacing,
-- apps/runner/src/dig-retry.ts DIG_RESULT_RETRY, pinned equal by tests/unit/late-work.test.ts). A round lasts one day.
CREATE OR REPLACE FUNCTION identity.late_work_wait_internal(p_round_tries integer) RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT least(pg_catalog.make_interval(mins => (5 * (2 ^ least(greatest(p_round_tries, 1) - 1, 10)))::integer), interval '2 hours')
$$;

-- Whether a taken try still runs: its two-hour lease is on (nothing recorded since the take) and it was taken in the last 30 minutes or
-- a call of its item (its first subject, or `<base>:try-<n>`) finished in the last 30 minutes since the take. Every call ends within
-- its sealed deadline (at most 15 minutes), so a live try is never silent that long; a try whose runner died stops counting 30
-- minutes after its last call, and the runner's sweep then gives the item back (identity.retire_late_work).
CREATE OR REPLACE FUNCTION identity.late_work_try_running_internal(p_state text, p_run_id uuid, p_base text, p_last_taken_at timestamptz,
  p_next_try_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p_state = 'RETRYING' AND p_last_taken_at IS NOT NULL AND p_next_try_at = p_last_taken_at + interval '2 hours'
    AND p_next_try_at > clock_timestamp()
    AND (p_last_taken_at > clock_timestamp() - interval '30 minutes'
      OR EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = p_run_id AND entry.action_kind = 'MODEL_CALL'
        AND (entry.subject_item_id = p_base OR pg_catalog.left(entry.subject_item_id, pg_catalog.length(p_base) + 5) = p_base || ':try-')
        AND entry.finished_at > GREATEST(p_last_taken_at, clock_timestamp() - interval '30 minutes')))
$$;

-- 3. The runner's functions ----------------------------------------------------------------------------------------------
-- The first failure of an item, at step p_step. OPENED (round 1, one failed try, the next 5 minutes on; an account not active or
-- closing keeps it paused), ALREADY (the item is late now: nothing changes), CLOSED (it was late and is over: the caller stores the
-- failure as before), NOT_LIVE (the debate is erased or has no account: nothing is kept). Refusal 22023 LATE_WORK_INVALID first.
CREATE OR REPLACE FUNCTION identity.open_late_work(p_kind text, p_item_id uuid, p_run_id uuid, p_answer_version integer,
  p_investigation_id uuid, p_report_version integer, p_failure_code text, p_step text, p_base_subject text, p_content jsonb,
  p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_owner uuid;
  v_state text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_run_id IS NULL
    OR p_failure_code IS NULL OR p_failure_code !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_step IS NULL OR p_step !~ '^[a-z0-9][a-z0-9:._-]{0,63}$'
    OR p_base_subject IS NULL OR pg_catalog.length(p_base_subject) NOT BETWEEN 1 AND 200
    OR (p_kind = 'STORY') <> (p_answer_version IS NOT NULL) OR (p_kind = 'STORY') <> (p_investigation_id IS NULL)
    OR (p_kind = 'STORY') <> (p_report_version IS NULL) OR (p_kind = 'STORY') <> (p_content IS NOT NULL)
    OR (p_content IS NULL) <> (p_attestation IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:late-work:' || p_kind || ':' || p_item_id::text, 0));
  SELECT late.state INTO v_state FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id;
  IF FOUND THEN RETURN CASE WHEN v_state IN ('RETRYING','GIVEN_UP') THEN 'ALREADY' ELSE 'CLOSED' END; END IF;
  SELECT event.owner_ref INTO v_owner FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = v_owner)
    OR identity.late_work_standing_internal(p_run_id, v_owner) NOT IN ('HOLDS','PAUSED') THEN
    RETURN 'NOT_LIVE';
  END IF;
  INSERT INTO identity.late_work (kind, item_id, run_id, owner_ref, answer_version, investigation_id, report_version, first_failed_at,
    round, round_started_at, tries, round_tries, last_tried_at, last_failure_code, last_failure_step, base_subject, next_try_at, state,
    state_at, content_ciphertext, content_attestation)
  VALUES (p_kind, p_item_id, p_run_id, v_owner, p_answer_version, p_investigation_id, p_report_version, v_now, 1, v_now, 1, 1, v_now,
    p_failure_code, p_step, p_base_subject, v_now + identity.late_work_wait_internal(1), 'RETRYING', v_now, p_content, p_attestation);
  RETURN 'OPENED';
END
$$;

-- The late stories the runner has to act on, the oldest due first, at most p_limit (1..50): those whose next try may start, and
-- those given up 30 days ago, whose material goes (the ordinary FAILED story is stored first): [{item_id, run_id, answer_version,
-- round, tries, content}], the material as sealed.
CREATE OR REPLACE FUNCTION identity.read_late_stories_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  -- A round the team started by pressing "Try again" goes first, oldest press first; then the rest, oldest due first.
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('item_id', due.item_id, 'run_id', due.run_id,
      'answer_version', due.answer_version, 'round', due.round, 'tries', due.tries, 'content', due.content_ciphertext)
      ORDER BY due.pressed_round_at NULLS LAST, due.due_at, due.item_id)
    FROM (SELECT late.item_id, late.run_id, late.answer_version, late.round, late.tries, late.content_ciphertext,
        CASE WHEN late.state = 'RETRYING' THEN late.next_try_at ELSE late.state_at + interval '30 days' END AS due_at,
        CASE WHEN late.state = 'RETRYING' AND late.pressed_at = late.round_started_at THEN late.pressed_at END AS pressed_round_at
      FROM identity.late_work AS late
      WHERE late.kind = 'STORY' AND ((late.state = 'RETRYING' AND late.next_try_at <= clock_timestamp())
        OR (late.state = 'GIVEN_UP' AND late.state_at <= clock_timestamp() - interval '30 days'))
      ORDER BY pressed_round_at NULLS LAST, due_at, late.item_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- The late reports of one kind the runner has to act on, the oldest due first, at most p_limit (1..50): those whose next try may
-- start, and those given up whose FAILED version is not stored yet. A REPORT: [{item_id, investigation_id, report_version,
-- root_run_id, closed_at}]; a PUBLIC_REPORT: [{item_id, report_id, publication_ref, report_version, carrier_run_id, writer_ref, free,
-- requested_at}], as 0136's and 0147's lists give them.
CREATE OR REPLACE FUNCTION identity.read_late_reports_due(p_kind text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('REPORT','PUBLIC_REPORT') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID';
  END IF;
  IF p_kind = 'REPORT' THEN
    RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('item_id', due.item_id, 'investigation_id', due.investigation_id,
        'report_version', due.report_version, 'root_run_id', due.run_id, 'closed_at', due.closed_at) ORDER BY due.due_at, due.item_id)
      FROM (SELECT late.item_id, late.investigation_id, late.report_version, late.run_id, closing.closed_at,
          CASE WHEN late.state = 'RETRYING' THEN late.next_try_at ELSE late.state_at END AS due_at
        FROM identity.late_work AS late
          JOIN identity.investigation_closing AS closing ON closing.investigation_id = late.investigation_id
            AND closing.report_version = late.report_version
        WHERE late.kind = 'REPORT' AND ((late.state = 'RETRYING' AND late.next_try_at <= clock_timestamp()) OR late.state = 'GIVEN_UP')
          AND identity.late_work_settled_internal(late.kind, late.item_id, late.answer_version, late.investigation_id, late.report_version) IS NULL
        ORDER BY due_at, late.item_id LIMIT p_limit) AS due), '[]'::jsonb);
  END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('item_id', due.item_id, 'report_id', due.report_id,
      'publication_ref', due.publication_ref, 'report_version', due.report_version, 'carrier_run_id', due.carrier_run_id,
      'writer_ref', due.writer_ref, 'free', due.free, 'requested_at', due.requested_at) ORDER BY due.due_at, due.item_id)
    FROM (SELECT late.item_id, report.report_id, report.publication_ref, report.report_version, report.carrier_run_id, report.writer_ref,
        report.free, report.requested_at, CASE WHEN late.state = 'RETRYING' THEN late.next_try_at ELSE late.state_at END AS due_at
      FROM identity.late_work AS late JOIN identity.public_report AS report ON report.report_id = late.item_id
      WHERE late.kind = 'PUBLIC_REPORT' AND ((late.state = 'RETRYING' AND late.next_try_at <= clock_timestamp()) OR late.state = 'GIVEN_UP')
        AND report.outcome IS NULL
      ORDER BY due_at, late.item_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- 0136's closings still waiting for their report, less the late ones (tried from their own due time by read_late_reports_due), so
-- a late report never takes the place of a newer one: the same rule, order, limit (1..100) and shape.
CREATE OR REPLACE FUNCTION identity.read_unreported_closings_v2(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVESTIGATION_REPORT_LIST_INVALID';
  END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('investigation_id', open.investigation_id,
      'report_version', open.report_version, 'root_run_id', open.root_run_id, 'closed_at', open.closed_at)
      ORDER BY open.closed_at, open.investigation_id, open.report_version)
    FROM (
      SELECT closing.investigation_id, closing.report_version, investigation.root_run_id, closing.closed_at
      FROM identity.investigation_closing AS closing
        JOIN identity.investigation AS investigation ON investigation.investigation_id = closing.investigation_id
      WHERE closing.report_ref IS NULL AND closing.reopened_at IS NULL
        AND identity.web_evidence_run_owner(investigation.root_run_id) IS NOT DISTINCT FROM investigation.owner_ref
        AND NOT EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.kind = 'REPORT'
          AND late.investigation_id = closing.investigation_id AND late.report_version = closing.report_version
          AND late.state IN ('RETRYING','GIVEN_UP'))
      ORDER BY closing.closed_at, closing.investigation_id, closing.report_version
      LIMIT p_limit
    ) AS open), '[]'::jsonb);
END
$$;

-- 0147's public reports still to be written, less the late ones, on the same rule, order, limit (1..100) and shape.
CREATE OR REPLACE FUNCTION identity.read_public_reports_unwritten_v2(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_TREE_LIST_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_id', waiting.report_id, 'publication_ref', waiting.publication_ref,
      'report_version', waiting.report_version, 'carrier_run_id', waiting.carrier_run_id, 'writer_ref', waiting.writer_ref, 'free', waiting.free,
      'requested_at', waiting.requested_at) ORDER BY waiting.requested_at, waiting.report_id)
    FROM (SELECT report.* FROM identity.public_report AS report WHERE report.outcome IS NULL
      AND identity.web_evidence_run_owner(report.carrier_run_id) IS NOT NULL
      AND EXISTS (SELECT 1 FROM identity.public_material AS material WHERE material.material_id = report.report_id)
      AND NOT EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.kind = 'PUBLIC_REPORT' AND late.item_id = report.report_id
        AND late.state IN ('RETRYING','GIVEN_UP'))
      ORDER BY report.requested_at, report.report_id LIMIT p_limit) AS waiting), '[]'::jsonb);
END
$$;

-- Before a try calls any AI. {outcome, round, tries, last_failure_code, last_failure_step}. Nothing is counted here.
--   NONE        the item is not late: a first write goes on as before.
--   SETTLED     its final state is stored (written, stored as FAILED, or the investigation reopened): it reads as over, and its own
--               row now says so; nothing to do.
--   ENDED       its debate is erased: nothing can be stored or tried; FINISHED, ENDED as the row already said.
--   PAUSED      its account is not active or is closing: no try, asked again in an hour.
--   END_FAILED  its debate is in other hands: the runner stores the ordinary FAILED state, then ends the item.
--   EXPIRED     a story given up 30 days ago: the runner stores its FAILED story, then ends the item, and its material goes.
--   GIVEN_UP    its day is over (the round's email is queued), or it was given up already: a report is stored FAILED now.
--   NOT_DUE     its next try may not start yet.
--   NO_ROOM     a story with no fresh grant of room from the API: the ask is noted and it waits for one.
--   TAKEN       no other copy takes it for the next two hours unless this try's failure, or a wait, says sooner.
CREATE OR REPLACE FUNCTION identity.take_late_work_try(p_kind text, p_item_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_late identity.late_work%ROWTYPE;
  v_settled text;
  v_standing text;
  v_outcome text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NONE'); END IF;
  v_outcome := v_late.state;
  IF v_late.state IN ('RETRYING','GIVEN_UP') THEN
    v_settled := identity.late_work_settled_internal(v_late.kind, v_late.item_id, v_late.answer_version, v_late.investigation_id, v_late.report_version);
    v_standing := identity.late_work_standing_internal(v_late.run_id, v_late.owner_ref);
    IF v_settled IS NOT NULL AND NOT (v_late.state = 'GIVEN_UP' AND v_late.kind <> 'STORY' AND v_settled = 'FAILED') THEN
      UPDATE identity.late_work SET state = CASE WHEN v_settled = 'DONE' THEN 'FINISHED' ELSE 'ENDED' END, state_at = v_now,
        end_reason = CASE v_settled WHEN 'DONE' THEN 'WRITTEN' WHEN 'REOPENED' THEN 'REOPENED' ELSE 'FAILED_STORED' END,
        content_ciphertext = NULL, content_attestation = NULL
      WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'SETTLED';
    ELSIF v_settled IS NOT NULL THEN
      v_outcome := 'SETTLED';
    ELSIF v_standing = 'GONE' THEN
      UPDATE identity.late_work SET state = 'ENDED', state_at = v_now, end_reason = 'GONE', content_ciphertext = NULL, content_attestation = NULL
      WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'ENDED';
    ELSIF v_late.state = 'GIVEN_UP' THEN
      v_outcome := CASE WHEN v_late.kind = 'STORY' AND v_late.state_at <= v_now - interval '30 days' THEN 'EXPIRED'
        WHEN v_late.kind = 'STORY' THEN 'NOT_DUE' ELSE 'GIVEN_UP' END;
    ELSIF v_late.next_try_at > v_now THEN
      v_outcome := 'NOT_DUE';
    ELSIF v_standing = 'PAUSED' AND v_late.paused_since IS NOT NULL AND v_late.paused_since <= v_now - interval '30 days' THEN
      -- Paused for 30 days: the item ends with its ordinary final state, and its material goes with the end.
      UPDATE identity.late_work SET next_try_at = v_now + interval '5 minutes' WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'END_FAILED';
    ELSIF v_standing = 'PAUSED' THEN
      UPDATE identity.late_work SET next_try_at = v_now + interval '1 hour', paused_since = COALESCE(paused_since, v_now)
      WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'PAUSED';
    ELSIF v_standing = 'MOVED' THEN
      UPDATE identity.late_work SET next_try_at = v_now + interval '5 minutes' WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'END_FAILED';
    ELSIF v_now - v_late.round_started_at >= interval '24 hours' THEN
      UPDATE identity.late_work SET state = 'GIVEN_UP', state_at = v_now, given_up_reason = 'DAY',
        mail_round = v_late.round, mail_state = 'QUEUED', mail_tries = 0, mail_claim = NULL, mail_claimed_until = NULL
      WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'GIVEN_UP';
    ELSIF v_late.kind = 'STORY' AND (v_late.room_granted_at IS NULL OR v_late.room_granted_at < v_now - interval '2 minutes') THEN
      -- No room was found for it lately: the runner's ask is noted (the API grants only what the runner asks for), it waits for the
      -- next grant, and nothing is counted.
      UPDATE identity.late_work SET room_asked_at = v_now WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'NO_ROOM';
    ELSE
      UPDATE identity.late_work SET next_try_at = v_now + interval '2 hours', last_taken_at = v_now, paused_since = NULL,
        room_granted_at = NULL, room_asked_at = NULL
      WHERE kind = p_kind AND item_id = p_item_id;
      v_outcome := 'TAKEN';
    END IF;
  END IF;
  -- last_taken_at: this try's take time when TAKEN, else the last try's; a handover marks up to it (identity.mark_late_work_site_settled).
  RETURN pg_catalog.jsonb_build_object('outcome', v_outcome, 'round', v_late.round, 'tries', v_late.tries,
    'last_failure_code', v_late.last_failure_code, 'last_failure_step', v_late.last_failure_step,
    'last_taken_at', CASE WHEN v_outcome = 'TAKEN' THEN v_now ELSE v_late.last_taken_at END);
END
$$;

-- A try that was taken and did not run (the gates had no room, or it failed before it began): it waits ten minutes, nothing is
-- counted, and its running hold ends now rather than at its two-hour lease. WAITING, or NOT_LATE.
CREATE OR REPLACE FUNCTION identity.wait_late_work_try(p_kind text, p_item_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  UPDATE identity.late_work SET next_try_at = clock_timestamp() + interval '10 minutes'
  WHERE kind = p_kind AND item_id = p_item_id AND state = 'RETRYING';
  RETURN CASE WHEN FOUND THEN 'WAITING' ELSE 'NOT_LATE' END;
END
$$;

-- A try that failed (p_code, a code, at p_step). RETRYING (the next may start after the round's spacing), or GIVEN_UP: when p_final
-- says no later try can help (a money stop), when p_repeat_ends and the code and step are those of the try before (the same failure
-- twice will not heal by itself), or when the next start would fall after the round's day. A give-up queues the round's email.
-- NOT_LATE when the item is not RETRYING (ended or pressed meanwhile).
CREATE OR REPLACE FUNCTION identity.record_late_work_failure(p_kind text, p_item_id uuid, p_code text, p_step text, p_final boolean,
  p_repeat_ends boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_late identity.late_work%ROWTYPE;
  v_next timestamptz;
  v_reason text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_final IS NULL OR p_repeat_ends IS NULL
    OR p_code IS NULL OR p_code !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_step IS NULL OR p_step !~ '^[a-z0-9][a-z0-9:._-]{0,63}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_late.state <> 'RETRYING' THEN RETURN 'NOT_LATE'; END IF;
  v_next := v_now + identity.late_work_wait_internal(v_late.round_tries + 1);
  v_reason := CASE WHEN p_final THEN 'FINAL'
    WHEN p_repeat_ends AND p_code = v_late.last_failure_code AND p_step = v_late.last_failure_step THEN 'REPEATED'
    WHEN v_next - v_late.round_started_at >= interval '24 hours' THEN 'DAY' END;
  IF v_reason IS NOT NULL THEN
    UPDATE identity.late_work SET tries = least(v_late.tries + 1, 1000), round_tries = least(v_late.round_tries + 1, 100),
      last_tried_at = v_now, last_failure_code = p_code, last_failure_step = p_step, state = 'GIVEN_UP', state_at = v_now,
      given_up_reason = v_reason, mail_round = v_late.round, mail_state = 'QUEUED', mail_tries = 0, mail_claim = NULL, mail_claimed_until = NULL
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN 'GIVEN_UP';
  END IF;
  UPDATE identity.late_work SET tries = least(v_late.tries + 1, 1000), round_tries = least(v_late.round_tries + 1, 100),
    last_tried_at = v_now, last_failure_code = p_code, last_failure_step = p_step, next_try_at = v_next
  WHERE kind = p_kind AND item_id = p_item_id;
  RETURN 'RETRYING';
END
$$;

-- The item was written (FINISHED) or is over (ENDED, with why). Its material goes. A FINISHED asked for an item whose stored story
-- or report is FAILED reads ENDED (FAILED_STORED): the stored state decides. RECORDED, or NOT_LATE when it had ended already.
CREATE OR REPLACE FUNCTION identity.end_late_work(p_kind text, p_item_id uuid, p_outcome text, p_reason text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_late identity.late_work%ROWTYPE;
  v_settled text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('FINISHED','ENDED') OR p_reason IS NULL
    OR p_reason NOT IN ('WRITTEN','FAILED_STORED','GONE','REOPENED','EXPIRED','UNREADABLE','WRITTEN_AGAIN')
    OR (p_outcome = 'FINISHED') <> (p_reason = 'WRITTEN') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_late.state NOT IN ('RETRYING','GIVEN_UP') THEN RETURN 'NOT_LATE'; END IF;
  v_settled := identity.late_work_settled_internal(v_late.kind, v_late.item_id, v_late.answer_version, v_late.investigation_id, v_late.report_version);
  UPDATE identity.late_work
  SET state = CASE WHEN p_outcome = 'FINISHED' AND v_settled = 'FAILED' THEN 'ENDED' ELSE p_outcome END,
    end_reason = CASE WHEN p_outcome = 'FINISHED' AND v_settled = 'FAILED' THEN 'FAILED_STORED' ELSE p_reason END,
    state_at = clock_timestamp(), content_ciphertext = NULL, content_attestation = NULL
  WHERE kind = p_kind AND item_id = p_item_id;
  RETURN 'RECORDED';
END
$$;

-- 30 days on, at most p_limit (1..500) rows a call: a row that ended goes (ids and codes only); a given-up report whose FAILED
-- version is stored ends (EXPIRED), and sooner once its person wrote a newer version (WRITTEN_AGAIN). And a try whose runner died
-- (taken, its lease on, no longer running by identity.late_work_try_running_internal) is given back: due now, nothing counted, so it
-- neither holds room nor waits out its two hours. The runner's sweep calls this at its start and every minute. Returns how many changed.
CREATE OR REPLACE FUNCTION identity.retire_late_work(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_gone integer;
  v_ended integer;
  v_released integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  DELETE FROM identity.late_work AS late WHERE (late.kind, late.item_id) IN (SELECT old.kind, old.item_id FROM identity.late_work AS old
    WHERE old.state IN ('FINISHED','ENDED') AND old.state_at <= clock_timestamp() - interval '30 days'
      AND (old.last_taken_at IS NULL OR old.site_settled_at >= old.last_taken_at) ORDER BY old.state_at LIMIT p_limit);
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  UPDATE identity.late_work AS late
  SET state = 'ENDED', state_at = clock_timestamp(),
    end_reason = CASE WHEN late.state_at <= clock_timestamp() - interval '30 days' THEN 'EXPIRED' ELSE 'WRITTEN_AGAIN' END
  WHERE (late.kind, late.item_id) IN (SELECT given.kind, given.item_id FROM identity.late_work AS given
    WHERE given.kind <> 'STORY' AND given.state = 'GIVEN_UP'
      AND identity.late_work_settled_internal(given.kind, given.item_id, given.answer_version, given.investigation_id, given.report_version) = 'FAILED'
      AND (given.state_at <= clock_timestamp() - interval '30 days'
        OR (given.kind = 'REPORT' AND EXISTS (SELECT 1 FROM identity.investigation_closing AS newer
          WHERE newer.investigation_id = given.investigation_id AND newer.report_version > given.report_version)))
    ORDER BY given.state_at LIMIT p_limit);
  GET DIAGNOSTICS v_ended = ROW_COUNT;
  UPDATE identity.late_work AS late SET next_try_at = clock_timestamp()
  WHERE (late.kind, late.item_id) IN (SELECT dead.kind, dead.item_id FROM identity.late_work AS dead
    WHERE dead.state = 'RETRYING' AND dead.last_taken_at IS NOT NULL AND dead.next_try_at = dead.last_taken_at + interval '2 hours'
      AND dead.next_try_at > clock_timestamp()
      AND NOT identity.late_work_try_running_internal(dead.state, dead.run_id, dead.base_subject, dead.last_taken_at, dead.next_try_at)
    ORDER BY dead.last_taken_at LIMIT p_limit);
  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_gone + v_ended + v_released;
END
$$;

-- The items whose share of calls the site is still owed (a try was taken after the last handover) and on which no try runs now, oldest
-- first, at most p_limit (1..50): [{kind, item_id, run_id, base_subject, last_taken_at}]. The runner hands each over (0165's call waiver)
-- and marks it up to the last_taken_at read here.
CREATE OR REPLACE FUNCTION identity.read_late_work_site_owed(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', owed.kind, 'item_id', owed.item_id, 'run_id', owed.run_id,
      'base_subject', owed.base_subject, 'last_taken_at', owed.last_taken_at) ORDER BY owed.last_taken_at, owed.item_id)
    FROM (SELECT late.kind, late.item_id, late.run_id, late.base_subject, late.last_taken_at FROM identity.late_work AS late
      WHERE late.last_taken_at IS NOT NULL AND (late.site_settled_at IS NULL OR late.site_settled_at < late.last_taken_at)
        AND NOT identity.late_work_try_running_internal(late.state, late.run_id, late.base_subject, late.last_taken_at, late.next_try_at)
      ORDER BY late.last_taken_at, late.item_id LIMIT p_limit) AS owed), '[]'::jsonb);
END
$$;

-- The site was handed the item's share of the calls of every try taken up to p_up_to: the last_taken_at the handover read BEFORE it
-- began (a try's own take time after its calls, or the sweep's read), never the time it ended, so a try taken meanwhile stays owed.
-- The mark only moves forward and never past the item's own last take. RECORDED, or NOT_FOUND (no such item, or never taken).
CREATE OR REPLACE FUNCTION identity.mark_late_work_site_settled(p_kind text, p_item_id uuid, p_up_to timestamptz) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_up_to IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  UPDATE identity.late_work SET site_settled_at = GREATEST(site_settled_at, LEAST(p_up_to, last_taken_at))
  WHERE kind = p_kind AND item_id = p_item_id AND last_taken_at IS NOT NULL;
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'NOT_FOUND' END;
END
$$;

-- Whether a try of the debate's late story holds room now (granted in the last two minutes, or taken and still running by
-- identity.late_work_try_running_internal): the estimate holds that try's story like any unfinished work while it runs, and never a
-- late story between its tries nor a try whose runner died.
CREATE OR REPLACE FUNCTION identity.run_story_late_try_running(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.run_id = p_run_id AND late.kind = 'STORY' AND late.state = 'RETRYING'
    AND ((late.room_granted_at IS NOT NULL AND late.room_granted_at > clock_timestamp() - interval '2 minutes')
      OR identity.late_work_try_running_internal(late.state, late.run_id, late.base_subject, late.last_taken_at, late.next_try_at)))
$$;

-- The late stories the API may grant room to now, at most p_limit (1..50): a round the team started by pressing "Try again" first,
-- oldest press first, then the rest, oldest due first; each with what the estimate prices one write of the story by (its run's admitted
-- basis, panel, story size and settings version). Grants follow the runner's own pace: it writes late stories one after another, so
--  - one grant at a time: while a grant is fresh (two minutes) and not taken, or a story's try runs
--    (identity.late_work_try_running_internal), the list is empty: a runner busy writing one is granted nothing more;
--  - only a story the runner asked for (its take found no fresh grant) within a grant's life, so a runner that is down or paused is
--    granted nothing;
--  - once a grant ran out untaken, only an ask made after it ran out: no further grant until the runner shows it is taking again;
--  - never a story whose account does not hold (not active, or closing): nothing is held for a try that would only pause.
CREATE OR REPLACE FUNCTION identity.read_late_work_room_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_ran_out timestamptz;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  IF EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.state = 'RETRYING' AND late.kind = 'STORY'
      AND (late.room_granted_at > v_now - interval '2 minutes'
        OR identity.late_work_try_running_internal(late.state, late.run_id, late.base_subject, late.last_taken_at, late.next_try_at))) THEN
    RETURN '[]'::jsonb;
  END IF;
  -- A take clears its grant, so a grant still on a row ran out untaken; the latest of them ran out at this time.
  SELECT max(late.room_granted_at) + interval '2 minutes' INTO v_ran_out FROM identity.late_work AS late
  WHERE late.state = 'RETRYING' AND late.kind = 'STORY' AND late.room_granted_at IS NOT NULL;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('item_id', due.item_id, 'run_id', due.run_id,
      'envelope_basis', due.envelope_basis, 'discovered_panel', due.discovered_panel, 'composition_budget_tier', due.composition_budget_tier,
      'register_version', due.register_version) ORDER BY due.pressed_round_at NULLS LAST, due.next_try_at, due.item_id)
    FROM (SELECT late.item_id, late.run_id, late.next_try_at, run.envelope_basis, run.discovered_panel, run.composition_budget_tier,
        run.register_version::integer AS register_version,
        CASE WHEN late.pressed_at = late.round_started_at THEN late.pressed_at END AS pressed_round_at
      FROM identity.late_work AS late JOIN core.run AS run ON run.run_id = late.run_id
      WHERE late.state = 'RETRYING' AND late.kind = 'STORY' AND late.next_try_at <= v_now
        AND late.room_asked_at > v_now - interval '2 minutes' AND (v_ran_out IS NULL OR late.room_asked_at > v_ran_out)
        AND identity.late_work_standing_internal(late.run_id, late.owner_ref) = 'HOLDS'
      ORDER BY pressed_round_at NULLS LAST, late.next_try_at, late.item_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- The API found room for the story's next try (under the admission lock, against every hold): GRANTED, its room held from now for two
-- minutes or until the try is taken; NOT_DUE when the story is not on identity.read_late_work_room_due's list now (another grant is
-- fresh or a story's try runs, the runner did not ask, its account does not hold) or another grant is being made this moment.
CREATE OR REPLACE FUNCTION identity.grant_late_work_room(p_kind text, p_item_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_kind <> 'STORY' OR p_item_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID'; END IF;
  -- One grant is made at a time, also where no admission lock is taken (a site with no preview gate); the list is read after it.
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('debateai.late_work.room', 0)) THEN RETURN 'NOT_DUE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(identity.read_late_work_room_due(50)) AS due
      WHERE due->>'item_id' = p_item_id::text) THEN
    RETURN 'NOT_DUE';
  END IF;
  UPDATE identity.late_work SET room_granted_at = clock_timestamp() WHERE kind = p_kind AND item_id = p_item_id AND state = 'RETRYING';
  RETURN CASE WHEN FOUND THEN 'GRANTED' ELSE 'NOT_DUE' END;
END
$$;

-- 4. The person's pages (debateai_billing_runtime, the request login inside the owner's own request) -------------------------
-- The debate's items still late: [{kind, item_id, answer_version, investigation_id, report_version, state}]: a story or report
-- being tried again (RETRYING) whose final state is not stored, a story given up in the last 30 days and not yet written, a report
-- given up in the last 30 days that its person has not written again (GIVEN_UP), a report's for the closings of the investigation
-- the debate is the root of. Null when the connection is not this owner's or the debate is not theirs now (0131's rule).
CREATE OR REPLACE FUNCTION identity.read_own_late_work(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref)
      OR NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN NULL
    ELSE COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', late.kind, 'item_id', late.item_id,
        'answer_version', late.answer_version, 'investigation_id', late.investigation_id, 'report_version', late.report_version,
        'state', late.state) ORDER BY late.kind, late.item_id)
      FROM identity.late_work AS late
      WHERE late.owner_ref = p_owner_ref AND late.run_id = p_run_id AND late.kind IN ('STORY','REPORT')
        AND ((late.state = 'RETRYING'
            AND identity.late_work_settled_internal(late.kind, late.item_id, late.answer_version, late.investigation_id, late.report_version) IS NULL)
          OR (late.state = 'GIVEN_UP' AND late.state_at > clock_timestamp() - interval '30 days'
            AND (late.kind <> 'STORY'
              OR identity.late_work_settled_internal(late.kind, late.item_id, late.answer_version, late.investigation_id, late.report_version) IS NULL)
            AND NOT EXISTS (SELECT 1 FROM identity.investigation_closing AS newer WHERE late.kind = 'REPORT'
              AND newer.investigation_id = late.investigation_id AND newer.report_version > late.report_version)))), '[]'::jsonb) END
$$;

-- The person's own reports on one public page still late: [{report_version, state}] (RETRYING while its version is not written;
-- GIVEN_UP in the 30 days after it was stored FAILED), newest first, at most 20. Their own alone (the report's writer); null when
-- the connection is not this owner's. Public pages read nothing of it.
CREATE OR REPLACE FUNCTION identity.read_own_late_public_reports(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_publication_ref IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN NULL
    ELSE COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_version', own.report_version, 'state', own.state)
        ORDER BY own.report_version DESC)
      FROM (SELECT report.report_version, late.state FROM identity.late_work AS late
          JOIN identity.public_report AS report ON report.report_id = late.item_id
        WHERE late.kind = 'PUBLIC_REPORT' AND report.writer_ref = p_owner_ref AND report.publication_ref = p_publication_ref
          AND ((late.state = 'RETRYING' AND report.outcome IS NULL)
            OR (late.state = 'GIVEN_UP' AND late.state_at > clock_timestamp() - interval '30 days'))
        ORDER BY report.report_version DESC LIMIT 20) AS own), '[]'::jsonb) END
$$;

-- 5. The admission estimate (the cross-account marker, X21) ----------------------------------------------------------------
-- Whether the debate's story is late (tried again, or given up and not yet written): the estimate never holds it among the
-- unfinished debates, so late stories can never fill that bound and refuse anyone's new debate. A late try asks the gates for room
-- when it is taken instead, and each of its calls is reserved by its gate before it is sent.
CREATE OR REPLACE FUNCTION identity.run_story_is_late(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.run_id = p_run_id AND late.kind = 'STORY'
    AND late.state IN ('RETRYING','GIVEN_UP'))
$$;

-- 6. The team's doors (debateai_billing_runtime, as 0196's and 0235's) -------------------------------------------------------
-- The list, behind 0235's door: the Owner always; a member the Owner gave "may read AI work" only while the server offers the
-- reading (p_offered); whoever may read it may press "Try again" (`may_press`). Every item still late and every item whose state changed in the last p_days (1..30) UTC days, newest
-- first, at most 200: ids, codes, counts and times; never the account or the material. A story given up more than 30 days ago (its
-- material going) and one whose material went are no longer listed. Asked before anything is read and again at the end.
CREATE OR REPLACE FUNCTION identity.late_work_list_internal(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INPUT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', listed.kind, 'item_id', listed.item_id,
      'run_id', listed.run_id, 'answer_version', listed.answer_version, 'investigation_id', listed.investigation_id,
      'report_version', listed.report_version, 'first_failed_at', listed.first_failed_at, 'round', listed.round, 'tries', listed.tries,
      'last_tried_at', listed.last_tried_at, 'last_failure_code', listed.last_failure_code, 'last_failure_step', listed.last_failure_step,
      'next_try_at', listed.next_try_at, 'state', listed.state, 'state_at', listed.state_at, 'given_up_reason', listed.given_up_reason,
      'end_reason', listed.end_reason, 'pressed_at', listed.pressed_at, 'pressed_by', listed.press_staff_id, 'mail_state', listed.mail_state)
      ORDER BY listed.state_at DESC, listed.item_id)
    FROM (SELECT late.* FROM identity.late_work AS late
      WHERE NOT (late.state = 'GIVEN_UP' AND late.kind = 'STORY' AND late.state_at <= clock_timestamp() - interval '30 days')
        AND late.end_reason IS DISTINCT FROM 'EXPIRED'
        AND (late.state IN ('RETRYING','GIVEN_UP')
          OR late.state_at >= pg_catalog.date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - pg_catalog.make_interval(days => p_days - 1))
      ORDER BY late.state_at DESC, late.item_id LIMIT 200) AS listed), '[]'::jsonb);
END
$$;

CREATE OR REPLACE FUNCTION staff.read_late_work(p_context jsonb, p_token text, p_days integer, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := pg_catalog.jsonb_build_object('items', identity.late_work_list_internal(p_days), 'may_press', true);
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- "Try again", the press itself: a story that was given up starts one more day of the same tries at once (a new round, at most
-- twenty), under the staff operation that pressed. {outcome, round}: PRESSED; ALREADY (the same operation again, or a try is queued
-- or running now: nothing is done twice); NOT_FOUND; NOT_LIVE (the debate is erased: the item ends); MONEY_USED (it stopped because its
-- money was used up: another try could not make a call); MATERIAL_GONE (given up more
-- than 30 days ago: its material is gone or going); NOT_STUCK (finished, ended, written meanwhile, a report, which was stored FAILED
-- and may be written again by its person, or its rounds are used up).
CREATE OR REPLACE FUNCTION identity.press_late_work_internal(p_kind text, p_item_id uuid, p_operation uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_late identity.late_work%ROWTYPE;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_operation IS NULL OR p_staff IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FOUND', 'round', NULL); END IF;
  IF v_late.press_operation_id = p_operation OR v_late.state = 'RETRYING' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'ALREADY', 'round', v_late.round);
  END IF;
  IF v_late.kind = 'STORY' AND (v_late.end_reason = 'EXPIRED'
      OR (v_late.state = 'GIVEN_UP' AND (v_late.content_ciphertext IS NULL OR v_late.state_at <= v_now - interval '30 days'))) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'MATERIAL_GONE', 'round', v_late.round);
  END IF;
  IF v_late.kind = 'STORY' AND v_late.state = 'GIVEN_UP' AND v_late.given_up_reason = 'FINAL' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'MONEY_USED', 'round', v_late.round);
  END IF;
  IF v_late.kind <> 'STORY' OR v_late.state <> 'GIVEN_UP' OR v_late.round >= 20
    OR identity.late_work_settled_internal(v_late.kind, v_late.item_id, v_late.answer_version, NULL, NULL) IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_STUCK', 'round', v_late.round);
  END IF;
  IF identity.late_work_standing_internal(v_late.run_id, v_late.owner_ref) = 'GONE' THEN
    UPDATE identity.late_work SET state = 'ENDED', state_at = v_now, end_reason = 'GONE', content_ciphertext = NULL, content_attestation = NULL
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_LIVE', 'round', v_late.round);
  END IF;
  UPDATE identity.late_work SET round = v_late.round + 1, round_started_at = v_now, round_tries = 0, next_try_at = v_now,
    state = 'RETRYING', state_at = v_now, given_up_reason = NULL, pressed_at = v_now, press_operation_id = p_operation, press_staff_id = p_staff
  WHERE kind = p_kind AND item_id = p_item_id;
  RETURN pg_catalog.jsonb_build_object('outcome', 'PRESSED', 'round', v_late.round + 1);
END
$$;

-- The door to the press, under the list's own rule: the Owner, or a member the Owner gave "may read AI work" while the server offers the
-- reading (p_offered), asked before anything and again at the end, with the team tools open (the API hands the independent alert). A
-- press that did something has its audit row, 0085's change (GRANT) with the reason SECURITY_RESPONSE and the reference
-- "late-work:<item>", by the staff member who pressed (the actor, never the Owner in a member's place), as 0235's opening of a reply is
-- written down; the row stands before the press is answered. Its new calls are the person's only where the story's first write did not
-- already pay for the step; the rest are the site's.
CREATE OR REPLACE FUNCTION staff.press_late_work(p_context jsonb, p_token text, p_kind text, p_item_id uuid, p_operation uuid,
  p_alert jsonb, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid := (p_context->>'staffId')::uuid; v_user uuid := (p_context->>'userId')::uuid; v_access text; v_pressed jsonb;
BEGIN
 IF p_kind IS NULL OR p_item_id IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION 'LATE_WORK_INVALID'; END IF;
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_pressed := identity.press_late_work_internal(p_kind, p_item_id, p_operation, v_staff);
 IF v_pressed->>'outcome' IN ('PRESSED','NOT_LIVE') THEN
  PERFORM staff.record_mutation(p_operation, 'GRANT', v_staff, v_staff,
   jsonb_build_object('code', 'SECURITY_RESPONSE', 'ticketRef', 'late-work:' || p_item_id::text), v_user, p_alert,
   jsonb_build_array(v_staff, p_kind, p_item_id, p_operation, v_pressed->>'outcome', v_pressed->'round'));
  IF NOT EXISTS (SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id = p_operation AND audit.actor_staff_id = v_staff
    AND audit.ticket_ref = 'late-work:' || p_item_id::text) THEN
   RAISE EXCEPTION 'LATE_WORK_NOT_AUDITED';
  END IF;
 END IF;
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_pressed;
END $$;

-- What the site took over on some runs of one debate for late repeats (the Owner's AI cost and "Every AI call"): the charges of the
-- attempts 0165's call waiver names whose call a later try of a late item made (`<base_subject>:try-<n>`); a Continue's, unanswered calls
-- and a public report's charge to its writer are not here. {site: {charge_micros, charges}}. At most 600 runs a call.
CREATE OR REPLACE FUNCTION identity.late_work_site_share_internal(p_runs uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('site', (SELECT pg_catalog.jsonb_build_object('charge_micros', COALESCE(pg_catalog.sum(spend.charge_micros), 0)::bigint,
      'charges', pg_catalog.count(*))
    FROM ledger.model_spend AS spend JOIN ledger.model_spend_call_waiver AS waived ON waived.attempt_id = spend.attempt_id AND waived.run_id = spend.run_id
    WHERE spend.run_id = ANY (p_runs) AND EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry JOIN identity.late_work AS late ON late.run_id = entry.run_id
      WHERE entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
        AND pg_catalog.left(entry.subject_item_id, pg_catalog.length(late.base_subject) + 5) = late.base_subject || ':try-')))
  WHERE p_runs IS NOT NULL AND pg_catalog.cardinality(p_runs) BETWEEN 1 AND 600
$$;

CREATE OR REPLACE FUNCTION staff.read_site_share(p_context jsonb, p_token text, p_runs uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM 'OWNER' THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 IF p_runs IS NULL OR pg_catalog.cardinality(p_runs) NOT BETWEEN 1 AND 600 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INPUT_INVALID'; END IF;
 v_result := identity.late_work_site_share_internal(p_runs);
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM 'OWNER' THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- 7. The email (the API's system login outside any request, the cross-account marker) -----------------------------------------
-- The rounds whose email is queued, or whose claim lapsed: [{kind, item_id, run_id, answer_version, investigation_id, report_version,
-- round, tries, last_failure_code, last_failure_step, given_up_reason, claim}], each claimed for five minutes. Each claim counts as
-- a try, so a send that crashed before it was marked goes again at most twice more and then reads FAILED; at most 20 claims in a
-- UTC day, so a burst of give-ups cannot flood the team's mailbox. Ids and codes only: no account, no address.
CREATE OR REPLACE FUNCTION identity.claim_late_work_mail(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_day timestamptz := pg_catalog.date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_room integer;
  v_claimed jsonb := '[]'::jsonb;
  v_row identity.late_work%ROWTYPE;
  v_claim uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:late-work:mail', 0));
  UPDATE identity.late_work SET mail_state = 'FAILED', mail_claim = NULL, mail_claimed_until = NULL
  WHERE mail_state = 'QUEUED' AND mail_tries >= 3 AND mail_claimed_until <= v_now;
  v_room := 20 - (SELECT COALESCE(pg_catalog.sum(late.mail_claims_that_day), 0)::integer FROM identity.late_work AS late
    WHERE late.mail_claim_day = (v_day AT TIME ZONE 'UTC')::date);
  IF v_room <= 0 THEN RETURN v_claimed; END IF;
  FOR v_row IN SELECT * FROM identity.late_work AS late
    WHERE late.mail_state = 'QUEUED' AND late.mail_tries < 3 AND (late.mail_claimed_until IS NULL OR late.mail_claimed_until <= v_now)
    ORDER BY late.state_at, late.item_id LIMIT least(p_limit, v_room) FOR UPDATE SKIP LOCKED LOOP
    v_claim := pg_catalog.gen_random_uuid();
    UPDATE identity.late_work SET mail_claim = v_claim, mail_claimed_until = v_now + interval '5 minutes', mail_claimed_at = v_now,
      mail_tries = v_row.mail_tries + 1,
      mail_claims_that_day = CASE WHEN mail_claim_day = (v_day AT TIME ZONE 'UTC')::date THEN least(mail_claims_that_day + 1, 3) ELSE 1 END,
      mail_claim_day = (v_day AT TIME ZONE 'UTC')::date
    WHERE kind = v_row.kind AND item_id = v_row.item_id;
    v_claimed := v_claimed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', v_row.kind, 'item_id', v_row.item_id,
      'run_id', v_row.run_id, 'answer_version', v_row.answer_version, 'investigation_id', v_row.investigation_id,
      'report_version', v_row.report_version, 'round', v_row.mail_round, 'tries', v_row.tries, 'last_failure_code', v_row.last_failure_code,
      'last_failure_step', v_row.last_failure_step, 'given_up_reason', v_row.given_up_reason, 'claim', v_claim));
  END LOOP;
  RETURN v_claimed;
END
$$;

-- The claimed email went out (SENT) or did not (QUEUED again, FAILED once its three claims are used). RECORDED, or NOT_CLAIMED
-- when the claim is no longer this one.
CREATE OR REPLACE FUNCTION identity.complete_late_work_mail(p_kind text, p_item_id uuid, p_claim uuid, p_sent boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_item_id IS NULL OR p_claim IS NULL OR p_sent IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  UPDATE identity.late_work SET mail_claim = NULL, mail_claimed_until = NULL,
    mail_state = CASE WHEN p_sent THEN 'SENT' WHEN mail_tries >= 3 THEN 'FAILED' ELSE 'QUEUED' END
  WHERE kind = p_kind AND item_id = p_item_id AND mail_claim = p_claim AND mail_state = 'QUEUED';
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'NOT_CLAIMED' END;
END
$$;

-- 8. The erasure (debateai_erasure_runtime) -----------------------------------------------------------------------------------
-- An erased debate's items, in the erasure's own transaction (beside 0237's identity.forget_erased_debate_publish_wait). Refuses
-- 55000 LATE_WORK_DEBATE_NOT_ERASED without the tombstone, deleting nothing. Returns how many rows went.
CREATE OR REPLACE FUNCTION identity.forget_erased_debate_late_work(p_run_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='LATE_WORK_DEBATE_NOT_ERASED';
  END IF;
  DELETE FROM identity.late_work AS late WHERE late.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$$;

-- 9. Owners and grants --------------------------------------------------------------------------------------------------------
-- The three doors belong to the staff owner, as 0234's and 0236's do; only the new objects get grants.
ALTER FUNCTION staff.read_late_work(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_site_share(jsonb,text,uuid[]) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON identity.late_work
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.enforce_late_work_content(), identity.guard_late_work(), identity.late_work_standing_internal(uuid,uuid),
  identity.late_work_try_running_internal(text,uuid,text,timestamptz,timestamptz),
  identity.late_work_settled_internal(text,uuid,integer,uuid,integer), identity.late_work_wait_internal(integer),
  identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea), identity.read_late_stories_due(integer),
  identity.read_late_reports_due(text,integer), identity.read_unreported_closings_v2(integer), identity.read_public_reports_unwritten_v2(integer),
  identity.take_late_work_try(text,uuid), identity.wait_late_work_try(text,uuid), identity.record_late_work_failure(text,uuid,text,text,boolean,boolean),
  identity.end_late_work(text,uuid,text,text), identity.retire_late_work(integer), identity.read_own_late_work(uuid,uuid),
  identity.read_own_late_public_reports(uuid,uuid), identity.run_story_is_late(uuid), identity.late_work_list_internal(integer),
  identity.read_late_work_site_owed(integer), identity.mark_late_work_site_settled(text,uuid,timestamptz), identity.run_story_late_try_running(uuid),
  identity.read_late_work_room_due(integer), identity.grant_late_work_room(text,uuid),
  identity.press_late_work_internal(text,uuid,uuid,uuid), identity.claim_late_work_mail(integer), identity.complete_late_work_mail(text,uuid,uuid,boolean), identity.forget_erased_debate_late_work(uuid),
  identity.late_work_site_share_internal(uuid[]), staff.read_late_work(jsonb,text,integer,boolean),
  staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean), staff.read_site_share(jsonb,text,uuid[])
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The runner: the first failure, its queues and the ordinary lists without the late items, each try, a wait, a failure, an end and
-- the retention.
GRANT EXECUTE ON FUNCTION identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_late_stories_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_late_reports_due(text,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_unreported_closings_v2(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_public_reports_unwritten_v2(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.take_late_work_try(text,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.wait_late_work_try(text,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_late_work_failure(text,uuid,text,text,boolean,boolean) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.end_late_work(text,uuid,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.retire_late_work(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_late_work_site_owed(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.mark_late_work_site_settled(text,uuid,timestamptz) TO debateai_rls_all_accounts;
-- The estimate's read (X21) and the email loop, on the same marker outside any request.
GRANT EXECUTE ON FUNCTION identity.run_story_is_late(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.run_story_late_try_running(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_late_work_room_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.grant_late_work_room(text,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_late_work_mail(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.complete_late_work_mail(text,uuid,uuid,boolean) TO debateai_rls_all_accounts;
-- The person's pages, on the API's request login inside the owner's own request.
GRANT EXECUTE ON FUNCTION identity.read_own_late_work(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_late_public_reports(uuid,uuid) TO debateai_billing_runtime;
-- The team's three doors, on the API's billing role; their bodies' own functions to the doors' owner.
GRANT EXECUTE ON FUNCTION staff.read_late_work(jsonb,text,integer,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_site_share(jsonb,text,uuid[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.late_work_list_internal(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.press_late_work_internal(text,uuid,uuid,uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.late_work_site_share_internal(uuid[]) TO debateai_staff_security_owner;
-- The erasure of one debate, beside 0237's identity.forget_erased_debate_publish_wait.
GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_late_work(uuid) TO debateai_erasure_runtime;

-- 10. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed (0237 §8's shape) ------------------------------------------
DO $late_work_contract$
DECLARE
  v_table regclass := pg_catalog.to_regclass('identity.late_work');
  v_name text;
  v_role text;
BEGIN
  IF v_table IS NULL
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'aaa_enforce_late_work_content' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'guard_late_work' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'LATE_WORK_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'LATE_WORK_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.enforce_late_work_content()', 'identity.guard_late_work()', 'identity.late_work_standing_internal(uuid,uuid)',
    'identity.late_work_settled_internal(text,uuid,integer,uuid,integer)', 'identity.late_work_try_running_internal(text,uuid,text,timestamptz,timestamptz)',
    'identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)', 'identity.read_late_stories_due(integer)',
    'identity.read_late_reports_due(text,integer)', 'identity.read_unreported_closings_v2(integer)', 'identity.read_public_reports_unwritten_v2(integer)',
    'identity.take_late_work_try(text,uuid)', 'identity.wait_late_work_try(text,uuid)', 'identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)',
    'identity.end_late_work(text,uuid,text,text)', 'identity.retire_late_work(integer)', 'identity.read_own_late_work(uuid,uuid)',
    'identity.read_own_late_public_reports(uuid,uuid)', 'identity.run_story_is_late(uuid)', 'identity.late_work_list_internal(integer)',
    'identity.read_late_work_site_owed(integer)', 'identity.mark_late_work_site_settled(text,uuid,timestamptz)', 'identity.run_story_late_try_running(uuid)',
    'identity.read_late_work_room_due(integer)', 'identity.grant_late_work_room(text,uuid)', 'identity.press_late_work_internal(text,uuid,uuid,uuid)',
    'identity.claim_late_work_mail(integer)', 'identity.complete_late_work_mail(text,uuid,uuid,boolean)',
    'identity.forget_erased_debate_late_work(uuid)', 'identity.late_work_site_share_internal(uuid[])', 'staff.read_late_work(jsonb,text,integer,boolean)',
    'staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)', 'staff.read_site_share(jsonb,text,uuid[])'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'LATE_WORK_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the marker the runner's and the email's, the API's role the pages and the
    -- team's doors, the erasure login the forget; the guards, the standing, the settled read, the running rule and the wait are the
    -- other functions' own and nobody's to call.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_late_stories_due(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_late_reports_due(text,integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_unreported_closings_v2(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_public_reports_unwritten_v2(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.take_late_work_try(text,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.wait_late_work_try(text,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.end_late_work(text,uuid,text,text)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.retire_late_work(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.claim_late_work_mail(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.complete_late_work_mail(text,uuid,uuid,boolean)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.run_story_is_late(uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_late_work_site_owed(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.mark_late_work_site_settled(text,uuid,timestamptz)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.run_story_late_try_running(uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_late_work_room_due(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.grant_late_work_room(text,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_own_late_work(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'identity.read_own_late_public_reports(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_late_work(jsonb,text,integer,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_site_share(jsonb,text,uuid[])' THEN 'debateai_billing_runtime'
          WHEN 'identity.forget_erased_debate_late_work(uuid)' THEN 'debateai_erasure_runtime'
          ELSE '' END) THEN
        RAISE EXCEPTION 'LATE_WORK_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'identity.late_work_list_internal(integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'identity.press_late_work_internal(text,uuid,uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'identity.late_work_site_share_internal(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'LATE_WORK_CONTRACT door bodies';
  END IF;
END
$late_work_contract$;
