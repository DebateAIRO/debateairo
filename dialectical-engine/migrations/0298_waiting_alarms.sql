-- 0298 · The team hears of work that waits too long (migrations/lineage/README.md "The team hears of work that waits too long (0298)").
--
-- Plain words. A debate that waits for busy AIs has no time limit, so nobody but its person would notice that the line stands still. The
-- site looks at the line once a minute. When the oldest one has waited ten minutes the team is told, once; when one has waited an hour,
-- once more, louder; then once a day while it lasts; and once that it is over, only if an email had gone out. This step keeps what was told:
--   core.work_alarm          one row per spell: a stretch of time in which something of one kind waited too long. The row begins at the first
--                            look that finds something, so that it knows the whole line; the spell opens when a look finds something that has
--                            waited the first time, and closes once nothing at all has waited for the quiet time. A line that empties before
--                            that leaves no row. One that empties for a minute after it and fills again is one spell; one that returns
--                            later is a new one.
--   core.work_alarm_notice   what was raised in a spell: ten minutes and one hour at most once each, each further day once, all clear at
--                            most once; and what became of its email.
-- The kinds are the caller's (debates waiting for AIs, debates the site itself holds back, requests that wait to go public, deletions not
-- finished): each has its own spells. A kind is a code, so a new one needs no new step.
--
-- Two releases can look at the same minute. Every decision is made here, under one lock for each kind: one of them raises a level and one
-- of them is handed its email to send. An email known to have failed is handed out again, five times in all, 1, 5, 15 and 45 minutes after
-- the one before. An email whose sender stopped in between may or may not have gone out: it is never sent again.
--
-- Nothing here changes, starts or ends anything that waits. No question, no person, no account: a kind, counts, moments and the id of the
-- debate that had waited longest. A closed spell goes after 90 days, as the team alarms' rows (0258) do, at the next look of any kind.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new tables with one index and four new functions; the release before calls none of them, and no table, column,
--                   index, trigger, function or grant of an earlier step changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, and core.install_truncate_guard (idempotent, 0056).

