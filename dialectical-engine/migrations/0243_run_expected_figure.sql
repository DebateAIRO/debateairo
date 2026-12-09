-- 0243 · What a debate was expected to take (migrations/lineage/README.md "What a debate was expected to take (0243)").
--
-- Plain words. Before Start a person is shown what a debate or a dig will take of their month ("Usually about x%", or "between x%
-- and y%" for a kind of debate the site has not measured five times yet), and the room holds room for it at Start by the same
-- figure's high member. Until this step the figure shown was stored nowhere: the page could not show it again while the debate ran or
-- after it ended, and nothing compared it with what the debate really took. This step keeps it, once, for each debate or dig asked
-- after it, in the same transaction as the ask's hold or its place in line:
--   ledger.run_expected_figure                 one row per run, written once, never changed: the expected figure's typical, low and
--                                              high members in millionths of a dollar, its basis (MEASURED from five or more finished
--                                              debates of its kind, or FIRST), how many runs it was measured from, and the shares the
--                                              person was shown of their month and, on a plan with a day, of their day, in tenths of
--                                              a percent (none for a team-funded person, who is shown none).
--   ledger.record_run_expected_figure          the ask's writer, on the room's decision login (the cross-account marker).
--   ledger.read_run_expected_high              the waiting line's read of a waiting run's high member: the room it holds when it starts.
--   ledger.run_own_work_micros                 what one run's own work was charged to its person: its debate, story and what follows a
--                                              dig on it (never a report, a check before Start, a call the site took over, nor a premium
--                                              debate its synthesis check removed); no login calls it, only the two reads below.
--   ledger.read_expected_samples               the estimator's finished runs of one kind, for every number of paths at once, each with
--                                              its own work's charge; a dig told apart by what it is (identity.run_is_dig).
--   ledger.read_expected_call_charges          the estimator's recent answered calls, each with its call site and its charge.
--   ledger.read_own_run_expected               the person's own read of their debate's shares (never an amount), on the API's billing
--                                              role, only for the person the debate's charges count against (0084's charge scope).
--   ledger.read_expected_comparison            the Owner's comparison over the last days: per debate what was expected and what it
--                                              took, and one summary line; staff.read_expected_comparison its door, behind TEAM_GRANT,
--                                              as the AI cost tab's money.
--   identity.forget_erased_debate_expected_figure   an erased debate's row, in the erasure's own transaction.
-- A debate asked before this step has no row: every reader answers nothing for it, and its pages read as before. Ids, codes, counts,
-- amounts, shares and times only: nothing a person or a model wrote.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table, one trigger and ten new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger or grant changes (0126's serve.run_removed_by_synthesis_check is only
--                   called, by the definers' owner, as the person's own spend readers call it).
-- n1: keeps-verifier
--   keeps-verifier  it adds no billing relation or billing function (the person's read only reads 0084's billing.run_charge_scope, as
--                   0165's waiver reader does), so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new table; it is written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own table, and core.install_truncate_guard (idempotent, 0056).

-- 1. The figure each run was asked with ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ledger.run_expected_figure (
  run_id uuid PRIMARY KEY REFERENCES core.run(run_id),
  typical_micros bigint NOT NULL,
  low_micros bigint NOT NULL,
  high_micros bigint NOT NULL,
  basis text NOT NULL,
  measured_runs integer NOT NULL,
  -- The shares as shown, in tenths of a percent of the window's whole limit: the month's three together, the day's three together and
  -- only beside the month's; none at all where nothing was shown.
  month_permille smallint,
  month_low_permille smallint,
  month_high_permille smallint,
  day_permille smallint,
  day_low_permille smallint,
  day_high_permille smallint,
  recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT run_expected_figure_micros_check CHECK (low_micros >= 1 AND low_micros <= typical_micros AND typical_micros <= high_micros),
  CONSTRAINT run_expected_figure_basis_check CHECK ((basis = 'MEASURED' AND measured_runs BETWEEN 5 AND 1000)
    OR (basis = 'FIRST' AND measured_runs = 0)),
  CONSTRAINT run_expected_figure_month_check CHECK ((month_permille IS NULL AND month_low_permille IS NULL AND month_high_permille IS NULL)
    OR (month_low_permille BETWEEN 0 AND 1000 AND month_permille BETWEEN month_low_permille AND 1000
      AND month_high_permille BETWEEN month_permille AND 1000)),
  CONSTRAINT run_expected_figure_day_check CHECK ((day_permille IS NULL AND day_low_permille IS NULL AND day_high_permille IS NULL)
    OR (month_permille IS NOT NULL AND day_low_permille BETWEEN 0 AND 1000 AND day_permille BETWEEN day_low_permille AND 1000
      AND day_high_permille BETWEEN day_permille AND 1000))
);
-- The Owner's comparison reads the last days' rows by when they were written.
CREATE INDEX IF NOT EXISTS run_expected_figure_recorded_idx ON ledger.run_expected_figure (recorded_at);
SELECT core.install_truncate_guard('ledger.run_expected_figure');

-- Written once: a row is never changed (an erased debate's row is deleted, by the forget below alone).
CREATE OR REPLACE FUNCTION ledger.reject_run_expected_figure_update() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_EXPECTED_FIGURE_WRITTEN_ONCE';
END
$$;
DROP TRIGGER IF EXISTS reject_update ON ledger.run_expected_figure;
CREATE TRIGGER reject_update BEFORE UPDATE ON ledger.run_expected_figure FOR EACH ROW EXECUTE FUNCTION ledger.reject_run_expected_figure_update();

-- 2. The ask's writer (the cross-account marker: the room's decision login) -----------------------------------------------------
-- Inside the transaction that writes the run's hold or its place in line. A run that is not there is 22023
-- RUN_EXPECTED_FIGURE_INPUT_INVALID; a second row for one run is refused by the key (23505); a figure the table's rules refuse, by
-- its checks (23514).
CREATE OR REPLACE FUNCTION ledger.record_run_expected_figure(p_run_id uuid, p_typical_micros bigint, p_low_micros bigint, p_high_micros bigint,
  p_basis text, p_measured_runs integer, p_month_permille integer, p_month_low_permille integer, p_month_high_permille integer,
  p_day_permille integer, p_day_low_permille integer, p_day_high_permille integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_EXPECTED_FIGURE_INPUT_INVALID';
  END IF;
  INSERT INTO ledger.run_expected_figure (run_id, typical_micros, low_micros, high_micros, basis, measured_runs, month_permille,
    month_low_permille, month_high_permille, day_permille, day_low_permille, day_high_permille)
  VALUES (p_run_id, p_typical_micros, p_low_micros, p_high_micros, p_basis, p_measured_runs, p_month_permille, p_month_low_permille,
    p_month_high_permille, p_day_permille, p_day_low_permille, p_day_high_permille);
END
$$;

-- 3. The waiting line's read (the cross-account marker: the waker) --------------------------------------------------------------
-- A waiting run's high member, the room its start holds; SQL NULL for a run with no row (asked before this step).
CREATE OR REPLACE FUNCTION ledger.read_run_expected_high(p_run_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT figure.high_micros FROM ledger.run_expected_figure AS figure WHERE figure.run_id = p_run_id
$$;

-- 4. The estimator's reads (the cross-account marker: the room's estimator) -------------------------------------------------------
-- What one run's own work was charged to its person: its debate, its story and what follows a dig on it (the sources of
-- packages/budget TYPICAL_RUN_SPEND_SOURCES, the same six), less what the site took over (0123's waiver of a run, read through 0168's
-- ledger.spend_waived_until, and 0165's waived calls). A report, a check before Start and a call never answered are never a run's own
-- work. 0 for a run charged nothing, and for a premium debate its synthesis check removed: its charges leave the person's month, as
-- the person's own spend readers read it (packages/budget model-spend.ts). The two reads below are its only callers; no login has it.
CREATE OR REPLACE FUNCTION ledger.run_own_work_micros(p_run_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.sum(spend.charge_micros), 0)::bigint
  FROM ledger.model_spend AS spend
  WHERE spend.run_id = p_run_id
    AND spend.spend_source IN ('RUN','STORY','PATH_REWRITE','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
    AND spend.recorded_at >= ledger.spend_waived_until(p_run_id)
    AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waived
      WHERE waived.attempt_id = spend.attempt_id)
    AND NOT EXISTS (SELECT 1 FROM core.run AS run
      WHERE run.run_id = p_run_id AND run.plan_tier = 'premium'
        AND CASE WHEN EXISTS (SELECT 1 FROM serve.synthesis_check_result AS checked WHERE checked.run_id = run.run_id)
          THEN serve.run_removed_by_synthesis_check(run.run_id) ELSE false END)
$$;

-- The finished runs of one kind, for every number of paths at once (1 to 8; a run whose receipt names none is never one): the plan
-- tier, the plan's panel (the shape plan its receipt names), the depth, the depth mode, the scrutiny and the answer length its ask
-- stored, whether its receipt names a web part, and whether it is a dig, told by what it is (identity.run_is_dig), never by where its
-- paths came from. Settled (a work item, none READY, CLAIMED or FAILED), no run a wall in p_wall_reasons or p_wall_kinds stopped and no
-- premium debate its synthesis check removed (its own work reads 0), at most p_per_owner (1 to 5) of one owner and p_per_paths (1 to 20)
-- of one width, newest first by its last own-work charge since p_since; each with its own work's charge (ledger.run_own_work_micros).
-- Out of those ranges, or with any input missing, 22023 EXPECTED_SAMPLES_INPUT_INVALID.
-- Only charges since p_since are joined: a run counts when one of them is, and its newest charge is then among them, so the runs and
-- their order are those of every charge read and the bound left to the end; the rows before it are never grouped.
CREATE OR REPLACE FUNCTION ledger.read_expected_samples(p_plan_tier text, p_panel text, p_depth integer, p_depth_mode text, p_scrutiny text,
  p_answer_length text, p_web boolean, p_dig boolean, p_since timestamptz, p_per_paths integer, p_per_owner integer, p_wall_reasons text[],
  p_wall_kinds text[]) RETURNS TABLE (paths integer, cost_micros bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_plan_tier IS NULL OR p_panel IS NULL OR p_depth IS NULL OR p_depth_mode IS NULL OR p_scrutiny IS NULL OR p_answer_length IS NULL
    OR p_web IS NULL OR p_dig IS NULL OR p_since IS NULL OR p_wall_reasons IS NULL OR p_wall_kinds IS NULL
    OR p_per_paths IS NULL OR p_per_paths NOT BETWEEN 1 AND 20 OR p_per_owner IS NULL OR p_per_owner NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='EXPECTED_SAMPLES_INPUT_INVALID';
  END IF;
  RETURN QUERY
  WITH candidate AS MATERIALIZED (
    SELECT run.run_id, run.asker_id, (run.envelope_basis->'shape'->>'paths')::integer AS paths,
      pg_catalog.max(spend.recorded_at) AS last_charged_at
    FROM core.run AS run
    JOIN ledger.model_spend AS spend ON spend.run_id = run.run_id
      AND spend.spend_source IN ('RUN','STORY','PATH_REWRITE','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
      AND spend.recorded_at >= p_since
    WHERE run.plan_tier = p_plan_tier
      AND run.depth_params->>'depth' = p_depth::text
      AND COALESCE(run.depth_params->>'depthMode', '') = p_depth_mode
      AND COALESCE(run.depth_params->>'scrutiny', '') = p_scrutiny
      AND COALESCE(run.depth_params->>'answerLength', '') = p_answer_length
      AND COALESCE(run.envelope_basis->'shape'->>'plan', '') = p_panel
      AND COALESCE(pg_catalog.jsonb_typeof(run.envelope_basis->'web') = 'object', false) = p_web
      AND COALESCE(run.envelope_basis->'shape'->>'paths', '') ~ '^[1-8]$'
      AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id)
      AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id AND work.state IN ('READY','CLAIMED','FAILED'))
      AND NOT EXISTS (SELECT 1 FROM serve.answer AS answer JOIN serve.condition_mark AS mark
          ON mark.answer_id = answer.answer_id AND mark.answer_version = answer.answer_version
        WHERE answer.run_id = run.run_id AND mark.reason = ANY (p_wall_reasons))
      AND NOT EXISTS (SELECT 1 FROM serve.serve_disclosure AS disclosure
        WHERE disclosure.run_id = run.run_id AND (disclosure.body_stop = ANY (p_wall_kinds) OR disclosure.serve_stop = ANY (p_wall_kinds)))
      AND NOT (run.plan_tier = 'premium'
        AND CASE WHEN EXISTS (SELECT 1 FROM serve.synthesis_check_result AS checked WHERE checked.run_id = run.run_id)
          THEN serve.run_removed_by_synthesis_check(run.run_id) ELSE false END)
    GROUP BY run.run_id
  ), kind AS MATERIALIZED (
    SELECT candidate.* FROM candidate WHERE COALESCE(identity.run_is_dig(candidate.run_id), false) = p_dig
  ), owned AS (
    SELECT kind.run_id, kind.paths, kind.last_charged_at,
      pg_catalog.row_number() OVER (PARTITION BY kind.paths, CASE
          WHEN latest.owner_ref IS NOT NULL THEN latest.owner_ref::text
          WHEN kind.asker_id LIKE 'owner:%' THEN pg_catalog.substr(kind.asker_id, 7)
          ELSE 'asker:' || kind.asker_id END
        ORDER BY kind.last_charged_at DESC, kind.run_id) AS owner_rank
    FROM kind
    LEFT JOIN LATERAL (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = kind.run_id
      ORDER BY event.at_seq DESC LIMIT 1) AS latest ON true
  ), widths AS (
    SELECT owned.run_id, owned.paths, owned.last_charged_at,
      pg_catalog.row_number() OVER (PARTITION BY owned.paths ORDER BY owned.last_charged_at DESC, owned.run_id) AS width_rank
    FROM owned WHERE owned.owner_rank <= p_per_owner
  )
  SELECT widths.paths, ledger.run_own_work_micros(widths.run_id)
  FROM widths WHERE widths.width_rank <= p_per_paths
  ORDER BY widths.paths, widths.last_charged_at DESC, widths.run_id;
END
$$;

-- The answered calls charged since p_since (a UTC day), newest first, at most p_limit (1 to 20,000): each call's own-work charges added
-- up once (a call charged in two rows is one call), less what the site took over, with the call site of its newest ledger row (a uuid
-- inside it reads as '#', as the cost read-out reads it). A model call counts only when that row is OK; a web search (no call row)
-- always.
CREATE OR REPLACE FUNCTION ledger.read_expected_call_charges(p_since date, p_limit integer)
  RETURNS TABLE (spend_source text, provider_ref text, call_site_key text, charge_micros bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_since IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='EXPECTED_CALLS_INPUT_INVALID';
  END IF;
  RETURN QUERY
    WITH charged AS MATERIALIZED (
      SELECT spend.run_id, spend.attempt_id, pg_catalog.min(spend.spend_source) AS spend_source, pg_catalog.min(spend.provider_ref) AS provider_ref,
        pg_catalog.sum(spend.charge_micros)::bigint AS charge_micros, pg_catalog.max(spend.recorded_at) AS recorded_at
      FROM ledger.model_spend AS spend
      WHERE spend.charged_on >= p_since AND spend.run_id IS NOT NULL
        AND spend.spend_source IN ('RUN','STORY','PATH_REWRITE','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK')
        AND spend.recorded_at >= ledger.spend_waived_until(spend.run_id)
        AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waived
          WHERE waived.attempt_id = spend.attempt_id)
      GROUP BY spend.run_id, spend.attempt_id, COALESCE(spend.attempt_id::text, spend.spend_id::text)
      ORDER BY pg_catalog.max(spend.recorded_at) DESC
      LIMIT p_limit
    ), entry AS MATERIALIZED (
      SELECT DISTINCT ON (row.attempt_id) row.attempt_id, row.call_site_key, row.outcome
      FROM ledger.ledger_entry AS row
      WHERE row.run_id IN (SELECT DISTINCT charged.run_id FROM charged) AND row.action_kind = 'MODEL_CALL' AND row.attempt_id IS NOT NULL
      ORDER BY row.attempt_id, row.sequence DESC
    )
    SELECT charged.spend_source, charged.provider_ref,
      pg_catalog.regexp_replace(entry.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi'),
      charged.charge_micros
    FROM charged LEFT JOIN entry ON entry.attempt_id = charged.attempt_id
    WHERE entry.attempt_id IS NULL OR entry.outcome = 'OK'
    ORDER BY charged.recorded_at DESC;
END
$$;

-- 5. The person's own read (the API's billing role) ----------------------------------------------------------------------------
-- {basis, month_permille, month_low_permille, month_high_permille}: the month's shares as the person was shown them before Start. Only
-- for the person the debate's charges count against, as the finished and running shares are read (0084's charge scope: its owner, a
-- subscription run), on their own connection; SQL NULL otherwise (another person, the debate's later owner after a hand-over, an
-- internal grant's run), and for a debate with no row or none shown. Never an amount.
CREATE OR REPLACE FUNCTION ledger.read_own_run_expected(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref)
      OR NOT EXISTS (SELECT 1 FROM billing.run_charge_scope AS scope WHERE scope.run_id = p_run_id AND scope.owner_ref = p_owner_ref
        AND scope.funding_kind = 'SUBSCRIPTION') THEN NULL
    ELSE (SELECT pg_catalog.jsonb_build_object('basis', figure.basis, 'month_permille', figure.month_permille,
        'month_low_permille', figure.month_low_permille, 'month_high_permille', figure.month_high_permille)
      FROM ledger.run_expected_figure AS figure
      WHERE figure.run_id = p_run_id AND figure.month_permille IS NOT NULL) END
$$;

-- 6. The Owner's comparison -----------------------------------------------------------------------------------------------------
-- The runs whose figure was written in the last p_days UTC days (1 to 90), newest first, at most p_limit (1 to 500) listed:
-- {from, to, debates, rows: [{run_id, recorded_at, dig, basis, measured_runs, typical_micros, low_micros, high_micros, took_micros,
-- state}], summary: {finished, median_took_over_typical, above_high, first}}. A run's took_micros is what its own work was charged
-- (ledger.run_own_work_micros: the same scope the expected figure predicts; 0 for a premium debate its synthesis check removed). Its
-- state: RUNNING while it has work
-- ready or claimed, STOPPED when work failed, FINISHED otherwise. The summary counts the FINISHED ones: how many, the median of what
-- each took over its typical figure (two decimals), how many took more than their high figure, and how many were FIRST.
CREATE OR REPLACE FUNCTION ledger.read_expected_comparison(p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_today date;
  v_from date;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='EXPECTED_COMPARISON_INPUT_INVALID';
  END IF;
  v_today := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_from := v_today - (p_days - 1);
  RETURN (
    WITH shown AS MATERIALIZED (
      SELECT figure.* FROM ledger.run_expected_figure AS figure
      WHERE figure.recorded_at >= (v_from::timestamp AT TIME ZONE 'UTC')
    ), measured AS MATERIALIZED (
      SELECT shown.run_id, shown.recorded_at, shown.basis, shown.measured_runs, shown.typical_micros, shown.low_micros, shown.high_micros,
        ledger.run_own_work_micros(shown.run_id) AS took_micros,
        COALESCE(identity.run_is_dig(shown.run_id), false) AS dig,
        CASE
          WHEN EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = shown.run_id AND work.state IN ('READY','CLAIMED')) THEN 'RUNNING'
          WHEN EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = shown.run_id AND work.state = 'FAILED') THEN 'STOPPED'
          WHEN NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = shown.run_id) THEN 'RUNNING'
          ELSE 'FINISHED'
        END AS state
      FROM shown
    )
    SELECT pg_catalog.jsonb_build_object(
      'from', pg_catalog.to_char(v_from, 'YYYY-MM-DD'),
      'to', pg_catalog.to_char(v_today, 'YYYY-MM-DD'),
      'debates', (SELECT pg_catalog.count(*) FROM measured),
      'rows', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', listed.run_id, 'recorded_at', listed.recorded_at,
          'dig', listed.dig, 'basis', listed.basis, 'measured_runs', listed.measured_runs, 'typical_micros', listed.typical_micros,
          'low_micros', listed.low_micros, 'high_micros', listed.high_micros, 'took_micros', listed.took_micros, 'state', listed.state)
          ORDER BY listed.recorded_at DESC, listed.run_id)
        FROM (SELECT measured.* FROM measured ORDER BY measured.recorded_at DESC, measured.run_id LIMIT p_limit) AS listed), '[]'::jsonb),
      'summary', (SELECT pg_catalog.jsonb_build_object(
          'finished', pg_catalog.count(*),
          'median_took_over_typical', pg_catalog.round((pg_catalog.percentile_cont(0.5) WITHIN GROUP (
            ORDER BY finished.took_micros::double precision / finished.typical_micros::double precision))::numeric, 2),
          'above_high', pg_catalog.count(*) FILTER (WHERE finished.took_micros > finished.high_micros),
          'first', pg_catalog.count(*) FILTER (WHERE finished.basis = 'FIRST'))
        FROM measured AS finished WHERE finished.state = 'FINISHED'))
  );
