-- 0209 · The Owner re-opens a halted spending gate from the Team page (migrations/lineage/README.md "A gate re-opened from the Team page (0209)").
--
-- Plain words. Each spending gate is a small service on the server that caps what one AI vendor (or the web search) may be
-- paid; when something goes wrong it halts and lets nothing more through until root opens it again. For a few halts where no
-- money is in doubt the gate now lets the website open it again, and the Owner's "Gates" tab has a button for it. The button
-- needs the Owner's fresh touch of the staff key, and every press is written to the staff audit trail BEFORE the gate is
-- asked, so a re-open the gate then makes is never one the audit missed. This step adds the database's part of that, two
-- functions and no table:
--   staff.gate_reopen_body     the body a proof for a re-open binds, the same canonical JSON the API digests
--                              (apps/api/src/staff/gates.ts): the action TEAM_GRANT, the intent GATE_REOPEN, the Owner's own
--                              account as the target, the gate, the time and reason of the halt the page showed, and the
--                              operation. A proof for one gate or one halt never opens another.
--   staff.record_gate_reopen   the one door: the Owner alone (TEAM_GRANT and the active owner designation), with the team tools
--                              unlocked (the independent alert is required), consumes the proof once and writes the audit row:
--                              the existing event of a change made under TEAM_GRANT (GRANT), the reason SECURITY_RESPONSE and
--                              the reference "gate-reopen:<gate>", as 0188's decisions and 0196's retries are, so the list of
--                              staff audit events stays the one the release before knows. It never touches the gate: the API
--                              asks the gate only after this transaction committed. Nothing is replayed: the same operation, or
--                              the same proof, a second time is refused, so every press needs a new touch.
-- The gate keeps its own record of what it did; the database records that the Owner asked, when, and for which gate.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, column, earlier function
--                   or grant of an earlier object changes, so the release before keeps working on this database.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The body a proof binds ---------------------------------------------------------------------------------------------------
-- p_command is {gate, haltedAt, reason, operationId}; the target is the Owner's own account, given by the door from the context.
CREATE OR REPLACE FUNCTION staff.gate_reopen_body(p_command jsonb, p_target uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 RETURN register.canonical_json_text(json_build_object('action','TEAM_GRANT','intent','GATE_REOPEN','target_id',p_target::text,
  'gate',p_command->>'gate','halted_at',p_command->>'haltedAt','reason',p_command->>'reason','expected_revision',0,
  'operation_id',p_command->>'operationId')::text);
END $$;

-- 2. The one door -------------------------------------------------------------------------------------------------------------
-- On the API's billing role, as 0188's door. p_alert is the independent alert; NULL (the team tools locked) refuses.
CREATE OR REPLACE FUNCTION staff.record_gate_reopen(p_context jsonb, p_proof uuid, p_binding jsonb, p_command jsonb, p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_staff uuid:=(p_context->>'staffId')::uuid; v_user uuid:=(p_context->>'userId')::uuid; v_operation uuid; v_request jsonb;
BEGIN
 IF core.jsonb_has_exact_keys(p_command,ARRAY['gate','haltedAt','reason','operationId']) IS DISTINCT FROM true
  OR jsonb_typeof(p_command->'gate') IS DISTINCT FROM 'string' OR (p_command->>'gate') NOT IN('deepinfra','anthropic','perplexity','bedrock','nanogpt')
  OR jsonb_typeof(p_command->'haltedAt') IS DISTINCT FROM 'string' OR length(p_command->>'haltedAt')>40
  OR (p_command->>'haltedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})$'
  OR jsonb_typeof(p_command->'reason') IS DISTINCT FROM 'string' OR (p_command->>'reason') !~ '^[a-z][a-z0-9_]{0,63}$'
  OR jsonb_typeof(p_command->'operationId') IS DISTINCT FROM 'string'
  OR (p_command->>'operationId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'GATE_REOPEN_COMMAND_INVALID';
 END IF;
 v_operation:=(p_command->>'operationId')::uuid;
 -- The Owner's account held still while the proof is checked and used.
 PERFORM identity.lock_security_subjects(ARRAY[v_user]);
 -- TEAM_GRANT is the Owner's alone (0142's staff.authorize_action asks the active owner designation); asked here too.
 IF staff.authorize_action(p_context,'TEAM_GRANT') IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM staff.owner_designation WHERE staff_id=v_staff AND active) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_AUTHORITY_INVALID';
 END IF;
 -- A re-open lets money be spent again, so it waits for the team tools, as every other Team page change does.
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 IF p_binding->>'action' IS DISTINCT FROM 'TEAM_GRANT' OR p_binding->>'targetId' IS DISTINCT FROM v_user::text
  OR p_binding->>'operationId' IS DISTINCT FROM v_operation::text OR p_binding->'expectedRevision' IS DISTINCT FROM '0'::jsonb
  OR p_binding->>'bodySha256' IS DISTINCT FROM encode(sha256(convert_to(staff.gate_reopen_body(p_command,v_user),'UTF8')),'hex') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_PROOF_INVALID';
 END IF;
 -- Used once: a second press, or the same proof again, needs a new touch of the key.
 PERFORM staff.consume_action(p_context,p_proof,p_binding,'TEAM_GRANT','TEAM_GRANT',v_user,v_operation);
 v_request:=jsonb_build_array(v_staff,p_binding,p_command);
 -- The existing event of a change made under TEAM_GRANT; its reference says which gate the Owner asked to re-open.
 RETURN staff.record_mutation(v_operation,'GRANT',v_staff,v_staff,
  jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','gate-reopen:'||(p_command->>'gate')),v_user,p_alert,v_request);
END $$;

-- 3. Owners and the exact grants ----------------------------------------------------------------------------------------------
-- Both are the staff owner's, as 0188's door and body are; the door is the API's billing role's alone.
ALTER FUNCTION staff.gate_reopen_body(jsonb,uuid) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION staff.gate_reopen_body(jsonb,uuid), staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------
DO $gate_reopen_contract$
DECLARE
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure('staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)')
      AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
      AND pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner') THEN
    RAISE EXCEPTION 'GATE_REOPEN_0209_CONTRACT door';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure('staff.gate_reopen_body(jsonb,uuid)')
      AND NOT p.prosecdef AND p.provolatile = 'i' AND pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner') THEN
    RAISE EXCEPTION 'GATE_REOPEN_0209_CONTRACT body';
  END IF;
  -- The door is the API's billing role's alone; the body is no login's.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime')
      OR pg_catalog.has_function_privilege(v_role, 'staff.gate_reopen_body(jsonb,uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'GATE_REOPEN_0209_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
END
$gate_reopen_contract$;
