-- 0237 · Publishing waits for its checks (migrations/lineage/README.md "Publishing waits for its checks (0237)").
--
-- Plain words. A person presses Publish on their own finished debate. Two AI checks must pass first: the end-of-debate check
-- and the publication check. Until this step, when a check could not run at all (every AI it asked failed, or a money stop at
-- the gate), Publish was refused and the person had to press again later. Now the press is kept as a wait: the site tries the
-- checks again by itself, spaced out, and publishes when they pass. Nothing is public while it waits. A check that answers with
-- a refusal ends the wait at once, and the person sees why on the debate's page. The person can stop the wait.
--
-- What is kept, one row per debate, the latest wait only:
--   identity.publish_wait   the debate, its owner, the answer version the person pressed Publish on, when, how many tries the
--                           site made and when the next may start, and how the wait ended: PUBLISHED (with its publication),
--                           REFUSED (with the check's statement of reasons, codes only), APPROVAL_REQUIRED (the end-of-debate
--                           check flagged it), NOT_CHECKED (the tries ran out), ENDED (something it needed no longer held) or
--                           CANCELLED (the person stopped it). Ids, codes and times: no question, answer or report text.
--
-- The press, on the API's request login inside the owner's own request (debateai_billing_runtime):
--   core.open_publish_wait(run, user, owner, session, grant, answer id, answer version)
--                           while the press's step-up grant is still live (the same session and grant checks as 0085's
--                           transition), keeps the wait and consumes the grant: the grant is the person's yes, and the row
--                           keeps it. WAITING, ALREADY_WAITING (a second press while one waits starts nothing), NOT_ALLOWED.
--   identity.read_own_publish_wait(owner, run)    the debate's latest wait, for its owner's page; null for anyone else.
--   identity.cancel_publish_wait(owner, run)      the person stops the wait: CANCELLED, or NOT_WAITING.
-- The sweep, on the API's system login outside any request (the cross-account marker, debateai_rls_all_accounts):
--   identity.read_publish_waits_due(limit)        the waits whose next try may start, oldest first.
--   identity.take_publish_wait_try(run, max)      before a try calls any AI: counts it and sets when the next may start, a
--                                                 minute after the first and doubling to an hour, as the Free debates'
--                                                 own turns are spaced (apps/api public-tree.ts checksInTurn). TAKEN, NOT_DUE,
--                                                 NOT_WAITING, ENDED (a condition no longer holds) or GAVE_UP (the tries
--                                                 ran out: the wait ends NOT_CHECKED).
--   identity.end_publish_wait(run, outcome, refusal)   REFUSED, APPROVAL_REQUIRED, NOT_CHECKED or ENDED.
--   core.prepare_waiting_publication(run, ref)    as 0137's core.prepare_free_publication: the reference and the key's intent.
--   core.publish_waiting_debate(run, ref, …)      as 0137's core.publish_free_debate: the same snapshot, visibility event,
--                                                 audit event and one-shot binding, and the wait marked PUBLISHED.
--
-- What must still hold whenever the wait is tried or published (identity.publish_wait_holds): the wait is open, the debate is
-- still the same owner's (0132's identity.web_evidence_run_owner: the account active, the debate not erased), no closing of the
-- account was asked for, it is not public, it is not a dig (0171's identity.run_is_dig) and it was not asked on the Free plan
-- (core.run.plan_tier, the rule the owner's page offers Publish by). The publish steps also ask core.run_private_content_is_live.
-- The answer the person pressed on is kept: the API ends the wait (ENDED) when the debate's answer changed meanwhile.
--
-- Deleting. The account's rows go with it (the cascade). An erased debate's open wait ends at its next try (ENDED); its row,
-- ids and times only, stays with the account. Not in the person's export: a wait is a pending state whose outcome the
-- debate's page shows, and a debate it published is exported as every publication is.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and twelve new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger or grant changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier
-- migration defines, and core.install_truncate_guard (idempotent, 0056).

-- 1. The waits ------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.publish_wait (
  run_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  answer_id text NOT NULL CONSTRAINT publish_wait_answer_id_check CHECK (char_length(answer_id) BETWEEN 1 AND 200),
  answer_version integer NOT NULL CONSTRAINT publish_wait_answer_version_check CHECK (answer_version >= 1),
  asked_at timestamptz NOT NULL,
  tries integer NOT NULL DEFAULT 0 CONSTRAINT publish_wait_tries_check CHECK (tries BETWEEN 0 AND 12),
  next_try_at timestamptz NOT NULL,
  outcome text CONSTRAINT publish_wait_outcome_check
    CHECK (outcome IS NULL OR outcome IN ('PUBLISHED','REFUSED','APPROVAL_REQUIRED','NOT_CHECKED','ENDED','CANCELLED')),
  ended_at timestamptz,
  publication_ref uuid,
  -- The publication check's statement of reasons (codes and part names only), kept so the page can show the refusal later.
  refusal jsonb CONSTRAINT publish_wait_refusal_check
    CHECK (refusal IS NULL OR (jsonb_typeof(refusal) = 'object' AND octet_length(refusal::text) <= 1024)),
  CONSTRAINT publish_wait_outcome_shape CHECK ((outcome IS NULL) = (ended_at IS NULL)
    AND (outcome IS NOT DISTINCT FROM 'PUBLISHED') = (publication_ref IS NOT NULL)
    AND (outcome IS NOT DISTINCT FROM 'REFUSED') = (refusal IS NOT NULL))
);
-- The sweep's queue, and the account's cascade.
CREATE INDEX IF NOT EXISTS publish_wait_due ON identity.publish_wait (next_try_at, run_id) WHERE outcome IS NULL;
CREATE INDEX IF NOT EXISTS publish_wait_owner ON identity.publish_wait (owner_ref);
SELECT core.install_truncate_guard('identity.publish_wait');

-- 2. What must hold while a debate waits --------------------------------------------------------------------------------
-- True when the debate's wait is open and it may still go public by itself: the same owner now (account active, debate not
-- erased), no closing of the account asked for, not public, not a dig, not asked on the Free plan.
CREATE OR REPLACE FUNCTION identity.publish_wait_holds(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE((
    SELECT identity.web_evidence_run_owner(wait.run_id) IS NOT DISTINCT FROM wait.owner_ref
      AND NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user
        JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
        WHERE identity_user.owner_ref = wait.owner_ref)
      AND core.current_publication_of_run(wait.run_id) IS NULL
      AND NOT identity.run_is_dig(wait.run_id)
      AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = wait.run_id AND run.plan_tier IS DISTINCT FROM 'free')
    FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id AND wait.outcome IS NULL), false)
