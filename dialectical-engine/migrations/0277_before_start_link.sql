-- 0277 · What was made before Start comes back when we stop the debate (migrations/lineage/README.md "What was made before Start comes back
-- when we stop the debate (0277)").
--
-- Plain words. Before a debate or a dig exists, small AI calls already work for the person: the clarifying questions, and a dig's brief. Each
-- counts in the person's quota the moment it is made (0144's charge), and it stays counted when the person never starts. When WE stop the
-- debate they were for, they are given back. Until now they could not be: their rows name no question and no debate. The calls that suggest
-- the paths have had both since 0165. This step adds the same for the small calls, and the readers that give both back. Nothing calls it yet.
--
--   §1 identity.ask_clarify_try                       which question a small call was made for.
--      identity.before_start_link                     the debate a call before Start was given to, each time it was; the newest counts.
--   §2 identity.record_ask_clarify_try_charge         0144's writer and the question's row in one transaction, or neither.
--   §3 core.run_line                                  the runs one waiting debate has been: a debate that waits through an upload is re-admitted
--                                                     as a new run (0123's core.run_supersession), and its calls stay linked to the old one.
--      core.before_start_given_back_until             THE RULE: a call made before Start and recorded before this time is given back.
--      core.run_stop_is_the_persons                   the codes of a stop that is the person's own act.
--      core.run_deleted_by_person_at                  when the person deleted the debate.
--      core.run_cancelled_by_person                   whether the person took the debate back before it started.
--   §4 identity.link_before_start_calls               at Start: that question's calls, given to the person's new debate or dig.
--   §5 identity.before_start_calls                    one person's calls before Start in a window, each with whether it counts.
--      identity.read_before_start_spent               a subscriber's total of them (for 0144's and 0158's two readers together).
--      identity.read_before_start_given_back          a team member's: what to subtract from billing.read_internal_grant_spent.
--      staff.read_team_before_start_given_back        the whole team's: what to subtract from staff.read_team_internal_spent.
--      identity.read_run_quota_used_v2                0168's SOME or NONE for one debate, with the small calls and the re-admitted runs.
--
-- What is given back, by what happened to the debate (its newest run):
--   never set up, or its stored paths can never run   everything made before Start, for good: it can never continue.
--   set aside by an update, or stopped with the       everything recorded before the set-aside (0168's bound), also after the person
--   quota given back (one company left)               continues it.
--   ended by the team or the site (0261)              everything, for good.
--   stopped on our side and can still continue        nothing: Continue uses what they made.
--   stopped at a limit (the person's quota, the       nothing: it is not a stop on our side, and no Continue is offered for it. For both of
--   debate's own, the site's day)                     these 0168's readers, unchanged, give a path list back when the debate keeps no chosen
--                                                     paths (0165's rule).
--   taken back by the person while it waited          nothing. The question goes back to them with its paths, so its calls may be given to
--   (RUN_SETUP_FAILED:CANCELLED_BY_PERSON)            the next debate they start from it, and that debate then decides.
--   deleted by the person                             what we had given back before stays given back; nothing more is, whatever becomes of
--                                                     the run afterwards.
--   anything else                                     nothing: never started, waiting, running or finished.
-- A give-back counts in the window the call was made in, as 0165's, so the current month is not credited for an older call. A month that has
-- ended may be lowered by a give-back of ours, never raised: a stop gives a call back only when that debate never runs again, a set-aside's
-- give-back outlives its Continue (0168's bound), and a call given back is not moved to another debate (§4). One instant is outside the rule:
-- a stop of ours written while the person's Delete of the same debate is being written is read as ours until that Delete commits, then as
-- after it. The site's day keeps every call.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new tables and new functions, which the release before never names. No earlier table, column, index, trigger, function
--                   or grant changes: 0144's writer and the readers of 0144, 0158, 0165 and 0168 stay as they are, so every total the
--                   release before reads is the same, and a call it records has no row here and counts as before.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0165's table: no request role can SELECT the new tables.
--
-- Replay-safe in the repository's form, as 0165.

-- 1. The question of each small call, and the debate each call was given to -------------------------------------------------------------
-- Ids and times only: the reference is a keyed hash the API makes of a random id, never of the question's words. An erased account takes its
-- rows, as it takes the charges.
CREATE TABLE IF NOT EXISTS identity.ask_clarify_try (
  charge_id uuid PRIMARY KEY REFERENCES identity.ask_clarify_charge(charge_id) ON DELETE CASCADE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  try_ref text NOT NULL CONSTRAINT ask_clarify_try_ref_check CHECK (try_ref ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS ask_clarify_try_question ON identity.ask_clarify_try (owner_ref, try_ref);
SELECT core.install_truncate_guard('identity.ask_clarify_try');

-- One row each time a call was given to a debate: a small call's (0144) from its first Start, a path list's (0158) only from its second,
-- for 0165's own row holds the first and can never change. The highest number is the debate the call belongs to. No foreign key to the
-- charges: they are two tables, whose rows leave only with their account, as these do.
CREATE TABLE IF NOT EXISTS identity.before_start_link (
  charge_id uuid NOT NULL,
  link_no integer NOT NULL CONSTRAINT before_start_link_no_check CHECK (link_no BETWEEN 1 AND 10000),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT before_start_link_pkey PRIMARY KEY (charge_id, link_no)
);
CREATE INDEX IF NOT EXISTS before_start_link_run ON identity.before_start_link (run_id);
CREATE INDEX IF NOT EXISTS before_start_link_owner ON identity.before_start_link (owner_ref);
SELECT core.install_truncate_guard('identity.before_start_link');

-- Append-only, both: no UPDATE; no DELETE but of a deleted account's rows (the cascade).
CREATE OR REPLACE FUNCTION identity.guard_before_start_rows() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = OLD.owner_ref) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='BEFORE_START_APPEND_ONLY';
END;
$$;

DROP TRIGGER IF EXISTS guard_before_start_rows ON identity.ask_clarify_try;
CREATE TRIGGER guard_before_start_rows BEFORE UPDATE OR DELETE ON identity.ask_clarify_try
FOR EACH ROW EXECUTE FUNCTION identity.guard_before_start_rows();
DROP TRIGGER IF EXISTS guard_before_start_rows ON identity.before_start_link;
CREATE TRIGGER guard_before_start_rows BEFORE UPDATE OR DELETE ON identity.before_start_link
FOR EACH ROW EXECUTE FUNCTION identity.guard_before_start_rows();

-- 2. The writer of a small call with its question -------------------------------------------------------------------------------------
-- 0144's writer, then the row when the charge was recorded (a person who is gone: GONE, and no row). Refuses (23514) a reference that is not
-- 64 lower-case hex characters; 0144's writer refuses the rest, and decides whose quota it is, as before.
CREATE OR REPLACE FUNCTION identity.record_ask_clarify_try_charge(p_charge_id uuid, p_owner uuid, p_grant uuid, p_event uuid, p_provider_ref text,
  p_charged_on date, p_charge_micros bigint, p_input_tokens bigint, p_output_tokens bigint, p_try_ref text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_outcome text;
BEGIN
  IF p_try_ref IS NULL OR p_try_ref !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='BEFORE_START_TRY_INVALID';
  END IF;
  v_outcome := identity.record_ask_clarify_charge(p_charge_id, p_owner, p_grant, p_event, p_provider_ref, p_charged_on, p_charge_micros,
    p_input_tokens, p_output_tokens);
  IF v_outcome = 'RECORDED' THEN
    INSERT INTO identity.ask_clarify_try (charge_id, owner_ref, try_ref) VALUES (p_charge_id, p_owner, p_try_ref);
  END IF;
  RETURN v_outcome;
END;
$$;

-- 3. The debate a call belongs to now, and the rule -----------------------------------------------------------------------------------
-- Every run one debate has been, the run asked for included, and which of them is the newest (the one nothing superseded). A run that was
-- never re-admitted is its own line. 0123 allows one edge out of a run and one into it, both of the same person, and no circle.
CREATE OR REPLACE FUNCTION core.run_line(p_run_id uuid) RETURNS TABLE (run_id uuid, newest boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH RECURSIVE line (run_id) AS (
    SELECT p_run_id WHERE p_run_id IS NOT NULL
    UNION
    SELECT CASE WHEN edge.old_run_id = line.run_id THEN edge.new_run_id ELSE edge.old_run_id END
    FROM line JOIN core.run_supersession AS edge ON edge.old_run_id = line.run_id OR edge.new_run_id = line.run_id)
  SELECT line.run_id, NOT EXISTS (SELECT 1 FROM core.run_supersession AS onward WHERE onward.old_run_id = line.run_id) FROM line
$$;

-- The stops that are the person's own act, by their exact codes: they took a waiting debate back, or their Delete stopped it. No code writes
-- any of them yet; whatever stops a debate for its person must record one of these, or this rule would read the stop as ours. It must record
-- it only for work that still waits or runs: written over a set-aside of ours, it would take that give-back away.
CREATE OR REPLACE FUNCTION core.run_stop_is_the_persons(p_terminal_reason text) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(p_terminal_reason IN ('RUN_SETUP_FAILED:CANCELLED_BY_PERSON', 'RUN_SETUP_FAILED:DELETED_BY_PERSON', 'DELETED_BY_PERSON',
    'RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON'), false)
$$;

-- When the person deleted this run's debate (NULL: they did not). Their Delete writes this record in the transaction that marks the run, and
-- it leaves only with the account. A run the site erased (the end-of-debate check, a closed private copy) has another record and none here.
CREATE OR REPLACE FUNCTION core.run_deleted_by_person_at(p_run_id uuid) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT min(binding.created_at) FROM identity.private_erasure_audit_binding AS binding WHERE binding.run_id = p_run_id
$$;

-- For exactly this run: a call made before its Start and recorded before this time is given back ('-infinity': none is, 'infinity': all are).
-- All are when the debate was never set up or its stored paths can never run (both final, never continued), else 0168's bound, which 0261
-- makes 'infinity' once the debate is ended. A debate that failed otherwise so keeps them counted. p_lists says which kind is asked about, the
-- path list's calls (true) or the small ones (false): the answer is the same for both.
-- A stop that is the person's own act gives nothing back, of either kind, also when a give-back is recorded with it or after it
-- (ledger.model_spend_waiver, ledger.run_end_waiver): only what a set-aside gave back before a Continue stays given back. After the person's
-- Delete only what we stopped before it counts as our stop: what was given back stays given back, and nothing that happens to the run
-- afterwards gives anything back. The last lines are 0261's ledger.spend_waived_until as it stood at the Delete. A failure with no time on
-- record is read as before it, so that a Delete never makes a person's total rise.
CREATE OR REPLACE FUNCTION core.before_start_given_back_until(p_run_id uuid, p_lists boolean) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE
    WHEN (SELECT item.state = 'FAILED' AND core.run_stop_is_the_persons(item.terminal_reason) FROM core.work_item AS item
        WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1)
      THEN COALESCE((SELECT max(continued.continued_at) FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id), '-infinity')
    WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = p_run_id AND item.state = 'FAILED'
      AND COALESCE(item.failed_at < deleted.at, true)
      AND (item.terminal_reason LIKE 'RUN_SETUP_FAILED:%'
        OR item.terminal_reason IN ('PATHS_SET_MISSING', 'START_MENU_INVALID', 'PATHS_OVER_RECEIPT'))) THEN 'infinity'::timestamptz
    WHEN deleted.at IS NULL THEN ledger.spend_waived_until(p_run_id)
    WHEN EXISTS (SELECT 1 FROM ledger.run_end_waiver AS ended WHERE ended.run_id = p_run_id AND ended.recorded_at < deleted.at) THEN 'infinity'::timestamptz
    WHEN NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = p_run_id AND waiver.recorded_at < deleted.at) THEN '-infinity'::timestamptz
    WHEN NOT EXISTS (SELECT 1 FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id) THEN 'infinity'::timestamptz
    WHEN EXISTS (SELECT 1 FROM (SELECT item.state, item.terminal_reason, item.failed_at FROM core.work_item AS item WHERE item.run_id = p_run_id
        ORDER BY item.created_at_seq DESC LIMIT 1) AS newest
      WHERE newest.state = 'FAILED' AND COALESCE(newest.failed_at < deleted.at, true)
        AND (newest.terminal_reason LIKE 'RUN_SET_ASIDE:%' OR newest.terminal_reason LIKE 'RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:%')) THEN 'infinity'::timestamptz
    ELSE (SELECT max(continued.continued_at) FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id)
  END
  FROM (SELECT core.run_deleted_by_person_at(p_run_id) AS at) AS deleted
$$;

-- Whether the person took this debate back while it waited (its newest run's own code, exactly).
CREATE OR REPLACE FUNCTION core.run_cancelled_by_person(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT EXISTS (SELECT 1 FROM core.run_line(p_run_id) AS line JOIN core.work_item AS item ON item.run_id = line.run_id
    WHERE line.newest AND item.state = 'FAILED' AND item.terminal_reason = 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON')
$$;

-- 4. The link at Start ----------------------------------------------------------------------------------------------------------------
-- Asked on the person's own connection (0171's rule: 42501 otherwise), and for their own debate or dig only (its latest owner; another's, or
-- none: 0, nothing given). Of the calls made for that question it gives the debate those no debate has, the path list's by 0165's own link,
-- and those whose debate the person took back before it started. A call another debate used stays that debate's, so a debate that finished
-- never gives its calls back because a later one from the same question was stopped. A call we had given back before the person took its
-- debate back stays there, given back: moved to a new debate it would count again. Asked again for the same debate it takes only what is
-- still open, such as a call recorded after Start. Two Starts of one question at once are taken one after the other.
CREATE OR REPLACE FUNCTION identity.link_before_start_calls(p_owner uuid, p_try_ref text, p_run_id uuid) RETURNS integer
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
  FROM (SELECT t.charge_id, NULL::uuid AS first_run_id, false AS lists, c.recorded_at FROM identity.ask_clarify_try AS t
      JOIN identity.ask_clarify_charge AS c ON c.charge_id = t.charge_id WHERE t.owner_ref = p_owner AND t.try_ref = p_try_ref
    UNION ALL SELECT t.charge_id, t.run_id, true, c.recorded_at FROM identity.pre_start_try AS t
      JOIN identity.pre_start_charge AS c ON c.charge_id = t.charge_id WHERE t.owner_ref = p_owner AND t.try_ref = p_try_ref) AS call
  LEFT JOIN LATERAL (SELECT link.link_no, link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = call.charge_id
    ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
  WHERE COALESCE(newest.run_id, call.first_run_id) IS NULL
    OR (core.run_cancelled_by_person(COALESCE(newest.run_id, call.first_run_id))
      AND call.recorded_at >= (SELECT core.before_start_given_back_until(line.run_id, call.lists) FROM core.run_line(COALESCE(newest.run_id, call.first_run_id)) AS line
        WHERE line.newest)
      AND NOT EXISTS (SELECT 1 FROM core.run_line(p_run_id) AS line WHERE line.run_id = COALESCE(newest.run_id, call.first_run_id)));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_first + v_count;
END;
$$;

-- 5. The readers ----------------------------------------------------------------------------------------------------------------------
-- One person's calls before Start recorded in [p_from, p_to): the small calls (0144) and the path list's (0158), whoever pays for them.
-- `counted` is this step's rule, read on the newest run of the debate each was given to; `counted_before` is what 0168's readers answer for
-- the same call: always for a small call, and for a path list's by its first run alone. The rule is read once per debate, not once per call.
CREATE OR REPLACE FUNCTION identity.before_start_calls(p_owner uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (funding_kind text, grant_id uuid, grant_event_id uuid, charge_micros bigint, counted boolean, counted_before boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH calls AS (
    SELECT c.funding_kind, c.internal_grant_id, c.internal_grant_event_id, c.charge_micros, c.recorded_at, newest.run_id, NULL::uuid AS first_run_id, false AS lists
    FROM identity.ask_clarify_charge AS c
    LEFT JOIN LATERAL (SELECT link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = c.charge_id ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
    WHERE c.owner_ref = p_owner AND c.recorded_at >= p_from AND c.recorded_at < p_to
    UNION ALL
    SELECT c.funding_kind, c.internal_grant_id, c.internal_grant_event_id, c.charge_micros, c.recorded_at, COALESCE(newest.run_id, t.run_id), t.run_id, true
    FROM identity.pre_start_charge AS c LEFT JOIN identity.pre_start_try AS t ON t.charge_id = c.charge_id
    LEFT JOIN LATERAL (SELECT link.run_id FROM identity.before_start_link AS link WHERE link.charge_id = c.charge_id ORDER BY link.link_no DESC LIMIT 1) AS newest ON true
    WHERE c.owner_ref = p_owner AND c.recorded_at >= p_from AND c.recorded_at < p_to
  ), now_given AS MATERIALIZED (
    SELECT given.run_id, given.lists,
      (SELECT core.before_start_given_back_until(line.run_id, given.lists) FROM core.run_line(given.run_id) AS line WHERE line.newest) AS until
    FROM (SELECT DISTINCT calls.run_id, calls.lists FROM calls WHERE calls.run_id IS NOT NULL) AS given
  ), first_given AS MATERIALIZED (
    -- 0168's own two conditions, word for word, on 0165's one link.
    SELECT given.run_id, CASE WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = given.run_id AND item.state = 'FAILED')
      AND NOT core.run_pre_start_kept(given.run_id) THEN 'infinity'::timestamptz ELSE ledger.spend_waived_until(given.run_id) END AS until
    FROM (SELECT DISTINCT calls.first_run_id AS run_id FROM calls WHERE calls.first_run_id IS NOT NULL) AS given
  )
  SELECT calls.funding_kind, calls.internal_grant_id, calls.internal_grant_event_id, calls.charge_micros,
    calls.recorded_at >= COALESCE(now_given.until, '-infinity'::timestamptz),
    calls.recorded_at >= COALESCE(first_given.until, '-infinity'::timestamptz)
  FROM calls LEFT JOIN now_given ON now_given.run_id = calls.run_id AND now_given.lists = calls.lists
  LEFT JOIN first_given ON first_given.run_id = calls.first_run_id
$$;

-- What the person's own calls before Start took from a subscription's window: identity.read_ask_clarify_spent and
-- identity.read_pre_start_spent together, less what is given back. On the person's own connection only (0171's rule).
CREATE OR REPLACE FUNCTION identity.read_before_start_spent(p_owner uuid, p_from timestamptz, p_to timestamptz) RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN (SELECT COALESCE(sum(call.charge_micros), 0) FROM identity.before_start_calls(p_owner, p_from, p_to) AS call
    WHERE call.funding_kind = 'SUBSCRIPTION' AND call.counted);
END;
$$;

-- For a team member, whose total (billing.read_internal_grant_spent, same arguments) this step may not restate: what to subtract from it. The
-- calls that total counts and this step gives back, less any it leaves out and this step counts. On the person's own connection only.
CREATE OR REPLACE FUNCTION identity.read_before_start_given_back(p_owner uuid, p_grant uuid, p_event uuid, p_from timestamptz, p_to timestamptz,
  p_total boolean) RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT identity.request_owner_matches(p_owner) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN (SELECT COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted_before), 0) - COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted), 0)
    FROM identity.before_start_calls(p_owner, CASE WHEN p_total THEN '-infinity'::timestamptz ELSE p_from END,
      CASE WHEN p_total THEN 'infinity'::timestamptz ELSE p_to END) AS call
    WHERE call.funding_kind = 'INTERNAL' AND call.grant_id = p_grant AND call.grant_event_id = p_event);
END;
$$;

-- The same for the whole team's month (staff.read_team_internal_spent, same arguments), for the definers that read that total: it is a team
-- amount, so no login may call it (0171 took the total itself from the runtime role).
CREATE OR REPLACE FUNCTION staff.read_team_before_start_given_back(p_from timestamptz, p_to timestamptz) RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted_before), 0) - COALESCE(sum(call.charge_micros) FILTER (WHERE call.counted), 0)
  FROM (SELECT c.owner_ref FROM identity.ask_clarify_charge AS c WHERE c.funding_kind = 'INTERNAL' AND c.recorded_at >= p_from AND c.recorded_at < p_to
    UNION SELECT c.owner_ref FROM identity.pre_start_charge AS c WHERE c.funding_kind = 'INTERNAL' AND c.recorded_at >= p_from AND c.recorded_at < p_to) AS member
  CROSS JOIN LATERAL identity.before_start_calls(member.owner_ref, p_from, p_to) AS call
  WHERE call.funding_kind = 'INTERNAL'
$$;

-- identity.read_run_quota_used (0168) for the whole line of the debate's runs: SOME when a charge of its own counts, or a call before Start
-- that belongs to it is not given back; NONE otherwise. NULL when the debate is not the person's, or the connection is not theirs.
CREATE OR REPLACE FUNCTION identity.read_run_quota_used_v2(p_owner uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_runs uuid[];
  v_newest uuid;
  v_small_until timestamptz;
  v_lists_until timestamptz;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner)
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner THEN
    RETURN NULL;
  END IF;
  SELECT pg_catalog.array_agg(line.run_id), (pg_catalog.array_agg(line.run_id) FILTER (WHERE line.newest))[1] INTO v_runs, v_newest
    FROM core.run_line(p_run_id) AS line;
  v_small_until := core.before_start_given_back_until(v_newest, false);
  v_lists_until := core.before_start_given_back_until(v_newest, true);
  RETURN CASE
    WHEN EXISTS (SELECT 1 FROM ledger.model_spend AS s WHERE s.run_id = ANY(v_runs) AND s.charge_micros > 0
        AND s.spend_source IN('RUN','STORY','PATH_REWRITE','INVESTIGATION_REPORT','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
        AND s.recorded_at >= ledger.spend_waived_until(s.run_id)
        AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS cw WHERE cw.attempt_id = s.attempt_id))
      OR EXISTS (SELECT 1 FROM identity.before_start_link AS link
        LEFT JOIN identity.ask_clarify_charge AS small ON small.charge_id = link.charge_id
        LEFT JOIN identity.pre_start_charge AS listed ON listed.charge_id = link.charge_id
        WHERE link.run_id = ANY(v_runs)
        AND NOT EXISTS (SELECT 1 FROM identity.before_start_link AS later WHERE later.charge_id = link.charge_id AND later.link_no > link.link_no)
        AND ((small.charge_micros > 0 AND small.recorded_at >= v_small_until) OR (listed.charge_micros > 0 AND listed.recorded_at >= v_lists_until)))
      OR EXISTS (SELECT 1 FROM identity.pre_start_try AS t JOIN identity.pre_start_charge AS c ON c.charge_id = t.charge_id
        WHERE t.run_id = ANY(v_runs) AND c.charge_micros > 0 AND c.recorded_at >= v_lists_until
        AND NOT EXISTS (SELECT 1 FROM identity.before_start_link AS later WHERE later.charge_id = t.charge_id)) THEN 'SOME'
    ELSE 'NONE'
  END;
END;
$$;

-- 6. Owners, then the grants ------------------------------------------------------------------------------------------------------------
-- The tables and their guard are 0115's export owner's, as 0144's charge table and 0165's. The writer, the link and the readers are
-- debateai_staff_security_owner's, as 0144's writer and 0168's readers: it reads what they read already. §3's three keep the migrator, who owns
-- the runs, the work items and the re-admissions; no role but the readers' owner may call them.
-- n1: reviewed gives only the new tables and their guard their owner; touches no earlier object
DO $before_start_link_owner$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.ask_clarify_try OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER TABLE identity.before_start_link OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.guard_before_start_rows() OWNER TO %I', v_owner);
END
$before_start_link_owner$;
ALTER FUNCTION identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.link_before_start_calls(uuid,text,uuid) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.before_start_calls(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_before_start_spent(uuid,timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_team_before_start_given_back(timestamptz,timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION identity.read_run_quota_used_v2(uuid,uuid) OWNER TO debateai_staff_security_owner;

-- The writer takes the person it is handed, so it is the system login's alone, as 0171 made 0144's. The link and the person's three readers ask
-- whose connection it is, and are the shared runtime role's, as the readers beside them.
REVOKE ALL ON identity.ask_clarify_try FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON identity.before_start_link FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.guard_before_start_rows() FROM PUBLIC;
REVOKE ALL ON FUNCTION identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.link_before_start_calls(uuid,text,uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_line(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_stop_is_the_persons(text) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_deleted_by_person_at(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_cancelled_by_person(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.before_start_given_back_until(uuid,boolean) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.before_start_calls(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_before_start_spent(uuid,timestamptz,timestamptz) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION staff.read_team_before_start_given_back(timestamptz,timestamptz) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_run_quota_used_v2(uuid,uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT SELECT, INSERT ON identity.ask_clarify_try TO debateai_staff_security_owner;
GRANT SELECT, INSERT ON identity.before_start_link TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.run_line(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.run_cancelled_by_person(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.before_start_given_back_until(uuid,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.link_before_start_calls(uuid,text,uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_before_start_spent(uuid,timestamptz,timestamptz) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_run_quota_used_v2(uuid,uuid) TO debateai_runtime;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -------------------------------------------------------------------------
DO $before_start_link_contract$
DECLARE
  v_role text;
  v_name text;
  v_item record;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.ask_clarify_try', 'identity.before_start_link'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'guard_before_start_rows' AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
      RAISE EXCEPTION 'BEFORE_START_LINK_0277_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'BEFORE_START_LINK_0277_CONTRACT table privilege % %', v_name, v_role;
      END IF;
    END LOOP;
  END LOOP;
  -- Every function is a definer pinned to pg_catalog, with exactly the one role beside its owner that may call it, or none.
  FOR v_item IN SELECT * FROM (VALUES
      ('core.run_stop_is_the_persons(text)', NULL, NULL),
      ('core.run_deleted_by_person_at(uuid)', NULL, NULL),
      ('core.run_line(uuid)', NULL, 'debateai_staff_security_owner'),
      ('core.before_start_given_back_until(uuid,boolean)', NULL, 'debateai_staff_security_owner'),
      ('core.run_cancelled_by_person(uuid)', NULL, 'debateai_staff_security_owner'),
      ('identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text)', 'debateai_staff_security_owner', 'debateai_rls_all_accounts'),
      ('identity.link_before_start_calls(uuid,text,uuid)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('identity.before_start_calls(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', NULL),
      ('identity.read_before_start_spent(uuid,timestamptz,timestamptz)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean)', 'debateai_staff_security_owner', 'debateai_runtime'),
      ('staff.read_team_before_start_given_back(timestamptz,timestamptz)', 'debateai_staff_security_owner', NULL),
      ('identity.read_run_quota_used_v2(uuid,uuid)', 'debateai_staff_security_owner', 'debateai_runtime')) AS claimed(signature, owner_role, caller) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_item.signature)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_item.owner_role IS NULL OR pg_catalog.pg_get_userbyid(p.proowner) = v_item.owner_role)
        AND (SELECT pg_catalog.array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee)::text END)
          FROM pg_catalog.aclexplode(p.proacl) AS a WHERE a.grantee <> p.proowner) IS NOT DISTINCT FROM CASE WHEN v_item.caller IS NULL THEN NULL ELSE ARRAY[v_item.caller] END) THEN
      RAISE EXCEPTION 'BEFORE_START_LINK_0277_CONTRACT %', v_item.signature;
    END IF;
  END LOOP;
END
$before_start_link_contract$;
