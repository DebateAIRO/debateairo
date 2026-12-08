-- 0234 · The Owner's AI problems (migrations/lineage/README.md "The Owner's AI problems (0234)").
--
-- Plain words. Every send of every AI call is one MODEL_CALL row of ledger.ledger_entry, with its reply's facts on
-- ledger.raw_artifact and its charge on ledger.model_spend. When a send is cut off at its output limit, refused by its step's own
-- check, or not answered by the vendor, the call goes on (a later send, a backup AI) or its task ends failed; until now only a
-- reading of the server by hand could say which, at which step, by which AI, at what cost. This step gives the Owner one read of a
-- span of days for the "AI problems" tab of the Team page:
--   ledger.read_ai_problems   the last 1 to 30 UTC days: every send of the span counted by call site and AI; the problem sends
--                             added up by call site, AI and kind, with how they ended, what they were charged, the thinking levels
--                             they ran at, the largest limit and thinking share of a cut-off and the rules a refused reply broke; the
--                             newest 200 problem sends one by one; and the report versions, first-debate stories and debates that
--                             ended FAILED in the span.
--   staff.read_ai_problems    the Owner's door to it, behind TEAM_GRANT, as 0207's.
-- Nothing a person or a model wrote is read into the answer: ids, codes, counts, amounts, token counts and times only. What a refused
-- reply broke comes from 0233's refusal_issues, which holds codes and the answer form's own names; the reply, its parse_error and
-- every sealed column are never read.
--
-- A send's kind, the first that fits:
--   CUT_OFF        its row is FAILED, TIMED_OUT or REFUSED and its reply ended at its output limit (finish reason `length`, or the
--                  reply class CUT_OFF).
--   FORM_REFUSED   its row is one of those three and its reply was read and refused by the step's check (PARSE_FAILED or
--                  SCHEMA_FAILED).
--   NO_ANSWER      its row is one of those three with no such reply: the vendor failed, took too long or refused.
--   BACKUP_ASKED   its row is OK and it was sent at a backup checker's key (the first checker's key with `:BACKUP` after it, once):
--                  the planned checker could not finish, and another company's AI answered in its place.
-- How a problem send ended, read from the later OK rows of the same run and subject, the first that fits:
--   UNKNOWN        the send names no run, so nothing later can be tied to it.
--   BACKUP         it is a backup's own answer (BACKUP_ASKED).
--   ASKED_AGAIN    the same AI answered at the same key (a short follow-up, a full re-ask, a retry with more room, a later send);
--                  or, for web reader 1, the batch was asked again in smaller pieces: reader 1 sends a cut-off batch's pages again in
--                  its next round, as one smaller batch or two halves, at the next free batch index of the same answer
--                  (`WEB:read1:<answer>:<batch>`, apps/runner web-reader-all.ts), and a round starts only once every answer of the
--                  round before is in. So a later OK send of the same AI at the same answer with a higher batch index that STARTED
--                  at or after the problem send finished is that piece; a batch of the same round that merely finished later is not.
--   REPAIRED      the repair AI answered at `REPAIR:STRUCTURE:` and its key (0120's pairing; packages/ledger
--                  structureRepairAnsweredSql).
--   BACKUP         another AI answered: at the same key, at its backup checker's key, at its seat's other key (`:seat:main` and
--                  `:seat:runnerUp`), or, for a writer of a write-and-check loop, at a later round of the same writer (a backup
--                  writer's loop numbers its rounds after the first loop's; ANSWER and ANSWER_ASKED are one writer).
--   NOT_ANSWERED   none of these.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, column, index, earlier
--                   function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The span of days ------------------------------------------------------------------------------------------------------------
-- The last p_days UTC days, today included (1 to 30); else 22023, AI_PROBLEMS_INPUT_INVALID. {from, to, sends, problems,
-- calls: [{site, model, sends}], lines: [{site, model, kind, times, asked_again, repaired, backup, not_answered, unknown,
-- backup_sends, charge_micros, levels, limit_max, peak: {thinking_tokens, limit} | null, issues: [{entry, times}], unrecorded}],
-- latest: [...], tasks: {reports, stories, debates}}.
-- site: the call site key with every uuid in it read as '#', as 0207's read of one debate reads it. model: the provider ref that was
-- sent (ledger_entry.actor_ref). calls: every send of the span by site and model, the rates' whole. lines: the problem sends by
-- site, model and kind; charge_micros what their charges add up to (by attempt, from the day before the span on, since a send that
-- ends just after midnight was charged before it); levels the thinking levels they ran at; limit_max the largest limit a cut-off
-- asked; peak the cut-off whose thinking took the largest share of its limit; issues the refused replies' rules, each entry with how
-- many refused sends named it; unrecorded the refused sends with no rule on record (written before 0233). latest: the newest 200
-- problem sends with their debate (the root of the send's run, as 0207's walk finds it, with when it was asked, its plan and its
-- current public page), tokens, limit, charge and the id of their stored reply. tasks: each source's count in the span and its
-- newest 50.
CREATE OR REPLACE FUNCTION ledger.read_ai_problems(p_days integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_today date;
  v_from date;
  v_since timestamptz;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='AI_PROBLEMS_INPUT_INVALID';
  END IF;
  v_today := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_from := v_today - (p_days - 1);
  v_since := v_from::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH sends AS MATERIALIZED (
      SELECT entry.sequence, entry.run_id, entry.attempt_id, entry.subject_item_id, entry.call_site_key, entry.actor_ref, entry.outcome,
        entry.raw_artifact_ref, entry.thinking_level, entry.finished_at,
        pg_catalog.regexp_replace(entry.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi') AS site,
        -- A backup checker's key: the first checker's key with ':BACKUP' after it, once (packages/kernel backup-checker-key.ts).
        (pg_catalog.length(entry.call_site_key) > 7 AND pg_catalog.right(entry.call_site_key, 7) = ':BACKUP'
          AND pg_catalog.right(pg_catalog.left(entry.call_site_key, -7), 7) <> ':BACKUP') AS backup
      FROM ledger.ledger_entry AS entry
      WHERE entry.action_kind = 'MODEL_CALL' AND entry.finished_at >= v_since
    ), problems AS MATERIALIZED (
      SELECT sends.*, artifact.thinking_tokens, artifact.refusal_issues,
        CASE WHEN artifact.metadata_json->>'token_ceiling' ~ '^[0-9]{1,9}$' THEN (artifact.metadata_json->>'token_ceiling')::integer END AS token_ceiling,
        CASE
          WHEN sends.outcome <> 'OK' AND (artifact.metadata_json->>'finish_reason' = 'length' OR artifact.reply_failure_class = 'CUT_OFF') THEN 'CUT_OFF'
          WHEN sends.outcome <> 'OK' AND artifact.parse_status IN ('PARSE_FAILED', 'SCHEMA_FAILED') THEN 'FORM_REFUSED'
          WHEN sends.outcome <> 'OK' THEN 'NO_ANSWER'
          ELSE 'BACKUP_ASKED'
        END AS kind,
        -- The seat's other key: a seat's main and its runner-up answer the same call under these two suffixes.
        CASE WHEN sends.call_site_key ~ ':seat:main$' THEN pg_catalog.regexp_replace(sends.call_site_key, ':seat:main$', ':seat:runnerUp')
          WHEN sends.call_site_key ~ ':seat:runnerUp$' THEN pg_catalog.regexp_replace(sends.call_site_key, ':seat:runnerUp$', ':seat:main')
        END AS seat_twin,
        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds.
        CASE WHEN sends.call_site_key ~ '^(STORY:STORYTELLER|(INVESTIGATION_REPORT|PUBLIC_REPORT):(ANSWER|ANSWER_ASKED|STORY)|ANSWER_UPDATE:(ANSWER|ANSWER_ASKED)|PATH_REWRITE:WRITER|PATH_CLIMB:WRITER):[0-9]+$'
          THEN pg_catalog.regexp_replace(pg_catalog.regexp_replace(sends.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER')
        END AS writer,
        -- Web reader 1's batch: its answer's part of the key, and its batch index. A cut-off batch is asked again in smaller pieces
        -- at higher indexes of the same answer.
        CASE WHEN sends.call_site_key ~ '^WEB:read1:[0-9]{1,9}:[0-9]{1,9}$' THEN pg_catalog.split_part(sends.call_site_key, ':', 3) END AS reader_answer,
        CASE WHEN sends.call_site_key ~ '^WEB:read1:[0-9]{1,9}:[0-9]{1,9}$' THEN pg_catalog.split_part(sends.call_site_key, ':', 4)::integer END AS reader_batch
      FROM sends
      -- Each problem send's reply is read by its own key, one row at a time: the LIMIT keeps the planner from reading the whole
      -- table of replies to join the few it needs.
      LEFT JOIN LATERAL (SELECT reply.thinking_tokens, reply.refusal_issues, reply.metadata_json, reply.reply_failure_class, reply.parse_status
        FROM ledger.raw_artifact AS reply WHERE reply.raw_artifact_id = sends.raw_artifact_ref LIMIT 1) AS artifact ON true
      WHERE sends.outcome IN ('FAILED', 'TIMED_OUT', 'REFUSED') OR (sends.outcome = 'OK' AND sends.backup)
    ), ended AS MATERIALIZED (
      SELECT problems.*,
        CASE
          WHEN problems.run_id IS NULL THEN 'UNKNOWN'
          WHEN problems.kind = 'BACKUP_ASKED' THEN 'BACKUP'
          WHEN later.again THEN 'ASKED_AGAIN'
          WHEN later.repaired THEN 'REPAIRED'
          WHEN later.backup THEN 'BACKUP'
          ELSE 'NOT_ANSWERED'
        END AS ended
      FROM problems
      LEFT JOIN LATERAL (
        SELECT
          COALESCE(pg_catalog.bool_or((answer.call_site_key = problems.call_site_key AND answer.actor_ref = problems.actor_ref)
            OR (problems.reader_answer IS NOT NULL AND answer.actor_ref = problems.actor_ref AND answer.started_at >= problems.finished_at
              AND (CASE WHEN answer.call_site_key ~ '^WEB:read1:[0-9]{1,9}:[0-9]{1,9}$'
                AND pg_catalog.split_part(answer.call_site_key, ':', 3) = problems.reader_answer
                THEN pg_catalog.split_part(answer.call_site_key, ':', 4)::integer END) > problems.reader_batch)), false) AS again,
          COALESCE(pg_catalog.bool_or(answer.call_site_key = 'REPAIR:STRUCTURE:' || problems.call_site_key), false) AS repaired,
          COALESCE(pg_catalog.bool_or((answer.call_site_key = problems.call_site_key AND answer.actor_ref <> problems.actor_ref)
            OR (NOT problems.backup AND answer.call_site_key = problems.call_site_key || ':BACKUP')
            OR answer.call_site_key = problems.seat_twin
            OR (problems.writer IS NOT NULL AND answer.actor_ref <> problems.actor_ref AND answer.call_site_key ~ ':[0-9]+$'
              AND pg_catalog.regexp_replace(pg_catalog.regexp_replace(answer.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER') = problems.writer)),
            false) AS backup
        FROM ledger.ledger_entry AS answer
        WHERE answer.run_id = problems.run_id AND answer.subject_item_id = problems.subject_item_id
          AND answer.action_kind = 'MODEL_CALL' AND answer.outcome = 'OK' AND answer.sequence > problems.sequence
      ) AS later ON problems.run_id IS NOT NULL
    ), spend AS MATERIALIZED (
      SELECT charge.attempt_id, pg_catalog.sum(charge.charge_micros)::bigint AS charge_micros,
        pg_catalog.sum(charge.input_tokens)::bigint AS input_tokens, pg_catalog.sum(charge.output_tokens)::bigint AS output_tokens
      FROM ledger.model_spend AS charge
      WHERE charge.charged_on >= v_from - 1 AND charge.attempt_id IN (SELECT ended.attempt_id FROM ended WHERE ended.attempt_id IS NOT NULL)
      GROUP BY charge.attempt_id
    ), issues AS (
      SELECT ended.site, ended.actor_ref, issue.entry, pg_catalog.count(*) AS times
      FROM ended CROSS JOIN LATERAL pg_catalog.unnest(ended.refusal_issues) AS issue(entry)
      WHERE ended.kind = 'FORM_REFUSED'
      GROUP BY ended.site, ended.actor_ref, issue.entry
    ), lines AS (
      SELECT ended.site, ended.actor_ref, ended.kind, pg_catalog.count(*) AS times,
        pg_catalog.count(*) FILTER (WHERE ended.ended = 'ASKED_AGAIN') AS asked_again,
        pg_catalog.count(*) FILTER (WHERE ended.ended = 'REPAIRED') AS repaired,
        pg_catalog.count(*) FILTER (WHERE ended.ended = 'BACKUP') AS backup,
        pg_catalog.count(*) FILTER (WHERE ended.ended = 'NOT_ANSWERED') AS not_answered,
        pg_catalog.count(*) FILTER (WHERE ended.ended = 'UNKNOWN') AS unknown,
        pg_catalog.count(*) FILTER (WHERE ended.backup) AS backup_sends,
        COALESCE(pg_catalog.sum(spend.charge_micros), 0)::bigint AS charge_micros,
        COALESCE(pg_catalog.jsonb_agg(DISTINCT ended.thinking_level ORDER BY ended.thinking_level)
          FILTER (WHERE ended.thinking_level IS NOT NULL), '[]'::jsonb) AS levels,
        pg_catalog.max(ended.token_ceiling) FILTER (WHERE ended.kind = 'CUT_OFF') AS limit_max,
        (pg_catalog.array_agg(pg_catalog.jsonb_build_object('thinking_tokens', ended.thinking_tokens, 'limit', ended.token_ceiling)
            ORDER BY ended.thinking_tokens::numeric / NULLIF(ended.token_ceiling, 0) DESC, ended.sequence DESC)
          FILTER (WHERE ended.kind = 'CUT_OFF' AND ended.thinking_tokens IS NOT NULL AND ended.token_ceiling > 0))[1] AS peak,
        pg_catalog.count(*) FILTER (WHERE ended.kind = 'FORM_REFUSED' AND ended.refusal_issues IS NULL) AS unrecorded
      FROM ended LEFT JOIN spend ON spend.attempt_id = ended.attempt_id
      GROUP BY ended.site, ended.actor_ref, ended.kind
    ), newest AS MATERIALIZED (
      SELECT ended.* FROM ended ORDER BY ended.finished_at DESC, ended.sequence DESC LIMIT 200
    ), roots AS (
      SELECT found.run_id, found.root_run_id
      FROM ledger.ai_cost_roots(ARRAY(SELECT DISTINCT newest.run_id FROM newest WHERE newest.run_id IS NOT NULL)) AS found
    )
    SELECT pg_catalog.jsonb_build_object(
      'from', pg_catalog.to_char(v_from, 'YYYY-MM-DD'),
      'to', pg_catalog.to_char(v_today, 'YYYY-MM-DD'),
      'sends', (SELECT pg_catalog.count(*) FROM sends),
      'problems', (SELECT pg_catalog.count(*) FROM ended),
      'calls', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('site', counted.site, 'model', counted.actor_ref, 'sends', counted.sends)
          ORDER BY counted.site, counted.actor_ref)
        FROM (SELECT sends.site, sends.actor_ref, pg_catalog.count(*) AS sends FROM sends GROUP BY sends.site, sends.actor_ref) AS counted), '[]'::jsonb),
      'lines', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'site', lines.site, 'model', lines.actor_ref, 'kind', lines.kind, 'times', lines.times,
          'asked_again', lines.asked_again, 'repaired', lines.repaired, 'backup', lines.backup, 'not_answered', lines.not_answered,
          'unknown', lines.unknown, 'backup_sends', lines.backup_sends, 'charge_micros', lines.charge_micros, 'levels', lines.levels,
          'limit_max', lines.limit_max, 'peak', lines.peak, 'unrecorded', lines.unrecorded,
          'issues', CASE WHEN lines.kind = 'FORM_REFUSED' THEN COALESCE((SELECT pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object('entry', issues.entry, 'times', issues.times) ORDER BY issues.times DESC, issues.entry)
            FROM issues WHERE issues.site = lines.site AND issues.actor_ref = lines.actor_ref), '[]'::jsonb) ELSE '[]'::jsonb END)
          ORDER BY lines.site, lines.actor_ref, lines.kind)
        FROM lines), '[]'::jsonb),
      'latest', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'at', newest.finished_at, 'run_id', newest.run_id, 'root_run_id', roots.root_run_id, 'started_at', root.as_of,
          'plan_tier', root.plan_tier,
          'publication_ref', CASE WHEN roots.root_run_id IS NULL THEN NULL ELSE core.current_publication_of_run(roots.root_run_id) END,
          'site', newest.site, 'model', newest.actor_ref, 'level', newest.thinking_level, 'kind', newest.kind, 'backup', newest.backup,
          'issues', pg_catalog.to_jsonb(newest.refusal_issues), 'input_tokens', spend.input_tokens, 'output_tokens', spend.output_tokens,
          'thinking_tokens', newest.thinking_tokens, 'limit', newest.token_ceiling, 'charge_micros', spend.charge_micros,
          'ended', newest.ended, 'reply_ref', newest.raw_artifact_ref)
          ORDER BY newest.finished_at DESC, newest.sequence DESC)
        FROM newest
        LEFT JOIN roots ON roots.run_id = newest.run_id
        LEFT JOIN core.run AS root ON root.run_id = roots.root_run_id
        LEFT JOIN spend ON spend.attempt_id = newest.attempt_id), '[]'::jsonb),
      'tasks', pg_catalog.jsonb_build_object(
        -- A report version that ended FAILED, with its code (0136's CHECK keeps it a code).
        'reports', (SELECT pg_catalog.jsonb_build_object('count', pg_catalog.count(*),
            'newest', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_id', failed.report_id, 'root_run_id', failed.root_run_id,
                'version', failed.report_version, 'failure_code', failed.failure_code, 'at', failed.recorded_at)
              ORDER BY failed.recorded_at DESC, failed.report_id) FILTER (WHERE failed.place <= 50), '[]'::jsonb))
          FROM (SELECT report.report_id, report.root_run_id, report.report_version, report.failure_code, report.recorded_at,
              pg_catalog.row_number() OVER (ORDER BY report.recorded_at DESC, report.report_id) AS place
            FROM identity.investigation_report AS report
            WHERE report.outcome = 'FAILED' AND report.recorded_at >= v_since) AS failed),
        -- A first debate's story that ended FAILED, with its code (0074's CHECK keeps it a code).
        'stories', (SELECT pg_catalog.jsonb_build_object('count', pg_catalog.count(*),
            'newest', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('story_id', failed.story_id, 'run_id', failed.run_id,
                'failure_code', failed.failure_code, 'at', failed.created_at)
              ORDER BY failed.created_at DESC, failed.story_id) FILTER (WHERE failed.place <= 50), '[]'::jsonb))
          FROM (SELECT story.story_id, story.run_id, story.failure_code, story.created_at,
              pg_catalog.row_number() OVER (ORDER BY story.created_at DESC, story.story_id) AS place
            FROM serve.answer_story AS story
            WHERE story.outcome = 'FAILED' AND story.created_at >= v_since) AS failed),
        -- A debate asked in the span whose work item ended FAILED, with its reason when the reason is a code. A dig is left out: the
        -- Failed steps tab lists digs. The work item keeps no time of its failure, so the debate's own time is when it was asked.
        'debates', (SELECT pg_catalog.jsonb_build_object('count', pg_catalog.count(*),
            'newest', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('work_item_id', failed.work_item_id, 'run_id', failed.run_id,
                'reason', failed.reason, 'started_at', failed.as_of)
              ORDER BY failed.as_of DESC, failed.work_item_id) FILTER (WHERE failed.place <= 50), '[]'::jsonb))
          FROM (SELECT item.work_item_id, item.run_id, run.as_of,
              CASE WHEN item.terminal_reason ~ '^[A-Za-z0-9_:.>-]{1,200}$' THEN item.terminal_reason END AS reason,
              pg_catalog.row_number() OVER (ORDER BY run.as_of DESC, item.work_item_id) AS place
            FROM core.work_item AS item JOIN core.run AS run ON run.run_id = item.run_id
            WHERE item.state = 'FAILED' AND run.as_of >= v_since
              AND NOT EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = item.run_id AND member.parent_run_id IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = item.run_id)) AS failed)))
  );
