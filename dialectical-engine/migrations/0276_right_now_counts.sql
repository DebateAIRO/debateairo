-- 0276 · The counts behind "What is going on right now" (migrations/lineage/README.md "The counts of each minute (0276)").
--
-- Plain words. Once a minute the site writes down a few counts, so that the team can see on one page whether debates can start, how many
-- wait, which company answers and how much of its day each company's gate has used, and can say since when. The counts are kept 30 days
-- and then removed by the site itself.
--   core.right_now_minute    one row a minute: the release that counted, the debates running and the places there are;
--   core.right_now_waiting   that minute's waiting debates and digs, by reason: how many, from how many people, the oldest wait's length;
--   core.right_now_gate      that minute's state of each company's gate: its status, the SHARE of its day used (never the amount), its
--                            calls, the AIs it serves, how long an answer takes, and the newest check of whether it answers;
--   core.right_now_calls     how many calls each gate's company answered and how many not, in each minute, by what became of them;
--   core.right_now_mail      which alarm email went out, when, and for the early one for which company and day.
-- Nothing here is made to hold a question, an answer, a person, an account, a debate's or a call's id, or an amount of money: there is no
-- column for one. Every text column is a closed list, a gate's code, a release's key or a model's name; the two last are kept to their
-- own letters and length, which no sentence fits, and the writer takes them from the site's settings and the gates alone.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          five new tables with their indexes, seven new functions; the release before calls none of them, and no table,
--                   column, index, trigger, function or grant of an earlier step changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier step defines.

