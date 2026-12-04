-- 0208 · Remember this device (migrations/lineage/README.md "Remember this device (0208)").
--
-- Plain words. After the right email and password and a second step (an authenticator code or an emailed code), the person
-- may tick "Remember this device for 30 days". The browser then keeps a long random device token in its own cookie
-- (__Host-debateai-device, HttpOnly), and the database keeps only that token's keyed hash. On that browser, for 30 days, the
-- right password alone signs the account in. Everywhere else the second step is asked as before. A remembered device stops
-- working, with nothing more to do, when:
--   - its 30 days are over (counted from when it was remembered; using it does not extend them);
--   - the account's password changes (the row keeps the password hash it was remembered under, as a login challenge does);
--   - the account's sign-in address changes (the row keeps the address's ciphertext it was remembered under);
--   - it was remembered with an authenticator code and that authenticator is no longer the account's active one (removed,
--     replaced, or revoked by a recovery), or any authenticator of the account is revoked after it was remembered;
--   - it was remembered with an emailed code and emailed codes are switched off;
--   - a recovery starts or the account is held after it was remembered (the row keeps both epochs), or the account is held,
--     in a recovery, has a deletion asked and not cancelled, or is or was staff (they are never offered it);
--   - the person forgets every remembered device in Settings, or signs out everywhere (the API forgets them first).
-- It is only ever offered after a password and a second step: never after a provider's first step, a recovery code, a
-- passkey alone, sign-up or a recovery.
--
--   identity.remembered_device        one row per remembered browser: the keyed hash of its token (never the token), the
--                                     account, what it was remembered under (password hash, sign-in address ciphertext,
--                                     authenticator, recovery and hold epochs), the second step it was remembered with,
--                                     when it was remembered, its end (at most 30 days later) and when it was last used.
--                                     A forgotten, replaced or ended device is deleted; the audit log keeps the history.
--   identity.remembered_device_session one row per session a remembered device made; it leaves with its session.
--
-- The limits are the database's own: at most 10 remembered devices per account (remembering an eleventh forgets the oldest),
-- 30 days each, and a device can be remembered only by a session made in the 5 minutes before, by a password and an
-- authenticator or emailed code (identity.session_sign_in_step, 0200).
--
-- A session made through a remembered device had a password and no second step today, so it is never a strong one:
--   - identity.session_sign_in_step writes it as PASSWORD and EMAIL_CODE, the weak second step every later rule already knows
--     (0201: a passkey it adds waits 7 days, and it cannot say "It was me" for, or remove, a passkey that waits);
--   - its last full sign-in proof (identity.session.last_mfa_at) is the device's own second step, moved back past 0199's
--     10-minute window, so it never gets 0199's permission to add a passkey without a confirmation;
--   - identity.remembered_device_session says the truth (which device made it), and such a session can never remember another
--     device, so a device cannot renew itself.
-- No "new sign-in" mail is sent for it: the browser is one the person already signed in on with a second step.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
-- n1: keeps-verifier
--   expand          two new tables and seven new functions; nothing older is altered, dropped, renamed, revoked or replaced.
--                   The release before never calls them and never reads the table, so an upload may run while it serves.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE ... IF NOT EXISTS and CREATE OR REPLACE of names no earlier migration defines.