END
$$;

-- The Owner's door, on the API's billing role, as 0207's: TEAM_GRANT (the Owner's alone) asked before anything is read, and again at
-- the end.
CREATE OR REPLACE FUNCTION staff.read_expected_comparison(p_context jsonb, p_token text, p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_expected_comparison(p_days,p_limit);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

-- 7. The erasure (debateai_erasure_runtime) -----------------------------------------------------------------------------------
-- An erased debate's row, in the erasure's own transaction (beside 0242's identity.forget_erased_debate_late_work). Refuses 55000
-- RUN_EXPECTED_FIGURE_DEBATE_NOT_ERASED without the tombstone, deleting nothing. Returns how many rows went.
CREATE OR REPLACE FUNCTION identity.forget_erased_debate_expected_figure(p_run_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_EXPECTED_FIGURE_DEBATE_NOT_ERASED';
  END IF;
  DELETE FROM ledger.run_expected_figure AS figure WHERE figure.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$$;

-- 8. Owners and grants --------------------------------------------------------------------------------------------------------
-- The door belongs to the staff owner, as 0207's and 0236's do; the read it calls keeps the migration's owner, and the staff owner may
-- call it. Only the new objects get grants.
ALTER FUNCTION staff.read_expected_comparison(jsonb,text,integer,integer) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON ledger.run_expected_figure
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.reject_run_expected_figure_update(),
  ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer),
  ledger.read_run_expected_high(uuid), ledger.run_own_work_micros(uuid),
  ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[]),
  ledger.read_expected_call_charges(date,integer), ledger.read_own_run_expected(uuid,uuid), ledger.read_expected_comparison(integer,integer),
  staff.read_expected_comparison(jsonb,text,integer,integer), identity.forget_erased_debate_expected_figure(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_run_expected_high(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_expected_call_charges(date,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_own_run_expected(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_expected_comparison(jsonb,text,integer,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION ledger.read_expected_comparison(integer,integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_expected_figure(uuid) TO debateai_erasure_runtime;

-- 9. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------
DO $run_expected_figure_contract$
DECLARE
  v_table regclass := pg_catalog.to_regclass('ledger.run_expected_figure');
  v_name text;
  v_role text;
BEGIN
  IF v_table IS NULL
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_update' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'core.run'::regclass) THEN
    RAISE EXCEPTION 'RUN_EXPECTED_FIGURE_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'RUN_EXPECTED_FIGURE_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY[
    'ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)',
    'ledger.read_run_expected_high(uuid)', 'ledger.run_own_work_micros(uuid)',
    'ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])',
    'ledger.read_expected_call_charges(date,integer)', 'ledger.read_own_run_expected(uuid,uuid)', 'ledger.read_expected_comparison(integer,integer)',
    'staff.read_expected_comparison(jsonb,text,integer,integer)', 'identity.forget_erased_debate_expected_figure(uuid)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'RUN_EXPECTED_FIGURE_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the marker the writer, the waiting line's read and the estimator's two reads, the
    -- API's role the person's read and the Owner's door, the erasure login the forget; the comparison's body is the door's alone, and a
    -- run's own work is the two reads' alone.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)'
            THEN 'debateai_rls_all_accounts'
          WHEN 'ledger.read_run_expected_high(uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])'
            THEN 'debateai_rls_all_accounts'
          WHEN 'ledger.read_expected_call_charges(date,integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'ledger.read_own_run_expected(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_expected_comparison(jsonb,text,integer,integer)' THEN 'debateai_billing_runtime'
          WHEN 'identity.forget_erased_debate_expected_figure(uuid)' THEN 'debateai_erasure_runtime'
          ELSE '' END) THEN
        RAISE EXCEPTION 'RUN_EXPECTED_FIGURE_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_expected_comparison(integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'RUN_EXPECTED_FIGURE_CONTRACT door body';
  END IF;
END
$run_expected_figure_contract$;
