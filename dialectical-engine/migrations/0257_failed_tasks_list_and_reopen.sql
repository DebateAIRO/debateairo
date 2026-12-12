-- 0257 · Failed debates and digs on the Team page, and Reopen (migrations/lineage/README.md "Failed tasks and Reopen (0257)").
--
-- Plain words. A debate or a dig that stopped on our side gets one automatic retry, then its person may press Continue twice. After
-- that its page offered nothing and nobody, the team included, could start it again. From this step:
--   - the Team page lists every debate and dig that stopped (0254's core.run_failure), with its newest work item, how many of its
--     person's Continues failed, the team's Reopens, until when its texts are kept, whether its person asked for an email and the
--     state of the support email of each failure. Ids, codes, counts and times only;
--   - once a debate's person has used their two Continues and both failed, the Owner, or a member the Owner allowed to read AI work
--     while the server offers that reading (0242's rule), presses Reopen: exactly what the person's Continue does (0168's
--     core.continue_failed_run, asked with the debate's own owner), past the person's limit of two, each press audited; at most five team
--     Reopens per work item, none while one runs, and none while the person may still press Continue (a team Reopen that failed would
--     use up one of theirs). "Reopen all with this code" starts at most 20 in a minute, however many members press. When the person's
--     month has no room the press is kept as WAITING, and the API's sweep, looking at every waiting press in turn, re-opens it once the
--     same room check passes;
--   - on the person's page, where Continue is no longer offered, a tick asks for one email when the debate or dig has finished;
--   - each failure of ours sends one email to the team's support mailbox (at most 20 claims a UTC day, the newest failure first), the
--     first one before the automatic retry included; nothing for failures written before this step, an upload's set-aside or a stop that
--     is not ours (the API's own rule, stopIsOurs, restated here word for word); an email still waiting after 7 days is never sent;
--   - failure rows, and the team's Reopens and support emails that hang on them, are kept 12 months, then deleted by a sweep: 0254's
--     guard is restated so a row that old may go (every UPDATE and every younger DELETE is still refused).
--
--   core.team_reopen              one row per team press that did something: the run, its work item, the staff member, the audit
--                                 operation, when; REOPENED (with the re-open's number and time), WAITING (the person's month had no
--                                 room: when it is expected back, if known), or DROPPED (a waiting one that ended without a re-open:
--                                 the debate deleted, the account closed or closing, no longer failed, or no longer continuable).
--   identity.finished_mail_wish   the person's tick: one row per account per debate or dig, written only when ticked and removed
--                                 when unticked; the mail language, times, tries and how it ended. No address: it is read at
--                                 sending time from the account's own sign-in address, as 0198's report mail does. It goes with the
--                                 account (its cascade) and with the debate (its run's attestation secret, which every deletion of a
--                                 debate removes, as 0254's refused prompt). In the person's data export.
--   core.run_failure_mail         the support email of one failure row: QUEUED, SENT, FAILED (its eight tries used) or SKIPPED
--                                 (written before this step, an upload's set-aside, a stop that is not ours, a failure recorded
--                                 nowhere, or waiting more than 7 days); its claim, its tries and when the next may start (2, 4, 8 …
--                                 minutes, as 0198's), and the claims of its UTC day (0242's columns). It goes with its failure row.
--
-- The team (debateai_billing_runtime, through the staff doors, owned by debateai_staff_security_owner):
--   staff.read_failed_tasks(context, token, days, offered)      the list; reads need no unlock.
--   staff.read_failed_run_reopen(context, token, run, offered)  one debate's facts before a press (the API's own rule decides what
--                                                               the database cannot: whether the stop was ours, and the room).
--   staff.reopen_failed_run(...)                                the press: REOPENED or WAITING, each with its audit row (0085's
--                                                               change, GRANT, reason SECURITY_RESPONSE, reference
--                                                               "failed-run-reopen:<run>", with the independent alert); refusals write
--                                                               nothing.
-- The API's sweeps (its system login outside any request: the cross-account marker):
--   core.read_waiting_reopens(limit), core.take_waiting_reopen(...), core.drop_waiting_reopen(...)
--   identity.claim_finished_mails(limit), identity.read_finished_mail(wish, claim), identity.complete_finished_mail(wish, claim, outcome)
--   core.claim_run_failure_mails(limit, not_ours), core.complete_run_failure_mail(run, failure, claim, sent, skip)
--   core.retire_run_failures(limit)   failure rows older than 12 months (with their emails), and team presses as old.
-- The person (debateai_billing_runtime, the API's request login inside the person's own request):
--   identity.wish_finished_mail(owner, run, locale, on), identity.read_finished_mail_wish(owner, run)
-- The export worker: identity.read_data_export_finished_mail_wishes(export, worker).
--
-- Money. A Reopen is a Continue: the runner resumes from what was saved, every call already answered is replayed and never bought
-- again (0119), a call bought again because of our failure is the site's (0165's call waiver), and what never ran is the person's.
-- Nothing here changes charging. The person's limit of two (apps/api/src/run-continue.ts) and 0168's functions stay as they are; a
-- team Reopen adds a row to core.work_item_reopen as a Continue does, which is why it waits until the person's own two are used.
-- A re-opened work item that fails again goes straight back to FAILED: its one automatic retry (core.work_item_retry, keyed by the
-- work item) was used before. One press is one try.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates 0254's core.reject_run_failure_change() in place (declared as an amendment of 0254's postcondition), so a
--                   failure row older than 12 months may be deleted. The release before keeps working on it: it never deletes a failure
--                   row, and every UPDATE and every younger DELETE is refused as before. Everything else is new: three tables and
--                   twenty-two functions the release before never reads, writes or calls; 0168's core.continue_failed_run and
--                   core.read_run_continue and 0207's ledger.ai_cost_roots are called by their own owner, never changed or granted; the
--                   foreign keys to core.run, core.run_failure, identity."user" and the attestation secrets add only the database's own
--                   internal triggers; the retire sweep turns no trigger off.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS before
-- CREATE TRIGGER on its own tables, core.install_truncate_guard (idempotent, 0056), and the backlog's INSERT … ON CONFLICT DO NOTHING.

-- 0. 0254's guard, restated ---------------------------------------------------------------------------------------------------------
-- 0254's core.reject_run_failure_change(), with one rule added: a DELETE of a row older than 12 months passes (the retire sweep below; no
-- login holds DELETE on the table, so only that definer ever asks). Every UPDATE and every younger DELETE is refused as before.
CREATE OR REPLACE FUNCTION core.reject_run_failure_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.failed_at < pg_catalog.clock_timestamp() - interval '12 months' THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_FAILURE_APPEND_ONLY';
END
$$;

-- 1. The team's Reopens ----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.team_reopen (
  run_id uuid NOT NULL REFERENCES core.run(run_id),
  press_no integer NOT NULL CONSTRAINT team_reopen_press_no_check CHECK (press_no BETWEEN 1 AND 10000),
  work_item_id uuid NOT NULL,
  pressed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  staff_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  state text NOT NULL CONSTRAINT team_reopen_state_check CHECK (state IN ('REOPENED','WAITING','DROPPED')),
  -- The re-open it made (core.work_item_reopen's number) and when: at the press, or when the sweep took a waiting one.
  reopen_no integer CONSTRAINT team_reopen_reopen_no_check CHECK (reopen_no IS NULL OR reopen_no BETWEEN 1 AND 10000),
  reopened_at timestamptz,
  -- A waiting press: when its person's month is expected to have room again, as the API read it (null: not known), and when the
  -- sweep last looked at it (it looks at the ones it saw longest ago first, so no press waits behind others that have no room).
  room_expected_at timestamptz,
  looked_at timestamptz,
  dropped_at timestamptz,
  dropped_reason text CONSTRAINT team_reopen_dropped_reason_check
    CHECK (dropped_reason IS NULL OR dropped_reason IN ('GONE','ACCOUNT','NOT_FAILED','NOT_CONTINUABLE','NOT_OURS')),
  CONSTRAINT team_reopen_pkey PRIMARY KEY (run_id, press_no),
  CONSTRAINT team_reopen_operation_once UNIQUE (operation_id),
  CONSTRAINT team_reopen_shape CHECK ((state = 'REOPENED') = (reopen_no IS NOT NULL) AND (reopen_no IS NULL) = (reopened_at IS NULL)
    AND (state = 'DROPPED') = (dropped_reason IS NOT NULL) AND (dropped_reason IS NULL) = (dropped_at IS NULL))
);
-- One waiting press per debate; the press bound per work item; the sweep's queue; the list's and the retire sweep's reads.
CREATE UNIQUE INDEX IF NOT EXISTS team_reopen_one_waiting ON core.team_reopen (run_id) WHERE state = 'WAITING';
CREATE INDEX IF NOT EXISTS team_reopen_work_item ON core.team_reopen (work_item_id);
CREATE INDEX IF NOT EXISTS team_reopen_pressed_at ON core.team_reopen (pressed_at);
CREATE INDEX IF NOT EXISTS team_reopen_waiting ON core.team_reopen (looked_at NULLS FIRST, pressed_at, run_id) WHERE state = 'WAITING';
SELECT core.install_truncate_guard('core.team_reopen');

-- What a press is never changes, a waiting press may only be re-opened or dropped once, and a row goes only when it is 12 months old
-- (the retire sweep; no login holds DELETE on the table, so only these definers ever ask).
CREATE OR REPLACE FUNCTION core.guard_team_reopen() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.pressed_at < pg_catalog.clock_timestamp() - interval '12 months' THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='TEAM_REOPEN_KEPT';
  END IF;
  IF NEW.run_id <> OLD.run_id OR NEW.press_no <> OLD.press_no OR NEW.work_item_id <> OLD.work_item_id OR NEW.pressed_at <> OLD.pressed_at
    OR NEW.staff_id <> OLD.staff_id OR NEW.operation_id <> OLD.operation_id OR OLD.state <> 'WAITING'
    OR NEW.room_expected_at IS DISTINCT FROM OLD.room_expected_at THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='TEAM_REOPEN_FIXED';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_team_reopen ON core.team_reopen;
CREATE TRIGGER guard_team_reopen BEFORE UPDATE OR DELETE ON core.team_reopen
FOR EACH ROW EXECUTE FUNCTION core.guard_team_reopen();

-- 2. The person's tick ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.finished_mail_wish (
  wish_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  -- The debate or the dig the tick was made on; the mail's link leads to the debate (a dig's: the debate it was dug from).
  run_id uuid NOT NULL,
  debate_run_id uuid NOT NULL,
  dig boolean NOT NULL,
  mail_locale text NOT NULL CONSTRAINT finished_mail_wish_mail_locale_check CHECK (mail_locale IN ('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr')),
  requested_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CONSTRAINT finished_mail_wish_attempts_check CHECK (attempts BETWEEN 0 AND 8),
  next_try_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  claim_token uuid,
  claim_expires_at timestamptz,
  outcome text CONSTRAINT finished_mail_wish_outcome_check CHECK (outcome IS NULL OR outcome IN ('SENT','DROPPED','GAVE_UP')),
  settled_at timestamptz,
  CONSTRAINT finished_mail_wish_once UNIQUE (owner_ref, run_id),
  CONSTRAINT finished_mail_wish_claim_shape CHECK ((claim_token IS NULL) = (claim_expires_at IS NULL)),
  CONSTRAINT finished_mail_wish_settled_shape CHECK ((outcome IS NULL) = (settled_at IS NULL)),
  CONSTRAINT finished_mail_wish_dig_shape CHECK (dig = (debate_run_id <> run_id)),
  -- The debate's deletion removes its attestation secret when it marks the run, and the tick with it.
  CONSTRAINT finished_mail_wish_secret_fk FOREIGN KEY (run_id) REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS finished_mail_wish_due ON identity.finished_mail_wish (next_try_at, wish_id) WHERE outcome IS NULL;