-- 1. The tables ----------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.work_alarm (
  spell_id uuid CONSTRAINT work_alarm_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT work_alarm_kind CHECK (kind ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  -- Null while nothing has waited long enough.
  opened_at timestamptz,
  -- Since when the line stands: when the one that began to wait first did. run_id: the oldest as the spell opened. No foreign key: the row is
  -- about the line, not the debate.
  waiting_since timestamptz NOT NULL,
  run_id uuid,
  -- The newest look.
  looked_at timestamptz NOT NULL,
  items_now integer NOT NULL CONSTRAINT work_alarm_items_now CHECK (items_now >= 0),
  oldest_since timestamptz,
  -- The newest look that found something, and the most that waited at once.
  last_waiting_at timestamptz NOT NULL,
  items_most integer NOT NULL CONSTRAINT work_alarm_items_most CHECK (items_most >= 1),
  closed_at timestamptz,
  CONSTRAINT work_alarm_now_shape CHECK ((items_now = 0) = (oldest_since IS NULL)),
  CONSTRAINT work_alarm_closed_shape CHECK (closed_at IS NULL OR opened_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS work_alarm_one_open ON core.work_alarm (kind) WHERE closed_at IS NULL;
SELECT core.install_truncate_guard('core.work_alarm');

CREATE TABLE IF NOT EXISTS core.work_alarm_notice (
  spell_id uuid NOT NULL CONSTRAINT work_alarm_notice_spell REFERENCES core.work_alarm ON DELETE CASCADE,
  level text NOT NULL CONSTRAINT work_alarm_notice_level CHECK (level IN ('TEN_MINUTES','ONE_HOUR','DAILY','ALL_CLEAR')),
  -- Which further day, from 1; 0 for the other levels, so each of them can stand once in a spell.
  round integer NOT NULL CONSTRAINT work_alarm_notice_round CHECK (round >= 0),
  raised_at timestamptz NOT NULL,
  items integer NOT NULL CONSTRAINT work_alarm_notice_items CHECK (items >= 0),
  oldest_since timestamptz,
  -- The email: the newest try, who holds it and how it ended. Claimed and neither sent nor failed: it is being sent, or its sender stopped.
  tries integer NOT NULL DEFAULT 0 CONSTRAINT work_alarm_notice_tries CHECK (tries BETWEEN 0 AND 5),
  claim_id uuid CONSTRAINT work_alarm_notice_claim UNIQUE,
  claimed_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  -- Why no email will go: a later level was raised first, or nothing waited any more.
  dropped text CONSTRAINT work_alarm_notice_dropped CHECK (dropped IN ('LATER_LEVEL','OVER')),
  CONSTRAINT work_alarm_notice_pkey PRIMARY KEY (spell_id, level, round),
  CONSTRAINT work_alarm_notice_round_shape CHECK ((level = 'DAILY') = (round > 0)),
  CONSTRAINT work_alarm_notice_claim_shape CHECK ((tries = 0) = (claim_id IS NULL) AND (claim_id IS NULL) = (claimed_at IS NULL)
    AND (claim_id IS NOT NULL OR (sent_at IS NULL AND failed_at IS NULL))),
  CONSTRAINT work_alarm_notice_one_end CHECK (pg_catalog.num_nonnulls(sent_at, failed_at) <= 1 AND (sent_at IS NULL OR dropped IS NULL))
);
SELECT core.install_truncate_guard('core.work_alarm_notice');

-- 2. One look ------------------------------------------------------------------------------------------------------------------------
-- What waits of p_kind at p_at: how many, since when the oldest, and its debate. Opens, updates or closes the kind's spell and raises at most
-- one level. {spell_id, raised, closed}: the level raised now or null, and whether this look closed the spell. A look older than one already
-- written says nothing and writes nothing.
--   p_first, p_loud, p_daily   after how long a wait the first and the loud level are raised, and how often it is said again after that;
--   p_quiet                    for how long nothing may wait before the spell is over.
CREATE OR REPLACE FUNCTION core.work_alarm_look(p_kind text, p_at timestamptz, p_items integer, p_oldest timestamptz, p_run uuid,
  p_first interval, p_loud interval, p_daily interval, p_quiet interval) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_spell core.work_alarm%ROWTYPE;
  v_level text;
  v_round integer := 0;
  v_said timestamptz;
  v_closed uuid;
BEGIN
  IF p_kind IS NULL OR p_at IS NULL OR p_at > pg_catalog.clock_timestamp() + interval '1 minute' OR p_items IS NULL OR p_items < 0
    OR (p_items = 0) <> (p_oldest IS NULL) OR p_oldest > p_at OR p_first IS NULL OR p_loud IS NULL OR p_daily IS NULL OR p_quiet IS NULL
    OR p_first <= interval '0' OR p_loud <= p_first OR p_daily <= interval '0' OR p_quiet < interval '0' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WORK_ALARM_INPUT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:work-alarm:' || p_kind, 0));
  -- Whatever waits, and of every kind: a kind that nobody looks at any more keeps nothing either. Looks at two kinds never wait for each other.
  -- 90 days in hours, so that a change of the clock does not move them.
  DELETE FROM core.work_alarm AS old WHERE old.spell_id IN (SELECT gone.spell_id FROM core.work_alarm AS gone
    WHERE gone.closed_at <= p_at - interval '2160 hours' FOR UPDATE SKIP LOCKED);
  IF EXISTS (SELECT 1 FROM core.work_alarm AS seen WHERE seen.kind = p_kind AND seen.looked_at > p_at) THEN
    RETURN pg_catalog.jsonb_build_object('spell_id', NULL, 'raised', NULL, 'closed', false);
  END IF;
  SELECT * INTO v_spell FROM core.work_alarm AS spell WHERE spell.kind = p_kind AND spell.closed_at IS NULL;

  -- A line that empties, or that nobody looked at for the quiet time, before anything waited long enough is forgotten.
  IF v_spell.spell_id IS NOT NULL AND v_spell.opened_at IS NULL AND (p_items = 0 OR p_oldest >= v_spell.last_waiting_at + p_quiet) THEN
    DELETE FROM core.work_alarm AS spell WHERE spell.spell_id = v_spell.spell_id;
    v_spell := NULL;
  END IF;
  -- Over: nothing has waited for the quiet time, at this look or, when nobody looked for a while, before the oldest one now began to wait.
  IF v_spell.spell_id IS NOT NULL AND COALESCE(p_oldest, p_at) >= v_spell.last_waiting_at + p_quiet THEN
    v_closed := v_spell.spell_id;
    UPDATE core.work_alarm AS spell SET closed_at = p_at, looked_at = p_at, items_now = 0, oldest_since = NULL WHERE spell.spell_id = v_closed;
    UPDATE core.work_alarm_notice AS notice SET dropped = 'OVER'
      WHERE notice.spell_id = v_closed AND notice.sent_at IS NULL AND notice.dropped IS NULL AND (notice.claim_id IS NULL OR notice.failed_at IS NOT NULL);
    IF p_items = 0 AND EXISTS (SELECT 1 FROM core.work_alarm_notice AS notice WHERE notice.spell_id = v_closed AND notice.sent_at IS NOT NULL) THEN
      v_level := 'ALL_CLEAR';
      INSERT INTO core.work_alarm_notice (spell_id, level, round, raised_at, items) VALUES (v_closed, v_level, 0, p_at, 0);
    END IF;
    v_spell := NULL;
  END IF;
  IF p_items = 0 THEN
    UPDATE core.work_alarm AS spell SET looked_at = p_at, items_now = 0, oldest_since = NULL WHERE spell.spell_id = v_spell.spell_id;
    RETURN pg_catalog.jsonb_build_object('spell_id', COALESCE(v_closed, v_spell.spell_id), 'raised', v_level, 'closed', v_closed IS NOT NULL);
  END IF;

  -- Something waits: an all clear that has not gone out yet would no longer be true.
  UPDATE core.work_alarm_notice AS notice SET dropped = 'OVER' FROM core.work_alarm AS spell
    WHERE spell.spell_id = notice.spell_id AND spell.kind = p_kind AND notice.level = 'ALL_CLEAR' AND notice.sent_at IS NULL AND notice.dropped IS NULL
      AND (notice.claim_id IS NULL OR notice.failed_at IS NOT NULL);
  IF v_spell.spell_id IS NULL THEN
    INSERT INTO core.work_alarm (kind, waiting_since, looked_at, items_now, oldest_since, last_waiting_at, items_most)
      VALUES (p_kind, p_oldest, p_at, p_items, p_oldest, p_at, p_items) RETURNING * INTO v_spell;
  ELSE
    UPDATE core.work_alarm AS spell SET looked_at = p_at, items_now = p_items, oldest_since = p_oldest, last_waiting_at = p_at,
      items_most = GREATEST(spell.items_most, p_items), waiting_since = LEAST(spell.waiting_since, p_oldest) WHERE spell.spell_id = v_spell.spell_id;
  END IF;
  IF v_spell.opened_at IS NULL THEN
    IF p_at - p_oldest < p_first THEN
      RETURN pg_catalog.jsonb_build_object('spell_id', v_closed, 'raised', NULL, 'closed', v_closed IS NOT NULL);
    END IF;
    UPDATE core.work_alarm AS spell SET opened_at = p_at, run_id = p_run WHERE spell.spell_id = v_spell.spell_id;
  END IF;

  IF p_at - p_oldest >= p_loud THEN
    SELECT pg_catalog.max(notice.raised_at), COALESCE(pg_catalog.max(notice.round), 0) + 1 INTO v_said, v_round
      FROM core.work_alarm_notice AS notice WHERE notice.spell_id = v_spell.spell_id AND notice.level IN ('ONE_HOUR', 'DAILY');
    IF v_said IS NULL THEN v_level := 'ONE_HOUR'; v_round := 0;
    ELSIF p_at >= v_said + p_daily THEN v_level := 'DAILY';
    END IF;
  ELSIF p_at - p_oldest >= p_first AND NOT EXISTS (SELECT 1 FROM core.work_alarm_notice AS notice WHERE notice.spell_id = v_spell.spell_id) THEN
    v_level := 'TEN_MINUTES';
  END IF;
  IF v_level IS NOT NULL THEN
    UPDATE core.work_alarm_notice AS notice SET dropped = 'LATER_LEVEL'
      WHERE notice.spell_id = v_spell.spell_id AND notice.sent_at IS NULL AND notice.dropped IS NULL AND (notice.claim_id IS NULL OR notice.failed_at IS NOT NULL);
    INSERT INTO core.work_alarm_notice (spell_id, level, round, raised_at, items, oldest_since)
      VALUES (v_spell.spell_id, v_level, v_round, p_at, p_items, p_oldest);
  END IF;
  RETURN pg_catalog.jsonb_build_object('spell_id', v_spell.spell_id, 'raised', v_level, 'closed', v_closed IS NOT NULL);
END
$$;

-- 3. The email -----------------------------------------------------------------------------------------------------------------------
-- The one email of p_kind that its caller must send now, {claim_id, level, round, line_from, line_to, items_most}, or null: the line as the
-- looks saw it, from when its first one began to wait to the newest look that found one, and the most that waited at once. While the spell lasts: the newest level, only
-- while something waits. Once it is closed: the all clear. The other caller of the same moment gets null, and so does everybody while it is
-- being sent.
CREATE OR REPLACE FUNCTION core.claim_work_alarm_notice(p_kind text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_notice core.work_alarm_notice%ROWTYPE;
  v_spell core.work_alarm%ROWTYPE;
BEGIN
  IF p_kind IS NULL OR p_at IS NULL OR p_at > pg_catalog.clock_timestamp() + interval '1 minute' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WORK_ALARM_INPUT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:work-alarm:' || p_kind, 0));
  SELECT notice.* INTO v_notice FROM core.work_alarm_notice AS notice JOIN core.work_alarm AS spell ON spell.spell_id = notice.spell_id
    WHERE spell.kind = p_kind AND notice.sent_at IS NULL AND notice.dropped IS NULL
      AND (notice.claim_id IS NULL OR (notice.tries < 5 AND notice.failed_at <= p_at - (ARRAY[1,5,15,45])[notice.tries] * interval '1 minute'))
      AND CASE WHEN notice.level = 'ALL_CLEAR' THEN spell.closed_at IS NOT NULL ELSE spell.closed_at IS NULL AND spell.items_now > 0 END
    ORDER BY notice.raised_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE core.work_alarm_notice AS notice SET tries = notice.tries + 1, claim_id = pg_catalog.gen_random_uuid(), claimed_at = p_at, failed_at = NULL
    WHERE notice.spell_id = v_notice.spell_id AND notice.level = v_notice.level AND notice.round = v_notice.round RETURNING notice.* INTO v_notice;
  SELECT * INTO STRICT v_spell FROM core.work_alarm AS spell WHERE spell.spell_id = v_notice.spell_id;
  RETURN pg_catalog.jsonb_build_object('claim_id', v_notice.claim_id, 'level', v_notice.level, 'round', v_notice.round,
    'line_from', v_spell.waiting_since, 'line_to', v_spell.last_waiting_at, 'items_most', v_spell.items_most);
END
$$;

-- How the claimed email ended. False: the claim is unknown or already settled.
CREATE OR REPLACE FUNCTION core.settle_work_alarm_notice(p_claim uuid, p_at timestamptz, p_sent boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_claim IS NULL OR p_at IS NULL OR p_sent IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WORK_ALARM_INPUT_INVALID'; END IF;
  UPDATE core.work_alarm_notice AS notice SET sent_at = CASE WHEN p_sent THEN p_at END, failed_at = CASE WHEN NOT p_sent THEN p_at END
    WHERE notice.claim_id = p_claim AND notice.sent_at IS NULL AND notice.failed_at IS NULL;
  RETURN FOUND;
END
$$;

-- 4. The waiting line's own counts -----------------------------------------------------------------------------------------------------
-- [{reason, debates, digs, people, people_in_all, oldest_since, run_id}] of what waits in line at p_at for anything but its own person: SITE (the site's day
-- is used up, or the line ahead), SITE_BUSY (every place is taken), SWITCHING (a release switch), NONE (no reason written yet), OTHER, and
-- AIS (busy AIs). run_id is the one that has waited longest; AIS has none. people_in_all is the same on every row of the site's: how many people
-- wait for the site at all, one who waits for two of its reasons counted once; AIS has its own people there. Left out: a run that waits for its own person (PERSON), and one
-- whose funding is held while its person's account is under a security hold, which the line passes over as well. A run waits since it entered
-- the line; one that waited for its own person first, since the first other reason written after that, so that days in line for a quota never
-- read as a wait of the site's.
-- The line keeps a run that waits for AIs as one that waits for its own person, so that it holds nobody else back. What it really waits for,
-- since when, and which started runs are back in line, are another step's to say (core.count_ais_wait, core.run_waits_for_ais,
-- core.run_in_line_v): looked up at each call, so this count is the line's own from the moment that step is there. Before it, none is AIS.
-- Reads only.
CREATE OR REPLACE FUNCTION core.read_waiting_line_counts(p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_line jsonb;
  v_for_ais jsonb := '[]';
BEGIN
  IF p_at IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WORK_ALARM_INPUT_INVALID'; END IF;
  IF pg_catalog.to_regprocedure('core.count_ais_wait(timestamptz)') IS NULL THEN
    SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(wait)) INTO v_line FROM core.run_waiting_v AS wait;
  ELSE
    SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(wait)) INTO v_line FROM core.run_in_line_v AS wait WHERE core.run_waits_for_ais(wait.run_id) IS NULL;
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', 'AIS', 'debates', ais.debates, 'digs', ais.digs, 'people', ais.people, 'people_in_all', ais.people,
        'oldest_since', p_at - ais.oldest_seconds * interval '1 second', 'run_id', NULL)), '[]') INTO v_for_ais
      FROM core.count_ais_wait(p_at) AS ais WHERE ais.debates + ais.digs > 0;
  END IF;
  RETURN v_for_ais || (WITH line AS (SELECT wait.run_id, held.since, COALESCE(identity.run_is_dig(wait.run_id), false) AS dig,
          COALESCE(wait.owner_ref::text, wait.legacy_asker_id) AS person,
          CASE WHEN wait.waits_for IS NULL THEN 'NONE' WHEN wait.waits_for IN ('SITE','SITE_BUSY','SWITCHING') THEN wait.waits_for ELSE 'OTHER' END AS reason
        FROM pg_catalog.jsonb_to_recordset(v_line) AS wait(run_id uuid, waiting_since timestamptz, owner_ref uuid, legacy_asker_id text, waits_for text)
        LEFT JOIN LATERAL (SELECT reason.recorded_at, reason.reason_id FROM core.run_wait_reason AS reason
          WHERE reason.run_id = wait.run_id AND reason.waits_for = 'PERSON' ORDER BY reason.recorded_at DESC, reason.reason_id DESC LIMIT 1) AS person ON true
        CROSS JOIN LATERAL (SELECT CASE WHEN person.reason_id IS NULL THEN wait.waiting_since ELSE (SELECT pg_catalog.min(reason.evaluated_at)
          FROM core.run_wait_reason AS reason WHERE reason.run_id = wait.run_id AND (reason.recorded_at, reason.reason_id) > (person.recorded_at, person.reason_id)) END AS since) AS held
        WHERE held.since <= p_at AND wait.waits_for IS DISTINCT FROM 'PERSON'
          AND NOT EXISTS (SELECT 1 FROM billing.run_charge_scope AS funding WHERE funding.run_id = wait.run_id AND funding.funding_kind = 'INTERNAL'
            AND billing.read_internal_run_state(wait.run_id) = 'HELD'))
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', counted.reason, 'debates', counted.debates, 'digs', counted.digs,
      'people', counted.people, 'people_in_all', (SELECT pg_catalog.count(DISTINCT everyone.person) FROM line AS everyone),
      'oldest_since', counted.oldest_since, 'run_id', counted.run_id) ORDER BY counted.reason), '[]'::jsonb)
    FROM (SELECT line.reason, pg_catalog.count(*) FILTER (WHERE NOT line.dig) AS debates, pg_catalog.count(*) FILTER (WHERE line.dig) AS digs,
        pg_catalog.count(DISTINCT line.person) AS people, pg_catalog.min(line.since) AS oldest_since,
        (pg_catalog.array_agg(line.run_id ORDER BY line.since, line.run_id))[1] AS run_id
      FROM line GROUP BY line.reason) AS counted);