-- 1. The tables -------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.right_now_minute (
  minute timestamptz CONSTRAINT right_now_minute_pkey PRIMARY KEY
    CONSTRAINT right_now_minute_whole CHECK (pg_catalog.date_trunc('minute', minute AT TIME ZONE 'UTC') = minute AT TIME ZONE 'UTC'),
  written_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  -- Which release counted, and since which minute without another in between (null: since before the counts kept).
  release_key text NOT NULL CONSTRAINT right_now_minute_release CHECK (release_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  release_since timestamptz,
  running integer CONSTRAINT right_now_minute_running CHECK (running >= 0),
  places integer CONSTRAINT right_now_minute_places CHECK (places >= 0)
);
SELECT core.install_truncate_guard('core.right_now_minute');

CREATE TABLE IF NOT EXISTS core.right_now_waiting (
  minute timestamptz NOT NULL CONSTRAINT right_now_waiting_minute REFERENCES core.right_now_minute (minute) ON DELETE CASCADE,
  -- AIS: too few AIs answer. The others as the waiting line names them; OTHER: a reason this step does not know.
  reason text NOT NULL CONSTRAINT right_now_waiting_reason CHECK (reason IN ('AIS','SITE','PERSON','SITE_BUSY','SWITCHING','OTHER')),
  debates integer NOT NULL CONSTRAINT right_now_waiting_debates CHECK (debates >= 0),
  digs integer NOT NULL CONSTRAINT right_now_waiting_digs CHECK (digs >= 0),
  people integer NOT NULL CONSTRAINT right_now_waiting_people CHECK (people >= 0),
  oldest_seconds integer CONSTRAINT right_now_waiting_oldest CHECK (oldest_seconds >= 0),
  CONSTRAINT right_now_waiting_pkey PRIMARY KEY (minute, reason)
);
SELECT core.install_truncate_guard('core.right_now_waiting');

CREATE TABLE IF NOT EXISTS core.right_now_gate (
  minute timestamptz NOT NULL CONSTRAINT right_now_gate_minute REFERENCES core.right_now_minute (minute) ON DELETE CASCADE,
  gate text NOT NULL CONSTRAINT right_now_gate_name CHECK (gate ~ '^[a-z][a-z0-9]{1,31}$'),
  -- The gate's own day, in Bucharest: its limit starts again with it.
  day date NOT NULL,
  status text NOT NULL CONSTRAINT right_now_gate_status CHECK (status IN
    ('ANSWERING','NO_CALLS','AT_LIMIT','TOO_SLOW','BUSY','FAILING','GATE_STOPPED','GATE_CLOSED','GATE_SILENT')),
  -- The minute this status began (null: before the counts kept) and the last moment a call or a check bore it out.
  status_since timestamptz,
  seen_at timestamptz,
  -- Only of a stopped gate: its own code, and whether the team page may open it again now.
  stop_reason text CONSTRAINT right_now_gate_stop_reason CHECK (stop_reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  may_reopen boolean NOT NULL,
  -- The share of the day's limit used, in hundredths of a percent: 8000 is 80%. Null: the gate did not say.
  used_share integer CONSTRAINT right_now_gate_used CHECK (used_share BETWEEN 0 AND 10000),
  -- The gate has turned a call away for its limit, or has nothing left of it.
  at_limit boolean NOT NULL,
  -- Its largest call would not fit any more, and it has turned none away yet.
  near_limit boolean NOT NULL DEFAULT false,
  -- For how many counted minutes in a row the share has been past the early email's mark, up to 3; 3 at once where the calls that have
  -- ended are past it by themselves. A call still running holds the most it may cost, so one minute past the mark can be a busy minute.
  early_minutes integer NOT NULL DEFAULT 0 CONSTRAINT right_now_gate_early_minutes CHECK (early_minutes BETWEEN 0 AND 3),
  calls_today integer CONSTRAINT right_now_gate_calls CHECK (calls_today >= 0),
  calls_max integer CONSTRAINT right_now_gate_calls_max CHECK (calls_max >= 0),
  calls_out integer CONSTRAINT right_now_gate_calls_out CHECK (calls_out >= 0),
  unbilled_refusals integer CONSTRAINT right_now_gate_unbilled CHECK (unbilled_refusals >= 0),
  models text[] NOT NULL CONSTRAINT right_now_gate_models CHECK (pg_catalog.cardinality(models) <= 64
    AND pg_catalog.length(pg_catalog.array_to_string(models, ',', '?')) <= 4096
    AND pg_catalog.array_to_string(models, ',', '?') ~ '^[A-Za-z0-9._:/,-]*$'),
  usual_seconds integer CONSTRAINT right_now_gate_usual CHECK (usual_seconds >= 0),
  now_seconds integer CONSTRAINT right_now_gate_now CHECK (now_seconds >= 0),
  check_at timestamptz,
  check_answered boolean,
  check_why text CONSTRAINT right_now_gate_check_why CHECK (check_why IN ('TOO_SLOW','BUSY','AT_LIMIT','GATE','FAILED')),
  CONSTRAINT right_now_gate_pkey PRIMARY KEY (minute, gate),
  CONSTRAINT right_now_gate_check_shape CHECK ((check_at IS NULL) = (check_answered IS NULL) AND (check_why IS NULL OR check_answered IS FALSE)),
  CONSTRAINT right_now_gate_stop_shape CHECK ((status = 'GATE_STOPPED') = (stop_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS right_now_gate_limit_days ON core.right_now_gate (gate, day) WHERE at_limit;
SELECT core.install_truncate_guard('core.right_now_gate');

-- The calls that ended in the minute that begins at `minute`. Apart from the minute's row: the calls stay true for a minute nobody counted.
CREATE TABLE IF NOT EXISTS core.right_now_calls (
  minute timestamptz NOT NULL CONSTRAINT right_now_calls_whole CHECK (pg_catalog.date_trunc('minute', minute AT TIME ZONE 'UTC') = minute AT TIME ZONE 'UTC'),
  gate text NOT NULL CONSTRAINT right_now_calls_gate CHECK (gate ~ '^[a-z][a-z0-9]{1,31}$'),
  answered integer NOT NULL CONSTRAINT right_now_calls_answered CHECK (answered >= 0),
  timed_out integer NOT NULL CONSTRAINT right_now_calls_timed_out CHECK (timed_out >= 0),
  refused integer NOT NULL CONSTRAINT right_now_calls_refused CHECK (refused >= 0),
  failed integer NOT NULL CONSTRAINT right_now_calls_failed CHECK (failed >= 0),
  CONSTRAINT right_now_calls_pkey PRIMARY KEY (minute, gate)
);
SELECT core.install_truncate_guard('core.right_now_calls');

CREATE TABLE IF NOT EXISTS core.right_now_mail (
  mail_no bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT right_now_mail_pkey PRIMARY KEY,
  kind text NOT NULL CONSTRAINT right_now_mail_kind CHECK (kind IN ('EARLY','TEN_MINUTES','ONE_HOUR','DAILY','ALL_CLEAR')),
  gate text CONSTRAINT right_now_mail_gate CHECK (gate ~ '^[a-z][a-z0-9]{1,31}$'),
  day date NOT NULL,
  tries smallint NOT NULL CONSTRAINT right_now_mail_tries CHECK (tries BETWEEN 1 AND 5),
  claimed_at timestamptz NOT NULL,
  sent_at timestamptz,
  failed_at timestamptz,
  CONSTRAINT right_now_mail_early_names_gate CHECK ((kind = 'EARLY') = (gate IS NOT NULL)),
  CONSTRAINT right_now_mail_one_end CHECK (sent_at IS NULL OR failed_at IS NULL)
);
-- At most one early email a company a day, whatever process asks.
CREATE UNIQUE INDEX IF NOT EXISTS right_now_mail_early_once ON core.right_now_mail (gate, day) WHERE kind = 'EARLY';
SELECT core.install_truncate_guard('core.right_now_mail');

-- 2. What the writer reads ----------------------------------------------------------------------------------------------------------
-- What the database itself knows at p_minute. Counts only: the ids it counts by never leave the function.
--   p_gates         {provider ref: gate}, the AIs whose calls count and the gate each goes through; p_search_gate the web search's gate.
--   p_since         the first minute whose calls are counted again (at most 70 minutes back).
--   p_rows          how many of the newest rows of the call record may be looked at (1 to 50,000). They are taken by the record's own
--                   order, which its unique index already holds, so no new index is needed; minutes that lie past them are left out.
-- {waiting: [{reason, debates, digs, people, oldest_seconds}], running, calls: [{minute, gate, answered, timed_out, refused, failed}],
--  complete_from, turned_away: [{gate, at}] (the newest call of the last two minutes that came back within two seconds with no reply kept,
--  as the gate's own refusal does), seconds: [{gate, seconds}] (the middle of the last 15 minutes' calls, only of 5 or more), checks:
--  [{gate, at, answered, code}], previous: the newest counted minute before this one with its gates}.
CREATE OR REPLACE FUNCTION core.right_now_measure(p_minute timestamptz, p_gates jsonb, p_search_gate text, p_since timestamptz, p_rows integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_waiting jsonb; v_running integer; v_calls jsonb; v_complete timestamptz; v_turned_away jsonb; v_seconds jsonb; v_checks jsonb; v_previous jsonb;
  v_last timestamptz;
BEGIN
  IF p_minute IS NULL OR pg_catalog.date_trunc('minute', p_minute, 'UTC') <> p_minute OR p_gates IS NULL OR pg_catalog.jsonb_typeof(p_gates) <> 'object'
    OR p_since IS NULL OR p_since > p_minute OR p_since < p_minute - interval '70 minutes' OR p_rows IS NULL OR p_rows NOT BETWEEN 1 AND 50000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', counted.reason, 'debates', counted.debates, 'digs', counted.digs,
      'people', counted.people, 'oldest_seconds', counted.oldest_seconds)), '[]'::jsonb) INTO v_waiting
  FROM (SELECT line.reason, pg_catalog.count(*) FILTER (WHERE NOT line.dig) AS debates, pg_catalog.count(*) FILTER (WHERE line.dig) AS digs,
      pg_catalog.count(DISTINCT line.person) AS people,
      GREATEST(0, pg_catalog.floor(EXTRACT(epoch FROM p_minute - pg_catalog.min(line.waiting_since))))::integer AS oldest_seconds
    FROM (SELECT CASE WHEN wait.waits_for IN ('AIS','SITE','PERSON','SITE_BUSY','SWITCHING') THEN wait.waits_for ELSE 'OTHER' END AS reason,
        COALESCE(identity.run_is_dig(wait.run_id), false) AS dig, COALESCE(wait.owner_ref::text, wait.legacy_asker_id) AS person, wait.waiting_since
      FROM core.run_waiting_v AS wait WHERE wait.waiting_since <= p_minute) AS line
    GROUP BY line.reason) AS counted;
  SELECT pg_catalog.count(DISTINCT work.run_id)::integer INTO v_running FROM core.work_item AS work
    WHERE work.state IN ('READY','CLAIMED') AND work.run_id IS NOT NULL AND NOT identity.run_work_is_parked(work.run_id, work.state, work.claim_deadline);
  WITH newest AS MATERIALIZED (
    SELECT entry.sequence, entry.run_id, entry.action_kind, entry.actor_ref, entry.outcome, entry.started_at, entry.finished_at, entry.raw_artifact_ref
    FROM ledger.ledger_entry AS entry ORDER BY entry.sequence DESC LIMIT p_rows
  ), made AS (
    -- An answer our own content check stopped is still an answer of the company; one our own budget skipped was never asked.
    SELECT p_gates->>newest.actor_ref AS gate, newest.finished_at, newest.started_at,
      CASE newest.outcome WHEN 'OK' THEN 'ANSWERED' WHEN 'BLOCKED' THEN 'ANSWERED' ELSE newest.outcome END AS outcome,
      newest.outcome = 'FAILED' AND newest.raw_artifact_ref IS NULL AND newest.finished_at - newest.started_at < interval '2 seconds' AS at_once
    FROM newest WHERE newest.action_kind = 'MODEL_CALL' AND p_gates ? newest.actor_ref AND newest.outcome <> 'SKIPPED_BY_BUDGET'
      AND newest.finished_at < p_minute
    UNION ALL
    -- A search our own personal-data check held back was never sent.
    SELECT p_search_gate, search.searched_at, NULL, CASE WHEN search.outcome = 'FAILED' THEN 'FAILED' ELSE 'ANSWERED' END, false
    FROM identity.web_search AS search
    WHERE p_search_gate IS NOT NULL AND search.run_id IN (SELECT DISTINCT newest.run_id FROM newest WHERE newest.run_id IS NOT NULL)
      AND search.outcome <> 'REFUSED' AND search.searched_at >= p_since AND search.searched_at < p_minute
  )
  SELECT
    (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('minute', by_minute.minute, 'gate', by_minute.gate, 'answered', by_minute.answered,
        'timed_out', by_minute.timed_out, 'refused', by_minute.refused, 'failed', by_minute.failed) ORDER BY by_minute.minute, by_minute.gate), '[]'::jsonb)
      FROM (SELECT pg_catalog.date_trunc('minute', made.finished_at, 'UTC') AS minute, made.gate,
          pg_catalog.count(*) FILTER (WHERE made.outcome = 'ANSWERED') AS answered, pg_catalog.count(*) FILTER (WHERE made.outcome = 'TIMED_OUT') AS timed_out,
          pg_catalog.count(*) FILTER (WHERE made.outcome = 'REFUSED') AS refused, pg_catalog.count(*) FILTER (WHERE made.outcome = 'FAILED') AS failed
        FROM made WHERE made.finished_at >= p_since GROUP BY 1, 2) AS by_minute),
    -- With every allowed row looked at, the oldest of them may stand in a minute that was not read to its beginning.
    (SELECT CASE WHEN pg_catalog.count(*) < p_rows THEN p_since
        ELSE GREATEST(p_since, pg_catalog.date_trunc('minute', pg_catalog.min(newest.finished_at), 'UTC') + interval '1 minute') END FROM newest),
    (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('gate', refused.gate, 'at', refused.at)), '[]'::jsonb)
      FROM (SELECT made.gate, pg_catalog.max(made.finished_at) AS at FROM made WHERE made.at_once AND made.finished_at >= p_minute - interval '2 minutes'
        GROUP BY made.gate) AS refused),
    (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('gate', middle.gate, 'seconds', middle.seconds)), '[]'::jsonb)
      FROM (SELECT made.gate, pg_catalog.round(pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(epoch FROM made.finished_at - made.started_at)::double precision))::integer AS seconds
        FROM made WHERE made.started_at IS NOT NULL AND made.outcome IN ('ANSWERED','TIMED_OUT') AND made.finished_at >= p_minute - interval '15 minutes'
        GROUP BY made.gate HAVING pg_catalog.count(*) >= 5) AS middle)
  INTO v_calls, v_complete, v_turned_away, v_seconds;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('gate', newest.gate, 'at', newest.probed_at, 'answered', newest.state = 'HEALTHY',
      'code', newest.failure_code)), '[]'::jsonb) INTO v_checks
  FROM (SELECT DISTINCT ON (named.value) named.value AS gate, probe.probed_at, probe.state, probe.failure_code
    FROM pg_catalog.jsonb_each_text(p_gates) AS named
    CROSS JOIN LATERAL (SELECT checked.probed_at, checked.state, checked.failure_code FROM core.provider_probe AS checked
      WHERE checked.provider_ref = named.key AND checked.probed_at <= p_minute ORDER BY checked.probed_at DESC LIMIT 1) AS probe
    ORDER BY named.value, probe.probed_at DESC) AS newest;
  SELECT pg_catalog.max(counted.minute) INTO v_last FROM core.right_now_minute AS counted WHERE counted.minute < p_minute;
  IF v_last IS NOT NULL THEN
    SELECT pg_catalog.jsonb_build_object('minute', counted.minute, 'release_key', counted.release_key, 'release_since', counted.release_since,
        'gates', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('gate', gate.gate, 'day', gate.day, 'status', gate.status,
            'status_since', gate.status_since, 'seen_at', gate.seen_at, 'used_share', gate.used_share, 'at_limit', gate.at_limit, 'early_minutes', gate.early_minutes, 'usual_seconds', gate.usual_seconds,
            'models', pg_catalog.to_jsonb(gate.models))), '[]'::jsonb) FROM core.right_now_gate AS gate WHERE gate.minute = counted.minute))
      INTO v_previous FROM core.right_now_minute AS counted WHERE counted.minute = v_last;
  END IF;
  RETURN pg_catalog.jsonb_build_object('waiting', v_waiting, 'running', v_running, 'calls', v_calls, 'complete_from', v_complete, 'turned_away', v_turned_away, 'seconds', v_seconds,
    'checks', v_checks, 'previous', v_previous);
