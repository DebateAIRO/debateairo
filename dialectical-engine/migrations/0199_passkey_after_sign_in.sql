-- 0199 · A passkey added right after a sign-in (migrations/lineage/README.md "A passkey added right after a sign-in (0199)").
--
-- Plain words. A person whose account has only a passkey signs in on a second device with email, password and one of
-- their recovery codes. Until now that device could never get its own passkey: adding one in Settings asks them to
-- confirm it is them first, with a passkey or with password and authenticator code, and that device has neither. So
-- every later sign-in there spent another recovery code.
--
-- For a short while after a completed sign-in, whichever second step it used, the session may now ask for permission
-- to add one passkey without a second check. The permission is the same single-use ADD_PASSKEY grant a confirmation
-- gives (identity.step_up_grant), bound to this session and to its current token in the same way, and the existing
-- passkey enrollment spends it unchanged. Adding the passkey sends every address on the account the same "a sign-in
-- method was added" mail as adding one in Settings (the passkey table's own trigger queues it).
--
--   identity.grant_passkey_after_sign_in(p, source)   the grant, or a refusal. It asks, by the database clock: the
--                       session is live and current; the account is active, not on a security hold, not in a recovery
--                       and not being erased; and the session's last full sign-in proof (identity.session.last_mfa_at)
--                       is at most 10 minutes old. The grant lives 5 minutes from when it is given, the lifetime every
--                       consumer grant has, so a person who asks at minute 9 still has the full time to finish. The
--                       session is not rotated and its last_mfa_at is not touched, so asking again never moves the
--                       window. It writes one audit row, identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN, apart
--                       from identity.consumer_security.STEP_UP (a passkey confirmation) and identity.session.step_up
--                       (password and authenticator code). Every refusal is the same CONSUMER_SECURITY_INVALID.
--   identity.read_consumer_auth_methods_v2(p)        identity.read_consumer_auth_methods with one more field on each
--                       method: `synced`, true for a passkey kept in a password manager that syncs it (backed_up),
--                       false for a passkey that lives on one device, null for an authenticator app. The release before
--                       keeps calling the older function, whose answer is unchanged.
--
-- Who may call them: the API's authorization login (debateai_authorization_runtime), on the signed-in person's own
-- request, as identity.read_consumer_auth_methods and identity.complete_consumer_security_step_up.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new functions, which the release before never calls; nothing older is altered, dropped,
--                   renamed, revoked or replaced, and no object an earlier step keeps a recorded check of is changed.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.

-- The ADD_PASSKEY grant for a session whose sign-in is at most 10 minutes old: {authorization, expiresAt}.
CREATE OR REPLACE FUNCTION identity.grant_passkey_after_sign_in(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;v_proof timestamptz;v_actor uuid;t timestamptz;exp timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 -- The audit source is checked first, as identity.append_consumer_security_audit_internal checks it.
 IF jsonb_typeof(p_source) IS DISTINCT FROM 'object'
 OR p_source<>jsonb_build_object('ipArgon2id',p_source->>'ipArgon2id','userAgentArgon2id',p_source->>'userAgentArgon2id')
 OR COALESCE(p_source->>'ipArgon2id','') !~ '^argon2id-audit:v1:[0-9a-f]{64}$' OR COALESCE(p_source->>'userAgentArgon2id','') !~ '^argon2id-audit:v1:[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'CONSUMER_SECURITY_AUDIT_INVALID';END IF;
 -- Live and current session of an active account that is not held and not in a recovery (the account's locks are taken here).
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF EXISTS(SELECT 1 FROM identity.account_erasure_request WHERE user_id=u AND cancelled_at IS NULL) THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 -- identity.assert_session_current holds this row's share lock until the transaction ends.
 SELECT last_mfa_at INTO v_proof FROM identity.session WHERE session_id=s AND user_id=u;
 t:=clock_timestamp();
 -- The one window: 10 minutes after the session's last full sign-in proof.
 IF v_proof IS NULL OR v_proof<t-interval '10 minutes' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 exp:=t+interval '5 minutes';
 PERFORM identity.insert_consumer_grant_internal(u,s,p->>'grantHash',jsonb_build_object('action','ADD_PASSKEY'),exp);
 SELECT audit_token INTO v_actor FROM identity."user" WHERE user_id=u;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),v_actor::text,'identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN',
   'identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,NULL);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('authorization',jsonb_build_object('action','ADD_PASSKEY'),'expiresAt',exp);
END $$;

-- The sign-in methods as identity.read_consumer_auth_methods answers them, each with `synced` added.
CREATE OR REPLACE FUNCTION identity.read_consumer_auth_methods_v2(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;v jsonb;
BEGIN
 v:=identity.read_consumer_auth_methods(p);
 RETURN jsonb_set(v,'{methods}',COALESCE((SELECT jsonb_agg(m||jsonb_build_object('synced',CASE WHEN m->>'type'='passkey' THEN
   (SELECT c.backed_up FROM identity.consumer_passkey_credential c WHERE c.user_id=u AND c.consumer_credential_id=(m->>'factor_id')::uuid) END) ORDER BY n)
   FROM jsonb_array_elements(v->'methods') WITH ORDINALITY AS e(m,n)),'[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb),identity.read_consumer_auth_methods_v2(jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;

-- Each new function belongs to the owner of the function it stands beside, which reads and writes the same tables; the
-- step refuses to apply where that owner could not run what the function runs.
-- n1: reviewed sets the owners of the two functions this step creates and checks what those owners may run; the release before never calls them
DO $passkey_after_sign_in_owner$
DECLARE v_grant name;v_read name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_grant FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.complete_consumer_security_step_up(jsonb,jsonb)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_read FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.read_consumer_auth_methods(jsonb)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb) OWNER TO %I',v_grant);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_consumer_auth_methods_v2(jsonb) OWNER TO %I',v_read);
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.assert_session_current(uuid,uuid,text)',
    'identity.insert_consumer_grant_internal(uuid,uuid,text,jsonb,timestamp with time zone)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_grant,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PASSKEY_AFTER_SIGN_IN_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_grant,'identity.session','SELECT')
    OR NOT pg_catalog.has_table_privilege(v_grant,'identity.account_erasure_request','SELECT')
    OR NOT pg_catalog.has_table_privilege(v_grant,'identity."user"','SELECT')
    OR NOT pg_catalog.has_function_privilege(v_read,'identity.read_consumer_auth_methods(jsonb)','EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_read,'identity.consumer_passkey_credential','SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PASSKEY_AFTER_SIGN_IN_OWNER_UNABLE';
  END IF;
END
$passkey_after_sign_in_owner$;

-- The API's authorization login, on the signed-in person's own request.
GRANT EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v2(jsonb) TO debateai_authorization_runtime;
