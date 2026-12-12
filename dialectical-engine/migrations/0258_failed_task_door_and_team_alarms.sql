-- 0258 · The failed task's door and the team alarms (migrations/lineage/README.md "The failed task's door and the team alarms (0258)").
--
-- Plain words. Two things for the Team page's "AI problems" tab.
--
-- 1. The door to a failed task's content. 0235 lets the Owner, and each member the Owner allowed to read AI work, open one stored AI
--    reply. When a debate or a dig stops on our side, finding the cause needs more: the message sent to an AI, an AI's reply, a page's
--    text with its quotes, and the message our own check stopped before it was sent (0254's identity.refused_prompt). This door opens
--    those, for failed tasks only, one item at a time, each opening in the staff audit trail. Same who-may as 0235 (the Owner; a
--    member allowed to read AI work), only while the server offers the reading (the API's IMPROVE_READING_OFFERED, handed in as
--    `p_offered`), with the team tools open (the independent alert), and in 0235's order: the checks, the opening's row, the audit row,
--    then the sealed item handed to the API, which opens it under the debate's own key; then the database is asked again.
--    "Failed tasks only": the debate's or dig's newest work item is FAILED now, it was written FAILED less than the 30 days of 0253 ago
--    (identity.failed_debate_passage_hold), and 0254 holds a failure row for that work item. While it runs again the door is closed;
--    once it finishes it is closed for good. Whether the stop was ours is the API's one rule (apps/api run-continue.ts `stopIsOurs`),
--    which 0257 restates word for word as core.run_stop_is_ours: the API reads the stop's reason first and judges it; then the opening
--    and the confirmation judge it again in the database, with the API's lists of stops that are not ours, and refuse (NOT_OURS) as the
--    API would, and the opening refuses too if the newest work item no longer carries the reason the API judged.
--    Off means off: when the debate's person turned "Help us improve" off (0235's identity.improve_setting, read as 0235 reads it: no
--    row is on), nothing opens and nothing of what the task holds is listed: the team sees the stop's codes and times only.
--    Refused, nothing written: a debate erased, its key gone, its account closed or closing, or one that changed hands (GONE).
-- 2. Team alarms as rows. packages/kernel teamAlarm writes one journal line when one of our checks lets paid work go on in a softer way.
--    The database cannot read the server's journal, so the runner and the API each also write the line here, from a background queue
--    that never slows or fails the work that raised it: when, the alarm's name, the run if one is named, the facts exactly as the line
--    carries them (codes, ids, whole numbers, yes or no; at most 2 KiB) and which process wrote it. At most 200 rows per alarm name and
--    2,000 in all per UTC day are listed; the rest are counted per name and day. Rows go after 90 days.
--
--   identity.failed_task_opening   one row per opening of a failed task's item while it is being made: the operation, the account, the
--                                  run, its work item with when it failed and its stop's reason, the kind and id of the item, the
--                                  staff member, when. Shown to nobody; the
--                                  confirmation reads it; a row older than an hour goes at the next opening, and every row with its
--                                  account. 0235's identity.ai_work_opening cannot take these kinds (its basis CHECK), so this is its own.
--   core.team_alarm                one row per alarm listed. Never changed; a row goes only once it is 90 days old.
--   core.team_alarm_day            per UTC day and alarm name: how many rows were listed and how many more were only counted.
--
-- The team's doors (debateai_billing_runtime, owned by debateai_staff_security_owner, as 0235's and 0242's):
--   staff.list_failed_task_content(context, token, run, offered)  what a failed task holds: the door's state, its work item and its
--                                  stop's reason, and, only while items may be opened (OPEN), its calls (attempt id, call site, AI, how
--                                  it ended, whether a prompt is kept, the reply's id), its page texts (page id, size, how many quotes)
--                                  and its refused prompts (id, number, code, call site, whether kept). Ids, codes and counts. The Owner
--                                  always; a member allowed to read AI work only while the server offers the reading. Not audited: it
--                                  opens nothing.
--   staff.open_failed_task(context, token, run, kind, item, reason, operation, alert, offered, not_ours)  one opening.
--   staff.confirm_failed_task(context, token, operation, offered, not_ours)  after the API opened the seal, every check again.
--   staff.read_team_alarms(context, token, days, offered)  the alarms of the last 1 to 90 UTC days and what was only counted; the
--                                  late-work list's rule (the Owner; a member allowed to read AI work while it is offered), and for a
--                                  member no fact that is an amount of money (a fact whose name ends in `Micros`), as 0235 leaves the
--                                  charges out of the AI problems a member reads.
-- The writers (the cross-account marker: the runner's login and the API's system login):
--   core.record_team_alarm(alarm, run, facts, source)  LISTED or COUNTED; a fact that is not a code, an id, a whole number, a yes or
--                                  no, or a facts object over 2 KiB, is refused (22023 TEAM_ALARM_INVALID).
--   core.retire_team_alarms(limit)  the rows and day counts older than 90 days, at most `limit` rows a call.
--
-- No question, answer, page, quote, prompt or reply text is read or written here in the clear: the door hands out sealed values the
-- database cannot open, and every plain column holds ids, codes, counts and times.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: three new tables and fourteen new functions (the alarms' guard among them), which the release
--                   before never reads, writes or calls. No earlier table, function, CHECK or grant changes: 0235's staff.ai_work_access_internal
--                   and 0085's staff.record_mutation, 0253's identity.failed_debate_passage_hold, 0040's core.run_private_content_is_live
--                   and 0257's core.run_stop_is_ours are called, not changed.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, and core.install_truncate_guard (idempotent, 0056).

-- 1. The openings of a failed task's items ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.failed_task_opening (
  -- The staff audit row's operation id (staff.audit_event.operation_id), one opening each.
  operation_id uuid PRIMARY KEY,
  -- The account whose debate the item is in; the row leaves with it, and the confirmation then refuses.
  user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
  run_id uuid NOT NULL,
  -- The failed work item the opening was allowed on, when it was written FAILED and the stop's reason then: the confirmation refuses
  -- once the debate's newest work item is another, no longer FAILED, or failed again or with another stop since.
  work_item_id uuid NOT NULL,
  failed_at timestamptz NOT NULL,
  -- A copy of the work item's own terminal_reason, a code the runner wrote.
  stop_reason text NOT NULL,
  -- PROMPT (ledger.call_prompt, by its attempt id), REPLY (ledger.raw_artifact), PAGE (identity.web_page_text with its quotes, by the
  -- page id) or REFUSED_PROMPT (identity.refused_prompt, by its prompt id).
  kind text NOT NULL CONSTRAINT failed_task_opening_kind_check CHECK (kind IN ('PROMPT','REPLY','PAGE','REFUSED_PROMPT')),
  item_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
CREATE INDEX IF NOT EXISTS failed_task_opening_opened ON identity.failed_task_opening (opened_at);
CREATE INDEX IF NOT EXISTS failed_task_opening_user ON identity.failed_task_opening (user_id);
SELECT core.install_truncate_guard('identity.failed_task_opening');
-- An opening's row says what was checked; nothing changes it afterwards. It goes when it is an hour old, or with its account.
DROP TRIGGER IF EXISTS failed_task_opening_immutable ON identity.failed_task_opening;
CREATE TRIGGER failed_task_opening_immutable BEFORE UPDATE ON identity.failed_task_opening
  FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The team alarms ------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.team_alarm (
  alarm_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raised_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  -- The alarm's own name, as packages/kernel teamAlarmLine writes it (an upper-case code, or UNSHOWN).
  alarm text NOT NULL CONSTRAINT team_alarm_name_check CHECK (alarm ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  -- The run the facts name (their `runId`), when it is an id; no foreign key: the row is about the alarm, not the debate.
  run_id uuid,
  -- The line's facts as the journal line carries them, the alarm's name and kind left out: codes, ids, whole numbers, yes or no.
  facts jsonb NOT NULL CONSTRAINT team_alarm_facts_check CHECK (pg_catalog.jsonb_typeof(facts) = 'object' AND pg_catalog.octet_length(facts::text) <= 2048),
  -- Which process wrote it.
  source text NOT NULL CONSTRAINT team_alarm_source_check CHECK (source IN ('RUNNER','API'))
);
CREATE INDEX IF NOT EXISTS team_alarm_raised ON core.team_alarm (raised_at);
SELECT core.install_truncate_guard('core.team_alarm');

CREATE TABLE IF NOT EXISTS core.team_alarm_day (
  day date NOT NULL,
  alarm text NOT NULL CONSTRAINT team_alarm_day_name_check CHECK (alarm ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  listed integer NOT NULL DEFAULT 0 CONSTRAINT team_alarm_day_listed_check CHECK (listed >= 0),
  counted integer NOT NULL DEFAULT 0 CONSTRAINT team_alarm_day_counted_check CHECK (counted >= 0),
  CONSTRAINT team_alarm_day_pkey PRIMARY KEY (day, alarm)
);
SELECT core.install_truncate_guard('core.team_alarm_day');

-- How long an alarm's row and its day's counts are kept. The one place the length is written. Private.
CREATE OR REPLACE FUNCTION core.team_alarm_keep() RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT interval '90 days'
$$;

-- Appended, never changed: no UPDATE, and a DELETE only of a row older than the 90 days (the retirement below).
CREATE OR REPLACE FUNCTION core.guard_team_alarm() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.raised_at < pg_catalog.clock_timestamp() - core.team_alarm_keep() THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='TEAM_ALARM_APPEND_ONLY';
END
$$;
DROP TRIGGER IF EXISTS guard_team_alarm ON core.team_alarm;
CREATE TRIGGER guard_team_alarm BEFORE UPDATE OR DELETE ON core.team_alarm FOR EACH ROW EXECUTE FUNCTION core.guard_team_alarm();

-- 3. The state of a failed task, and what it holds ----------------------------------------------------------------------------
-- The door's state for one run: GONE (no live account owns it alone, its closing is asked for, or its private content is not live),
-- NOT_FAILED (no such run, its newest work item is not FAILED, it failed before 0253 dated failures or more than the 30 days ago, or
-- 0254 holds no failure row for that work item), TURNED_OFF (failed, and its person turned "Help us improve" off) or OPEN. With a failed
-- one: {userId, workItemId, failedAt, holdsUntil, terminalReason, failures}. Ids, codes, counts and times; reads no sealed column.
CREATE OR REPLACE FUNCTION identity.failed_task_state_internal(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_owners integer;
  v_owner uuid;
  v_user uuid;
  v_item core.work_item%ROWTYPE;
BEGIN
  IF p_run IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASK_INPUT_INVALID'; END IF;
  -- The debate's account: every ownership event of the run names one owner, the one whose key seals the run (0235's reading).
  SELECT pg_catalog.count(DISTINCT event.owner_ref), pg_catalog.min(event.owner_ref::text)::uuid INTO v_owners, v_owner
    FROM core.run_ownership_event AS event WHERE event.run_id = p_run;
  IF v_owners = 0 THEN RETURN pg_catalog.jsonb_build_object('state', 'NOT_FAILED'); END IF;
  SELECT account.user_id INTO v_user FROM identity."user" AS account WHERE account.owner_ref = v_owner AND account.state = 'active';
  IF v_user IS NULL OR v_owners <> 1
    OR EXISTS (SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id = v_user AND closing.cancelled_at IS NULL)
    OR core.run_private_content_is_live(p_run) IS DISTINCT FROM true THEN
    RETURN pg_catalog.jsonb_build_object('state', 'GONE');
  END IF;
  SELECT * INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run ORDER BY item.created_at_seq DESC LIMIT 1;
  IF v_item.work_item_id IS NULL OR v_item.state <> 'FAILED' OR v_item.failed_at IS NULL
    OR v_item.failed_at <= pg_catalog.clock_timestamp() - identity.failed_debate_passage_hold()
    OR NOT EXISTS (SELECT 1 FROM core.run_failure AS failure WHERE failure.run_id = p_run AND failure.work_item_id = v_item.work_item_id) THEN
    RETURN pg_catalog.jsonb_build_object('state', 'NOT_FAILED');
  END IF;
  RETURN pg_catalog.jsonb_build_object(
    'state', CASE WHEN EXISTS (SELECT 1 FROM identity.improve_setting AS setting WHERE setting.user_id = v_user AND NOT setting.enabled)
      THEN 'TURNED_OFF' ELSE 'OPEN' END,
    'userId', v_user, 'workItemId', v_item.work_item_id, 'failedAt', v_item.failed_at,
    'holdsUntil', v_item.failed_at + identity.failed_debate_passage_hold(), 'terminalReason', v_item.terminal_reason,
    'failures', (SELECT pg_catalog.count(*) FROM core.run_failure AS failure WHERE failure.run_id = p_run AND failure.work_item_id = v_item.work_item_id));
END
$$;

-- What a failed run holds, by ids and kinds: {calls_total, calls: the newest 1,000 attempts in the order they started [{attempt_id, at,
-- site, model, outcome, prompt, reply_ref}], pages: [{page_id, at, chars, quotes}] (at most 500), refused_prompts: [{prompt_id,
-- refusal_no, at, code, site, kept}]}. A call is an attempt of the run: its ledger rows (the newest names its site, AI and outcome; the
-- reply is the newest an AI call row names) and its kept prompt, either of which may be missing (a call that never ended has a prompt
-- and no row). `site`: the call-site key with every uuid in it read as '#', as 0234's and 0236's reads read it. Reads no sealed column.
CREATE OR REPLACE FUNCTION identity.failed_task_items_internal(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASK_INPUT_INVALID'; END IF;
  RETURN (
    WITH sends AS MATERIALIZED (
      SELECT entry.attempt_id,
        (pg_catalog.array_agg(entry.call_site_key ORDER BY entry.sequence DESC))[1] AS site,
        (pg_catalog.array_agg(entry.actor_ref ORDER BY entry.sequence DESC))[1] AS model,
        (pg_catalog.array_agg(entry.outcome ORDER BY entry.sequence DESC))[1] AS outcome,
        (pg_catalog.array_agg(entry.raw_artifact_ref ORDER BY entry.sequence DESC) FILTER (WHERE entry.raw_artifact_ref IS NOT NULL))[1] AS reply_ref,
        pg_catalog.min(entry.started_at) AS started_at
      FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = p_run AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
      GROUP BY entry.attempt_id
    ), prompts AS MATERIALIZED (
      SELECT prompt.attempt_id, prompt.recorded_at FROM ledger.call_prompt AS prompt WHERE prompt.run_id = p_run
    ), calls AS MATERIALIZED (
      SELECT COALESCE(sends.attempt_id, prompts.attempt_id) AS attempt_id, COALESCE(sends.started_at, prompts.recorded_at) AS at,
        sends.site, sends.model, sends.outcome, prompts.attempt_id IS NOT NULL AS prompt, sends.reply_ref
      FROM sends FULL JOIN prompts ON prompts.attempt_id = sends.attempt_id
    ), shown AS MATERIALIZED (
      SELECT calls.* FROM calls ORDER BY calls.at DESC, calls.attempt_id DESC LIMIT 1000
    )
    SELECT pg_catalog.jsonb_build_object(
      'calls_total', (SELECT pg_catalog.count(*) FROM calls),
      'calls', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('attempt_id', shown.attempt_id, 'at', shown.at,
          'site', pg_catalog.regexp_replace(shown.site, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi'),
          'model', shown.model, 'outcome', shown.outcome, 'prompt', shown.prompt, 'reply_ref', shown.reply_ref)
          ORDER BY shown.at, shown.attempt_id) FROM shown), '[]'::jsonb),
      'pages', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('page_id', kept.page_id, 'at', kept.stored_at,
          'chars', kept.text_chars, 'quotes', kept.quotes) ORDER BY kept.stored_at, kept.page_id)
        FROM (SELECT text_row.page_id, text_row.stored_at, page.text_chars,
            (SELECT pg_catalog.count(*) FROM identity.web_extract AS extract_row WHERE extract_row.page_id = text_row.page_id
              AND extract_row.run_id = p_run) AS quotes
          FROM identity.web_page_text AS text_row
          LEFT JOIN identity.web_page AS page ON page.page_id = text_row.page_id AND page.run_id = text_row.run_id
          WHERE text_row.run_id = p_run ORDER BY text_row.stored_at, text_row.page_id LIMIT 500) AS kept), '[]'::jsonb),
      'refused_prompts', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('prompt_id', refused.prompt_id,
          'refusal_no', refused.refusal_no, 'at', refused.refused_at, 'code', refused.code,
          'site', pg_catalog.regexp_replace(refused.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi'),
          'kept', refused.content_ciphertext IS NOT NULL) ORDER BY refused.refusal_no)
        FROM identity.refused_prompt AS refused WHERE refused.run_id = p_run), '[]'::jsonb))
  );