END
$$;

-- How long an answer of each gate's AIs usually takes: the middle of the last 7 days' calls among the newest p_rows rows of the call record,
-- only of 20 calls or more. [{gate, seconds}].
CREATE OR REPLACE FUNCTION core.right_now_usual(p_at timestamptz, p_gates jsonb, p_rows integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_at IS NULL OR p_gates IS NULL OR pg_catalog.jsonb_typeof(p_gates) <> 'object' OR p_rows IS NULL OR p_rows NOT BETWEEN 1 AND 50000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  RETURN (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('gate', middle.gate, 'seconds', middle.seconds)), '[]'::jsonb)
    FROM (SELECT p_gates->>newest.actor_ref AS gate,
        pg_catalog.round(pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(epoch FROM newest.finished_at - newest.started_at)::double precision))::integer AS seconds
      FROM (SELECT entry.action_kind, entry.actor_ref, entry.outcome, entry.started_at, entry.finished_at FROM ledger.ledger_entry AS entry
        ORDER BY entry.sequence DESC LIMIT p_rows) AS newest
      WHERE newest.action_kind = 'MODEL_CALL' AND p_gates ? newest.actor_ref AND newest.outcome IN ('OK','BLOCKED','TIMED_OUT')
        AND newest.finished_at < p_at AND newest.finished_at >= p_at - interval '7 days'
      GROUP BY 1 HAVING pg_catalog.count(*) >= 20) AS middle);