$$;

-- The press's own row (core.open_publish_wait calls it): a new wait, or the latest one ended and replaced by this press.
-- WAITING, ALREADY_WAITING, or NOT_ALLOWED when the debate may not wait (another's, erased, closing, public, a dig, Free).
CREATE OR REPLACE FUNCTION identity.publish_wait_open_internal(p_run_id uuid, p_owner_ref uuid, p_answer_id text, p_answer_version integer)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_wait identity.publish_wait%ROWTYPE;
BEGIN
  SELECT * INTO v_wait FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  IF FOUND AND v_wait.outcome IS NULL THEN
    RETURN CASE WHEN v_wait.owner_ref = p_owner_ref THEN 'ALREADY_WAITING' ELSE 'NOT_ALLOWED' END;
  END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref
    OR EXISTS (SELECT 1 FROM identity."user" AS identity_user
      JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
      WHERE identity_user.owner_ref = p_owner_ref)
    OR core.current_publication_of_run(p_run_id) IS NOT NULL
    OR identity.run_is_dig(p_run_id)
    OR NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id AND run.plan_tier IS DISTINCT FROM 'free') THEN
    RETURN 'NOT_ALLOWED';
  END IF;
  -- The first try waits a minute, as the Free debates' turns wait after a check that could not run.
  INSERT INTO identity.publish_wait AS wait (run_id, owner_ref, answer_id, answer_version, asked_at, tries, next_try_at)
  VALUES (p_run_id, p_owner_ref, p_answer_id, p_answer_version, v_now, 0, v_now + interval '1 minute')
  ON CONFLICT (run_id) DO UPDATE SET owner_ref = EXCLUDED.owner_ref, answer_id = EXCLUDED.answer_id,
    answer_version = EXCLUDED.answer_version, asked_at = EXCLUDED.asked_at, tries = 0, next_try_at = EXCLUDED.next_try_at,
    outcome = NULL, ended_at = NULL, publication_ref = NULL, refusal = NULL
  WHERE wait.outcome IS NOT NULL;
  RETURN 'WAITING';
END
$$;