CREATE TABLE IF NOT EXISTS identity.remembered_device (
 device_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- The keyed hash of the device token (crypto hashToken("remembered-device", token)); the token itself is never stored.
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^sha256:[0-9a-f]{64}$'),
 -- The account's password hash when the device was remembered: a changed password ends the device.
 password_hash_snapshot text NOT NULL CHECK(length(btrim(password_hash_snapshot))>0),
 -- The account's sign-in address ciphertext when the device was remembered: a changed address ends the device.
 email_snapshot jsonb NOT NULL CHECK(jsonb_typeof(email_snapshot)='object'),
 -- The second step the device was remembered with; for TOTP, the authenticator that must still be the account's active one.
 second_step text NOT NULL CHECK(second_step IN('TOTP','EMAIL_CODE')),
 mfa_factor_id uuid,
 -- 0100's recovery epoch and 0085's hold epoch when the device was remembered: a recovery started or a hold since ends it.
 recovery_epoch bigint NOT NULL,
 hold_epoch bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 last_used_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 days'),
 CHECK(last_used_at IS NULL OR last_used_at>=created_at),
 CHECK((second_step='TOTP')=(mfa_factor_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS remembered_device_user ON identity.remembered_device(user_id,created_at);

CREATE TABLE IF NOT EXISTS identity.remembered_device_session (
 session_id uuid PRIMARY KEY REFERENCES identity.session ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- The device that made it; no reference, as a forgotten device leaves while its sessions may stay.
 device_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS remembered_device_session_user ON identity.remembered_device_session(user_id,recorded_at);

SELECT core.install_truncate_guard('identity.remembered_device');
SELECT core.install_truncate_guard('identity.remembered_device_session');

-- Whether the account may have a remembered device at all: active, a password, not held, not in a recovery, no deletion
-- asked and not cancelled (as 0199 asks it), and not (now or ever) staff.
CREATE OR REPLACE FUNCTION identity.remembered_device_ready_internal(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM identity."user" u WHERE u.user_id=p_user AND u.state='active'
   AND u.password_hash IS NOT NULL AND length(btrim(u.password_hash))>0)
  AND NOT COALESCE((SELECT h.held FROM identity.account_security_hold h WHERE h.user_id=p_user),false)
  AND NOT EXISTS(SELECT 1 FROM identity.consumer_recovery_gate g WHERE g.user_id=p_user AND g.active)
  AND NOT EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=p_user AND e.cancelled_at IS NULL)
  AND NOT staff.consumer_security_affiliated(p_user)
$$;

-- The password sign-in a remembered device may finish, locked: the account's locks first, then the sign-in's row. NULL when
-- it is not a live, unspent sign-in that began with this account's current password, bound to this browser, of an account
-- that may have a remembered device.
CREATE OR REPLACE FUNCTION identity.lock_remembered_device_challenge_internal(p jsonb) RETURNS identity.login_challenge
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c identity.login_challenge%ROWTYPE;a record;u uuid;
BEGIN
 IF COALESCE(p->>'challengeHash','') !~ '^sha256:[0-9a-f]{64}$' OR COALESCE(p->>'bindingHash','') !~ '^sha256:[0-9a-f]{64}$' THEN RETURN NULL;END IF;
 SELECT user_id INTO u FROM identity.login_challenge WHERE token_hash=p->>'challengeHash';
 IF u IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO a FROM identity.lock_account_t9_internal(u,true);
 IF a.audit_token IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO c FROM identity.login_challenge WHERE token_hash=p->>'challengeHash' AND user_id=u FOR UPDATE;
 IF c.login_challenge_id IS NULL OR c.consumed_at IS NOT NULL OR c.expires_at<=clock_timestamp() OR c.first_step IS DISTINCT FROM 'PASSWORD'
  OR c.binding_hash IS DISTINCT FROM p->>'bindingHash' OR c.password_hash_snapshot IS DISTINCT FROM a.password_hash
  OR NOT identity.remembered_device_ready_internal(u) THEN RETURN NULL;END IF;
 RETURN c;
END $$;

-- Remember this browser for the session that was just signed in. p: {sessionId, tokenHash (the session's), deviceId,
-- deviceTokenHash, replacesTokenHash (the browser's earlier device token's hash, or null)}; the account is the session's. Answers {status: REMEMBERED,
-- expiresAt} or {status: INVALID} with nothing written: the session is not current, older than 5 minutes, was not signed in
-- by a password and an authenticator or emailed code, or the account may not have a remembered device.
CREATE OR REPLACE FUNCTION identity.remember_device(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid;s uuid;a record;v_second text;v_factor uuid;t timestamptz;exp timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'sessionId','') !~ '^[0-9a-f-]{36}$' OR COALESCE(p->>'tokenHash','') !~ '^sha256:[0-9a-f]{64}$'
  OR COALESCE(p->>'deviceId','') !~ '^[0-9a-f-]{36}$' OR COALESCE(p->>'deviceTokenHash','') !~ '^sha256:[0-9a-f]{64}$'
  OR (p->>'replacesTokenHash' IS NOT NULL AND p->>'replacesTokenHash' !~ '^sha256:[0-9a-f]{64}$') THEN
  RETURN jsonb_build_object('status','INVALID');
 END IF;
 s:=(p->>'sessionId')::uuid;
 SELECT z.user_id INTO u FROM identity.session z WHERE z.session_id=s AND z.token_hash=p->>'tokenHash';
 IF u IS NULL OR identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','INVALID');END IF;
 SELECT * INTO a FROM identity.lock_account_t9_internal(u,true);
 IF a.audit_token IS NULL OR NOT identity.remembered_device_ready_internal(u) THEN RETURN jsonb_build_object('status','INVALID');END IF;
 t:=clock_timestamp();
 SELECT x.second_step INTO v_second FROM identity.session_sign_in_step x JOIN identity.session z ON z.session_id=x.session_id
 WHERE x.session_id=s AND x.user_id=u AND x.first_step='PASSWORD' AND x.second_step IN('TOTP','EMAIL_CODE')
  AND z.revoked_at IS NULL AND z.created_at>t-interval '5 minutes'
  AND NOT EXISTS(SELECT 1 FROM identity.remembered_device_session r WHERE r.session_id=s);
 IF v_second IS NULL THEN RETURN jsonb_build_object('status','INVALID');END IF;
 -- The authenticator it stands for: the account's one active authenticator app.
 IF v_second='TOTP' THEN
  SELECT f.mfa_factor_id INTO v_factor FROM identity.mfa_factor f WHERE f.user_id=u AND f.factor_type='totp' AND f.state='active'
  ORDER BY f.verified_at DESC NULLS LAST,f.mfa_factor_id LIMIT 1;
  IF v_factor IS NULL THEN RETURN jsonb_build_object('status','INVALID');END IF;
 END IF;
 -- The browser's earlier device (of this account) is replaced; ended devices of this account leave.
 DELETE FROM identity.remembered_device WHERE user_id=u
  AND (expires_at<=t OR (p->>'replacesTokenHash' IS NOT NULL AND token_hash=p->>'replacesTokenHash'));
 -- At most 10: the oldest leave first.
 DELETE FROM identity.remembered_device WHERE device_id IN(SELECT d.device_id FROM identity.remembered_device d WHERE d.user_id=u
  ORDER BY d.created_at DESC,d.device_id OFFSET 9);
 exp:=t+interval '30 days';
 INSERT INTO identity.remembered_device(device_id,user_id,token_hash,password_hash_snapshot,email_snapshot,second_step,mfa_factor_id,
  recovery_epoch,hold_epoch,created_at,expires_at)
 SELECT (p->>'deviceId')::uuid,u,p->>'deviceTokenHash',a.password_hash,x.email_ciphertext,v_second,v_factor,
  COALESCE((SELECT g.epoch FROM identity.consumer_recovery_gate g WHERE g.user_id=u),0),
  COALESCE((SELECT h.security_epoch FROM identity.account_security_hold h WHERE h.user_id=u),0),t,exp
 FROM identity."user" x WHERE x.user_id=u;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),a.audit_token::text,'identity.consumer_security.DEVICE_REMEMBERED',
  'identity.consumer_security',(p->>'deviceId'),clock_timestamp(),p_source,'ALLOW',true,v_second);
 RETURN jsonb_build_object('status','REMEMBERED','expiresAt',exp);
END $$;

-- Finish a password sign-in on a remembered device. p: {challengeHash, bindingHash, deviceTokenHash, material}. Answers
-- {status: SIGNED_IN, userId, ownerRef, sessionId}, or {status: INVALID} with nothing written, and the sign-in goes on to
-- its second step as before.
CREATE OR REPLACE FUNCTION identity.complete_remembered_device_login(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c identity.login_challenge%ROWTYPE;d identity.remembered_device%ROWTYPE;t timestamptz;v_session uuid;v_actor uuid;v_owner uuid;v_email jsonb;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'deviceTokenHash','') !~ '^sha256:[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status','INVALID');END IF;
 c:=identity.lock_remembered_device_challenge_internal(p);
 IF c.login_challenge_id IS NULL THEN RETURN jsonb_build_object('status','INVALID');END IF;
 SELECT * INTO d FROM identity.remembered_device WHERE token_hash=p->>'deviceTokenHash' AND user_id=c.user_id FOR UPDATE;
 t:=clock_timestamp();
 SELECT email_ciphertext INTO v_email FROM identity."user" WHERE user_id=c.user_id;
 IF d.device_id IS NULL OR d.expires_at<=t OR d.password_hash_snapshot IS DISTINCT FROM c.password_hash_snapshot
  OR d.email_snapshot IS DISTINCT FROM v_email
  OR d.recovery_epoch IS DISTINCT FROM COALESCE((SELECT g.epoch FROM identity.consumer_recovery_gate g WHERE g.user_id=c.user_id),0)
  OR d.hold_epoch IS DISTINCT FROM COALESCE((SELECT h.security_epoch FROM identity.account_security_hold h WHERE h.user_id=c.user_id),0)
  OR (d.second_step='TOTP' AND NOT EXISTS(SELECT 1 FROM identity.mfa_factor f WHERE f.mfa_factor_id=d.mfa_factor_id AND f.user_id=c.user_id
   AND f.factor_type='totp' AND f.state='active'))
  OR EXISTS(SELECT 1 FROM identity.mfa_factor f WHERE f.user_id=c.user_id AND f.revoked_at>=d.created_at)
  OR (d.second_step='EMAIL_CODE' AND identity.email_code_state_internal(c.user_id) IS DISTINCT FROM 'on') THEN
  RETURN jsonb_build_object('status','INVALID');
 END IF;
 UPDATE identity.login_challenge SET consumed_at=t WHERE login_challenge_id=c.login_challenge_id;
 UPDATE identity.remembered_device SET last_used_at=t WHERE device_id=d.device_id;
 v_session:=identity.insert_consumer_session_internal(c.user_id,p->'material',c.binding_hash);
 -- No second step today: the weak step every later rule knows, and no fresh full sign-in proof (0199's window stays shut).
 PERFORM identity.record_session_sign_in_internal(v_session,'PASSWORD','EMAIL_CODE',NULL);
 UPDATE identity.session SET last_mfa_at=d.created_at-interval '15 minutes' WHERE session_id=v_session;
 INSERT INTO identity.remembered_device_session(session_id,user_id,device_id,recorded_at) VALUES(v_session,c.user_id,d.device_id,t);
 SELECT audit_token,owner_ref INTO v_actor,v_owner FROM identity."user" WHERE user_id=c.user_id;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),v_actor::text,'identity.session.created','identity.session',
  v_session::text,clock_timestamp(),p_source,'ALLOW',true,'REMEMBERED_DEVICE');
 IF c.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'REMEMBERED_DEVICE_INVALID';END IF;
 RETURN jsonb_build_object('status','SIGNED_IN','userId',c.user_id,'ownerRef',v_owner,'sessionId',v_session);
