-- 0267 · Support hears of a debate whose set-up failed through a fault of ours, and the Owner's AI cost shows what the site paid
-- (migrations/lineage/README.md "Support hears of a set-up fault, and what the site paid (0267)").
--
-- Plain words. Two additions, each beside what is there, none changing it.
--   - A debate can fail right after Start, before any AI is asked, while the API saves the chosen AIs, roles and paths and queues it:
--     its reason is RUN_SETUP_FAILED:<step>. 0257's support email skipped every such failure, because its rule (core.run_stop_is_ours,
--     the API's stopIsOurs) is Continue's, and nobody can continue a debate that never began. That rule stays as it is, so Continue,
--     Reopen and End do not change. The email now asks a second rule: told to support when the stop is ours by 0257's rule, or when it
--     is a set-up failure whose step the API lists as a fault of ours (a write refused, an outage, a time-out, a queue that did not take
--     the job). A set-up failure that is no fault (the plan ended while it waited, an upload removed a choice, funding ended) still
--     sends none. Failures whose email row exists already keep it: nothing is written again.
--   - The Owner's AI cost tab adds up what each debate's calls came to. It now also says how much of that the site paid instead of the
--     person: only what a person's quota would have counted and the site gave back. That is a charge a waiver hands to the site: 0165's
--     call waiver (a call a Continue bought again, the later tries of a late story or report, 0242), 0123's whole-run waiver within
--     0168's bound on either funding (End, an upload's set-aside before its Continue), and a premium run its synthesis check removed from
--     the person's quota. Calls never answered, the answer's safety checks, public reports their writer pays, runs with no charge scope
--     and charges with no debate are not in it. The same rows, the same column and the same sums as the total beside it, read in the
--     same statement, each charge once, so it is never above that total.
--
--   core.run_stop_told_to_support(text,text[],text[])  whether the support mailbox is told of a stop: 0257's run_stop_is_ours with the
--                                      API's lists, or RUN_SETUP_FAILED:<code> with <code> on the API's list of set-up faults. Private.
--   core.claim_run_failure_mails_v2(integer,text[],text[])  0257's two-argument claim, word for word, but rows are written SKIPPED
--                                      (NOT_OURS) by the rule above. The API's system login, outside any request. 0257's two-argument
--                                      claim stays for the release before, and both take the same lock.
--   core.setup_mail_held_internal(), staff.read_setup_mail_held(jsonb,text,boolean)  which set-up failures wait for the day's share,
--                                      for the team's list (the door under 0257's list rule, on the billing role).
--   ledger.ai_cost_site_paid_runs(uuid[],date,date)  what the site paid of some runs' charges, by run: what a person's quota would
--                                      have counted and a waiver gave back. A helper of the two reads below.
--   ledger.read_ai_cost_span_v2(integer,integer)  0207's span read, with site_paid_micros and site_paid_charges in its total (the span's
--                                      waived charges) and in each listed debate (its whole tree's waived charges).
--   ledger.read_ai_cost_debate_v2(uuid)  0207's debate read, with site_paid {charge_micros, charges} over its whole tree.
--   staff.read_ai_cost_v2, staff.read_ai_cost_debate_v2  the Owner's two doors to those reads, behind TEAM_GRANT, as 0207's.
-- Codes, ids, counts and amounts only: nothing a person or a model wrote is read or returned.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: nine new functions, which the release before never calls. No earlier table, column, CHECK,
--                   function or grant changes: 0257's run_stop_is_ours, 0207's two reads and tree walk, 0168's spend_waived_until
--                   and 0126's run_removed_by_synthesis_check are called, not changed; 0257's two-argument claim stays; no stored
--                   email row is written again.
--   reads billing   ledger.ai_cost_site_paid_runs reads billing.run_charge_scope (which run is whose, and how funded), as 0165's
--                   ledger.call_waived_attempts does; it adds no billing relation or function.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0207's and 0257's: no relation is created or granted; the doors answer the Owner only,
--                   the claim only the API's system login.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of signatures no earlier migration defines.

-- 1. Whether the support mailbox is told of a stop ----------------------------------------------------------------------------------
-- The API's stopToldToSupport (apps/api/src/run-continue.ts) word for word: 0257's rule, or a set-up failure (RUN_SETUP_FAILED:, as
-- recorded) whose code is on p_setup_faults (the API's RUN_SETUP_FAULTS). Private, as 0257's.
CREATE OR REPLACE FUNCTION core.run_stop_told_to_support(p_reason text, p_not_ours text[], p_setup_faults text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT core.run_stop_is_ours(p_reason, p_not_ours)
    OR (pg_catalog.starts_with(p_reason, 'RUN_SETUP_FAILED:')
      AND COALESCE(pg_catalog.substr(p_reason, 18) = ANY (p_setup_faults), false))
$$;

-- 2. The support email's claim, with that rule ----------------------------------------------------------------------------------
-- 0257's claim, word for word, with two changes. A failure that has no email row yet is written SKIPPED (NOT_OURS) only when the rule
-- above says support is not told of it. And set-up failures (RUN_SETUP_FAILED:…) have their own share of 0257's 20 claims a UTC day, at
-- most 5, counted from the same claims_that_day, so an outage in which every Start fails never holds back the other failures' emails:
-- one over the share stays QUEUED for a later day (newest first, as every email; after 7 days TOO_OLD). A call looks at no more than
-- the 200 newest due rows; once the day's share is used set-up failures are not among them, so an older failure behind any number of
-- waiting set-up failures is reached by the next sweep at the latest. Every other clause, limit, lock and answer as 0257's.
CREATE OR REPLACE FUNCTION core.claim_run_failure_mails_v2(p_limit integer, p_not_ours text[], p_setup_faults text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_day date := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_room integer;
  v_setup_room integer;
  v_taken integer := 0;
  v_setup boolean;
  v_claimed jsonb := '[]'::jsonb;
  v_row core.run_failure_mail%ROWTYPE;
  v_failure core.run_failure%ROWTYPE;
  v_claim uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_not_ours IS NULL OR p_setup_faults IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURE_MAIL_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:run-failure-mail', 0));
  INSERT INTO core.run_failure_mail (run_id, failure_no, state, skipped_reason, next_try_at)
  SELECT failure.run_id, failure.failure_no,
    CASE WHEN kind.skip IS NULL THEN 'QUEUED' ELSE 'SKIPPED' END, kind.skip, v_now
  FROM core.run_failure AS failure
    CROSS JOIN LATERAL (SELECT CASE
      WHEN failure.outcome = 'NOT_RECORDED' THEN 'NOT_RECORDED'
      WHEN pg_catalog.starts_with(pg_catalog.regexp_replace(failure.code, '^RUNNER_EXECUTION_FAILED:', ''), 'RUN_SET_ASIDE:') THEN 'SET_ASIDE'
      WHEN NOT core.run_stop_told_to_support(failure.code, p_not_ours, p_setup_faults) THEN 'NOT_OURS' END AS skip) AS kind
  WHERE failure.failed_at >= v_now - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM core.run_failure_mail AS mail WHERE mail.run_id = failure.run_id AND mail.failure_no = failure.failure_no)
  ORDER BY failure.failed_at, failure.run_id, failure.failure_no
  ON CONFLICT DO NOTHING;
  UPDATE core.run_failure_mail SET state = 'SKIPPED', skipped_reason = 'TOO_OLD', claim = NULL, claimed_until = NULL
  WHERE state = 'QUEUED' AND queued_at < v_now - interval '7 days' AND (claimed_until IS NULL OR claimed_until <= v_now);
  UPDATE core.run_failure_mail SET state = 'FAILED', claim = NULL, claimed_until = NULL
  WHERE state = 'QUEUED' AND tries >= 8 AND claimed_until <= v_now;
  v_room := 20 - (SELECT COALESCE(pg_catalog.sum(mail.claims_that_day), 0)::integer FROM core.run_failure_mail AS mail WHERE mail.claim_day = v_day);
  IF v_room <= 0 THEN RETURN v_claimed; END IF;
  v_setup_room := 5 - (SELECT COALESCE(pg_catalog.sum(mail.claims_that_day), 0)::integer FROM core.run_failure_mail AS mail
    JOIN core.run_failure AS failure ON failure.run_id = mail.run_id AND failure.failure_no = mail.failure_no
    WHERE mail.claim_day = v_day AND pg_catalog.starts_with(failure.code, 'RUN_SETUP_FAILED:'));
  FOR v_row IN SELECT mail.* FROM core.run_failure_mail AS mail
      JOIN core.run_failure AS failure ON failure.run_id = mail.run_id AND failure.failure_no = mail.failure_no
    WHERE mail.state = 'QUEUED' AND mail.tries < 8 AND mail.next_try_at <= v_now
      AND (mail.claimed_until IS NULL OR mail.claimed_until <= v_now)
      AND (v_setup_room > 0 OR NOT pg_catalog.starts_with(failure.code, 'RUN_SETUP_FAILED:'))
    ORDER BY failure.failed_at DESC, mail.run_id, mail.failure_no DESC LIMIT 200 FOR UPDATE OF mail SKIP LOCKED LOOP
    EXIT WHEN v_taken >= least(p_limit, v_room);
    SELECT pg_catalog.starts_with(failure.code, 'RUN_SETUP_FAILED:') INTO v_setup FROM core.run_failure AS failure
    WHERE failure.run_id = v_row.run_id AND failure.failure_no = v_row.failure_no;
    CONTINUE WHEN v_setup AND v_setup_room <= 0;
    IF v_setup THEN v_setup_room := v_setup_room - 1; END IF;
    v_taken := v_taken + 1;
    v_claim := pg_catalog.gen_random_uuid();
    UPDATE core.run_failure_mail SET claim = v_claim, claimed_until = v_now + interval '5 minutes', claimed_at = v_now, tries = v_row.tries + 1,
      next_try_at = v_now + interval '5 minutes',
      claims_that_day = CASE WHEN claim_day = v_day THEN least(claims_that_day + 1, 8) ELSE 1 END, claim_day = v_day
    WHERE run_id = v_row.run_id AND failure_no = v_row.failure_no;
    SELECT * INTO v_failure FROM core.run_failure AS failure WHERE failure.run_id = v_row.run_id AND failure.failure_no = v_row.failure_no;
    v_claimed := v_claimed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('run_id', v_row.run_id, 'failure_no', v_row.failure_no,
      'claim', v_claim, 'work_item_id', v_failure.work_item_id, 'failed_at', v_failure.failed_at, 'outcome', v_failure.outcome,
      'code', v_failure.code, 'step', v_failure.step, 'path_ref', v_failure.path_ref, 'call_site_key', v_failure.call_site_key,
      'place', v_failure.place, 'facts', core.failed_run_facts_internal(v_row.run_id) - 'owner_ref'));
  END LOOP;
  RETURN v_claimed;
END
$$;

-- 2b. Which set-up failures wait for the day's share, for the team's list ------------------------------------------------------------
-- The set-up failures (RUN_SETUP_FAILED:…) whose email is QUEUED, not claimed this UTC day, while this day's share of 5 claims is used:
-- exactly the ones the claim above holds back today. [{run_id, failure_no}], at most 500, newest first; empty while the share has room.
CREATE OR REPLACE FUNCTION core.setup_mail_held_internal() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH today AS (SELECT (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date AS day),
  used AS (SELECT COALESCE(pg_catalog.sum(mail.claims_that_day), 0) AS claims FROM core.run_failure_mail AS mail
      JOIN core.run_failure AS failure ON failure.run_id = mail.run_id AND failure.failure_no = mail.failure_no
      CROSS JOIN today
    WHERE mail.claim_day = today.day AND pg_catalog.starts_with(failure.code, 'RUN_SETUP_FAILED:'))
  SELECT COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', held.run_id, 'failure_no', held.failure_no)
      ORDER BY held.failed_at DESC, held.run_id, held.failure_no DESC)
    FROM (SELECT mail.run_id, mail.failure_no, failure.failed_at FROM core.run_failure_mail AS mail
        JOIN core.run_failure AS failure ON failure.run_id = mail.run_id AND failure.failure_no = mail.failure_no
        CROSS JOIN today
      WHERE (SELECT used.claims FROM used) >= 5 AND mail.state = 'QUEUED' AND mail.claim_day IS DISTINCT FROM today.day
        AND pg_catalog.starts_with(failure.code, 'RUN_SETUP_FAILED:')
      ORDER BY failure.failed_at DESC, mail.run_id, mail.failure_no DESC LIMIT 500) AS held), '[]'::jsonb)