-- The publish steps' claim (the row locked): the owner while the wait is open and still holds, else null.
CREATE OR REPLACE FUNCTION identity.claim_publish_wait(p_run_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_wait identity.publish_wait%ROWTYPE;
BEGIN
  SELECT * INTO v_wait FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_wait.outcome IS NOT NULL OR NOT identity.publish_wait_holds(p_run_id) THEN RETURN NULL; END IF;
  RETURN v_wait.owner_ref;
END
$$;

CREATE OR REPLACE FUNCTION identity.mark_publish_wait_published(p_run_id uuid, p_publication_ref uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  UPDATE identity.publish_wait SET outcome = 'PUBLISHED', publication_ref = p_publication_ref, ended_at = clock_timestamp()
  WHERE run_id = p_run_id AND outcome IS NULL
$$;

-- 3. The owner's page (debateai_billing_runtime, the request login inside the owner's own request) ----------------------------
-- The debate's latest wait: {state, asked_at, ended_at, refusal}, state WAITING while it is open. Null when the connection is
-- not this owner's, the debate is not theirs now (0131's rule), or it never waited.
CREATE OR REPLACE FUNCTION identity.read_own_publish_wait(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN NOT identity.request_owner_matches(p_owner_ref) OR NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN NULL
    ELSE (SELECT pg_catalog.jsonb_build_object('state', COALESCE(wait.outcome, 'WAITING'), 'asked_at', wait.asked_at,
        'ended_at', wait.ended_at, 'refusal', wait.refusal)
      FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id AND wait.owner_ref = p_owner_ref) END
$$;

-- The person stops the wait. CANCELLED, or NOT_WAITING (no open wait of theirs on this debate).
CREATE OR REPLACE FUNCTION identity.cancel_publish_wait(p_owner_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN 'NOT_WAITING'; END IF;
  UPDATE identity.publish_wait SET outcome = 'CANCELLED', ended_at = clock_timestamp()
  WHERE run_id = p_run_id AND owner_ref = p_owner_ref AND outcome IS NULL;
  RETURN CASE WHEN FOUND THEN 'CANCELLED' ELSE 'NOT_WAITING' END;
END
$$;

-- 4. The sweep (the cross-account marker: the API's system login outside any request) --------------------------------------
-- The open waits whose next try may start, the oldest due first, at most p_limit (1..100):
-- [{run_id, owner_ref, user_id, answer_id, answer_version, tries}].
CREATE OR REPLACE FUNCTION identity.read_publish_waits_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_LIMIT_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', due.run_id, 'owner_ref', due.owner_ref,
      'user_id', due.user_id, 'answer_id', due.answer_id, 'answer_version', due.answer_version, 'tries', due.tries)
      ORDER BY due.next_try_at, due.run_id)
    FROM (SELECT wait.run_id, wait.owner_ref, identity_user.user_id, wait.answer_id, wait.answer_version, wait.tries, wait.next_try_at
      FROM identity.publish_wait AS wait JOIN identity."user" AS identity_user ON identity_user.owner_ref = wait.owner_ref
      WHERE wait.outcome IS NULL AND wait.next_try_at <= clock_timestamp()
      ORDER BY wait.next_try_at, wait.run_id LIMIT p_limit) AS due), '[]'::jsonb);
END
$$;

-- Before a try calls any AI. {outcome, tries}: TAKEN (counted; the next may start 1, 2, 4 … minutes later, at most an hour),
-- NOT_DUE, NOT_WAITING, ENDED (a condition no longer holds: the wait ends so) or GAVE_UP (p_max_tries were made: the wait
-- ends NOT_CHECKED). So no wait is tried more than p_max_tries times, whatever restarts happen between its tries.
CREATE OR REPLACE FUNCTION identity.take_publish_wait_try(p_run_id uuid, p_max_tries integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_wait identity.publish_wait%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_max_tries IS NULL OR p_max_tries NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID';
  END IF;
  SELECT * INTO v_wait FROM identity.publish_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_wait.outcome IS NOT NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_WAITING'); END IF;
  IF v_wait.next_try_at > v_now THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_DUE', 'tries', v_wait.tries); END IF;
  IF NOT identity.publish_wait_holds(p_run_id) THEN
    UPDATE identity.publish_wait SET outcome = 'ENDED', ended_at = v_now WHERE run_id = p_run_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED', 'tries', v_wait.tries);
  END IF;
  IF v_wait.tries >= p_max_tries THEN
    UPDATE identity.publish_wait SET outcome = 'NOT_CHECKED', ended_at = v_now WHERE run_id = p_run_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'GAVE_UP', 'tries', v_wait.tries);
  END IF;
  UPDATE identity.publish_wait SET tries = v_wait.tries + 1,
    next_try_at = v_now + least(pg_catalog.make_interval(mins => (2 ^ least(v_wait.tries, 6))::integer), interval '1 hour')
  WHERE run_id = p_run_id;
  RETURN pg_catalog.jsonb_build_object('outcome', 'TAKEN', 'tries', v_wait.tries + 1);
