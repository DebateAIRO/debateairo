-- 0296 · Make public is a request the site keeps and finishes by itself (migrations/lineage/README.md "Make public is a request (0296)").
--
-- Plain words. A person presses Make public on their own finished debate and confirms it. The site keeps the request and answers at
-- once; it then runs the checks and publishes by itself, however long the AIs are busy, whether the page is open, the server was
-- restarted or the person signed out. Nothing is public while it goes on. It ends only with a reason: the debate is public, a check
-- refused it, the team refused it, no AI gave an answer that could be used, what would go public is no longer what the person agreed to,
-- the account's safety changed since the press (a passkey removed, a password reset, an account recovered, closing or locked), or the person stopped it.
--
-- What is kept, one row per debate, the latest request only (identity.publish_request): the debate and its owner; the session that
-- pressed, as a record and because the publication's own rows name one; the answer version, the digest of the public copy and the digest
-- of the pen name the person agreed to; the account's two security numbers at the press; how far the request is; its unanswered tries in
-- a row, those whose answers could not be used, and when the next may start; who is trying it now; the paid check's answer, so it is never bought twice; and how it ended. Ids,
-- codes, digests and times: no question, answer or report text, and no name.
--
-- And one row per copy the publication check said no to (identity.publish_refusal): the debate and its owner, the copy's digest, the
-- check's reasons in codes, when that press was made and when the check said no. AIs do not always answer the same, so a copy that was refused is not asked
-- about again when it is pressed again unchanged: the same refusal is told at once. A copy that changed has another digest and is checked; a
-- team member's approval of the answer after that refusal lifts it, and the copy is checked afresh; a no that comes after the person stopped
-- the request, or after another try took it, is kept all the same; a try no AI answered usably is no
-- refusal and leaves no row. A row goes with its debate and with the account, and with nothing else.
--
-- identity.publish_wait (0237) stays as it is: the waits already open there are finished by their own sweep, and the release before,
-- which reads and writes only that table, goes on as it did. A debate with an open wait there takes no request here. That release knows no
-- request, so a person may press there while one is open here: that press is the newer one, and this request gives way to it.
--
-- How far a request is (stage):
--   CHECKING             the checks are to run now, or are running.
--   WAITING_FOR_AIS      a check found no AI that answers; it is tried again by itself at next_try_at.
--   WAITING_FOR_SITE     the site itself keeps failing and no AI is missing; it is tried again by itself at next_try_at.
--   PREPARING_VERSION, NEEDS_ANSWER, KEPT_PRIVATE   kept for a cleaned version the person is asked about: no function here writes them yet.
--   NEEDS_TEAM           a check marked the debate: a person on the team must read it, once its owner asks for that.
--   WITH_TEAM            the owner asked; the team has not decided.
--   PUBLIC, STOPPED, ENDED   it is over: public, stopped by the person, or ended with its reason.
--
-- The press, on the API's request login inside the owner's own request (debateai_billing_runtime):
--   core.open_publish_request          with the press's confirmation, which it spends. A second press while one is open changes nothing.
--   identity.read_own_publish_request, identity.mark_publish_request_seen, identity.read_own_publish_requests (a page of the list),
--   identity.cancel_publish_request ("Stop").
-- The sweep, on the API's system login outside any request (debateai_rls_all_accounts):
--   identity.settle_publish_requests   what needs no AI: a request whose conditions no longer hold ends with its reason, one whose debate is
--                                      public is over, and the team's decision moves the one that waits for it.
--   identity.read_publish_requests_due, identity.take_publish_request_try, identity.hold_publish_request_try, identity.keep_publish_request_checks,
--   identity.record_publish_request_try   one try: taken by one server at a time for a short while, prolonged while it works, and recorded.
--                                      While no AI answers there is no last try; the API ends one whose answers can never be used.
--   core.prepare_requested_publication, core.publish_requested_debate   as 0237's two steps, asking the request in place of the session.
--   identity.read_publish_requests_waiting   how many wait for the AIs, and since when: for the team's alarm.
--   identity.read_publish_request_list_marks, identity.read_publish_request_debate_marks   what an open page is told of (0276's marks).
-- The erasure (debateai_erasure_runtime): erasure_publish_request.forget_erased_debate, in a schema of its own, owned by the migration
-- executor, as the erasure's other late schemas are: every release counts, when it starts, each function the erasure login may run in the schemas it
-- knows, so one more in identity would keep the release before from starting beside this step; it never looks in this one. The person's export
-- (debateai_data_export_worker): identity.read_data_export_publish_requests.
--
-- What must hold while a request is open, asked at every look, before every try and inside the publishing transaction
-- (identity.publish_request_stop_reason): the debate is still the same owner's, not erased and not being deleted (0295); the account is active, not locked, not
-- closing; neither security number moved since the press, a backup email the person confirmed aside; no passkey of the account was
-- removed since the press; the pen name is the one agreed to; it is no dig, no Free debate, and under encryption version 1. Signing out
-- changes none of these, so it stops nothing. The answer and the copy's digest are compared by the API, which can read them.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new tables, one new schema with one function, and new functions, which the release before never reads, writes or calls; no earlier
--                   table, function, trigger or grant changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT these tables.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier
-- migration defines, and core.install_truncate_guard (idempotent, 0056).

-- 1. The requests ---------------------------------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS erasure_publish_request;
GRANT USAGE ON SCHEMA erasure_publish_request TO debateai_erasure_runtime;

CREATE TABLE IF NOT EXISTS identity.publish_request (
  run_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  -- The session that pressed: a record, and the one the publication's rows name. Its end stops nothing.
  session_id uuid NOT NULL,
  answer_id text NOT NULL CONSTRAINT publish_request_answer_id_check CHECK (char_length(answer_id) BETWEEN 1 AND 200),
  answer_version integer NOT NULL CONSTRAINT publish_request_answer_version_check CHECK (answer_version >= 1),
  -- SHA-256 of the public copy the person agreed to, as the API computes it (apps/api publications.ts agreedCopyDigestOf).
  public_copy_digest text NOT NULL CONSTRAINT publish_request_public_copy_digest_check CHECK (public_copy_digest ~ '^[0-9a-f]{64}$'),
  pen_name_digest text NOT NULL CONSTRAINT publish_request_pen_name_digest_check CHECK (pen_name_digest ~ '^[0-9a-f]{64}$'),
  -- The account's security numbers at the press (identity.account_security_hold, identity.consumer_recovery_gate; no row counts 0).
  security_epoch bigint NOT NULL,
  recovery_epoch bigint NOT NULL,
  asked_at timestamptz NOT NULL,
  stage text NOT NULL CONSTRAINT publish_request_stage_check CHECK (stage IN ('CHECKING','WAITING_FOR_AIS','WAITING_FOR_SITE','PREPARING_VERSION','NEEDS_ANSWER',
    'NEEDS_TEAM','WITH_TEAM','PUBLIC','KEPT_PRIVATE','STOPPED','ENDED')),
  stage_since timestamptz NOT NULL,
  -- The tries in a row that found no AI that answers, and since when.
  tries integer NOT NULL DEFAULT 0 CONSTRAINT publish_request_tries_check CHECK (tries >= 0),
  waiting_since timestamptz,
  -- The tries in which an AI answered, and was paid, and nothing usable came of it.
  useless_answers integer NOT NULL DEFAULT 0 CONSTRAINT publish_request_useless_answers_check CHECK (useless_answers >= 0),
  next_try_at timestamptz,
  -- Who tries it now, and until when nobody else may.
  claim_id uuid,
  claimed_until timestamptz,
  -- The publication check's answer: the copy it passed, and the calls of an unfinished check that passed already.
  passed_copy_digest text CONSTRAINT publish_request_passed_copy_digest_check CHECK (passed_copy_digest ~ '^[0-9a-f]{64}$'),
  passed_calls text[] NOT NULL DEFAULT '{}' CONSTRAINT publish_request_passed_calls_check CHECK (cardinality(passed_calls) <= 256),
  -- The answer version whose text the end-of-debate check marked: what the team is asked about.
  review_origin_version integer CONSTRAINT publish_request_review_origin_check CHECK (review_origin_version >= 1),
  ended_reason text CONSTRAINT publish_request_ended_reason_check CHECK (ended_reason IN ('REFUSED','TEAM_REFUSED','ANSWER_CHANGED','PEN_NAME_CHANGED',
    'PASSKEY_REMOVED','PASSWORD_RESET','ACCOUNT_RECOVERED','ACCOUNT_CLOSING','ACCOUNT_LOCKED','REMOVED','DELETED','NOT_ALLOWED','NOT_CHECKED')),
  -- The publication check's statement of reasons (codes and part names only).
  statement jsonb CONSTRAINT publish_request_statement_check
    CHECK (statement IS NULL OR (jsonb_typeof(statement) = 'object' AND octet_length(statement::text) <= 1024)),
  -- The latest try found this very copy refused before (identity.publish_refusal): no AI was asked, and a refusal is told as such.
  refused_before boolean NOT NULL DEFAULT false,
  ended_at timestamptz,
  -- When the owner opened the debate's page after it ended: the list no longer marks it.
  ended_seen_at timestamptz,
  publication_ref uuid,
  CONSTRAINT publish_request_shape CHECK (
    (ended_at IS NOT NULL) = (stage IN ('PUBLIC','KEPT_PRIVATE','STOPPED','ENDED'))
    AND (ended_seen_at IS NULL OR ended_at IS NOT NULL)
    AND (stage = 'ENDED') = (ended_reason IS NOT NULL)
    AND (stage = 'PUBLIC') = (publication_ref IS NOT NULL)
    AND (ended_reason IS NOT DISTINCT FROM 'REFUSED') = (statement IS NOT NULL)
    AND (next_try_at IS NOT NULL) = (stage IN ('CHECKING','WAITING_FOR_AIS','WAITING_FOR_SITE','PREPARING_VERSION'))
    AND (claim_id IS NULL) = (claimed_until IS NULL)
    AND (stage NOT IN ('NEEDS_TEAM','WITH_TEAM') OR review_origin_version IS NOT NULL)
    AND (stage <> 'WAITING_FOR_AIS' OR waiting_since IS NOT NULL))
);
-- The sweep's queue, its look at the open ones, and the account's cascade.
CREATE INDEX IF NOT EXISTS publish_request_due ON identity.publish_request (next_try_at, run_id) WHERE next_try_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS publish_request_open ON identity.publish_request (run_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS publish_request_owner ON identity.publish_request (owner_ref);
SELECT core.install_truncate_guard('identity.publish_request');

CREATE TABLE IF NOT EXISTS identity.publish_refusal (
  run_id uuid NOT NULL,
  -- The copy the check said no to, by the digest a press is bound to (public_copy_digest above); no text of it.
  copy_digest text NOT NULL CONSTRAINT publish_refusal_copy_digest_check CHECK (copy_digest ~ '^[0-9a-f]{64}$'),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  -- The check's statement of reasons (codes and part names only), told again as it was.
  statement jsonb NOT NULL CONSTRAINT publish_refusal_statement_check CHECK (jsonb_typeof(statement) = 'object' AND octet_length(statement::text) <= 1024),
  -- Every kind of text the check did not clearly allow, and what for ([{kind, refusedFor}], codes only): the statement hides a doubt beside a
  -- refusal, and what is prepared after a refusal needs both.
  refused jsonb NOT NULL CONSTRAINT publish_refusal_refused_check CHECK (jsonb_typeof(refused) = 'array' AND octet_length(refused::text) <= 1024),
  -- When the press it answered was made, for the person's download.
  asked_at timestamptz NOT NULL,
  -- When the check said no: only an approval by the team from then on lifts it. A refusal that is merely told again does not move it.
  refused_at timestamptz NOT NULL,
  CONSTRAINT publish_refusal_key PRIMARY KEY (run_id, copy_digest)
);
CREATE INDEX IF NOT EXISTS publish_refusal_owner ON identity.publish_refusal (owner_ref);
SELECT core.install_truncate_guard('identity.publish_refusal');

-- 2. What the other functions ask ----------------------------------------------------------------------------------------
-- A pen name's digest, as the row keeps it.
CREATE OR REPLACE FUNCTION identity.publish_request_name_digest(p_pseudonym text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_pseudonym, 'UTF8')), 'hex')
$$;

