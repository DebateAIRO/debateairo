-- 0238 · What an AI call wrote to the vendor's prompt cache, kept beside what it read from it (migrations/lineage/README.md "Cache writes (0238)").
--
-- Plain words. Every AI call's reply is one row of ledger.raw_artifact, which keeps the tokens the vendor READ from its prompt cache
-- (cached_input_tokens, 0120). The tokens the vendor WROTE to its prompt cache are billed too, but were kept nowhere, so nobody could
-- tell whether a model pays to write its cache on every call and never reads it back. This step keeps them, in two columns written
-- once with the row and never updated:
--   cache_write_tokens      the tokens the vendor reported written to its prompt cache by this call, every lifetime together. NULL
--                           when the vendor reported none (never 0 for "not reported"), and for every row written before this step.
--   cache_write_1h_tokens   of those, the ones the vendor reported as written to last one hour, for a vendor that splits its writes
--                           by how long they last (Anthropic's `cache_creation`). NULL unless the vendor split the write; never more
--                           than cache_write_tokens, and never without it.
-- And it gives the Team page's "Every AI call" table the first of the two:
--   ledger.read_debate_ai_calls_v2   0236's read of one debate's calls, word for word, but for its name and one more key on each
--                                    call: `cache_write_tokens`, read from the call's reply as its cached tokens are (null with no
--                                    reply, and where the reply records none).
--   staff.read_debate_ai_calls_v2    0236's door to it, word for word, but for its name and the read it calls: the Owner always, with
--                                    each call's charge; a member the Owner gave "may read AI work" only while the server offers the
--                                    reading, and with no charge at all.
-- 0236's read and door stay exactly as they are, for the release before, which calls them: a step uploaded beside a running release
-- adds a new function rather than replacing one an earlier step defines. Nothing a person or a model wrote is read: token counts,
-- ids, codes, amounts and times only.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two nullable columns without a default (no row rewritten or filled), each with its CHECK added NOT VALID on
--                   the new columns only: every row already there holds NULL in both, and the release before never names them, so
--                   its inserts write NULL, which both CHECKs admit. Two new functions, which the release before never calls. No
--                   earlier column, constraint, function, trigger or grant changes; the runtime's table-level INSERT covers the new
--                   columns, as it covered 0120's and 0233's.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    0130's policies on ledger.raw_artifact are unchanged and cover the new columns as every other.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, each CHECK dropped IF EXISTS before it is added, and CREATE OR
-- REPLACE FUNCTION of names no earlier migration defines.

-- 1. The two columns ---------------------------------------------------------------------------------------------------------------
ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS cache_write_tokens integer NULL;
ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS cache_write_1h_tokens integer NULL;
COMMENT ON COLUMN ledger.raw_artifact.cache_write_tokens IS
  'Cache writes (0238): the tokens the vendor reported written to its prompt cache by this call, every lifetime together. NULL when the vendor reported none, and for rows written before 0238. A count, never a word of the reply.';
COMMENT ON COLUMN ledger.raw_artifact.cache_write_1h_tokens IS
  'Cache writes (0238): of cache_write_tokens, the ones the vendor reported as written to last one hour. NULL unless the vendor split its write by lifetime; never more than cache_write_tokens and never without it.';
-- A count is never below zero.
-- n1: reviewed a new restriction on a new column only; the release before never writes it
ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_tokens_non_negative;
ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_cache_write_tokens_non_negative CHECK (
  cache_write_tokens IS NULL OR cache_write_tokens >= 0
) NOT VALID;
-- The one-hour part is a part of the whole write: never below zero, never above it, never without it.
-- n1: reviewed a new restriction on the two new columns only; the release before writes neither
ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_cache_write_1h_tokens_within_total;
ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_cache_write_1h_tokens_within_total CHECK (
  cache_write_1h_tokens IS NULL OR (cache_write_1h_tokens >= 0 AND cache_write_tokens IS NOT NULL AND cache_write_1h_tokens <= cache_write_tokens)
) NOT VALID;

