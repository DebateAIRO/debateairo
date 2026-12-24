-- 0285 · A person takes back a debate or a dig that waits (migrations/lineage/README.md "A person takes back a debate or a dig that waits
-- (0285)").
--
-- Plain words. Ana's month is spent, so the debate she started waits in line. She presses Cancel: the debate never starts, nothing is taken
-- for it, and her question is back under "Not started yet" with its answers and its paths. A dig she took back frees its card. When the
-- debate had started a moment before she pressed, she is told that instead, and it goes on.
--   identity.cancel_waiting_run          the person's Cancel: the waiting run is closed with their own code, or nothing is written.
--   identity.waiting_question            which kept question (0162) a waiting run was started from. While the run waits the question stays
--                                        kept, so it always has its place among the account's twenty when it comes back.
--   identity.hold_waiting_question       writes that row, when an ask is taken into the line.
--   identity.waiting_question_state      where the question of one waiting run stands. No role may call it.
--   identity.read_waiting_questions      the person's own: which of their kept questions are away, waiting or started.
--   identity.read_started_questions      the kept questions whose debate has started since, for the API's pass that removes them.
-- Ids, codes and times only: nothing a person or a model wrote.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new table and five new functions, which the release before never names; no earlier table, column, index, trigger,
--                   function or grant changes. The one row it writes in an earlier table is a FAILED first job (core.work_item) with a
--                   RUN_SETUP_FAILED code, the shape the API of every release writes and reads: such a run has left core.run_waiting_v
--                   (0083, 0123), so no release starts it or admits it again.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT the new table.
--
-- Replay-safe in the repository's form: CREATE TABLE and INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, and core.install_truncate_guard (idempotent, 0056).

-- 1. The kept question of a waiting run ------------------------------------------------------------------------------------------------
-- A question taken back and started again waits a second time, under another run: the newest row is the one that counts. The rows leave with
-- the kept question (its Delete, or its removal once the debate has started) and with the account.
CREATE TABLE IF NOT EXISTS identity.waiting_question (
  run_id uuid PRIMARY KEY REFERENCES core.run(run_id),
  saved_question_id uuid NOT NULL REFERENCES identity.saved_question(saved_question_id) ON DELETE CASCADE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  hold_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  held_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS waiting_question_newest ON identity.waiting_question (saved_question_id, hold_no DESC);
CREATE INDEX IF NOT EXISTS waiting_question_owner ON identity.waiting_question (owner_ref);
SELECT core.install_truncate_guard('identity.waiting_question');

-- WAITING: the run waits still, so the question is not among the ones not started. RETURNED: the run was taken back by its person, or closed
-- before it ever started, so the question is theirs to start again. STARTED: the run started (on its own row or, 0123, as the run that took
-- its place), or its person deleted the debate while it waited; the kept question has served.
CREATE OR REPLACE FUNCTION identity.waiting_question_state(p_run_id uuid) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM core.run_supersession AS edge WHERE edge.old_run_id = p_run_id) THEN 'STARTED'
    WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = p_run_id AND item.state = 'FAILED'
      AND item.terminal_reason = 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON') THEN 'RETURNED'
    WHEN core.run_uses_content_encryption(p_run_id) AND NOT core.run_private_content_is_live(p_run_id) THEN 'STARTED'
    WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = p_run_id AND item.state = 'FAILED') THEN 'RETURNED'
    ELSE 'WAITING' END
$$;

-- HELD (also when it was held before), or GONE: the question is no longer kept, or the run is not the person's, or never waited. The account
-- is the one the API passes from the sign-in, and inside a request it must be the request's own (0171).
CREATE OR REPLACE FUNCTION identity.hold_waiting_question(p_owner uuid, p_saved_question_id uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_owner IS NULL OR p_saved_question_id IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner) THEN RETURN 'GONE'; END IF;
  PERFORM 1 FROM identity.saved_question AS question WHERE question.saved_question_id = p_saved_question_id AND question.owner_ref = p_owner
  FOR KEY SHARE;
  IF NOT FOUND
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner
    OR NOT EXISTS (SELECT 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id) THEN
    RETURN 'GONE';
  END IF;
  INSERT INTO identity.waiting_question (run_id, saved_question_id, owner_ref) VALUES (p_run_id, p_saved_question_id, p_owner)
  ON CONFLICT (run_id) DO NOTHING;
  RETURN 'HELD';
END;
$$;

-- The person's kept questions that are away: a JSON array of ids, those whose newest run waits or has started.
CREATE OR REPLACE FUNCTION identity.read_waiting_questions(p_owner uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(jsonb_agg(newest.saved_question_id ORDER BY newest.saved_question_id), '[]'::jsonb)
  FROM (SELECT DISTINCT ON (held.saved_question_id) held.saved_question_id, held.run_id FROM identity.waiting_question AS held
    WHERE held.owner_ref = p_owner AND identity.request_owner_matches(p_owner) ORDER BY held.saved_question_id, held.hold_no DESC) AS newest
  WHERE identity.waiting_question_state(newest.run_id) <> 'RETURNED'
$$;

-- For the API's own pass, outside any request: [{owner_ref, saved_question_id}] of the kept questions whose newest run has started, oldest
-- first, at most p_limit (1 to 100). Only active accounts': a question is removed with its key, which takes the account's person.
CREATE OR REPLACE FUNCTION identity.read_started_questions(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WAITING_QUESTION_LIMIT_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('owner_ref', due.owner_ref, 'saved_question_id', due.saved_question_id) ORDER BY due.hold_no)
    FROM (SELECT newest.owner_ref, newest.saved_question_id, newest.hold_no
      FROM (SELECT DISTINCT ON (held.saved_question_id) held.saved_question_id, held.run_id, held.owner_ref, held.hold_no
        FROM identity.waiting_question AS held ORDER BY held.saved_question_id, held.hold_no DESC) AS newest
      JOIN identity."user" AS account ON account.owner_ref = newest.owner_ref AND account.state = 'active'
      WHERE identity.waiting_question_state(newest.run_id) = 'STARTED'
      ORDER BY newest.hold_no LIMIT p_limit) AS due), '[]'::jsonb);
