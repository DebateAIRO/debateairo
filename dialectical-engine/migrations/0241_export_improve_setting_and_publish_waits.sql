-- 0241 · The person's export holds their "Help us improve" setting and their publish waits (migrations/lineage/README.md
-- "The export's improve setting and publish waits (0241)").
--
-- Plain words. The person's data export reads only through `identity.read_data_export_*` functions granted to the export worker
-- (packages/db/src/data-export.ts). Two things of the person's own were in no reader:
--   - the "Help us improve" switch of Settings (0235's identity.improve_setting: no row means on, a row is kept once it was turned
--     off). The export now holds what the database knows of it: the person's choice (on or off) and since when it is off, read
--     through 0235's own identity.improve_setting_state_internal, the function Settings reads, so the two can never disagree; when
--     they last changed it (only when a row exists); and whether it applies to a debate of theirs now (one whose AI work is not
--     public now, by 0235's identity.ai_work_public_run_internal, the rule that state reads). Not whether Settings draws the
--     switch: that also depends on the person's plan and on whether the server offers the reading, which the database does not
--     know. Nothing of identity.ai_work_opening, the team's private record of each opening: the person is shown no count and no
--     record.
--   - each time the person pressed Publish and the site waited for the checks (0237's identity.publish_wait), listed by the account
--     that pressed: which debate, when they pressed, how it stands (WAITING, or how it ended), when it ended, and for a refusal the
--     publication check's statement of reasons (codes and part names only). Never the session or key ids, the answer id, the
--     digest of the copy pressed on, the tries, when the next try may start, or whether the page showed the ending yet.
--   identity.read_data_export_improve_setting(export, worker)   a list of one row: {applies_to_a_debate_now, state, turned_off_at,
--                                                               changed_at}.
--   identity.read_data_export_publish_waits(export, worker)     [{run_id, asked_at, state, ended_at, refusal}], oldest press first.
-- Both behind 0128's lease gate (identity.data_export_lease_user): only for the account of an export the calling worker holds the
-- live lease of, else DATA_EXPORT_LEASE_INVALID. Each is owned by the owner of the table it reads (0235's identity owner and 0115's
-- export owner), and EXECUTE is the export worker's alone. Both tables' rows already leave with the account (ON DELETE CASCADE
-- from identity."user"), and an erased debate's wait leaves in the erasure's own transaction (0237): nothing is added there.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, column, index, earlier
--                   function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The "Help us improve" setting -----------------------------------------------------------------------------------------
-- A list of one row, as 0200's switch is read for the export (a list, so a section with no row reads the same way): 0235's state
-- of the account (`state`, `offSince`) under the export's names; when the account last changed it (`changed_at`, null when it was
-- never changed: no row, on); and `applies_to_a_debate_now`, whether the account owns a debate whose AI work is not public now,
-- asked as 0235's state asks it. `turned_off_at` is null while it is on.
CREATE OR REPLACE FUNCTION identity.read_data_export_improve_setting(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_state jsonb;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  v_state := identity.improve_setting_state_internal(v_user);
  RETURN pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'applies_to_a_debate_now', EXISTS (SELECT 1 FROM identity."user" AS account
      JOIN core.run_ownership_event AS event ON event.owner_ref = account.owner_ref
      WHERE account.user_id = v_user AND NOT identity.ai_work_public_run_internal(event.run_id)),
    'state', v_state->'state', 'turned_off_at', v_state->'offSince',
    'changed_at', (SELECT pg_catalog.to_jsonb(setting.changed_at) FROM identity.improve_setting AS setting WHERE setting.user_id = v_user)));
END
$$;