CREATE INDEX IF NOT EXISTS finished_mail_wish_run ON identity.finished_mail_wish (run_id);
SELECT core.install_truncate_guard('identity.finished_mail_wish');

-- 3. The support email of each failure ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_failure_mail (
  run_id uuid NOT NULL,
  failure_no integer NOT NULL,
  state text NOT NULL CONSTRAINT run_failure_mail_state_check CHECK (state IN ('QUEUED','SENT','FAILED','SKIPPED')),
  skipped_reason text CONSTRAINT run_failure_mail_skipped_check
    CHECK (skipped_reason IS NULL OR skipped_reason IN ('BEFORE_STEP','SET_ASIDE','NOT_OURS','NOT_RECORDED','TOO_OLD')),
  queued_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  claim uuid,
  claimed_until timestamptz,
  claimed_at timestamptz,
  -- The UTC day of this row's claims and how many it had that day: the day's twenty count claims, not rows.
  claim_day date,
  claims_that_day smallint NOT NULL DEFAULT 0 CONSTRAINT run_failure_mail_claims_check CHECK (claims_that_day BETWEEN 0 AND 8),
  -- Each claim is a try; a send that failed waits 2, 4, 8 … minutes (at most 6 hours) before the next, and the eighth ends it FAILED.
  tries smallint NOT NULL DEFAULT 0 CONSTRAINT run_failure_mail_tries_check CHECK (tries BETWEEN 0 AND 8),
  next_try_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  sent_at timestamptz,
  CONSTRAINT run_failure_mail_pkey PRIMARY KEY (run_id, failure_no),
  CONSTRAINT run_failure_mail_failure_fk FOREIGN KEY (run_id, failure_no) REFERENCES core.run_failure(run_id, failure_no) ON DELETE CASCADE,
  CONSTRAINT run_failure_mail_shape CHECK ((state = 'SKIPPED') = (skipped_reason IS NOT NULL)
    AND (claim IS NULL) = (claimed_until IS NULL) AND (state = 'SENT') = (sent_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS run_failure_mail_queued ON core.run_failure_mail (next_try_at, run_id, failure_no) WHERE state = 'QUEUED';
CREATE INDEX IF NOT EXISTS run_failure_mail_claim_day ON core.run_failure_mail (claim_day) WHERE claim_day IS NOT NULL;
SELECT core.install_truncate_guard('core.run_failure_mail');

-- Which failure a row is never changes; it goes with its failure row (the cascade) and otherwise never.
CREATE OR REPLACE FUNCTION core.guard_run_failure_mail() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.run_id <> OLD.run_id OR NEW.failure_no <> OLD.failure_no OR NEW.queued_at <> OLD.queued_at THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_FAILURE_MAIL_FIXED';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_run_failure_mail ON core.run_failure_mail;
CREATE TRIGGER guard_run_failure_mail BEFORE UPDATE ON core.run_failure_mail
FOR EACH ROW EXECUTE FUNCTION core.guard_run_failure_mail();

-- Only failures written after this step are mailed: every failure row already there is marked as written before it.
INSERT INTO core.run_failure_mail (run_id, failure_no, state, skipped_reason)
SELECT failure.run_id, failure.failure_no, 'SKIPPED', 'BEFORE_STEP' FROM core.run_failure AS failure
ON CONFLICT DO NOTHING;

-- 4. One debate's facts ----------------------------------------------------------------------------------------------------------
-- Where a debate or a dig stands for the team: its owner (an id the API uses for the room check only; never shown), the debate it
-- belongs to (itself, or a dig's root), whether its private content was deleted or its account is closed or closing, its newest work
-- item (state, terminal reason, when it failed), 0168's facts (asked of 0168's own reader with the debate's own owner), the team's
-- presses and whether its person ticked "email me". Null for a run with no work item. Ids, codes, counts and times only.
CREATE OR REPLACE FUNCTION core.failed_run_facts_internal(p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_owner uuid;
  v_item core.work_item%ROWTYPE;
  v_continue jsonb;
  v_root uuid;
  v_erased boolean;
  v_account text;
BEGIN
  SELECT item.* INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1;
  IF v_item.work_item_id IS NULL THEN RETURN NULL; END IF;
  SELECT event.owner_ref INTO v_owner FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  v_erased := EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id);
  v_account := CASE
    WHEN v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = v_owner
      AND identity_user.state = 'active') THEN 'CLOSED'
    WHEN EXISTS (SELECT 1 FROM identity."user" AS identity_user
      JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
      WHERE identity_user.owner_ref = v_owner) THEN 'CLOSING'
    ELSE 'ACTIVE' END;
  v_continue := CASE WHEN v_owner IS NULL THEN NULL ELSE core.read_run_continue(v_owner, p_run_id) END;
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[p_run_id]) AS found;
  RETURN pg_catalog.jsonb_build_object(
    'run_id', p_run_id, 'owner_ref', v_owner, 'debate_run_id', COALESCE(v_root, p_run_id), 'dig', COALESCE(v_root, p_run_id) <> p_run_id,
    'erased', v_erased, 'account', v_account,
    'work_item_id', v_item.work_item_id,
    'state', CASE WHEN v_item.state IN ('READY','CLAIMED') THEN 'OPEN' ELSE v_item.state END,
    'terminal_reason', v_item.terminal_reason,
    'failed_at', CASE WHEN v_item.state = 'FAILED' THEN v_item.failed_at END,
    'texts_kept_until', CASE WHEN v_item.state = 'FAILED' AND v_item.failed_at IS NOT NULL
      THEN v_item.failed_at + identity.failed_debate_passage_hold() END,
    'content_live', COALESCE((v_continue->>'content_live')::boolean, false),
    'waived', COALESCE((v_continue->>'waived')::boolean, false),
    'settled', v_item.settled_attempt_id IS NOT NULL,
    'paused', COALESCE((v_continue->>'paused')::boolean, false),
    'reopened', COALESCE((v_continue->>'reopened')::boolean, false),
    'failed_continues', COALESCE((v_continue->>'failed_continues')::integer, 0),
    'team_presses', (SELECT pg_catalog.count(*)::integer FROM core.team_reopen AS press WHERE press.work_item_id = v_item.work_item_id
      AND press.state IN ('REOPENED','WAITING')),
    'reopens', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('press_no', press.press_no,
        'work_item_id', press.work_item_id, 'pressed_at', press.pressed_at, 'staff_id', press.staff_id, 'state', press.state,
        'reopen_no', press.reopen_no, 'reopened_at', press.reopened_at, 'room_expected_at', press.room_expected_at,
        'dropped_reason', press.dropped_reason) ORDER BY press.press_no DESC)
      FROM (SELECT * FROM core.team_reopen AS newest WHERE newest.run_id = p_run_id ORDER BY newest.press_no DESC LIMIT 20) AS press), '[]'::jsonb),
    'finished_mail', EXISTS (SELECT 1 FROM identity.finished_mail_wish AS wish WHERE wish.run_id = p_run_id AND wish.outcome IS NULL));