END
$$;

-- 4. An opening, inside the database -------------------------------------------------------------------------------------------
-- The checks of one opening, then its row. {outcome: OPEN, userId, workItemId, openedAt} or {outcome: <refusal>} with nothing written.
-- Refusals, the first that fits: NOT_OFFERED (the server's setting is off), GONE, NOT_FAILED (as the state above; also when the newest
-- work item's stop reason is no longer the one the API judged, `p_reason`), NOT_OURS (the stop is not ours by 0257's
-- core.run_stop_is_ours, the API's own rule restated, with the API's lists of stops that are not ours, `p_not_ours`, which may not be
-- left out), NOT_FOUND (no such item of this run: a prompt by its
-- attempt id, a reply an AI call of the run names and no other kind of row does, a kept page text, a refused prompt whose prompt was
-- kept), TURNED_OFF (its person turned "Help us improve" off). The person's lock is held shared until the transaction ends, so a change
-- of the setting waits for it and is then seen by the confirmation. Reads no sealed column.
CREATE OR REPLACE FUNCTION identity.failed_task_open_internal(p_staff uuid, p_run uuid, p_kind text, p_item uuid, p_reason text,
  p_operation uuid, p_offered boolean, p_not_ours text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_state jsonb;
  v_found boolean;
  v_user uuid;
  t timestamptz;
BEGIN
  IF p_staff IS NULL OR p_run IS NULL OR p_item IS NULL OR p_operation IS NULL OR p_reason IS NULL OR p_not_ours IS NULL
    OR p_kind IS NULL OR p_kind NOT IN ('PROMPT','REPLY','PAGE','REFUSED_PROMPT') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASK_INPUT_INVALID';
  END IF;
  IF p_offered IS DISTINCT FROM true THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_OFFERED'); END IF;
  v_state := identity.failed_task_state_internal(p_run);
  IF v_state->>'state' IN ('GONE','NOT_FAILED') THEN RETURN pg_catalog.jsonb_build_object('outcome', v_state->>'state'); END IF;
  IF v_state->>'terminalReason' IS DISTINCT FROM p_reason THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED'); END IF;
  IF NOT core.run_stop_is_ours(v_state->>'terminalReason', p_not_ours) THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_OURS'); END IF;
  v_found := CASE p_kind
    WHEN 'PROMPT' THEN EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.attempt_id = p_item AND prompt.run_id = p_run)
    -- An AI's reply: a model call of the run names it, and no other kind of row does (0235's rule).
    WHEN 'REPLY' THEN EXISTS (SELECT 1 FROM ledger.raw_artifact AS reply WHERE reply.raw_artifact_id = p_item AND reply.run_id = p_run)
      AND EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = p_run AND entry.raw_artifact_ref = p_item AND entry.action_kind = 'MODEL_CALL')
      AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = p_run AND entry.raw_artifact_ref = p_item AND entry.action_kind <> 'MODEL_CALL')
    WHEN 'PAGE' THEN EXISTS (SELECT 1 FROM identity.web_page_text AS text_row WHERE text_row.page_id = p_item AND text_row.run_id = p_run)
    ELSE EXISTS (SELECT 1 FROM identity.refused_prompt AS refused WHERE refused.prompt_id = p_item AND refused.run_id = p_run
      AND refused.content_ciphertext IS NOT NULL)
  END;
  IF NOT v_found THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FOUND');
  END IF;
  v_user := (v_state->>'userId')::uuid;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('improve-setting:' || v_user::text, 0));
  IF EXISTS (SELECT 1 FROM identity.improve_setting AS setting WHERE setting.user_id = v_user AND NOT setting.enabled) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'TURNED_OFF');
  END IF;
  t := pg_catalog.clock_timestamp();
  DELETE FROM identity.failed_task_opening AS old WHERE old.opened_at < t - interval '1 hour';
  INSERT INTO identity.failed_task_opening (operation_id, user_id, run_id, work_item_id, failed_at, stop_reason, kind, item_id, staff_id, opened_at)
  VALUES (p_operation, v_user, p_run, (v_state->>'workItemId')::uuid, (v_state->>'failedAt')::timestamptz, v_state->>'terminalReason', p_kind, p_item,
    p_staff, t);
  RETURN pg_catalog.jsonb_build_object('outcome', 'OPEN', 'userId', v_user, 'workItemId', v_state->'workItemId', 'openedAt', t);