END
$$;

-- 3. The writes ---------------------------------------------------------------------------------------------------------------------
-- One minute, whole or not at all. The first writer of a minute wins; every other one gets false and has written nothing, whether it runs
-- beside the first or after it. The calls are written over what was counted before (a call's row can arrive after its minute was counted).
CREATE OR REPLACE FUNCTION core.right_now_record(p_minute timestamptz, p_counts jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_minute IS NULL OR p_minute > pg_catalog.clock_timestamp() + interval '1 minute' OR p_counts IS NULL OR pg_catalog.jsonb_typeof(p_counts) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  INSERT INTO core.right_now_minute (minute, release_key, release_since, running, places)
  VALUES (p_minute, p_counts->>'release_key', (p_counts->>'release_since')::timestamptz, (p_counts->>'running')::integer, (p_counts->>'places')::integer)
  ON CONFLICT (minute) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO core.right_now_waiting (minute, reason, debates, digs, people, oldest_seconds)
  SELECT p_minute, line.reason, line.debates, line.digs, line.people, line.oldest_seconds
  FROM pg_catalog.jsonb_to_recordset(p_counts->'waiting') AS line(reason text, debates integer, digs integer, people integer, oldest_seconds integer);
  INSERT INTO core.right_now_gate (minute, gate, day, status, status_since, seen_at, stop_reason, may_reopen, used_share, at_limit, near_limit, early_minutes,
    calls_today, calls_max, calls_out, unbilled_refusals, models, usual_seconds, now_seconds, check_at, check_answered, check_why)
  SELECT p_minute, gate.gate, gate.day, gate.status, gate.status_since, gate.seen_at, gate.stop_reason, gate.may_reopen, gate.used_share, gate.at_limit,
    gate.near_limit, gate.early_minutes, gate.calls_today, gate.calls_max, gate.calls_out, gate.unbilled_refusals, gate.models, gate.usual_seconds, gate.now_seconds, gate.check_at,
    gate.check_answered, gate.check_why
  FROM pg_catalog.jsonb_to_recordset(p_counts->'gates') AS gate(gate text, day date, status text, status_since timestamptz, seen_at timestamptz,
    stop_reason text, may_reopen boolean, used_share integer, at_limit boolean, near_limit boolean, early_minutes integer, calls_today integer, calls_max integer, calls_out integer,
    unbilled_refusals integer, models text[], usual_seconds integer, now_seconds integer, check_at timestamptz, check_answered boolean, check_why text);
  INSERT INTO core.right_now_calls (minute, gate, answered, timed_out, refused, failed)
  SELECT made.minute, made.gate, made.answered, made.timed_out, made.refused, made.failed
  FROM pg_catalog.jsonb_to_recordset(p_counts->'calls') AS made(minute timestamptz, gate text, answered integer, timed_out integer, refused integer, failed integer)
  ON CONFLICT (minute, gate) DO UPDATE SET answered = EXCLUDED.answered, timed_out = EXCLUDED.timed_out, refused = EXCLUDED.refused, failed = EXCLUDED.failed;
  RETURN true;
END
$$;

-- The alarm emails' record.
--   CLAIM   before the early email of a company's day is sent: true at most once, and again only after a try that is known to have failed,
--           five in all: 1, 5, 15 and 45 minutes after the one before, so a mail program that is down for an hour loses no email.
--           Never for a gate that was already at its limit that day: then there is nothing early to say.
--   SENT, FAILED   how that try ended.
--   NOTE    another alarm email went out at p_at.
CREATE OR REPLACE FUNCTION core.right_now_mail_step(p_step text, p_kind text, p_gate text, p_day date, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_step IS NULL OR p_kind IS NULL OR p_day IS NULL OR p_at IS NULL OR (p_kind = 'EARLY') <> (p_gate IS NOT NULL)
    OR p_step NOT IN ('CLAIM','SENT','FAILED','NOTE') OR (p_step = 'NOTE') <> (p_kind <> 'EARLY') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  IF p_step = 'CLAIM' THEN
    IF EXISTS (SELECT 1 FROM core.right_now_gate AS gate WHERE gate.gate = p_gate AND gate.day = p_day AND gate.at_limit) THEN RETURN false; END IF;
    INSERT INTO core.right_now_mail AS mail (kind, gate, day, tries, claimed_at) VALUES ('EARLY', p_gate, p_day, 1, p_at)
    ON CONFLICT (gate, day) WHERE kind = 'EARLY' DO UPDATE SET tries = mail.tries + 1, claimed_at = EXCLUDED.claimed_at, failed_at = NULL
      WHERE mail.tries < 5 AND mail.failed_at <= p_at - (ARRAY[1,5,15,45])[mail.tries] * interval '1 minute';
  ELSIF p_step = 'NOTE' THEN
    INSERT INTO core.right_now_mail (kind, day, tries, claimed_at, sent_at) VALUES (p_kind, p_day, 1, p_at, p_at);
  ELSE
    UPDATE core.right_now_mail AS mail SET sent_at = CASE WHEN p_step = 'SENT' THEN p_at END, failed_at = CASE WHEN p_step = 'FAILED' THEN p_at END
    WHERE mail.kind = 'EARLY' AND mail.gate = p_gate AND mail.day = p_day AND mail.sent_at IS NULL AND mail.failed_at IS NULL;
  END IF;
  RETURN FOUND;
END
$$;

-- Everything older than 30 days before p_now goes. p_now is never later than the clock, so nothing younger than 30 days can be removed.
-- Returns how many minutes went.
CREATE OR REPLACE FUNCTION core.right_now_retire(p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_before timestamptz := p_now - interval '30 days';
  v_minutes integer;
BEGIN
  IF p_now IS NULL OR p_now > pg_catalog.clock_timestamp() + interval '1 minute' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  DELETE FROM core.right_now_minute AS old WHERE old.minute < v_before;
  GET DIAGNOSTICS v_minutes = ROW_COUNT;
  DELETE FROM core.right_now_calls AS old WHERE old.minute < v_before;
  DELETE FROM core.right_now_mail AS old WHERE old.claimed_at < v_before;
  RETURN v_minutes;
END
$$;

-- 4. The read -----------------------------------------------------------------------------------------------------------------------
-- The counts as the page and the alarm emails need them: the newest minute up to p_now, the line and the calls from p_from (at most 26
-- hours back), and what changed since the start of the Bucharest day, or since p_from when that is earlier. A change is a counted minute
-- whose value differs from the minute counted before it; `first` marks the first row read, which is a starting point and no change.
CREATE OR REPLACE FUNCTION core.right_now_read_internal(p_now timestamptz, p_from timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_as_of timestamptz; v_day date; v_day_start timestamptz; v_since timestamptz;
BEGIN
  IF p_now IS NULL OR p_from IS NULL OR p_from > p_now OR p_from < p_now - interval '26 hours' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RIGHT_NOW_INPUT_INVALID';
  END IF;
  v_day := (p_now AT TIME ZONE 'Europe/Bucharest')::date;
  v_day_start := v_day::timestamp AT TIME ZONE 'Europe/Bucharest';
  v_since := LEAST(v_day_start, p_from) - interval '10 minutes';
  SELECT pg_catalog.max(counted.minute) INTO v_as_of FROM core.right_now_minute AS counted WHERE counted.minute <= p_now;
  RETURN pg_catalog.jsonb_build_object('as_of', v_as_of, 'day', v_day, 'day_start', v_day_start,
    'minute', (SELECT pg_catalog.jsonb_build_object('running', counted.running, 'places', counted.places, 'release_since', counted.release_since)
      FROM core.right_now_minute AS counted WHERE counted.minute = v_as_of),
    'waiting', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reason', line.reason, 'debates', line.debates, 'digs', line.digs,
        'people', line.people, 'oldest_seconds', line.oldest_seconds) ORDER BY line.reason), '[]'::jsonb) FROM core.right_now_waiting AS line WHERE line.minute = v_as_of),
    'line', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('minute', counted.minute, 'waiting', COALESCE(line.debates + line.digs, 0)) ORDER BY counted.minute), '[]'::jsonb)
      FROM core.right_now_minute AS counted LEFT JOIN core.right_now_waiting AS line ON line.minute = counted.minute AND line.reason = 'AIS'
      WHERE counted.minute >= p_from AND counted.minute <= v_as_of),
    'line_changes', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('minute', step.minute, 'before', step.before, 'waits', step.waits,
        'waits_changed', step.waits <> step.waited, 'release_changed', step.release_changed) ORDER BY step.minute), '[]'::jsonb)
      FROM (SELECT counted.minute, pg_catalog.lag(counted.minute) OVER w AS before, line.minute IS NOT NULL AS waits,
          pg_catalog.lag(line.minute IS NOT NULL) OVER w AS waited, counted.release_key <> pg_catalog.lag(counted.release_key) OVER w AS release_changed
        FROM core.right_now_minute AS counted LEFT JOIN core.right_now_waiting AS line
          ON line.minute = counted.minute AND line.reason = 'AIS' AND line.debates + line.digs > 0
        WHERE counted.minute >= v_since AND counted.minute <= v_as_of WINDOW w AS (ORDER BY counted.minute)) AS step
      WHERE step.before IS NOT NULL AND (step.waits <> step.waited OR step.release_changed OR step.minute - step.before >= interval '3 minutes')),
    'gates', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(stood) - 'minute' || pg_catalog.jsonb_build_object(
          'passed_80_at', (SELECT pg_catalog.min(today.minute) FROM core.right_now_gate AS today WHERE today.gate = stood.gate AND today.day = v_day
            AND today.minute >= v_day_start AND today.minute <= v_as_of AND (today.early_minutes = 3 OR today.at_limit)),
          'reached_at', (SELECT pg_catalog.min(today.minute) FROM core.right_now_gate AS today WHERE today.gate = stood.gate AND today.day = v_day
            AND today.minute <= v_as_of AND today.at_limit),
          -- Whether calls were answered, or not, since the gate reached the limit it is at.
          'since_limit', CASE WHEN stood.at_limit THEN (SELECT pg_catalog.jsonb_build_object('answered', COALESCE(pg_catalog.sum(made.answered), 0),
              'not_answered', COALESCE(pg_catalog.sum(made.timed_out + made.refused + made.failed), 0))
            FROM core.right_now_calls AS made WHERE made.gate = stood.gate AND made.minute < v_as_of AND made.minute >= COALESCE(stood.status_since,
              (SELECT pg_catalog.min(today.minute) FROM core.right_now_gate AS today WHERE today.gate = stood.gate AND today.day = stood.day AND today.at_limit))) END,
          'days_at_limit', (SELECT pg_catalog.count(DISTINCT past.day) FROM core.right_now_gate AS past WHERE past.gate = stood.gate AND past.at_limit
            AND past.day > v_day - 7 AND past.day <= v_day),
          'hour_ago', (SELECT pg_catalog.jsonb_build_object('at', earlier.minute, 'used_share', earlier.used_share) FROM core.right_now_gate AS earlier
            WHERE earlier.gate = stood.gate AND earlier.minute >= v_as_of - interval '1 hour' AND earlier.minute < v_as_of AND earlier.day = stood.day
              AND earlier.used_share IS NOT NULL ORDER BY earlier.minute LIMIT 1)) ORDER BY stood.gate), '[]'::jsonb)
      FROM core.right_now_gate AS stood WHERE stood.minute = v_as_of),
    'gate_changes', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('minute', step.minute, 'gate', step.gate, 'status', step.status,
        'stop_reason', step.stop_reason, 'first', step.before IS NULL) ORDER BY step.minute, step.gate), '[]'::jsonb)
      FROM (SELECT gate.minute, gate.gate, gate.status, gate.stop_reason, pg_catalog.lag(gate.status) OVER w AS before,
          pg_catalog.lag(gate.stop_reason) OVER w AS reason_before
        FROM core.right_now_gate AS gate WHERE gate.minute >= v_since AND gate.minute <= v_as_of WINDOW w AS (PARTITION BY gate.gate ORDER BY gate.minute)) AS step
      WHERE step.before IS NULL OR step.before <> step.status OR step.reason_before IS DISTINCT FROM step.stop_reason),
    -- What the gate itself said in the minute a call ended, or just after it, tells why a call was not answered.
    'calls', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('minute', made.minute, 'gate', made.gate, 'answered', made.answered,
        'timed_out', made.timed_out, 'refused', made.refused, 'failed', made.failed,
        'gate_said', (SELECT CASE WHEN pg_catalog.bool_or(said.status = 'GATE_STOPPED') THEN 'GATE_STOPPED' WHEN pg_catalog.bool_or(said.at_limit) THEN 'AT_LIMIT' END
          FROM core.right_now_gate AS said WHERE said.gate = made.gate AND said.minute IN (made.minute, made.minute + interval '1 minute'))) ORDER BY made.minute, made.gate), '[]'::jsonb)
      FROM core.right_now_calls AS made WHERE made.minute >= p_from AND made.minute < v_as_of),
    'mails', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', mail.kind, 'gate', mail.gate, 'at', mail.sent_at) ORDER BY mail.sent_at, mail.mail_no), '[]'::jsonb)
      FROM core.right_now_mail AS mail WHERE mail.sent_at >= v_since AND mail.sent_at <= p_now));
