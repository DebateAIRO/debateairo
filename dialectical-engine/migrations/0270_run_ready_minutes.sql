-- 0270 · How long a debate usually takes until its answer is ready (migrations/lineage/README.md "How long a debate takes (0270)").
--
-- Plain words. Before Start the page says what a debate of the chosen kind usually takes of the person's quota (0243's expected
-- figure, from the finished runs of the same kind). It now also says how long such a debate usually takes until its answer is ready:
-- "Usually ready in 4 to 7 minutes." (UX review finding 22, design C of 14 Dec 2026). The time is measured, never guessed: from the
-- same finished runs 0243's read takes (the plan tier, the plan's panel, the depth, the depth mode, the scrutiny and the answer length,
-- web reading or not, a first debate or a dig, every width in one read), each run's time from its first AI call to the end of the last
-- call before its story (ledger.ledger_entry's own times; the story is written after the answer is shown). One new read, nothing else:
--   ledger.read_expected_ready_samples   the finished runs of one kind, for every number of paths at once, each with the seconds it
--                                        took until its answer was ready; the same runs, limits and order as 0243's
--                                        ledger.read_expected_samples, less a run with no call on record or one that ran longer than
--                                        six hours (a month pause, a Continue after a failure).
-- Ids, kinds, counts and times only: nothing a person or a model wrote.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new function, which the release before never calls; no table, column, index, trigger, earlier function or
--                   grant of an earlier object changes (0243's ledger.read_expected_samples is read, never replaced).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of a name no earlier migration defines.

-- 1. The estimator's read (the cross-account marker: the room's estimator) ---------------------------------------------------------
-- The finished runs of one kind as 0243's ledger.read_expected_samples finds them (its comment there holds every rule: settled, no wall
-- stop, no premium debate its synthesis check removed, a dig told by what it is, at most p_per_owner (1 to 5) of one owner and p_per_paths
-- (1 to 20) of one width, newest first by its last own-work charge since p_since), each with the whole seconds from its first AI call's
-- start to the end of its last AI call that is not its story's (a call site starting STORY:). Out of those ranges, or with any input
-- missing, 22023 EXPECTED_READY_SAMPLES_INPUT_INVALID.
CREATE OR REPLACE FUNCTION ledger.read_expected_ready_samples(p_plan_tier text, p_panel text, p_depth integer, p_depth_mode text, p_scrutiny text,
  p_answer_length text, p_web boolean, p_dig boolean, p_since timestamptz, p_per_paths integer, p_per_owner integer, p_wall_reasons text[],
  p_wall_kinds text[]) RETURNS TABLE (paths integer, ready_seconds integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_plan_tier IS NULL OR p_panel IS NULL OR p_depth IS NULL OR p_depth_mode IS NULL OR p_scrutiny IS NULL OR p_answer_length IS NULL
    OR p_web IS NULL OR p_dig IS NULL OR p_since IS NULL OR p_wall_reasons IS NULL OR p_wall_kinds IS NULL
    OR p_per_paths IS NULL OR p_per_paths NOT BETWEEN 1 AND 20 OR p_per_owner IS NULL OR p_per_owner NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='EXPECTED_READY_SAMPLES_INPUT_INVALID';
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
  ), timed AS MATERIALIZED (
    -- From the run's first AI call to the end of the last one before its story: when its answer was ready. A run with no call on
    -- record, or one that ran longer than six hours (a month pause, a Continue after a failure), says nothing of a usual wait.
    SELECT owned.run_id, owned.paths, owned.last_charged_at, span.ready_seconds
    FROM owned
    CROSS JOIN LATERAL (
      SELECT pg_catalog.ceil(pg_catalog.date_part('epoch', pg_catalog.max(entry.finished_at) - pg_catalog.min(entry.started_at)))::integer AS ready_seconds
      FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = owned.run_id AND entry.action_kind = 'MODEL_CALL'
        AND COALESCE(entry.call_site_key, '') NOT LIKE 'STORY:%'
    ) AS span
    WHERE owned.owner_rank <= p_per_owner AND span.ready_seconds BETWEEN 1 AND 21600
  ), widths AS (
    SELECT timed.paths, timed.ready_seconds, timed.last_charged_at, timed.run_id,
      pg_catalog.row_number() OVER (PARTITION BY timed.paths ORDER BY timed.last_charged_at DESC, timed.run_id) AS width_rank
    FROM timed
  )
  SELECT widths.paths, widths.ready_seconds
  FROM widths WHERE widths.width_rank <= p_per_paths
  ORDER BY widths.paths, widths.last_charged_at DESC, widths.run_id;
END
$$;

-- 2. Grants ----------------------------------------------------------------------------------------------------------------------
-- The read keeps the migration's owner, as 0243's estimator reads do; only the cross-account marker may call it.
REVOKE ALL ON FUNCTION ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[]) TO debateai_rls_all_accounts;