-- 2. One debate's calls, with what each wrote to the cache ------------------------------------------------------------------------
-- 0236's ledger.read_debate_ai_calls, word for word, but for its name and one more key on each call, right after `cached_tokens`:
-- `cache_write_tokens`, what the call's reply records the vendor wrote to its prompt cache, read in the same LATERAL as its cached
-- tokens (null with no reply, and where the reply records none). The arguments, the answer's other keys, its order, its pages, its
-- cursor, its refusals and the indexes it reads by are 0236's (migrations/0236_debate_ai_calls.sql, section 1).
CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls_v2(p_ref uuid, p_after bigint, p_problems boolean, p_money boolean) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_run uuid;
  v_root uuid;
  v_runs uuid[];
  v_tree jsonb;
BEGIN
  IF p_problems IS NULL OR p_money IS NULL OR p_after < 1 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_AI_CALLS_INPUT_INVALID';
  END IF;
  IF p_ref IS NULL THEN RETURN NULL; END IF;
  -- 0207's rule for which debate an id names (ledger.read_ai_cost_debate), step for step.
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_ref)
    OR EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = p_ref)
    OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_ref) THEN
    v_run := p_ref;
  ELSE
    SELECT snapshot.run_id INTO v_run FROM serve.publication_snapshot AS snapshot WHERE snapshot.publication_ref = p_ref;
    IF v_run IS NULL THEN RETURN NULL; END IF;
  END IF;
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[v_run]) AS found;
  -- The tree once: its runs for the reads below, and the list the page names them by. Each run's row is read by its own key.
  SELECT pg_catalog.array_agg(listed.run_id),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', listed.run_id, 'parent_run_id', listed.parent_run_id, 'started_at', listed.as_of,
        'public_dig', listed.public_dig)
      ORDER BY listed.depth = 0 DESC, listed.as_of, listed.run_id)
    INTO v_runs, v_tree
  FROM (SELECT tree.run_id, tree.parent_run_id, tree.depth,
      (SELECT run.as_of FROM core.run AS run WHERE run.run_id = tree.run_id) AS as_of,
      EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = tree.run_id) AS public_dig
    FROM ledger.ai_cost_trees(ARRAY[v_root]) AS tree) AS listed;
  -- A page's start is a call of this tree, read by the ledger's unique sequence.
  IF p_after IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry
      WHERE entry.sequence = p_after AND entry.action_kind = 'MODEL_CALL' AND entry.run_id = ANY (v_runs)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_AI_CALLS_INPUT_INVALID';
  END IF;
  RETURN (
    -- The tree's calls, read by 0210's ledger_entry_run index, one run at a time.
    WITH sends AS MATERIALIZED (
      SELECT entry.sequence, entry.run_id, entry.attempt_id, entry.subject_item_id, entry.call_site_key, entry.actor_ref, entry.outcome,
        entry.raw_artifact_ref, entry.thinking_level, entry.started_at, entry.finished_at,
        -- A backup checker's key: the first checker's key with ':BACKUP' after it, once (packages/kernel backup-checker-key.ts).
        (pg_catalog.length(entry.call_site_key) > 7 AND pg_catalog.right(entry.call_site_key, 7) = ':BACKUP'
          AND pg_catalog.right(pg_catalog.left(entry.call_site_key, -7), 7) <> ':BACKUP') AS backup_key,
        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds (0234's rule).
        CASE WHEN entry.call_site_key ~ '^(STORY:STORYTELLER|(INVESTIGATION_REPORT|PUBLIC_REPORT):(ANSWER|ANSWER_ASKED|STORY)|ANSWER_UPDATE:(ANSWER|ANSWER_ASKED)|PATH_REWRITE:WRITER|PATH_CLIMB:WRITER):[0-9]+$'
          THEN pg_catalog.regexp_replace(pg_catalog.regexp_replace(entry.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER')
        END AS writer
      FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = ANY (v_runs) AND entry.action_kind = 'MODEL_CALL'
    ), marked AS MATERIALIZED (
      SELECT sends.*,
        (sends.outcome IN ('FAILED', 'TIMED_OUT', 'REFUSED') OR (sends.outcome = 'OK' AND sends.backup_key)) AS problem,
        -- How many calls of the same run and subject were at the same key up to this one, and how many of them by the same AI.
        pg_catalog.row_number() OVER (PARTITION BY sends.run_id, sends.subject_item_id, sends.call_site_key ORDER BY sends.sequence) AS at_key,
        pg_catalog.row_number() OVER (PARTITION BY sends.run_id, sends.subject_item_id, sends.call_site_key, sends.actor_ref ORDER BY sends.sequence) AS at_key_by_ai,
        -- The same of a writer's rounds.
        pg_catalog.row_number() OVER (PARTITION BY sends.run_id, sends.subject_item_id, sends.writer ORDER BY sends.sequence) AS at_writer,
        pg_catalog.row_number() OVER (PARTITION BY sends.run_id, sends.subject_item_id, sends.writer, sends.actor_ref ORDER BY sends.sequence) AS at_writer_by_ai,
        -- 1 on the newest row of each attempt, which alone carries the attempt's charge and tokens.
        pg_catalog.row_number() OVER (PARTITION BY sends.attempt_id ORDER BY sends.sequence DESC) AS attempt_place
      FROM sends
    ), page AS MATERIALIZED (
      -- One more than a page, to know whether another follows; by the ledger's sequence alone (above).
      SELECT marked.* FROM marked
      WHERE (NOT p_problems OR marked.problem) AND (p_after IS NULL OR marked.sequence > p_after)
      ORDER BY marked.sequence
      LIMIT 501
    ), shown AS MATERIALIZED (
      SELECT listed.*, artifact.thinking_tokens, artifact.cached_input_tokens, artifact.cache_write_tokens, artifact.reply_form,
        CASE WHEN artifact.metadata_json->>'token_ceiling' ~ '^[0-9]{1,9}$' THEN (artifact.metadata_json->>'token_ceiling')::integer END AS token_ceiling,
        CASE
          WHEN listed.outcome IN ('FAILED', 'TIMED_OUT', 'REFUSED')
            AND (artifact.metadata_json->>'finish_reason' = 'length' OR artifact.reply_failure_class = 'CUT_OFF') THEN 'CUT_OFF'
          WHEN listed.outcome IN ('FAILED', 'TIMED_OUT', 'REFUSED') AND artifact.parse_status IN ('PARSE_FAILED', 'SCHEMA_FAILED') THEN 'FORM_REFUSED'
          WHEN listed.outcome IN ('FAILED', 'TIMED_OUT', 'REFUSED') THEN 'NO_ANSWER'
          WHEN listed.outcome = 'OK' AND listed.backup_key THEN 'BACKUP_ASKED'
        END AS kind
      FROM (SELECT page.* FROM page ORDER BY page.sequence LIMIT 500) AS listed
      -- Each listed call's reply is read by its own key, one row at a time: the LIMIT keeps the planner from reading the whole
      -- table of replies to join the few it needs.
      LEFT JOIN LATERAL (SELECT reply.thinking_tokens, reply.cached_input_tokens, reply.cache_write_tokens, reply.reply_form, reply.metadata_json,
          reply.reply_failure_class, reply.parse_status
        FROM ledger.raw_artifact AS reply WHERE reply.raw_artifact_id = listed.raw_artifact_ref LIMIT 1) AS artifact ON true
    ), spend AS MATERIALIZED (
      -- The listed calls' charges, read by 0066's model_spend_run_idx and added up by attempt, for the newest row of each attempt.
      SELECT charge.attempt_id, pg_catalog.sum(charge.charge_micros)::bigint AS charge_micros,
        pg_catalog.sum(charge.input_tokens)::bigint AS input_tokens, pg_catalog.sum(charge.output_tokens)::bigint AS output_tokens
      FROM ledger.model_spend AS charge
      WHERE charge.run_id = ANY (v_runs)
        AND charge.attempt_id IN (SELECT shown.attempt_id FROM shown WHERE shown.attempt_id IS NOT NULL AND shown.attempt_place = 1)
      GROUP BY charge.attempt_id
    )
    SELECT pg_catalog.jsonb_build_object(
      'root_run_id', v_root,
      'runs', COALESCE(v_tree, '[]'::jsonb),
      'calls', (SELECT pg_catalog.count(*) FROM marked),
      'problems', (SELECT pg_catalog.count(*) FROM marked WHERE marked.problem),
      'only_problems', p_problems,
      'rows', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'sequence', shown.sequence, 'run_id', shown.run_id, 'started_at', shown.started_at, 'finished_at', shown.finished_at,
          'site', pg_catalog.regexp_replace(shown.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi'),
          'model', shown.actor_ref, 'level', shown.thinking_level, 'outcome', shown.outcome, 'kind', shown.kind,
          'second_send', shown.at_key_by_ai > 1 OR shown.call_site_key ~ ':RETRY:[0-9]+$' OR COALESCE(shown.reply_form IN ('PATCH', 'FULL', 'LENGTH_RETRY'), false),
          'backup', shown.backup_key OR shown.call_site_key ~ ':seat:runnerUp$' OR shown.at_key > shown.at_key_by_ai
            OR (shown.writer IS NOT NULL AND shown.at_writer > shown.at_writer_by_ai),
          'repair', pg_catalog.starts_with(shown.call_site_key, 'REPAIR:STRUCTURE:') OR COALESCE(shown.reply_form = 'STRUCTURE', false),
          'input_tokens', spend.input_tokens, 'output_tokens', spend.output_tokens, 'thinking_tokens', shown.thinking_tokens,
          'cached_tokens', shown.cached_input_tokens, 'cache_write_tokens', shown.cache_write_tokens, 'limit', shown.token_ceiling, 'reply_ref', shown.raw_artifact_ref)
          || CASE WHEN p_money THEN pg_catalog.jsonb_build_object('charge_micros', spend.charge_micros) ELSE '{}'::jsonb END
          ORDER BY shown.sequence)
        FROM shown LEFT JOIN spend ON spend.attempt_id = shown.attempt_id AND shown.attempt_place = 1), '[]'::jsonb),
      'next', CASE WHEN (SELECT pg_catalog.count(*) FROM page) > 500 THEN (SELECT pg_catalog.max(shown.sequence) FROM shown) END)
  );