END
$$;

-- The team's door: any current member of the team, asked before the read and again after it. Nothing is written.
CREATE OR REPLACE FUNCTION staff.read_right_now(p_context jsonb, p_token text, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 IF staff.read_current_context(p_context, p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := core.right_now_read_internal(p_now, p_now - interval '65 minutes');
 IF staff.read_current_context(p_context, p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;
ALTER FUNCTION staff.read_right_now(jsonb,text,timestamptz) OWNER TO debateai_staff_security_owner;

-- 5. Grants -------------------------------------------------------------------------------------------------------------------------
-- Only the new objects. No login reads or writes a table; the writer's functions and the alarm emails' read are the cross-account marker's
-- (the API's system login), the door is the API's billing role's.
REVOKE ALL ON core.right_now_minute, core.right_now_waiting, core.right_now_gate, core.right_now_calls, core.right_now_mail
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.right_now_measure(timestamptz,jsonb,text,timestamptz,integer), core.right_now_usual(timestamptz,jsonb,integer),
  core.right_now_record(timestamptz,jsonb), core.right_now_mail_step(text,text,text,date,timestamptz), core.right_now_retire(timestamptz),
  core.right_now_read_internal(timestamptz,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION staff.read_right_now(jsonb,text,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_measure(timestamptz,jsonb,text,timestamptz,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_usual(timestamptz,jsonb,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_record(timestamptz,jsonb) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_mail_step(text,text,text,date,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_retire(timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_read_internal(timestamptz,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.right_now_read_internal(timestamptz,timestamptz) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_right_now(jsonb,text,timestamptz) TO debateai_billing_runtime;

-- 6. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------------
DO $right_now_contract$
DECLARE
  v_name text;
  v_role text;
  v_owner name;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.right_now_minute','core.right_now_waiting','core.right_now_gate','core.right_now_calls','core.right_now_mail'] LOOP
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime','debateai_replay',
      'debateai_data_export_worker','debateai_rls_all_accounts','debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'RIGHT_NOW_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.right_now_measure(timestamptz,jsonb,text,timestamptz,integer)','core.right_now_usual(timestamptz,jsonb,integer)',
    'core.right_now_record(timestamptz,jsonb)','core.right_now_mail_step(text,text,text,date,timestamptz)','core.right_now_retire(timestamptz)',
    'core.right_now_read_internal(timestamptz,timestamptz)','staff.read_right_now(jsonb,text,timestamptz)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name) AND p.prosecdef
      AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN RAISE EXCEPTION 'RIGHT_NOW_CONTRACT definer %', v_name; END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime','debateai_replay',
      'debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE')
        IS DISTINCT FROM (v_role = CASE WHEN v_name LIKE 'staff.%' THEN 'debateai_billing_runtime' ELSE 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION 'RIGHT_NOW_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  -- The definers run as the migration's owner: it must be able to read, past row security, every relation they count from.
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'core.right_now_measure(timestamptz,jsonb,text,timestamptz,integer)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['core.run_waiting_v','core.run_wait','core.run','core.work_item','core.provider_probe','ledger.ledger_entry','identity.web_search'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_name, 'SELECT')
      OR (SELECT c.relrowsecurity AND c.relowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
          AND NOT (SELECT r.rolbypassrls OR r.rolsuper FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
        FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name)) THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='RIGHT_NOW_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.run_is_dig(uuid)','identity.run_work_is_parked(uuid,text,timestamptz)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner, v_name, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='RIGHT_NOW_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
END
$right_now_contract$;