END
$$;

-- How a try ended the wait, other than by publishing: REFUSED (with the statement of reasons), APPROVAL_REQUIRED, NOT_CHECKED
-- or ENDED. RECORDED, or NOT_WAITING when the wait had already ended (the person stopped it meanwhile).
CREATE OR REPLACE FUNCTION identity.end_publish_wait(p_run_id uuid, p_outcome text, p_refusal jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('REFUSED','APPROVAL_REQUIRED','NOT_CHECKED','ENDED')
    OR (p_outcome = 'REFUSED') <> (p_refusal IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID';
  END IF;
  UPDATE identity.publish_wait SET outcome = p_outcome, ended_at = clock_timestamp(), refusal = p_refusal
  WHERE run_id = p_run_id AND outcome IS NULL;
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'NOT_WAITING' END;
END
$$;

-- 5. The press and the publish steps (the publication tables' owner, as 0137's core functions) ----------------------------------
-- The press keeps the wait while its step-up grant is live: the account, its live session and the unconsumed PUBLISH grant for
-- this debate, read as 0085's core.transition_run_publication reads them. On WAITING the grant is consumed: the row is the
-- person's yes from then on. ALREADY_WAITING and NOT_ALLOWED leave the grant as it was.
CREATE OR REPLACE FUNCTION core.open_publish_wait(p_run_id uuid, p_user_id uuid, p_owner_ref uuid, p_session_id uuid,
  p_grant_token_hash text, p_answer_id text, p_answer_version integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_grant uuid;
  v_outcome text;
BEGIN
  IF p_run_id IS NULL OR p_user_id IS NULL OR p_owner_ref IS NULL OR p_session_id IS NULL OR p_grant_token_hash IS NULL
    OR p_answer_id IS NULL OR pg_catalog.char_length(p_answer_id) NOT BETWEEN 1 AND 200 OR p_answer_version IS NULL OR p_answer_version < 1 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  PERFORM identity.lock_security_subjects(ARRAY[p_user_id]);
  PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR NOT core.run_private_content_is_live(p_run_id) THEN RETURN 'NOT_ALLOWED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user
      WHERE identity_user.user_id = p_user_id AND identity_user.owner_ref = p_owner_ref AND identity_user.state = 'active') THEN
    RETURN 'NOT_ALLOWED';
  END IF;
  PERFORM 1 FROM identity.session AS session
  WHERE session.session_id = p_session_id AND session.user_id = p_user_id
    AND session.revoked_at IS NULL AND session.idle_expires_at > v_now AND session.absolute_expires_at > v_now FOR KEY SHARE;
  IF NOT FOUND THEN RETURN 'NOT_ALLOWED'; END IF;
  SELECT step_grant.step_up_grant_id INTO v_grant FROM identity.step_up_grant AS step_grant
  WHERE step_grant.token_hash = p_grant_token_hash AND step_grant.session_id = p_session_id AND step_grant.user_id = p_user_id
    AND step_grant.action = 'PUBLISH' AND step_grant.target_run_id = p_run_id AND step_grant.target_account_id IS NULL
    AND step_grant.consumed_at IS NULL AND step_grant.issued_at <= v_now AND step_grant.expires_at > v_now
  FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_ALLOWED'; END IF;
  v_outcome := identity.publish_wait_open_internal(p_run_id, p_owner_ref, p_answer_id, p_answer_version);
  IF v_outcome = 'WAITING' THEN
    UPDATE identity.step_up_grant SET consumed_at = v_now WHERE step_up_grant_id = v_grant AND consumed_at IS NULL;
  END IF;
  RETURN v_outcome;
END
$$;

-- Before the key is made, as 0137's core.prepare_free_publication: the reference reserved and the key's intent recorded on
-- the account's newest session row (nothing authenticates by it), so a key made for a publish that then fails is cleaned up by
-- the same reconciler. PREPARED with the token the publish must repeat; NOT_WAITING, ALREADY_PUBLIC, NO_SESSION, COLLISION.
CREATE OR REPLACE FUNCTION core.prepare_waiting_publication(p_run_id uuid, p_publication_ref uuid)
RETURNS TABLE (outcome text, grant_token_hash text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_owner uuid;
  v_user uuid;
  v_session uuid;
  v_now timestamptz := clock_timestamp();
  v_hash text;
BEGIN
  IF p_run_id IS NULL OR p_publication_ref IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID';
  END IF;
  IF core.current_publication_of_run(p_run_id) IS NOT NULL THEN
    RETURN QUERY SELECT 'ALREADY_PUBLIC'::text, NULL::text; RETURN;
  END IF;
  v_owner := identity.claim_publish_wait(p_run_id);
  IF v_owner IS NULL OR NOT core.run_private_content_is_live(p_run_id) THEN
    RETURN QUERY SELECT 'NOT_WAITING'::text, NULL::text; RETURN;
  END IF;
  SELECT identity_user.user_id INTO v_user FROM identity."user" AS identity_user WHERE identity_user.owner_ref = v_owner;
  SELECT session.session_id INTO v_session FROM identity.session AS session WHERE session.user_id = v_user
  ORDER BY session.created_at DESC, session.session_id LIMIT 1;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NO_SESSION'::text, NULL::text; RETURN; END IF;
  v_hash := 'sha256:' || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('publish-wait:' || gen_random_uuid()::text, 'UTF8')), 'hex');
  BEGIN
    INSERT INTO core.publication_ref_tombstone (ref, ref_kind, created_at) VALUES (p_publication_ref, 'publication_ref', v_now);
    INSERT INTO serve.publication_key_provision_intent (publication_ref, run_id, user_id, owner_ref, session_id, grant_token_hash,
      requested_at, expires_at)
    VALUES (p_publication_ref, p_run_id, v_user, v_owner, v_session, v_hash, v_now, v_now + interval '5 minutes');
  EXCEPTION WHEN unique_violation THEN
    RETURN QUERY SELECT 'COLLISION'::text, NULL::text; RETURN;
  END;
  RETURN QUERY SELECT 'PREPARED'::text, v_hash;
END
$$;

-- The waiting debate goes public: the rows 0137's core.publish_free_debate writes, with the one-shot binding made and consumed
-- here, and the wait marked PUBLISHED in the same transaction. PUBLISHED, NOT_WAITING, NO_INTENT (the prepare above expired or
-- failed: nothing written).
CREATE OR REPLACE FUNCTION core.publish_waiting_debate(p_run_id uuid, p_publication_ref uuid, p_grant_token_hash text,
  p_content_ciphertext jsonb, p_presented_at timestamptz) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_owner uuid;
  v_user uuid;
  v_session uuid;
  v_seq bigint;
  v_event uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_audit uuid := gen_random_uuid();
  v_audit_actor uuid := gen_random_uuid();
  v_audit_target uuid := gen_random_uuid();
BEGIN
  IF p_run_id IS NULL OR p_publication_ref IS NULL OR p_grant_token_hash IS NULL OR p_content_ciphertext IS NULL OR p_presented_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLISH_WAIT_INVALID';
  END IF;
  PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  v_owner := identity.claim_publish_wait(p_run_id);
  IF v_owner IS NULL OR NOT core.run_private_content_is_live(p_run_id) THEN RETURN 'NOT_WAITING'; END IF;
  SELECT provision.user_id, provision.session_id INTO v_user, v_session FROM serve.publication_key_provision_intent AS provision
  WHERE provision.publication_ref = p_publication_ref AND provision.run_id = p_run_id AND provision.owner_ref = v_owner
    AND provision.grant_token_hash = p_grant_token_hash AND provision.cleanup_state = 'PREPARED' AND provision.expires_at > v_now
  FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NO_INTENT'; END IF;
  PERFORM identity.lock_security_subjects(ARRAY[v_user]);
  INSERT INTO identity.publication_event_binding (user_id, session_id, run_id, action, grant_id, grant_token_hash,
    visibility_event_id, visibility_actor_ref, audit_id, audit_actor_ref, audit_target_ref, denied_audit_id,
    denied_audit_actor_ref, denied_audit_target_ref, created_at, expires_at)
  VALUES (v_user, v_session, p_run_id, 'PUBLISH', gen_random_uuid(), p_grant_token_hash, v_event, v_actor, v_audit, v_audit_actor,
    v_audit_target, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), v_now, v_now + interval '1 minute');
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
  PERFORM identity.mark_publish_wait_published(p_run_id, p_publication_ref);
  RETURN 'PUBLISHED';