END $$;

-- Forget every remembered device of the account: the signed-in session alone. p: {userId, sessionId, tokenHash, reason
-- (FORGOTTEN from Settings, SIGNED_OUT_EVERYWHERE before every session is revoked)}. Answers {forgotten: how many}.
CREATE OR REPLACE FUNCTION identity.forget_remembered_devices(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid;s uuid;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'userId','') !~ '^[0-9a-f-]{36}$' OR COALESCE(p->>'sessionId','') !~ '^[0-9a-f-]{36}$'
  OR COALESCE(p->>'reason','') NOT IN('FORGOTTEN','SIGNED_OUT_EVERYWHERE') THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 u:=(p->>'userId')::uuid;s:=(p->>'sessionId')::uuid;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 DELETE FROM identity.remembered_device WHERE user_id=u;
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.DEVICES_FORGOTTEN','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,p->>'reason');
 RETURN jsonb_build_object('forgotten',n);
END $$;

-- How many devices the signed-in account has remembered and not yet ended: the signed-in session alone. p: {userId,
-- sessionId, tokenHash}. Answers {remembered: how many}, or NULL when the session is not current.
CREATE OR REPLACE FUNCTION identity.read_remembered_devices(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid;s uuid;
BEGIN
 IF COALESCE(p->>'userId','') !~ '^[0-9a-f-]{36}$' OR COALESCE(p->>'sessionId','') !~ '^[0-9a-f-]{36}$' THEN RETURN NULL;END IF;
 u:=(p->>'userId')::uuid;s:=(p->>'sessionId')::uuid;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('remembered',(SELECT count(*) FROM identity.remembered_device d WHERE d.user_id=u AND d.expires_at>clock_timestamp()));
END $$;

-- The export worker: the remembered devices of the account it exports (never the token's hash).
CREATE OR REPLACE FUNCTION identity.read_data_export_remembered_devices(p_export_id uuid,p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=identity.data_export_lease_user(p_export_id,p_worker);
BEGIN
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('device_id',d.device_id,'second_step',d.second_step,'created_at',d.created_at,
   'expires_at',d.expires_at,'last_used_at',d.last_used_at,
   'sessions',COALESCE((SELECT jsonb_agg(r.session_id ORDER BY r.recorded_at,r.session_id) FROM identity.remembered_device_session r WHERE r.device_id=d.device_id),'[]'::jsonb))
  ORDER BY d.created_at,d.device_id)
  FROM identity.remembered_device d WHERE d.user_id=u),'[]'::jsonb);