END
$$;

-- 5. The list (3a) ----------------------------------------------------------------------------------------------------------------
-- The debates and digs with a failure written in the last p_days UTC days (1 to 30), and, whatever the days, every one still FAILED
-- whose person's two Continues failed or that a team press waits on, newest failure first, at most 200: each with its facts above (the
-- owner left out), its failures of the last 12 months (at most 30, newest first; outcome, code, step, path, call, place) and each
-- failure's support email state. Ids, codes, positions and times only.
CREATE OR REPLACE FUNCTION core.failed_tasks_list_internal(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASKS_INPUT_INVALID'; END IF;
  v_from := pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - pg_catalog.make_interval(days => p_days - 1);
  RETURN COALESCE((
    SELECT pg_catalog.jsonb_agg(COALESCE(core.failed_run_facts_internal(listed.run_id) - 'owner_ref',
        pg_catalog.jsonb_build_object('run_id', listed.run_id)) || pg_catalog.jsonb_build_object(
        'newest_failure_at', listed.newest,
        'failures', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('failure_no', failure.failure_no,
            'work_item_id', failure.work_item_id, 'failed_at', failure.failed_at, 'outcome', failure.outcome, 'code', failure.code,
            'step', failure.step, 'path_ref', failure.path_ref, 'call_site_key', failure.call_site_key, 'place', failure.place,
            'mail_state', mail.state, 'mail_skipped_reason', mail.skipped_reason) ORDER BY failure.failure_no DESC)
          FROM (SELECT * FROM core.run_failure AS recent WHERE recent.run_id = listed.run_id
              AND recent.failed_at >= pg_catalog.clock_timestamp() - interval '12 months'
            ORDER BY recent.failure_no DESC LIMIT 30) AS failure
            LEFT JOIN core.run_failure_mail AS mail ON mail.run_id = failure.run_id AND mail.failure_no = failure.failure_no))
      ORDER BY listed.newest DESC, listed.run_id)
    FROM (
      SELECT candidate.run_id, pg_catalog.max(failure.failed_at) AS newest
      FROM (
        SELECT recent.run_id FROM core.run_failure AS recent WHERE recent.failed_at >= v_from
        UNION
        SELECT waiting.run_id FROM core.team_reopen AS waiting WHERE waiting.state = 'WAITING'
        UNION
        SELECT kept.run_id FROM core.run_failure AS kept
        WHERE kept.failed_at >= pg_catalog.clock_timestamp() - interval '12 months'
          AND EXISTS (SELECT 1 FROM (SELECT item.state, item.work_item_id FROM core.work_item AS item WHERE item.run_id = kept.run_id
              ORDER BY item.created_at_seq DESC LIMIT 1) AS newest
            WHERE newest.state = 'FAILED'
              AND (SELECT pg_catalog.count(*) FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = newest.work_item_id) >= 2)
      ) AS candidate
        JOIN core.run_failure AS failure ON failure.run_id = candidate.run_id
      GROUP BY candidate.run_id
      ORDER BY pg_catalog.max(failure.failed_at) DESC, candidate.run_id
      LIMIT 200) AS listed), '[]'::jsonb);
END
$$;

