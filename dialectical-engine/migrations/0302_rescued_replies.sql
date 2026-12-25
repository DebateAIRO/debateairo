-- 0302 · The replies the site put right (migrations/lineage/README.md "The replies the site put right (0302)").
--
-- Plain words. The team's "AI problems" tab shows the AI calls that failed. A reply that came back in a slightly wrong form and was
-- read all the same never failed, so the tab says nothing of it: nobody sees that an AI keeps writing a member another way than
-- asked, although the reader keeps a code for each thing it put right (0120's `reply_repairs`). The next version of the read adds
-- them, by step and AI, beside the problems and never among them:
--   ledger.read_ai_problems_v3  0240's read as it is, with one more key, `rescued`: for each call site and AI, how many accepted
--                               replies were put right before they were read, at which thinking levels, and how often each code
--                               stands on them. A reply that only had something around it (a code fence, words before or after its
--                               one object) was not put right: nothing in it was changed.
--   staff.read_ai_problems_v4   0240's door, word for word but for its name and the read it calls. `rescued` holds no charge: such
--                               a call is an ordinary one, already in the debate's cost.
-- Every key the earlier version answers is the earlier version's own, because this one asks it. Nothing a person or a model wrote is
-- read: codes, ids, counts and times only. The earlier functions stay exactly as they are, for the release before, which calls them.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, column, index, earlier
--                   function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The AI problems of a span of days, and the replies the site put right in it ------------------------------------------------
-- 0240's read refuses a span it does not know (AI_PROBLEMS_INPUT_INVALID) before anything else is read.
CREATE OR REPLACE FUNCTION ledger.read_ai_problems_v3(p_days integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_result jsonb;
  v_since timestamptz;
BEGIN
  v_result := ledger.read_ai_problems_v2(p_days);
  -- The first moment of the span's first UTC day, as the read above counts its days.
  v_since := (v_result->>'from')::date::timestamp AT TIME ZONE 'UTC';
  RETURN v_result || pg_catalog.jsonb_build_object('rescued', COALESCE((
    WITH rescued AS MATERIALIZED (
      SELECT pg_catalog.regexp_replace(entry.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi') AS site,
        entry.actor_ref, entry.thinking_level, reply.codes
      FROM ledger.ledger_entry AS entry
      -- Each reply is read by its own key, one row at a time, as the read above reads a problem's.
      CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT DISTINCT made.code FROM pg_catalog.unnest(artifact.reply_repairs) AS made(code)
            WHERE made.code NOT IN ('CODE_FENCE', 'OUTERMOST_OBJECT', 'TRAILING_OBJECT')) AS codes
        FROM ledger.raw_artifact AS artifact
        WHERE artifact.raw_artifact_id = entry.raw_artifact_ref AND artifact.reply_repairs IS NOT NULL LIMIT 1) AS reply
      WHERE entry.action_kind = 'MODEL_CALL' AND entry.outcome = 'OK' AND entry.finished_at >= v_since
        AND pg_catalog.cardinality(reply.codes) > 0
    ), counted AS (
      SELECT rescued.site, rescued.actor_ref, pg_catalog.count(*) AS times,
        COALESCE(pg_catalog.jsonb_agg(DISTINCT rescued.thinking_level ORDER BY rescued.thinking_level)
          FILTER (WHERE rescued.thinking_level IS NOT NULL), '[]'::jsonb) AS levels
      FROM rescued GROUP BY rescued.site, rescued.actor_ref
    ), codes AS (
      SELECT rescued.site, rescued.actor_ref, made.code, pg_catalog.count(*) AS times
      FROM rescued CROSS JOIN LATERAL pg_catalog.unnest(rescued.codes) AS made(code)
      GROUP BY rescued.site, rescued.actor_ref, made.code
    )
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('site', counted.site, 'model', counted.actor_ref, 'times', counted.times,
        'levels', counted.levels,
        'issues', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('entry', codes.code, 'times', codes.times) ORDER BY codes.times DESC, codes.code)
          FROM codes WHERE codes.site = counted.site AND codes.actor_ref = counted.actor_ref))
      ORDER BY counted.site, counted.actor_ref)
    FROM counted), '[]'::jsonb));
END;
$$;

-- 2. Its door ---------------------------------------------------------------------------------------------------------------------
-- 0240's staff.read_ai_problems_v3, word for word, but for its name and the read it calls: the Owner always, with every charge
-- (`money` true); a member the Owner gave "may read AI work" only while the server offers the reading, with each charge left out.
CREATE OR REPLACE FUNCTION staff.read_ai_problems_v4(p_context jsonb,p_token text,p_days integer,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_ai_problems_v3(p_days);
 IF v_access='OWNER' THEN
  v_result:=v_result||jsonb_build_object('money',true);
 ELSE
  v_result:=v_result||jsonb_build_object('money',false,
   'lines',COALESCE((SELECT jsonb_agg(line.item-'charge_micros' ORDER BY line.at) FROM jsonb_array_elements(v_result->'lines') WITH ORDINALITY AS line(item,at)),'[]'::jsonb),
   'latest',COALESCE((SELECT jsonb_agg(sent.item-'charge_micros' ORDER BY sent.at) FROM jsonb_array_elements(v_result->'latest') WITH ORDINALITY AS sent(item,at)),'[]'::jsonb));
 END IF;
 IF staff.ai_work_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN v_result;
END $$;

-- 3. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- As 0240's: the read keeps the migration's owner; the door is the staff owner's, and that owner may call the read it calls. No other
-- login may call either.
ALTER FUNCTION staff.read_ai_problems_v4(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.read_ai_problems_v3(integer), staff.read_ai_problems_v4(jsonb,text,integer,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_ai_problems_v3(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v4(jsonb,text,integer,boolean) TO debateai_billing_runtime;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $rescued_replies_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['ledger.read_ai_problems_v3(integer)', 'staff.read_ai_problems_v4(jsonb,text,integer,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'RESCUED_REPLIES_0302_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- The read is the staff owner's alone; the door the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_problems_v3(integer)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_problems_v4(jsonb,text,integer,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'RESCUED_REPLIES_0302_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_problems_v3(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'RESCUED_REPLIES_0302_CONTRACT staff owner';
  END IF;
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'staff.read_ai_problems_v4(jsonb,text,integer,boolean)'::regprocedure)) <> 'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'RESCUED_REPLIES_0302_CONTRACT door';
  END IF;
  -- The read keeps the owner of the read it follows.
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_problems_v3(integer)'::regprocedure))
      IS DISTINCT FROM pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_problems_v2(integer)'::regprocedure)) THEN
    RAISE EXCEPTION 'RESCUED_REPLIES_0302_CONTRACT read owner';
  END IF;
END
$rescued_replies_contract$;
