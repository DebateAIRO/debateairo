-- 0235 · Reading a problem reply, with the person's consent (migrations/lineage/README.md "Reading a problem reply, with consent (0235)").
--
-- Plain words. When an AI's reply in a debate is refused by its step's own check, cut off at its output limit, or fails, the reply
-- and the refusal's whole detail are sealed under the debate's own key (packages/ledger appendRawArtifact), so nobody reads them, the
-- team included. This step lets the Owner open one such reply to find the fault, and only:
--   - for a person who turned on "Help us fix problems" in Settings themselves (no row means off; nothing turns it on for them),
--   - while that switch is on at the moment of the opening, and still on once the reply was opened,
--   - while the server offers the switch at all (the API's setting IMPROVE_READING_OFFERED; the database cannot read the server's
--     settings, so the API hands its value in on every call and the database refuses when it is off),
--   - for a problem send only (its ledger row FAILED, TIMED_OUT or REFUSED), of a live account and a debate not erased,
--   - for a call made for the run's own owner only: a report on a public debate runs its calls on a carrier run that is the
--     author's or another digger's, so a reply of the report's call sites (`PUBLIC_REPORT:`) is never opened.
-- Every opening is written down before the sealed reply is handed out: in the staff audit trail (the existing event of a change under
-- TEAM_GRANT, reason SECURITY_RESPONSE, reference `reply-read:<reply id>`, with the independent alert) and in a record of the
-- person's own, which their Settings page counts. The database never opens a seal: it holds no key. The API opens it afterwards and
-- asks the database again before it shows anything.
--
--   identity.reply_read_consent   one row per account that used the switch; no row means off. When it was last turned on and off.
--   identity.reply_read           one row per opening: whose debate, which run and reply, which staff member, the reason the Owner
--                                 chose from a fixed list of codes, when. Ids and a code only, never the reply and never free text.
--                                 Append-only; it leaves with the account.
-- The reasons: REFUSAL_UNCLEAR (the broken rule's code does not explain the fault), CUT_OFF (the reply was cut off),
-- WRONG_RESULT_REPORTED (a person reported a wrong result), FIX_CHECK (checking that a fix worked), OTHER.
--
-- The person's three functions, on the API's authorization login, gated by the signed-in session's current token as 0200's switch is:
--   identity.read_reply_reading(jsonb)              the switch, since when, and how many openings and the last one.
--   identity.switch_on_reply_reading(jsonb,jsonb)   on, only while the server offers it; the person's own audit event.
--   identity.switch_off_reply_reading(jsonb,jsonb)  off, always, whatever the server's setting; the person's own audit event.
-- The Owner's two doors, on the API's billing role behind TEAM_GRANT, as 0196's and 0234's:
--   staff.open_reply_read(...)      in one transaction: the checks, with the person's switch row locked against a switch-off until the
--                                   end; then the person's record and the audit row; only then the sealed reply.
--   staff.confirm_reply_read(...)   after the API opened the seal: the server's setting, the account, the debate, and the person's
--                                   switch on since before the opening began, all asked again. The API shows nothing unless it says yes.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new tables and nine new functions; nothing older is altered, dropped, renamed, revoked or replaced, and no CHECK
--                   of an earlier table is widened: the audit row uses 0085's existing event GRANT and reason SECURITY_RESPONSE, as
--                   0196's "Try again" does.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names
-- no earlier migration defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER, core.install_truncate_guard (idempotent, 0056).

CREATE TABLE IF NOT EXISTS identity.reply_read_consent (
 user_id uuid PRIMARY KEY REFERENCES identity."user" ON DELETE CASCADE,
 enabled boolean NOT NULL,
 -- When it was last turned on, and last turned off (null until the first time).
 on_at timestamptz,
 off_at timestamptz,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((enabled AND on_at IS NOT NULL AND (off_at IS NULL OR off_at<=on_at))
  OR (NOT enabled AND off_at IS NOT NULL AND (on_at IS NULL OR on_at<=off_at)))
);

CREATE TABLE IF NOT EXISTS identity.reply_read (
 -- The staff audit row's operation id (staff.audit_event.operation_id), one opening each.
 operation_id uuid PRIMARY KEY,
 -- The account whose debate the reply is in; the row leaves with it.
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 -- No reference: an erased debate keeps the record that it was read, as the staff audit trail keeps its row.
 run_id uuid NOT NULL,
 raw_artifact_id uuid NOT NULL,
 staff_id uuid NOT NULL,
 -- The Owner's reason, one code of a fixed list: no free text, so nothing written here can say what the reply held.
 reason_code text NOT NULL CHECK(reason_code IN('REFUSAL_UNCLEAR','CUT_OFF','WRONG_RESULT_REPORTED','FIX_CHECK','OTHER')),
 read_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS reply_read_user ON identity.reply_read(user_id,read_at);
-- A row says that a reply was opened; nothing changes it afterwards. It leaves with its account.
DROP TRIGGER IF EXISTS reply_read_immutable ON identity.reply_read;
CREATE TRIGGER reply_read_immutable BEFORE UPDATE ON identity.reply_read
 FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

SELECT core.install_truncate_guard('identity.reply_read_consent');
SELECT core.install_truncate_guard('identity.reply_read');

-- 1. The person's switch -------------------------------------------------------------------------------------------------------------
-- What the person's Settings show: {state: on|off, onSince, reads, lastReadAt}. No reason, no staff member, no reply.
CREATE OR REPLACE FUNCTION identity.reply_reading_state_internal(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'state',CASE WHEN COALESCE(consent.enabled,false) THEN 'on' ELSE 'off' END,
  'onSince',CASE WHEN consent.enabled THEN consent.on_at END,
  'reads',(SELECT count(*) FROM identity.reply_read AS opened WHERE opened.user_id=p_user),
  'lastReadAt',(SELECT max(opened.read_at) FROM identity.reply_read AS opened WHERE opened.user_id=p_user))
 FROM (SELECT p_user AS user_id) AS asked LEFT JOIN identity.reply_read_consent AS consent ON consent.user_id=asked.user_id
$$;

-- The signed-in person's own switch and count, for the session's current token alone.
CREATE OR REPLACE FUNCTION identity.read_reply_reading(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;
BEGIN
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.reply_reading_state_internal(u);
END $$;

-- On: the signed-in session alone, by the person's own request, only while the server offers the switch (`offered`, the API's
-- setting, must be true). An audit event of the person's own when it changes.
CREATE OR REPLACE FUNCTION identity.switch_on_reply_reading(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.user_id=u AND account.state='active') THEN
  RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';
 END IF;
 IF p->'offered' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'REPLY_READING_NOT_OFFERED';END IF;
 t:=clock_timestamp();
 INSERT INTO identity.reply_read_consent(user_id,enabled,on_at,changed_at) VALUES(u,true,t,t)
 ON CONFLICT(user_id) DO UPDATE SET enabled=true,on_at=t,changed_at=t WHERE NOT identity.reply_read_consent.enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>0 THEN
  PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
   'identity.reply_reading.ON','identity.reply_reading',gen_random_uuid()::text,t,p_source,'ALLOW',true,NULL);
 END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.reply_reading_state_internal(u);
END $$;

-- Off: the signed-in session alone, always, whatever the server's setting. It waits for an opening that already passed its checks
-- (that opening holds the row), and every opening not yet confirmed is refused at its confirmation.
CREATE OR REPLACE FUNCTION identity.switch_off_reply_reading(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 t:=clock_timestamp();
 UPDATE identity.reply_read_consent SET enabled=false,off_at=t,changed_at=t WHERE user_id=u AND enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>0 THEN
  PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
   'identity.reply_reading.OFF','identity.reply_reading',gen_random_uuid()::text,t,p_source,'ALLOW',true,NULL);
 END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.reply_reading_state_internal(u);
END $$;

-- 2. The Owner's opening, inside the database ----------------------------------------------------------------------------------------
-- The checks of one opening, then the person's record of it. {outcome: OPEN, userId, runId, readAt} or {outcome: <refusal>} with
-- nothing written. Refusals: NOT_OFFERED (the server's setting is off), NOT_A_PROBLEM (no such reply, or not a problem send),
-- NOT_THEIRS (the call ran for someone other than the run's owner: a report on a public debate, whose calls run on a carrier run that
-- is the author's or another digger's, at the `PUBLIC_REPORT:` call sites, a backup's or a repair's of them included), ACCOUNT_CLOSED
-- (no live account owns the debate, or its closing is asked for), NOT_ALLOWED (the person's switch is off, or the debate's account
-- changed hands), DEBATE_GONE (the debate was erased or its key is gone). The person's switch row is locked FOR SHARE, so a switch-off
-- waits for this transaction and is then seen by the confirmation. Reads no reply and no sealed column. `p_reason` is one of the
-- reason codes, never text.
CREATE OR REPLACE FUNCTION identity.reply_read_open_internal(p_staff uuid,p_artifact uuid,p_reason text,p_operation uuid,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_run uuid;v_owner uuid;v_owners integer;v_user uuid;v_on boolean;t timestamptz;
BEGIN
 IF p_staff IS NULL OR p_artifact IS NULL OR p_operation IS NULL OR p_reason IS NULL
  OR p_reason NOT IN('REFUSAL_UNCLEAR','CUT_OFF','WRONG_RESULT_REPORTED','FIX_CHECK','OTHER') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='REPLY_READ_INPUT_INVALID';
 END IF;
 IF p_offered IS DISTINCT FROM true THEN RETURN jsonb_build_object('outcome','NOT_OFFERED');END IF;
 SELECT reply.run_id INTO v_run FROM ledger.raw_artifact AS reply WHERE reply.raw_artifact_id=p_artifact;
 -- A problem send: a model call of the reply's own run that names it and ended FAILED, TIMED_OUT or REFUSED, and no other row names it.
 IF v_run IS NULL
  OR NOT EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=v_run AND entry.raw_artifact_ref=p_artifact
   AND entry.action_kind='MODEL_CALL' AND entry.outcome IN('FAILED','TIMED_OUT','REFUSED'))
  OR EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=v_run AND entry.raw_artifact_ref=p_artifact
   AND (entry.action_kind<>'MODEL_CALL' OR entry.outcome NOT IN('FAILED','TIMED_OUT','REFUSED'))) THEN
  RETURN jsonb_build_object('outcome','NOT_A_PROBLEM');
 END IF;
 -- A call made for someone other than the run's owner: a public debate's report, whatever the carrier (packages/story
 -- PUBLIC_REPORT_CALL_SITE; its backup checker's key and a structure repair's key start the same way, after REPAIR:STRUCTURE:).
 IF EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=v_run AND entry.raw_artifact_ref=p_artifact
   AND entry.call_site_key ~ '^(REPAIR:STRUCTURE:)?PUBLIC_REPORT:') THEN
  RETURN jsonb_build_object('outcome','NOT_THEIRS');
 END IF;
 -- The debate's account: every ownership event of the run names one owner, the one whose key seals the debate.
 SELECT count(DISTINCT event.owner_ref),min(event.owner_ref::text)::uuid INTO v_owners,v_owner FROM core.run_ownership_event AS event WHERE event.run_id=v_run;
 SELECT account.user_id INTO v_user FROM identity."user" AS account WHERE account.owner_ref=v_owner AND account.state='active';
 IF v_user IS NULL OR EXISTS(SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id=v_user AND closing.cancelled_at IS NULL) THEN
  RETURN jsonb_build_object('outcome','ACCOUNT_CLOSED');
 END IF;
 IF v_owners<>1 THEN RETURN jsonb_build_object('outcome','NOT_ALLOWED');END IF;
 SELECT consent.enabled INTO v_on FROM identity.reply_read_consent AS consent WHERE consent.user_id=v_user FOR SHARE;
 IF v_on IS DISTINCT FROM true THEN RETURN jsonb_build_object('outcome','NOT_ALLOWED');END IF;
 IF core.run_private_content_is_live(v_run) IS DISTINCT FROM true THEN RETURN jsonb_build_object('outcome','DEBATE_GONE');END IF;
 t:=clock_timestamp();
 INSERT INTO identity.reply_read(operation_id,user_id,run_id,raw_artifact_id,staff_id,reason_code,read_at) VALUES(p_operation,v_user,v_run,p_artifact,p_staff,p_reason,t);
 RETURN jsonb_build_object('outcome','OPEN','userId',v_user,'runId',v_run,'readAt',t);