END $$;

REVOKE ALL ON identity.remembered_device,identity.remembered_device_session
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.remembered_device_ready_internal(uuid),identity.lock_remembered_device_challenge_internal(jsonb),
 identity.remember_device(jsonb,jsonb),identity.complete_remembered_device_login(jsonb,jsonb),identity.forget_remembered_devices(jsonb,jsonb),
 identity.read_remembered_devices(jsonb),identity.read_data_export_remembered_devices(uuid,uuid)
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;

-- The table and functions belong to the owner of 0200's sign-in functions (the identity owner of 0099's sign-in readers and
-- 0115's export); the step refuses to apply where that owner could not run, read or write what the functions do.
-- n1: reviewed sets the owners of the two tables and seven functions this step creates and checks what that owner may run, read and write; the release before uses none of them
DO $remembered_device_owner$
DECLARE v_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.complete_email_code_login(jsonb,jsonb)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.remembered_device OWNER TO %I',v_owner);
  EXECUTE pg_catalog.format('ALTER TABLE identity.remembered_device_session OWNER TO %I',v_owner);
  FOREACH v_name IN ARRAY ARRAY['identity.remembered_device_ready_internal(uuid)','identity.lock_remembered_device_challenge_internal(jsonb)',
    'identity.remember_device(jsonb,jsonb)','identity.complete_remembered_device_login(jsonb,jsonb)','identity.forget_remembered_devices(jsonb,jsonb)',
    'identity.read_remembered_devices(jsonb)','identity.read_data_export_remembered_devices(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.lock_account_t9_internal(uuid,boolean)','identity.assert_session_current(uuid,uuid,text)',
    'identity.insert_consumer_session_internal(uuid,jsonb,text)','identity.record_session_sign_in_internal(uuid,text,text,uuid)',
    'identity.email_code_assert_source_internal(jsonb)','identity.email_code_state_internal(uuid)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)','staff.consumer_security_affiliated(uuid)',
    'identity.data_export_lease_user(uuid,uuid)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='REMEMBERED_DEVICE_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.session','identity.login_challenge','identity."user"','identity.account_security_hold',
    'identity.account_erasure_request','identity.consumer_recovery_gate','identity.session_sign_in_step','identity.mfa_factor'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner,v_name,'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='REMEMBERED_DEVICE_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner,'identity.login_challenge','UPDATE') OR NOT pg_catalog.has_table_privilege(v_owner,'identity.session','UPDATE') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='REMEMBERED_DEVICE_OWNER_UNABLE';
  END IF;
END
$remembered_device_owner$;

-- The API's authorization login: remembering a browser right after its sign-in, the password sign-in a remembered browser
-- finishes, and the signed-in person's count and "forget them all".
GRANT EXECUTE ON FUNCTION identity.remember_device(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_remembered_device_login(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.forget_remembered_devices(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_remembered_devices(jsonb) TO debateai_authorization_runtime;
-- The export worker reads the remembered devices of the account it exports.
GRANT EXECUTE ON FUNCTION identity.read_data_export_remembered_devices(uuid,uuid) TO debateai_data_export_worker;