-- 6. The press (3b) -----------------------------------------------------------------------------------------------------------
-- Why a debate cannot be re-opened, as 0168's re-open asks it (its stop's kind is the API's rule and is asked there), or null: no live
-- private content, its account closed or closing, a step's tries used up, never queued as a debate, its path list refused for good, or
-- paused at the month wall. Private.
CREATE OR REPLACE FUNCTION core.failed_run_blocked_internal(p_facts jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN (p_facts->>'erased')::boolean THEN 'GONE'
    WHEN p_facts->>'account' <> 'ACTIVE' THEN 'ACCOUNT'
    WHEN NOT (p_facts->>'content_live')::boolean THEN 'GONE'
    WHEN (p_facts->>'settled')::boolean OR (p_facts->>'paused')::boolean
      OR p_facts->>'terminal_reason' LIKE 'RUN_SETUP_FAILED:%'
      OR p_facts->>'terminal_reason' IN ('PATHS_SET_MISSING', 'START_MENU_INVALID', 'PATHS_OVER_RECEIPT') THEN 'NOT_CONTINUABLE'
    END
$$;

-- One team press of one debate, under the run's own lock. p_seen_reason: the terminal reason the API judged (the stop's kind is its
-- rule); a debate whose newest work item now says otherwise is not re-opened (CHANGED: read again). p_wait: the person's month had no
-- room, so the press waits (WAITING) and the API's sweep re-opens it later; else 0168's re-open, asked with the debate's own owner and
-- the API's hand-over destination. p_bulk: one of "Reopen all with this code"'s presses, which start at most 20 team Reopens in a minute
-- however many members press (counted under one lock). {outcome, press_no, reopen_no, why}:
--   REOPENED, WAITING             done, and recorded here under p_operation;
--   ALREADY                       this operation was recorded already: nothing twice;
--   RUNNING                       its newest work item runs (a Reopen, a Continue or its automatic retry), or a press waits for room;
--   NOT_FAILED                    it finished, or there is nothing to re-open;
--   NOT_CONTINUABLE (why)         GONE, ACCOUNT, NOT_CONTINUABLE (0168's other refusals);
--   CHANGED                       its terminal reason is not the one the API judged;
--   CAN_CONTINUE                  its person may still press Continue (fewer than two of theirs failed): a team Reopen that failed would
--                                 use up one of theirs, so Reopen waits until both are used;
--   USED_UP                       five team presses of this work item re-opened or wait already;
--   BULK_FULL                     a press of "Reopen all": 20 team Reopens started in the last minute already;
--   SWITCHING                     an upload is switching over (0168's NOT_CURRENT or VERSION_NOT_PASSED): nothing changed.
CREATE OR REPLACE FUNCTION core.reopen_failed_run_internal(p_run_id uuid, p_seen_reason text, p_operation uuid, p_staff uuid,
  p_wait boolean, p_room_expected_at timestamptz, p_to_release_key text, p_to_register_version bigint, p_bulk boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_facts jsonb;
  v_blocked text;
  v_press integer;
  v_outcome text;
  v_reopen integer;
BEGIN
  IF p_run_id IS NULL OR p_seen_reason IS NULL OR p_operation IS NULL OR p_staff IS NULL OR p_wait IS NULL OR p_bulk IS NULL
    OR (p_to_release_key IS NULL) <> (p_to_register_version IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen:' || p_run_id::text, 0));
  SELECT press.press_no INTO v_press FROM core.team_reopen AS press WHERE press.operation_id = p_operation;
  IF FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'ALREADY', 'press_no', v_press, 'reopen_no', NULL, 'why', NULL); END IF;
  v_facts := core.failed_run_facts_internal(p_run_id);
  IF v_facts IS NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL); END IF;
  IF v_facts->>'state' = 'OPEN' OR EXISTS (SELECT 1 FROM core.team_reopen AS waiting WHERE waiting.run_id = p_run_id AND waiting.state = 'WAITING') THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF v_facts->>'state' <> 'FAILED' THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL); END IF;
  IF v_facts->>'terminal_reason' IS DISTINCT FROM p_seen_reason THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CHANGED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  v_blocked := core.failed_run_blocked_internal(v_facts);
  IF v_blocked IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'press_no', NULL, 'reopen_no', NULL, 'why', v_blocked);
  END IF;
  IF (v_facts->>'failed_continues')::integer < 2 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CAN_CONTINUE', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF (v_facts->>'team_presses')::integer >= 5 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'USED_UP', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF p_bulk THEN
    -- One lock for every "Reopen all" press, held to its commit: two members pressing at once start at most 20 together.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen-all', 0));
    IF (SELECT pg_catalog.count(*) FROM core.team_reopen AS recent WHERE recent.state IN ('REOPENED','WAITING')
        AND recent.pressed_at > pg_catalog.clock_timestamp() - interval '1 minute') >= 20 THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'BULK_FULL', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    END IF;
  END IF;
  IF NOT p_wait THEN
    v_outcome := core.continue_failed_run((v_facts->>'owner_ref')::uuid, p_run_id, p_to_release_key, p_to_register_version);
    IF v_outcome IN ('NOT_CURRENT', 'VERSION_NOT_PASSED') THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'SWITCHING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome = 'CONTINUING' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome = 'NOT_FAILED' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome <> 'RECORDED' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'press_no', NULL, 'reopen_no', NULL, 'why', 'NOT_CONTINUABLE');
    END IF;
    SELECT pg_catalog.max(reopen.reopen_no) INTO v_reopen FROM core.work_item_reopen AS reopen
    WHERE reopen.work_item_id = (v_facts->>'work_item_id')::uuid;
  END IF;
  SELECT COALESCE(pg_catalog.max(press.press_no), 0) + 1 INTO v_press FROM core.team_reopen AS press WHERE press.run_id = p_run_id;
  INSERT INTO core.team_reopen (run_id, press_no, work_item_id, staff_id, operation_id, state, reopen_no, reopened_at, room_expected_at)
  VALUES (p_run_id, v_press, (v_facts->>'work_item_id')::uuid, p_staff, p_operation, CASE WHEN p_wait THEN 'WAITING' ELSE 'REOPENED' END,
    v_reopen, CASE WHEN p_wait THEN NULL ELSE pg_catalog.clock_timestamp() END, CASE WHEN p_wait THEN p_room_expected_at END);
  RETURN pg_catalog.jsonb_build_object('outcome', CASE WHEN p_wait THEN 'WAITING' ELSE 'REOPENED' END, 'press_no', v_press,
    'reopen_no', v_reopen, 'why', NULL);
END
$$;