END $$;

-- The sealed reply of an opening already recorded in this transaction (its record names this staff member and this reply, and was
-- written within the last minute): {sealed: the envelope or null, plain: the text only for a reply stored before sealing, parseStatus}.
CREATE OR REPLACE FUNCTION identity.reply_read_sealed_internal(p_operation uuid,p_staff uuid,p_artifact uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN
 SELECT jsonb_build_object('sealed',reply.content_ciphertext,'plain',CASE WHEN reply.content_ciphertext IS NULL THEN reply.raw_text END,
   'parseStatus',reply.parse_status) INTO v
 FROM identity.reply_read AS opened JOIN ledger.raw_artifact AS reply ON reply.raw_artifact_id=opened.raw_artifact_id AND reply.run_id=opened.run_id
 WHERE opened.operation_id=p_operation AND opened.staff_id=p_staff AND opened.raw_artifact_id=p_artifact
  AND opened.read_at>clock_timestamp()-interval '1 minute';
 IF v IS NULL THEN RAISE EXCEPTION 'REPLY_READ_NOT_RECORDED';END IF;
 RETURN v;
END $$;

-- After the API opened the seal: 'OPEN' only while the server's setting is on, the opening's record is this staff member's and at most
-- two minutes old, the account is live with no closing asked for, the debate is live, and the person's switch is on and was turned on
-- before the opening began (turned off since, even if on again, refuses). Else the refusal, as above.
CREATE OR REPLACE FUNCTION identity.reply_read_confirm_internal(p_operation uuid,p_staff uuid,p_offered boolean) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r identity.reply_read%ROWTYPE;
BEGIN
 IF p_offered IS DISTINCT FROM true THEN RETURN 'NOT_OFFERED';END IF;
 SELECT * INTO r FROM identity.reply_read AS opened WHERE opened.operation_id=p_operation AND opened.staff_id=p_staff;
 -- No record: the account was erased since (its records left with it), or this is no opening of this staff member's.
 IF r.operation_id IS NULL THEN RETURN 'ACCOUNT_CLOSED';END IF;
 IF NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.user_id=r.user_id AND account.state='active')
  OR EXISTS(SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id=r.user_id AND closing.cancelled_at IS NULL) THEN
  RETURN 'ACCOUNT_CLOSED';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM identity.reply_read_consent AS consent WHERE consent.user_id=r.user_id AND consent.enabled AND consent.on_at<=r.read_at)
  OR r.read_at<=clock_timestamp()-interval '2 minutes' THEN
  RETURN 'NOT_ALLOWED';
 END IF;
 IF core.run_private_content_is_live(r.run_id) IS DISTINCT FROM true THEN RETURN 'DEBATE_GONE';END IF;
 RETURN 'OPEN';
