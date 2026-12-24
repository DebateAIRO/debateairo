-- 0292 · What was given back counts when the debate finishes (migrations/lineage/README.md "What was given back counts when the debate finishes
-- (0292)").
--
-- Plain words. When we set a debate aside, its calls come back to the person. When the person continues it and it finishes, they have the whole
-- debate, so what came back counts after all: at the moment it finishes, in the month of that moment, never in the month the calls were made
-- in. This step records that moment, and its readers count by it. They also change two things of 0277's: a waiting debate that is closed because
-- the person's plan changed or their team funding ended keeps its calls counted, like one the person took back; and a month that had ended when
-- this step ran never reads higher because of 0277's rule.
--
--   §1 ledger.set_aside_finish                        when a debate that had been set aside and continued finished: one row, once.
--      ledger.record_set_aside_finish                 its writer, in the transaction that records the debate's work as done.
--      ledger.counted_again_at                        when what one debate had given back counts again (NULL: it does not).
--      ledger.set_aside_finishes                      one person's such debates in a window, with the time before which their calls came back.
--      ledger.read_set_aside_finishes                 the same, on the person's own connection only.
--   §2 core.before_start_given_back_until_v2          0277's rule, and the two closings that keep the calls counted.
--      core.run_question_is_open_again                whether a closed debate's calls may be given to the next one from the same question.
--   §3 identity.before_start_frozen                   the calls whose ended months this step leaves as they were.
--   §4 identity.link_before_start_calls_v2            0277's link, also after the two closings of §2.
--      identity.before_start_calls_v2                 one person's calls before Start that touch a window, each with whether it counts there.
--      identity.read_before_start_spent_v2            0277's subscriber's total, by these rules.
--      identity.read_before_start_given_back_v2       what to subtract from billing.read_internal_grant_spent: also less what counts again.
--      identity.read_run_quota_used_v3                SOME or NONE for one debate, by these rules.
--
-- The rule, for a call of the debate itself and for a call made before its Start alike:
--   not given back                                    it counts at the time it was made.
--   given back (recorded before the bound of 0168,    it counts nowhere until the debate finishes, then once, at the time of the finish. A
--   the last Continue of a set-aside)                 debate set aside twice finishes once, and everything before its last Continue counts then.
--   given back, and the debate fails again, is        it stays given back.
--   ended, is deleted by its person before it
--   finishes, or its answer is taken away by the
--   end-of-debate check
--   bought again because of us (0165's call waiver)   the earlier copy never counts, also after the finish: no call is paid twice.
-- "Finishes" is the debate's work recorded as done with its answer. A debate that finished before this step, or whose end the release before
-- records, has no row here and stays as it was.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new tables and new functions, which the release before never names. 0277's functions stay as they are and are no longer
--                   called by the release of this step.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0168's and 0277's tables: no request role can SELECT the new tables.
--
-- Replay-safe in the repository's form, as 0277. §3's list is taken only by the run that creates its table.
SELECT pg_catalog.set_config('debateai.before_start_frozen_is_new', (pg_catalog.to_regclass('identity.before_start_frozen') IS NULL)::text, false);

-- 1. When a debate that had been set aside finished -------------------------------------------------------------------------------------
-- An id and a time; insert-only, no foreign key, as 0168's Continue of a set-aside.
CREATE TABLE IF NOT EXISTS ledger.set_aside_finish (
  run_id uuid PRIMARY KEY,
  finished_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
SELECT core.install_truncate_guard('ledger.set_aside_finish');
DROP TRIGGER IF EXISTS reject_mutation ON ledger.set_aside_finish;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ledger.set_aside_finish
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- True when it wrote the row. Only for a work item that THIS transaction recorded as done (its row was written by it), so nobody can make an
-- older debate count again later, and only for a debate with a Continue of a set-aside that its person has not deleted. Asked twice, or by two
-- at once, one row.
CREATE OR REPLACE FUNCTION ledger.record_set_aside_finish(p_work_item_id uuid) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  INSERT INTO ledger.set_aside_finish (run_id)
  SELECT item.run_id FROM core.work_item AS item
  WHERE item.work_item_id = p_work_item_id AND item.state = 'DONE' AND item.xmin = pg_catalog.pg_current_xact_id()::xid
    AND EXISTS (SELECT 1 FROM ledger.set_aside_continue AS continued WHERE continued.run_id = item.run_id)
    AND core.run_deleted_by_person_at(item.run_id) IS NULL
  ON CONFLICT (run_id) DO NOTHING;
  RETURN FOUND;
END;
$$;

-- An answer the end-of-debate check took away is no whole debate: what was given back stays given back.
CREATE OR REPLACE FUNCTION ledger.counted_again_at(p_run_id uuid) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT finish.finished_at FROM ledger.set_aside_finish AS finish
  WHERE finish.run_id = p_run_id AND NOT serve.run_removed_by_synthesis_check(p_run_id)
$$;

-- The debates pinned to this person (0084's scope) that finished in [p_from, p_to): a charge of such a debate recorded before `counts_before`
-- counts at `finished_at`.
CREATE OR REPLACE FUNCTION ledger.set_aside_finishes(p_owner uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (run_id uuid, counts_before timestamptz, finished_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT finish.run_id, ledger.spend_waived_until(finish.run_id), finish.finished_at
  FROM ledger.set_aside_finish AS finish JOIN billing.run_charge_scope AS scope ON scope.run_id = finish.run_id
  WHERE scope.owner_ref = p_owner AND finish.finished_at >= p_from AND finish.finished_at < p_to
    AND ledger.counted_again_at(finish.run_id) IS NOT NULL
$$;

-- For packages/budget's subscription readers, on the person's own connection only (0171's rule: 42501 otherwise).
CREATE OR REPLACE FUNCTION ledger.read_set_aside_finishes(p_owner uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (run_id uuid, counts_before timestamptz, finished_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN QUERY SELECT finish.run_id, finish.counts_before, finish.finished_at FROM ledger.set_aside_finishes(p_owner, p_from, p_to) AS finish;
END;
$$;

-- 2. The rule for a call made before Start ----------------------------------------------------------------------------------------------
-- 0277's, but for a debate that waited and was closed because its person's plan changed or their team funding ended: its calls were made for
-- them, so they stay counted, as when the person takes it back; only what a set-aside gave back before a Continue stays given back.
CREATE OR REPLACE FUNCTION core.before_start_given_back_until_v2(p_run_id uuid) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE
    WHEN (SELECT item.state = 'FAILED' AND item.terminal_reason IN ('RUN_SETUP_FAILED:PLAN_CHANGED', 'RUN_SETUP_FAILED:FUNDING_ENDED')
        FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1)
      THEN COALESCE((SELECT max(continued.continued_at) FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id), '-infinity')
    ELSE core.before_start_given_back_until(p_run_id, true)
  END
$$;

-- Whether a debate that waited was closed with its calls still counted: its person took it back, or their plan or team funding ended.
CREATE OR REPLACE FUNCTION core.run_question_is_open_again(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT EXISTS (SELECT 1 FROM core.run_line(p_run_id) AS line JOIN core.work_item AS item ON item.run_id = line.run_id
    WHERE line.newest AND item.state = 'FAILED' AND item.terminal_reason IN ('RUN_SETUP_FAILED:CANCELLED_BY_PERSON',
      'RUN_SETUP_FAILED:PLAN_CHANGED', 'RUN_SETUP_FAILED:FUNDING_ENDED'))
$$;

-- 3. The ended months this step leaves as they were ---------------------------------------------------------------------------------------
-- Where 0168's readers had given a path list's call back and the rule above counts it (a debate its person can still continue, or one closed
-- as in §2), the month it was made in would read higher from now on. A window that had ended at `frozen_at` keeps such a call out for ever;
-- a window still open then follows the rule. A call that comes back later and counts at a finish counts there like any other.
CREATE TABLE IF NOT EXISTS identity.before_start_frozen (
  charge_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  frozen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS before_start_frozen_owner ON identity.before_start_frozen (owner_ref);
SELECT core.install_truncate_guard('identity.before_start_frozen');
DROP TRIGGER IF EXISTS guard_before_start_rows ON identity.before_start_frozen;
CREATE TRIGGER guard_before_start_rows BEFORE UPDATE OR DELETE ON identity.before_start_frozen
FOR EACH ROW EXECUTE FUNCTION identity.guard_before_start_rows();
-- Given here and not in §5: the readers read this table, and the list below is made through one of them.
GRANT SELECT ON identity.before_start_frozen TO debateai_staff_security_owner;

-- 4. The link and the readers -------------------------------------------------------------------------------------------------------------
-- 0277's link word for word but for two names: the debates whose question is open again (§2) and the rule (§2).
CREATE OR REPLACE FUNCTION identity.link_before_start_calls_v2(p_owner uuid, p_try_ref text, p_run_id uuid) RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_first integer;
  v_count integer;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR p_try_ref IS NULL OR p_try_ref !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='BEFORE_START_TRY_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
    IS DISTINCT FROM p_owner THEN
    RETURN 0;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:before-start-link:' || p_owner::text || ':' || p_try_ref, 0));
  v_first := identity.link_pre_start_try(p_owner, p_try_ref, p_run_id);
  INSERT INTO identity.before_start_link (charge_id, link_no, owner_ref, run_id)
  SELECT call.charge_id, COALESCE(newest.link_no, 0) + 1, p_owner, p_run_id
  FROM (SELECT t.charge_id, NULL::uuid AS first_run_id, c.recorded_at FROM identity.ask_clarify_try AS t
      JOIN identity.ask_clarify_charge AS c ON c.charge_id = t.charge_id WHERE t.owner_ref = p_owner AND t.try_ref = p_try_ref
    UNION ALL SELECT t.charge_id, t.run_id, c.recorded_at FROM identity.pre_start_try AS t
      JOIN identity.pre_start_charge AS c ON c.charge_id = t.charge_id WHERE t.owner_ref = p_owner AND t.try_ref = p_try_ref) AS call
  LEFT JOIN LATERAL (SELECT link.link_no, link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = call.charge_id
    ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
  WHERE COALESCE(newest.run_id, call.first_run_id) IS NULL
    OR (core.run_question_is_open_again(COALESCE(newest.run_id, call.first_run_id))
      AND call.recorded_at >= (SELECT core.before_start_given_back_until_v2(line.run_id) FROM core.run_line(COALESCE(newest.run_id, call.first_run_id)) AS line
        WHERE line.newest)
      AND NOT EXISTS (SELECT 1 FROM core.run_line(p_run_id) AS line WHERE line.run_id = COALESCE(newest.run_id, call.first_run_id)));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_first + v_count;
END;
$$;

-- One person's calls before Start that [p_from, p_to) could count: those recorded in it, and those of a debate that finished in it after a
-- set-aside; each once. `counted`: whether the window counts the call, by the time it counts at (the finish for one that had been given back),
-- less what §3 leaves out. `counted_before`: 0277's, what 0168's readers answer for the same window. The rule is read once per debate.
CREATE OR REPLACE FUNCTION identity.before_start_calls_v2(p_owner uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (charge_id uuid, funding_kind text, grant_id uuid, grant_event_id uuid, charge_micros bigint, counted boolean, counted_before boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH finished AS MATERIALIZED (
    SELECT line.run_id FROM ledger.set_aside_finishes(p_owner, p_from, p_to) AS finish CROSS JOIN LATERAL core.run_line(finish.run_id) AS line
  ), touched AS (
    SELECT c.charge_id FROM identity.ask_clarify_charge AS c WHERE c.owner_ref = p_owner AND c.recorded_at >= p_from AND c.recorded_at < p_to
    UNION SELECT c.charge_id FROM identity.pre_start_charge AS c WHERE c.owner_ref = p_owner AND c.recorded_at >= p_from AND c.recorded_at < p_to
    UNION SELECT link.charge_id FROM finished JOIN identity.before_start_link AS link ON link.run_id = finished.run_id
    UNION SELECT t.charge_id FROM finished JOIN identity.pre_start_try AS t ON t.run_id = finished.run_id
  ), calls AS MATERIALIZED (
    SELECT c.charge_id, c.funding_kind, c.internal_grant_id, c.internal_grant_event_id, c.charge_micros, c.recorded_at, newest.run_id, NULL::uuid AS first_run_id
    FROM touched JOIN identity.ask_clarify_charge AS c ON c.charge_id = touched.charge_id AND c.owner_ref = p_owner
    LEFT JOIN LATERAL (SELECT link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = c.charge_id ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
    UNION ALL
    SELECT c.charge_id, c.funding_kind, c.internal_grant_id, c.internal_grant_event_id, c.charge_micros, c.recorded_at, COALESCE(newest.run_id, t.run_id), t.run_id
    FROM touched JOIN identity.pre_start_charge AS c ON c.charge_id = touched.charge_id AND c.owner_ref = p_owner
    LEFT JOIN identity.pre_start_try AS t ON t.charge_id = c.charge_id
    LEFT JOIN LATERAL (SELECT link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = c.charge_id ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
  ), now_given AS MATERIALIZED (
    SELECT given.run_id, core.before_start_given_back_until_v2(line.run_id) AS until, ledger.counted_again_at(line.run_id) AS again_at
    FROM (SELECT DISTINCT calls.run_id FROM calls WHERE calls.run_id IS NOT NULL) AS given CROSS JOIN LATERAL core.run_line(given.run_id) AS line
    WHERE line.newest
  ), first_given AS MATERIALIZED (
    -- 0168's own two conditions, word for word, on 0165's one link.
    SELECT given.run_id, CASE WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = given.run_id AND item.state = 'FAILED')
      AND NOT core.run_pre_start_kept(given.run_id) THEN 'infinity'::timestamptz ELSE ledger.spend_waived_until(given.run_id) END AS until
    FROM (SELECT DISTINCT calls.first_run_id AS run_id FROM calls WHERE calls.first_run_id IS NOT NULL) AS given
  ), dated AS (
    SELECT calls.*, CASE WHEN calls.recorded_at >= COALESCE(now_given.until, '-infinity'::timestamptz) THEN calls.recorded_at ELSE now_given.again_at END AS counts_at,
      calls.recorded_at >= COALESCE(first_given.until, '-infinity'::timestamptz) AS was_counted
    FROM calls LEFT JOIN now_given ON now_given.run_id = calls.run_id LEFT JOIN first_given ON first_given.run_id = calls.first_run_id
  )
  SELECT dated.charge_id, dated.funding_kind, dated.internal_grant_id, dated.internal_grant_event_id, dated.charge_micros,
    COALESCE(dated.counts_at >= p_from AND dated.counts_at < p_to, false)
      AND NOT EXISTS (SELECT 1 FROM identity.before_start_frozen AS frozen WHERE frozen.charge_id = dated.charge_id AND frozen.frozen_at >= p_to),
    dated.was_counted AND dated.recorded_at >= p_from AND dated.recorded_at < p_to
  FROM dated
$$;

-- What the person's own calls before Start take from a subscription's window. On the person's own connection only (0171's rule).
CREATE OR REPLACE FUNCTION identity.read_before_start_spent_v2(p_owner uuid, p_from timestamptz, p_to timestamptz) RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN (SELECT COALESCE(sum(call.charge_micros), 0) FROM identity.before_start_calls_v2(p_owner, p_from, p_to) AS call
    WHERE call.funding_kind = 'SUBSCRIPTION' AND call.counted);
END;
$$;

-- For a team member: what to subtract from billing.read_internal_grant_spent, asked with the same arguments. The calls before Start that total
-- counts and these rules do not, less those they count and it does not, less the calls of a debate itself that count again at its finish in the
-- window (that total leaves them out for ever). Below zero when more counts again than is given back.
CREATE OR REPLACE FUNCTION identity.read_before_start_given_back_v2(p_owner uuid, p_grant uuid, p_event uuid, p_from timestamptz, p_to timestamptz,
  p_total boolean) RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_from timestamptz := CASE WHEN p_total THEN '-infinity'::timestamptz ELSE p_from END;
  v_to timestamptz := CASE WHEN p_total THEN 'infinity'::timestamptz ELSE p_to END;
BEGIN
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN (SELECT COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted_before), 0) - COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted), 0)
      FROM identity.before_start_calls_v2(p_owner, v_from, v_to) AS call
      WHERE call.funding_kind = 'INTERNAL' AND call.grant_id = p_grant AND call.grant_event_id = p_event)
    - (SELECT COALESCE(sum(s.charge_micros), 0) FROM ledger.set_aside_finishes(p_owner, v_from, v_to) AS finish
      JOIN billing.run_charge_scope AS scope ON scope.run_id = finish.run_id
      JOIN ledger.model_spend AS s ON s.run_id = finish.run_id AND s.recorded_at < finish.counts_before
      WHERE scope.funding_kind = 'INTERNAL' AND scope.internal_grant_id = p_grant AND scope.internal_grant_event_id = p_event
        AND s.spend_source IN('RUN','STORY','PATH_REWRITE','INVESTIGATION_REPORT','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
        AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS cw WHERE cw.attempt_id = s.attempt_id));
END;
$$;

-- 0277's identity.read_run_quota_used_v2 by these rules: after a finish every call of the debate counts.
CREATE OR REPLACE FUNCTION identity.read_run_quota_used_v3(p_owner uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_runs uuid[];
  v_newest uuid;
  v_until timestamptz;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner)
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner THEN
    RETURN NULL;
  END IF;
  SELECT pg_catalog.array_agg(line.run_id), (pg_catalog.array_agg(line.run_id) FILTER (WHERE line.newest))[1] INTO v_runs, v_newest
    FROM core.run_line(p_run_id) AS line;
  v_until := CASE WHEN ledger.counted_again_at(v_newest) IS NOT NULL THEN '-infinity'::timestamptz ELSE core.before_start_given_back_until_v2(v_newest) END;
  RETURN CASE
    WHEN EXISTS (SELECT 1 FROM ledger.model_spend AS s WHERE s.run_id = ANY(v_runs) AND s.charge_micros > 0
        AND s.spend_source IN('RUN','STORY','PATH_REWRITE','INVESTIGATION_REPORT','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
        AND (s.recorded_at >= ledger.spend_waived_until(s.run_id) OR ledger.counted_again_at(s.run_id) IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS cw WHERE cw.attempt_id = s.attempt_id))
      OR EXISTS (SELECT 1 FROM identity.before_start_link AS link
        LEFT JOIN identity.ask_clarify_charge AS small ON small.charge_id = link.charge_id
        LEFT JOIN identity.pre_start_charge AS listed ON listed.charge_id = link.charge_id
        WHERE link.run_id = ANY(v_runs)
        AND NOT EXISTS (SELECT 1 FROM identity.before_start_link AS later WHERE later.charge_id = link.charge_id AND later.link_no > link.link_no)
        AND ((small.charge_micros > 0 AND small.recorded_at >= v_until) OR (listed.charge_micros > 0 AND listed.recorded_at >= v_until)))
      OR EXISTS (SELECT 1 FROM identity.pre_start_try AS t JOIN identity.pre_start_charge AS c ON c.charge_id = t.charge_id
        WHERE t.run_id = ANY(v_runs) AND c.charge_micros > 0 AND c.recorded_at >= v_until
        AND NOT EXISTS (SELECT 1 FROM identity.before_start_link AS later WHERE later.charge_id = t.charge_id)) THEN 'SOME'
    ELSE 'NONE'
  END;
END;
$$;

-- §3's list, once: every call 0168's readers leave out and these rules count.
INSERT INTO identity.before_start_frozen (charge_id, owner_ref)
SELECT call.charge_id, person.owner_ref
FROM (SELECT DISTINCT c.owner_ref FROM identity.pre_start_charge AS c) AS person
CROSS JOIN LATERAL identity.before_start_calls_v2(person.owner_ref, '-infinity', 'infinity') AS call
WHERE call.counted AND NOT call.counted_before
  AND pg_catalog.current_setting('debateai.before_start_frozen_is_new', true) = 'true'
ON CONFLICT (charge_id) DO NOTHING;
SELECT pg_catalog.set_config('debateai.before_start_frozen_is_new', 'false', false);

-- 5. Owners, then the grants --------------------------------------------------------------------------------------------------------------
-- As 0277's: the identity table is 0115's export owner's, as the tables beside it. The link and the readers are debateai_staff_security_owner's.
-- The finish's table, its writer and the rule's questions keep the migrator, who owns the runs and the work items, as 0168's.
-- n1: reviewed gives only the new table its owner; touches no earlier object
DO $set_aside_finish_owner$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.before_start_frozen OWNER TO %I', v_owner);
END
$set_aside_finish_owner$;
ALTER FUNCTION ledger.set_aside_finishes(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.link_before_start_calls_v2(uuid,text,uuid) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.before_start_calls_v2(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_run_quota_used_v3(uuid,uuid) OWNER TO debateai_staff_security_owner;

-- The finish's writer is the system login's alone, which records every debate's end; no request may call it. The link and the person's readers
-- ask whose connection it is, and are the shared runtime role's, as 0277's.
REVOKE ALL ON ledger.set_aside_finish FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON identity.before_start_frozen FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION ledger.record_set_aside_finish(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION ledger.counted_again_at(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION ledger.set_aside_finishes(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.before_start_given_back_until_v2(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_question_is_open_again(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.link_before_start_calls_v2(uuid,text,uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.before_start_calls_v2(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_run_quota_used_v3(uuid,uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT SELECT ON ledger.set_aside_finish TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION ledger.record_set_aside_finish(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.counted_again_at(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.before_start_given_back_until_v2(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.run_question_is_open_again(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.link_before_start_calls_v2(uuid,text,uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_run_quota_used_v3(uuid,uuid) TO debateai_runtime;

-- 6. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------------------
DO $set_aside_finish_contract$
DECLARE
  v_role text;
  v_item record;
BEGIN
  FOR v_item IN SELECT * FROM (VALUES ('ledger.set_aside_finish', 'reject_mutation'), ('identity.before_start_frozen', 'guard_before_start_rows')) AS claimed(name, guard) LOOP
    IF pg_catalog.to_regclass(v_item.name) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_item.name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_item.name)
        AND t.tgname = v_item.guard AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
      RAISE EXCEPTION 'SET_ASIDE_FINISH_0292_CONTRACT table %', v_item.name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_item.name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'SET_ASIDE_FINISH_0292_CONTRACT table privilege % %', v_item.name, v_role;
      END IF;
    END LOOP;
  END LOOP;
  -- Every function is a definer pinned to pg_catalog, with exactly the one role beside its owner that may call it, or none.
  FOR v_item IN SELECT * FROM (VALUES
      ('ledger.record_set_aside_finish(uuid)', NULL, 'debateai_rls_all_accounts'),
      ('ledger.counted_again_at(uuid)', NULL, 'debateai_staff_security_owner'),
      ('ledger.set_aside_finishes(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', NULL),
      ('ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('core.before_start_given_back_until_v2(uuid)', NULL, 'debateai_staff_security_owner'),
      ('core.run_question_is_open_again(uuid)', NULL, 'debateai_staff_security_owner'),
      ('identity.link_before_start_calls_v2(uuid,text,uuid)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('identity.before_start_calls_v2(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', NULL),
      ('identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('identity.read_run_quota_used_v3(uuid,uuid)', 'debateai_staff_security_owner', 'debateai_runtime')) AS claimed(signature, owner_role, caller) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_item.signature)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_item.owner_role IS NULL OR pg_catalog.pg_get_userbyid(p.proowner) = v_item.owner_role)
        AND (SELECT pg_catalog.array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee)::text END)
          FROM pg_catalog.aclexplode(p.proacl) AS a WHERE a.grantee <> p.proowner) IS NOT DISTINCT FROM CASE WHEN v_item.caller IS NULL THEN NULL ELSE ARRAY[v_item.caller] END) THEN
      RAISE EXCEPTION 'SET_ASIDE_FINISH_0292_CONTRACT %', v_item.signature;
    END IF;
  END LOOP;
END
$set_aside_finish_contract$;