END
$$;

-- 6. Owners, then the grants -------------------------------------------------------------------------------------------------
-- The table and the identity functions take 0115's export owner, as 0137's free_public_ask and its two steps do; the three
-- core functions keep the migrator, who owns the publication tables they write (as 0137's core.prepare_free_publication and
-- core.publish_free_debate) and may call the claim, the mark and the press's own row. The step refuses to apply where the
-- export owner could not read or call what its functions read and call.
-- n1: reviewed gives only the new table and the nine new identity functions 0115's export owner, lets the migrator call three of them, and checks what that owner may read and call; touches no earlier object
DO $publish_wait_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.publish_wait OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY[
    'identity.publish_wait_holds(uuid)',
    'identity.publish_wait_open_internal(uuid,uuid,text,integer)',
    'identity.claim_publish_wait(uuid)',
    'identity.mark_publish_wait_published(uuid,uuid)',
    'identity.read_own_publish_wait(uuid,uuid)',
    'identity.cancel_publish_wait(uuid,uuid)',
    'identity.read_publish_waits_due(integer)',
    'identity.take_publish_wait_try(uuid,integer)',
    'identity.end_publish_wait(uuid,text,jsonb)'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION identity.publish_wait_open_internal(uuid,uuid,text,integer), '
    || 'identity.claim_publish_wait(uuid), identity.mark_publish_wait_published(uuid,uuid) TO %I', current_user);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.account_erasure_request', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_ownership_event', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'serve.private_run_erasure_tombstone', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.run_is_dig(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.current_publication_of_run(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLISH_WAIT_OWNER_UNABLE';
  END IF;
END
$publish_wait_owner$;

-- No role reads or writes the table directly: every access goes through the functions above.
REVOKE ALL ON identity.publish_wait
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.publish_wait_holds(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.publish_wait_open_internal(uuid,uuid,text,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.claim_publish_wait(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.mark_publish_wait_published(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_own_publish_wait(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.cancel_publish_wait(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_publish_waits_due(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.take_publish_wait_try(uuid,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.end_publish_wait(uuid,text,jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.prepare_waiting_publication(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The press, the owner's page and "Stop waiting", on the API's request login inside the owner's own request.
GRANT EXECUTE ON FUNCTION core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_publish_wait(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.cancel_publish_wait(uuid,uuid) TO debateai_billing_runtime;
-- The sweep, on the API's system login outside any request, as 0171 gave the marker the Free debates' own publication.
GRANT EXECUTE ON FUNCTION identity.read_publish_waits_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.take_publish_wait_try(uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.end_publish_wait(uuid,text,jsonb) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.prepare_waiting_publication(uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz) TO debateai_rls_all_accounts;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed (0198 §7's shape) ------------------------------------------
DO $publish_wait_contract$
DECLARE
  v_owner oid;
  v_table regclass := pg_catalog.to_regclass('identity.publish_wait');
  v_name text;
  v_role text;
BEGIN
  SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  IF v_table IS NULL
    OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = v_table) IS DISTINCT FROM v_owner
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'PUBLISH_WAIT_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'PUBLISH_WAIT_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.publish_wait_holds(uuid)', 'identity.publish_wait_open_internal(uuid,uuid,text,integer)',
    'identity.claim_publish_wait(uuid)', 'identity.mark_publish_wait_published(uuid,uuid)',
    'identity.read_own_publish_wait(uuid,uuid)', 'identity.cancel_publish_wait(uuid,uuid)',
    'identity.read_publish_waits_due(integer)', 'identity.take_publish_wait_try(uuid,integer)',
    'identity.end_publish_wait(uuid,text,jsonb)', 'core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer)',
    'core.prepare_waiting_publication(uuid,uuid)', 'core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name LIKE 'core.%' OR p.proowner = v_owner)) THEN
      RAISE EXCEPTION 'PUBLISH_WAIT_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the API's role the press, the page and "Stop waiting", the marker the
    -- sweep; the holds, the press's own row, the claim and the mark are the other functions' own and nobody's to call.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer)' THEN 'debateai_billing_runtime'
          WHEN 'identity.read_own_publish_wait(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'identity.cancel_publish_wait(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'identity.read_publish_waits_due(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.take_publish_wait_try(uuid,integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.end_publish_wait(uuid,text,jsonb)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.prepare_waiting_publication(uuid,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz)' THEN 'debateai_rls_all_accounts'
          ELSE '' END) THEN
        RAISE EXCEPTION 'PUBLISH_WAIT_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
END
$publish_wait_contract$;
