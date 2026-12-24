-- 0283 · A debate or dig that waits for AIs (migrations/lineage/README.md "A debate or dig that waits for AIs (0283)").
--
-- Plain words. Ana presses Start while only one company's AIs answer. Until this step she was told to try again later. From this step her
-- debate is made and waits in line, and it starts on its own when the AIs of two companies answer again. The waiting line already keeps why
-- a run waits (0083's core.run_wait_reason), but each reason it knows holds something else back: a run that waits for the site holds back
-- everybody's new debates, and that reason's list is closed. A run that waits for AIs holds back nobody. So the line keeps the person's own
-- reason for it, which holds back nobody while its next look is ahead, and this step keeps the true one beside it:
--   core.run_ais_wait          one row each time a waiting run begins to wait for AIs, or is found to wait for them no more. Never changed.
--                                BUSY         too few companies' AIs could be reached, or their gates had no room left for it.
--                                ONE_COMPANY  one company's AIs could be reached, and the person chose to wait for the others.
--                                REACHED      enough answer again: from here the run waits for whatever 0083's reason says (the person's month,
--                                             the site), or starts.
--   core.record_run_ais_wait   the one writer, for the waiting line on the API's system login: nothing for a run that waits no more, and
--                              nothing when the newest row says the same.
--   core.run_waits_for_ais     what a waiting run waits for now: BUSY, ONE_COMPANY, or nothing (it does not wait for AIs, or is not the
--                              caller's to read).
--   core.count_ais_wait        how many debates and digs wait for AIs at a moment, of how many people, and for how long the oldest does: from
--                              the moment it began to wait for AIs, not from when it entered the line (its month may have been full before).
-- Codes, counts and moments only: nothing a person or a model wrote. A row leaves only with its run's own place in line, which is never deleted.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new table and three new functions, which the release before never reads or calls; no earlier table, column, index,
--                   trigger, function, view or grant changes. To that release such a run is an ordinary one that waits for its own person
--                   (0083's PERSON with its next look), which it starts, or re-admits, at that look.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: IF NOT EXISTS, CREATE OR REPLACE of names no earlier migration defines, DROP TRIGGER IF EXISTS.

-- 1. The rows ------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_ais_wait (
  mark_no bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT run_ais_wait_pkey PRIMARY KEY,
  run_id uuid NOT NULL CONSTRAINT run_ais_wait_run REFERENCES core.run_wait(run_id),
  waits_for text NOT NULL CONSTRAINT run_ais_wait_waits_for CHECK (waits_for IN ('BUSY','ONE_COMPANY','REACHED')),
  -- The moment the line looked at, by the API's clock; and when the row was written.
  evaluated_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_ais_wait_newest ON core.run_ais_wait (run_id, mark_no DESC);
SELECT core.install_truncate_guard('core.run_ais_wait');
DROP TRIGGER IF EXISTS reject_mutation ON core.run_ais_wait;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON core.run_ais_wait
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The writer ----------------------------------------------------------------------------------------------------------------------
-- TRUE: a row was written. FALSE: the run waits no more (0083's view reads each reason why), the newest row says the same, or REACHED for a run
-- that never waited for AIs. The run's own row in line is locked first, as 0279's start locks it, so a run that starts at the same moment is
-- found started, and two writers give one run its rows in order.
CREATE OR REPLACE FUNCTION core.record_run_ais_wait(p_run_id uuid, p_waits_for text, p_evaluated_at timestamptz) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_newest text;
BEGIN
  IF p_run_id IS NULL OR p_waits_for IS NULL OR p_waits_for NOT IN ('BUSY','ONE_COMPANY','REACHED')
    OR p_evaluated_at IS NULL OR NOT pg_catalog.isfinite(p_evaluated_at) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_AIS_WAIT_INVALID';
  END IF;
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM core.run_waiting_v AS line WHERE line.run_id = p_run_id) THEN RETURN false; END IF;
  SELECT mark.waits_for INTO v_newest FROM core.run_ais_wait AS mark WHERE mark.run_id = p_run_id ORDER BY mark.mark_no DESC LIMIT 1;
  IF COALESCE(v_newest, 'REACHED') = p_waits_for THEN RETURN false; END IF;
  INSERT INTO core.run_ais_wait (run_id, waits_for, evaluated_at) VALUES (p_run_id, p_waits_for, p_evaluated_at);
  RETURN true;
END;
$$;

-- 3. What a run waits for ------------------------------------------------------------------------------------------------------------
-- The newest row, or NULL when it says REACHED or there is none. Whether the run still waits is 0083's view's to say; a caller asks it of a
-- waiting run. Inside a request, only of the caller's own run.
CREATE OR REPLACE FUNCTION core.run_waits_for_ais(p_run_id uuid) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE WHEN newest.waits_for = 'REACHED' THEN NULL ELSE newest.waits_for END
  FROM (SELECT mark.waits_for FROM core.run_ais_wait AS mark WHERE mark.run_id = p_run_id ORDER BY mark.mark_no DESC LIMIT 1) AS newest
  WHERE identity.request_owner_matches((SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id
    ORDER BY event.at_seq DESC LIMIT 1))
$$;

-- 4. How many wait -------------------------------------------------------------------------------------------------------------------
-- Always one row; oldest_seconds is NULL when nobody waits for AIs. A run that began after p_at is not counted.
CREATE OR REPLACE FUNCTION core.count_ais_wait(p_at timestamptz)
RETURNS TABLE (debates integer, digs integer, people integer, oldest_seconds integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT pg_catalog.count(*) FILTER (WHERE NOT counted.dig)::integer, pg_catalog.count(*) FILTER (WHERE counted.dig)::integer,
    pg_catalog.count(DISTINCT counted.person)::integer,
    pg_catalog.floor(EXTRACT(epoch FROM p_at - pg_catalog.min(counted.since)))::integer
  FROM (
    SELECT COALESCE(identity.run_is_dig(line.run_id), false) AS dig, COALESCE(line.owner_ref::text, line.legacy_asker_id) AS person,
      (SELECT pg_catalog.min(began.evaluated_at) FROM core.run_ais_wait AS began WHERE began.run_id = line.run_id
        AND began.mark_no > COALESCE((SELECT pg_catalog.max(ended.mark_no) FROM core.run_ais_wait AS ended
          WHERE ended.run_id = line.run_id AND ended.waits_for = 'REACHED'), 0)) AS since
    FROM core.run_waiting_v AS line
    WHERE EXISTS (SELECT 1 FROM core.run_ais_wait AS any_mark WHERE any_mark.run_id = line.run_id)
  ) AS counted
  WHERE counted.since <= p_at
$$;

-- 5. Grants --------------------------------------------------------------------------------------------------------------------------
-- The table is nobody's: the functions, which keep the migration's owner, are its only doors. The writer and the count are the system login's
-- alone (0130's cross-account marker); the read is the API's, and answers a request only about its own person's run.
REVOKE ALL ON core.run_ais_wait
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_waits_for_ais(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.count_ais_wait(timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.run_waits_for_ais(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.count_ais_wait(timestamptz) TO debateai_rls_all_accounts;

-- 6. What this step promises, checked when it applies: definers with a pinned path, whose owner may read the line and write the rows; no role
-- reads or writes the table itself; the writer and the count for the marker alone, the read for the API's login alone.
DO $waiting_for_ais$
DECLARE
  v_name text;
  v_role text;
  v_owner oid;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.record_run_ais_wait(uuid,text,timestamptz)', 'core.run_waits_for_ais(uuid)', 'core.count_ais_wait(timestamptz)'] LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_ais_wait', 'SELECT,INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait', 'UPDATE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_waiting_v', 'SELECT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.run_is_dig(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0283_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE')
        <> (v_role = CASE WHEN v_name = 'core.run_waits_for_ais(uuid)' THEN 'debateai_billing_runtime' ELSE 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0283_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'core.run_ais_wait', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0283_DRIFT';
    END IF;
  END LOOP;
END
$waiting_for_ais$;