-- Why a debate's open request may go on no longer; null: it may, or there is none. Account questions come before the debate's own,
-- and a recovery before a removed passkey, because a recovery removes passkeys too. A backup email the person confirmed also raises
-- the account's security number: those confirmations are counted off, so confirming one stops nothing. A password reset raises that number
-- and keeps the second factor; the recoveries that raise it replace the factor, so a factor in use at the press and revoked since tells them
-- apart (a recovery begun and given up revokes only the factor it was adding).
-- The DELETED line also asks 0295 whether the debate is being deleted: its person's Delete is kept from the press on, before anything is erased.
CREATE OR REPLACE FUNCTION core.publish_request_debate_leaving(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT debate_deletion.is_leaving(p_run_id)
$$;

CREATE OR REPLACE FUNCTION identity.publish_request_stop_reason(p_run_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = request.run_id)
      OR core.publish_request_debate_leaving(request.run_id) THEN 'DELETED'
    WHEN EXISTS (SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id = account.user_id AND closing.cancelled_at IS NULL)
      THEN 'ACCOUNT_CLOSING'
    WHEN account.state <> 'active' OR COALESCE(hold.held, false) THEN 'ACCOUNT_LOCKED'
    WHEN COALESCE(gate.active, false) OR COALESCE(gate.epoch, 0) <> request.recovery_epoch THEN 'ACCOUNT_RECOVERED'
    WHEN COALESCE(hold.security_epoch, 0) <> request.security_epoch + (SELECT pg_catalog.count(*) FROM identity.backup_email_control AS backup
        WHERE backup.user_id = account.user_id AND backup.verified_at >= request.asked_at)
      THEN CASE WHEN EXISTS (SELECT 1 FROM identity.mfa_factor AS factor WHERE factor.user_id = account.user_id
          AND factor.verified_at < request.asked_at AND factor.revoked_at >= request.asked_at)
        THEN 'ACCOUNT_RECOVERED' ELSE 'PASSWORD_RESET' END
    WHEN EXISTS (SELECT 1 FROM identity.consumer_passkey_credential AS passkey
      WHERE passkey.user_id = account.user_id AND passkey.revoked_at >= request.asked_at) THEN 'PASSKEY_REMOVED'
    WHEN identity.publish_request_name_digest(account.pseudonym) <> request.pen_name_digest THEN 'PEN_NAME_CHANGED'
    WHEN identity.web_evidence_run_owner(request.run_id) IS DISTINCT FROM request.owner_ref OR identity.run_is_dig(request.run_id)
      OR NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = request.run_id AND run.plan_tier IS DISTINCT FROM 'free'
        AND run.content_encryption_version = 1) THEN 'NOT_ALLOWED'
    END
  FROM identity.publish_request AS request
  JOIN identity."user" AS account ON account.owner_ref = request.owner_ref
  LEFT JOIN identity.account_security_hold AS hold ON hold.user_id = account.user_id
  LEFT JOIN identity.consumer_recovery_gate AS gate ON gate.user_id = account.user_id
  WHERE request.run_id = p_run_id AND request.ended_at IS NULL
$$;

