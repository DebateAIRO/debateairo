-- 0274 · When a running debate is usually ready (migrations/lineage/README.md "When a running debate is usually ready (0274)").
--
-- Plain words. UX review finding 24 (design C as the owner picked it on 14 Dec 2026, at the foot of every page): while a person's debate
-- runs, a bar at the foot of every page says how far it is and "Usually ready by 14:38". That clock time is measured, never guessed: the
-- first AI call of the debate, plus how long the finished debates of the same kind usually took until their answer was ready (0270's
-- ledger.read_expected_ready_samples, the 90th percentile). The API needs the debate's kind, exactly as 0270 groups the finished runs (the
-- plan tier, the plan's panel, the depth, the depth mode, the scrutiny and the answer length, web reading or not, a first debate or a dig,
-- the number of paths), and when its first AI call started. One new read, nothing else:
--   ledger.read_own_run_ready_kind   the person's own debate's kind and its first AI call's start (null before any call), only for the
--                                    debate's owner inside their own request; SQL NULL for anyone else.
-- Ids, kinds and one time only: nothing a person or a model wrote.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new function, which the release before never calls; no table, column, index, trigger, earlier function or
--                   grant of an earlier object changes (0270's ledger.read_expected_ready_samples is read by the API, never replaced).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of a name no earlier migration defines.

-- 1. The person's own read (debateai_billing_runtime, the request login inside the person's own request) ---------------------------
-- {plan_tier, panel, depth, depth_mode, scrutiny, answer_length, web, dig, paths, first_call_at}: the debate's kind as 0270 reads the
-- finished runs' (the run's own columns: core.run.plan_tier, its depth_params and its envelope basis's shape and web member; a dig told by
-- what it is), each member as stored (null where the debate has none), and the start of its first AI call that is not its story's (null
-- while no call has started). SQL NULL when the connection is not this owner's, or the debate is not theirs (its latest owner), as 0261's
-- core.read_failed_run_end. Never a charge, never an amount.
CREATE OR REPLACE FUNCTION ledger.read_own_run_ready_kind(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref)
      OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
        IS DISTINCT FROM p_owner_ref THEN NULL
    ELSE (SELECT pg_catalog.jsonb_build_object(
        'plan_tier', run.plan_tier,
        'panel', run.envelope_basis->'shape'->>'plan',
        'depth', run.depth_params->>'depth',
        'depth_mode', run.depth_params->>'depthMode',
        'scrutiny', run.depth_params->>'scrutiny',
        'answer_length', run.depth_params->>'answerLength',
        'web', COALESCE(pg_catalog.jsonb_typeof(run.envelope_basis->'web') = 'object', false),
        'dig', COALESCE(identity.run_is_dig(run.run_id), false),
        'paths', run.envelope_basis->'shape'->>'paths',
        'first_call_at', (SELECT pg_catalog.min(entry.started_at) FROM ledger.ledger_entry AS entry
          WHERE entry.run_id = run.run_id AND entry.action_kind = 'MODEL_CALL' AND COALESCE(entry.call_site_key, '') NOT LIKE 'STORY:%'))
      FROM core.run AS run WHERE run.run_id = p_run_id) END
$$;

-- 2. Grants ----------------------------------------------------------------------------------------------------------------------
-- The read keeps the migration's owner, as 0261's person read does; only the API's request login may call it.
REVOKE ALL ON FUNCTION ledger.read_own_run_ready_kind(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_own_run_ready_kind(uuid,uuid) TO debateai_billing_runtime;