$$;

-- The team's door to it, under the failed tasks list's own rule (0257's staff.read_failed_tasks): the Owner, or a reader where reading is
-- offered; asked before and after.
CREATE OR REPLACE FUNCTION staff.read_setup_mail_held(p_context jsonb, p_token text, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := core.setup_mail_held_internal();
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- 3. The AI cost reads, with what the site paid ---------------------------------------------------------------------------------
-- Each named run's charges the site took over from a person's quota (given back), added up by run (the runs of one debate's tree, or of
-- a span's charges), only the charges charged in [p_from, p_to] when the two days are given. A charge is in when it is one a person's
-- quota counts and a give-back takes it out of that quota, both read exactly as the month readers read them:
--   one a quota counts: its run has a charge scope (0092) and its source is RUN, STORY, PATH_REWRITE, INVESTIGATION_REPORT, PATH_CLIMB,
--     ANSWER_UPDATE or CONTRIBUTION_CHECK (packages/budget OWNER_SPEND_SOURCES, and 0168's billing.read_internal_grant_spent);
--   given back: 0165's call waiver names its attempt (a call bought again, a late item's later try), or it is inside 0123's waiver before
--     0168's bound (ledger.spend_waived_until: End makes that everything; an upload's set-aside, what ran before its Continue) on either
--     funding, or, on a subscription, its premium run was removed by its synthesis check (the subscription reader leaves the whole run out
--     of the person's quota; the team's reader has no such rule).
-- Never in: a call never answered, a safety check of the answer, a support or check call, a public report (its writer pays it, 0149), a
-- run with no charge scope, a charge with no run. Every source of 0178's closed list is placed (the 0267 test walks them). A helper only
-- the reads below call.
CREATE OR REPLACE FUNCTION ledger.ai_cost_site_paid_runs(p_run_ids uuid[], p_from date, p_to date)
RETURNS TABLE (run_id uuid, charge_micros bigint, charges bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH runs AS (
    SELECT named.run_id, scope.funding_kind,
      CASE WHEN run.plan_tier = 'premium' AND EXISTS (SELECT 1 FROM serve.synthesis_check_result AS checked WHERE checked.run_id = named.run_id)
        THEN serve.run_removed_by_synthesis_check(named.run_id) ELSE false END AS removed,
      EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = named.run_id) AS waived,
      ledger.spend_waived_until(named.run_id) AS waived_until
    FROM (SELECT DISTINCT listed.run_id FROM pg_catalog.unnest(p_run_ids) AS listed(run_id) WHERE listed.run_id IS NOT NULL) AS named
    LEFT JOIN billing.run_charge_scope AS scope ON scope.run_id = named.run_id
    LEFT JOIN core.run AS run ON run.run_id = named.run_id
  )
  SELECT runs.run_id, COALESCE(pg_catalog.sum(spend.charge_micros), 0)::bigint, pg_catalog.count(spend.spend_id)
  FROM runs
  JOIN ledger.model_spend AS spend ON spend.run_id = runs.run_id
  WHERE (p_from IS NULL OR spend.charged_on BETWEEN p_from AND p_to)
    AND runs.funding_kind IS NOT NULL
    AND spend.spend_source IN ('RUN','STORY','PATH_REWRITE','INVESTIGATION_REPORT','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
    AND (EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waived WHERE waived.attempt_id = spend.attempt_id)
      OR (runs.waived AND spend.recorded_at < runs.waived_until)
      OR (runs.funding_kind = 'SUBSCRIPTION' AND runs.removed))
  GROUP BY runs.run_id
$$;

-- 0207's span, then in the same snapshot (a STABLE function) what the site paid: of the span's charges (site_paid_micros and
-- site_paid_charges in its total), and of each listed debate's whole tree, every day, as its charge_micros. Same input checks (0207's
-- read refuses first).
CREATE OR REPLACE FUNCTION ledger.read_ai_cost_span_v2(p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_base jsonb;
  v_from date;
  v_to date;
BEGIN
  v_base := ledger.read_ai_cost_span(p_days, p_limit);
  v_from := (v_base->>'from')::date;
  v_to := (v_base->>'to')::date;
  RETURN v_base
    || pg_catalog.jsonb_build_object('total', (v_base->'total') || (SELECT pg_catalog.jsonb_build_object(
        'site_paid_micros', COALESCE(pg_catalog.sum(paid.charge_micros), 0)::bigint, 'site_paid_charges', COALESCE(pg_catalog.sum(paid.charges), 0)::bigint)
      FROM ledger.ai_cost_site_paid_runs(ARRAY(SELECT DISTINCT spend.run_id FROM ledger.model_spend AS spend
        WHERE spend.charged_on BETWEEN v_from AND v_to AND spend.run_id IS NOT NULL), v_from, v_to) AS paid))
    || pg_catalog.jsonb_build_object('dearest', COALESCE((SELECT pg_catalog.jsonb_agg(line.value || figures.paid ORDER BY line.at)
      FROM pg_catalog.jsonb_array_elements(v_base->'dearest') WITH ORDINALITY AS line(value, at)
      CROSS JOIN LATERAL (SELECT pg_catalog.jsonb_build_object('site_paid_micros', COALESCE(pg_catalog.sum(paid.charge_micros), 0)::bigint,
          'site_paid_charges', COALESCE(pg_catalog.sum(paid.charges), 0)::bigint) AS paid
        FROM ledger.ai_cost_site_paid_runs(ARRAY(SELECT tree.run_id FROM ledger.ai_cost_trees(ARRAY[(line.value->>'root_run_id')::uuid]) AS tree),
          NULL, NULL) AS paid) AS figures), '[]'::jsonb));
END;
$$;

-- 0207's debate, then in the same snapshot site_paid: what the site paid of its whole tree's charges. SQL NULL where 0207's is.
CREATE OR REPLACE FUNCTION ledger.read_ai_cost_debate_v2(p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_base jsonb;
BEGIN
  v_base := ledger.read_ai_cost_debate(p_ref);
  IF v_base IS NULL THEN RETURN NULL; END IF;
  RETURN v_base || pg_catalog.jsonb_build_object('site_paid', (SELECT pg_catalog.jsonb_build_object(
      'charge_micros', COALESCE(pg_catalog.sum(paid.charge_micros), 0)::bigint, 'charges', COALESCE(pg_catalog.sum(paid.charges), 0)::bigint)
    FROM ledger.ai_cost_site_paid_runs(ARRAY(SELECT tree.run_id FROM ledger.ai_cost_trees(ARRAY[(v_base->>'root_run_id')::uuid]) AS tree),
      NULL, NULL) AS paid));
END;
$$;

-- 4. The Owner's two doors ------------------------------------------------------------------------------------------------------
-- 0207's, word for word, on the new reads: TEAM_GRANT (the Owner's alone) asked before anything is read, and again at the end.
CREATE OR REPLACE FUNCTION staff.read_ai_cost_v2(p_context jsonb, p_token text, p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_ai_cost_span_v2(p_days,p_limit);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION staff.read_ai_cost_debate_v2(p_context jsonb, p_token text, p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_ai_cost_debate_v2(p_ref);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

-- 5. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- The rule and the claim get 0257's owner (the owner of core.run_failure), as 0257's own; the two reads keep the migration's owner, as
-- 0207's, and the staff owner may call them; the doors are the staff owner's, on the API's billing role, as 0207's; the claim goes to
-- the cross-account marker, as 0257's.
-- n1: reviewed gives only this step's rule and claim the owner of 0257's objects; touches no earlier object
DO $setup_fault_mail_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass;
  FOREACH v_name IN ARRAY ARRAY['core.run_stop_told_to_support(text,text[],text[])', 'core.claim_run_failure_mails_v2(integer,text[],text[])',
    'core.setup_mail_held_internal()'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$setup_fault_mail_owner$;
ALTER FUNCTION staff.read_ai_cost_v2(jsonb,text,integer,integer) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_setup_mail_held(jsonb,text,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_ai_cost_debate_v2(jsonb,text,uuid) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.run_stop_told_to_support(text,text[],text[]), core.claim_run_failure_mails_v2(integer,text[],text[]),
  core.setup_mail_held_internal(), staff.read_setup_mail_held(jsonb,text,boolean),
  ledger.ai_cost_site_paid_runs(uuid[],date,date), ledger.read_ai_cost_span_v2(integer,integer), ledger.read_ai_cost_debate_v2(uuid),
  staff.read_ai_cost_v2(jsonb,text,integer,integer), staff.read_ai_cost_debate_v2(jsonb,text,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.claim_run_failure_mails_v2(integer,text[],text[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.setup_mail_held_internal() TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_setup_mail_held(jsonb,text,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_span_v2(integer,integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_debate_v2(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_ai_cost_v2(jsonb,text,integer,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_ai_cost_debate_v2(jsonb,text,uuid) TO debateai_billing_runtime;

-- 6. What this step promises, checked when it applies -------------------------------------------------------------------------------
-- Each definer has the pinned path; the claim is the marker's alone, the doors the billing role's alone, the two reads the staff
-- owner's alone, the rule nobody's; the owners may call and read what the bodies use.
DO $setup_fault_mail_contract$
DECLARE
  v_failure_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass);
  v_read_owner oid := (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_cost_span_v2(integer,integer)'::regprocedure);
  v_name text;
  v_role text;
BEGIN
  IF (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.run_stop_told_to_support(text,text[],text[])'::regprocedure) <> v_failure_owner
    OR (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.claim_run_failure_mails_v2(integer,text[],text[])'::regprocedure) <> v_failure_owner
    OR (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.setup_mail_held_internal()'::regprocedure) <> v_failure_owner
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'core.setup_mail_held_internal()', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'staff.ai_work_access_internal(jsonb,text)', 'EXECUTE')
    OR (SELECT p.prosecdef OR p.provolatile <> 'i' FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.run_stop_told_to_support(text,text[],text[])'::regprocedure)
    OR (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_cost_debate_v2(uuid)'::regprocedure) <> v_read_owner
    OR (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.ai_cost_site_paid_runs(uuid[],date,date)'::regprocedure) <> v_read_owner
    OR NOT pg_catalog.has_function_privilege(v_failure_owner, 'core.run_stop_is_ours(text,text[])', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_failure_owner, 'core.failed_run_facts_internal(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_read_owner, 'ledger.read_ai_cost_span(integer,integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_read_owner, 'ledger.read_ai_cost_debate(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_read_owner, 'ledger.ai_cost_trees(uuid[])', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_read_owner, 'ledger.spend_waived_until(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_read_owner, 'ledger.model_spend', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_read_owner, 'ledger.model_spend_waiver', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_read_owner, 'ledger.model_spend_call_waiver', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_read_owner, 'billing.run_charge_scope', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_read_owner, 'serve.synthesis_check_result', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_read_owner, 'serve.run_removed_by_synthesis_check(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_cost_span_v2(integer,integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_cost_debate_v2(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'staff.require_http_authority(jsonb,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['core.claim_run_failure_mails_v2(integer,text[],text[])', 'core.setup_mail_held_internal()',
    'staff.read_setup_mail_held(jsonb,text,boolean)', 'ledger.ai_cost_site_paid_runs(uuid[],date,date)',
    'ledger.read_ai_cost_span_v2(integer,integer)',
    'ledger.read_ai_cost_debate_v2(uuid)', 'staff.read_ai_cost_v2(jsonb,text,integer,integer)', 'staff.read_ai_cost_debate_v2(jsonb,text,uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'core.run_stop_told_to_support(text,text[],text[])', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'core.claim_run_failure_mails_v2(integer,text[],text[])', 'EXECUTE') <> (v_role = 'debateai_rls_all_accounts')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.ai_cost_site_paid_runs(uuid[],date,date)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'core.setup_mail_held_internal()', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_setup_mail_held(jsonb,text,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_cost_span_v2(integer,integer)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_cost_debate_v2(uuid)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_cost_v2(jsonb,text,integer,integer)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_cost_debate_v2(jsonb,text,uuid)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SETUP_FAULT_MAIL_SITE_PAID_0267_DRIFT';
    END IF;
  END LOOP;
END
$setup_fault_mail_contract$;