-- 7. The team's doors (debateai_billing_runtime; 0242's who-may rule) --------------------------------------------------------------
-- The list: the Owner always; a member the Owner gave "may read AI work" only while the server offers the reading (p_offered); whoever
-- may read it may press Reopen (`may_press`). Asked before anything is read and again at the end.
CREATE OR REPLACE FUNCTION staff.read_failed_tasks(p_context jsonb, p_token text, p_days integer, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := pg_catalog.jsonb_build_object('items', core.failed_tasks_list_internal(p_days), 'may_press', true);
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- One debate's facts before a press, under the list's own rule; null for a run with no work item. Its owner is in it for the API's
-- room check only: the route never shows it.
CREATE OR REPLACE FUNCTION staff.read_failed_run_reopen(p_context jsonb, p_token text, p_run_id uuid, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID'; END IF;
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := core.failed_run_facts_internal(p_run_id);
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- The press, under the list's own rule, with the team tools open (the API hands the independent alert). A press that re-opened or now
-- waits has its audit row, 0085's change (GRANT) by the staff member who pressed (the actor, never the Owner in a member's place),
-- reason SECURITY_RESPONSE, reference "failed-run-reopen:<run>", checked to stand before the press is answered; a refused press
-- writes nothing.
CREATE OR REPLACE FUNCTION staff.reopen_failed_run(p_context jsonb, p_token text, p_run_id uuid, p_seen_reason text, p_operation uuid,
  p_alert jsonb, p_offered boolean, p_wait boolean, p_room_expected_at timestamptz, p_to_release_key text, p_to_register_version bigint,
  p_bulk boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid := (p_context->>'staffId')::uuid; v_user uuid := (p_context->>'userId')::uuid; v_access text; v_pressed jsonb;
BEGIN
 IF p_run_id IS NULL OR p_seen_reason IS NULL OR p_operation IS NULL OR p_wait IS NULL OR p_bulk IS NULL THEN RAISE EXCEPTION 'FAILED_RUN_REOPEN_INVALID'; END IF;
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_pressed := core.reopen_failed_run_internal(p_run_id, p_seen_reason, p_operation, v_staff, p_wait, p_room_expected_at,
   p_to_release_key, p_to_register_version, p_bulk);
 IF v_pressed->>'outcome' IN ('REOPENED','WAITING') THEN
  PERFORM staff.record_mutation(p_operation, 'GRANT', v_staff, v_staff,
   jsonb_build_object('code', 'SECURITY_RESPONSE', 'ticketRef', 'failed-run-reopen:' || p_run_id::text), v_user, p_alert,
   jsonb_build_array(v_staff, p_run_id, p_operation, v_pressed->>'outcome', v_pressed->'press_no', v_pressed->'reopen_no'));
  IF NOT EXISTS (SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id = p_operation AND audit.actor_staff_id = v_staff
    AND audit.ticket_ref = 'failed-run-reopen:' || p_run_id::text) THEN
   RAISE EXCEPTION 'FAILED_RUN_REOPEN_NOT_AUDITED';
  END IF;
 END IF;
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_pressed;
END $$;

-- 8. Waiting for room (the API's sweep, the cross-account marker) -----------------------------------------------------------------
-- The presses waiting for room, at most p_limit (1 to 50), each with its debate's facts (the owner in them for the room check): the
-- ones the sweep looked at longest ago first (never looked at: first of all, oldest press first), each marked as looked at now, so a
-- press whose person has room is never stuck behind others whose people have none: every waiting press is read within a few passes.
-- A waiting press whose debate was deleted, whose account closed or is closing, that is no longer FAILED, or that 0168's re-open would
-- refuse for good is dropped first, with why. At most 200 presses are looked at in one call.
CREATE OR REPLACE FUNCTION core.read_waiting_reopens(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_row core.team_reopen%ROWTYPE;
  v_facts jsonb;
  v_why text;
  v_listed jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID'; END IF;
  FOR v_row IN SELECT * FROM core.team_reopen AS waiting WHERE waiting.state = 'WAITING'
    ORDER BY waiting.looked_at NULLS FIRST, waiting.pressed_at, waiting.run_id LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    EXIT WHEN pg_catalog.jsonb_array_length(v_listed) >= p_limit;
    UPDATE core.team_reopen SET looked_at = pg_catalog.clock_timestamp() WHERE run_id = v_row.run_id AND press_no = v_row.press_no;
    v_facts := core.failed_run_facts_internal(v_row.run_id);
    v_why := CASE WHEN v_facts IS NULL OR v_facts->>'state' = 'DONE' OR (v_facts->>'work_item_id')::uuid <> v_row.work_item_id THEN 'NOT_FAILED'
      WHEN v_facts->>'state' = 'OPEN' THEN NULL ELSE core.failed_run_blocked_internal(v_facts) END;
    IF v_why IS NOT NULL THEN
      UPDATE core.team_reopen SET state = 'DROPPED', dropped_at = pg_catalog.clock_timestamp(), dropped_reason = v_why
      WHERE run_id = v_row.run_id AND press_no = v_row.press_no;
    ELSIF v_facts->>'state' = 'FAILED' THEN
      v_listed := v_listed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('run_id', v_row.run_id, 'press_no', v_row.press_no,
        'facts', v_facts));
    END IF;
  END LOOP;
  RETURN v_listed;
END
$$;

-- The sweep found room for a waiting press: 0168's re-open, with the same checks as the press, the terminal reason the API judged and
-- its hand-over destination. REOPENED; WAITING (it runs now by another way, or an upload is switching over: asked again on a later
-- pass); DROPPED (why); NOT_WAITING (no such waiting press).
CREATE OR REPLACE FUNCTION core.take_waiting_reopen(p_run_id uuid, p_press_no integer, p_seen_reason text, p_to_release_key text,
  p_to_register_version bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_row core.team_reopen%ROWTYPE;
  v_facts jsonb;
  v_why text;
  v_outcome text;
  v_reopen integer;
BEGIN
  IF p_run_id IS NULL OR p_press_no IS NULL OR p_seen_reason IS NULL OR (p_to_release_key IS NULL) <> (p_to_register_version IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen:' || p_run_id::text, 0));
  SELECT * INTO v_row FROM core.team_reopen AS waiting WHERE waiting.run_id = p_run_id AND waiting.press_no = p_press_no
    AND waiting.state = 'WAITING' FOR UPDATE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_WAITING', 'why', NULL); END IF;
  v_facts := core.failed_run_facts_internal(p_run_id);
  IF v_facts IS NOT NULL AND v_facts->>'state' = 'OPEN' AND (v_facts->>'work_item_id')::uuid = v_row.work_item_id THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'WAITING', 'why', NULL);
  END IF;
  IF v_facts IS NULL OR v_facts->>'state' <> 'FAILED' OR (v_facts->>'work_item_id')::uuid <> v_row.work_item_id THEN
    v_why := 'NOT_FAILED';
  ELSIF v_facts->>'terminal_reason' IS DISTINCT FROM p_seen_reason THEN
    -- Its stop changed since the API judged it: the next pass reads it again.
    RETURN pg_catalog.jsonb_build_object('outcome', 'WAITING', 'why', NULL);
  ELSIF (v_facts->>'failed_continues')::integer < 2 THEN
    -- A team Reopen is only for a debate whose person's two Continues are used, as at the press.
    v_why := 'NOT_CONTINUABLE';
  ELSE
    v_why := core.failed_run_blocked_internal(v_facts);
  END IF;
  IF v_why IS NULL THEN
    v_outcome := core.continue_failed_run((v_facts->>'owner_ref')::uuid, p_run_id, p_to_release_key, p_to_register_version);
    IF v_outcome IN ('NOT_CURRENT', 'VERSION_NOT_PASSED', 'CONTINUING') THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'WAITING', 'why', NULL);
    ELSIF v_outcome = 'NOT_FAILED' THEN v_why := 'NOT_FAILED';
    ELSIF v_outcome <> 'RECORDED' THEN v_why := 'NOT_CONTINUABLE';
    END IF;
  END IF;
  IF v_why IS NOT NULL THEN
    UPDATE core.team_reopen SET state = 'DROPPED', dropped_at = pg_catalog.clock_timestamp(), dropped_reason = v_why
    WHERE run_id = p_run_id AND press_no = p_press_no;
    RETURN pg_catalog.jsonb_build_object('outcome', 'DROPPED', 'why', v_why);
  END IF;
  SELECT pg_catalog.max(reopen.reopen_no) INTO v_reopen FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = v_row.work_item_id;
  UPDATE core.team_reopen SET state = 'REOPENED', reopen_no = v_reopen, reopened_at = pg_catalog.clock_timestamp()
  WHERE run_id = p_run_id AND press_no = p_press_no;
  RETURN pg_catalog.jsonb_build_object('outcome', 'REOPENED', 'why', NULL);
END
$$;

-- The API's own rule found the waiting press's stop is not ours any more (its kind is the API's to read): it is dropped. DROPPED, or
-- NOT_WAITING.
CREATE OR REPLACE FUNCTION core.drop_waiting_reopen(p_run_id uuid, p_press_no integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR p_press_no IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID'; END IF;
  UPDATE core.team_reopen SET state = 'DROPPED', dropped_at = pg_catalog.clock_timestamp(), dropped_reason = 'NOT_OURS'
  WHERE run_id = p_run_id AND press_no = p_press_no AND state = 'WAITING';
  RETURN CASE WHEN FOUND THEN 'DROPPED' ELSE 'NOT_WAITING' END;
END
$$;

-- 9. The person's tick (debateai_billing_runtime, the request login inside the person's own request) ------------------------------
-- The person ticks (p_on) or unticks the email for their own debate or dig whose newest work item is FAILED now. ON (a wish now
-- waits; a tick again keeps it), OFF (none waits), NOT_FAILED (it is not failed now: nothing written), NOT_OWNED (not this person's
-- live private debate). The API offers the tick only where Continue is no longer offered; that rule is its own.
CREATE OR REPLACE FUNCTION identity.wish_finished_mail(p_owner_ref uuid, p_run_id uuid, p_mail_locale text, p_on boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_locale text;
  v_root uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_on IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FINISHED_MAIL_WISH_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) OR identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref
    OR NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = p_run_id) THEN
    RETURN 'NOT_OWNED';
  END IF;
  IF NOT p_on THEN
    DELETE FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = p_owner_ref AND wish.run_id = p_run_id AND wish.outcome IS NULL;
    RETURN 'OFF';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM (SELECT item.state FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1)
      AS newest WHERE newest.state = 'FAILED') THEN
    RETURN 'NOT_FAILED';
  END IF;
  v_locale := CASE WHEN p_mail_locale = ANY (ARRAY['bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr'])
    THEN p_mail_locale ELSE 'en' END;
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[p_run_id]) AS found;
  v_root := COALESCE(v_root, p_run_id);
  -- A settled wish of the same debate (an earlier one, dropped or given up) is asked again from the start.
  DELETE FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = p_owner_ref AND wish.run_id = p_run_id AND wish.outcome IS NOT NULL;
  INSERT INTO identity.finished_mail_wish (owner_ref, run_id, debate_run_id, dig, mail_locale)
  VALUES (p_owner_ref, p_run_id, v_root, v_root <> p_run_id, v_locale)
  ON CONFLICT (owner_ref, run_id) DO NOTHING;
  RETURN 'ON';
END
$$;

-- Whether the person's own debate or dig has a tick waiting; null when the connection is not this owner's.
CREATE OR REPLACE FUNCTION identity.read_finished_mail_wish(p_owner_ref uuid, p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN NULL
    ELSE EXISTS (SELECT 1 FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = p_owner_ref AND wish.run_id = p_run_id
      AND wish.outcome IS NULL) END
$$;

-- 10. The email when it has finished (the API's sweep, the cross-account marker) ---------------------------------------------------
-- Settles first: a wish whose debate is no live private debate of its account any more, or whose account is not active, is DROPPED;
-- a settled wish goes 30 days after it settled. Then claims at most p_limit (1 to 100) wishes whose debate's or dig's newest work item
-- is DONE and whose next try is due, each for 15 minutes. A wish whose debate failed again waits: nothing is sent.
CREATE OR REPLACE FUNCTION identity.claim_finished_mails(p_limit integer)
RETURNS TABLE(wish_id uuid, claim_token uuid, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FINISHED_MAIL_LIMIT_INVALID'; END IF;
  UPDATE identity.finished_mail_wish AS wish SET outcome = 'DROPPED', settled_at = pg_catalog.clock_timestamp()
  WHERE wish.outcome IS NULL AND (wish.claim_expires_at IS NULL OR wish.claim_expires_at <= pg_catalog.clock_timestamp())
    AND identity.web_evidence_run_owner(wish.run_id) IS DISTINCT FROM wish.owner_ref;
  DELETE FROM identity.finished_mail_wish AS wish WHERE wish.outcome IS NOT NULL AND wish.settled_at < pg_catalog.clock_timestamp() - interval '30 days';
  RETURN QUERY WITH picked AS (
    SELECT candidate.wish_id FROM identity.finished_mail_wish AS candidate
    WHERE candidate.outcome IS NULL AND candidate.next_try_at <= pg_catalog.clock_timestamp()
      AND (candidate.claim_expires_at IS NULL OR candidate.claim_expires_at <= pg_catalog.clock_timestamp())
      AND EXISTS (SELECT 1 FROM (SELECT item.state FROM core.work_item AS item WHERE item.run_id = candidate.run_id
          ORDER BY item.created_at_seq DESC LIMIT 1) AS newest WHERE newest.state = 'DONE')
    ORDER BY candidate.next_try_at, candidate.wish_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE identity.finished_mail_wish AS wish SET claim_token = pg_catalog.gen_random_uuid(),
      claim_expires_at = pg_catalog.clock_timestamp() + interval '15 minutes'
    FROM picked WHERE wish.wish_id = picked.wish_id RETURNING wish.wish_id, wish.claim_token, wish.attempts;
END
$$;

-- Under a live claim: the account (only while it is active: its address is then its verified sign-in address), the debate or dig,
-- the debate the link leads to, whether it is a dig, and the mail language. NULL: no live claim, or nobody to send to now.
CREATE OR REPLACE FUNCTION identity.read_finished_mail(p_wish_id uuid, p_claim uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('userId', identity_user.user_id, 'ownerRef', wish.owner_ref, 'runId', wish.run_id,
    'debateRunId', wish.debate_run_id, 'dig', wish.dig, 'mailLocale', wish.mail_locale, 'emailCiphertext', identity_user.email_ciphertext)
  FROM identity.finished_mail_wish AS wish
    JOIN identity."user" AS identity_user ON identity_user.owner_ref = wish.owner_ref AND identity_user.state = 'active'
  WHERE wish.wish_id = p_wish_id AND wish.claim_token = p_claim AND wish.claim_expires_at > pg_catalog.clock_timestamp() AND wish.outcome IS NULL
$$;

-- SENT and DROPPED settle the wish. RETRY counts the try and waits 2^tries minutes (at most 6 hours); the eighth ends it GAVE_UP. How
-- the wish now stands (SENT, RETRY, GAVE_UP or DROPPED), or NULL when the claim was not live.
CREATE OR REPLACE FUNCTION identity.complete_finished_mail(p_wish_id uuid, p_claim uuid, p_outcome text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('SENT','RETRY','DROPPED') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FINISHED_MAIL_OUTCOME_INVALID';
  END IF;
  UPDATE identity.finished_mail_wish AS wish SET claim_token = NULL, claim_expires_at = NULL,
    attempts = least(wish.attempts + 1, 8),
    next_try_at = pg_catalog.clock_timestamp() + least(pg_catalog.make_interval(mins => (2 ^ least(wish.attempts + 1, 8))::integer), interval '6 hours'),
    outcome = CASE WHEN p_outcome = 'SENT' THEN 'SENT' WHEN p_outcome = 'DROPPED' THEN 'DROPPED' WHEN wish.attempts + 1 >= 8 THEN 'GAVE_UP' END,
    settled_at = CASE WHEN p_outcome <> 'RETRY' OR wish.attempts + 1 >= 8 THEN pg_catalog.clock_timestamp() END
  WHERE wish.wish_id = p_wish_id AND wish.claim_token = p_claim AND wish.claim_expires_at > pg_catalog.clock_timestamp() AND wish.outcome IS NULL
  RETURNING COALESCE(wish.outcome, 'RETRY') INTO v_result;
  RETURN v_result;
END
$$;

-- The leased export's account (0128's gate refuses a wrong worker or lease): every tick of the account, oldest first, and an empty
-- list when there is none. Which debate or dig, whether a dig, when it was ticked, and how it ended.
CREATE OR REPLACE FUNCTION identity.read_data_export_finished_mail_wishes(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', wish.run_id, 'dig', wish.dig,
      'requested_at', wish.requested_at, 'outcome', wish.outcome, 'settled_at', wish.settled_at) ORDER BY wish.requested_at, wish.wish_id)
    FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = v_owner_ref), '[]'::jsonb);
END
$$;

-- 11. The support email (the API's sweep, the cross-account marker) -----------------------------------------------------------------
-- Whether a recorded stop is ours: the API's own rule (apps/api/src/run-continue.ts stopIsOurs) word for word, so the email and Continue
-- never disagree. Not ours: no reason; an upload's set-aside, as recorded or as the runner's catch wraps it; a debate never queued
-- (RUN_SETUP_FAILED:…, as recorded); a code on p_not_ours, the API's own lists of the walls and the path lists refused for good
-- (RUN_STOPS_NOT_OURS and RUN_PATH_SET_REFUSALS), read after the runner's prefix. Every other code is ours. Private.
CREATE OR REPLACE FUNCTION core.run_stop_is_ours(p_reason text, p_not_ours text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_reason IS NULL OR pg_catalog.btrim(p_reason, E' \t\n\r') = '' THEN false
    WHEN pg_catalog.starts_with(stripped.code, 'RUN_SET_ASIDE:') OR pg_catalog.starts_with(p_reason, 'RUN_SETUP_FAILED:') THEN false
    ELSE NOT COALESCE(stripped.code = ANY (p_not_ours), false) END
  FROM (SELECT CASE WHEN pg_catalog.starts_with(p_reason, 'RUNNER_EXECUTION_FAILED:') THEN pg_catalog.substr(p_reason, 25)
    ELSE p_reason END AS code) AS stripped
$$;

-- Each failure written in the last 7 days that has no email row gets one: QUEUED, or SKIPPED when it was recorded nowhere, is an
-- upload's set-aside, or is a stop that is not ours (core.run_stop_is_ours, with the API's own lists as p_not_ours). An email still
-- waiting 7 days after it was queued is SKIPPED (TOO_OLD) and never sent. Then the queued emails whose next try is due, and those whose
-- claim lapsed, are claimed for five minutes, the newest failure first, so a new code never waits behind an old burst: each claim counts
-- as a try (at most eight, then FAILED), and at most 20 claims in a UTC day across all of them. Each: the failure's ids, codes and
-- place, its newest work item's state, its debate's facts (the owner left out). Ids and codes only.
CREATE OR REPLACE FUNCTION core.claim_run_failure_mails(p_limit integer, p_not_ours text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_day date := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_room integer;
  v_claimed jsonb := '[]'::jsonb;
  v_row core.run_failure_mail%ROWTYPE;
  v_failure core.run_failure%ROWTYPE;
  v_claim uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_not_ours IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURE_MAIL_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:run-failure-mail', 0));
  INSERT INTO core.run_failure_mail (run_id, failure_no, state, skipped_reason, next_try_at)
  SELECT failure.run_id, failure.failure_no,
    CASE WHEN kind.skip IS NULL THEN 'QUEUED' ELSE 'SKIPPED' END, kind.skip, v_now
  FROM core.run_failure AS failure
    CROSS JOIN LATERAL (SELECT CASE
      WHEN failure.outcome = 'NOT_RECORDED' THEN 'NOT_RECORDED'
      WHEN pg_catalog.starts_with(pg_catalog.regexp_replace(failure.code, '^RUNNER_EXECUTION_FAILED:', ''), 'RUN_SET_ASIDE:') THEN 'SET_ASIDE'
      WHEN NOT core.run_stop_is_ours(failure.code, p_not_ours) THEN 'NOT_OURS' END AS skip) AS kind
  WHERE failure.failed_at >= v_now - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM core.run_failure_mail AS mail WHERE mail.run_id = failure.run_id AND mail.failure_no = failure.failure_no)
  ORDER BY failure.failed_at, failure.run_id, failure.failure_no
  ON CONFLICT DO NOTHING;
  UPDATE core.run_failure_mail SET state = 'SKIPPED', skipped_reason = 'TOO_OLD', claim = NULL, claimed_until = NULL
  WHERE state = 'QUEUED' AND queued_at < v_now - interval '7 days' AND (claimed_until IS NULL OR claimed_until <= v_now);
  UPDATE core.run_failure_mail SET state = 'FAILED', claim = NULL, claimed_until = NULL
  WHERE state = 'QUEUED' AND tries >= 8 AND claimed_until <= v_now;
  v_room := 20 - (SELECT COALESCE(pg_catalog.sum(mail.claims_that_day), 0)::integer FROM core.run_failure_mail AS mail WHERE mail.claim_day = v_day);
  IF v_room <= 0 THEN RETURN v_claimed; END IF;
  FOR v_row IN SELECT mail.* FROM core.run_failure_mail AS mail
      JOIN core.run_failure AS failure ON failure.run_id = mail.run_id AND failure.failure_no = mail.failure_no
    WHERE mail.state = 'QUEUED' AND mail.tries < 8 AND mail.next_try_at <= v_now
      AND (mail.claimed_until IS NULL OR mail.claimed_until <= v_now)
    ORDER BY failure.failed_at DESC, mail.run_id, mail.failure_no DESC LIMIT least(p_limit, v_room) FOR UPDATE OF mail SKIP LOCKED LOOP
    v_claim := pg_catalog.gen_random_uuid();
    UPDATE core.run_failure_mail SET claim = v_claim, claimed_until = v_now + interval '5 minutes', claimed_at = v_now, tries = v_row.tries + 1,
      next_try_at = v_now + interval '5 minutes',
      claims_that_day = CASE WHEN claim_day = v_day THEN least(claims_that_day + 1, 8) ELSE 1 END, claim_day = v_day
    WHERE run_id = v_row.run_id AND failure_no = v_row.failure_no;
    SELECT * INTO v_failure FROM core.run_failure AS failure WHERE failure.run_id = v_row.run_id AND failure.failure_no = v_row.failure_no;
    v_claimed := v_claimed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('run_id', v_row.run_id, 'failure_no', v_row.failure_no,
      'claim', v_claim, 'work_item_id', v_failure.work_item_id, 'failed_at', v_failure.failed_at, 'outcome', v_failure.outcome,
      'code', v_failure.code, 'step', v_failure.step, 'path_ref', v_failure.path_ref, 'call_site_key', v_failure.call_site_key,
      'place', v_failure.place, 'facts', core.failed_run_facts_internal(v_row.run_id) - 'owner_ref'));
  END LOOP;
  RETURN v_claimed;
END
$$;

-- The claimed email went out (SENT); or it did not, and waits 2, 4, 8 … minutes by its tries (at most 6 hours) before the next, FAILED
-- once its eighth try is used, as 0198's report email does, so a short mail outage or the day's outbound limit loses nothing; or the
-- API's rule found it is not to be sent (p_skip: SKIPPED, not ours). RECORDED, or NOT_CLAIMED when the claim is no longer this one.
CREATE OR REPLACE FUNCTION core.complete_run_failure_mail(p_run_id uuid, p_failure_no integer, p_claim uuid, p_sent boolean, p_skip boolean)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_run_id IS NULL OR p_failure_no IS NULL OR p_claim IS NULL OR p_sent IS NULL OR p_skip IS NULL OR (p_sent AND p_skip) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURE_MAIL_INVALID';
  END IF;
  UPDATE core.run_failure_mail SET claim = NULL, claimed_until = NULL,
    state = CASE WHEN p_skip THEN 'SKIPPED' WHEN p_sent THEN 'SENT' WHEN tries >= 8 THEN 'FAILED' ELSE 'QUEUED' END,
    skipped_reason = CASE WHEN p_skip THEN 'NOT_OURS' END,
    sent_at = CASE WHEN p_sent THEN pg_catalog.clock_timestamp() END,
    next_try_at = pg_catalog.clock_timestamp() + least(pg_catalog.make_interval(mins => (2 ^ least(tries, 8))::integer), interval '6 hours')
  WHERE run_id = p_run_id AND failure_no = p_failure_no AND claim = p_claim AND state = 'QUEUED';
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'NOT_CLAIMED' END;
END
$$;

-- 12. Twelve months (the API's sweep, the cross-account marker) ---------------------------------------------------------------------
-- At most p_limit (1 to 1000) failure rows older than 12 months go, oldest first, and their support emails with them (the cascade); 0254's
-- guard as restated above lets exactly those go and refuses any younger one. Then team presses as old (a waiting one is dropped first, as its debate failed
-- more than a year ago). How many rows went.
CREATE OR REPLACE FUNCTION core.retire_run_failures(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_cut timestamptz := pg_catalog.clock_timestamp() - interval '12 months';
  v_failures integer;
  v_presses integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURE_RETIRE_INVALID'; END IF;
  DELETE FROM core.run_failure AS failure USING (SELECT old.run_id, old.failure_no FROM core.run_failure AS old WHERE old.failed_at < v_cut
    ORDER BY old.failed_at, old.run_id, old.failure_no LIMIT p_limit) AS due
  WHERE failure.run_id = due.run_id AND failure.failure_no = due.failure_no;
  GET DIAGNOSTICS v_failures = ROW_COUNT;
  UPDATE core.team_reopen SET state = 'DROPPED', dropped_at = pg_catalog.clock_timestamp(), dropped_reason = 'NOT_FAILED'
  WHERE state = 'WAITING' AND pressed_at < v_cut;
  DELETE FROM core.team_reopen AS press USING (SELECT old.run_id, old.press_no FROM core.team_reopen AS old WHERE old.pressed_at < v_cut
    ORDER BY old.pressed_at, old.run_id, old.press_no LIMIT p_limit) AS due
  WHERE press.run_id = due.run_id AND press.press_no = due.press_no;
  GET DIAGNOSTICS v_presses = ROW_COUNT;
  RETURN v_failures + v_presses;
END
$$;

-- 13. One owner, and what it must be able to do --------------------------------------------------------------------------------
-- The owner of 0254's failure rows (the owner of 0139's deletion, 0115's export owner) takes the three tables and every function here
-- but the three staff doors, so each definer runs as the role that owns the failure rows (and the retire sweep deletes as that owner, which
-- 0254's restated guard lets go only for rows older than 12 months). The step refuses to apply where that owner could not read what the definers read or call what they call (0168's facts and
-- re-open, 0207's roots, 0253's hold, 0171's request check, 0131's and 0132's owner reads, 0128's lease gate), or does not own 0254's
-- table: a server with separate roles fails here, not at the first press.
-- n1: reviewed gives only the three new tables and nineteen new functions the owner of 0254's failure rows and checks what that owner may use; touches no earlier object
DO $failed_tasks_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass;
  FOREACH v_name IN ARRAY ARRAY['core.team_reopen', 'identity.finished_mail_wish', 'core.run_failure_mail'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.guard_team_reopen()', 'core.guard_run_failure_mail()', 'core.failed_run_facts_internal(uuid)',
    'core.failed_tasks_list_internal(integer)', 'core.failed_run_blocked_internal(jsonb)',
    'core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)',
    'core.read_waiting_reopens(integer)', 'core.take_waiting_reopen(uuid,integer,text,text,bigint)', 'core.drop_waiting_reopen(uuid,integer)',
    'identity.wish_finished_mail(uuid,uuid,text,boolean)', 'identity.read_finished_mail_wish(uuid,uuid)', 'identity.claim_finished_mails(integer)',
    'identity.read_finished_mail(uuid,uuid)', 'identity.complete_finished_mail(uuid,uuid,text)',
    'identity.read_data_export_finished_mail_wishes(uuid,uuid)', 'core.claim_run_failure_mails(integer,text[])',
    'core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)', 'core.retire_run_failures(integer)', 'core.run_stop_is_ours(text,text[])'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_function_privilege(v_owner, 'core.read_run_continue(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.continue_failed_run(uuid,uuid,text,bigint)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'ledger.ai_cost_roots(uuid[])', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.failed_debate_passage_hold()', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item_reopen', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_ownership_event', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'serve.private_run_erasure_tombstone', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.account_erasure_request', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_content_attestation_secret', 'SELECT,REFERENCES')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run', 'REFERENCES')
    OR NOT pg_catalog.has_schema_privilege('debateai_runtime', 'core', 'USAGE')
    OR NOT pg_catalog.has_schema_privilege('debateai_billing_runtime', 'core', 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_TASKS_OWNER_UNABLE';
  END IF;
END
$failed_tasks_owner$;

-- 14. Owners and grants -------------------------------------------------------------------------------------------------------
-- The three doors belong to the staff owner, as 0242's do; only the new objects get grants.
ALTER FUNCTION staff.read_failed_tasks(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_failed_run_reopen(jsonb,text,uuid,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON core.team_reopen, identity.finished_mail_wish, core.run_failure_mail
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.guard_team_reopen(), core.guard_run_failure_mail(), core.failed_run_facts_internal(uuid),
  core.failed_tasks_list_internal(integer), core.failed_run_blocked_internal(jsonb),
  core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean),
  core.read_waiting_reopens(integer), core.take_waiting_reopen(uuid,integer,text,text,bigint), core.drop_waiting_reopen(uuid,integer),
  identity.wish_finished_mail(uuid,uuid,text,boolean), identity.read_finished_mail_wish(uuid,uuid), identity.claim_finished_mails(integer),
  identity.read_finished_mail(uuid,uuid), identity.complete_finished_mail(uuid,uuid,text), identity.read_data_export_finished_mail_wishes(uuid,uuid),
  core.claim_run_failure_mails(integer,text[]), core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean), core.retire_run_failures(integer),
  core.run_stop_is_ours(text,text[]), staff.read_failed_tasks(jsonb,text,integer,boolean), staff.read_failed_run_reopen(jsonb,text,uuid,boolean),
  staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The team's three doors, on the API's billing role; their bodies' own functions to the doors' owner.
GRANT EXECUTE ON FUNCTION staff.read_failed_tasks(jsonb,text,integer,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_failed_run_reopen(jsonb,text,uuid,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.failed_tasks_list_internal(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.failed_run_facts_internal(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean) TO debateai_staff_security_owner;
-- The person's tick, on the API's request login inside the person's own request.
GRANT EXECUTE ON FUNCTION identity.wish_finished_mail(uuid,uuid,text,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_finished_mail_wish(uuid,uuid) TO debateai_billing_runtime;
-- The API's sweeps, on its system login outside any request.
GRANT EXECUTE ON FUNCTION core.read_waiting_reopens(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.take_waiting_reopen(uuid,integer,text,text,bigint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.drop_waiting_reopen(uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_finished_mails(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_finished_mail(uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.complete_finished_mail(uuid,uuid,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.claim_run_failure_mails(integer,text[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.retire_run_failures(integer) TO debateai_rls_all_accounts;
-- The account's export, behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION identity.read_data_export_finished_mail_wishes(uuid,uuid) TO debateai_data_export_worker;

-- 15. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------
DO $failed_tasks_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.team_reopen', 'identity.finished_mail_wish', 'core.run_failure_mail'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name))
      OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name))
        IS DISTINCT FROM (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'FAILED_TASKS_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'FAILED_TASKS_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.finished_mail_wish'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.finished_mail_wish'::regclass AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'core.run_failure_mail'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_failure'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.team_reopen'::regclass AND t.tgname = 'guard_team_reopen'
      AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_failure_mail'::regclass AND t.tgname = 'guard_run_failure_mail'
      AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_failure'::regclass AND t.tgname = 'reject_change'
      AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.reject_run_failure_change()'::regprocedure AND NOT p.prosecdef
      AND p.proconfig = '{search_path=pg_catalog}'::text[] AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%interval ''12 months''%'
      AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%RUN_FAILURE_APPEND_ONLY%')
    OR pg_catalog.has_function_privilege('debateai_rls_all_accounts', 'core.run_stop_is_ours(text,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED_TASKS_CONTRACT keys and guards';
  END IF;
  FOREACH v_name IN ARRAY ARRAY[
    'core.guard_team_reopen()', 'core.guard_run_failure_mail()', 'core.failed_run_facts_internal(uuid)', 'core.failed_tasks_list_internal(integer)',
    'core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)',
    'core.read_waiting_reopens(integer)', 'core.take_waiting_reopen(uuid,integer,text,text,bigint)', 'core.drop_waiting_reopen(uuid,integer)',
    'identity.wish_finished_mail(uuid,uuid,text,boolean)', 'identity.read_finished_mail_wish(uuid,uuid)', 'identity.claim_finished_mails(integer)',
    'identity.read_finished_mail(uuid,uuid)', 'identity.complete_finished_mail(uuid,uuid,text)', 'identity.read_data_export_finished_mail_wishes(uuid,uuid)',
    'core.claim_run_failure_mails(integer,text[])', 'core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)', 'core.retire_run_failures(integer)',
    'staff.read_failed_tasks(jsonb,text,integer,boolean)', 'staff.read_failed_run_reopen(jsonb,text,uuid,boolean)',
    'staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'FAILED_TASKS_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the API's role the doors and the tick, the marker the sweeps, the export worker
    -- its reader; the guards, the facts, the list, the press's body and the blocked rule are the other functions' own.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'staff.read_failed_tasks(jsonb,text,integer,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_failed_run_reopen(jsonb,text,uuid,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'identity.wish_finished_mail(uuid,uuid,text,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'identity.read_finished_mail_wish(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'core.read_waiting_reopens(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.take_waiting_reopen(uuid,integer,text,text,bigint)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.drop_waiting_reopen(uuid,integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.claim_finished_mails(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_finished_mail(uuid,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.complete_finished_mail(uuid,uuid,text)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.claim_run_failure_mails(integer,text[])' THEN 'debateai_rls_all_accounts'
          WHEN 'core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.retire_run_failures(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_data_export_finished_mail_wishes(uuid,uuid)' THEN 'debateai_data_export_worker'
          ELSE '' END) THEN
        RAISE EXCEPTION 'FAILED_TASKS_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'core.failed_tasks_list_internal(integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'core.failed_run_facts_internal(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner',
      'core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED_TASKS_CONTRACT door bodies';
  END IF;
END
$failed_tasks_contract$;
