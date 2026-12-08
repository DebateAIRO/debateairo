-- 0236 · Every AI call of one debate (migrations/lineage/README.md "Every AI call of one debate (0236)").
--
-- Plain words. The "One debate" view of the Team page's AI cost tab adds up one debate's charges by part, step and AI, and the AI
-- problems tab lists the calls that went wrong; neither lists every call of one debate, so a reply that had no problem could be
-- opened ("Read this reply", 0235) only by someone who already knew its id. This step gives one read of every AI call of one
-- debate's whole tree (the debate and its digs, as 0207's walk finds them), in the order they were recorded, a page at a time:
--   ledger.read_debate_ai_calls   one debate, named as 0207's read of one debate names it (the debate's run, one of its digs, or its
--                                 public page): its runs, how many calls and problem calls the tree holds, and the next 500 calls
--                                 (or problem calls) after the one the page last showed, each with when, which run, the call site,
--                                 the AI, the thinking level, how it ended, the kind of problem (0234's rule), its tokens, its limit,
--                                 whether the key or the ledger says it was a second send, a backup or a repair, its charge when
--                                 asked for, and the id of its stored reply.
--   staff.read_debate_ai_calls    the door to it, as 0235's door to the AI problems: the Owner always, with each call's charge; a
--                                 member the Owner gave "may read AI work" only while the server offers the reading, and with no
--                                 charge at all.
-- Nothing a person or a model wrote is read into the answer: ids, codes, counts, amounts, token counts and times only. The reply,
-- its parse_error and every sealed column are never read. The list shows a stored reply's id only; opening it is 0235's door, which
-- asks every one of its own checks again.
--
-- A call's kind, as 0234's, the first that fits: CUT_OFF (its row is FAILED, TIMED_OUT or REFUSED and its reply ended at its output
-- limit), FORM_REFUSED (one of those three and its reply was refused by the step's check), NO_ANSWER (one of those three with no
-- such reply), BACKUP_ASKED (its row is OK and its key is a backup checker's); none for every other call. A problem call is one
-- with a kind.
-- How it was sent, where the key or the ledger says so (any of the three may hold):
--   second_send  an earlier call of the same run and subject at the same key by the same AI; a composer's numbered retry
--                (`:RETRY:<n>`); or its reply says it was a follow-up of the same AI (0120's reply_form PATCH, FULL or LENGTH_RETRY).
--   backup       its key is a backup checker's (`:BACKUP` once, 0234's rule) or a seat's runner-up (`:seat:runnerUp`); an earlier
--                call of the same run and subject at the same key was made by another AI; or, for a write-and-check loop's
--                writer, an earlier round of the same writer was written by another AI (0234's writer rule).
--   repair       the repair AI's own call (`REPAIR:STRUCTURE:` and the key, 0120's pairing, or its reply_form STRUCTURE).
--
-- The bound: a tree holds at most 500 runs (0207's walk) and can hold thousands of calls. The answer counts them all and lists 500
-- at a time in the order they were recorded: by the ledger's sequence alone, which a call's row takes when the call ends. The
-- allocator hands sequences out under one row lock, so they commit in their own order, and a call recorded after a page was read
-- always has a higher sequence than every call on it: paging by the sequence never skips a call of a debate still running, as
-- paging by when calls started would skip one that started before a listed call and ended after its page was read. `next` is the
-- sequence of the last call listed when more follow, and the next page starts after it. With p_problems the count and the pages
-- hold the problem calls only, so not one problem call is lost behind the healthy ones.
--
-- A call's charge and tokens are shown once: on the newest ledger row of its attempt, as 0207's read of one debate takes a call's
-- newest row. No key holds an attempt to one MODEL_CALL row, and the other readers of a debate's calls (0204's and 0207's, and
-- packages/serve run-call-rows.ts) each read an attempt once, by its newest row; so does the money here, and the Owner's column
-- adds up to what the AI cost tab charges the same debate's calls.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, column, index, earlier
--                   function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. One debate's calls ------------------------------------------------------------------------------------------------------------
-- p_ref names a debate run, one of its digs or a public page, tried in that order, as 0207's ledger.read_ai_cost_debate does; the
-- answer is about the root of that run's tree. SQL NULL when it names none of them. p_after: null for the first page, else the
-- `next` of the page before (a call of this tree; else 22023, DEBATE_AI_CALLS_INPUT_INVALID). p_problems: the problem calls only.
-- p_money: each call's charge is in the answer (`charge_micros`); without it no call carries the key at all.
-- {root_run_id, runs: [{run_id, parent_run_id, started_at, public_dig}] (the root first, then by when each was asked),
--  calls, problems, only_problems, rows: [{sequence, run_id, started_at, finished_at, site, model, level, outcome, kind,
--  second_send, backup, repair, input_tokens, output_tokens, thinking_tokens, cached_tokens, limit, reply_ref[, charge_micros]}],
--  next}.
-- site: the call site key with every uuid in it read as '#', as 0207's and 0234's reads read it. model: the provider ref that was
-- sent. Tokens in and out and the charge are what the call's charges (by attempt) add up to, on the newest row of its attempt only,
-- null on any other and with no charge; thinking and cached tokens, and the limit, are what its reply records, null with no reply.
CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls(p_ref uuid, p_after bigint, p_problems boolean, p_money boolean) RETURNS jsonb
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
      SELECT listed.*, artifact.thinking_tokens, artifact.cached_input_tokens, artifact.reply_form,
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
      LEFT JOIN LATERAL (SELECT reply.thinking_tokens, reply.cached_input_tokens, reply.reply_form, reply.metadata_json,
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
          'cached_tokens', shown.cached_input_tokens, 'limit', shown.token_ceiling, 'reply_ref', shown.raw_artifact_ref)
          || CASE WHEN p_money THEN pg_catalog.jsonb_build_object('charge_micros', spend.charge_micros) ELSE '{}'::jsonb END
          ORDER BY shown.sequence)
        FROM shown LEFT JOIN spend ON spend.attempt_id = shown.attempt_id AND shown.attempt_place = 1), '[]'::jsonb),
      'next', CASE WHEN (SELECT pg_catalog.count(*) FROM page) > 500 THEN (SELECT pg_catalog.max(shown.sequence) FROM shown) END)
  );
