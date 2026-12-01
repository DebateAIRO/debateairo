-- 0201 · A new passkey waits (migrations/lineage/README.md "A new passkey waits (0201)").
--
-- Plain words. Since 0200 a person can sign in with the account's password and a code emailed to its sign-in address,
-- and since 0199 a session may add a passkey without a second check for 10 minutes after its sign-in. Together, someone
-- who knows the password and can read the mailbox could add a passkey of their own and then confirm everything with it:
-- remove the other sign-in methods, change the address, delete the account. This step closes that.
--
-- A passkey added through 0199's window in a session whose sign-in was weak (an emailed code, or a passkey that was still
-- new itself) is born "new": it signs in and confirms the everyday actions (publish a debate, delete a private debate,
-- export the account's data) at once, but confirms nothing else until it is 7 days old. A passkey added with a grant that a
-- trusted passkey or password and authenticator code earned, or through 0199 in a strong session, is trusted at once, as
-- are sign-up and /recover passkeys. "It was me" ends the wait at once: with a fresh confirmation by a trusted passkey or by
-- password and authenticator code, or with no further check from a session whose own sign-in was strong and at most 10
-- minutes old (a person who has only recovery codes has nothing else to confirm with). "Remove it" removes a new passkey
-- and ends the sessions signed in with it and the session that added it, from any session whose sign-in was strong or
-- with a REMOVE_AUTH_METHOD grant. The wait ends by itself at its time; nothing has to run.
--
-- An emailed code may now also confirm the everyday actions (only those), for a person whose device has no passkey: the
-- signed-in session asks for a code to the sign-in address and types it. It never moves the session's last full sign-in
-- proof (identity.session.last_mfa_at), so it never reopens 0199's window; neither does a confirmation by a new passkey.
--
-- A session's sign-in is strong when its second step (0200's identity.session_sign_in_step) was an authenticator code, a
-- recovery code, a method set up in that same step, or a passkey that was already trusted when it signed in, or when it has
-- no recorded step (made by an earlier release) and none of the account's passkeys was new when it was made. It is weak
-- when its second step was an emailed code or a new passkey.
--
--   identity.passkey_wait            one row per passkey born new: the session that added it, when, and from when it is
--                                    trusted (7 days later, or the moment someone said "It was me"). A passkey without a row
--                                    was trusted from the start. The row is that passkey's alone; it stays as its history.
--   identity.passkey_wait_grant      0199's ADD_PASSKEY grant given to a weak session, and then the enrollment it began, so
--                                    the passkey that enrollment adds is born new. Written only by this step's functions.
--   identity.passkey_trust_grant     the single-use permission to say "It was me" for one new passkey, earned by a trusted
--                                    passkey or by password and authenticator code, bound to the session and its token as
--                                    identity.step_up_grant is (whose action CHECK an earlier step's digest pins).
--   identity.email_confirm_code      one row per confirmation code sent: a keyed hash of the code (never the code), the
--                                    session, the everyday action it confirms, its 10 minutes and tries, and its mail to the
--                                    sign-in address (the code sealed under the account's key, erased once sent or useless).
--
-- The confirmation code's limits are the database's: at most 5 tries per code (counted before the code is compared, under
-- the code row's lock), at least 60 seconds between two codes and at most 10 codes per account in any 24 hours, apart from
-- the sign-in codes' own ten. A new code ends the session's code before.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
-- n1: keeps-verifier
--   expand          four new tables and twenty-nine new functions; nothing older is altered, dropped, renamed, revoked or
--                   replaced. Where an earlier function must answer differently (the grant after a sign-in, the passkey
--                   enrollment, the passkey and provider confirmations, the sign-in methods, a method's removal, the sign-in
--                   mails) a new function stands beside it and the release before keeps calling the old one. No CHECK of an
--                   earlier table is widened: TRUST_PASSKEY has its own grant table, as 0200's ENABLE_EMAIL_CODES has.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.

-- How long a passkey born new waits before it confirms more than the everyday actions.
CREATE OR REPLACE FUNCTION identity.new_passkey_wait_internal() RETURNS interval
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT interval '7 days' $$;

-- How long after a strong sign-in its session may say "It was me" for a new passkey with no further check.
CREATE OR REPLACE FUNCTION identity.new_passkey_vouch_window_internal() RETURNS interval
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT interval '10 minutes' $$;

-- The everyday actions: the only ones a new passkey or an emailed code may confirm. Anything else is serious.
CREATE OR REPLACE FUNCTION identity.everyday_action_internal(p_action text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE(p_action IN('PUBLISH','DELETE_PRIVATE_DEBATE','EXPORT_DATA'),false)
$$;

-- What an emailed code may confirm, in the shape the grant it gives carries: PUBLISH or DELETE_PRIVATE_DEBATE with the
-- debate's run, or EXPORT_DATA alone.
CREATE OR REPLACE FUNCTION identity.email_confirm_authorization_internal(a jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR NOT identity.everyday_action_internal(a->>'action') THEN RETURN false;END IF;
 IF a->>'action'='EXPORT_DATA' THEN RETURN a=jsonb_build_object('action','EXPORT_DATA');END IF;
 RETURN a=jsonb_build_object('action',a->>'action','target_run_id',a->>'target_run_id')
  AND COALESCE(a->>'target_run_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
END $$;

CREATE TABLE IF NOT EXISTS identity.passkey_wait (
 passkey_id uuid PRIMARY KEY REFERENCES identity.consumer_passkey_credential(consumer_credential_id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- The session that added it. No reference: the row outlives that session's own row.
 added_in_session uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- From when it confirms more than the everyday actions: 7 days after it was added, or when someone said "It was me".
 trusted_from timestamptz NOT NULL,
 vouched_at timestamptz,
 CHECK(trusted_from>=created_at AND trusted_from<=created_at+identity.new_passkey_wait_internal()),
 CHECK(vouched_at IS NULL OR trusted_from=vouched_at)
);
CREATE INDEX IF NOT EXISTS passkey_wait_user ON identity.passkey_wait(user_id,trusted_from);

CREATE TABLE IF NOT EXISTS identity.passkey_wait_grant (
 step_up_grant_id uuid PRIMARY KEY REFERENCES identity.step_up_grant ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES identity.session ON DELETE CASCADE,
 -- The enrollment the grant began (identity.consumer_passkey_challenge.handle_hash); none until it began one.
 enrollment_handle_hash text UNIQUE CHECK(enrollment_handle_hash ~ '^sha256:[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS passkey_wait_grant_created ON identity.passkey_wait_grant(created_at);

CREATE TABLE IF NOT EXISTS identity.passkey_trust_grant (
 grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES identity.session ON DELETE CASCADE,
 -- The one new passkey this permission may make trusted.
 passkey_id uuid NOT NULL REFERENCES identity.consumer_passkey_credential(consumer_credential_id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^sha256:[0-9a-f]{64}$'),
 -- The session's token right after the confirmation rotated it: a later rotation makes the permission useless.
 issuing_session_token_hash text NOT NULL CHECK(issuing_session_token_hash ~ '^sha256:[0-9a-f]{64}$'),
 proof text NOT NULL CHECK(proof IN('PASSKEY','PASSWORD_TOTP')),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 CHECK(expires_at>issued_at AND expires_at<=issued_at+interval '5 minutes'),
 CHECK(consumed_at IS NULL OR consumed_at>=issued_at)
);
CREATE INDEX IF NOT EXISTS passkey_trust_grant_user ON identity.passkey_trust_grant(user_id,issued_at);

CREATE TABLE IF NOT EXISTS identity.email_confirm_code (
 code_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- No reference: the daily limit counts a code for 24 hours whatever becomes of its session.
 session_id uuid NOT NULL,
 -- The everyday action the code confirms, as the grant it gives will carry it.
 authorization_binding jsonb NOT NULL CHECK(identity.email_confirm_authorization_internal(authorization_binding)),
 -- HMAC-SHA-256 under a key only the API holds, over the code's own id and the code.
 code_hash bytea NOT NULL CHECK(octet_length(code_hash)=32),
 sent_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 -- Tries counted before the code is compared, the right one included.
 tries integer NOT NULL DEFAULT 0 CHECK(tries BETWEEN 0 AND 5),
 ended_at timestamptz,
 end_reason text CHECK(end_reason IN('USED','REPLACED','TOO_MANY_TRIES')),
 -- Its mail, to the sign-in address as it was sealed when the code was asked for; sent only while it is still that one.
 channel_binding_id uuid NOT NULL,
 channel_ciphertext jsonb NOT NULL,
 -- The code, sealed under the account's own key. Erased when the mail is sent, given up, or the code is no longer usable.
 payload_ciphertext jsonb CHECK(payload_ciphertext IS NULL OR core.is_content_envelope(payload_ciphertext)),
 mail_locale text NOT NULL CHECK(mail_locale IN('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr','en-US','en-GB')),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_id uuid,
 lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 mail_sent_at timestamptz,
 mail_dead_at timestamptz,
 CHECK(expires_at>sent_at AND expires_at<=sent_at+interval '10 minutes'),
 CHECK((ended_at IS NULL)=(end_reason IS NULL)),
 CHECK(mail_sent_at IS NULL OR mail_dead_at IS NULL),
 CHECK((mail_sent_at IS NULL AND mail_dead_at IS NULL) OR payload_ciphertext IS NULL)
);
CREATE INDEX IF NOT EXISTS email_confirm_code_user ON identity.email_confirm_code(user_id,sent_at);
CREATE INDEX IF NOT EXISTS email_confirm_code_due ON identity.email_confirm_code(available_at,sent_at,code_id) WHERE mail_sent_at IS NULL AND mail_dead_at IS NULL;
-- At most one code of a session not ended: a new one ends the one before.
CREATE UNIQUE INDEX IF NOT EXISTS email_confirm_code_one_open ON identity.email_confirm_code(session_id) WHERE ended_at IS NULL;

SELECT core.install_truncate_guard('identity.passkey_wait');
SELECT core.install_truncate_guard('identity.passkey_wait_grant');
SELECT core.install_truncate_guard('identity.passkey_trust_grant');
SELECT core.install_truncate_guard('identity.email_confirm_code');

-- From when a passkey confirms more than the everyday actions, while that is still ahead; NULL for a trusted passkey.
CREATE OR REPLACE FUNCTION identity.passkey_trusted_from_internal(p_passkey uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT w.trusted_from FROM identity.passkey_wait w WHERE w.passkey_id=p_passkey AND w.trusted_from>clock_timestamp()
$$;

-- Whether a session's sign-in is strong (see the header). A session with no recorded step was made by an earlier release,
-- which records nothing: it is strong unless one of the account's passkeys was new when it was made, since an earlier
-- release still serving during an upload could have signed it in with that passkey.
CREATE OR REPLACE FUNCTION identity.session_sign_in_strong_internal(p_session uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x identity.session_sign_in_step%ROWTYPE;
BEGIN
 SELECT * INTO x FROM identity.session_sign_in_step WHERE session_id=p_session;
 IF x.session_id IS NULL THEN
  RETURN NOT EXISTS(SELECT 1 FROM identity.session s JOIN identity.passkey_wait w ON w.user_id=s.user_id
   WHERE s.session_id=p_session AND w.created_at<=s.created_at AND w.trusted_from>s.created_at);
 END IF;
 IF x.second_step='EMAIL_CODE' THEN RETURN false;END IF;
 IF x.second_step='PASSKEY' THEN
  RETURN NOT EXISTS(SELECT 1 FROM identity.passkey_wait w WHERE w.passkey_id=x.passkey_id AND w.trusted_from>x.recorded_at);
 END IF;
 RETURN true;
END $$;

-- When a session signed in: its recorded step's time, else the session's creation.
CREATE OR REPLACE FUNCTION identity.session_signed_in_at_internal(p_session uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE((SELECT x.recorded_at FROM identity.session_sign_in_step x WHERE x.session_id=p_session),
  (SELECT s.created_at FROM identity.session s WHERE s.session_id=p_session))
$$;

-- What this session may do about a new passkey: {trust, remove}, each 'now' (no further check), 'after_confirmation' (a
-- trusted passkey, password and authenticator code, or for a removal also a provider confirmation) or 'not_available'.
-- p_password_totp and p_provider: whether those confirmations are open to the account.
CREATE OR REPLACE FUNCTION identity.new_passkey_actions_internal(p_user uuid,p_session uuid,p_password_totp boolean,p_provider boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_strong boolean:=identity.session_sign_in_strong_internal(p_session);v_trusted boolean;
BEGIN
 v_trusted:=EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=p_user AND k.revoked_at IS NULL
  AND identity.passkey_trusted_from_internal(k.consumer_credential_id) IS NULL);
 RETURN jsonb_build_object(
  'trust',CASE WHEN v_strong AND identity.session_signed_in_at_internal(p_session)>=clock_timestamp()-identity.new_passkey_vouch_window_internal() THEN 'now'
   WHEN v_trusted OR COALESCE(p_password_totp,false) THEN 'after_confirmation' ELSE 'not_available' END,
  'remove',CASE WHEN v_strong THEN 'now' WHEN v_trusted OR COALESCE(p_password_totp,false) OR COALESCE(p_provider,false) THEN 'after_confirmation' ELSE 'not_available' END);
END $$;

-- Ends the sessions a new passkey let in: those signed in with it and the one that added it. How many it ended.
CREATE OR REPLACE FUNCTION identity.end_new_passkey_sessions_internal(p_user uuid,p_passkey uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 UPDATE identity.session SET revoked_at=GREATEST(clock_timestamp(),created_at) WHERE user_id=p_user AND revoked_at IS NULL
  AND (session_id IN(SELECT x.session_id FROM identity.session_sign_in_step x WHERE x.user_id=p_user AND x.passkey_id=p_passkey AND x.second_step='PASSKEY')
   OR session_id IN(SELECT w.added_in_session FROM identity.passkey_wait w WHERE w.passkey_id=p_passkey AND w.user_id=p_user));
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

-- Whether a passkey confirmation may be asked for this authorization: the consumer actions as before, ENABLE_EMAIL_CODES
-- while emailed codes are offered (0200), TRUST_PASSKEY for one of the account's new passkeys.
CREATE OR REPLACE FUNCTION identity.passkey_confirmation_admits_internal(p_user uuid,a jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF a->>'action'='ENABLE_EMAIL_CODES' THEN
  RETURN a=jsonb_build_object('action','ENABLE_EMAIL_CODES') AND identity.email_code_state_internal(p_user)<>'not_offered';
 END IF;
 IF a->>'action'='TRUST_PASSKEY' THEN
  IF a IS DISTINCT FROM jsonb_build_object('action','TRUST_PASSKEY','target_factor_id',a->>'target_factor_id')
   OR COALESCE(a->>'target_factor_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false;END IF;
  RETURN EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=p_user AND k.consumer_credential_id=(a->>'target_factor_id')::uuid
   AND k.revoked_at IS NULL AND identity.passkey_trusted_from_internal(k.consumer_credential_id) IS NOT NULL);
 END IF;
 RETURN COALESCE(identity.valid_consumer_authorization_internal(a),false);
END $$;

-- 0199's ADD_PASSKEY grant, given as 0199 gives it; in a session whose sign-in is weak it is also written down, so the
-- passkey its enrollment adds is born new. Answers 0199's {authorization, expiresAt} and newPasskeyWaits.
CREATE OR REPLACE FUNCTION identity.grant_passkey_after_sign_in_v2(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;r jsonb;g uuid;v_weak boolean;
BEGIN
 r:=identity.grant_passkey_after_sign_in(p,p_source);
 v_weak:=NOT identity.session_sign_in_strong_internal(s);
 IF v_weak THEN
  SELECT step_up_grant_id INTO g FROM identity.step_up_grant WHERE token_hash=p->>'grantHash' AND user_id=u AND session_id=s AND action='ADD_PASSKEY' AND consumed_at IS NULL;
  IF g IS NULL THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
  INSERT INTO identity.passkey_wait_grant(step_up_grant_id,user_id,session_id) VALUES(g,u,s);
 END IF;
 RETURN r||jsonb_build_object('newPasskeyWaits',v_weak);
END $$;

-- identity.begin_consumer_passkey_enrollment, unchanged; when the grant it spends was written down by the function above,
-- the enrollment it begins is written down too.
CREATE OR REPLACE FUNCTION identity.begin_consumer_passkey_enrollment_v2(p_input jsonb,p_current_legal jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;g uuid;
BEGIN
 IF p_input->>'grantHash' IS NOT NULL THEN
  SELECT w.step_up_grant_id INTO g FROM identity.passkey_wait_grant w JOIN identity.step_up_grant x USING(step_up_grant_id)
   WHERE x.token_hash=p_input->>'grantHash' AND w.enrollment_handle_hash IS NULL FOR UPDATE OF w;
 END IF;
 r:=identity.begin_consumer_passkey_enrollment(p_input,p_current_legal,p_source);
 IF g IS NOT NULL THEN
  UPDATE identity.passkey_wait_grant SET enrollment_handle_hash=p_input->>'handleHash' WHERE step_up_grant_id=g AND enrollment_handle_hash IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'CONSUMER_AUTH_INVALID';END IF;
 END IF;
 RETURN r;
END $$;

-- 0200's identity.complete_consumer_passkey_enrollment_v2, unchanged; a passkey added by an enrollment written down above
-- is born new, trusted 7 days later by the database clock.
CREATE OR REPLACE FUNCTION identity.complete_consumer_passkey_enrollment_v3(p_input jsonb,p_current_legal jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;w identity.passkey_wait_grant%ROWTYPE;v_passkey uuid;t timestamptz;
BEGIN
 r:=identity.complete_consumer_passkey_enrollment_v2(p_input,p_current_legal,p_source);
 SELECT * INTO w FROM identity.passkey_wait_grant WHERE enrollment_handle_hash=p_input->>'handleHash' FOR UPDATE;
 IF w.step_up_grant_id IS NULL THEN RETURN r||jsonb_build_object('trustedFrom',NULL);END IF;
 IF r->>'sessionId' IS NOT NULL OR w.user_id IS DISTINCT FROM (r->>'userId')::uuid THEN RAISE EXCEPTION 'CONSUMER_AUTH_INVALID';END IF;
 SELECT consumer_credential_id INTO v_passkey FROM identity.consumer_passkey_credential WHERE user_id=w.user_id AND credential_id=p_input->>'credentialId' AND revoked_at IS NULL;
 IF v_passkey IS NULL THEN RAISE EXCEPTION 'CONSUMER_AUTH_INVALID';END IF;
 t:=clock_timestamp();
 INSERT INTO identity.passkey_wait(passkey_id,user_id,added_in_session,created_at,trusted_from) VALUES(v_passkey,w.user_id,w.session_id,t,t+identity.new_passkey_wait_internal());
 DELETE FROM identity.passkey_wait_grant WHERE step_up_grant_id=w.step_up_grant_id;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=w.user_id)::text,
  'identity.consumer_security.NEW_PASSKEY_WAITING','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,NULL);
 RETURN r||jsonb_build_object('trustedFrom',t+identity.new_passkey_wait_internal());
END $$;

-- The passkey confirmation's beginning for every action: the consumer actions, ENABLE_EMAIL_CODES and TRUST_PASSKEY. A
-- serious action on an account whose every passkey is still new is refused CONSUMER_SECURITY_PASSKEY_WAITING, its detail
-- the earliest time one of them becomes trusted. Otherwise as identity.begin_consumer_security_step_up.
CREATE OR REPLACE FUNCTION identity.begin_consumer_security_step_up_v2(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;lim integer:=(p->>'challengesPerScope')::integer;cap integer:=(p->>'challengeCapacity')::integer;
 a jsonb:=p->'authorization';v_soonest timestamptz;
BEGIN
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true OR NOT identity.passkey_confirmation_admits_internal(u,a) THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF NOT identity.everyday_action_internal(a->>'action')
  AND EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=u AND k.revoked_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=u AND k.revoked_at IS NULL AND identity.passkey_trusted_from_internal(k.consumer_credential_id) IS NULL) THEN
  SELECT min(identity.passkey_trusted_from_internal(k.consumer_credential_id)) INTO v_soonest FROM identity.consumer_passkey_credential k WHERE k.user_id=u AND k.revoked_at IS NULL;
  RAISE EXCEPTION 'CONSUMER_SECURITY_PASSKEY_WAITING' USING DETAIL=to_jsonb(v_soonest)#>>'{}';
 END IF;
 IF lim IS NULL OR lim NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'CONSUMER_CHALLENGE_CAPACITY';END IF;
 PERFORM identity.lock_consumer_challenges_internal(cap);
 DELETE FROM identity.consumer_security_challenge WHERE challenge_id IN (SELECT challenge_id FROM identity.consumer_security_challenge WHERE user_id=u OR retention_hash=p->>'retentionKey' ORDER BY created_at DESC,challenge_id DESC OFFSET(lim-1));
 IF (SELECT count(*) FROM identity.consumer_security_challenge)>=cap THEN RAISE EXCEPTION 'CONSUMER_CHALLENGE_CAPACITY';END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp()+interval '5 minutes';
 INSERT INTO identity.consumer_security_challenge(user_id,handle_hash,challenge_hash,binding_hash,retention_hash,session_id,token_hash,security_epoch,authorization_binding,rp_id,origin,expires_at)
 VALUES(u,p->>'handleHash',p->>'challengeHash',p->>'bindingHash',p->>'retentionKey',s,p->>'tokenHash',COALESCE((SELECT security_epoch FROM identity.account_security_hold WHERE user_id=u),0),a,p->>'rpId',p->>'origin',t);
 RETURN jsonb_build_object('expiresAt',t);
END $$;

-- The passkey confirmation's end for every action: identity.complete_consumer_security_step_up's checks and rotation; then,
-- for a new passkey, a serious action is refused CONSUMER_SECURITY_PASSKEY_WAITING (detail: from when it is trusted) and an
-- everyday one is granted without moving the session's last full sign-in proof. The grant goes where its action lives:
-- identity.step_up_grant, 0200's identity.email_code_grant or identity.passkey_trust_grant.
CREATE OR REPLACE FUNCTION identity.complete_consumer_security_step_up_v2(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;c identity.consumer_security_challenge%ROWTYPE;f identity.consumer_passkey_credential%ROWTYPE;
 t timestamptz;exp timestamptz;counter bigint:=(p->>'counter')::bigint;a jsonb;v_wait timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 SELECT * INTO f FROM identity.consumer_passkey_credential WHERE user_id=u AND credential_id=p->>'credentialId' FOR UPDATE;
 SELECT * INTO c FROM identity.consumer_security_challenge WHERE user_id=u AND handle_hash=p->>'handleHash' FOR UPDATE;
 t:=clock_timestamp();exp:=t+interval '5 minutes';a:=c.authorization_binding;
 IF c.challenge_id IS NULL OR c.purpose<>'STEP_UP' OR c.session_id<>s OR c.token_hash IS DISTINCT FROM p->>'tokenHash' OR c.binding_hash IS DISTINCT FROM p->>'bindingHash' OR c.challenge_hash IS DISTINCT FROM p->>'challengeHash' OR c.consumed_at IS NOT NULL OR c.expires_at<=t
 OR c.security_epoch IS DISTINCT FROM COALESCE((SELECT security_epoch FROM identity.account_security_hold WHERE user_id=u),0) OR c.security_epoch IS DISTINCT FROM (p->>'securityEpoch')::bigint
 OR f.consumer_credential_id IS NULL OR f.revoked_at IS NOT NULL OR f.public_key IS DISTINCT FROM p->>'publicKey' OR f.device_type IS DISTINCT FROM p->>'deviceType'
 OR f.rp_id<>c.rp_id OR f.origin<>c.origin OR (SELECT user_handle FROM identity.consumer_passkey_subject WHERE user_id=u) IS DISTINCT FROM p->>'userHandle'
 OR counter IS NULL OR counter NOT BETWEEN 0 AND 4294967295 OR (f.device_type='singleDevice' AND (counter>0 OR f.signature_counter>0) AND counter<=f.signature_counter)
 OR (p->>'backedUp')::boolean IS NULL OR ((p->>'backedUp')::boolean AND f.device_type<>'multiDevice')
 OR COALESCE(p->>'replacementTokenHash','') !~ '^sha256:[0-9a-f]{64}$' OR COALESCE(p->>'grantHash','') !~ '^sha256:[0-9a-f]{64}$'
 OR NOT identity.passkey_confirmation_admits_internal(u,a)
 OR identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 -- The passkey is proven. A new one confirms the everyday actions only.
 v_wait:=identity.passkey_trusted_from_internal(f.consumer_credential_id);
 IF v_wait IS NOT NULL AND NOT identity.everyday_action_internal(a->>'action') THEN
  RAISE EXCEPTION 'CONSUMER_SECURITY_PASSKEY_WAITING' USING DETAIL=to_jsonb(v_wait)#>>'{}';
 END IF;
 IF f.device_type='multiDevice' AND f.signature_counter>0 AND counter<=f.signature_counter THEN PERFORM identity.append_consumer_passkey_audit_internal((SELECT audit_token FROM identity."user" WHERE user_id=u),'counter_anomaly',p_source);END IF;
 UPDATE identity.consumer_passkey_credential SET signature_counter=GREATEST(signature_counter,counter),backed_up=(p->>'backedUp')::boolean,last_used_at=t WHERE consumer_credential_id=f.consumer_credential_id;
 UPDATE identity.consumer_security_challenge SET consumed_at=t WHERE challenge_id=c.challenge_id;
 -- A new passkey's confirmation is no full sign-in proof: last_mfa_at stays, so 0199's window does not reopen.
 UPDATE identity.session SET token_hash=p->>'replacementTokenHash',csrf_token_hash=p->>'replacementCsrfHash',last_mfa_at=CASE WHEN v_wait IS NULL THEN t ELSE last_mfa_at END,last_seen_at=t,
 idle_expires_at=LEAST(absolute_expires_at,created_at+interval '720 hours',t+interval '336 hours') WHERE session_id=s;
 IF a->>'action'='ENABLE_EMAIL_CODES' THEN
  INSERT INTO identity.email_code_grant(user_id,session_id,token_hash,issuing_session_token_hash,proof,issued_at,expires_at)
  VALUES(u,s,p->>'grantHash',p->>'replacementTokenHash','PASSKEY',t,exp);
 ELSIF a->>'action'='TRUST_PASSKEY' THEN
  INSERT INTO identity.passkey_trust_grant(user_id,session_id,passkey_id,token_hash,issuing_session_token_hash,proof,issued_at,expires_at)
  VALUES(u,s,(a->>'target_factor_id')::uuid,p->>'grantHash',p->>'replacementTokenHash','PASSKEY',t,exp);
 ELSE
  PERFORM identity.insert_consumer_grant_internal(u,s,p->>'grantHash',a,exp);
 END IF;
 PERFORM identity.append_consumer_security_audit_internal((SELECT audit_token FROM identity."user" WHERE user_id=u),'STEP_UP',p_source);
 IF c.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('authorization',a,'expiresAt',exp);
END $$;

-- The password and authenticator code confirmation for TRUST_PASSKEY: the existing rotation, then the permission.
CREATE OR REPLACE FUNCTION identity.rotate_passkey_trust_step_up(p jsonb,p_source jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;a uuid;t timestamptz;
BEGIN
 IF COALESCE(p->>'grantHash','') !~ '^sha256:[0-9a-f]{64}$' OR COALESCE(p->>'replacementTokenHash','') !~ '^sha256:[0-9a-f]{64}$' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 a:=identity.rotate_session_after_step_up(u,(p->>'ownerRef')::uuid,p->>'passwordHash',(p->>'factorId')::uuid,(p->>'acceptedStep')::bigint,(p->>'sessionId')::uuid,p->>'tokenHash',p->>'replacementTokenHash',p->>'replacementCsrfHash',p->'bindingContext',(p->>'idleExpiresAt')::timestamptz,NULL,NULL,NULL,NULL,NULL);
 PERFORM identity.consume_runtime_audit_attempt();
 IF a IS NULL OR NOT identity.passkey_confirmation_admits_internal(u,jsonb_build_object('action','TRUST_PASSKEY','target_factor_id',p->>'targetFactorId')) THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp();
 INSERT INTO identity.passkey_trust_grant(user_id,session_id,passkey_id,token_hash,issuing_session_token_hash,proof,issued_at,expires_at)
 VALUES(u,(p->>'sessionId')::uuid,(p->>'targetFactorId')::uuid,p->>'grantHash',p->>'replacementTokenHash','PASSWORD_TOTP',t,t+interval '5 minutes');
 PERFORM identity.append_consumer_security_audit_internal(a,'STEP_UP',p_source);
 RETURN true;
END $$;

-- The provider confirmation (identity.complete_social_step_up), unchanged for an authenticator code, a recovery code and a
-- trusted passkey. With a new passkey a serious action is refused CONSUMER_SECURITY_PASSKEY_WAITING (detail: from when it
-- is trusted) and an everyday one leaves the session's last full sign-in proof where it was.
CREATE OR REPLACE FUNCTION identity.complete_social_step_up_v2(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;r jsonb;v_before timestamptz;v_wait timestamptz;
BEGIN
 IF p->>'method'='passkey' THEN
  v_wait:=identity.passkey_trusted_from_internal((SELECT consumer_credential_id FROM identity.consumer_passkey_credential WHERE user_id=u AND credential_id=p->>'credentialId'));
  SELECT last_mfa_at INTO v_before FROM identity.session WHERE session_id=s AND user_id=u;
 END IF;
 r:=identity.complete_social_step_up(p,p_source);
 IF v_wait IS NOT NULL THEN
  IF NOT identity.everyday_action_internal(r->'authorization'->>'action') THEN RAISE EXCEPTION 'CONSUMER_SECURITY_PASSKEY_WAITING' USING DETAIL=to_jsonb(v_wait)#>>'{}';END IF;
  UPDATE identity.session SET last_mfa_at=v_before WHERE session_id=s AND user_id=u;
 END IF;
 RETURN r;
END $$;

-- identity.read_consumer_auth_methods_v3 (0200) with, for each passkey, `trusted_from` (null once trusted); `email_code`
-- among the confirmation methods while emailed codes are on; and `new_passkey_actions`, what this session may do about a
-- new passkey.
CREATE OR REPLACE FUNCTION identity.read_consumer_auth_methods_v4(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;v jsonb;
BEGIN
 v:=identity.read_consumer_auth_methods_v3(p);
 v:=jsonb_set(v,'{methods}',COALESCE((SELECT jsonb_agg(m||jsonb_build_object('trusted_from',CASE WHEN m->>'type'='passkey' THEN identity.passkey_trusted_from_internal((m->>'factor_id')::uuid) END) ORDER BY n)
  FROM jsonb_array_elements(v->'methods') WITH ORDINALITY AS e(m,n)),'[]'::jsonb));
 IF v->>'email_codes'='on' THEN v:=jsonb_set(v,'{available_step_up_methods}',(v->'available_step_up_methods')||'["email_code"]'::jsonb);END IF;
 RETURN v||jsonb_build_object('new_passkey_actions',identity.new_passkey_actions_internal(u,s,(v->'available_step_up_methods') ? 'password_totp',(v->'available_step_up_methods') ? 'provider'));
END $$;

-- The light reader for a notice on any page: the account's new passkeys that this session did not add, and what this
-- session may do about them. {passkeys: [{factor_id, label, created_at, trusted_from, synced}], actions: {trust, remove}}.
-- It takes no lock: the session is checked as it stands (current token, live, an active account), so a page may call it
-- on every load. Its password and provider readings are the account's rows, not the deployment's policy; the sign-in
-- methods' reader answers those exactly.
CREATE OR REPLACE FUNCTION identity.read_new_passkeys(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid;s uuid;
BEGIN
 IF COALESCE(p->>'userId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR COALESCE(p->>'sessionId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR COALESCE(p->>'tokenHash','') !~ '^sha256:[0-9a-f]{64}$' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 u:=(p->>'userId')::uuid;s:=(p->>'sessionId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM identity.session x JOIN identity."user" y ON y.user_id=x.user_id AND y.state='active'
   WHERE x.session_id=s AND x.user_id=u AND x.token_hash=p->>'tokenHash' AND x.revoked_at IS NULL AND x.csrf_token_hash IS NOT NULL
    AND x.idle_expires_at>clock_timestamp() AND LEAST(x.absolute_expires_at,x.created_at+interval '720 hours')>clock_timestamp()) THEN
  RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';
 END IF;
 RETURN jsonb_build_object('passkeys',COALESCE((SELECT jsonb_agg(jsonb_build_object('factor_id',k.consumer_credential_id,'label',k.label,'created_at',k.created_at,
   'trusted_from',w.trusted_from,'synced',k.backed_up) ORDER BY k.created_at,k.consumer_credential_id)
  FROM identity.passkey_wait w JOIN identity.consumer_passkey_credential k ON k.consumer_credential_id=w.passkey_id AND k.user_id=w.user_id AND k.revoked_at IS NULL
  WHERE w.user_id=u AND w.trusted_from>clock_timestamp() AND w.added_in_session<>s),'[]'::jsonb),
  'actions',identity.new_passkey_actions_internal(u,s,
   EXISTS(SELECT 1 FROM identity."user" x WHERE x.user_id=u AND length(btrim(COALESCE(x.password_hash,'')))>0)
    AND EXISTS(SELECT 1 FROM identity.mfa_factor x WHERE x.user_id=u AND x.factor_type='totp' AND x.state='active' AND x.verified_at IS NOT NULL),
   NOT staff.consumer_security_affiliated(u) AND EXISTS(SELECT 1 FROM identity.social_identity x WHERE x.user_id=u AND x.revoked_at IS NULL)));
END $$;

-- "It was me": one new passkey is trusted from now. With p.grantHash, the session's TRUST_PASSKEY permission for this
-- passkey; without one, only from a session whose sign-in was strong and at most 10 minutes old. Answers {trustedFrom}.
CREATE OR REPLACE FUNCTION identity.trust_new_passkey(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;f uuid;w identity.passkey_wait%ROWTYPE;g identity.passkey_trust_grant%ROWTYPE;t timestamptz;v_by text;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'factorId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR (p->>'grantHash' IS NOT NULL AND p->>'grantHash' !~ '^sha256:[0-9a-f]{64}$') THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 f:=(p->>'factorId')::uuid;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 SELECT w0.* INTO w FROM identity.passkey_wait w0 JOIN identity.consumer_passkey_credential k ON k.consumer_credential_id=w0.passkey_id AND k.user_id=w0.user_id AND k.revoked_at IS NULL
  WHERE w0.passkey_id=f AND w0.user_id=u FOR UPDATE OF w0;
 t:=clock_timestamp();
 IF w.passkey_id IS NULL OR w.trusted_from<=t THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF p->>'grantHash' IS NOT NULL THEN
  SELECT * INTO g FROM identity.passkey_trust_grant WHERE token_hash=p->>'grantHash' AND user_id=u AND session_id=s FOR UPDATE;
  IF g.grant_id IS NULL OR g.passkey_id IS DISTINCT FROM f OR g.consumed_at IS NOT NULL OR g.issued_at>t OR g.expires_at<=t
   OR g.issuing_session_token_hash IS DISTINCT FROM p->>'tokenHash' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
  UPDATE identity.passkey_trust_grant SET consumed_at=t WHERE grant_id=g.grant_id;
  v_by:=g.proof;
 ELSE
  -- No further check only right after a strong sign-in: measured from the sign-in itself, never from a later proof.
  IF NOT identity.session_sign_in_strong_internal(s) OR identity.session_signed_in_at_internal(s)<t-identity.new_passkey_vouch_window_internal() THEN
   RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
  v_by:='SIGN_IN';
 END IF;
 UPDATE identity.passkey_wait SET trusted_from=t,vouched_at=t WHERE passkey_id=f;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.NEW_PASSKEY_TRUSTED','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,v_by);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('trustedFrom',t);
END $$;

-- "Remove it": one new passkey removed, and the sessions signed in with it and the one that added it ended. With
-- p.grantHash, the session's REMOVE_AUTH_METHOD permission for this passkey; without one, only from a session whose sign-in
-- was strong. The account keeps a way in (CONSUMER_LAST_METHOD otherwise); every address gets the removal's usual notice.
-- p carries the password path as identity.remove_consumer_auth_method's does. Answers {endedSessions}.
CREATE OR REPLACE FUNCTION identity.remove_new_passkey(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;f uuid;v_actor uuid;v_by text;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'factorId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 f:=(p->>'factorId')::uuid;
 IF p->>'grantHash' IS NOT NULL THEN
  v_actor:=identity.consume_consumer_security_grant_internal(p,'REMOVE_AUTH_METHOD',f,NULL);
  v_by:='GRANT';
 ELSE
  IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true OR NOT identity.session_sign_in_strong_internal(s) THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
  SELECT audit_token INTO v_actor FROM identity."user" WHERE user_id=u;
  v_by:='SIGN_IN';
 END IF;
 PERFORM 1 FROM identity.consumer_passkey_credential WHERE user_id=u ORDER BY consumer_credential_id FOR UPDATE;
 PERFORM 1 FROM identity.mfa_factor WHERE user_id=u ORDER BY mfa_factor_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM identity.consumer_passkey_credential WHERE user_id=u AND consumer_credential_id=f AND revoked_at IS NULL)
  OR identity.passkey_trusted_from_internal(f) IS NULL THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF identity.consumer_social_method_removable_internal(u,f,p->>'passwordHashSnapshot',(p->>'passwordUsable')::boolean,p->'admittedProviders') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_LAST_METHOD';END IF;
 UPDATE identity.consumer_passkey_credential SET revoked_at=clock_timestamp() WHERE user_id=u AND consumer_credential_id=f;
 n:=identity.end_new_passkey_sessions_internal(u,f);
 PERFORM identity.enqueue_consumer_security_notice_internal(u,'METHOD_CHANGED');
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),v_actor::text,'identity.consumer_security.NEW_PASSKEY_REMOVED','identity.consumer_security',
  gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,v_by);
 RETURN jsonb_build_object('endedSessions',n);
END $$;

-- identity.remove_consumer_auth_method, unchanged; removing a passkey that is still new also ends the sessions it let in,
-- as "Remove it" does.
CREATE OR REPLACE FUNCTION identity.remove_consumer_auth_method_v2(p_input jsonb,p_source jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p_input->>'userId')::uuid;f uuid;v_new boolean;r boolean;
BEGIN
 IF COALESCE(p_input->>'factorId','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN f:=(p_input->>'factorId')::uuid;END IF;
 v_new:=identity.passkey_trusted_from_internal(f) IS NOT NULL;
 r:=identity.remove_consumer_auth_method(p_input,p_source);
 IF v_new THEN PERFORM identity.end_new_passkey_sessions_internal(u,f);END IF;
 RETURN r;
END $$;

-- The session's live confirmation code: {codeId}, or NULL. The API ties the code's keyed hash to that id.
CREATE OR REPLACE FUNCTION identity.read_email_confirm_code(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;
BEGIN
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RETURN NULL;END IF;
 RETURN (SELECT jsonb_build_object('codeId',k.code_id) FROM identity.email_confirm_code k
  WHERE k.session_id=s AND k.user_id=u AND k.ended_at IS NULL AND k.expires_at>clock_timestamp());
END $$;

-- Ask for a confirmation code. p: {userId, sessionId, tokenHash, authorization (an everyday action), codeId, codeHash (hex
-- of the keyed hash), envelope (the code sealed under the account's key)}. Answers {status: SENT, expiresAt, resendAfter}
-- or {status: LIMITED}; anything else is refused EMAIL_CODE_INVALID with nothing written. The session is not rotated and
-- its last full sign-in proof is not touched.
CREATE OR REPLACE FUNCTION identity.request_email_confirm_code(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;ch identity.channel_binding%ROWTYPE;t timestamptz;v_last timestamptz;v_day integer;exp timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'codeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR COALESCE(p->>'codeHash','') !~ '^[0-9a-f]{64}$'
  OR core.is_content_envelope(p->'envelope') IS NOT TRUE OR NOT identity.email_confirm_authorization_internal(p->'authorization') THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true OR identity.email_code_state_internal(u) IS DISTINCT FROM 'on'
  OR EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=u AND e.prepared_at IS NOT NULL) THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 -- The code goes to the sign-in address only: it proves this mailbox.
 SELECT b.* INTO ch FROM identity.channel_binding b JOIN identity."user" x ON x.user_id=b.user_id
 WHERE b.user_id=u AND b.channel_type='email' AND b.state='verified' AND b.address_ciphertext=x.email_ciphertext
 ORDER BY b.created_at DESC,b.channel_binding_id DESC LIMIT 1;
 IF ch.channel_binding_id IS NULL THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 t:=clock_timestamp();
 SELECT max(sent_at),count(*) FILTER(WHERE sent_at>t-interval '24 hours') INTO v_last,v_day FROM identity.email_confirm_code WHERE user_id=u;
 IF v_day>=10 OR v_last>t-interval '60 seconds' THEN RETURN jsonb_build_object('status','LIMITED');END IF;
 exp:=t+interval '10 minutes';
 -- A new code ends the session's code before; its mail, if not out yet, is never sent.
 UPDATE identity.email_confirm_code SET ended_at=t,end_reason='REPLACED',payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL,
  mail_dead_at=CASE WHEN mail_sent_at IS NULL AND mail_dead_at IS NULL THEN t ELSE mail_dead_at END
 WHERE session_id=s AND ended_at IS NULL;
 INSERT INTO identity.email_confirm_code(code_id,user_id,session_id,authorization_binding,code_hash,sent_at,expires_at,channel_binding_id,channel_ciphertext,payload_ciphertext,mail_locale)
 VALUES((p->>'codeId')::uuid,u,s,p->'authorization',decode(p->>'codeHash','hex'),t,exp,ch.channel_binding_id,ch.address_ciphertext,p->'envelope',identity.email_code_mail_locale_internal());
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.EMAIL_CONFIRM_CODE_SENT','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,p->'authorization'->>'action');
 RETURN jsonb_build_object('status','SENT','expiresAt',exp,'resendAfter',CASE WHEN v_day+1<10 THEN t+interval '60 seconds' END);
END $$;

-- Confirm with the code. p: {userId, sessionId, tokenHash, codeId, codeHash, grantHash}. The try is counted before the code
-- is compared, under the code row's lock. Answers {status: CONFIRMED, authorization, expiresAt} with the single-use grant
-- for the code's everyday action, bound to the session and its current token like every grant; WRONG; TOO_MANY_TRIES (this
-- try was the fifth wrong one, or the code had none left); or INVALID. A wrong try is kept. The session is not rotated and
-- its last full sign-in proof is not touched, so the code never reopens 0199's window.
CREATE OR REPLACE FUNCTION identity.complete_email_confirm_code(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;k identity.email_confirm_code%ROWTYPE;t timestamptz;exp timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'codeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR COALESCE(p->>'codeHash','') !~ '^[0-9a-f]{64}$'
  OR COALESCE(p->>'grantHash','') !~ '^sha256:[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status','INVALID');END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true OR identity.email_code_state_internal(u) IS DISTINCT FROM 'on' THEN RETURN jsonb_build_object('status','INVALID');END IF;
 SELECT * INTO k FROM identity.email_confirm_code WHERE code_id=(p->>'codeId')::uuid AND user_id=u AND session_id=s AND ended_at IS NULL FOR UPDATE;
 t:=clock_timestamp();
 IF k.code_id IS NULL OR k.expires_at<=t THEN RETURN jsonb_build_object('status','INVALID');END IF;
 IF k.tries>=5 THEN RETURN jsonb_build_object('status','TOO_MANY_TRIES');END IF;
 UPDATE identity.email_confirm_code SET tries=tries+1 WHERE code_id=k.code_id;
 IF NOT identity.email_code_hash_matches_internal(k.code_hash,decode(p->>'codeHash','hex')) THEN
  IF k.tries+1>=5 THEN
   UPDATE identity.email_confirm_code SET ended_at=t,end_reason='TOO_MANY_TRIES',payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL,
    mail_dead_at=CASE WHEN mail_sent_at IS NULL AND mail_dead_at IS NULL THEN t ELSE mail_dead_at END WHERE code_id=k.code_id;
   RETURN jsonb_build_object('status','TOO_MANY_TRIES');
  END IF;
  RETURN jsonb_build_object('status','WRONG');
 END IF;
 UPDATE identity.email_confirm_code SET ended_at=t,end_reason='USED',payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL,
  mail_dead_at=CASE WHEN mail_sent_at IS NULL AND mail_dead_at IS NULL THEN t ELSE mail_dead_at END WHERE code_id=k.code_id;
 exp:=t+interval '5 minutes';
 PERFORM identity.insert_consumer_grant_internal(u,s,p->>'grantHash',k.authorization_binding,exp);
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.EMAIL_CONFIRM_CODE_USED','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,k.authorization_binding->>'action');
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('status','CONFIRMED','authorization',k.authorization_binding,'expiresAt',exp);
END $$;

-- 0200's mail claim first; then the next confirmation code's mail, leased to the caller, given up on the way when its code
-- has ended or run out, its address is no longer the verified sign-in one it was queued for, emailed codes were switched
-- off, or the account is held or being erased. An account somebody else holds is skipped and tried on the next pass.
CREATE OR REPLACE FUNCTION identity.claim_email_sign_in_mail_v2(p_lease integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;candidate record;k identity.email_confirm_code%ROWTYPE;l uuid;t timestamptz;
BEGIN
 r:=identity.claim_email_sign_in_mail(p_lease);
 IF r IS NOT NULL THEN RETURN r;END IF;
 FOR candidate IN SELECT q.code_id,q.user_id FROM identity.email_confirm_code q
   WHERE q.mail_sent_at IS NULL AND q.mail_dead_at IS NULL AND q.available_at<=clock_timestamp() AND (q.lease_until IS NULL OR q.lease_until<=clock_timestamp())
   ORDER BY q.available_at,q.sent_at,q.code_id LIMIT 64 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('identity:security-subject:'||candidate.user_id::text,0)) THEN CONTINUE;END IF;
  SELECT * INTO k FROM identity.email_confirm_code q WHERE q.code_id=candidate.code_id AND q.mail_sent_at IS NULL AND q.mail_dead_at IS NULL
   AND q.available_at<=clock_timestamp() AND (q.lease_until IS NULL OR q.lease_until<=clock_timestamp()) FOR UPDATE SKIP LOCKED;
  IF k.code_id IS NULL THEN CONTINUE;END IF;
  t:=clock_timestamp();
  IF k.ended_at IS NOT NULL OR k.expires_at<=t OR k.payload_ciphertext IS NULL OR identity.read_account_security_hold(k.user_id)
   OR identity.email_code_state_internal(k.user_id) IS DISTINCT FROM 'on'
   OR EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=k.user_id AND e.prepared_at IS NOT NULL)
   OR NOT EXISTS(SELECT 1 FROM identity.channel_binding b WHERE b.channel_binding_id=k.channel_binding_id AND b.user_id=k.user_id AND b.state='verified'
    AND b.channel_type='email' AND b.address_ciphertext=k.channel_ciphertext) THEN
   UPDATE identity.email_confirm_code SET mail_dead_at=t,payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL WHERE code_id=k.code_id;
   CONTINUE;
  END IF;
  l:=gen_random_uuid();
  UPDATE identity.email_confirm_code SET lease_id=l,lease_until=clock_timestamp()+(p_lease*interval '1 millisecond'),attempts=attempts+1 WHERE code_id=k.code_id;
  RETURN jsonb_build_object('mailId',k.code_id,'leaseId',l,'userId',k.user_id,'kind','CONFIRM_CODE','codeId',k.code_id,'channelId',k.channel_binding_id,
   'channelType','email','addressCiphertext',k.channel_ciphertext,'payload',k.payload_ciphertext,'happenedAt',k.sent_at,'expiresAt',k.expires_at,'mail_locale',k.mail_locale);
 END LOOP;
 RETURN NULL;
END $$;

-- The worker's report on one leased mail, of either queue: a confirmation code's mail is settled here, any other by 0200's.
CREATE OR REPLACE FUNCTION identity.finish_email_sign_in_mail_v2(p_mail uuid,p_lease uuid,p_sent boolean,p_retry integer,p_max integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k identity.email_confirm_code%ROWTYPE;t timestamptz;v_dead boolean;
BEGIN
 SELECT * INTO k FROM identity.email_confirm_code WHERE code_id=p_mail FOR UPDATE;
 IF k.code_id IS NULL THEN RETURN identity.finish_email_sign_in_mail(p_mail,p_lease,p_sent,p_retry,p_max);END IF;
 IF p_sent IS NULL OR p_retry IS NULL OR p_retry NOT BETWEEN 1000 AND 3600000 OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 5 THEN RETURN false;END IF;
 t:=clock_timestamp();
 IF k.lease_id IS DISTINCT FROM p_lease OR k.mail_sent_at IS NOT NULL OR k.mail_dead_at IS NOT NULL OR k.lease_until<=t THEN RETURN false;END IF;
 v_dead:=NOT p_sent AND k.attempts>=p_max;
 UPDATE identity.email_confirm_code SET mail_sent_at=CASE WHEN p_sent THEN t END,mail_dead_at=CASE WHEN v_dead THEN t END,
  payload_ciphertext=CASE WHEN p_sent OR v_dead THEN NULL ELSE payload_ciphertext END,
  available_at=t+(p_retry*interval '1 millisecond'),lease_id=NULL,lease_until=NULL WHERE code_id=p_mail;
 RETURN true;
END $$;

-- 0200's sweeper, then this step's: confirmation codes that can no longer be used lose their sealed copy, codes older than
-- 24 hours (the daily limit's reach) go, and permissions and enrollment marks go 24 hours after they ended. How many rows
-- it removed.
CREATE OR REPLACE FUNCTION identity.prune_email_sign_in_v2(p_batch integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;m integer;t timestamptz:=clock_timestamp();
BEGIN
 n:=identity.prune_email_sign_in(p_batch);
 UPDATE identity.email_confirm_code q SET payload_ciphertext=NULL,mail_dead_at=t,lease_id=NULL,lease_until=NULL
 WHERE q.code_id IN(SELECT x.code_id FROM identity.email_confirm_code x WHERE x.mail_sent_at IS NULL AND x.mail_dead_at IS NULL
  AND (x.ended_at IS NOT NULL OR x.expires_at<=t) ORDER BY x.code_id LIMIT p_batch FOR UPDATE SKIP LOCKED);
 DELETE FROM identity.email_confirm_code WHERE code_id IN(SELECT code_id FROM identity.email_confirm_code
  WHERE sent_at<=t-interval '24 hours' ORDER BY sent_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 DELETE FROM identity.passkey_trust_grant WHERE grant_id IN(SELECT grant_id FROM identity.passkey_trust_grant
  WHERE expires_at<=t-interval '24 hours' ORDER BY expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 DELETE FROM identity.passkey_wait_grant WHERE step_up_grant_id IN(SELECT step_up_grant_id FROM identity.passkey_wait_grant
  WHERE created_at<=t-interval '24 hours' ORDER BY created_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 RETURN n;
END $$;

-- The account's export: each passkey born new, the session that added it, and from when it was trusted (and whether
-- someone said "It was me"). No code, no hash, no sealed mail, no permission.
CREATE OR REPLACE FUNCTION identity.read_data_export_new_passkeys(p_export_id uuid,p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=identity.data_export_lease_user(p_export_id,p_worker);
BEGIN
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('passkey_id',w.passkey_id,'added_in_session',w.added_in_session,'created_at',w.created_at,
  'trusted_from',w.trusted_from,'vouched_at',w.vouched_at) ORDER BY w.created_at,w.passkey_id) FROM identity.passkey_wait w WHERE w.user_id=u),'[]'::jsonb);
END $$;

REVOKE ALL ON identity.passkey_wait,identity.passkey_wait_grant,identity.passkey_trust_grant,identity.email_confirm_code
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.new_passkey_wait_internal(),identity.new_passkey_vouch_window_internal(),identity.everyday_action_internal(text),
 identity.email_confirm_authorization_internal(jsonb),identity.passkey_trusted_from_internal(uuid),identity.session_sign_in_strong_internal(uuid),
 identity.session_signed_in_at_internal(uuid),identity.new_passkey_actions_internal(uuid,uuid,boolean,boolean),identity.end_new_passkey_sessions_internal(uuid,uuid),
 identity.passkey_confirmation_admits_internal(uuid,jsonb),identity.grant_passkey_after_sign_in_v2(jsonb,jsonb),
 identity.begin_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb),identity.complete_consumer_passkey_enrollment_v3(jsonb,jsonb,jsonb),
 identity.begin_consumer_security_step_up_v2(jsonb),identity.complete_consumer_security_step_up_v2(jsonb,jsonb),identity.rotate_passkey_trust_step_up(jsonb,jsonb),
 identity.complete_social_step_up_v2(jsonb,jsonb),identity.read_consumer_auth_methods_v4(jsonb),identity.read_new_passkeys(jsonb),
 identity.trust_new_passkey(jsonb,jsonb),identity.remove_new_passkey(jsonb,jsonb),identity.remove_consumer_auth_method_v2(jsonb,jsonb),
 identity.read_email_confirm_code(jsonb),identity.request_email_confirm_code(jsonb,jsonb),identity.complete_email_confirm_code(jsonb,jsonb),
 identity.claim_email_sign_in_mail_v2(integer),identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer),identity.prune_email_sign_in_v2(integer),
 identity.read_data_export_new_passkeys(uuid,uuid)
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;

-- The tables and functions belong to the identity owner of 0200's tables and functions (the owner of 0079's settings
-- reader); the step refuses to apply where that owner could not run what the functions run.
-- n1: reviewed sets the owners of the four tables and twenty-nine functions this step creates and checks what that owner may run; the release before uses none of them
DO $new_passkey_wait_owner$
DECLARE v_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.read_email_settings(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.passkey_wait','identity.passkey_wait_grant','identity.passkey_trust_grant','identity.email_confirm_code'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.new_passkey_wait_internal()','identity.new_passkey_vouch_window_internal()','identity.everyday_action_internal(text)',
    'identity.email_confirm_authorization_internal(jsonb)','identity.passkey_trusted_from_internal(uuid)','identity.session_sign_in_strong_internal(uuid)',
    'identity.session_signed_in_at_internal(uuid)','identity.new_passkey_actions_internal(uuid,uuid,boolean,boolean)','identity.end_new_passkey_sessions_internal(uuid,uuid)',
    'identity.passkey_confirmation_admits_internal(uuid,jsonb)','identity.grant_passkey_after_sign_in_v2(jsonb,jsonb)',
    'identity.begin_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)','identity.complete_consumer_passkey_enrollment_v3(jsonb,jsonb,jsonb)',
    'identity.begin_consumer_security_step_up_v2(jsonb)','identity.complete_consumer_security_step_up_v2(jsonb,jsonb)','identity.rotate_passkey_trust_step_up(jsonb,jsonb)',
    'identity.complete_social_step_up_v2(jsonb,jsonb)','identity.read_consumer_auth_methods_v4(jsonb)','identity.read_new_passkeys(jsonb)',
    'identity.trust_new_passkey(jsonb,jsonb)','identity.remove_new_passkey(jsonb,jsonb)','identity.remove_consumer_auth_method_v2(jsonb,jsonb)',
    'identity.read_email_confirm_code(jsonb)','identity.request_email_confirm_code(jsonb,jsonb)','identity.complete_email_confirm_code(jsonb,jsonb)',
    'identity.claim_email_sign_in_mail_v2(integer)','identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer)','identity.prune_email_sign_in_v2(integer)',
    'identity.read_data_export_new_passkeys(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.assert_session_current(uuid,uuid,text)','identity.read_account_security_hold(uuid)',
    'identity.lock_consumer_challenges_internal(integer)','identity.append_consumer_passkey_audit_internal(uuid,text,jsonb)','identity.append_consumer_security_audit_internal(uuid,text,jsonb)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)','staff.consumer_security_affiliated(uuid)',
    'identity.rotate_session_after_step_up(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamp with time zone,uuid,text,text,uuid,timestamp with time zone)',
    'identity.valid_consumer_authorization_internal(jsonb)','identity.insert_consumer_grant_internal(uuid,uuid,text,jsonb,timestamp with time zone)',
    'identity.consume_consumer_security_grant_internal(jsonb,text,uuid,text)','identity.consumer_social_method_removable_internal(uuid,uuid,text,boolean,jsonb)',
    'identity.enqueue_consumer_security_notice_internal(uuid,text)','identity.grant_passkey_after_sign_in(jsonb,jsonb)',
    'identity.begin_consumer_passkey_enrollment(jsonb,jsonb,jsonb)','identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)',
    'identity.complete_social_step_up(jsonb,jsonb)','identity.read_consumer_auth_methods_v3(jsonb)','identity.remove_consumer_auth_method(jsonb,jsonb)',
    'identity.email_code_state_internal(uuid)','identity.email_code_mail_locale_internal()','identity.email_code_hash_matches_internal(bytea,bytea)',
    'identity.email_code_assert_source_internal(jsonb)','identity.claim_email_sign_in_mail(integer)','identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer)',
    'identity.prune_email_sign_in(integer)','identity.data_export_lease_user(uuid,uuid)','core.is_content_envelope(jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NEW_PASSKEY_WAIT_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.session','identity."user"','identity.channel_binding','identity.account_security_hold','identity.account_erasure_request',
    'identity.consumer_security_challenge','identity.consumer_passkey_credential','identity.consumer_passkey_subject','identity.session_sign_in_step',
    'identity.step_up_grant','identity.email_code_grant','identity.mfa_factor','identity.social_identity'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner,v_name,'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NEW_PASSKEY_WAIT_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner,'identity.session','UPDATE') OR NOT pg_catalog.has_table_privilege(v_owner,'identity.consumer_security_challenge','INSERT,UPDATE,DELETE')
   OR NOT pg_catalog.has_table_privilege(v_owner,'identity.consumer_passkey_credential','UPDATE') OR NOT pg_catalog.has_table_privilege(v_owner,'identity.email_code_grant','INSERT') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='NEW_PASSKEY_WAIT_OWNER_UNABLE';
  END IF;
END
$new_passkey_wait_owner$;

-- The API's authorization login, on the signed-in person's own request.
GRANT EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in_v2(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.begin_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_consumer_passkey_enrollment_v3(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.begin_consumer_security_step_up_v2(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_consumer_security_step_up_v2(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.rotate_passkey_trust_step_up(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_social_step_up_v2(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v4(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_new_passkeys(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.trust_new_passkey(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.remove_new_passkey(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.remove_consumer_auth_method_v2(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_email_confirm_code(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.request_email_confirm_code(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_email_confirm_code(jsonb,jsonb) TO debateai_authorization_runtime;
-- The cross-account marker: the mail worker and its sweeper on the API's timer.
GRANT EXECUTE ON FUNCTION identity.claim_email_sign_in_mail_v2(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.prune_email_sign_in_v2(integer) TO debateai_rls_all_accounts;
-- The export worker reads the new passkeys of the account it exports.
GRANT EXECUTE ON FUNCTION identity.read_data_export_new_passkeys(uuid,uuid) TO debateai_data_export_worker;