END
$$;

-- 5. Grants ----------------------------------------------------------------------------------------------------------------------------
-- Only the new objects. No login reads or writes a table; the functions are the cross-account marker's (the API's system login).
REVOKE ALL ON core.work_alarm, core.work_alarm_notice
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.work_alarm_look(text,timestamptz,integer,timestamptz,uuid,interval,interval,interval,interval),
  core.claim_work_alarm_notice(text,timestamptz), core.settle_work_alarm_notice(uuid,timestamptz,boolean), core.read_waiting_line_counts(timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.work_alarm_look(text,timestamptz,integer,timestamptz,uuid,interval,interval,interval,interval) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.claim_work_alarm_notice(text,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.settle_work_alarm_notice(uuid,timestamptz,boolean) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.read_waiting_line_counts(timestamptz) TO debateai_rls_all_accounts;

-- 6. What this step promises, checked when it applies: no login on the tables, definers with a pinned path for the marker alone, and an
-- owner that reads, past row security, every relation the counts are made from.
DO $waiting_alarms$
DECLARE
  v_name text;
  v_role text;
  v_owner name;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.work_alarm','core.work_alarm_notice'] LOOP
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime','debateai_replay',
      'debateai_data_export_worker','debateai_rls_all_accounts','debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_ALARMS_0298_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.work_alarm_look(text,timestamptz,integer,timestamptz,uuid,interval,interval,interval,interval)',
    'core.claim_work_alarm_notice(text,timestamptz)','core.settle_work_alarm_notice(uuid,timestamptz,boolean)','core.read_waiting_line_counts(timestamptz)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name) AND p.prosecdef
      AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_ALARMS_0298_DRIFT'; END IF;
    FOREACH v_role IN ARRAY ARRAY['public','debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime',
      'debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = 'debateai_rls_all_accounts') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_ALARMS_0298_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'core.read_waiting_line_counts(timestamptz)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['core.run_waiting_v','core.run_wait','core.run_wait_reason','core.run','billing.run_charge_scope'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_name, 'SELECT')
      OR (SELECT c.relrowsecurity AND c.relowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
          AND NOT (SELECT r.rolbypassrls OR r.rolsuper FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
        FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name)) THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='WAITING_ALARMS_OWNER_UNABLE';
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.run_is_dig(uuid)','billing.read_internal_run_state(uuid)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner, v_name, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='WAITING_ALARMS_OWNER_UNABLE';
    END IF;
  END LOOP;
END
$waiting_alarms$;