END;
$$;

-- 2. The door ---------------------------------------------------------------------------------------------------------------------
-- On the API's billing role, as 0235's door to the AI problems: 0235's staff.ai_work_access_internal says OWNER, READER or nobody
-- before anything is read, and again at the end. The Owner always, with each call's charge (`money` true); a reader only while the
-- server offers the reading (`p_offered`, the API's setting) and with no charge (`money` false): the AI cost figures are the
-- Owner's alone. SQL NULL when the id names no debate.
CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls(p_context jsonb, p_token text, p_ref uuid, p_after bigint, p_problems boolean, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_debate_ai_calls(p_ref,p_after,p_problems,v_access='OWNER');
 IF staff.ai_work_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN CASE WHEN v_result IS NULL THEN NULL ELSE v_result||jsonb_build_object('money',v_access='OWNER') END;
END $$;

-- 3. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- The read keeps the migration's owner, as 0234's read does (it owns the ledger and calls 0207's walk). The door is the staff
-- owner's, as 0235's are, and that owner may call the read it calls. No other login may call either.
ALTER FUNCTION staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean), staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $debate_ai_calls_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)', 'staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'DEBATE_AI_CALLS_0236_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- The read is the staff owner's alone; the door the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'DEBATE_AI_CALLS_0236_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p
      WHERE p.oid = pg_catalog.to_regprocedure('staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)'))) <> 'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'DEBATE_AI_CALLS_0236_CONTRACT door';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)', 'staff.ai_work_access_internal(jsonb,text)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'DEBATE_AI_CALLS_0236_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
END
$debate_ai_calls_contract$;
