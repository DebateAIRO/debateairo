-- 0240 · The backups the two AI reads missed (migrations/lineage/README.md "Backups in the AI reads (0240)").
--
-- Plain words. The team's "AI problems" tab (0234's read, 0235's door) says how each failed AI call ended: the same AI answered when
-- asked again, the repair AI put the reply into its form, a backup AI answered, or nobody answered. Its backup rule knew the backup
-- checkers (`:BACKUP`), a seat's runner-up beside its main (`:seat:main`, `:seat:runnerUp`), another AI at the same key (a classic
-- debate's answer and checker backups answer there), and a story's or a report's backup writer at a later round. Three of today's
-- backups answer at keys that rule did not know, so a call another AI took over was counted as "not answered":
--   - a path debate's main answer: after the first writer's `COMPOSER:SYNTHESIZER:INITIAL:1` cannot be had, another maker's AI
--     writes at `COMPOSER:SYNTHESIZER:RETRY:<r>`, on the rounds after the first writer's (apps/runner paths-main-answer.ts, the
--     report's writer rule, packages/story backup.ts). Read by the subject every call of that answer names (`paths-main-answer`):
--     a classic debate's answer uses the same keys, its rounds are its own writer's, and its backups answer at the planned key;
--   - the web planner and web readers 2 and 3: the first key has no seat suffix, and the backup answers at the same key with
--     `:seat:runnerUp` after it (`WEB:plan`, `WEB:plan:<pick>`, `WEB:read-top:<answer>:<reader>`, `WEB_RESEARCHED:read-top:<reader>`);
--   - the check of a contribution to a public debate: the first maker at `CONTRIBUTION_CHECK:CHECKER:1`, every other maker in turn
--     at `:2` (apps/runner public-contribution.ts).
-- The team's "Every AI call" table (0236's read, 0238's next version) marks each call a second send or a backup by the same rules,
-- and had the gap twice: a path debate's backup writer was neither a backup (its writer rule did not know the keys) and its first
-- round was "the same AI again" (every `:RETRY:<n>` was); and a contribution check's first backup at `:2` was no backup. Its
-- runner-up rule (`:seat:runnerUp`) already marks the web backups.
--   ledger.read_ai_problems_v2      0234's read, word for word but for its name and the three rules: the path debate's main answer
--                                   as one writer, a key with no seat suffix beside its `:seat:runnerUp`, and the contribution
--                                   check's `:2` after its `:1`.
--   staff.read_ai_problems_v3       0235's door to it, word for word but for its name and the read it calls: the Owner always; a
--                                   member the Owner gave "may read AI work" only while the server offers the reading, and with
--                                   every charge left out.
--   ledger.read_debate_ai_calls_v3  0238's read, word for word but for its name and the two rules: the path debate's main answer as
--                                   one writer (so its backup writer is a backup, and its first round no second send), and the
--                                   contribution check's `:2` a backup.
--   staff.read_debate_ai_calls_v3   0238's door to it, word for word but for its name and the read it calls.
-- What makes a call a problem, its kind, every count, the money, the pages and the doors' rules are the earlier versions'. 0234's,
-- 0235's and 0238's functions stay exactly as they are, for the release before, which calls them: a step uploaded beside a running
-- release adds a new function rather than replacing one an earlier step defines. Nothing a person or a model wrote is read: ids,
-- codes, counts, amounts, token counts and times only.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: four new functions, which the release before never calls; no table, column, index, earlier
--                   function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The AI problems of a span of days ------------------------------------------------------------------------------------------
-- 0234's ledger.read_ai_problems, word for word, but for its name and, in how a problem send ended, three more ways a backup AI
-- answered (above). Its argument, its answer's keys, its kinds, its counts, its charges, its newest sends, its tasks and its refusal
-- (AI_PROBLEMS_INPUT_INVALID) are 0234's (migrations/0234_ai_problems.sql, section 1).
CREATE OR REPLACE FUNCTION ledger.read_ai_problems_v2(p_days integer) RETURNS jsonb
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
        -- The seat's other key: a seat's main and its runner-up answer the same call under these two suffixes. A key with no seat
        -- suffix has its runner-up at the same key with `:seat:runnerUp` after it (the web planner's and readers 2 and 3's backups).
        CASE WHEN sends.call_site_key ~ ':seat:main$' THEN pg_catalog.regexp_replace(sends.call_site_key, ':seat:main$', ':seat:runnerUp')
          WHEN sends.call_site_key ~ ':seat:runnerUp$' THEN pg_catalog.regexp_replace(sends.call_site_key, ':seat:runnerUp$', ':seat:main')
          ELSE sends.call_site_key || ':seat:runnerUp'
        END AS seat_twin,
        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds. A path
        -- debate's main answer is one writer at `COMPOSER:SYNTHESIZER:INITIAL:1`, then `RETRY:<r>` (apps/runner paths-main-answer.ts),
        -- named by its own subject: a classic debate's answer uses the same keys, and its backups answer at the planned key.
        CASE WHEN sends.call_site_key ~ '^(STORY:STORYTELLER|(INVESTIGATION_REPORT|PUBLIC_REPORT):(ANSWER|ANSWER_ASKED|STORY)|ANSWER_UPDATE:(ANSWER|ANSWER_ASKED)|PATH_REWRITE:WRITER|PATH_CLIMB:WRITER):[0-9]+$'
          THEN pg_catalog.regexp_replace(pg_catalog.regexp_replace(sends.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER')
          WHEN sends.subject_item_id = 'paths-main-answer' AND sends.call_site_key ~ '^COMPOSER:SYNTHESIZER:(INITIAL|RETRY):[0-9]+$'
            THEN 'COMPOSER:SYNTHESIZER'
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
              AND pg_catalog.regexp_replace(pg_catalog.regexp_replace(answer.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER') = problems.writer)
            -- A path debate's main answer: another AI wrote a round of the same writer (a backup writer's loop numbers its rounds
            -- after the first writer's, `RETRY:<r>`).
            OR (problems.writer = 'COMPOSER:SYNTHESIZER' AND answer.actor_ref <> problems.actor_ref
              AND answer.call_site_key ~ '^COMPOSER:SYNTHESIZER:(INITIAL|RETRY):[0-9]+$')
            -- The check of a contribution to a public debate: the first maker at `:1`, every other maker in turn at `:2`
            -- (apps/runner public-contribution.ts).
            OR (problems.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:1' AND answer.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:2'
              AND answer.actor_ref <> problems.actor_ref)),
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

-- 2. Its door ---------------------------------------------------------------------------------------------------------------------
-- 0235's staff.read_ai_problems_v2, word for word, but for its name and the read it calls: 0235's staff.ai_work_access_internal says
-- OWNER, READER or nobody before anything is read, and again at the end. The Owner always, with every charge (`money` true); a
-- reader only while the server offers the reading (`p_offered`, the API's setting), with each line's and each send's charge left out
-- (`money` false).
CREATE OR REPLACE FUNCTION staff.read_ai_problems_v3(p_context jsonb,p_token text,p_days integer,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_ai_problems_v2(p_days);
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

-- 3. One debate's calls --------------------------------------------------------------------------------------------------------
-- 0238's ledger.read_debate_ai_calls_v2, word for word, but for its name and, in how a call was sent, the path debate's main answer
-- as one writer and the contribution check's `:2` as a backup (above). Its arguments, its answer's keys, its order, its pages, its
-- cursor, its refusals and the indexes it reads by are 0236's and 0238's (migrations/0238_cache_write_tokens.sql, section 2).
CREATE OR REPLACE FUNCTION ledger.read_debate_ai_calls_v3(p_ref uuid, p_after bigint, p_problems boolean, p_money boolean) RETURNS jsonb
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
        -- A write-and-check loop's writer, without its round: a backup writer writes the same step at later rounds (0240's rule,
        -- with a path debate's main answer one writer at `COMPOSER:SYNTHESIZER:INITIAL:1`, then `RETRY:<r>`, by its own subject).
        CASE WHEN entry.call_site_key ~ '^(STORY:STORYTELLER|(INVESTIGATION_REPORT|PUBLIC_REPORT):(ANSWER|ANSWER_ASKED|STORY)|ANSWER_UPDATE:(ANSWER|ANSWER_ASKED)|PATH_REWRITE:WRITER|PATH_CLIMB:WRITER):[0-9]+$'
          THEN pg_catalog.regexp_replace(pg_catalog.regexp_replace(entry.call_site_key, ':[0-9]+$', ''), ':ANSWER_ASKED$', ':ANSWER')
          WHEN entry.subject_item_id = 'paths-main-answer' AND entry.call_site_key ~ '^COMPOSER:SYNTHESIZER:(INITIAL|RETRY):[0-9]+$'
            THEN 'COMPOSER:SYNTHESIZER'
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
          -- A numbered retry (`:RETRY:<n>`) is the same AI asked again, but for a path debate's backup writer's first round: no
          -- earlier round of that writer is its own.
          'second_send', shown.at_key_by_ai > 1
            OR (shown.call_site_key ~ ':RETRY:[0-9]+$' AND (shown.writer IS DISTINCT FROM 'COMPOSER:SYNTHESIZER' OR shown.at_writer_by_ai > 1))
            OR COALESCE(shown.reply_form IN ('PATCH', 'FULL', 'LENGTH_RETRY'), false),
          -- A contribution check's `:2` is always another maker after the first (apps/runner public-contribution.ts).
          'backup', shown.backup_key OR shown.call_site_key ~ ':seat:runnerUp$' OR shown.call_site_key = 'CONTRIBUTION_CHECK:CHECKER:2'
            OR shown.at_key > shown.at_key_by_ai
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

-- 4. Its door ---------------------------------------------------------------------------------------------------------------------
-- 0238's staff.read_debate_ai_calls_v2, word for word, but for its name and the read it calls: the Owner always, with each call's
-- charge; a reader only while the server offers the reading, and with no charge. SQL NULL when the id names no debate.
CREATE OR REPLACE FUNCTION staff.read_debate_ai_calls_v3(p_context jsonb, p_token text, p_ref uuid, p_after bigint, p_problems boolean, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_debate_ai_calls_v3(p_ref,p_after,p_problems,v_access='OWNER');
 IF staff.ai_work_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN CASE WHEN v_result IS NULL THEN NULL ELSE v_result||jsonb_build_object('money',v_access='OWNER') END;
END $$;

-- 5. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- As 0234's, 0235's and 0238's: each read keeps the migration's owner (it owns the ledger and calls 0207's walk); each door is the
-- staff owner's, and that owner may call the read it calls. No other login may call any of them.
ALTER FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.read_ai_problems_v2(integer), staff.read_ai_problems_v3(jsonb,text,integer,boolean),
  ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean), staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_ai_problems_v2(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;

-- 6. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $backups_in_ai_reads_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['ledger.read_ai_problems_v2(integer)', 'staff.read_ai_problems_v3(jsonb,text,integer,boolean)',
    'ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)', 'staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'BACKUPS_IN_AI_READS_0240_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- Each read is the staff owner's alone; each door the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_problems_v2(integer)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_problems_v3(jsonb,text,integer,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'BACKUPS_IN_AI_READS_0240_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.read_ai_problems_v3(jsonb,text,integer,boolean)', 'staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)'] LOOP
    IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name))) <> 'debateai_staff_security_owner' THEN
      RAISE EXCEPTION 'BACKUPS_IN_AI_READS_0240_CONTRACT door %', v_name;
    END IF;
  END LOOP;
  -- Each read keeps the owner of the read it follows.
  IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_problems_v2(integer)'::regprocedure))
      IS DISTINCT FROM pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_ai_problems(integer)'::regprocedure))
    OR pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)'::regprocedure))
      IS DISTINCT FROM pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)'::regprocedure)) THEN
    RAISE EXCEPTION 'BACKUPS_IN_AI_READS_0240_CONTRACT read owner';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['ledger.read_ai_problems_v2(integer)', 'ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)',
    'staff.ai_work_access_internal(jsonb,text)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'BACKUPS_IN_AI_READS_0240_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
END
$backups_in_ai_reads_contract$;