END
$$;

-- The sealed item of an opening already written in this transaction (its row names this staff member and is at most a minute old):
-- {sealed: the envelope or null, plain: the text only for an item stored before sealing, quotes: [{extractId, label, sealed}] for a
-- page, facts: {site, model, outcome, code, at, chars, parseStatus}} with the facts the kind has (codes, ids, counts and times).
CREATE OR REPLACE FUNCTION identity.failed_task_sealed_internal(p_operation uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  o identity.failed_task_opening%ROWTYPE;
  v jsonb;
BEGIN
  SELECT * INTO o FROM identity.failed_task_opening AS opening WHERE opening.operation_id = p_operation AND opening.staff_id = p_staff
    AND opening.opened_at > pg_catalog.clock_timestamp() - interval '1 minute';
  IF o.operation_id IS NULL THEN RAISE EXCEPTION 'FAILED_TASK_NOT_RECORDED'; END IF;
  IF o.kind = 'PROMPT' THEN
    SELECT pg_catalog.jsonb_build_object('sealed', prompt.content_ciphertext, 'plain', CASE WHEN prompt.content_ciphertext IS NULL THEN prompt.prompt_text END,
        'quotes', '[]'::jsonb, 'facts', pg_catalog.jsonb_build_object('site', call.call_site_key, 'model', call.actor_ref, 'outcome', call.outcome,
          'at', prompt.recorded_at)) INTO v
    FROM ledger.call_prompt AS prompt
    LEFT JOIN LATERAL (SELECT entry.call_site_key, entry.actor_ref, entry.outcome FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = o.run_id AND entry.attempt_id = o.item_id AND entry.action_kind = 'MODEL_CALL' ORDER BY entry.sequence DESC LIMIT 1) AS call ON true
    WHERE prompt.attempt_id = o.item_id AND prompt.run_id = o.run_id;
  ELSIF o.kind = 'REPLY' THEN
    SELECT pg_catalog.jsonb_build_object('sealed', reply.content_ciphertext, 'plain', CASE WHEN reply.content_ciphertext IS NULL THEN reply.raw_text END,
        'quotes', '[]'::jsonb, 'facts', pg_catalog.jsonb_build_object('site', call.call_site_key, 'model', call.actor_ref, 'outcome', call.outcome,
          'at', call.finished_at, 'parseStatus', reply.parse_status)) INTO v
    FROM ledger.raw_artifact AS reply
    LEFT JOIN LATERAL (SELECT entry.call_site_key, entry.actor_ref, entry.outcome, entry.finished_at FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = o.run_id AND entry.raw_artifact_ref = o.item_id AND entry.action_kind = 'MODEL_CALL' ORDER BY entry.sequence DESC LIMIT 1) AS call ON true
    WHERE reply.raw_artifact_id = o.item_id AND reply.run_id = o.run_id;
  ELSIF o.kind = 'PAGE' THEN
    SELECT pg_catalog.jsonb_build_object('sealed', text_row.content_ciphertext, 'plain', NULL,
        'quotes', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('extractId', extract_row.extract_id, 'label', extract_row.label,
            'sealed', extract_row.content_ciphertext) ORDER BY extract_row.label)
          FROM identity.web_extract AS extract_row WHERE extract_row.page_id = o.item_id AND extract_row.run_id = o.run_id), '[]'::jsonb),
        'facts', pg_catalog.jsonb_build_object('at', text_row.stored_at, 'chars',
          (SELECT page.text_chars FROM identity.web_page AS page WHERE page.page_id = o.item_id AND page.run_id = o.run_id))) INTO v
    FROM identity.web_page_text AS text_row WHERE text_row.page_id = o.item_id AND text_row.run_id = o.run_id;
  ELSE
    SELECT pg_catalog.jsonb_build_object('sealed', refused.content_ciphertext, 'plain', NULL, 'quotes', '[]'::jsonb,
        'facts', pg_catalog.jsonb_build_object('site', refused.call_site_key, 'code', refused.code, 'at', refused.refused_at)) INTO v
    FROM identity.refused_prompt AS refused WHERE refused.prompt_id = o.item_id AND refused.run_id = o.run_id AND refused.content_ciphertext IS NOT NULL;
  END IF;
  IF v IS NULL OR (v->'sealed' = 'null'::jsonb AND v->'plain' = 'null'::jsonb) THEN RAISE EXCEPTION 'FAILED_TASK_NOT_RECORDED'; END IF;
  RETURN v;