END;
$$;

-- 2. The person's Cancel ---------------------------------------------------------------------------------------------------------------
-- {outcome, question_kept}. CANCELLED: the run never starts (also when it was taken back before: a second press says the same). STARTED: the
-- start came first, or the run never waited; nothing is written. CLOSED: it was closed for another reason before it started; nothing is
-- written, so what we gave back for it stays given back. NOT_FOUND: no such run of this person. question_kept: the question the run was
-- started from is back among the ones not started.
--
-- A cancel and a start never both happen. Every start of a waiting run is decided, in this release and in the one before, under one lock
-- per person (packages/budget withSpendDecisionLock, the same key as here) and asks inside it whether the run still waits. So a cancel
-- waits for a start under way and then reads it, and a start that waited for the cancel finds the run gone from the line. The run's own row
-- in line is locked as well, the row 0279's start and 0123's re-admission lock.
CREATE OR REPLACE FUNCTION identity.cancel_waiting_run(p_owner uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_waited boolean;
  v_reason text;
  v_outcome text;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner)
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'question_kept', false);
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debateai.cost_envelope.person:' || p_owner::text, 0));
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  v_waited := FOUND;
  -- Deleted by its person while it waited: there is no such debate any more.
  IF core.run_uses_content_encryption(p_run_id) AND NOT core.run_private_content_is_live(p_run_id) THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'question_kept', false);
  END IF;
  SELECT item.terminal_reason INTO v_reason FROM core.work_item AS item WHERE item.run_id = p_run_id AND item.state = 'FAILED'
  ORDER BY item.created_at_seq DESC LIMIT 1;
  IF v_reason = 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON' THEN
    v_outcome := 'CANCELLED';
  ELSIF NOT v_waited OR EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM core.run_supersession AS edge WHERE edge.old_run_id = p_run_id) THEN
    v_outcome := 'STARTED';
  ELSIF v_reason IS NOT NULL THEN
    v_outcome := 'CLOSED';
  ELSE
    -- Our own closing (the plan changed, a choice or the dig's place went) takes no lock of the person's: when it wrote the first job since
    -- the read above, that closing stands and is what is answered.
    INSERT INTO core.work_item (run_id, battery_row_id, node_set, command_key, state, terminal_reason, created_at_seq, failed_at)
    VALUES (p_run_id, 'Q1', '[]'::jsonb, 'S00:' || p_run_id::text || ':Q1', 'FAILED', 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON',
      ledger.allocate_sequence(), pg_catalog.clock_timestamp())
    ON CONFLICT (command_key) DO NOTHING;
    v_outcome := CASE WHEN FOUND THEN 'CANCELLED' WHEN EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = p_run_id
      AND item.state = 'FAILED') THEN 'CLOSED' ELSE 'STARTED' END;
  END IF;
  RETURN jsonb_build_object('outcome', v_outcome, 'question_kept', v_outcome = 'CANCELLED' AND EXISTS (
    SELECT 1 FROM identity.waiting_question AS held WHERE held.run_id = p_run_id
      AND NOT EXISTS (SELECT 1 FROM identity.waiting_question AS later
        WHERE later.saved_question_id = held.saved_question_id AND later.hold_no > held.hold_no)));
END;
$$;

-- 3. Grants --------------------------------------------------------------------------------------------------------------------------
-- The table and the functions keep the migration's owner, as 0165's Continue does. The API's login runs what a person asks for; the pass over
-- every account's started questions is the cross-account marker's alone, which no request holds.
REVOKE ALL ON identity.waiting_question
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.waiting_question_state(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.hold_waiting_question(uuid,uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_waiting_questions(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_started_questions(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.cancel_waiting_run(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.hold_waiting_question(uuid,uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_waiting_questions(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.cancel_waiting_run(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_started_questions(integer) TO debateai_rls_all_accounts;

-- 4. What this step promises, checked when it applies: definers with a pinned path, whose owner may read and write what they name; the table
-- is nobody's to touch, and each function only the login's named above.
DO $waiting_run_cancel$
DECLARE
  v_table regclass := pg_catalog.to_regclass('identity.waiting_question');
  v_item record;
  v_role text;
  v_owner oid;
BEGIN
  IF v_table IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR (SELECT count(*) FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f' AND k.confdeltype = 'c'
      AND k.confrelid IN ('identity.saved_question'::regclass, 'identity."user"'::regclass)) <> 2 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_CANCEL_0285_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_CANCEL_0285_DRIFT';
    END IF;
  END LOOP;
  FOR v_item IN SELECT * FROM (VALUES
      ('identity.waiting_question_state(uuid)', NULL),
      ('identity.hold_waiting_question(uuid,uuid,uuid)', 'debateai_billing_runtime'),
      ('identity.read_waiting_questions(uuid)', 'debateai_billing_runtime'),
      ('identity.read_started_questions(integer)', 'debateai_rls_all_accounts'),
      ('identity.cancel_waiting_run(uuid,uuid)', 'debateai_billing_runtime')) AS promised (name, caller) LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_item.name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.saved_question', 'SELECT,UPDATE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait', 'SELECT,UPDATE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait_start', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_supersession', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_ownership_event', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT,INSERT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'ledger.allocate_sequence()', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_CANCEL_0285_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_item.name, 'EXECUTE') <> COALESCE(v_role = v_item.caller, false) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_CANCEL_0285_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END
$waiting_run_cancel$;