END $$;

-- 3. The Owner's doors --------------------------------------------------------------------------------------------------------------
-- One opening. TEAM_GRANT (the Owner's alone) before anything, the alert intent required (the team tools must be open), the checks and
-- the person's record, then the audit row with its alert, and only then the sealed reply; TEAM_GRANT again at the end. A refusal
-- writes nothing and hands back nothing sealed. The reason code is kept in the person's record and bound into the audit row's request hash.
CREATE OR REPLACE FUNCTION staff.open_reply_read(p_context jsonb,p_token text,p_artifact uuid,p_reason text,p_operation uuid,p_alert jsonb,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid;v_user uuid:=(p_context->>'userId')::uuid;v_opened jsonb;v_sealed jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE';END IF;
 v_opened:=identity.reply_read_open_internal(v_staff,p_artifact,p_reason,p_operation,p_offered);
 IF v_opened->>'outcome'='OPEN' THEN
  PERFORM staff.record_mutation(p_operation,'GRANT',v_staff,v_staff,
   jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','reply-read:'||p_artifact::text),v_user,p_alert,
   jsonb_build_array(v_staff,p_artifact,v_opened->>'runId',v_opened->>'userId',p_reason,p_operation));
  IF NOT EXISTS(SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id=p_operation AND audit.ticket_ref='reply-read:'||p_artifact::text) THEN
   RAISE EXCEPTION 'REPLY_READ_NOT_AUDITED';
  END IF;
  v_sealed:=identity.reply_read_sealed_internal(p_operation,v_staff,p_artifact);
 END IF;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN jsonb_build_object('outcome',v_opened->>'outcome')
  ||CASE WHEN v_sealed IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('runId',v_opened->>'runId','readAt',v_opened->'readAt')||v_sealed END;
END $$;

-- The confirmation of an opening, by the staff member who made it: {outcome: OPEN | <refusal>}.
CREATE OR REPLACE FUNCTION staff.confirm_reply_read(p_context jsonb,p_token text,p_operation uuid,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_outcome text;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_outcome:=identity.reply_read_confirm_internal(p_operation,(p_context->>'staffId')::uuid,p_offered);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN jsonb_build_object('outcome',v_outcome);
END $$;

-- 4. Owners and the exact grants -----------------------------------------------------------------------------------------------------
-- The tables and the identity functions take the identity owner of 0200's objects (the owner of identity.read_email_settings), as
-- 0200's switch does; the two doors are the staff owner's, as 0196's and 0234's are, and that owner may call the three internal
-- functions they call. No login reads or writes a table.
-- n1: reviewed gives only the new objects their owners and their grants; touches no earlier object
DO $reply_reading_owner$
DECLARE v_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.read_email_settings(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.reply_read_consent','identity.reply_read'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.reply_reading_state_internal(uuid)','identity.read_reply_reading(jsonb)',
    'identity.switch_on_reply_reading(jsonb,jsonb)','identity.switch_off_reply_reading(jsonb,jsonb)',
    'identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean)','identity.reply_read_sealed_internal(uuid,uuid,uuid)',
    'identity.reply_read_confirm_internal(uuid,uuid,boolean)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  -- What the identity functions call and read: the step refuses to apply where their owner could not.
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.assert_session_current(uuid,uuid,text)',
    'identity.email_code_assert_source_internal(jsonb)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)',
    'core.run_private_content_is_live(uuid)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='REPLY_READING_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity."user"','identity.account_erasure_request','ledger.raw_artifact','ledger.ledger_entry',
    'core.run_ownership_event'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner,v_name,'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='REPLY_READING_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
END
$reply_reading_owner$;
ALTER FUNCTION staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.confirm_reply_read(jsonb,text,uuid,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON identity.reply_read_consent,identity.reply_read
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION identity.reply_reading_state_internal(uuid),identity.read_reply_reading(jsonb),
  identity.switch_on_reply_reading(jsonb,jsonb),identity.switch_off_reply_reading(jsonb,jsonb),
  identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean),identity.reply_read_sealed_internal(uuid,uuid,uuid),
  identity.reply_read_confirm_internal(uuid,uuid,boolean),
  staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean),staff.confirm_reply_read(jsonb,text,uuid,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The person's switch: the API's authorization login, as 0200's.
GRANT EXECUTE ON FUNCTION identity.read_reply_reading(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.switch_on_reply_reading(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.switch_off_reply_reading(jsonb,jsonb) TO debateai_authorization_runtime;
-- The staff owner calls the three internal functions from its two doors.
GRANT EXECUTE ON FUNCTION identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.reply_read_sealed_internal(uuid,uuid,uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.reply_read_confirm_internal(uuid,uuid,boolean) TO debateai_staff_security_owner;
-- The Owner's doors: the API's billing role, as 0196's and 0234's.
GRANT EXECUTE ON FUNCTION staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.confirm_reply_read(jsonb,text,uuid,boolean) TO debateai_billing_runtime;

-- 5. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------------
DO $reply_reading_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.reply_read_consent','identity.reply_read'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid=pg_catalog.to_regclass(v_name) AND t.tgname='reject_truncate' AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT truncate %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime',
      'debateai_replay','debateai_data_export_worker','debateai_staff_security_owner','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role,v_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid='identity.reply_read'::regclass AND t.tgname='reply_read_immutable' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT immutable';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.reply_reading_state_internal(uuid)','identity.read_reply_reading(jsonb)',
    'identity.switch_on_reply_reading(jsonb,jsonb)','identity.switch_off_reply_reading(jsonb,jsonb)',
    'identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean)','identity.reply_read_sealed_internal(uuid,uuid,uuid)',
    'identity.reply_read_confirm_internal(uuid,uuid,boolean)',
    'staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean)','staff.confirm_reply_read(jsonb,text,uuid,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig='{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT definer %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime',
      'debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role,v_name,'EXECUTE') <> (
          (v_role='debateai_authorization_runtime' AND v_name IN ('identity.read_reply_reading(jsonb)','identity.switch_on_reply_reading(jsonb,jsonb)',
            'identity.switch_off_reply_reading(jsonb,jsonb)'))
          OR (v_role='debateai_billing_runtime' AND v_name IN ('staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean)',
            'staff.confirm_reply_read(jsonb,text,uuid,boolean)'))) THEN
        RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean)','staff.confirm_reply_read(jsonb,text,uuid,boolean)'] LOOP
    IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure(v_name)))<>'debateai_staff_security_owner' THEN
      RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT door %', v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean)','identity.reply_read_sealed_internal(uuid,uuid,uuid)',
    'identity.reply_read_confirm_internal(uuid,uuid,boolean)','staff.require_http_authority(jsonb,text,text)',
    'staff.record_mutation(uuid,text,uuid,uuid,jsonb,uuid,jsonb,jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner',v_name,'EXECUTE') THEN
      RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege('debateai_staff_security_owner','staff.audit_event','SELECT') THEN
    RAISE EXCEPTION 'REPLY_READING_0235_CONTRACT staff owner audit';
  END IF;
END
$reply_reading_contract$;