END
$$;

-- After the API opened the seal: 'OPEN' only while the server's setting is on, the opening is this staff member's and at most two
-- minutes old (else EXPIRED), the debate is still GONE-free (its account live and alone, no closing asked for, its content live), its
-- newest work item is still the same failed one within the 30 days, written FAILED at the same moment with the same stop (a Continue
-- that failed again, or another stop, in between: NOT_FAILED), its stop is ours (0257's core.run_stop_is_ours with the API's lists, else
-- NOT_OURS), and its person's setting is on and was not turned
-- off since the opening began (turned off and on again refuses too). No row: the account was erased since, or this is no opening of
-- this staff member's (GONE).
CREATE OR REPLACE FUNCTION identity.failed_task_confirm_internal(p_operation uuid, p_staff uuid, p_offered boolean, p_not_ours text[]) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  o identity.failed_task_opening%ROWTYPE;
  v_state jsonb;
BEGIN
  IF p_not_ours IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASK_INPUT_INVALID'; END IF;
  IF p_offered IS DISTINCT FROM true THEN RETURN 'NOT_OFFERED'; END IF;
  SELECT * INTO o FROM identity.failed_task_opening AS opening WHERE opening.operation_id = p_operation AND opening.staff_id = p_staff;
  IF o.operation_id IS NULL THEN RETURN 'GONE'; END IF;
  IF o.opened_at <= pg_catalog.clock_timestamp() - interval '2 minutes' THEN RETURN 'EXPIRED'; END IF;
  v_state := identity.failed_task_state_internal(o.run_id);
  IF v_state->>'state' = 'GONE' THEN RETURN 'GONE'; END IF;
  IF v_state->>'state' = 'NOT_FAILED' OR (v_state->>'workItemId')::uuid IS DISTINCT FROM o.work_item_id
    OR (v_state->>'failedAt')::timestamptz IS DISTINCT FROM o.failed_at OR v_state->>'terminalReason' IS DISTINCT FROM o.stop_reason THEN
    RETURN 'NOT_FAILED';
  END IF;
  IF (v_state->>'userId')::uuid IS DISTINCT FROM o.user_id THEN RETURN 'GONE'; END IF;
  IF NOT core.run_stop_is_ours(o.stop_reason, p_not_ours) THEN RETURN 'NOT_OURS'; END IF;
  IF EXISTS (SELECT 1 FROM identity.improve_setting AS setting WHERE setting.user_id = o.user_id
      AND (NOT setting.enabled OR setting.off_at >= o.opened_at)) THEN
    RETURN 'TURNED_OFF';
  END IF;
  RETURN 'OPEN';
