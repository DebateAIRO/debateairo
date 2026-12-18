-- 0273 · A gate re-opened from the Team page, OpenAI's too (migrations/lineage/README.md "A gate re-opened from the Team page, OpenAI's
-- too (0273)").
--
-- Plain words. The site gains one more spending gate, `openai`, which caps what OpenAI's own service may be paid, as the other gates cap
-- theirs. 0209's door, through which the Owner re-opens a halted gate from the Team page, checks the gate's name against a fixed list,
-- and that list knew only the gates of its day. This step adds `openai` to it and changes nothing else:
--
--   staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)   0209's, word for word, with 'openai' added to the gate names it takes.
--                                                            Every other name, check, refusal and audit row is as before. Same
--                                                            owner, definer flag, path and grants (CREATE OR REPLACE keeps them);
--                                                            checked below.
--
-- staff.gate_reopen_body, the body a re-open's proof binds, carries the gate's name as given, so it needs no change.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates one function of 0209 in place (staff.record_gate_reopen), whose body 0209's postcondition digests, so
--                   0209 is declared as amended. The release before keeps working on it: its API sends only the names it knows,
--                   which are still taken, with the same arguments and the same answers.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no relation is created or granted.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION.

-- The one door, 0209's with the OpenAI gate among the names. On the API's billing role, as before; p_alert is the independent alert,
-- NULL (the team tools locked) refuses.
CREATE OR REPLACE FUNCTION staff.record_gate_reopen(p_context jsonb, p_proof uuid, p_binding jsonb, p_command jsonb, p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_staff uuid:=(p_context->>'staffId')::uuid; v_user uuid:=(p_context->>'userId')::uuid; v_operation uuid; v_request jsonb;
BEGIN
 IF core.jsonb_has_exact_keys(p_command,ARRAY['gate','haltedAt','reason','operationId']) IS DISTINCT FROM true
  OR jsonb_typeof(p_command->'gate') IS DISTINCT FROM 'string' OR (p_command->>'gate') NOT IN('deepinfra','anthropic','perplexity','bedrock','nanogpt','openai')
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

-- What this step promises, checked when it applies: the door is still owned by the staff owner, a definer with 0209's path, and the
-- API's billing role's alone.
DO $gate_reopen_openai$
DECLARE
  v_door text := 'staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)';
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_door)
      AND p.prosecdef AND p.provolatile = 'v' AND p.proconfig = '{search_path=pg_catalog}'::text[]
      AND pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='GATE_REOPEN_OPENAI_0273_DRIFT';
  END IF;
  IF pg_catalog.has_function_privilege('public', v_door, 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='GATE_REOPEN_OPENAI_0273_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, v_door, 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='GATE_REOPEN_OPENAI_0273_DRIFT';
    END IF;
  END LOOP;
END $gate_reopen_openai$;
