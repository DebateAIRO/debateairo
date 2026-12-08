-- 0242 · Late, not lost (migrations/lineage/README.md "Late, not lost (0242)").
--
-- Plain words. A debate ends with its story (the readable account of the debate); an investigation ends with its report, and a
-- public debate with its public report. Each is written by one AI and checked by another, and when those fail other makers' AIs
-- are asked in their place. Until this step, when every one of them failed, a story was stored FAILED and could never be written
-- again, and a report version was stored FAILED at once. Now a failure on our side is not final. The item is kept here as late:
-- the runner tries it again by itself, spaced like a dig's steps (5 minutes, then twice as long each time, at most 2 hours apart),
-- for one day from its first failure, each try continuing where the last stopped (the calls already answered are read back from
-- the record, never bought again). After a day with no success the tries stop and one email goes to the team's support address,
-- with ids and codes only. A story then stays late until the Owner presses "Try again" on the team page, which starts one more day
-- of the same tries; a report is stored FAILED as before, and the person may write it again.
--
-- What is kept, one row per late item:
--   identity.late_work   the item (a STORY by its answer id; a REPORT or a PUBLIC_REPORT by its report id), the run whose calls it
--                        makes and its account, which closing a report is, when it first failed, its round (1, and one more for each
--                        press), how many tries failed in all and in this round, the last failure's code, when the next try may
--                        start, its state (RETRYING, GIVEN_UP, FINISHED or ENDED), the last press (when, the staff operation, who),
--                        and whether the team's email was queued, claimed or sent. For a story only, the story's own material as
--                        the debate handed it over, sealed under the debate's key (carrier identity.late_work, bound to the item
--                        id), so a later try in another process writes the same story from the same words. It goes when the story
--                        is written or the item ends. Ids, codes and times otherwise: no question, answer or report text.
--
-- The runner (the cross-account marker, debateai_rls_all_accounts, as 0171 gave it the closings and the rewrites):
--   identity.open_late_work(...)                 the first failure of an item: OPENED, ALREADY or NOT_LIVE.
--   identity.read_late_stories_due(limit)        the late stories whose next try may start, oldest first, with their material.
--   identity.take_late_work_try(kind, item)      before a try calls any AI: NONE (not late), TAKEN (the next try may start only
--                                                after this one's two hours, unless it fails sooner), NOT_DUE, GIVEN_UP (its day
--                                                is over: the email is queued), ENDED (the debate is erased or no longer its
--                                                account's, or the account is closing), FINISHED.
--   identity.record_late_work_failure(...)       a try that failed: RETRYING (when the next may start, 5 minutes after the first
--                                                failure of the round and twice as long each time, at most 2 hours), or GIVEN_UP
--                                                when the next would start after the round's day, or when the caller says no
--                                                later try can help (a money stop): the email is queued once per item.
--   identity.end_late_work(kind, item, outcome)  FINISHED (it was written) or ENDED; the sealed material goes.
-- The person's page (debateai_billing_runtime, the API's request login inside the owner's own request):
--   identity.read_own_late_work(owner, run)      the debate's items still late: kind, item, state; null for anyone else.
-- The admission estimate (the cross-account marker, X21):
--   identity.run_story_is_late(run)              whether the debate's story is being tried again now, so its calls stay held.
-- The team (debateai_billing_runtime, through the staff doors):
--   staff.read_late_work(...)                    the Owner, or a member the Owner gave "may read AI work" (0235) while the server
--                                                offers the reading: every item late now and those of the last 1 to 30 days.
--   staff.press_late_work(...)                   "Try again", the Owner only (TEAM_GRANT): a given-up story starts one more day
--                                                of tries at once; a press while one is queued or running does nothing twice.
--                                                Its audit row is 0085's change under TEAM_GRANT (GRANT), reason
--                                                SECURITY_RESPONSE, reference "late-work:<item>", with the independent alert.
-- The email (the API's system login outside any request, the cross-account marker):
--   identity.claim_late_work_mail(limit), identity.complete_late_work_mail(kind, item, claim, sent)
-- The erasure (debateai_erasure_runtime):
--   identity.forget_erased_debate_late_work(run)  an erased debate's items, in the erasure's own transaction.
--
-- Deleting. The account's rows go with it (the cascade). An erased debate's rows go in the erasure's own transaction. Not in the
-- person's export: a row is a pending state the debate's page shows; the only content it holds is a sealed working copy of the
-- debate's own material, which the export already carries as the debate, and which goes as soon as the story is written.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and eighteen new functions, which the release before never reads, writes or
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
  -- Codes only: a failure code is never model text.
  last_failure_code text NOT NULL CONSTRAINT late_work_failure_code_check CHECK (last_failure_code ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  next_try_at timestamptz NOT NULL,
  state text NOT NULL CONSTRAINT late_work_state_check CHECK (state IN ('RETRYING','GIVEN_UP','FINISHED','ENDED')),
  state_at timestamptz NOT NULL,
  pressed_at timestamptz,
  press_operation_id uuid,
  press_staff_id uuid,
  mail_state text CONSTRAINT late_work_mail_state_check CHECK (mail_state IS NULL OR mail_state IN ('QUEUED','SENT','FAILED')),
  mail_claim uuid,
  mail_claimed_until timestamptz,
  mail_tries smallint NOT NULL DEFAULT 0 CONSTRAINT late_work_mail_tries_check CHECK (mail_tries BETWEEN 0 AND 10),
  -- A story's material, sealed under the run's key and bound to the item id (the carrier identity.late_work).
  content_ciphertext jsonb CONSTRAINT late_work_content_size CHECK (content_ciphertext IS NULL OR octet_length(content_ciphertext::text) <= 4194304),
  content_attestation bytea,
  CONSTRAINT late_work_pkey PRIMARY KEY (kind, item_id),
  CONSTRAINT late_work_shape CHECK ((kind = 'STORY') = (answer_version IS NOT NULL)
    AND (kind = 'STORY') = (investigation_id IS NULL) AND (kind = 'STORY') = (report_version IS NULL)
    AND (kind = 'STORY' OR content_ciphertext IS NULL)
    AND (content_ciphertext IS NULL) = (content_attestation IS NULL)
    AND (pressed_at IS NULL) = (press_operation_id IS NULL) AND (pressed_at IS NULL) = (press_staff_id IS NULL)
    AND (round = 1 OR pressed_at IS NOT NULL)
    AND (mail_claim IS NULL) = (mail_claimed_until IS NULL))
);
-- The runner's queue, the account's cascade, the erasure's and the estimate's reads, and one row per staff operation.
CREATE INDEX IF NOT EXISTS late_work_due ON identity.late_work (next_try_at, item_id) WHERE state = 'RETRYING';
CREATE INDEX IF NOT EXISTS late_work_owner ON identity.late_work (owner_ref);
CREATE INDEX IF NOT EXISTS late_work_run ON identity.late_work (run_id);
CREATE INDEX IF NOT EXISTS late_work_mail ON identity.late_work (item_id) WHERE mail_state = 'QUEUED';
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

-- Whether an item may still be tried: its run is still its account's and live (0132's identity.web_evidence_run_owner: the
-- account active, the debate not erased) and no closing of the account was asked for.
CREATE OR REPLACE FUNCTION identity.late_work_holds_internal(p_run_id uuid, p_owner_ref uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT identity.web_evidence_run_owner(p_run_id) IS NOT DISTINCT FROM p_owner_ref
    AND NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user
      JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
      WHERE identity_user.owner_ref = p_owner_ref)
$$;

-- The wait after the n-th failed try of a round: 5 minutes, twice as long each time, at most 2 hours (a dig step's spacing,
-- apps/runner/src/dig-retry.ts DIG_RESULT_RETRY, pinned equal by tests/unit/late-work.test.ts). A round lasts one day.
CREATE OR REPLACE FUNCTION identity.late_work_wait_internal(p_round_tries integer) RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT least(pg_catalog.make_interval(mins => (5 * (2 ^ least(greatest(p_round_tries, 1) - 1, 10)))::integer), interval '2 hours')
$$;

-- 3. The runner's functions ----------------------------------------------------------------------------------------------
-- The first failure of an item. OPENED (round 1, one failed try, the next 5 minutes on), ALREADY (the item is late already:
-- nothing changes), NOT_LIVE (the run is not its account's or not live, or the account is closing: nothing is kept).
-- Refusal 22023 LATE_WORK_INVALID before any read.
CREATE OR REPLACE FUNCTION identity.open_late_work(p_kind text, p_item_id uuid, p_run_id uuid, p_answer_version integer,
  p_investigation_id uuid, p_report_version integer, p_failure_code text, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_owner uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_run_id IS NULL
    OR p_failure_code IS NULL OR p_failure_code !~ '^[A-Z][A-Z0-9_]{0,95}$'
    OR (p_kind = 'STORY') <> (p_answer_version IS NOT NULL) OR (p_kind = 'STORY') <> (p_investigation_id IS NULL)
    OR (p_kind = 'STORY') <> (p_report_version IS NULL) OR (p_kind = 'STORY') <> (p_content IS NOT NULL)
    OR (p_content IS NULL) <> (p_attestation IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:late-work:' || p_kind || ':' || p_item_id::text, 0));
  IF EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id) THEN RETURN 'ALREADY'; END IF;
  v_owner := identity.web_evidence_run_owner(p_run_id);
  IF v_owner IS NULL OR NOT identity.late_work_holds_internal(p_run_id, v_owner) THEN RETURN 'NOT_LIVE'; END IF;
  INSERT INTO identity.late_work (kind, item_id, run_id, owner_ref, answer_version, investigation_id, report_version, first_failed_at,
    round, round_started_at, tries, round_tries, last_tried_at, last_failure_code, next_try_at, state, state_at, content_ciphertext,
    content_attestation)
  VALUES (p_kind, p_item_id, p_run_id, v_owner, p_answer_version, p_investigation_id, p_report_version, v_now, 1, v_now, 1, 1, v_now,
    p_failure_code, v_now + identity.late_work_wait_internal(1), 'RETRYING', v_now, p_content, p_attestation);
  RETURN 'OPENED';
END
$$;

-- The late stories whose next try may start, the oldest due first, at most p_limit (1..50): [{item_id, run_id, answer_version,
-- round, tries, content}], the material as sealed. A row past its day or whose debate no longer holds is listed too: the take
-- that follows ends it.
CREATE OR REPLACE FUNCTION identity.read_late_stories_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('item_id', due.item_id, 'run_id', due.run_id,
      'answer_version', due.answer_version, 'round', due.round, 'tries', due.tries, 'content', due.content_ciphertext)
      ORDER BY due.next_try_at, due.item_id)
    FROM (SELECT late.item_id, late.run_id, late.answer_version, late.round, late.tries, late.content_ciphertext, late.next_try_at
      FROM identity.late_work AS late
      WHERE late.kind = 'STORY' AND late.state = 'RETRYING' AND late.next_try_at <= clock_timestamp()
      ORDER BY late.next_try_at, late.item_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- Before a try calls any AI. {outcome, round, tries, last_failure_code (once it is over)}: NONE (the item is not late: a first write goes on as before), TAKEN (no other
-- copy takes it for the next two hours unless this try's failure says sooner), NOT_DUE, GIVEN_UP (its round's day is over: the
-- email is queued once per item), ENDED (the debate no longer holds: its material goes), FINISHED.
CREATE OR REPLACE FUNCTION identity.take_late_work_try(p_kind text, p_item_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_late identity.late_work%ROWTYPE;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NONE'); END IF;
  IF v_late.state <> 'RETRYING' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', v_late.state, 'round', v_late.round, 'tries', v_late.tries,
      'last_failure_code', v_late.last_failure_code);
  END IF;
  IF NOT identity.late_work_holds_internal(v_late.run_id, v_late.owner_ref) THEN
    UPDATE identity.late_work SET state = 'ENDED', state_at = v_now, content_ciphertext = NULL, content_attestation = NULL
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED', 'round', v_late.round, 'tries', v_late.tries);
  END IF;
  IF v_late.next_try_at > v_now THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_DUE', 'round', v_late.round, 'tries', v_late.tries);
  END IF;
  IF v_now - v_late.round_started_at >= interval '24 hours' THEN
    UPDATE identity.late_work SET state = 'GIVEN_UP', state_at = v_now, mail_state = COALESCE(mail_state, 'QUEUED')
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'GIVEN_UP', 'round', v_late.round, 'tries', v_late.tries,
      'last_failure_code', v_late.last_failure_code);
  END IF;
  UPDATE identity.late_work SET next_try_at = v_now + interval '2 hours' WHERE kind = p_kind AND item_id = p_item_id;
  RETURN pg_catalog.jsonb_build_object('outcome', 'TAKEN', 'round', v_late.round, 'tries', v_late.tries);
END
$$;

-- A try that failed (p_code, a code). RETRYING (the next may start after the round's spacing), or GIVEN_UP when that start would
-- fall after the round's day, or at once when p_final says no later try can help (a money stop): the email is queued once per
-- item. NOT_LATE when the item is not RETRYING (ended or pressed meanwhile).
CREATE OR REPLACE FUNCTION identity.record_late_work_failure(p_kind text, p_item_id uuid, p_code text, p_final boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_late identity.late_work%ROWTYPE;
  v_next timestamptz;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL OR p_final IS NULL
    OR p_code IS NULL OR p_code !~ '^[A-Z][A-Z0-9_]{0,95}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  SELECT * INTO v_late FROM identity.late_work AS late WHERE late.kind = p_kind AND late.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND OR v_late.state <> 'RETRYING' THEN RETURN 'NOT_LATE'; END IF;
  v_next := v_now + identity.late_work_wait_internal(v_late.round_tries + 1);
  IF p_final OR v_next - v_late.round_started_at >= interval '24 hours' THEN
    UPDATE identity.late_work SET tries = least(v_late.tries + 1, 1000), round_tries = least(v_late.round_tries + 1, 100),
      last_tried_at = v_now, last_failure_code = p_code, state = 'GIVEN_UP', state_at = v_now,
      mail_state = COALESCE(mail_state, 'QUEUED')
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN 'GIVEN_UP';
  END IF;
  UPDATE identity.late_work SET tries = least(v_late.tries + 1, 1000), round_tries = least(v_late.round_tries + 1, 100),
    last_tried_at = v_now, last_failure_code = p_code, next_try_at = v_next
  WHERE kind = p_kind AND item_id = p_item_id;
  RETURN 'RETRYING';
END
$$;

-- The item was written (FINISHED) or can no longer be (ENDED). Its material goes. RECORDED, or NOT_LATE when it had ended already.
CREATE OR REPLACE FUNCTION identity.end_late_work(p_kind text, p_item_id uuid, p_outcome text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('STORY','REPORT','PUBLIC_REPORT') OR p_item_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('FINISHED','ENDED') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  UPDATE identity.late_work SET state = p_outcome, state_at = clock_timestamp(), content_ciphertext = NULL, content_attestation = NULL
  WHERE kind = p_kind AND item_id = p_item_id AND state IN ('RETRYING','GIVEN_UP');
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'NOT_LATE' END;
END
$$;

-- 4. The person's page (debateai_billing_runtime, the request login inside the owner's own request) -------------------------
-- The debate's items still late: [{kind, item_id, answer_version, investigation_id, report_version, state}], RETRYING or GIVEN_UP,
-- a report's for the closings of the investigation the debate is the root of. Null when the connection is not this owner's or the
-- debate is not theirs now (0131's rule).
CREATE OR REPLACE FUNCTION identity.read_own_late_work(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref)
      OR NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN NULL
    ELSE COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', late.kind, 'item_id', late.item_id,
        'answer_version', late.answer_version, 'investigation_id', late.investigation_id, 'report_version', late.report_version,
        'state', late.state) ORDER BY late.kind, late.item_id)
      FROM identity.late_work AS late
      WHERE late.owner_ref = p_owner_ref AND late.run_id = p_run_id AND late.state IN ('RETRYING','GIVEN_UP')), '[]'::jsonb) END
$$;

-- 5. The admission estimate (the cross-account marker, X21) ----------------------------------------------------------------
-- Whether the debate's story is being tried again now: its calls are held like those of a story still being written.
CREATE OR REPLACE FUNCTION identity.run_story_is_late(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM identity.late_work AS late WHERE late.run_id = p_run_id AND late.kind = 'STORY' AND late.state = 'RETRYING')
$$;

-- 6. The team's doors (debateai_billing_runtime, as 0196's and 0235's) -------------------------------------------------------
-- The list, behind 0235's door: the Owner always; a member the Owner gave "may read AI work" only while the server offers the
-- reading (p_offered). Every item still late and every item whose state changed in the last p_days (1..30) UTC days, newest
-- first, at most 200: ids, codes, counts and times; never the account or the material. Asked before anything is read and again
-- at the end.
CREATE OR REPLACE FUNCTION identity.late_work_list_internal(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INPUT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', listed.kind, 'item_id', listed.item_id,
      'run_id', listed.run_id, 'answer_version', listed.answer_version, 'investigation_id', listed.investigation_id,
      'report_version', listed.report_version, 'first_failed_at', listed.first_failed_at, 'round', listed.round, 'tries', listed.tries,
      'last_tried_at', listed.last_tried_at, 'last_failure_code', listed.last_failure_code, 'next_try_at', listed.next_try_at,
      'state', listed.state, 'state_at', listed.state_at, 'pressed_at', listed.pressed_at, 'mail_state', listed.mail_state)
      ORDER BY listed.state_at DESC, listed.item_id)
    FROM (SELECT late.* FROM identity.late_work AS late
      WHERE late.state IN ('RETRYING','GIVEN_UP')
        OR late.state_at >= pg_catalog.date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - pg_catalog.make_interval(days => p_days - 1)
      ORDER BY late.state_at DESC, late.item_id LIMIT 200) AS listed), '[]'::jsonb);