END
$$;

-- 5. The team alarms' writer, retirement and list ------------------------------------------------------------------------------
-- One alarm, as packages/kernel teamAlarmLine wrote it, by the process named (RUNNER or API): LISTED (a row) or COUNTED (past 200 rows
-- of this name, or 2,000 rows in all, this UTC day: one more in the day's count). Each fact is a code or an id (letters, digits and
-- `. _ - : / @ + # >`, at most 200 characters), a whole number, a yes or no, or nothing, under a lower camel-case name other than
-- `kind` and `alarm`, and the facts are at most 2 KiB: anything else is refused (22023 TEAM_ALARM_INVALID). One writer at a time per
-- day, so the caps hold.
CREATE OR REPLACE FUNCTION core.record_team_alarm(p_alarm text, p_run uuid, p_facts jsonb, p_source text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_day date := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_listed integer;
  v_all integer;
BEGIN
  IF p_alarm IS NULL OR p_alarm !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_source IS NULL OR p_source NOT IN ('RUNNER','API')
    OR p_facts IS NULL OR pg_catalog.jsonb_typeof(p_facts) <> 'object' OR pg_catalog.octet_length(p_facts::text) > 2048
    OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(p_facts) AS fact
      WHERE fact.key !~ '^[a-z][A-Za-z0-9]{0,63}$' OR fact.key IN ('kind','alarm')
        OR NOT (pg_catalog.jsonb_typeof(fact.value) IN ('null','boolean')
          OR (pg_catalog.jsonb_typeof(fact.value) = 'number' AND fact.value::text ~ '^-?[0-9]{1,16}$')
          OR (pg_catalog.jsonb_typeof(fact.value) = 'string' AND (fact.value #>> '{}') ~ '^[A-Za-z0-9._:/@+#>-]{0,200}$'))) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='TEAM_ALARM_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-alarm:' || v_day::text, 0));
  SELECT COALESCE(pg_catalog.sum(counts.listed), 0)::integer INTO v_all FROM core.team_alarm_day AS counts WHERE counts.day = v_day;
  SELECT counts.listed INTO v_listed FROM core.team_alarm_day AS counts WHERE counts.day = v_day AND counts.alarm = p_alarm;
  IF COALESCE(v_listed, 0) >= 200 OR v_all >= 2000 THEN
    INSERT INTO core.team_alarm_day (day, alarm, listed, counted) VALUES (v_day, p_alarm, 0, 1)
    ON CONFLICT (day, alarm) DO UPDATE SET counted = core.team_alarm_day.counted + 1;
    RETURN 'COUNTED';
  END IF;
  INSERT INTO core.team_alarm (alarm, run_id, facts, source)
  VALUES (p_alarm, p_run, p_facts, p_source);
  INSERT INTO core.team_alarm_day (day, alarm, listed, counted) VALUES (v_day, p_alarm, 1, 0)
  ON CONFLICT (day, alarm) DO UPDATE SET listed = core.team_alarm_day.listed + 1;
  RETURN 'LISTED';
END
$$;

-- The rows older than the 90 days, at most p_limit (1 to 10,000) a call, oldest first, and the day counts of days that old. Returns how
-- many rows went.
CREATE OR REPLACE FUNCTION core.retire_team_alarms(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='TEAM_ALARM_RETIRE_INVALID';
  END IF;
  DELETE FROM core.team_alarm AS old WHERE old.alarm_id IN (SELECT aged.alarm_id FROM core.team_alarm AS aged
    WHERE aged.raised_at < pg_catalog.clock_timestamp() - core.team_alarm_keep() ORDER BY aged.raised_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  DELETE FROM core.team_alarm_day AS old WHERE old.day < ((pg_catalog.clock_timestamp() - core.team_alarm_keep()) AT TIME ZONE 'UTC')::date;
  RETURN v_rows;
END
$$;

-- The alarms of the last p_days (1 to 90) UTC days, newest first, at most 500: {alarms: [{at, alarm, run_id, facts, source}], counted:
-- [{day, alarm, count}] (the days' alarms past their cap, newest day first)}. `p_money`: the facts as written; without it no fact whose
-- name ends in `Micros` (an amount of money).
CREATE OR REPLACE FUNCTION core.team_alarm_list_internal(p_days integer, p_money boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_from date;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 OR p_money IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='TEAM_ALARM_INPUT_INVALID';
  END IF;
  v_from := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date - (p_days - 1);
  RETURN pg_catalog.jsonb_build_object(
    'alarms', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', listed.raised_at, 'alarm', listed.alarm,
        'run_id', listed.run_id, 'source', listed.source,
        'facts', CASE WHEN p_money THEN listed.facts ELSE COALESCE((SELECT pg_catalog.jsonb_object_agg(fact.key, fact.value)
          FROM pg_catalog.jsonb_each(listed.facts) AS fact WHERE fact.key !~ 'Micros$'), '{}'::jsonb) END)
        ORDER BY listed.raised_at DESC, listed.alarm_id)
      FROM (SELECT alarm.* FROM core.team_alarm AS alarm WHERE alarm.raised_at >= v_from::timestamp AT TIME ZONE 'UTC'
        ORDER BY alarm.raised_at DESC, alarm.alarm_id LIMIT 500) AS listed), '[]'::jsonb),
    'counted', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('day', counts.day, 'alarm', counts.alarm, 'count', counts.counted)
        ORDER BY counts.day DESC, counts.alarm)
      FROM core.team_alarm_day AS counts WHERE counts.day >= v_from AND counts.counted > 0), '[]'::jsonb));
END
$$;

-- 6. The team's doors -----------------------------------------------------------------------------------------------------------
-- What a failed task holds: the Owner always; a member allowed to read AI work only while the server offers the reading. Asked before
-- anything is read and again at the end. {state, offered, work_item_id, failed_at, holds_until, terminal_reason, failures, calls_total,
-- calls, pages, refused_prompts}: while the state is OPEN the task's ids and kinds, otherwise none (with the person's "Help us improve"
-- off, TURNED_OFF, nothing of what it holds: its stop's codes and times only).
CREATE OR REPLACE FUNCTION staff.list_failed_task_content(p_context jsonb, p_token text, p_run uuid, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_state jsonb; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_state := identity.failed_task_state_internal(p_run);
 v_result := pg_catalog.jsonb_build_object('run_id', p_run, 'state', v_state->>'state', 'offered', p_offered IS TRUE,
   'work_item_id', v_state->'workItemId', 'failed_at', v_state->'failedAt', 'holds_until', v_state->'holdsUntil',
   'terminal_reason', v_state->'terminalReason', 'failures', COALESCE(v_state->'failures', '0'::jsonb))
   || CASE WHEN v_state->>'state' = 'OPEN' THEN identity.failed_task_items_internal(p_run)
     ELSE pg_catalog.jsonb_build_object('calls_total', 0, 'calls', '[]'::jsonb, 'pages', '[]'::jsonb, 'refused_prompts', '[]'::jsonb) END;
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- One opening. The Owner or a reader before anything, the alert intent required (the team tools must be open), the checks and the
-- opening's row, then the audit row with its alert (0085's change event GRANT by the staff member who opened, reason SECURITY_RESPONSE,
-- reference `failed-task-read:<run>:<kind>:<item>`, at most 105 of 0085's 128 characters), checked to exist, and only then the sealed item; who may read asked again at the end. A
-- refusal writes nothing and hands back nothing sealed.
CREATE OR REPLACE FUNCTION staff.open_failed_task(p_context jsonb, p_token text, p_run uuid, p_kind text, p_item uuid, p_reason text,
  p_operation uuid, p_alert jsonb, p_offered boolean, p_not_ours text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_staff uuid := (p_context->>'staffId')::uuid; v_user uuid := (p_context->>'userId')::uuid; v_access text; v_opened jsonb; v_sealed jsonb;
 v_reference text;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_opened := identity.failed_task_open_internal(v_staff, p_run, p_kind, p_item, p_reason, p_operation, p_offered, p_not_ours);
 IF v_opened->>'outcome' = 'OPEN' THEN
  v_reference := 'failed-task-read:' || p_run::text || ':' || pg_catalog.replace(pg_catalog.lower(p_kind), '_', '-') || ':' || p_item::text;
  PERFORM staff.record_mutation(p_operation, 'GRANT', v_staff, v_staff,
   pg_catalog.jsonb_build_object('code', 'SECURITY_RESPONSE', 'ticketRef', v_reference), v_user, p_alert,
   pg_catalog.jsonb_build_array(v_staff, p_run, p_kind, p_item, p_operation));
  IF NOT EXISTS (SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id = p_operation AND audit.actor_staff_id = v_staff
    AND audit.ticket_ref = v_reference) THEN
   RAISE EXCEPTION 'FAILED_TASK_NOT_AUDITED';
  END IF;
  v_sealed := identity.failed_task_sealed_internal(p_operation, v_staff);
 END IF;
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN pg_catalog.jsonb_build_object('outcome', v_opened->>'outcome')
  || CASE WHEN v_sealed IS NULL THEN '{}'::jsonb
   ELSE pg_catalog.jsonb_build_object('runId', p_run, 'kind', p_kind, 'itemId', p_item, 'openedAt', v_opened->'openedAt') || v_sealed END;
END $$;

-- The confirmation of an opening, by the staff member who made it, while they may still read: {outcome: OPEN | <refusal>}.
CREATE OR REPLACE FUNCTION staff.confirm_failed_task(p_context jsonb, p_token text, p_operation uuid, p_offered boolean, p_not_ours text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_outcome text;
BEGIN
 IF staff.ai_work_access_internal(p_context, p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_outcome := identity.failed_task_confirm_internal(p_operation, (p_context->>'staffId')::uuid, p_offered, p_not_ours);
 IF staff.ai_work_access_internal(p_context, p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN pg_catalog.jsonb_build_object('outcome', v_outcome);
END $$;

-- The team alarms, under the late-work list's rule: the Owner always, with every fact; a member allowed to read AI work only while the
-- server offers the reading, and with no amount of money. Asked before anything is read and again at the end.
CREATE OR REPLACE FUNCTION staff.read_team_alarms(p_context jsonb, p_token text, p_days integer, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := core.team_alarm_list_internal(p_days, v_access = 'OWNER') || pg_catalog.jsonb_build_object('money', v_access = 'OWNER');
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- 7. One owner for the tables and the inner functions, and what it must be able to do -------------------------------------------
-- The owner of 0139's deletion (0115's export owner, the identity owner of 0200's and 0235's objects), which owns 0254's tables and
-- 0253's hold, takes the three tables, the two guards' functions and the inner functions, so each definer runs as the role that may
-- read the rows it reads. The step refuses to apply where that owner could not read what the door reads, or run what it calls: a server
-- with separate roles fails here, not at the first opening. The rows the door reads under row security (0130) are read only by a role
-- that owns the table or passes row security.
-- n1: reviewed gives only the three new tables and ten new functions the owner of 0139's deletion and checks what that owner may read and run; touches no earlier object
DO $failed_task_door_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.wipe_debate_passages(uuid,text)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.failed_task_opening', 'core.team_alarm', 'core.team_alarm_day'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.team_alarm_keep()', 'core.guard_team_alarm()',
    'identity.failed_task_state_internal(uuid)', 'identity.failed_task_items_internal(uuid)',
    'identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])', 'identity.failed_task_sealed_internal(uuid,uuid)',
    'identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])', 'core.record_team_alarm(text,uuid,jsonb,text)',
    'core.retire_team_alarms(integer)', 'core.team_alarm_list_internal(integer,boolean)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity."user"', 'identity.account_erasure_request', 'identity.improve_setting', 'identity.web_page_text',
    'identity.web_page', 'identity.web_extract', 'identity.refused_prompt', 'core.run_ownership_event', 'core.work_item', 'core.run_failure',
    'ledger.call_prompt', 'ledger.raw_artifact', 'ledger.ledger_entry'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_name, 'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_TASK_DOOR_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.run_ownership_event', 'core.work_item', 'ledger.call_prompt', 'ledger.raw_artifact', 'ledger.ledger_entry'] LOOP
    IF (SELECT c.relrowsecurity AND c.relowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
        AND NOT (SELECT r.rolbypassrls OR r.rolsuper FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
      FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name)) THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_TASK_DOOR_OWNER_UNABLE row security ' || v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.run_private_content_is_live(uuid)', 'identity.failed_debate_passage_hold()', 'core.run_stop_is_ours(text,text[])'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner, v_name, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_TASK_DOOR_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
END
$failed_task_door_owner$;
-- The four doors are the staff owner's, as 0235's and 0242's are.
ALTER FUNCTION staff.list_failed_task_content(jsonb,text,uuid,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[]) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.confirm_failed_task(jsonb,text,uuid,boolean,text[]) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_team_alarms(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;

-- 8. Grants -------------------------------------------------------------------------------------------------------------------
-- Only the new objects. The doors to the API's billing role; the inner functions the doors call to the staff owner; the alarms' writer
-- and retirement to the cross-account marker (the runner's login and the API's system login); the guards and the rest to nobody.
REVOKE ALL ON identity.failed_task_opening, core.team_alarm, core.team_alarm_day
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.team_alarm_keep(), core.guard_team_alarm(),
  identity.failed_task_state_internal(uuid), identity.failed_task_items_internal(uuid),
  identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[]), identity.failed_task_sealed_internal(uuid,uuid),
  identity.failed_task_confirm_internal(uuid,uuid,boolean,text[]), core.record_team_alarm(text,uuid,jsonb,text), core.retire_team_alarms(integer),
  core.team_alarm_list_internal(integer,boolean), staff.list_failed_task_content(jsonb,text,uuid,boolean),
  staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[]), staff.confirm_failed_task(jsonb,text,uuid,boolean,text[]),
  staff.read_team_alarms(jsonb,text,integer,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION core.team_alarm_keep(), core.guard_team_alarm(), core.record_team_alarm(text,uuid,jsonb,text), core.retire_team_alarms(integer)
  FROM debateai_staff_security_owner;
-- The alarms' writer and retirement: the runner's login and the API's system login.
GRANT EXECUTE ON FUNCTION core.record_team_alarm(text,uuid,jsonb,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.retire_team_alarms(integer) TO debateai_rls_all_accounts;
-- The staff owner calls the inner functions from its doors.
GRANT EXECUTE ON FUNCTION identity.failed_task_state_internal(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_task_items_internal(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[]) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_task_sealed_internal(uuid,uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_task_confirm_internal(uuid,uuid,boolean,text[]) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.team_alarm_list_internal(integer,boolean) TO debateai_staff_security_owner;
-- The team's doors: the API's billing role, as 0235's and 0242's.
GRANT EXECUTE ON FUNCTION staff.list_failed_task_content(jsonb,text,uuid,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.confirm_failed_task(jsonb,text,uuid,boolean,text[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_team_alarms(jsonb,text,integer,boolean) TO debateai_billing_runtime;

-- 9. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------
DO $failed_task_door_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.failed_task_opening', 'core.team_alarm', 'core.team_alarm_day'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'identity.failed_task_opening'::regclass
      AND t.tgname = 'failed_task_opening_immutable' AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.team_alarm'::regclass
      AND t.tgname = 'guard_team_alarm' AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.failed_task_opening'::regclass AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT guards';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['core.guard_team_alarm()',
    'identity.failed_task_state_internal(uuid)', 'identity.failed_task_items_internal(uuid)',
    'identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])', 'identity.failed_task_sealed_internal(uuid,uuid)',
    'identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])', 'core.record_team_alarm(text,uuid,jsonb,text)', 'core.retire_team_alarms(integer)',
    'core.team_alarm_list_internal(integer,boolean)', 'staff.list_failed_task_content(jsonb,text,uuid,boolean)',
    'staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])', 'staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])',
    'staff.read_team_alarms(jsonb,text,integer,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT definers %', v_name;
    END IF;
  END LOOP;
  -- At most one login may call each: the marker the writer and the retirement, the API's billing role the four doors; nothing else.
  FOREACH v_name IN ARRAY ARRAY['core.team_alarm_keep()', 'core.guard_team_alarm()',
    'identity.failed_task_state_internal(uuid)', 'identity.failed_task_items_internal(uuid)',
    'identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])', 'identity.failed_task_sealed_internal(uuid,uuid)',
    'identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])', 'core.record_team_alarm(text,uuid,jsonb,text)', 'core.retire_team_alarms(integer)',
    'core.team_alarm_list_internal(integer,boolean)', 'staff.list_failed_task_content(jsonb,text,uuid,boolean)',
    'staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])', 'staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])',
    'staff.read_team_alarms(jsonb,text,integer,boolean)'] LOOP
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'core.record_team_alarm(text,uuid,jsonb,text)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.retire_team_alarms(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'staff.list_failed_task_content(jsonb,text,uuid,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])' THEN 'debateai_billing_runtime'
          WHEN 'staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_team_alarms(jsonb,text,integer,boolean)' THEN 'debateai_billing_runtime'
          ELSE '' END) THEN
        RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.failed_task_state_internal(uuid)', 'identity.failed_task_items_internal(uuid)',
    'identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])', 'identity.failed_task_sealed_internal(uuid,uuid)',
    'identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])', 'core.team_alarm_list_internal(integer,boolean)',
    'staff.ai_work_access_internal(jsonb,text)', 'staff.record_mutation(uuid,text,uuid,uuid,jsonb,uuid,jsonb,jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege('debateai_staff_security_owner', 'staff.audit_event', 'SELECT') THEN
    RAISE EXCEPTION 'FAILED_TASK_DOOR_CONTRACT staff owner audit';
  END IF;
END
$failed_task_door_contract$;