-- 2. The publish waits ----------------------------------------------------------------------------------------------------
-- Every wait the account pressed (the latest one per debate, as 0237 keeps them), oldest press first, by the account that pressed
-- and whether or not the debate is still its: the debate, when the person pressed, WAITING or how it ended, when it ended, and the
-- refusal's statement of reasons for REFUSED (null otherwise). The person's own press, and codes only.
CREATE OR REPLACE FUNCTION identity.read_data_export_publish_waits(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', wait.run_id, 'asked_at', wait.asked_at,
      'state', COALESCE(wait.outcome, 'WAITING'), 'ended_at', wait.ended_at, 'refusal', wait.refusal)
      ORDER BY wait.asked_at, wait.run_id)
    FROM identity.publish_wait AS wait WHERE wait.owner_ref = v_owner_ref), '[]'::jsonb);
END
$$;

-- 3. Owners, then the grants -----------------------------------------------------------------------------------------------
-- Each reader takes the owner of the table it reads: the setting's is 0235's identity owner (who owns
-- identity.improve_setting_state_internal), the waits' is 0115's export owner (who owns identity.read_data_export_snapshot and
-- 0237's table). The step refuses to apply where that owner could not call the lease gate or read what its reader reads.
-- n1: reviewed gives only the two new functions the owners of the tables they read and checks what those owners may read and call; touches no earlier object
DO $export_improve_waits_owner$
DECLARE
  v_setting_owner name;
  v_wait_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_setting_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.improve_setting_state_internal(uuid)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_wait_owner FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.publish_wait'::regclass;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_data_export_improve_setting(uuid,uuid) OWNER TO %I', v_setting_owner);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_data_export_publish_waits(uuid,uuid) OWNER TO %I', v_wait_owner);
  IF NOT pg_catalog.has_function_privilege(v_setting_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_setting_owner, 'identity.improve_setting_state_internal(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_setting_owner, 'identity.ai_work_public_run_internal(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_setting_owner, 'identity.improve_setting', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_setting_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_setting_owner, 'core.run_ownership_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_wait_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_wait_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_wait_owner, 'identity.publish_wait', 'SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='EXPORT_IMPROVE_WAITS_OWNER_UNABLE';
  END IF;
END
$export_improve_waits_owner$;

REVOKE ALL ON FUNCTION identity.read_data_export_improve_setting(uuid,uuid), identity.read_data_export_publish_waits(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
-- The account's export, behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION identity.read_data_export_improve_setting(uuid,uuid) TO debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.read_data_export_publish_waits(uuid,uuid) TO debateai_data_export_worker;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------
DO $export_improve_waits_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.read_data_export_improve_setting(uuid,uuid)', 'identity.read_data_export_publish_waits(uuid,uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.provolatile = 's' AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'EXPORT_IMPROVE_WAITS_0241_CONTRACT definer %', v_name;
    END IF;
    -- The export worker's alone of the seven roles and the staff owner.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = 'debateai_data_export_worker') THEN
        RAISE EXCEPTION 'EXPORT_IMPROVE_WAITS_0241_CONTRACT privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'identity.read_data_export_improve_setting(uuid,uuid)'::regprocedure)
      IS DISTINCT FROM (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'identity.improve_setting_state_internal(uuid)'::regprocedure)
    OR (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'identity.read_data_export_publish_waits(uuid,uuid)'::regprocedure)
      IS DISTINCT FROM (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.publish_wait'::regclass) THEN
    RAISE EXCEPTION 'EXPORT_IMPROVE_WAITS_0241_CONTRACT owner';
  END IF;
  -- The worker reads no table itself: not the team's record of openings, nor the two tables these readers read.
  IF pg_catalog.has_table_privilege('debateai_data_export_worker', 'identity.ai_work_opening', 'SELECT')
    OR pg_catalog.has_table_privilege('debateai_data_export_worker', 'identity.improve_setting', 'SELECT')
    OR pg_catalog.has_table_privilege('debateai_data_export_worker', 'identity.publish_wait', 'SELECT') THEN
    RAISE EXCEPTION 'EXPORT_IMPROVE_WAITS_0241_CONTRACT worker table';
  END IF;
  -- Both tables' rows leave with the account.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.improve_setting'::regclass AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.publish_wait'::regclass AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'EXPORT_IMPROVE_WAITS_0241_CONTRACT cascade';
  END IF;
END
$export_improve_waits_contract$;