END;
$$;

-- 3. The door ---------------------------------------------------------------------------------------------------------------------
-- 0236's door, word for word, but for its name and the read it calls: 0235's staff.ai_work_access_internal says OWNER, READER or
-- nobody before anything is read, and again at the end. The Owner always, with each call's charge (`money` true); a reader only
-- while the server offers the reading (`p_offered`, the API's setting) and with no charge (`money` false). SQL NULL when the id
-- names no debate.
CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls_v2(p_context jsonb, p_token text, p_ref uuid, p_after bigint, p_problems boolean, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_debate_ai_calls_v2(p_ref,p_after,p_problems,v_access='OWNER');
 IF staff.ai_work_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN CASE WHEN v_result IS NULL THEN NULL ELSE v_result||jsonb_build_object('money',v_access='OWNER') END;
END $$;

-- 4. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- As 0236's: the read keeps the migration's owner (it owns the ledger and calls 0207's walk); the door is the staff owner's, and
-- that owner may call the read it calls. No other login may call either.
ALTER FUNCTION staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean), staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;

-- 5. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $cache_write_tokens_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)', 'staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'CACHE_WRITE_TOKENS_0238_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- The read is the staff owner's alone; the door the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'CACHE_WRITE_TOKENS_0238_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p
      WHERE p.oid = pg_catalog.to_regprocedure('staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)'))) <> 'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'CACHE_WRITE_TOKENS_0238_CONTRACT door';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)', 'staff.ai_work_access_internal(jsonb,text)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'CACHE_WRITE_TOKENS_0238_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
END
$cache_write_tokens_contract$;