-- What the team said of the marked version: APPROVED, ASKED (not decided yet), REFUSED (decided since p_since, or no ask is left), or
-- NOT_ASKED. Owned by the review tables' owner; no text of a review is read.
CREATE OR REPLACE FUNCTION serve.publish_request_review(p_run_id uuid, p_answer_id text, p_origin integer, p_since timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE((SELECT CASE WHEN pg_catalog.bool_or(decision.outcome = 'APPROVE') THEN 'APPROVED'
      WHEN pg_catalog.bool_or(decision.review_ref IS NULL) THEN 'ASKED'
      WHEN pg_catalog.count(*) >= 2 OR pg_catalog.max(decision.decided_at) >= p_since THEN 'REFUSED' END
    FROM serve.publication_review_request AS asked
    LEFT JOIN serve.publication_review_decision AS decision ON decision.review_ref = asked.review_ref
    WHERE asked.run_id = p_run_id AND asked.answer_id::text = p_answer_id AND asked.synthesis_origin_version = p_origin
    HAVING pg_catalog.count(*) > 0), 'NOT_ASKED')
$$;

-- Whether a team member approved this answer from p_since on: what lifts a refusal kept from before. No text of a review is read.
CREATE OR REPLACE FUNCTION serve.publish_request_approved_since(p_run_id uuid, p_answer_id text, p_since timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM serve.publication_review_request AS asked
    JOIN serve.publication_review_decision AS decision ON decision.review_ref = asked.review_ref
    WHERE asked.run_id = p_run_id AND asked.answer_id::text = p_answer_id AND decision.outcome = 'APPROVE' AND decision.decided_at >= p_since)
$$;

-- How far the request is as a page shows it: a request the team was asked about reads so from the moment of the asking.
CREATE OR REPLACE FUNCTION identity.publish_request_stage_shown(p_request identity.publish_request) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_request.stage = 'NEEDS_TEAM'
      AND serve.publish_request_review(p_request.run_id, p_request.answer_id, p_request.review_origin_version, p_request.asked_at) = 'ASKED' THEN 'WITH_TEAM'
    ELSE p_request.stage END
$$;

-- Ends an open request with its reason. True when it was open. The migrator may call it too, so a later step's own function can end a
-- request in its transaction.
CREATE OR REPLACE FUNCTION identity.end_publish_request_internal(p_run_id uuid, p_reason text, p_statement jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  UPDATE identity.publish_request SET stage = 'ENDED', stage_since = v_now, ended_at = v_now, ended_reason = p_reason, statement = p_statement,
    next_try_at = NULL, claim_id = NULL, claimed_until = NULL
  WHERE run_id = p_run_id AND ended_at IS NULL;
  RETURN FOUND;
END
$$;

-- The debate is public: the request is over, whoever published it.
CREATE OR REPLACE FUNCTION identity.finish_publish_request_internal(p_run_id uuid, p_publication_ref uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  UPDATE identity.publish_request SET stage = 'PUBLIC', stage_since = clock_timestamp(), ended_at = clock_timestamp(), publication_ref = p_publication_ref,
    next_try_at = NULL, claim_id = NULL, claimed_until = NULL
  WHERE run_id = p_run_id AND ended_at IS NULL
$$;

-- The press's own row (core.open_publish_request calls it once the confirmation is known good): a new request, or the latest one, over,
-- replaced by this press with nothing kept of it.
CREATE OR REPLACE FUNCTION identity.open_publish_request_internal(p_run_id uuid, p_user_id uuid, p_owner_ref uuid, p_session_id uuid, p_answer_id text,
  p_answer_version integer, p_public_copy_digest text, p_pseudonym text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  DELETE FROM identity.publish_request AS request WHERE request.run_id = p_run_id AND request.ended_at IS NOT NULL;
  INSERT INTO identity.publish_request (run_id, owner_ref, session_id, answer_id, answer_version, public_copy_digest, pen_name_digest,
    security_epoch, recovery_epoch, asked_at, stage, stage_since, next_try_at)
  VALUES (p_run_id, p_owner_ref, p_session_id, p_answer_id, p_answer_version, p_public_copy_digest, identity.publish_request_name_digest(p_pseudonym),
    COALESCE((SELECT hold.security_epoch FROM identity.account_security_hold AS hold WHERE hold.user_id = p_user_id), 0),
    COALESCE((SELECT gate.epoch FROM identity.consumer_recovery_gate AS gate WHERE gate.user_id = p_user_id), 0),
    v_now, 'CHECKING', v_now, v_now);
END
$$;

-- What stands in the way of a press, the row locked: ALREADY (one is open, here or among 0237's waits), or null.
CREATE OR REPLACE FUNCTION identity.publish_request_open_already_internal(p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM identity.publish_request AS request WHERE request.run_id = p_run_id AND request.ended_at IS NULL FOR UPDATE;
  IF FOUND THEN RETURN 'ALREADY'; END IF;
  PERFORM 1 FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id AND wait.outcome IS NULL FOR UPDATE;
  RETURN CASE WHEN FOUND THEN 'ALREADY' END;
END
$$;

-- Who an open request is for, read without a lock, so the publish steps take the account's locks first, as 0085's transition does.
CREATE OR REPLACE FUNCTION identity.publish_request_subject_internal(p_run_id uuid) RETURNS TABLE (user_id uuid, owner_ref uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT account.user_id, request.owner_ref
  FROM identity.publish_request AS request JOIN identity."user" AS account ON account.owner_ref = request.owner_ref
  WHERE request.run_id = p_run_id AND request.ended_at IS NULL
$$;

-- The publish steps' look at the request, the row locked: the session that pressed, and why it may go on no longer (null: it may). A
-- request that may not ends here with its reason. No row: it is not open, this try is not the one that holds it, or the person pressed
-- again since on the release before.
CREATE OR REPLACE FUNCTION identity.claim_publish_request_internal(p_run_id uuid, p_claim_id uuid) RETURNS TABLE (session_id uuid, stop_reason text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_session uuid;
  v_reason text;
BEGIN
  SELECT request.session_id INTO v_session FROM identity.publish_request AS request
  WHERE request.run_id = p_run_id AND request.ended_at IS NULL AND request.claim_id = p_claim_id
    AND NOT EXISTS (SELECT 1 FROM identity.publish_wait AS wait WHERE wait.run_id = request.run_id AND wait.asked_at > request.asked_at) FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  v_reason := identity.publish_request_stop_reason(p_run_id);
  IF v_reason IS NOT NULL THEN PERFORM identity.end_publish_request_internal(p_run_id, v_reason, NULL); END IF;
  RETURN QUERY SELECT v_session, v_reason;
END
$$;

-- 3. The owner's page and list (debateai_billing_runtime, the request login inside the owner's own request) ------------------
-- The debate's latest request: {stage, asked_at, stage_since, next_try_at, reason, statement, publication_ref}. next_try_at only while no
-- try is running. Null when the connection is not this owner's, the debate is not theirs now (0131's rule), nothing was asked, or it
-- went public and is no longer public under that link.
CREATE OR REPLACE FUNCTION identity.read_own_publish_request(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN NOT identity.request_owner_matches(p_owner_ref) OR NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN NULL
    ELSE (SELECT pg_catalog.jsonb_build_object('stage', identity.publish_request_stage_shown(request), 'asked_at', request.asked_at,
        'stage_since', request.stage_since,
        'next_try_at', CASE WHEN request.stage = 'WAITING_FOR_AIS' AND COALESCE(request.claimed_until <= clock_timestamp(), true) THEN request.next_try_at END,
        'reason', request.ended_reason, 'statement', request.statement,
        'same_text', request.ended_reason IS NOT DISTINCT FROM 'REFUSED' AND request.refused_before, 'publication_ref', request.publication_ref)
      FROM identity.publish_request AS request WHERE request.run_id = p_run_id AND request.owner_ref = p_owner_ref
        AND (request.stage <> 'PUBLIC' OR core.current_publication_of_run(p_run_id) IS NOT DISTINCT FROM request.publication_ref)) END
$$;

-- The owner opened the debate's page and was shown how its request ended: the list stops marking it. True when one was marked.
CREATE OR REPLACE FUNCTION identity.mark_publish_request_seen(p_owner_ref uuid, p_run_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN false; END IF;
  UPDATE identity.publish_request SET ended_seen_at = clock_timestamp()
  WHERE run_id = p_run_id AND owner_ref = p_owner_ref AND ended_at IS NOT NULL AND ended_seen_at IS NULL;
  RETURN FOUND;
END
$$;

-- For a page of the owner's list (1 to 256 debates): [{run_id, state}], WAITING while a request is open, NOT_PUBLISHED for one that ended
-- with a reason the owner has not seen on the debate's page since; nothing for any other debate. Null when the connection is not this owner's.
CREATE OR REPLACE FUNCTION identity.read_own_publish_requests(p_owner_ref uuid, p_run_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_ids IS NULL OR pg_catalog.cardinality(p_run_ids) > 256 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RETURN NULL; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', request.run_id,
      'state', CASE WHEN request.ended_at IS NULL THEN 'WAITING' ELSE 'NOT_PUBLISHED' END) ORDER BY request.run_id)
    FROM identity.publish_request AS request
    WHERE request.owner_ref = p_owner_ref AND request.run_id = ANY (p_run_ids)
      AND (request.ended_at IS NULL OR (request.stage = 'ENDED' AND request.ended_seen_at IS NULL))
      AND identity.page_memory_run_owned(p_owner_ref, request.run_id)), '[]'::jsonb);
END
$$;

-- The person stops the request, at whatever stage it is open. STOPPED, or NOT_OPEN.
CREATE OR REPLACE FUNCTION identity.cancel_publish_request(p_owner_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN 'NOT_OPEN'; END IF;
  UPDATE identity.publish_request SET stage = 'STOPPED', stage_since = v_now, ended_at = v_now, next_try_at = NULL, claim_id = NULL, claimed_until = NULL
  WHERE run_id = p_run_id AND owner_ref = p_owner_ref AND ended_at IS NULL;
  RETURN CASE WHEN FOUND THEN 'STOPPED' ELSE 'NOT_OPEN' END;
END
$$;

-- 4. The sweep (the cross-account marker: the API's system login outside any request) --------------------------------------
-- What needs no AI, for every open request, whatever it waits for, at most p_limit (1..1000) moved: public already (published by the
-- release before, or by a try whose answer was lost) is over; one the person pressed after on the release before (0237's wait, open or
-- over) gives way to that press; conditions that no longer hold end it with their reason; the team's
-- decision ends it, or lets it go on at once, and the owner's ask is shown as being with the team. How many it moved.
CREATE OR REPLACE FUNCTION identity.settle_publish_requests(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_moved integer := 0;
  v_run uuid;
  v_request identity.publish_request%ROWTYPE;
  v_ref uuid;
  v_reason text;
  v_review text;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_LIMIT_INVALID'; END IF;
  FOR v_run IN SELECT request.run_id FROM identity.publish_request AS request WHERE request.ended_at IS NULL ORDER BY request.asked_at, request.run_id LOOP
    EXIT WHEN v_moved >= p_limit;
    SELECT * INTO v_request FROM identity.publish_request AS request WHERE request.run_id = v_run AND request.ended_at IS NULL FOR UPDATE SKIP LOCKED;
    CONTINUE WHEN NOT FOUND;
    v_ref := core.current_publication_of_run(v_run);
    IF v_ref IS NOT NULL THEN
      PERFORM identity.finish_publish_request_internal(v_run, v_ref);
      v_moved := v_moved + 1;
      CONTINUE;
    END IF;
    UPDATE identity.publish_request AS request SET stage = 'STOPPED', stage_since = v_now, ended_at = v_now, next_try_at = NULL, claim_id = NULL,
      claimed_until = NULL
    WHERE request.run_id = v_run AND EXISTS (SELECT 1 FROM identity.publish_wait AS wait WHERE wait.run_id = v_run AND wait.asked_at > request.asked_at);
    IF FOUND THEN
      v_moved := v_moved + 1;
      CONTINUE;
    END IF;
    v_reason := identity.publish_request_stop_reason(v_run);
    IF v_reason IS NOT NULL THEN
      PERFORM identity.end_publish_request_internal(v_run, v_reason, NULL);
      v_moved := v_moved + 1;
      CONTINUE;
    END IF;
    CONTINUE WHEN v_request.stage NOT IN ('NEEDS_TEAM', 'WITH_TEAM');
    v_review := serve.publish_request_review(v_run, v_request.answer_id, v_request.review_origin_version, v_request.asked_at);
    IF v_review = 'REFUSED' THEN
      PERFORM identity.end_publish_request_internal(v_run, 'TEAM_REFUSED', NULL);
    ELSIF v_review = 'APPROVED' THEN
      UPDATE identity.publish_request SET stage = 'CHECKING', stage_since = v_now, next_try_at = v_now WHERE run_id = v_run;
    ELSIF v_review = 'ASKED' AND v_request.stage = 'NEEDS_TEAM' THEN
      UPDATE identity.publish_request SET stage = 'WITH_TEAM', stage_since = v_now WHERE run_id = v_run;
    ELSE
      CONTINUE;
    END IF;
    v_moved := v_moved + 1;
  END LOOP;
  RETURN v_moved;
END
$$;

-- The open requests whose next try may start and that no server is trying, the longest due first, at most p_limit (1..100): [{run_id}].
CREATE OR REPLACE FUNCTION identity.read_publish_requests_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_LIMIT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', due.run_id) ORDER BY due.next_try_at, due.run_id)
    FROM (SELECT request.run_id, request.next_try_at FROM identity.publish_request AS request
      WHERE request.next_try_at <= clock_timestamp() AND COALESCE(request.claimed_until <= clock_timestamp(), true)
      ORDER BY request.next_try_at, request.run_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- How long after an unanswered try the next may start, by how many in a row went unanswered: 1, 2, 4 and 8 minutes, then every 15.
CREATE OR REPLACE FUNCTION identity.publish_request_pause(p_tries integer) RETURNS interval
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT least(pg_catalog.make_interval(mins => (2 ^ least(greatest(p_tries, 1) - 1, 4))::integer), interval '15 minutes')
$$;

-- One server takes a due request for p_seconds (30..600), before it calls any AI. {outcome: TAKEN, claim_id, and what the try needs; in it
-- refused_before, {statement, refused} as the check said no to this very copy before and nothing lifted that since, else null},
-- or {outcome: NOT_DUE | NOT_OPEN | ENDED}, ENDED when a condition no longer holds. The next try is set here already, so a try whose
-- server went down is made again after its pause, never in a tight circle.
CREATE OR REPLACE FUNCTION identity.take_publish_request_try(p_run_id uuid, p_seconds integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_request identity.publish_request%ROWTYPE;
  v_reason text;
  v_claim uuid := gen_random_uuid();
  v_user uuid;
  v_refused jsonb;
BEGIN
  IF p_run_id IS NULL OR p_seconds IS NULL OR p_seconds NOT BETWEEN 30 AND 600 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  SELECT * INTO v_request FROM identity.publish_request AS request WHERE request.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_request.ended_at IS NOT NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_OPEN'); END IF;
  IF v_request.next_try_at IS NULL OR v_request.next_try_at > v_now OR v_request.claimed_until > v_now THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_DUE');
  END IF;
  v_reason := identity.publish_request_stop_reason(p_run_id);
  IF v_reason IS NOT NULL THEN
    PERFORM identity.end_publish_request_internal(p_run_id, v_reason, NULL);
    RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED');
  END IF;
  SELECT pg_catalog.jsonb_build_object('statement', refusal.statement, 'refused', refusal.refused) INTO v_refused
  FROM identity.publish_refusal AS refusal
  WHERE refusal.run_id = p_run_id AND refusal.copy_digest = v_request.public_copy_digest
    AND NOT serve.publish_request_approved_since(p_run_id, v_request.answer_id, refusal.refused_at);
  UPDATE identity.publish_request SET refused_before = v_refused IS NOT NULL, tries = v_request.tries + 1, next_try_at = v_now + identity.publish_request_pause(v_request.tries + 1),
    claim_id = v_claim, claimed_until = v_now + pg_catalog.make_interval(secs => p_seconds)
  WHERE run_id = p_run_id;
  SELECT account.user_id INTO v_user FROM identity."user" AS account WHERE account.owner_ref = v_request.owner_ref;
  RETURN pg_catalog.jsonb_build_object('outcome', 'TAKEN', 'claim_id', v_claim, 'run_id', p_run_id, 'owner_ref', v_request.owner_ref, 'user_id', v_user,
    'tries', v_request.tries + 1, 'useless_answers', v_request.useless_answers,
    'asked_at', v_request.asked_at, 'answer_id', v_request.answer_id, 'answer_version', v_request.answer_version, 'public_copy_digest', v_request.public_copy_digest,
    'passed_copy_digest', v_request.passed_copy_digest, 'passed_calls', pg_catalog.to_jsonb(v_request.passed_calls),
    'refused_before', v_refused);
END
$$;

-- The server still works on its try: nobody else may start one for p_seconds more. False: the request is no longer its own to try.
CREATE OR REPLACE FUNCTION identity.hold_publish_request_try(p_run_id uuid, p_claim_id uuid, p_seconds integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR p_claim_id IS NULL OR p_seconds IS NULL OR p_seconds NOT BETWEEN 30 AND 600 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  UPDATE identity.publish_request SET claimed_until = clock_timestamp() + pg_catalog.make_interval(secs => p_seconds)
  WHERE run_id = p_run_id AND claim_id = p_claim_id AND ended_at IS NULL;
  RETURN FOUND;
END
$$;

-- What the publication check answered, kept the moment it is known: the whole copy passed (its digest), or these calls of an unfinished
-- check passed. Replaces what was kept before. False: the request is no longer this try's.
CREATE OR REPLACE FUNCTION identity.keep_publish_request_checks(p_run_id uuid, p_claim_id uuid, p_passed_copy_digest text, p_passed_calls text[]) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR p_claim_id IS NULL OR p_passed_calls IS NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_passed_calls) AS item(call) WHERE item.call IS NULL OR item.call !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  UPDATE identity.publish_request SET passed_copy_digest = p_passed_copy_digest, passed_calls = p_passed_calls
  WHERE run_id = p_run_id AND claim_id = p_claim_id AND ended_at IS NULL;
  RETURN FOUND;
END
$$;

-- How a try ended, other than by publishing:
--   WAITING_FOR_AIS   no AI answered: the next try after its pause;
--   WAITING_FOR_SITE  the site itself failed, again: the next try after its pause;
--   CHECKING          an AI answered and nothing usable came of it: counted, and the next try after its pause;
--   NEEDS_TEAM        marked, with the answer version the team is asked about (p_review_origin); the tries start afresh;
--   ENDED             with its reason, and for REFUSED the check's statement.
-- p_refusal {refused, copy_digest, asked_at}, beside REFUSED alone and only when the check itself said no now (null: an earlier refusal told
-- again): what to keep of it by the copy's digest. It is kept also when this try is no longer the request's, or an AI's no would be lost to a
-- Stop and the same text asked about again; an open press of that very copy is then ended by it. Never for a debate whose request is erased.
-- RECORDED, or NOT_TAKEN when the request is no longer this try's (the person stopped it, or it ended, meanwhile).
CREATE OR REPLACE FUNCTION identity.record_publish_request_try(p_run_id uuid, p_claim_id uuid, p_stage text, p_reason text, p_statement jsonb,
  p_refusal jsonb, p_review_origin integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_request identity.publish_request%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_claim_id IS NULL OR p_stage IS NULL OR p_stage NOT IN ('WAITING_FOR_AIS','WAITING_FOR_SITE','CHECKING','NEEDS_TEAM','ENDED')
    OR (p_stage = 'ENDED') <> (p_reason IS NOT NULL) OR (p_reason IS NOT DISTINCT FROM 'REFUSED') <> (p_statement IS NOT NULL)
    OR (p_refusal IS NOT NULL AND p_statement IS NULL) OR (p_stage = 'NEEDS_TEAM') <> (p_review_origin IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  SELECT * INTO v_request FROM identity.publish_request AS request WHERE request.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_TAKEN'; END IF;
  IF p_refusal IS NOT NULL THEN
    INSERT INTO identity.publish_refusal (run_id, copy_digest, owner_ref, statement, refused, asked_at, refused_at)
    VALUES (p_run_id, p_refusal->>'copy_digest', v_request.owner_ref, p_statement, p_refusal->'refused', (p_refusal->>'asked_at')::timestamptz, v_now)
    ON CONFLICT ON CONSTRAINT publish_refusal_key DO UPDATE SET owner_ref = EXCLUDED.owner_ref, statement = EXCLUDED.statement,
      refused = EXCLUDED.refused, asked_at = EXCLUDED.asked_at, refused_at = EXCLUDED.refused_at;
  END IF;
  IF v_request.ended_at IS NOT NULL OR v_request.claim_id IS DISTINCT FROM p_claim_id THEN
    IF v_request.public_copy_digest = p_refusal->>'copy_digest' THEN PERFORM identity.end_publish_request_internal(p_run_id, 'REFUSED', p_statement); END IF;
    RETURN 'NOT_TAKEN';
  END IF;
  IF p_stage = 'ENDED' THEN
    PERFORM identity.end_publish_request_internal(p_run_id, p_reason, p_statement);
  ELSIF p_stage = 'NEEDS_TEAM' THEN
    UPDATE identity.publish_request SET stage = 'NEEDS_TEAM', stage_since = v_now, review_origin_version = p_review_origin, tries = 0, waiting_since = NULL,
      next_try_at = NULL, claim_id = NULL, claimed_until = NULL WHERE run_id = p_run_id;
  ELSE
    UPDATE identity.publish_request SET stage = p_stage, stage_since = CASE WHEN stage = p_stage THEN stage_since ELSE v_now END,
      waiting_since = CASE WHEN p_stage = 'WAITING_FOR_AIS' THEN COALESCE(waiting_since, v_now) END,
      useless_answers = useless_answers + CASE WHEN p_stage = 'CHECKING' THEN 1 ELSE 0 END, next_try_at = v_now + identity.publish_request_pause(tries), claim_id = NULL, claimed_until = NULL
    WHERE run_id = p_run_id;
  END IF;
  RETURN 'RECORDED';
END
$$;

-- For the team's alarm: how many requests wait for the AIs, since when the oldest does, and its debate. One that waits for its person or
-- for the team is not counted.
CREATE OR REPLACE FUNCTION identity.read_publish_requests_waiting() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('items', pg_catalog.count(*), 'oldest_since', pg_catalog.min(request.waiting_since),
    'run_id', (pg_catalog.array_agg(request.run_id ORDER BY request.waiting_since, request.run_id))[1])
  FROM identity.publish_request AS request WHERE request.stage = 'WAITING_FOR_AIS'
$$;

-- What moves an open page (0276's marks, read beside them): one row for each asked account whose list marks a debate, and one for each
-- asked pair whose debate has a request. In a mark is what the owner's reads above answer with and nothing else, so a page is told when it
-- would read something new and only then.
CREATE OR REPLACE FUNCTION identity.read_publish_request_list_marks(p_owner_refs uuid[]) RETURNS TABLE (owner_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT request.owner_ref, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      request.run_id, request.ended_at IS NULL) ORDER BY request.run_id)::text, 'UTF8')), 'hex')
  FROM identity.publish_request AS request WHERE request.owner_ref = ANY (p_owner_refs)
    AND (request.ended_at IS NULL OR (request.stage = 'ENDED' AND request.ended_seen_at IS NULL)) GROUP BY request.owner_ref
$$;
CREATE OR REPLACE FUNCTION identity.read_publish_request_debate_marks(p_owner_refs uuid[], p_run_ids uuid[])
RETURNS TABLE (owner_ref uuid, run_id uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT request.owner_ref, request.run_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(request.asked_at,
      identity.publish_request_stage_shown(request), CASE WHEN request.stage = 'WAITING_FOR_AIS' AND request.claim_id IS NULL THEN request.next_try_at END,
      request.ended_reason, request.statement,
      request.publication_ref)::text, 'UTF8')), 'hex')
  FROM (SELECT DISTINCT pair.owner, pair.run FROM ROWS FROM (pg_catalog.unnest(p_owner_refs), pg_catalog.unnest(p_run_ids)) AS pair(owner, run)) AS asked
  JOIN identity.publish_request AS request ON request.run_id = asked.run AND request.owner_ref = asked.owner
$$;

-- 5. The erasure, and the person's export ------------------------------------------------------------------------------------
-- An erased debate's request and the refusals kept for it, in the erasure's own transaction (packages/db erasure-page-memory.ts calls it beside 0237's
-- identity.forget_erased_debate_publish_wait). Refuses 55000 PUBLIC_DEBATE_NOT_ERASED without the tombstone, deleting nothing. How many requests went.
CREATE OR REPLACE FUNCTION identity.forget_publish_request_internal(p_run_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_NOT_ERASED';
  END IF;
  -- The request first: a refusal is written only while its request's row is held, so none is left behind.
  DELETE FROM identity.publish_request AS request WHERE request.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  DELETE FROM identity.publish_refusal AS refusal WHERE refusal.run_id = p_run_id;
  RETURN v_rows;
END
$$;
CREATE OR REPLACE FUNCTION erasure_publish_request.forget_erased_debate(p_run_id uuid) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT identity.forget_publish_request_internal(p_run_id)
$$;

-- Every request the account pressed (the latest one per debate), oldest press first, for the account of an export the calling worker holds
-- the live lease of (0128's gate, as 0241's publish waits): the debate, when the person pressed, how far it is or why it ended, when it
-- ended, and the refusal's statement of reasons. Beside them each other press the check refused whose copy is still kept.
-- Never a session, a security number, a digest, the tries or whether the page showed the ending.
CREATE OR REPLACE FUNCTION identity.read_data_export_publish_requests(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT account.owner_ref INTO v_owner_ref FROM identity."user" AS account WHERE account.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', press.run_id, 'asked_at', press.asked_at,
      'state', press.state, 'ended_at', press.ended_at, 'refusal', press.statement) ORDER BY press.asked_at, press.run_id)
    FROM (SELECT request.run_id, request.asked_at, COALESCE(request.ended_reason, identity.publish_request_stage_shown(request)) AS state,
        request.ended_at, request.statement
      FROM identity.publish_request AS request WHERE request.owner_ref = v_owner_ref
      UNION ALL SELECT refusal.run_id, refusal.asked_at, 'REFUSED', refusal.refused_at, refusal.statement
      FROM identity.publish_refusal AS refusal WHERE refusal.owner_ref = v_owner_ref
        AND NOT EXISTS (SELECT 1 FROM identity.publish_request AS request WHERE request.run_id = refusal.run_id AND request.asked_at = refusal.asked_at
          AND request.ended_reason = 'REFUSED')
    ) AS press), '[]'::jsonb);
END
$$;

-- 6. The press and the publish steps (the publication tables' owner, as 0237's core functions) ----------------------------------
-- The press, in 0085's core.transition_run_publication's order: the account's security subjects, the run (its content live, under
-- encryption version 1), the account's lock (active, not held, this owner), the live session, and the unspent confirmation for this debate
-- on it. One answer for each way it can go:
--   ASKED                  kept; the confirmation is spent: the row is the person's yes from now on.
--   ALREADY, ALREADY_PUBLIC   one is open, or the debate is public: answered before the confirmation is looked at, so a press whose
--                          answer was lost, sent again with the confirmation it spent, reads as what it did.
--   CONFIRMATION_EXPIRED   the confirmation ran out, was spent, or is not this session's for this debate.
--   CHANGED                the pen name is no longer the one the copy was made with.
--   NOT_ALLOWED            the debate is not the person's to publish, or is being deleted (0295).
CREATE OR REPLACE FUNCTION core.open_publish_request(p_run_id uuid, p_user_id uuid, p_owner_ref uuid, p_session_id uuid, p_grant_token_hash text,
  p_answer_id text, p_answer_version integer, p_public_copy_digest text, p_expected_pseudonym text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz;
  v_grant uuid;
  v_run record;
  v_account record;
  v_already text;
BEGIN
  IF p_run_id IS NULL OR p_user_id IS NULL OR p_owner_ref IS NULL OR p_session_id IS NULL OR p_grant_token_hash IS NULL OR p_expected_pseudonym IS NULL
    OR p_answer_id IS NULL OR pg_catalog.char_length(p_answer_id) NOT BETWEEN 1 AND 200 OR p_answer_version IS NULL OR p_answer_version < 1
    OR p_public_copy_digest IS NULL OR p_public_copy_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  PERFORM identity.lock_security_subjects(ARRAY[p_user_id]);
  SELECT run.content_encryption_version, run.plan_tier INTO v_run FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_run.content_encryption_version IS DISTINCT FROM 1 OR v_run.plan_tier IS NOT DISTINCT FROM 'free'
    OR NOT core.run_private_content_is_live(p_run_id) OR identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref
    OR identity.run_is_dig(p_run_id) OR NOT debate_deletion.publish_may_go_on(p_run_id) THEN RETURN 'NOT_ALLOWED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('identity:account:'||p_user_id::text,0));
  SELECT * INTO v_account FROM identity.lock_account_t9_internal(p_user_id, true);
  IF v_account.owner_ref IS DISTINCT FROM p_owner_ref
    OR EXISTS (SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id = p_user_id AND closing.cancelled_at IS NULL) THEN
    RETURN 'NOT_ALLOWED';
  END IF;
  IF core.current_publication_of_run(p_run_id) IS NOT NULL THEN RETURN 'ALREADY_PUBLIC'; END IF;
  v_already := identity.publish_request_open_already_internal(p_run_id);
  IF v_already IS NOT NULL THEN RETURN v_already; END IF;
  v_now := clock_timestamp();
  PERFORM 1 FROM identity.session AS session
  WHERE session.session_id = p_session_id AND session.user_id = p_user_id
    AND session.revoked_at IS NULL AND session.idle_expires_at > v_now AND session.absolute_expires_at > v_now FOR KEY SHARE;
  IF NOT FOUND THEN RETURN 'CONFIRMATION_EXPIRED'; END IF;
  SELECT step_grant.step_up_grant_id INTO v_grant FROM identity.step_up_grant AS step_grant
  WHERE step_grant.token_hash = p_grant_token_hash AND step_grant.session_id = p_session_id AND step_grant.user_id = p_user_id
    AND step_grant.action = 'PUBLISH' AND step_grant.target_run_id = p_run_id AND step_grant.target_account_id IS NULL
    AND step_grant.consumed_at IS NULL AND step_grant.issued_at <= v_now AND step_grant.expires_at > v_now
  FOR UPDATE;
  IF NOT FOUND THEN RETURN 'CONFIRMATION_EXPIRED'; END IF;
  IF v_account.pseudonym IS DISTINCT FROM p_expected_pseudonym THEN RETURN 'CHANGED'; END IF;
  PERFORM identity.open_publish_request_internal(p_run_id, p_user_id, p_owner_ref, p_session_id, p_answer_id, p_answer_version, p_public_copy_digest,
    v_account.pseudonym);
  UPDATE identity.step_up_grant SET consumed_at = v_now WHERE step_up_grant_id = v_grant AND consumed_at IS NULL;
  RETURN 'ASKED';
END
$$;

-- Before the key is made, as 0237's core.prepare_waiting_publication: the reference reserved and the key's intent recorded on the session
-- that pressed (nothing authenticates by it, and it may have ended), so a key made for a publish that then fails is cleaned up by the same
-- reconciler. PREPARED with the token the publish must repeat; NOT_TAKEN (stopped, over, or another try's), ALREADY_PUBLIC, COLLISION.
CREATE OR REPLACE FUNCTION core.prepare_requested_publication(p_run_id uuid, p_claim_id uuid, p_publication_ref uuid)
RETURNS TABLE (outcome text, grant_token_hash text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_subject record;
  v_claim record;
  v_now timestamptz;
  v_hash text;
BEGIN
  IF p_run_id IS NULL OR p_claim_id IS NULL OR p_publication_ref IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  SELECT * INTO v_subject FROM identity.publish_request_subject_internal(p_run_id);
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_TAKEN'::text, NULL::text; RETURN; END IF;
  PERFORM identity.lock_security_subjects(ARRAY[v_subject.user_id]);
  PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  IF core.current_publication_of_run(p_run_id) IS NOT NULL THEN
    RETURN QUERY SELECT 'ALREADY_PUBLIC'::text, NULL::text; RETURN;
  END IF;
  SELECT * INTO v_claim FROM identity.claim_publish_request_internal(p_run_id, p_claim_id);
  IF NOT FOUND OR v_claim.stop_reason IS NOT NULL OR NOT core.run_private_content_is_live(p_run_id) THEN
    RETURN QUERY SELECT 'NOT_TAKEN'::text, NULL::text; RETURN;
  END IF;
  v_now := clock_timestamp();
  v_hash := 'sha256:' || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('publish-request:' || gen_random_uuid()::text, 'UTF8')), 'hex');
  BEGIN
    INSERT INTO core.publication_ref_tombstone (ref, ref_kind, created_at) VALUES (p_publication_ref, 'publication_ref', v_now);
    INSERT INTO serve.publication_key_provision_intent (publication_ref, run_id, user_id, owner_ref, session_id, grant_token_hash,
      requested_at, expires_at)
    VALUES (p_publication_ref, p_run_id, v_subject.user_id, v_subject.owner_ref, v_claim.session_id, v_hash, v_now, v_now + interval '5 minutes');
  EXCEPTION WHEN unique_violation THEN
    RETURN QUERY SELECT 'COLLISION'::text, NULL::text; RETURN;
  END;
  RETURN QUERY SELECT 'PREPARED'::text, v_hash;
END
$$;

-- The debate goes public: the rows 0237's core.publish_waiting_debate writes, with the one-shot binding made and consumed on the session
-- that pressed, and the request over, in one transaction. The debate's row is locked first, as a deletion locks it, so the two never cross;
-- then the account's lock, and every condition again (identity.publish_request_stop_reason): one that no longer holds ends the request with
-- its reason and publishes nothing. PUBLISHED, NOT_TAKEN (stopped, ended now or before, or another try's), CHANGED (the pen name is not
-- the one this copy was made with), NO_INTENT (the prepare above expired or failed: nothing written).
CREATE OR REPLACE FUNCTION core.publish_requested_debate(p_run_id uuid, p_claim_id uuid, p_publication_ref uuid, p_grant_token_hash text,
  p_content_ciphertext jsonb, p_presented_at timestamptz, p_expected_pseudonym text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz;
  v_subject record;
  v_claim record;
  v_account record;
  v_version integer;
  v_seq bigint;
  v_event uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_audit uuid := gen_random_uuid();
  v_audit_actor uuid := gen_random_uuid();
  v_audit_target uuid := gen_random_uuid();
BEGIN
  IF p_run_id IS NULL OR p_claim_id IS NULL OR p_publication_ref IS NULL OR p_grant_token_hash IS NULL OR p_content_ciphertext IS NULL
    OR p_presented_at IS NULL OR p_expected_pseudonym IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_REQUEST_INVALID';
  END IF;
  SELECT * INTO v_subject FROM identity.publish_request_subject_internal(p_run_id);
  IF NOT FOUND THEN RETURN 'NOT_TAKEN'; END IF;
  PERFORM identity.lock_security_subjects(ARRAY[v_subject.user_id]);
  SELECT run.content_encryption_version INTO v_version FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_version IS DISTINCT FROM 1 OR NOT core.run_private_content_is_live(p_run_id)
    OR core.current_publication_of_run(p_run_id) IS NOT NULL THEN RETURN 'NOT_TAKEN'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('identity:account:'||v_subject.user_id::text,0));
  SELECT * INTO v_account FROM identity.lock_account_t9_internal(v_subject.user_id, true);
  SELECT * INTO v_claim FROM identity.claim_publish_request_internal(p_run_id, p_claim_id);
  IF NOT FOUND OR v_claim.stop_reason IS NOT NULL OR v_account.owner_ref IS DISTINCT FROM v_subject.owner_ref
    OR NOT debate_deletion.publish_may_go_on(p_run_id) THEN RETURN 'NOT_TAKEN'; END IF;
  IF v_account.pseudonym IS DISTINCT FROM p_expected_pseudonym THEN RETURN 'CHANGED'; END IF;
  v_now := clock_timestamp();
  PERFORM 1 FROM serve.publication_key_provision_intent AS provision
  WHERE provision.publication_ref = p_publication_ref AND provision.run_id = p_run_id AND provision.owner_ref = v_subject.owner_ref
    AND provision.user_id = v_subject.user_id AND provision.session_id = v_claim.session_id
    AND provision.grant_token_hash = p_grant_token_hash AND provision.cleanup_state = 'PREPARED' AND provision.expires_at > v_now
  FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NO_INTENT'; END IF;
  INSERT INTO identity.publication_event_binding (user_id, session_id, run_id, action, grant_id, grant_token_hash,
    visibility_event_id, visibility_actor_ref, audit_id, audit_actor_ref, audit_target_ref, denied_audit_id,
    denied_audit_actor_ref, denied_audit_target_ref, created_at, expires_at)
  VALUES (v_subject.user_id, v_claim.session_id, p_run_id, 'PUBLISH', gen_random_uuid(), p_grant_token_hash, v_event, v_actor, v_audit,
    v_audit_actor, v_audit_target, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), v_now, v_now + interval '1 minute');
  INSERT INTO serve.publication_snapshot (publication_ref, run_id, format_version, content_ciphertext, created_at)
  VALUES (p_publication_ref, p_run_id, 1, p_content_ciphertext, p_presented_at);
  SELECT ledger.allocate_sequence() INTO v_seq;
  INSERT INTO core.run_visibility_event (run_visibility_event_id, run_id, publication_ref, state, actor_audit_token,
    actor_ref_version, warning_version, occurred_at, at_seq)
  VALUES (v_event, p_run_id, p_publication_ref, 'PUBLISHED', v_actor, 2, 'PUBLIC_INDEXED_V1', v_now, v_seq);
  PERFORM identity.append_audit_event_internal(v_audit, v_audit_actor::text, 'debate.publication.published',
    'debate.publication_event_ref', v_audit_target::text, p_presented_at, '{"schema":"s10-publication-event-v2"}'::jsonb,
    'ALLOW', true, NULL);
  DELETE FROM serve.publication_key_provision_intent AS provision WHERE provision.publication_ref = p_publication_ref;
  UPDATE identity.publication_event_binding SET consumed_at = v_now WHERE visibility_event_id = v_event AND consumed_at IS NULL;
  PERFORM identity.finish_publish_request_internal(p_run_id, p_publication_ref);
  RETURN 'PUBLISHED';
END
$$;

-- 7. Owners, then the grants -------------------------------------------------------------------------------------------------
-- The tables and the identity functions take 0115's export owner, as 0237's do; the four core functions and the review's two keep the
-- migrator, who owns the tables they read and write and 0295's functions. The step refuses to apply where the export owner could not read or call what its
-- functions read and call.
-- n1: reviewed gives only the two new tables and the new identity functions 0115's export owner, lets the migrator and that owner call the helpers they need, and checks what that owner may read and call; touches no earlier object
DO $publish_request_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.publish_request OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER TABLE identity.publish_refusal OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY[
    'identity.publish_request_name_digest(text)', 'identity.publish_request_stop_reason(uuid)',
    'identity.publish_request_stage_shown(identity.publish_request)', 'identity.end_publish_request_internal(uuid,text,jsonb)',
    'identity.finish_publish_request_internal(uuid,uuid)',
    'identity.open_publish_request_internal(uuid,uuid,uuid,uuid,text,integer,text,text)', 'identity.publish_request_open_already_internal(uuid)',
    'identity.publish_request_subject_internal(uuid)', 'identity.claim_publish_request_internal(uuid,uuid)', 'identity.publish_request_pause(integer)',
    'identity.read_own_publish_request(uuid,uuid)', 'identity.mark_publish_request_seen(uuid,uuid)', 'identity.read_own_publish_requests(uuid,uuid[])',
    'identity.cancel_publish_request(uuid,uuid)', 'identity.settle_publish_requests(integer)', 'identity.read_publish_requests_due(integer)',
    'identity.take_publish_request_try(uuid,integer)', 'identity.hold_publish_request_try(uuid,uuid,integer)',
    'identity.keep_publish_request_checks(uuid,uuid,text,text[])', 'identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer)',
    'identity.read_publish_requests_waiting()', 'identity.read_publish_request_list_marks(uuid[])', 'identity.read_publish_request_debate_marks(uuid[],uuid[])',
    'identity.forget_publish_request_internal(uuid)', 'identity.read_data_export_publish_requests(uuid,uuid)'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION identity.open_publish_request_internal(uuid,uuid,uuid,uuid,text,integer,text,text), '
    || 'identity.publish_request_open_already_internal(uuid), identity.publish_request_subject_internal(uuid), '
    || 'identity.claim_publish_request_internal(uuid,uuid), identity.finish_publish_request_internal(uuid,uuid), '
    || 'identity.end_publish_request_internal(uuid,text,jsonb), identity.forget_publish_request_internal(uuid) TO %I', current_user);
  EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION serve.publish_request_review(uuid,text,integer,timestamptz), '
    || 'serve.publish_request_approved_since(uuid,text,timestamptz), core.publish_request_debate_leaving(uuid) TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['identity."user"', 'identity.consumer_passkey_credential', 'identity.account_erasure_request', 'identity.account_security_hold',
    'identity.consumer_recovery_gate', 'identity.mfa_factor', 'identity.backup_email_control', 'core.run', 'core.run_ownership_event', 'serve.private_run_erasure_tombstone'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_name, 'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLISH_REQUEST_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.request_owner_matches(uuid)', 'identity.page_memory_run_owned(uuid,uuid)', 'identity.web_evidence_run_owner(uuid)',
    'identity.run_is_dig(uuid)', 'core.current_publication_of_run(uuid)', 'identity.data_export_lease_user(uuid,uuid)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner, v_name, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLISH_REQUEST_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.publish_wait', 'SELECT,UPDATE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLISH_REQUEST_OWNER_UNABLE identity.publish_wait';
  END IF;
  -- 0295's Delete ends an open request with this function, as its own owner. Without the right every Delete would fail once a debate is deleted.
  IF NOT pg_catalog.has_function_privilege((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'debate_deletion.stop_publishing(uuid)'::regprocedure),
    'identity.end_publish_request_internal(uuid,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLISH_REQUEST_DELETE_UNABLE identity.end_publish_request_internal(uuid,text,jsonb)';
  END IF;
END
$publish_request_owner$;

-- No role reads or writes the tables directly: every access goes through the functions above.
REVOKE ALL ON identity.publish_request, identity.publish_refusal
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.publish_request_name_digest(text), identity.publish_request_stop_reason(uuid),
  identity.publish_request_stage_shown(identity.publish_request), identity.end_publish_request_internal(uuid,text,jsonb),
  identity.finish_publish_request_internal(uuid,uuid), identity.open_publish_request_internal(uuid,uuid,uuid,uuid,text,integer,text,text),
  identity.publish_request_open_already_internal(uuid), identity.publish_request_subject_internal(uuid), identity.claim_publish_request_internal(uuid,uuid),
  identity.publish_request_pause(integer), identity.read_own_publish_request(uuid,uuid), identity.mark_publish_request_seen(uuid,uuid),
  identity.read_own_publish_requests(uuid,uuid[]), identity.cancel_publish_request(uuid,uuid), identity.settle_publish_requests(integer),
  identity.read_publish_requests_due(integer), identity.take_publish_request_try(uuid,integer), identity.hold_publish_request_try(uuid,uuid,integer),
  identity.keep_publish_request_checks(uuid,uuid,text,text[]), identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer),
  identity.read_publish_requests_waiting(), identity.read_publish_request_list_marks(uuid[]), identity.read_publish_request_debate_marks(uuid[],uuid[]),
  identity.forget_publish_request_internal(uuid), erasure_publish_request.forget_erased_debate(uuid), identity.read_data_export_publish_requests(uuid,uuid),
  serve.publish_request_review(uuid,text,integer,timestamptz), serve.publish_request_approved_since(uuid,text,timestamptz),
  core.publish_request_debate_leaving(uuid), core.open_publish_request(uuid,uuid,uuid,uuid,text,text,integer,text,text), core.prepare_requested_publication(uuid,uuid,uuid),
  core.publish_requested_debate(uuid,uuid,uuid,text,jsonb,timestamptz,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
-- The press, the owner's page and list, and "Stop", on the API's request login inside the owner's own request.
GRANT EXECUTE ON FUNCTION core.open_publish_request(uuid,uuid,uuid,uuid,text,text,integer,text,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_publish_request(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.mark_publish_request_seen(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_publish_requests(uuid,uuid[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.cancel_publish_request(uuid,uuid) TO debateai_billing_runtime;
-- The sweep, the alarm's count and the live marks, on the API's system login outside any request.
GRANT EXECUTE ON FUNCTION identity.settle_publish_requests(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_publish_requests_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.take_publish_request_try(uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.hold_publish_request_try(uuid,uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.keep_publish_request_checks(uuid,uuid,text,text[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.prepare_requested_publication(uuid,uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.publish_requested_debate(uuid,uuid,uuid,text,jsonb,timestamptz,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_publish_requests_waiting() TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_publish_request_list_marks(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_publish_request_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;
-- The erasure of one debate, and the account's export behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION erasure_publish_request.forget_erased_debate(uuid) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION identity.read_data_export_publish_requests(uuid,uuid) TO debateai_data_export_worker;

-- 8. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------
DO $publish_request_contract$
DECLARE
  v_owner oid;
  v_table regclass;
  v_name text;
  v_function record;
  v_role text;
BEGIN
  SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.publish_request', 'identity.publish_refusal'] LOOP
    v_table := pg_catalog.to_regclass(v_name);
    IF v_table IS NULL
      OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = v_table) IS DISTINCT FROM v_owner
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
        AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c') THEN
      RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT table %', v_name;
    END IF;
  END LOOP;
  -- The erasure's schema is the executor's, holds this one function, and only the erasure login finds it.
  IF (SELECT n.nspowner FROM pg_catalog.pg_namespace AS n WHERE n.nspname = 'erasure_publish_request')
      IS DISTINCT FROM (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = current_user)
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('erasure_publish_request')) <> 1 THEN
    RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT erasure schema';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_schema_privilege(v_role, 'erasure_publish_request', 'USAGE') IS DISTINCT FROM (v_role = 'debateai_erasure_runtime') THEN
      RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT erasure schema %', v_role;
    END IF;
    IF pg_catalog.has_table_privilege(v_role, 'identity.publish_request', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR pg_catalog.has_table_privilege(v_role, 'identity.publish_refusal', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  -- Each function with the one role that may call it; '' for those only the other functions call.
  FOR v_function IN SELECT * FROM (VALUES
    ('core.open_publish_request(uuid,uuid,uuid,uuid,text,text,integer,text,text)', 'debateai_billing_runtime'),
    ('identity.read_own_publish_request(uuid,uuid)', 'debateai_billing_runtime'),
    ('identity.mark_publish_request_seen(uuid,uuid)', 'debateai_billing_runtime'),
    ('identity.read_own_publish_requests(uuid,uuid[])', 'debateai_billing_runtime'),
    ('identity.cancel_publish_request(uuid,uuid)', 'debateai_billing_runtime'),
    ('identity.settle_publish_requests(integer)', 'debateai_rls_all_accounts'),
    ('identity.read_publish_requests_due(integer)', 'debateai_rls_all_accounts'),
    ('identity.take_publish_request_try(uuid,integer)', 'debateai_rls_all_accounts'),
    ('identity.hold_publish_request_try(uuid,uuid,integer)', 'debateai_rls_all_accounts'),
    ('identity.keep_publish_request_checks(uuid,uuid,text,text[])', 'debateai_rls_all_accounts'),
    ('identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer)', 'debateai_rls_all_accounts'),
    ('core.prepare_requested_publication(uuid,uuid,uuid)', 'debateai_rls_all_accounts'),
    ('core.publish_requested_debate(uuid,uuid,uuid,text,jsonb,timestamptz,text)', 'debateai_rls_all_accounts'),
    ('identity.read_publish_requests_waiting()', 'debateai_rls_all_accounts'),
    ('identity.read_publish_request_list_marks(uuid[])', 'debateai_rls_all_accounts'),
    ('identity.read_publish_request_debate_marks(uuid[],uuid[])', 'debateai_rls_all_accounts'),
    ('erasure_publish_request.forget_erased_debate(uuid)', 'debateai_erasure_runtime'),
    ('identity.forget_publish_request_internal(uuid)', ''),
    ('identity.read_data_export_publish_requests(uuid,uuid)', 'debateai_data_export_worker'),
    ('serve.publish_request_review(uuid,text,integer,timestamptz)', ''),
    ('serve.publish_request_approved_since(uuid,text,timestamptz)', ''),
    ('core.publish_request_debate_leaving(uuid)', ''),
    ('identity.publish_request_name_digest(text)', ''),
    ('identity.publish_request_stop_reason(uuid)', ''),
    ('identity.publish_request_stage_shown(identity.publish_request)', ''),
    ('identity.end_publish_request_internal(uuid,text,jsonb)', ''),
    ('identity.finish_publish_request_internal(uuid,uuid)', ''),
    ('identity.open_publish_request_internal(uuid,uuid,uuid,uuid,text,integer,text,text)', ''),
    ('identity.publish_request_open_already_internal(uuid)', ''),
    ('identity.publish_request_subject_internal(uuid)', ''),
    ('identity.claim_publish_request_internal(uuid,uuid)', ''),
    ('identity.publish_request_pause(integer)', '')) AS each(name, caller) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_function.name)
        AND p.prosecdef AND 'search_path=pg_catalog' = ANY (p.proconfig)
        AND (v_function.name NOT LIKE 'identity.%' OR p.proowner = v_owner)) THEN
      RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT definers %', v_function.name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_function.name, 'EXECUTE') IS DISTINCT FROM (v_role = v_function.caller) THEN
        RAISE EXCEPTION 'PUBLISH_REQUEST_CONTRACT privileges % %', v_role, v_function.name;
      END IF;
    END LOOP;
  END LOOP;
END
$publish_request_contract$;