END;
$$;

-- 2. The Owner's door ------------------------------------------------------------------------------------------------------------
-- On the API's billing role, as 0207's: TEAM_GRANT (the Owner's alone) asked before anything is read, and again at the end.
CREATE OR REPLACE FUNCTION staff.read_ai_problems(p_context jsonb, p_token text, p_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_ai_problems(p_days);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

-- 3. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- The read keeps the migration's owner, as 0207's reads do (it owns the ledger and calls 0207's walk). The door is the staff
-- owner's, as 0207's are, and that owner may call the read it calls. No other login may call either.
ALTER FUNCTION staff.read_ai_problems(jsonb,text,integer) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.read_ai_problems(integer), staff.read_ai_problems(jsonb,text,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_ai_problems(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_ai_problems(jsonb,text,integer) TO debateai_billing_runtime;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $ai_problems_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['ledger.read_ai_problems(integer)', 'staff.read_ai_problems(jsonb,text,integer)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'AI_PROBLEMS_0234_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- The read is the staff owner's alone; the door the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_problems(integer)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_problems(jsonb,text,integer)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'AI_PROBLEMS_0234_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p
      WHERE p.oid = pg_catalog.to_regprocedure('staff.read_ai_problems(jsonb,text,integer)'))) <> 'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'AI_PROBLEMS_0234_CONTRACT door';
  END IF;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_problems(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'AI_PROBLEMS_0234_CONTRACT staff owner';
  END IF;
END
$ai_problems_contract$;
