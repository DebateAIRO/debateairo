-- 0200 · Sign in with an emailed code (migrations/lineage/README.md "Sign in with an emailed code (0200)").
--
-- Plain words. After the right email and password, on a device that holds no passkey for the account, the second step
-- may now be a 6-digit code we email to the account's sign-in address. The code works for 10 minutes, only in the
-- browser that typed the password (the sign-in's existing browser binding), and only after a password: never after a
-- Google, Apple, Facebook or X first step, whose mailbox is often that same provider account. Every sign-in finished
-- with a code sends a "new sign-in" mail to every verified address of the account. Emailed codes are on for every
-- account unless it switched them off in Settings; switching them off needs only the signed-in session, switching them
-- back on needs a fresh confirmation with a passkey or with password and authenticator code. Staff and former staff
-- accounts are never offered a code, as they are never offered the recovery permit (0188) or a provider confirmation.
--
-- The step also writes down, for every new session, which second step signed it in, so a later step can tell a
-- passkey added in a session signed in with an emailed code. A session made by the release before has no row.
--
--   identity.email_code_setting       one row per account that used the switch; no row means on.
--   identity.email_sign_in_code       one row per code sent: a keyed hash of the code (never the code), its sign-in,
--                                     its 10 minutes, its tries and how it ended. Kept 24 hours for the daily limit.
--   identity.email_sign_in_mail       the mails to send: the code to the sign-in address (the code sealed under the
--                                     account's own key, erased once sent or useless) and the "new sign-in" notice to
--                                     every verified address. Leased and retried like 0188's.
--   identity.email_code_grant         the single-use permission to switch emailed codes back on, earned by a passkey
--                                     or by password and authenticator code, bound to the session and its token as
--                                     identity.step_up_grant is. Kept apart from identity.step_up_grant, whose action
--                                     CHECK an earlier step's digest pins (see the n1 note below).
--   identity.session_sign_in_step     one row per session made through this step's functions: its first step, its
--                                     second step and, for a passkey, which one. Written in the same transaction as
--                                     the session, by the database, from the function that ran; no login can write it.
--
-- The limits are the database's own: at most 5 tries per code (the try is counted before the code is compared, under
-- the code row's lock, so a burst of parallel tries cannot pass 5), at most 3 codes per sign-in, at least 60 seconds
-- between two codes, at most 10 codes per account in any 24 hours. A new code ends the one before. Sending a code moves
-- the sign-in's end to the code's end, 10 minutes after the send, and never past 20 minutes after the sign-in began.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
-- n1: keeps-verifier
--   expand          five new tables and twenty-nine new functions; nothing older is altered, dropped, renamed, revoked or
--                   replaced. Where an earlier function must answer differently (the sign-in methods offered, a
--                   sign-in made without another method, the sign-in methods of Settings) a new function stands beside
--                   it and the release before keeps calling the old one. The existing completions of a sign-in are
--                   called unchanged by new wrappers that write the sign-in step afterwards. No CHECK of an earlier
--                   table is widened: a new notice kind on identity.consumer_security_notice or a new action on
--                   identity.step_up_grant would change what 0112's and 0115's digests recorded, which only an
--                   amendment row can carry, and a release already out refuses an amendment from a step it does not
--                   know, which would make this a stop-first upload. The new notice and the new permission therefore
--                   have tables of their own.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.

CREATE TABLE IF NOT EXISTS identity.email_code_setting (
 user_id uuid PRIMARY KEY REFERENCES identity."user" ON DELETE CASCADE,
 enabled boolean NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS identity.email_sign_in_code (
 code_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- No reference: the daily limit counts a code for 24 hours whatever becomes of its sign-in.
 login_challenge_id uuid NOT NULL,
 -- HMAC-SHA-256 under a key only the API holds, over the sign-in and the code: a million codes cannot be tried here.
 code_hash bytea NOT NULL CHECK(octet_length(code_hash)=32),
 sent_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 -- Tries counted before the code is compared, the right one included.
 tries integer NOT NULL DEFAULT 0 CHECK(tries BETWEEN 0 AND 5),
 ended_at timestamptz,
 end_reason text CHECK(end_reason IN('USED','REPLACED','TOO_MANY_TRIES','SWITCHED_OFF')),
 CHECK(expires_at>sent_at AND expires_at<=sent_at+interval '10 minutes'),
 CHECK((ended_at IS NULL)=(end_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS email_sign_in_code_challenge ON identity.email_sign_in_code(login_challenge_id,sent_at);
CREATE INDEX IF NOT EXISTS email_sign_in_code_user ON identity.email_sign_in_code(user_id,sent_at);
-- At most one code of a sign-in not ended: a new one ends the one before.
CREATE UNIQUE INDEX IF NOT EXISTS email_sign_in_code_one_open ON identity.email_sign_in_code(login_challenge_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS identity.email_sign_in_mail (
 mail_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN('CODE','NEW_SIGN_IN')),
 code_id uuid REFERENCES identity.email_sign_in_code ON DELETE CASCADE,
 channel_binding_id uuid NOT NULL REFERENCES identity.channel_binding ON DELETE CASCADE,
 -- The address as it was sealed when the mail was queued; a mail is sent only while the address is still that one.
 channel_ciphertext jsonb NOT NULL,
 -- The code, sealed under the account's own key. Erased when the mail is sent, given up, or the code is no longer usable.
 payload_ciphertext jsonb CHECK(payload_ciphertext IS NULL OR core.is_content_envelope(payload_ciphertext)),
 happened_at timestamptz NOT NULL,
 mail_locale text NOT NULL CHECK(mail_locale IN('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr','en-US','en-GB')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_id uuid,
 lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 sent_at timestamptz,
 dead_at timestamptz,
 CHECK((kind='CODE')=(code_id IS NOT NULL)),
 CHECK(kind='CODE' OR payload_ciphertext IS NULL),
 CHECK(sent_at IS NULL OR dead_at IS NULL),
 CHECK((sent_at IS NULL AND dead_at IS NULL) OR payload_ciphertext IS NULL)
);
CREATE INDEX IF NOT EXISTS email_sign_in_mail_due ON identity.email_sign_in_mail(available_at,created_at,mail_id) WHERE sent_at IS NULL AND dead_at IS NULL;
CREATE INDEX IF NOT EXISTS email_sign_in_mail_user ON identity.email_sign_in_mail(user_id,created_at);
CREATE INDEX IF NOT EXISTS email_sign_in_mail_code ON identity.email_sign_in_mail(code_id) WHERE code_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS identity.email_code_grant (
 grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES identity.session ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS email_code_grant_user ON identity.email_code_grant(user_id,issued_at);

CREATE TABLE IF NOT EXISTS identity.session_sign_in_step (
 session_id uuid PRIMARY KEY REFERENCES identity.session ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- PASSWORD or PROVIDER: the first step of a two-step sign-in. PASSKEY: a passkey alone. SIGN_UP: the end of sign-up.
 -- RECOVERY: /recover's enrol-only step.
 first_step text NOT NULL CHECK(first_step IN('PASSWORD','PROVIDER','PASSKEY','SIGN_UP','RECOVERY')),
 -- NEW_PASSKEY and NEW_TOTP: the session came with a sign-in method set up in the same step (sign-up, recovery).
 second_step text NOT NULL CHECK(second_step IN('PASSKEY','TOTP','RECOVERY_CODE','EMAIL_CODE','NEW_PASSKEY','NEW_TOTP')),
 -- The passkey (identity.consumer_passkey_credential.consumer_credential_id) for PASSKEY and NEW_PASSKEY.
 passkey_id uuid,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((second_step IN('PASSKEY','NEW_PASSKEY'))=(passkey_id IS NOT NULL)),
 CHECK(first_step<>'PASSKEY' OR second_step='PASSKEY'),
 CHECK(second_step<>'EMAIL_CODE' OR first_step='PASSWORD'),
 CHECK((first_step IN('SIGN_UP','RECOVERY'))=(second_step IN('NEW_PASSKEY','NEW_TOTP')))
);
CREATE INDEX IF NOT EXISTS session_sign_in_step_user ON identity.session_sign_in_step(user_id,recorded_at);
-- A row says what signed a session in; nothing changes it afterwards. It leaves with its session or its account.
CREATE TRIGGER session_sign_in_step_immutable BEFORE UPDATE ON identity.session_sign_in_step
 FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

SELECT core.install_truncate_guard('identity.email_code_setting');
SELECT core.install_truncate_guard('identity.email_sign_in_code');
SELECT core.install_truncate_guard('identity.email_sign_in_mail');
SELECT core.install_truncate_guard('identity.email_code_grant');
SELECT core.install_truncate_guard('identity.session_sign_in_step');

-- Whether the account may sign in with an emailed code: 'on', 'off' (switched off), or 'not_offered' (no password, no
-- verified sign-in address, or an account that is or was staff).
CREATE OR REPLACE FUNCTION identity.email_code_state_internal(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN NOT EXISTS(SELECT 1 FROM identity."user" u JOIN identity.channel_binding c ON c.user_id=u.user_id
    WHERE u.user_id=p_user AND u.password_hash IS NOT NULL AND length(btrim(u.password_hash))>0
     AND c.channel_type='email' AND c.state='verified' AND c.address_ciphertext=u.email_ciphertext)
   OR staff.consumer_security_affiliated(p_user) THEN 'not_offered'
  WHEN COALESCE((SELECT s.enabled FROM identity.email_code_setting s WHERE s.user_id=p_user),true) THEN 'on'
  ELSE 'off' END
$$;

-- The language of the mails queued in this transaction: the request's, else English.
CREATE OR REPLACE FUNCTION identity.email_code_mail_locale_internal() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN current_setting('debateai.mail_locale',true) IN('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr','en-US','en-GB')
  THEN current_setting('debateai.mail_locale',true) ELSE 'en' END
$$;

-- Two 32-byte keyed hashes compared byte by byte to the end, whatever byte differs first.
CREATE OR REPLACE FUNCTION identity.email_code_hash_matches_internal(a bytea,b bytea) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE(octet_length(a)=32 AND octet_length(b)=32
  AND (SELECT bit_or(get_byte(a,i) # get_byte(b,i)) FROM generate_series(0,31) AS i)=0,false)
$$;

-- The same refusal for every audit source that is not the audit hasher's shape, as 0199 checks it.
CREATE OR REPLACE FUNCTION identity.email_code_assert_source_internal(p_source jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_source) IS DISTINCT FROM 'object'
 OR p_source<>jsonb_build_object('ipArgon2id',p_source->>'ipArgon2id','userAgentArgon2id',p_source->>'userAgentArgon2id')
 OR COALESCE(p_source->>'ipArgon2id','') !~ '^argon2id-audit:v1:[0-9a-f]{64}$' OR COALESCE(p_source->>'userAgentArgon2id','') !~ '^argon2id-audit:v1:[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'CONSUMER_SECURITY_AUDIT_INVALID';END IF;
END $$;

-- The one writer of identity.session_sign_in_step, for a session this transaction made. Only the functions below call it.
CREATE OR REPLACE FUNCTION identity.record_session_sign_in_internal(p_session uuid,p_first text,p_second text,p_passkey uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO identity.session_sign_in_step(session_id,user_id,first_step,second_step,passkey_id)
 SELECT s.session_id,s.user_id,p_first,p_second,p_passkey FROM identity.session s WHERE s.session_id=p_session AND s.revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_SIGN_IN_STEP_INVALID';END IF;
END $$;

-- What signed a session in: {firstStep, secondStep, passkeyId, recordedAt}, or NULL for a session made by an older
-- release or without one of this step's functions. For the database's own later steps; no login may call it.
CREATE OR REPLACE FUNCTION identity.read_session_sign_in_step_internal(p_session uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('firstStep',first_step,'secondStep',second_step,'passkeyId',passkey_id,'recordedAt',recorded_at)
 FROM identity.session_sign_in_step WHERE session_id=p_session
$$;

-- identity.read_secure_login_identity with `email_code` among the methods offered after the password, and an account
-- whose only way in is an emailed code admitted. The release before keeps calling the older reader.
CREATE OR REPLACE FUNCTION identity.read_secure_login_identity_v2(p_email bytea) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('userId',u.user_id,'ownerRef',u.owner_ref,'auditToken',u.audit_token,'passwordHash',u.password_hash,
 'factorId',f.mfa_factor_id,'secretCiphertext',f.secret_ciphertext,'lastAcceptedStep',f.last_accepted_step,
 'availableMethods',to_jsonb(array_remove(ARRAY[
 CASE WHEN EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=u.user_id AND k.revoked_at IS NULL) THEN 'passkey' END,
 CASE WHEN f.mfa_factor_id IS NOT NULL THEN 'totp' END,
 CASE WHEN EXISTS(SELECT 1 FROM identity.recovery_code r WHERE r.user_id=u.user_id AND r.consumed_at IS NULL AND r.revoked_at IS NULL) THEN 'recovery_code' END,
 CASE WHEN identity.email_code_state_internal(u.user_id)='on' THEN 'email_code' END],NULL)))
 FROM identity."user" u LEFT JOIN LATERAL (SELECT mfa_factor_id,secret_ciphertext,last_accepted_step FROM identity.mfa_factor
 WHERE user_id=u.user_id AND factor_type='totp' AND state='active' ORDER BY created_at DESC,mfa_factor_id DESC LIMIT 1) f ON true
 WHERE u.email_blind_index=p_email AND u.state='active' AND NOT COALESCE((SELECT held FROM identity.account_security_hold WHERE user_id=u.user_id),false)
 AND (f.mfa_factor_id IS NOT NULL OR EXISTS(SELECT 1 FROM identity.consumer_passkey_credential k WHERE k.user_id=u.user_id AND k.revoked_at IS NULL)
 OR EXISTS(SELECT 1 FROM identity.recovery_code r WHERE r.user_id=u.user_id AND r.consumed_at IS NULL AND r.revoked_at IS NULL)
 OR identity.email_code_state_internal(u.user_id)='on');
$$;

-- identity.create_login_challenge_with_audit, unchanged for an account with another method, and for an account whose
-- only way in is an emailed code the same password check, row and audit row with no authenticator app.
CREATE OR REPLACE FUNCTION identity.create_login_challenge_v2(
  p_user_id uuid,p_owner_ref uuid,p_password_hash text,p_factor_id uuid,
  p_challenge_id uuid,p_challenge_token_hash text,p_binding_hash text,
  p_occurred_at timestamptz,p_expires_at timestamptz,p_source_context jsonb
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_account record;v_valid boolean;v_now timestamptz;
BEGIN
 SELECT * INTO v_account FROM identity.lock_account_t9_internal(p_user_id,true);
 IF identity.login_method_current_internal(p_user_id,p_factor_id) THEN
  RETURN identity.create_login_challenge_with_audit(p_user_id,p_owner_ref,p_password_hash,p_factor_id,p_challenge_id,p_challenge_token_hash,p_binding_hash,p_occurred_at,p_expires_at,p_source_context);
 END IF;
 v_now:=clock_timestamp();
 v_valid:=COALESCE(v_account.audit_token IS NOT NULL AND v_account.owner_ref=p_owner_ref AND v_account.password_hash=p_password_hash
  AND p_factor_id IS NULL AND identity.email_code_state_internal(p_user_id)='on' AND p_expires_at>v_now,false);
 IF v_valid THEN
  INSERT INTO identity.login_challenge(login_challenge_id,user_id,mfa_factor_id,token_hash,binding_hash,password_hash_snapshot,created_at,expires_at,consumed_at)
  VALUES(p_challenge_id,p_user_id,NULL,p_challenge_token_hash,p_binding_hash,p_password_hash,v_now,p_expires_at,NULL);
 END IF;
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.append_runtime_audit_event_internal(
  CASE WHEN v_valid THEN v_account.audit_token ELSE gen_random_uuid() END,'identity.login.password_verified',
  CASE WHEN v_valid THEN p_challenge_id ELSE NULL END,clock_timestamp(),
  p_source_context,CASE WHEN v_valid THEN 'ALLOW' ELSE 'DENY' END,v_valid,
  CASE WHEN v_valid THEN NULL ELSE 'AUTH_CREDENTIALS_INVALID' END);
 RETURN v_valid;
END $$;

-- The sign-in an emailed code may finish, before the API makes the code: {userId, challengeId}, or NULL. A live,
-- unspent sign-in that began with this account's current password, bound to this browser, of an active account that
-- is not held, not in a recovery, not being erased, with emailed codes on.
CREATE OR REPLACE FUNCTION identity.read_email_code_challenge(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('userId',c.user_id,'challengeId',c.login_challenge_id,'auditToken',u.audit_token)
 FROM identity.login_challenge c JOIN identity."user" u ON u.user_id=c.user_id AND u.state='active'
 WHERE c.token_hash=p->>'challengeHash' AND c.binding_hash=p->>'bindingHash' AND c.first_step='PASSWORD'
  AND c.consumed_at IS NULL AND c.expires_at>clock_timestamp() AND c.password_hash_snapshot IS NOT DISTINCT FROM u.password_hash
  AND NOT COALESCE((SELECT held FROM identity.account_security_hold WHERE user_id=u.user_id),false)
  AND NOT EXISTS(SELECT 1 FROM identity.consumer_recovery_gate g WHERE g.user_id=u.user_id AND g.active)
  AND NOT EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=u.user_id AND e.prepared_at IS NOT NULL)
  AND identity.email_code_state_internal(u.user_id)='on'
$$;

-- The sign-in and its account as identity.read_email_code_challenge admits them, locked: the account's locks first,
-- then the sign-in's row. NULL when anything does not hold.
CREATE OR REPLACE FUNCTION identity.lock_email_code_challenge_internal(p jsonb) RETURNS identity.login_challenge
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
  OR EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=u AND e.prepared_at IS NOT NULL)
  OR identity.email_code_state_internal(u) IS DISTINCT FROM 'on' THEN RETURN NULL;END IF;
 RETURN c;
END $$;

-- Ask for a code. p: {challengeHash, bindingHash, codeId, mailId, codeHash (hex of the keyed hash), envelope (the code
-- sealed under the account's key)}. Answers {status: SENT, expiresAt, resendAfter} or {status: LIMITED}; anything
-- else is refused EMAIL_CODE_INVALID with nothing written.
CREATE OR REPLACE FUNCTION identity.request_email_sign_in_code(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c identity.login_challenge%ROWTYPE;ch identity.channel_binding%ROWTYPE;t timestamptz;v_last timestamptz;v_count integer;v_day integer;exp timestamptz;v_actor uuid;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'codeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR COALESCE(p->>'mailId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR COALESCE(p->>'codeHash','') !~ '^[0-9a-f]{64}$' OR core.is_content_envelope(p->'envelope') IS NOT TRUE THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 c:=identity.lock_email_code_challenge_internal(p);
 IF c.login_challenge_id IS NULL THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 -- The code goes to the sign-in address only: it proves this mailbox.
 SELECT b.* INTO ch FROM identity.channel_binding b JOIN identity."user" u ON u.user_id=b.user_id
 WHERE b.user_id=c.user_id AND b.channel_type='email' AND b.state='verified' AND b.address_ciphertext=u.email_ciphertext
 ORDER BY b.created_at DESC,b.channel_binding_id DESC LIMIT 1;
 IF ch.channel_binding_id IS NULL THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 t:=clock_timestamp();
 SELECT max(sent_at),count(*) INTO v_last,v_count FROM identity.email_sign_in_code WHERE login_challenge_id=c.login_challenge_id;
 SELECT count(*) INTO v_day FROM identity.email_sign_in_code WHERE user_id=c.user_id AND sent_at>t-interval '24 hours';
 IF v_count>=3 OR v_day>=10 OR v_last>t-interval '60 seconds' THEN RETURN jsonb_build_object('status','LIMITED');END IF;
 exp:=LEAST(t+interval '10 minutes',c.created_at+interval '20 minutes');
 IF exp<=t THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 -- A new code ends the one before; its mail, if not out yet, is never sent.
 UPDATE identity.email_sign_in_mail SET payload_ciphertext=NULL,dead_at=t,lease_id=NULL,lease_until=NULL
 WHERE code_id IN(SELECT code_id FROM identity.email_sign_in_code WHERE login_challenge_id=c.login_challenge_id AND ended_at IS NULL) AND sent_at IS NULL AND dead_at IS NULL;
 UPDATE identity.email_sign_in_code SET ended_at=t,end_reason='REPLACED' WHERE login_challenge_id=c.login_challenge_id AND ended_at IS NULL;
 INSERT INTO identity.email_sign_in_code(code_id,user_id,login_challenge_id,code_hash,sent_at,expires_at)
 VALUES((p->>'codeId')::uuid,c.user_id,c.login_challenge_id,decode(p->>'codeHash','hex'),t,exp);
 INSERT INTO identity.email_sign_in_mail(mail_id,user_id,kind,code_id,channel_binding_id,channel_ciphertext,payload_ciphertext,happened_at,mail_locale)
 VALUES((p->>'mailId')::uuid,c.user_id,'CODE',(p->>'codeId')::uuid,ch.channel_binding_id,ch.address_ciphertext,p->'envelope',t,identity.email_code_mail_locale_internal());
 -- The sign-in ends with its code: mail can be slow and the person has to open their mailbox.
 UPDATE identity.login_challenge SET expires_at=exp WHERE login_challenge_id=c.login_challenge_id;
 SELECT audit_token INTO v_actor FROM identity."user" WHERE user_id=c.user_id;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),v_actor::text,'identity.login.email_code_sent','identity.login_challenge',
  c.login_challenge_id::text,clock_timestamp(),p_source,'ALLOW',true,NULL);
 RETURN jsonb_build_object('status','SENT','expiresAt',exp,
  'resendAfter',CASE WHEN v_count+1<3 AND v_day+1<10 AND t+interval '60 seconds'<exp THEN t+interval '60 seconds' END);
END $$;

-- Finish the sign-in with a code. p: {challengeHash, bindingHash, codeHash, material}. The try is counted before the
-- code is compared, under the code row's lock. Answers {status: SIGNED_IN, userId, ownerRef, sessionId}, WRONG,
-- TOO_MANY_TRIES (this try was the fifth wrong one, or the code had none left) or INVALID; a wrong try is kept.
CREATE OR REPLACE FUNCTION identity.complete_email_code_login(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c identity.login_challenge%ROWTYPE;k identity.email_sign_in_code%ROWTYPE;t timestamptz;v_session uuid;v_actor uuid;v_owner uuid;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF COALESCE(p->>'codeHash','') !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status','INVALID');END IF;
 c:=identity.lock_email_code_challenge_internal(p);
 IF c.login_challenge_id IS NULL THEN RETURN jsonb_build_object('status','INVALID');END IF;
 SELECT * INTO k FROM identity.email_sign_in_code WHERE login_challenge_id=c.login_challenge_id AND ended_at IS NULL FOR UPDATE;
 t:=clock_timestamp();
 IF k.code_id IS NULL OR k.expires_at<=t THEN RETURN jsonb_build_object('status','INVALID');END IF;
 IF k.tries>=5 THEN RETURN jsonb_build_object('status','TOO_MANY_TRIES');END IF;
 UPDATE identity.email_sign_in_code SET tries=tries+1 WHERE code_id=k.code_id;
 IF NOT identity.email_code_hash_matches_internal(k.code_hash,decode(p->>'codeHash','hex')) THEN
  IF k.tries+1>=5 THEN
   UPDATE identity.email_sign_in_code SET ended_at=t,end_reason='TOO_MANY_TRIES' WHERE code_id=k.code_id;
   UPDATE identity.email_sign_in_mail SET payload_ciphertext=NULL,dead_at=t,lease_id=NULL,lease_until=NULL WHERE code_id=k.code_id AND sent_at IS NULL AND dead_at IS NULL;
   RETURN jsonb_build_object('status','TOO_MANY_TRIES');
  END IF;
  RETURN jsonb_build_object('status','WRONG');
 END IF;
 UPDATE identity.email_sign_in_code SET ended_at=t,end_reason='USED' WHERE code_id=k.code_id;
 UPDATE identity.email_sign_in_mail SET payload_ciphertext=NULL,dead_at=t,lease_id=NULL,lease_until=NULL WHERE code_id=k.code_id AND sent_at IS NULL AND dead_at IS NULL;
 UPDATE identity.login_challenge SET consumed_at=t WHERE login_challenge_id=c.login_challenge_id;
 v_session:=identity.insert_consumer_session_internal(c.user_id,p->'material',c.binding_hash);
 PERFORM identity.record_session_sign_in_internal(v_session,'PASSWORD','EMAIL_CODE',NULL);
 -- "A new sign-in" to every verified address, as the existing security notices choose them.
 IF NOT identity.read_account_security_hold(c.user_id) AND NOT EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=c.user_id AND e.prepared_at IS NOT NULL) THEN
  INSERT INTO identity.email_sign_in_mail(mail_id,user_id,kind,channel_binding_id,channel_ciphertext,happened_at,mail_locale)
  SELECT gen_random_uuid(),c.user_id,'NEW_SIGN_IN',b.channel_binding_id,b.address_ciphertext,t,identity.email_code_mail_locale_internal()
  FROM identity.channel_binding b WHERE b.user_id=c.user_id AND b.state='verified' AND b.channel_type IN('email','recovery_email');
 END IF;
 SELECT audit_token,owner_ref INTO v_actor,v_owner FROM identity."user" WHERE user_id=c.user_id;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),v_actor::text,'identity.session.created','identity.session',
  v_session::text,clock_timestamp(),p_source,'ALLOW',true,'EMAIL_CODE');
 IF c.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EMAIL_CODE_INVALID';END IF;
 RETURN jsonb_build_object('status','SIGNED_IN','userId',c.user_id,'ownerRef',v_owner,'sessionId',v_session);
END $$;

-- The next mail to send, leased to the caller, or NULL. A code whose time is over or that was ended, an address no
-- longer the verified one it was queued for, an account held or being erased: the mail is given up and its code erased.
-- An account somebody else holds is skipped and tried on the next pass, so the claim never waits behind a row lock.
CREATE OR REPLACE FUNCTION identity.claim_email_sign_in_mail(p_lease integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE candidate record;m identity.email_sign_in_mail%ROWTYPE;k identity.email_sign_in_code%ROWTYPE;l uuid;t timestamptz;
BEGIN
 IF p_lease IS NULL OR p_lease NOT BETWEEN 1000 AND 60000 THEN RAISE EXCEPTION 'EMAIL_NOTICE_LEASE_INVALID';END IF;
 FOR candidate IN SELECT q.mail_id,q.user_id FROM identity.email_sign_in_mail q
   WHERE q.sent_at IS NULL AND q.dead_at IS NULL AND q.available_at<=clock_timestamp() AND (q.lease_until IS NULL OR q.lease_until<=clock_timestamp())
   ORDER BY q.available_at,q.created_at,q.mail_id LIMIT 64 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('identity:security-subject:'||candidate.user_id::text,0)) THEN CONTINUE;END IF;
  SELECT * INTO m FROM identity.email_sign_in_mail q WHERE q.mail_id=candidate.mail_id AND q.sent_at IS NULL AND q.dead_at IS NULL
   AND q.available_at<=clock_timestamp() AND (q.lease_until IS NULL OR q.lease_until<=clock_timestamp()) FOR UPDATE SKIP LOCKED;
  IF m.mail_id IS NULL THEN CONTINUE;END IF;
  k:=NULL;
  IF m.kind='CODE' THEN SELECT * INTO k FROM identity.email_sign_in_code WHERE code_id=m.code_id;END IF;
  t:=clock_timestamp();
  IF (m.kind='CODE' AND (k.code_id IS NULL OR k.ended_at IS NOT NULL OR k.expires_at<=t OR m.payload_ciphertext IS NULL))
   OR identity.read_account_security_hold(m.user_id)
   OR EXISTS(SELECT 1 FROM identity.account_erasure_request e WHERE e.user_id=m.user_id AND e.prepared_at IS NOT NULL)
   OR NOT EXISTS(SELECT 1 FROM identity.channel_binding b WHERE b.channel_binding_id=m.channel_binding_id AND b.user_id=m.user_id AND b.state='verified'
    AND b.channel_type IN('email','recovery_email') AND b.address_ciphertext=m.channel_ciphertext) THEN
   UPDATE identity.email_sign_in_mail SET dead_at=t,payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL WHERE mail_id=m.mail_id;
   CONTINUE;
  END IF;
  l:=gen_random_uuid();
  UPDATE identity.email_sign_in_mail SET lease_id=l,lease_until=clock_timestamp()+(p_lease*interval '1 millisecond'),attempts=attempts+1 WHERE mail_id=m.mail_id;
  RETURN jsonb_build_object('mailId',m.mail_id,'leaseId',l,'userId',m.user_id,'kind',m.kind,'codeId',m.code_id,'channelId',m.channel_binding_id,
   'channelType',(SELECT channel_type FROM identity.channel_binding WHERE channel_binding_id=m.channel_binding_id),
   'addressCiphertext',m.channel_ciphertext,'payload',m.payload_ciphertext,'happenedAt',m.happened_at,
   'expiresAt',CASE WHEN m.kind='CODE' THEN k.expires_at END,'mail_locale',m.mail_locale);
 END LOOP;
 RETURN NULL;
END $$;

-- The worker's report on one leased mail: sent, to be tried again, or given up after the last try. A code is erased
-- once its mail is sent or given up.
CREATE OR REPLACE FUNCTION identity.finish_email_sign_in_mail(p_mail uuid,p_lease uuid,p_sent boolean,p_retry integer,p_max integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m identity.email_sign_in_mail%ROWTYPE;t timestamptz;v_dead boolean;
BEGIN
 IF p_sent IS NULL OR p_retry IS NULL OR p_retry NOT BETWEEN 1000 AND 3600000 OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 5 THEN RETURN false;END IF;
 SELECT * INTO m FROM identity.email_sign_in_mail WHERE mail_id=p_mail FOR UPDATE;
 t:=clock_timestamp();
 IF m.mail_id IS NULL OR m.lease_id IS DISTINCT FROM p_lease OR m.sent_at IS NOT NULL OR m.dead_at IS NOT NULL OR m.lease_until<=t THEN RETURN false;END IF;
 v_dead:=NOT p_sent AND m.attempts>=p_max;
 UPDATE identity.email_sign_in_mail SET sent_at=CASE WHEN p_sent THEN t END,dead_at=CASE WHEN v_dead THEN t END,
  payload_ciphertext=CASE WHEN p_sent OR v_dead THEN NULL ELSE payload_ciphertext END,
  available_at=t+(p_retry*interval '1 millisecond'),lease_id=NULL,lease_until=NULL WHERE mail_id=p_mail;
 RETURN true;
END $$;

-- The sweeper: codes that can no longer be used lose their sealed copy, codes older than 24 hours (the daily limit's
-- reach) go with their mails, and notices sent or given up go after 24 hours. Returns how many rows it removed.
CREATE OR REPLACE FUNCTION identity.prune_email_sign_in(p_batch integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer:=0;m integer;t timestamptz:=clock_timestamp();
BEGIN
 IF p_batch IS NULL OR p_batch NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'EMAIL_SIGN_IN_BATCH_INVALID';END IF;
 UPDATE identity.email_sign_in_mail q SET payload_ciphertext=NULL,dead_at=t,lease_id=NULL,lease_until=NULL
 WHERE q.mail_id IN(SELECT x.mail_id FROM identity.email_sign_in_mail x JOIN identity.email_sign_in_code k USING(code_id)
  WHERE x.sent_at IS NULL AND x.dead_at IS NULL AND (k.ended_at IS NOT NULL OR k.expires_at<=t) ORDER BY x.mail_id LIMIT p_batch FOR UPDATE OF x SKIP LOCKED);
 DELETE FROM identity.email_sign_in_code WHERE code_id IN(SELECT code_id FROM identity.email_sign_in_code
  WHERE sent_at<=t-interval '24 hours' ORDER BY sent_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 DELETE FROM identity.email_sign_in_mail WHERE mail_id IN(SELECT mail_id FROM identity.email_sign_in_mail
  WHERE (sent_at IS NOT NULL OR dead_at IS NOT NULL) AND created_at<=t-interval '24 hours' ORDER BY created_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 DELETE FROM identity.email_code_grant WHERE grant_id IN(SELECT grant_id FROM identity.email_code_grant
  WHERE expires_at<=t-interval '24 hours' ORDER BY expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS m=ROW_COUNT;n:=n+m;
 RETURN n;
END $$;

-- Switch emailed codes off: the signed-in session alone. Any code not yet used stops working and its mail is not sent.
CREATE OR REPLACE FUNCTION identity.switch_off_email_codes(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp();
 INSERT INTO identity.email_code_setting(user_id,enabled,changed_at) VALUES(u,false,t)
 ON CONFLICT(user_id) DO UPDATE SET enabled=false,changed_at=t WHERE identity.email_code_setting.enabled;
 UPDATE identity.email_sign_in_mail SET payload_ciphertext=NULL,dead_at=t,lease_id=NULL,lease_until=NULL
 WHERE user_id=u AND kind='CODE' AND sent_at IS NULL AND dead_at IS NULL;
 UPDATE identity.email_sign_in_code SET ended_at=t,end_reason='SWITCHED_OFF' WHERE user_id=u AND ended_at IS NULL;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.EMAIL_CODES_OFF','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,NULL);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('emailCodes',identity.email_code_state_internal(u));
END $$;

-- Switch emailed codes back on: the single-use ENABLE_EMAIL_CODES permission of this session and its current token,
-- earned by a passkey or by password and authenticator code within the last 5 minutes.
CREATE OR REPLACE FUNCTION identity.switch_on_email_codes(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;g identity.email_code_grant%ROWTYPE;t timestamptz;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 SELECT * INTO g FROM identity.email_code_grant WHERE token_hash=p->>'grantHash' AND user_id=u AND session_id=s FOR UPDATE;
 t:=clock_timestamp();
 IF g.grant_id IS NULL OR g.consumed_at IS NOT NULL OR g.issued_at>t OR g.expires_at<=t OR g.issuing_session_token_hash IS DISTINCT FROM p->>'tokenHash'
  OR identity.email_code_state_internal(u)='not_offered' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 UPDATE identity.email_code_grant SET consumed_at=t WHERE grant_id=g.grant_id;
 INSERT INTO identity.email_code_setting(user_id,enabled,changed_at) VALUES(u,true,t)
 ON CONFLICT(user_id) DO UPDATE SET enabled=true,changed_at=t WHERE NOT identity.email_code_setting.enabled;
 PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
  'identity.consumer_security.EMAIL_CODES_ON','identity.consumer_security',gen_random_uuid()::text,clock_timestamp(),p_source,'ALLOW',true,NULL);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('emailCodes',identity.email_code_state_internal(u));
END $$;

-- The passkey confirmation for ENABLE_EMAIL_CODES, begun as identity.begin_consumer_security_step_up begins one for the
-- other actions; the challenge row is the same table's, with this one authorization.
CREATE OR REPLACE FUNCTION identity.begin_email_codes_step_up(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;lim integer:=(p->>'challengesPerScope')::integer;cap integer:=(p->>'challengeCapacity')::integer;
BEGIN
 IF p->'authorization' IS DISTINCT FROM jsonb_build_object('action','ENABLE_EMAIL_CODES') OR identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true
  OR identity.email_code_state_internal(u)='not_offered' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF lim IS NULL OR lim NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'CONSUMER_CHALLENGE_CAPACITY';END IF;
 PERFORM identity.lock_consumer_challenges_internal(cap);
 DELETE FROM identity.consumer_security_challenge WHERE challenge_id IN (SELECT challenge_id FROM identity.consumer_security_challenge WHERE user_id=u OR retention_hash=p->>'retentionKey' ORDER BY created_at DESC,challenge_id DESC OFFSET(lim-1));
 IF (SELECT count(*) FROM identity.consumer_security_challenge)>=cap THEN RAISE EXCEPTION 'CONSUMER_CHALLENGE_CAPACITY';END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp()+interval '5 minutes';
 INSERT INTO identity.consumer_security_challenge(user_id,handle_hash,challenge_hash,binding_hash,retention_hash,session_id,token_hash,security_epoch,authorization_binding,rp_id,origin,expires_at)
 VALUES(u,p->>'handleHash',p->>'challengeHash',p->>'bindingHash',p->>'retentionKey',s,p->>'tokenHash',COALESCE((SELECT security_epoch FROM identity.account_security_hold WHERE user_id=u),0),
  jsonb_build_object('action','ENABLE_EMAIL_CODES'),p->>'rpId',p->>'origin',t);
 RETURN jsonb_build_object('expiresAt',t);
END $$;

-- The passkey confirmation's end for ENABLE_EMAIL_CODES: identity.complete_consumer_security_step_up's checks and
-- rotation, then the permission in identity.email_code_grant, bound to the rotated token.
CREATE OR REPLACE FUNCTION identity.complete_email_codes_step_up(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;c identity.consumer_security_challenge%ROWTYPE;f identity.consumer_passkey_credential%ROWTYPE;t timestamptz;exp timestamptz;counter bigint:=(p->>'counter')::bigint;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 SELECT * INTO f FROM identity.consumer_passkey_credential WHERE user_id=u AND credential_id=p->>'credentialId' FOR UPDATE;
 SELECT * INTO c FROM identity.consumer_security_challenge WHERE user_id=u AND handle_hash=p->>'handleHash' FOR UPDATE;
 t:=clock_timestamp();exp:=t+interval '5 minutes';
 IF c.challenge_id IS NULL OR c.purpose<>'STEP_UP' OR c.authorization_binding IS DISTINCT FROM jsonb_build_object('action','ENABLE_EMAIL_CODES')
 OR c.session_id<>s OR c.token_hash IS DISTINCT FROM p->>'tokenHash' OR c.binding_hash IS DISTINCT FROM p->>'bindingHash' OR c.challenge_hash IS DISTINCT FROM p->>'challengeHash' OR c.consumed_at IS NOT NULL OR c.expires_at<=t
 OR c.security_epoch IS DISTINCT FROM COALESCE((SELECT security_epoch FROM identity.account_security_hold WHERE user_id=u),0) OR c.security_epoch IS DISTINCT FROM (p->>'securityEpoch')::bigint
 OR f.consumer_credential_id IS NULL OR f.revoked_at IS NOT NULL OR f.public_key IS DISTINCT FROM p->>'publicKey' OR f.device_type IS DISTINCT FROM p->>'deviceType'
 OR f.rp_id<>c.rp_id OR f.origin<>c.origin OR (SELECT user_handle FROM identity.consumer_passkey_subject WHERE user_id=u) IS DISTINCT FROM p->>'userHandle'
 OR counter IS NULL OR counter NOT BETWEEN 0 AND 4294967295 OR (f.device_type='singleDevice' AND (counter>0 OR f.signature_counter>0) AND counter<=f.signature_counter)
 OR (p->>'backedUp')::boolean IS NULL OR ((p->>'backedUp')::boolean AND f.device_type<>'multiDevice')
 OR COALESCE(p->>'replacementTokenHash','') !~ '^sha256:[0-9a-f]{64}$' OR COALESCE(p->>'grantHash','') !~ '^sha256:[0-9a-f]{64}$'
 OR identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 IF f.device_type='multiDevice' AND f.signature_counter>0 AND counter<=f.signature_counter THEN PERFORM identity.append_consumer_passkey_audit_internal((SELECT audit_token FROM identity."user" WHERE user_id=u),'counter_anomaly',p_source);END IF;
 UPDATE identity.consumer_passkey_credential SET signature_counter=GREATEST(signature_counter,counter),backed_up=(p->>'backedUp')::boolean,last_used_at=t WHERE consumer_credential_id=f.consumer_credential_id;
 UPDATE identity.consumer_security_challenge SET consumed_at=t WHERE challenge_id=c.challenge_id;
 UPDATE identity.session SET token_hash=p->>'replacementTokenHash',csrf_token_hash=p->>'replacementCsrfHash',last_mfa_at=t,last_seen_at=t,
 idle_expires_at=LEAST(absolute_expires_at,created_at+interval '720 hours',t+interval '336 hours') WHERE session_id=s;
 INSERT INTO identity.email_code_grant(user_id,session_id,token_hash,issuing_session_token_hash,proof,issued_at,expires_at)
 VALUES(u,s,p->>'grantHash',p->>'replacementTokenHash','PASSKEY',t,exp);
 PERFORM identity.append_consumer_security_audit_internal((SELECT audit_token FROM identity."user" WHERE user_id=u),'STEP_UP',p_source);
 IF c.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN jsonb_build_object('authorization',jsonb_build_object('action','ENABLE_EMAIL_CODES'),'expiresAt',exp);
END $$;

-- The password and authenticator code confirmation for ENABLE_EMAIL_CODES: the existing rotation, then the permission.
CREATE OR REPLACE FUNCTION identity.rotate_email_codes_step_up(p jsonb,p_source jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid;t timestamptz;
BEGIN
 IF COALESCE(p->>'grantHash','') !~ '^sha256:[0-9a-f]{64}$' OR COALESCE(p->>'replacementTokenHash','') !~ '^sha256:[0-9a-f]{64}$'
  OR identity.email_code_state_internal((p->>'userId')::uuid)='not_offered' THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 a:=identity.rotate_session_after_step_up((p->>'userId')::uuid,(p->>'ownerRef')::uuid,p->>'passwordHash',(p->>'factorId')::uuid,(p->>'acceptedStep')::bigint,(p->>'sessionId')::uuid,p->>'tokenHash',p->>'replacementTokenHash',p->>'replacementCsrfHash',p->'bindingContext',(p->>'idleExpiresAt')::timestamptz,NULL,NULL,NULL,NULL,NULL);
 PERFORM identity.consume_runtime_audit_attempt();
 IF a IS NULL THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp();
 INSERT INTO identity.email_code_grant(user_id,session_id,token_hash,issuing_session_token_hash,proof,issued_at,expires_at)
 VALUES((p->>'userId')::uuid,(p->>'sessionId')::uuid,p->>'grantHash',p->>'replacementTokenHash','PASSWORD_TOTP',t,t+interval '5 minutes');
 PERFORM identity.append_consumer_security_audit_internal(a,'STEP_UP',p_source);
 RETURN true;
END $$;

-- identity.read_consumer_auth_methods_v2 (0199) with the emailed codes' state: on, off or not_offered.
CREATE OR REPLACE FUNCTION identity.read_consumer_auth_methods_v3(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN identity.read_consumer_auth_methods_v2(p)||jsonb_build_object('email_codes',identity.email_code_state_internal((p->>'userId')::uuid));
END $$;

-- The completions of a sign-in, called unchanged, each followed in the same transaction by the row that says what
-- signed the new session in. The value is the function that ran, never one the caller hands in.
CREATE OR REPLACE FUNCTION identity.complete_totp_login_v2(
  p_user_id uuid,p_owner_ref uuid,p_password_hash text,p_factor_id uuid,
  p_challenge_id uuid,p_challenge_token_hash text,p_binding_hash text,
  p_accepted_step bigint,p_session_id uuid,p_session_token_hash text,
  p_csrf_token_hash text,p_session_binding_context jsonb,p_occurred_at timestamptz,
  p_idle_expires_at timestamptz,p_absolute_expires_at timestamptz,p_source_context jsonb
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v boolean;
BEGIN
 v:=identity.complete_totp_login_with_audit(p_user_id,p_owner_ref,p_password_hash,p_factor_id,p_challenge_id,p_challenge_token_hash,p_binding_hash,
  p_accepted_step,p_session_id,p_session_token_hash,p_csrf_token_hash,p_session_binding_context,p_occurred_at,p_idle_expires_at,p_absolute_expires_at,p_source_context);
 IF v THEN PERFORM identity.record_session_sign_in_internal(p_session_id,'PASSWORD','TOTP',NULL);END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_recovery_login_v2(
  p_user_id uuid,p_owner_ref uuid,p_password_hash text,p_factor_id uuid,
  p_challenge_id uuid,p_challenge_token_hash text,p_binding_hash text,
  p_recovery_code_id uuid,p_replacement_hash text,p_session_id uuid,
  p_session_token_hash text,p_csrf_token_hash text,p_session_binding_context jsonb,
  p_occurred_at timestamptz,p_idle_expires_at timestamptz,
  p_absolute_expires_at timestamptz,p_source_context jsonb
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v boolean;
BEGIN
 v:=identity.complete_recovery_login_with_audit(p_user_id,p_owner_ref,p_password_hash,p_factor_id,p_challenge_id,p_challenge_token_hash,p_binding_hash,
  p_recovery_code_id,p_replacement_hash,p_session_id,p_session_token_hash,p_csrf_token_hash,p_session_binding_context,p_occurred_at,p_idle_expires_at,p_absolute_expires_at,p_source_context);
 IF v THEN PERFORM identity.record_session_sign_in_internal(p_session_id,'PASSWORD','RECOVERY_CODE',NULL);END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_social_login_v2(p jsonb,p_source jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v boolean;
BEGIN
 v:=identity.complete_social_login(p,p_source);
 IF v THEN PERFORM identity.record_session_sign_in_internal((p->'material'->>'sessionId')::uuid,'PROVIDER',
  CASE WHEN p->>'recoveryCodeId' IS NULL THEN 'TOTP' ELSE 'RECOVERY_CODE' END,NULL);END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_consumer_passkey_login_v2(p_input jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;v_user uuid;v_continuation text;v_first text;v_passkey uuid;
BEGIN
 r:=identity.complete_consumer_passkey_login(p_input,p_source);
 v_user:=(r->>'userId')::uuid;
 SELECT continuation_hash INTO v_continuation FROM identity.consumer_passkey_challenge WHERE handle_hash=p_input->>'handleHash' AND purpose='LOGIN' AND user_id=v_user;
 v_first:=CASE WHEN v_continuation IS NULL THEN 'PASSKEY' ELSE (SELECT first_step FROM identity.login_challenge WHERE token_hash=v_continuation AND user_id=v_user) END;
 SELECT consumer_credential_id INTO v_passkey FROM identity.consumer_passkey_credential WHERE user_id=v_user AND credential_id=p_input->>'credentialId';
 PERFORM identity.record_session_sign_in_internal((r->>'sessionId')::uuid,v_first,'PASSKEY',v_passkey);
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_consumer_passkey_enrollment_v2(p_input jsonb,p_current_legal jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;v_passkey uuid;
BEGIN
 r:=identity.complete_consumer_passkey_enrollment(p_input,p_current_legal,p_source);
 IF r->>'sessionId' IS NOT NULL THEN
  SELECT consumer_credential_id INTO v_passkey FROM identity.consumer_passkey_credential WHERE user_id=(r->>'userId')::uuid AND credential_id=p_input->>'credentialId';
  PERFORM identity.record_session_sign_in_internal((r->>'sessionId')::uuid,'SIGN_UP','NEW_PASSKEY',v_passkey);
 END IF;
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_secure_totp_enrollment_v2(p_input jsonb,p_current_legal jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 r:=identity.complete_secure_totp_enrollment(p_input,p_current_legal,p_source);
 IF r->>'sessionId' IS NOT NULL THEN PERFORM identity.record_session_sign_in_internal((r->>'sessionId')::uuid,'SIGN_UP','NEW_TOTP',NULL);END IF;
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION identity.complete_recovery_enrollment_v2(p jsonb,docs jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 r:=identity.complete_recovery_enrollment(p,docs,p_source);
 PERFORM identity.record_session_sign_in_internal((r->>'sessionId')::uuid,'RECOVERY',
  CASE WHEN p->>'method'='passkey' THEN 'NEW_PASSKEY' ELSE 'NEW_TOTP' END,CASE WHEN p->>'method'='passkey' THEN (p->>'factorId')::uuid END);
 RETURN r;
END $$;

-- The account's export: the switch (a list of at most one row; none when never changed) and what signed each session in.
-- No code, no hash, no sealed mail.
CREATE OR REPLACE FUNCTION identity.read_data_export_email_sign_in(p_export_id uuid,p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=identity.data_export_lease_user(p_export_id,p_worker);
BEGIN
 RETURN jsonb_build_object(
  'email_code_setting',COALESCE((SELECT jsonb_agg(jsonb_build_object('enabled',s.enabled,'changed_at',s.changed_at)) FROM identity.email_code_setting s WHERE s.user_id=u),'[]'::jsonb),
  'sign_in_steps',COALESCE((SELECT jsonb_agg(jsonb_build_object('session_id',x.session_id,'first_step',x.first_step,'second_step',x.second_step,'passkey_id',x.passkey_id,'recorded_at',x.recorded_at)
   ORDER BY x.recorded_at,x.session_id) FROM identity.session_sign_in_step x WHERE x.user_id=u),'[]'::jsonb));
END $$;

REVOKE ALL ON identity.email_code_setting,identity.email_sign_in_code,identity.email_sign_in_mail,identity.email_code_grant,identity.session_sign_in_step
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.email_code_state_internal(uuid),identity.email_code_mail_locale_internal(),identity.email_code_hash_matches_internal(bytea,bytea),
 identity.email_code_assert_source_internal(jsonb),identity.record_session_sign_in_internal(uuid,text,text,uuid),identity.read_session_sign_in_step_internal(uuid),
 identity.read_secure_login_identity_v2(bytea),
 identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb),
 identity.read_email_code_challenge(jsonb),identity.lock_email_code_challenge_internal(jsonb),identity.request_email_sign_in_code(jsonb,jsonb),
 identity.complete_email_code_login(jsonb,jsonb),identity.claim_email_sign_in_mail(integer),identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer),
 identity.prune_email_sign_in(integer),identity.switch_off_email_codes(jsonb,jsonb),identity.switch_on_email_codes(jsonb,jsonb),
 identity.begin_email_codes_step_up(jsonb),identity.complete_email_codes_step_up(jsonb,jsonb),identity.rotate_email_codes_step_up(jsonb,jsonb),
 identity.read_consumer_auth_methods_v3(jsonb),
 identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb),
 identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb),
 identity.complete_social_login_v2(jsonb,jsonb),identity.complete_consumer_passkey_login_v2(jsonb,jsonb),
 identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb),identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb),
 identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb),identity.read_data_export_email_sign_in(uuid,uuid)
 FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;

-- The tables and functions belong to the identity owner that 0099's sign-in readers and 0115's export belong to (the
-- owner of 0079's settings reader); the step refuses to apply where that owner could not run what the functions run.
-- n1: reviewed sets the owners of the five tables and twenty-nine functions this step creates and checks what that owner may run; the release before uses none of them
DO $emailed_sign_in_code_owner$
DECLARE v_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.read_email_settings(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.email_code_setting','identity.email_sign_in_code','identity.email_sign_in_mail','identity.email_code_grant','identity.session_sign_in_step'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.email_code_state_internal(uuid)','identity.email_code_mail_locale_internal()','identity.email_code_hash_matches_internal(bytea,bytea)',
    'identity.email_code_assert_source_internal(jsonb)','identity.record_session_sign_in_internal(uuid,text,text,uuid)','identity.read_session_sign_in_step_internal(uuid)',
    'identity.read_secure_login_identity_v2(bytea)',
    'identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.read_email_code_challenge(jsonb)','identity.lock_email_code_challenge_internal(jsonb)','identity.request_email_sign_in_code(jsonb,jsonb)',
    'identity.complete_email_code_login(jsonb,jsonb)','identity.claim_email_sign_in_mail(integer)','identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer)',
    'identity.prune_email_sign_in(integer)','identity.switch_off_email_codes(jsonb,jsonb)','identity.switch_on_email_codes(jsonb,jsonb)',
    'identity.begin_email_codes_step_up(jsonb)','identity.complete_email_codes_step_up(jsonb,jsonb)','identity.rotate_email_codes_step_up(jsonb,jsonb)',
    'identity.read_consumer_auth_methods_v3(jsonb)',
    'identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.complete_social_login_v2(jsonb,jsonb)','identity.complete_consumer_passkey_login_v2(jsonb,jsonb)',
    'identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)','identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb)',
    'identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb)','identity.read_data_export_email_sign_in(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.lock_account_t9_internal(uuid,boolean)','identity.assert_session_current(uuid,uuid,text)',
    'identity.login_method_current_internal(uuid,uuid)','identity.insert_consumer_session_internal(uuid,jsonb,text)','identity.read_account_security_hold(uuid)',
    'identity.lock_consumer_challenges_internal(integer)','identity.append_consumer_passkey_audit_internal(uuid,text,jsonb)',
    'identity.append_consumer_security_audit_internal(uuid,text,jsonb)','identity.append_runtime_audit_event_internal(uuid,text,uuid,timestamp with time zone,jsonb,text,boolean,text)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)','staff.consumer_security_affiliated(uuid)',
    'identity.rotate_session_after_step_up(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamp with time zone,uuid,text,text,uuid,timestamp with time zone)',
    'identity.create_login_challenge_with_audit(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.complete_totp_login_with_audit(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.complete_recovery_login_with_audit(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)',
    'identity.complete_social_login(jsonb,jsonb)','identity.complete_consumer_passkey_login(jsonb,jsonb)','identity.complete_consumer_passkey_enrollment(jsonb,jsonb,jsonb)',
    'identity.complete_secure_totp_enrollment(jsonb,jsonb,jsonb)','identity.complete_recovery_enrollment(jsonb,jsonb,jsonb)','identity.read_consumer_auth_methods_v2(jsonb)',
    'identity.data_export_lease_user(uuid,uuid)','core.is_content_envelope(jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EMAILED_SIGN_IN_CODE_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.session','identity.login_challenge','identity."user"','identity.channel_binding','identity.account_security_hold',
    'identity.account_erasure_request','identity.consumer_recovery_gate','identity.consumer_security_challenge','identity.consumer_passkey_credential',
    'identity.consumer_passkey_challenge','identity.consumer_passkey_subject'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner,v_name,'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EMAILED_SIGN_IN_CODE_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner,'identity.login_challenge','INSERT,UPDATE') OR NOT pg_catalog.has_table_privilege(v_owner,'identity.session','UPDATE')
   OR NOT pg_catalog.has_table_privilege(v_owner,'identity.consumer_security_challenge','INSERT,UPDATE,DELETE')
   OR NOT pg_catalog.has_table_privilege(v_owner,'identity.consumer_passkey_credential','UPDATE') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EMAILED_SIGN_IN_CODE_OWNER_UNABLE';
  END IF;
END
$emailed_sign_in_code_owner$;

-- The API's authorization login: the sign-in steps of a person who typed the password (no session yet), the switch and
-- the confirmation of a signed-in person, the sign-in completions it already calls.
GRANT EXECUTE ON FUNCTION identity.read_secure_login_identity_v2(bytea) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_email_code_challenge(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.request_email_sign_in_code(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_email_code_login(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.switch_off_email_codes(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.switch_on_email_codes(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.begin_email_codes_step_up(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_email_codes_step_up(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.rotate_email_codes_step_up(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v3(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_social_login_v2(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;
-- The cross-account marker: the passkey sign-in, which finds its account from the passkey (as 0098's completion), and
-- the mail worker and its sweeper on the API's timer.
GRANT EXECUTE ON FUNCTION identity.complete_consumer_passkey_login_v2(jsonb,jsonb) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_email_sign_in_mail(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.prune_email_sign_in(integer) TO debateai_rls_all_accounts;
-- The export worker reads the switch and the sign-in steps of the account it exports.
GRANT EXECUTE ON FUNCTION identity.read_data_export_email_sign_in(uuid,uuid) TO debateai_data_export_worker;