END
$$;

CREATE OR REPLACE FUNCTION staff.read_late_work(p_context jsonb, p_token text, p_days integer, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := pg_catalog.jsonb_build_object('items', identity.late_work_list_internal(p_days), 'may_press', v_access = 'OWNER');
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- "Try again", the press itself: a story that was given up starts one more day of the same tries at once (a new round, at most
-- twenty), under the staff operation that pressed. {outcome, round}: PRESSED; ALREADY (the same operation again, or a try is queued
-- or running now: nothing is done twice); NOT_FOUND; NOT_LIVE (the debate no longer holds: the item ends); NOT_STUCK (finished or
-- ended, a report, which was stored FAILED and may be written again by its person, or its rounds are used up).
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
  IF v_late.kind <> 'STORY' OR v_late.state <> 'GIVEN_UP' OR v_late.content_ciphertext IS NULL OR v_late.round >= 20 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_STUCK', 'round', v_late.round);
  END IF;
  IF NOT identity.late_work_holds_internal(v_late.run_id, v_late.owner_ref) THEN
    UPDATE identity.late_work SET state = 'ENDED', state_at = v_now, content_ciphertext = NULL, content_attestation = NULL
    WHERE kind = p_kind AND item_id = p_item_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_LIVE', 'round', v_late.round);
  END IF;
  UPDATE identity.late_work SET round = v_late.round + 1, round_started_at = v_now, round_tries = 0, next_try_at = v_now,
    state = 'RETRYING', state_at = v_now, pressed_at = v_now, press_operation_id = p_operation, press_staff_id = p_staff
  WHERE kind = p_kind AND item_id = p_item_id;
  RETURN pg_catalog.jsonb_build_object('outcome', 'PRESSED', 'round', v_late.round + 1);
END
$$;

-- The Owner's door to the press: TEAM_GRANT (the Owner's alone) before anything and again at the end, and the team tools open (the
-- API hands the independent alert). A press that did something has its audit row, 0085's change under TEAM_GRANT (GRANT) with the
-- reason SECURITY_RESPONSE and the reference "late-work:<item>", as 0196's "Try again" is written down.
CREATE OR REPLACE FUNCTION staff.press_late_work(p_context jsonb, p_token text, p_kind text, p_item_id uuid, p_operation uuid,
  p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid := (p_context->>'staffId')::uuid; v_user uuid := (p_context->>'userId')::uuid; v_pressed jsonb;
BEGIN
 IF p_kind IS NULL OR p_item_id IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION 'LATE_WORK_INVALID'; END IF;
 PERFORM staff.require_http_authority(p_context, p_token, 'TEAM_GRANT');
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_pressed := identity.press_late_work_internal(p_kind, p_item_id, p_operation, v_staff);
 IF v_pressed->>'outcome' IN ('PRESSED','NOT_LIVE') THEN
  PERFORM staff.record_mutation(p_operation, 'GRANT', v_staff, v_staff,
   jsonb_build_object('code', 'SECURITY_RESPONSE', 'ticketRef', 'late-work:' || p_item_id::text), v_user, p_alert,
   jsonb_build_array(v_staff, p_kind, p_item_id, p_operation, v_pressed->>'outcome', v_pressed->'round'));
 END IF;
 PERFORM staff.require_http_authority(p_context, p_token, 'TEAM_GRANT');
 RETURN v_pressed;
END $$;

-- 7. The email (the API's system login outside any request, the cross-account marker) -----------------------------------------
-- The items whose email is queued, or whose claim lapsed: [{kind, item_id, run_id, answer_version, investigation_id, report_version,
-- round, tries, last_failure_code, claim}], each claimed for five minutes. Ids and codes only: no account, no address.
CREATE OR REPLACE FUNCTION identity.claim_late_work_mail(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_claimed jsonb := '[]'::jsonb;
  v_row identity.late_work%ROWTYPE;
  v_claim uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_LIMIT_INVALID'; END IF;
  FOR v_row IN SELECT * FROM identity.late_work AS late
    WHERE late.mail_state = 'QUEUED' AND (late.mail_claimed_until IS NULL OR late.mail_claimed_until <= v_now)
    ORDER BY late.state_at, late.item_id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    v_claim := pg_catalog.gen_random_uuid();
    UPDATE identity.late_work SET mail_claim = v_claim, mail_claimed_until = v_now + interval '5 minutes'
    WHERE kind = v_row.kind AND item_id = v_row.item_id;
    v_claimed := v_claimed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', v_row.kind, 'item_id', v_row.item_id,
      'run_id', v_row.run_id, 'answer_version', v_row.answer_version, 'investigation_id', v_row.investigation_id,
      'report_version', v_row.report_version, 'round', v_row.round, 'tries', v_row.tries, 'last_failure_code', v_row.last_failure_code,
      'claim', v_claim));
  END LOOP;
  RETURN v_claimed;
END
$$;

-- The claimed email went out (SENT) or did not (QUEUED again, FAILED after ten tries). RECORDED, or NOT_CLAIMED when the claim is
-- no longer this one.
CREATE OR REPLACE FUNCTION identity.complete_late_work_mail(p_kind text, p_item_id uuid, p_claim uuid, p_sent boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_kind IS NULL OR p_item_id IS NULL OR p_claim IS NULL OR p_sent IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='LATE_WORK_INVALID';
  END IF;
  UPDATE identity.late_work SET mail_claim = NULL, mail_claimed_until = NULL, mail_tries = least(mail_tries + 1, 10),
    mail_state = CASE WHEN p_sent THEN 'SENT' WHEN mail_tries + 1 >= 10 THEN 'FAILED' ELSE 'QUEUED' END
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
-- The two doors belong to the staff owner, as 0234's and 0236's do; only the new objects get grants.
ALTER FUNCTION staff.read_late_work(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON identity.late_work
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.enforce_late_work_content(), identity.guard_late_work(), identity.late_work_holds_internal(uuid,uuid),
  identity.late_work_wait_internal(integer),
  identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea), identity.read_late_stories_due(integer),
  identity.take_late_work_try(text,uuid), identity.record_late_work_failure(text,uuid,text,boolean), identity.end_late_work(text,uuid,text),
  identity.read_own_late_work(uuid,uuid), identity.run_story_is_late(uuid), identity.late_work_list_internal(integer),
  identity.press_late_work_internal(text,uuid,uuid,uuid), identity.claim_late_work_mail(integer),
  identity.complete_late_work_mail(text,uuid,uuid,boolean), identity.forget_erased_debate_late_work(uuid),
  staff.read_late_work(jsonb,text,integer,boolean), staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The runner: the first failure, the queue, each try, its failure and its end.
GRANT EXECUTE ON FUNCTION identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_late_stories_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.take_late_work_try(text,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_late_work_failure(text,uuid,text,boolean) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.end_late_work(text,uuid,text) TO debateai_rls_all_accounts;
-- The estimate's hold (X21) and the email loop, on the same marker outside any request.
GRANT EXECUTE ON FUNCTION identity.run_story_is_late(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_late_work_mail(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.complete_late_work_mail(text,uuid,uuid,boolean) TO debateai_rls_all_accounts;
-- The person's page, on the API's request login inside the owner's own request.
GRANT EXECUTE ON FUNCTION identity.read_own_late_work(uuid,uuid) TO debateai_billing_runtime;
-- The team's two doors, on the API's billing role; their bodies' own functions to the doors' owner.
GRANT EXECUTE ON FUNCTION staff.read_late_work(jsonb,text,integer,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.late_work_list_internal(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.press_late_work_internal(text,uuid,uuid,uuid) TO debateai_staff_security_owner;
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
    'identity.enforce_late_work_content()', 'identity.guard_late_work()', 'identity.late_work_holds_internal(uuid,uuid)',
    'identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea)', 'identity.read_late_stories_due(integer)',
    'identity.take_late_work_try(text,uuid)', 'identity.record_late_work_failure(text,uuid,text,boolean)',
    'identity.end_late_work(text,uuid,text)', 'identity.read_own_late_work(uuid,uuid)', 'identity.run_story_is_late(uuid)',
    'identity.late_work_list_internal(integer)', 'identity.press_late_work_internal(text,uuid,uuid,uuid)',
    'identity.claim_late_work_mail(integer)', 'identity.complete_late_work_mail(text,uuid,uuid,boolean)',
    'identity.forget_erased_debate_late_work(uuid)', 'staff.read_late_work(jsonb,text,integer,boolean)',
    'staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'LATE_WORK_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the eight roles may call each: the marker the runner's, the estimate's and the email's, the API's role the
    -- page and the team's doors, the doors' owner the list and the press bodies, the erasure login the forget; the guards, the
    -- holds and the wait are the other functions' own and nobody's to call.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_late_stories_due(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.take_late_work_try(text,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.record_late_work_failure(text,uuid,text,boolean)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.end_late_work(text,uuid,text)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.run_story_is_late(uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.claim_late_work_mail(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.complete_late_work_mail(text,uuid,uuid,boolean)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_own_late_work(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_late_work(jsonb,text,integer,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)' THEN 'debateai_billing_runtime'
          WHEN 'identity.forget_erased_debate_late_work(uuid)' THEN 'debateai_erasure_runtime'
          ELSE '' END) THEN
        RAISE EXCEPTION 'LATE_WORK_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'identity.late_work_list_internal(integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'identity.press_late_work_internal(text,uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'LATE_WORK_CONTRACT door bodies';
  END IF;
END
$late_work_contract$;
