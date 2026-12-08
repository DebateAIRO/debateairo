-- 0235 · Reading the AIs' work, to help us improve (migrations/lineage/README.md "Reading the AIs' work (0235)").
--
-- Plain words. Every reply an AI sends in a debate is stored with its run, and its text is sealed under the debate's own key
-- (packages/ledger appendRawArtifact), so nobody reads it, the team included. This step lets the team open one such reply, good or
-- failed, with its technical facts, to find faults and make the answers better. Who may open: the Owner, and each team member the
-- Owner gave "may read AI work" on the Team page during the Owner's current designation (staff.ai_work_reader; it lapses when the
-- member is disabled and whenever the Owner's designation changes). What may be opened, only while the server offers it (the API's
-- setting IMPROVE_READING_OFFERED; the database cannot read the server's settings, so the API hands its value in on every call and
-- the database refuses when it is off):
--   - a reply of a public Free debate: asked on Free, published by 0137's Free publish (free_public_ask PUBLISHED) and on its public
--     page now (core.current_publication_of_run: not taken down, not held by a review); for a dig, the same of the debate it was dug
--     from (0207's walk), and the dig's own contribution allowed onto that page (public_contribution ALLOWED);
--   - a reply of a public debate's report call (packages/story PUBLIC_REPORT_CALL_SITE, its backup and structure repair included),
--     while that debate is on its public page now;
--   - a reply of any other run (a paid-plan debate; a Free debate never published, not yet published, refused, failed, from before
--     the Free publish, taken down or held; a dig kept private, unsettled or unavailable; a report call whose page is gone) only
--     while that run's person has "Help us improve" on at that moment. It is on unless they turned it off in Settings
--     (identity.improve_setting: no row means on).
-- Always refused: a debate erased or whose key is gone, a debate whose account is closed or closing (Free ones too), a debate that
-- changed hands, and everything while the server's setting is off. A refusal opens nothing and writes nothing.
--
-- Every opening is written down before the sealed reply is handed out, in the staff audit trail (the existing event of a change under
-- TEAM_GRANT, reason SECURITY_RESPONSE, reference `ai-work-read:<reply id>`, with the independent alert): who, when and which reply,
-- and through the reply its debate. The person is shown no count and no record. The database never opens a seal: it holds no key.
-- The API opens it afterwards and asks the database again before it shows anything.
--
--   identity.improve_setting    one row per account that turned "Help us improve" off at least once: whether it is on now, when it
--                               was last turned off and last turned back on. No row means on.
--   identity.ai_work_opening    one row per opening while it is being made: the ids, the basis it was allowed on and when. Shown to
--                               nobody; the confirmation reads it, and a row older than an hour goes at the next opening.
--   staff.ai_work_reader        the team members the Owner gave "may read AI work", and when it was taken back. Not a capability of
--                               staff.subject on purpose (as 0142's partner): adding one is a drained step, and this one is not.
--
-- The person's three functions, on the API's authorization login, gated by the signed-in session's current token as 0200's switch is:
--   identity.read_improve_setting(jsonb)              on or off, since when it is off, and whether Settings shows the switch.
--   identity.turn_off_improve_setting(jsonb,jsonb)    off, always, whatever the server's setting; the person's own audit event.
--   identity.turn_on_improve_setting(jsonb,jsonb)     back on, only while the server offers it; the person's own audit event.
-- The team's doors, on the API's billing role, as 0196's, 0209's and 0234's:
--   staff.read_ai_problems_v2(...)    0234's read for the Owner, and for a member who may read AI work only while the server
--                                     offers the reading and with every charge left out. 0234's own door stays the Owner's.
--   staff.open_ai_work(...)           in one transaction: the checks, with the person's setting held against a change until the
--                                     end; then the opening's row and the audit row; only then the sealed reply and its facts.
--   staff.confirm_ai_work(...)        after the API opened the seal: the server's setting, the reader, the account, the debate and,
--                                     for a paid-plan debate, the person's setting never turned off since the opening began.
--   staff.read_ai_work_readers(...)   the Owner's list of members and who may read AI work.
--   staff.change_ai_work_reader(...)  the Owner gives or takes it back, with a fresh key proof made under TEAM_GRANT, as 0186's list.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          three new tables and sixteen new functions; nothing older is altered, dropped, renamed, revoked or replaced,
--                   and no CHECK of an earlier table is widened: the audit rows use 0085's existing event GRANT with the reasons
--                   SECURITY_RESPONSE and GRANT_CHANGE, as 0196's "Try again" and 0209's re-open do.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names
-- no earlier migration defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, core.install_truncate_guard
-- (idempotent, 0056).

CREATE TABLE IF NOT EXISTS identity.improve_setting (
 user_id uuid PRIMARY KEY REFERENCES identity."user" ON DELETE CASCADE,
 enabled boolean NOT NULL,
 -- When it was last turned off (a row exists only once it was), and last turned back on (null until then).
 off_at timestamptz NOT NULL,
 on_at timestamptz,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((NOT enabled AND (on_at IS NULL OR on_at<=off_at)) OR (enabled AND on_at IS NOT NULL AND off_at<=on_at))
);

CREATE TABLE IF NOT EXISTS identity.ai_work_opening (
 -- The staff audit row's operation id (staff.audit_event.operation_id), one opening each.
 operation_id uuid PRIMARY KEY,
 -- The account whose debate the reply is in; the row leaves with it, and the confirmation then refuses.
 user_id uuid NOT NULL REFERENCES identity."user" ON DELETE CASCADE,
 run_id uuid NOT NULL,
 raw_artifact_id uuid NOT NULL,
 staff_id uuid NOT NULL,
 -- What allowed it: FREE (a public Free debate, or a dig allowed onto its page), PUBLIC_REPORT (a public debate's report call) or
 -- PAID (anything else: the person's setting was on).
 basis text NOT NULL CHECK(basis IN('FREE','PUBLIC_REPORT','PAID')),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ai_work_opening_opened ON identity.ai_work_opening(opened_at);
-- An opening's row says what was checked; nothing changes it afterwards. It goes when it is an hour old, or with its account.
DROP TRIGGER IF EXISTS ai_work_opening_immutable ON identity.ai_work_opening;
CREATE TRIGGER ai_work_opening_immutable BEFORE UPDATE ON identity.ai_work_opening
 FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

CREATE TABLE IF NOT EXISTS staff.ai_work_reader (
 reader_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 staff_id uuid NOT NULL REFERENCES staff.subject,
 granted_by_staff_id uuid NOT NULL,
 -- The giver's designation as Owner (staff.owner_designation.designation_id): a gift counts only while that very designation is the
 -- active one, so it lapses when the Owner changes, and stays lapsed when the same person becomes Owner again.
 granted_designation_id uuid NOT NULL,
 granted_operation_id uuid NOT NULL UNIQUE,
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- Taken back, or set aside by the next gift, by the Owner of the day, whoever gave it.
 revoked_at timestamptz,
 revoked_by_staff_id uuid,
 revoked_operation_id uuid UNIQUE,
 CHECK((revoked_at IS NULL) = (revoked_by_staff_id IS NULL) AND (revoked_at IS NULL) = (revoked_operation_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_work_reader_one_open ON staff.ai_work_reader(staff_id) WHERE revoked_at IS NULL;
-- The rows are the record of every gift and taking back: none is deleted.
DROP TRIGGER IF EXISTS ai_work_reader_kept ON staff.ai_work_reader;
CREATE TRIGGER ai_work_reader_kept BEFORE DELETE OR TRUNCATE ON staff.ai_work_reader
 FOR EACH STATEMENT EXECUTE FUNCTION staff.reject_mutation();

SELECT core.install_truncate_guard('identity.improve_setting');
SELECT core.install_truncate_guard('identity.ai_work_opening');

-- 1. What is public, and what allows an opening --------------------------------------------------------------------------------------
-- Whether a run's AI work is public now: its root (0207's walk) was asked on Free, published by 0137's Free publish and is on its
-- public page now (core.current_publication_of_run, which a takedown or a review's hold empties); and the run is that root, or a dig
-- whose own contribution the check allowed onto the page. Anything else (no ask row, no outcome yet, refused, failed, taken down,
-- held, a private dig, an unsettled, refused or unavailable contribution) is not public.
CREATE OR REPLACE FUNCTION identity.ai_work_public_run_internal(p_run uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE((SELECT root.plan_tier='free'
   AND EXISTS(SELECT 1 FROM identity.free_public_ask AS ask WHERE ask.run_id=root.run_id AND ask.outcome='PUBLISHED')
   AND core.current_publication_of_run(root.run_id) IS NOT NULL
   AND (p_run=root.run_id OR EXISTS(SELECT 1 FROM identity.public_contribution AS dig WHERE dig.dig_run_id=p_run AND dig.outcome='ALLOWED'))
  FROM ledger.ai_cost_roots(ARRAY[p_run]) AS found JOIN core.run AS root ON root.run_id=found.root_run_id),false)
$$;

-- What allows an opening of one reply of a run, now: PUBLIC_REPORT (a public debate's report call, its backup checker's and its
-- structure repair's keys included, while that debate is on its public page now), FREE (the run's AI work is public now, above) or
-- PAID (anything else: the run's person's "Help us improve" decides).
CREATE OR REPLACE FUNCTION identity.ai_work_basis_internal(p_run uuid,p_artifact uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=p_run AND entry.raw_artifact_ref=p_artifact
    AND entry.call_site_key ~ '^(REPAIR:STRUCTURE:)?PUBLIC_REPORT:')
   AND core.current_publication_of_run((SELECT found.root_run_id FROM ledger.ai_cost_roots(ARRAY[p_run]) AS found)) IS NOT NULL THEN 'PUBLIC_REPORT'
  WHEN identity.ai_work_public_run_internal(p_run) THEN 'FREE'
  ELSE 'PAID' END
$$;

-- 2. The person's setting -----------------------------------------------------------------------------------------------------------
-- What the person's Settings show: {state: on|off, offSince, shown}. `shown`: the person turned it off at least once, or owns a run
-- whose AI work is not public now (identity.ai_work_public_run_internal): a paid-plan debate, or a Free debate or dig that is not on
-- a public page. A person whose plan is a paid one now but who has no debate yet is shown it by the page, which knows the plan.
-- Nothing about any opening.
CREATE OR REPLACE FUNCTION identity.improve_setting_state_internal(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'state',CASE WHEN setting.enabled IS DISTINCT FROM false THEN 'on' ELSE 'off' END,
  'offSince',CASE WHEN setting.enabled IS false THEN setting.off_at END,
  'shown',setting.user_id IS NOT NULL
   OR EXISTS(SELECT 1 FROM identity."user" AS account JOIN core.run_ownership_event AS event ON event.owner_ref=account.owner_ref
    WHERE account.user_id=asked.user_id AND NOT identity.ai_work_public_run_internal(event.run_id)))
 FROM (SELECT p_user AS user_id) AS asked LEFT JOIN identity.improve_setting AS setting ON setting.user_id=asked.user_id
$$;

-- The signed-in person's own setting, for the session's current token alone.
CREATE OR REPLACE FUNCTION identity.read_improve_setting(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;
BEGIN
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.improve_setting_state_internal(u);
END $$;

-- Off: the signed-in session alone, always, whatever the server's setting. It waits for an opening of this person's debates that is
-- being checked (that opening holds the person's lock), and an opening not yet confirmed is refused at its confirmation. An audit
-- event of the person's own when it changes.
CREATE OR REPLACE FUNCTION identity.turn_off_improve_setting(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 -- One change of this person's setting at a time, and none while an opening of their debates is checked; the time is taken after.
 PERFORM pg_advisory_xact_lock(hashtextextended('improve-setting:'||u::text,0));
 t:=clock_timestamp();
 INSERT INTO identity.improve_setting(user_id,enabled,off_at,changed_at) VALUES(u,false,t,t)
 ON CONFLICT(user_id) DO UPDATE SET enabled=false,off_at=t,changed_at=t WHERE identity.improve_setting.enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>0 THEN
  PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
   'identity.improve_setting.OFF','identity.improve_setting',gen_random_uuid()::text,t,p_source,'ALLOW',true,NULL);
 END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.improve_setting_state_internal(u);
END $$;

-- Back on: the signed-in session alone, by the person's own request, only while the server offers it (`offered`, the API's setting,
-- must be true). On with no row stays as it is. An audit event of the person's own when it changes.
CREATE OR REPLACE FUNCTION identity.turn_on_improve_setting(p jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u uuid:=(p->>'userId')::uuid;s uuid:=(p->>'sessionId')::uuid;t timestamptz;n integer;
BEGIN
 PERFORM identity.consume_runtime_audit_attempt();
 PERFORM identity.email_code_assert_source_internal(p_source);
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.user_id=u AND account.state='active') THEN
  RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';
 END IF;
 IF p->'offered' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'IMPROVE_SETTING_NOT_OFFERED';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('improve-setting:'||u::text,0));
 t:=clock_timestamp();
 UPDATE identity.improve_setting SET enabled=true,on_at=t,changed_at=t WHERE user_id=u AND NOT enabled;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>0 THEN
  PERFORM identity.append_audit_event_internal(gen_random_uuid(),(SELECT audit_token FROM identity."user" WHERE user_id=u)::text,
   'identity.improve_setting.ON','identity.improve_setting',gen_random_uuid()::text,t,p_source,'ALLOW',true,NULL);
 END IF;
 IF identity.assert_session_current(u,s,p->>'tokenHash') IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSUMER_SECURITY_INVALID';END IF;
 RETURN identity.improve_setting_state_internal(u);
END $$;

-- 3. An opening, inside the database -------------------------------------------------------------------------------------------------
-- The checks of one opening, then its row. {outcome: OPEN, basis, userId, runId, openedAt} or {outcome: <refusal>} with nothing
-- written. Refusals, the first that fits: NOT_OFFERED (the server's setting is off), NOT_AI_WORK (no such reply, or not an AI call's
-- reply of its own run), ACCOUNT_CLOSED (no live account owns the debate, or its closing is asked for), CHANGED_HANDS (the debate
-- has had more than one owner), DEBATE_GONE (the debate was erased or its key is gone), TURNED_OFF (basis PAID, and the run's person
-- turned "Help us improve" off). For PAID the person's lock is held shared until the transaction ends, so a change of the setting
-- waits for it and is then seen by the confirmation. Reads no reply and no sealed column.
CREATE OR REPLACE FUNCTION identity.ai_work_open_internal(p_staff uuid,p_artifact uuid,p_operation uuid,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_run uuid;v_owner uuid;v_owners integer;v_user uuid;v_basis text;t timestamptz;
BEGIN
 IF p_staff IS NULL OR p_artifact IS NULL OR p_operation IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='AI_WORK_INPUT_INVALID';
 END IF;
 IF p_offered IS DISTINCT FROM true THEN RETURN jsonb_build_object('outcome','NOT_OFFERED');END IF;
 SELECT reply.run_id INTO v_run FROM ledger.raw_artifact AS reply WHERE reply.raw_artifact_id=p_artifact;
 -- An AI's reply: a model call of the reply's own run names it, and no other kind of row does.
 IF v_run IS NULL
  OR NOT EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=v_run AND entry.raw_artifact_ref=p_artifact AND entry.action_kind='MODEL_CALL')
  OR EXISTS(SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id=v_run AND entry.raw_artifact_ref=p_artifact AND entry.action_kind<>'MODEL_CALL') THEN
  RETURN jsonb_build_object('outcome','NOT_AI_WORK');
 END IF;
 -- The debate's account: every ownership event of the run names one owner, the one whose key seals the run.
 SELECT count(DISTINCT event.owner_ref),min(event.owner_ref::text)::uuid INTO v_owners,v_owner FROM core.run_ownership_event AS event WHERE event.run_id=v_run;
 SELECT account.user_id INTO v_user FROM identity."user" AS account WHERE account.owner_ref=v_owner AND account.state='active';
 IF v_user IS NULL OR EXISTS(SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id=v_user AND closing.cancelled_at IS NULL) THEN
  RETURN jsonb_build_object('outcome','ACCOUNT_CLOSED');
 END IF;
 IF v_owners<>1 THEN RETURN jsonb_build_object('outcome','CHANGED_HANDS');END IF;
 IF core.run_private_content_is_live(v_run) IS DISTINCT FROM true THEN RETURN jsonb_build_object('outcome','DEBATE_GONE');END IF;
 v_basis:=identity.ai_work_basis_internal(v_run,p_artifact);
 IF v_basis='PAID' THEN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('improve-setting:'||v_user::text,0));
  IF EXISTS(SELECT 1 FROM identity.improve_setting AS setting WHERE setting.user_id=v_user AND NOT setting.enabled) THEN
   RETURN jsonb_build_object('outcome','TURNED_OFF');
  END IF;
 END IF;
 t:=clock_timestamp();
 DELETE FROM identity.ai_work_opening AS old WHERE old.opened_at<t-interval '1 hour';
 INSERT INTO identity.ai_work_opening(operation_id,user_id,run_id,raw_artifact_id,staff_id,basis,opened_at) VALUES(p_operation,v_user,v_run,p_artifact,p_staff,v_basis,t);
 RETURN jsonb_build_object('outcome','OPEN','basis',v_basis,'userId',v_user,'runId',v_run,'openedAt',t);
END $$;

-- The sealed reply of an opening already written in this transaction (its row names this staff member and this reply, and is at most a
-- minute old), with the technical facts the ledger keeps beside it: {sealed: the envelope or null, plain: the text only for a reply
-- stored before sealing, facts: {parseStatus, failureClass, finishReason, limit, thinkingTokens, issues, site, model, outcome, level,
-- startedAt, finishedAt}}. The facts are codes, ids, counts and times: the reply's call is its run's newest model call that names it.
CREATE OR REPLACE FUNCTION identity.ai_work_sealed_internal(p_operation uuid,p_staff uuid,p_artifact uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN
 SELECT jsonb_build_object('sealed',reply.content_ciphertext,'plain',CASE WHEN reply.content_ciphertext IS NULL THEN reply.raw_text END,
   'facts',jsonb_build_object('parseStatus',reply.parse_status,'failureClass',reply.reply_failure_class,
    'finishReason',CASE WHEN reply.metadata_json->>'finish_reason' ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN reply.metadata_json->>'finish_reason' END,
    'limit',CASE WHEN reply.metadata_json->>'token_ceiling' ~ '^[0-9]{1,9}$' THEN (reply.metadata_json->>'token_ceiling')::integer END,
    'thinkingTokens',reply.thinking_tokens,'issues',to_jsonb(reply.refusal_issues),
    'site',call.call_site_key,'model',call.actor_ref,'outcome',call.outcome,'level',call.thinking_level,
    'startedAt',call.started_at,'finishedAt',call.finished_at)) INTO v
 FROM identity.ai_work_opening AS opening
 JOIN ledger.raw_artifact AS reply ON reply.raw_artifact_id=opening.raw_artifact_id AND reply.run_id=opening.run_id
 LEFT JOIN LATERAL (SELECT entry.call_site_key,entry.actor_ref,entry.outcome,entry.thinking_level,entry.started_at,entry.finished_at
   FROM ledger.ledger_entry AS entry WHERE entry.run_id=opening.run_id AND entry.raw_artifact_ref=opening.raw_artifact_id AND entry.action_kind='MODEL_CALL'
   ORDER BY entry.sequence DESC LIMIT 1) AS call ON true
 WHERE opening.operation_id=p_operation AND opening.staff_id=p_staff AND opening.raw_artifact_id=p_artifact
  AND opening.opened_at>clock_timestamp()-interval '1 minute';
 IF v IS NULL THEN RAISE EXCEPTION 'AI_WORK_NOT_RECORDED';END IF;
 RETURN v;
END $$;

-- After the API opened the seal: 'OPEN' only while the server's setting is on, the opening is this staff member's and at most two
-- minutes old (else EXPIRED), its account is live with no closing asked for and still the debate's only owner, the debate is live
-- and, when the opening was PAID or its basis is PAID now (a public page taken down or held meanwhile, say), the person's setting
-- is on and was not turned off since the opening began (turned off and on again refuses too). Else the refusal, as above.
CREATE OR REPLACE FUNCTION identity.ai_work_confirm_internal(p_operation uuid,p_staff uuid,p_offered boolean) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o identity.ai_work_opening%ROWTYPE;v_owners integer;v_owner uuid;
BEGIN
 IF p_offered IS DISTINCT FROM true THEN RETURN 'NOT_OFFERED';END IF;
 SELECT * INTO o FROM identity.ai_work_opening AS opening WHERE opening.operation_id=p_operation AND opening.staff_id=p_staff;
 -- No row: the account was erased since (its rows left with it), or this is no opening of this staff member's.
 IF o.operation_id IS NULL THEN RETURN 'ACCOUNT_CLOSED';END IF;
 IF o.opened_at<=clock_timestamp()-interval '2 minutes' THEN RETURN 'EXPIRED';END IF;
 IF NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.user_id=o.user_id AND account.state='active')
  OR EXISTS(SELECT 1 FROM identity.account_erasure_request AS closing WHERE closing.user_id=o.user_id AND closing.cancelled_at IS NULL) THEN
  RETURN 'ACCOUNT_CLOSED';
 END IF;
 SELECT count(DISTINCT event.owner_ref),min(event.owner_ref::text)::uuid INTO v_owners,v_owner FROM core.run_ownership_event AS event WHERE event.run_id=o.run_id;
 IF v_owners<>1 OR NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.user_id=o.user_id AND account.owner_ref=v_owner) THEN
  RETURN 'CHANGED_HANDS';
 END IF;
 IF core.run_private_content_is_live(o.run_id) IS DISTINCT FROM true THEN RETURN 'DEBATE_GONE';END IF;
 IF (o.basis='PAID' OR identity.ai_work_basis_internal(o.run_id,o.raw_artifact_id)='PAID')
  AND EXISTS(SELECT 1 FROM identity.improve_setting AS setting WHERE setting.user_id=o.user_id
   AND (NOT setting.enabled OR setting.off_at>=o.opened_at)) THEN
  RETURN 'TURNED_OFF';
 END IF;
 RETURN 'OPEN';
END $$;

-- 4. Who may read the AIs' work ------------------------------------------------------------------------------------------------------
-- 'OWNER', 'READER' or null for a staff context and its session token. The Owner: TEAM_GRANT and the active owner designation (0142's
-- staff.authorize_action). A reader: an active member, not held, with a gift of "may read AI work" not taken back and given during
-- the owner designation that is active now; after any change of Owner, the Owner of the day gives it again.
CREATE OR REPLACE FUNCTION staff.ai_work_access_internal(p_context jsonb,p_token text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF staff.read_current_context(p_context,p_token) IS NULL THEN RETURN NULL;END IF;
 IF staff.authorize_action(p_context,'TEAM_GRANT') IS TRUE THEN RETURN 'OWNER';END IF;
 IF EXISTS(SELECT 1 FROM staff.ai_work_reader AS reader
   JOIN staff.subject AS member ON member.staff_id=reader.staff_id
   JOIN staff.owner_designation AS designation ON designation.designation_id=reader.granted_designation_id AND designation.active
   WHERE reader.staff_id=(p_context->>'staffId')::uuid AND reader.revoked_at IS NULL AND member.state='ACTIVE'
    AND member.user_id=(p_context->>'userId')::uuid AND identity.read_account_security_hold(member.user_id) IS DISTINCT FROM true) THEN
  RETURN 'READER';
 END IF;
 RETURN NULL;
END $$;

-- 0234's AI problems: the Owner always, as 0234's door; a reader only while the server offers the reading (`p_offered`, the API's
-- setting), and with every charge left out (`charge_micros` of each line and each send removed, `money` false): the AI cost figures
-- are the Owner's alone. Asked before anything is read and again at the end.
CREATE OR REPLACE FUNCTION staff.read_ai_problems_v2(p_context jsonb,p_token text,p_days integer,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.ai_work_access_internal(p_context,p_token);
 IF v_access IS NULL OR (v_access='READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=ledger.read_ai_problems(p_days);
 IF v_access='OWNER' THEN
  v_result:=v_result||jsonb_build_object('money',true);
 ELSE
  v_result:=v_result||jsonb_build_object('money',false,
   'lines',COALESCE((SELECT jsonb_agg(line.item-'charge_micros' ORDER BY line.at) FROM jsonb_array_elements(v_result->'lines') WITH ORDINALITY AS line(item,at)),'[]'::jsonb),
   'latest',COALESCE((SELECT jsonb_agg(sent.item-'charge_micros' ORDER BY sent.at) FROM jsonb_array_elements(v_result->'latest') WITH ORDINALITY AS sent(item,at)),'[]'::jsonb));
 END IF;
 IF staff.ai_work_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN v_result;
END $$;

-- One opening. The Owner or a reader before anything, the alert intent required (the team tools must be open), the checks and the
-- opening's row, then the audit row with its alert, and only then the sealed reply; the reader asked again at the end. A refusal
-- writes nothing and hands back nothing sealed.
CREATE OR REPLACE FUNCTION staff.open_ai_work(p_context jsonb,p_token text,p_artifact uuid,p_operation uuid,p_alert jsonb,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid;v_user uuid:=(p_context->>'userId')::uuid;v_opened jsonb;v_sealed jsonb;
BEGIN
 IF staff.ai_work_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE';END IF;
 v_opened:=identity.ai_work_open_internal(v_staff,p_artifact,p_operation,p_offered);
 IF v_opened->>'outcome'='OPEN' THEN
  PERFORM staff.record_mutation(p_operation,'GRANT',v_staff,v_staff,
   jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','ai-work-read:'||p_artifact::text),v_user,p_alert,
   jsonb_build_array(v_staff,p_artifact,v_opened->>'runId',v_opened->>'basis',p_operation));
  IF NOT EXISTS(SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id=p_operation AND audit.ticket_ref='ai-work-read:'||p_artifact::text) THEN
   RAISE EXCEPTION 'AI_WORK_NOT_AUDITED';
  END IF;
  v_sealed:=identity.ai_work_sealed_internal(p_operation,v_staff,p_artifact);
 END IF;
 IF staff.ai_work_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN jsonb_build_object('outcome',v_opened->>'outcome')
  ||CASE WHEN v_sealed IS NULL THEN '{}'::jsonb
   ELSE jsonb_build_object('basis',v_opened->>'basis','runId',v_opened->>'runId','openedAt',v_opened->'openedAt')||v_sealed END;
END $$;

-- The confirmation of an opening, by the staff member who made it, while they may still read: {outcome: OPEN | <refusal>}.
CREATE OR REPLACE FUNCTION staff.confirm_ai_work(p_context jsonb,p_token text,p_operation uuid,p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_outcome text;
BEGIN
 IF staff.ai_work_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_outcome:=identity.ai_work_confirm_internal(p_operation,(p_context->>'staffId')::uuid,p_offered);
 IF staff.ai_work_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN jsonb_build_object('outcome',v_outcome);
END $$;

-- 5. The Owner gives and takes back "may read AI work" -----------------------------------------------------------------------------
-- The Owner's list: every active member but the Owner, by when they joined, each with since when they may read AI work under the
-- Owner's current designation (a gift of an earlier one does not count). The page names a member by the pseudonym 0146's page uses.
CREATE OR REPLACE FUNCTION staff.read_ai_work_readers(p_context jsonb,p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid;v_designation uuid;v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 SELECT designation.designation_id INTO v_designation FROM staff.owner_designation AS designation WHERE designation.staff_id=v_staff AND designation.active;
 IF v_designation IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('staff_id',shown.staff_id,'pseudonym','staff-'||replace(shown.staff_id::text,'-',''),
   'since',reader.granted_at) ORDER BY shown.created_at,shown.staff_id),'[]'::jsonb) INTO v_result
 FROM (SELECT member.staff_id,member.created_at FROM staff.subject AS member
   WHERE member.state='ACTIVE' AND member.staff_id<>v_staff
    AND NOT EXISTS(SELECT 1 FROM staff.owner_designation AS designation WHERE designation.staff_id=member.staff_id AND designation.active)
   ORDER BY member.created_at,member.staff_id LIMIT 100) AS shown
 LEFT JOIN staff.ai_work_reader AS reader ON reader.staff_id=shown.staff_id AND reader.revoked_at IS NULL AND reader.granted_designation_id=v_designation;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN jsonb_build_object('members',v_result);
END $$;

-- The body a proof for a change binds, the same canonical JSON the API digests (apps/api/src/staff/ai-work-read.ts): the action
-- TEAM_GRANT, which change, the member and the operation.
CREATE OR REPLACE FUNCTION staff.ai_work_reader_body(p_command jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 RETURN register.canonical_json_text(json_build_object('action','TEAM_GRANT','intent',p_command->>'intent','target_id',p_command->>'targetId',
  'expected_revision',0,'operation_id',p_command->>'operationId')::text);
END $$;

-- The one door. p_command is {intent: AI_WORK_READER_GIVE | AI_WORK_READER_TAKE_BACK, targetId (the member's staff id), operationId};
-- p_alert is the independent alert, required (the team tools must be open; while they are locked nobody can open anything either).
-- The audit row: the existing event GRANT, the reason GRANT_CHANGE and a reference saying which change, the member as its subject.
CREATE OR REPLACE FUNCTION staff.change_ai_work_reader(p_context jsonb,p_proof uuid,p_binding jsonb,p_command jsonb,p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_staff uuid:=(p_context->>'staffId')::uuid;v_user uuid:=(p_context->>'userId')::uuid;
 v_intent text;v_target uuid;v_operation uuid;v_member staff.subject%ROWTYPE;v_designation uuid;v_given boolean;v_open boolean;t timestamptz;
BEGIN
 IF core.jsonb_has_exact_keys(p_command,ARRAY['intent','targetId','operationId']) IS DISTINCT FROM true
  OR jsonb_typeof(p_command->'intent') IS DISTINCT FROM 'string' OR (p_command->>'intent') NOT IN('AI_WORK_READER_GIVE','AI_WORK_READER_TAKE_BACK')
  OR jsonb_typeof(p_command->'targetId') IS DISTINCT FROM 'string' OR (p_command->>'targetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR jsonb_typeof(p_command->'operationId') IS DISTINCT FROM 'string' OR (p_command->>'operationId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'AI_WORK_READER_COMMAND_INVALID';
 END IF;
 v_intent:=p_command->>'intent';v_target:=(p_command->>'targetId')::uuid;v_operation:=(p_command->>'operationId')::uuid;
 -- Both accounts' security state held still, then one change of the list at a time.
 PERFORM identity.lock_security_subjects(ARRAY[v_user]||COALESCE((SELECT ARRAY[member.user_id] FROM staff.subject AS member
  WHERE member.staff_id=v_target AND member.user_id IS NOT NULL),ARRAY[]::uuid[]));
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:ai-work-readers',0));
 SELECT designation.designation_id INTO v_designation FROM staff.owner_designation AS designation WHERE designation.staff_id=v_staff AND designation.active;
 IF staff.authorize_action(p_context,'TEAM_GRANT') IS DISTINCT FROM true OR v_designation IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_AUTHORITY_INVALID';
 END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE';END IF;
 IF p_binding->>'action' IS DISTINCT FROM 'TEAM_GRANT' OR p_binding->>'targetId' IS DISTINCT FROM v_target::text
  OR p_binding->>'operationId' IS DISTINCT FROM v_operation::text OR p_binding->'expectedRevision' IS DISTINCT FROM '0'::jsonb
  OR p_binding->>'bodySha256' IS DISTINCT FROM encode(sha256(convert_to(staff.ai_work_reader_body(p_command),'UTF8')),'hex') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_PROOF_INVALID';
 END IF;
 SELECT * INTO v_member FROM staff.subject WHERE staff_id=v_target FOR UPDATE;
 -- A gift counts only under the designation it was given in; any open row, whoever gave it, is the Owner of the day's to take back.
 v_given:=EXISTS(SELECT 1 FROM staff.ai_work_reader AS reader WHERE reader.staff_id=v_target AND reader.revoked_at IS NULL
  AND reader.granted_designation_id=v_designation);
 v_open:=EXISTS(SELECT 1 FROM staff.ai_work_reader AS reader WHERE reader.staff_id=v_target AND reader.revoked_at IS NULL);
 IF v_intent='AI_WORK_READER_GIVE' THEN
  IF v_member.staff_id IS NULL OR v_member.state<>'ACTIVE' OR v_member.staff_id=v_staff
   OR identity.read_account_security_hold(v_member.user_id) IS DISTINCT FROM false
   OR EXISTS(SELECT 1 FROM staff.owner_designation WHERE staff_id=v_target AND active) THEN
   RAISE EXCEPTION 'STAFF_TARGET_INVALID';
  END IF;
  IF v_given THEN RAISE EXCEPTION 'AI_WORK_READER_ALREADY';END IF;
 ELSIF NOT v_open THEN RAISE EXCEPTION 'AI_WORK_READER_NOT_GIVEN';
 END IF;
 -- Used once: a second press, or the same proof again, needs a new touch of the key.
 PERFORM staff.consume_action(p_context,p_proof,p_binding,'TEAM_GRANT','TEAM_GRANT',v_target,v_operation);
 t:=clock_timestamp();
 -- Any open gift, an earlier designation's included, is set aside by this change, whichever it is; a new gift is this designation's.
 UPDATE staff.ai_work_reader SET revoked_at=t,revoked_by_staff_id=v_staff,revoked_operation_id=v_operation WHERE staff_id=v_target AND revoked_at IS NULL;
 IF v_intent='AI_WORK_READER_GIVE' THEN
  INSERT INTO staff.ai_work_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id,granted_at) VALUES(v_target,v_staff,v_designation,v_operation,t);
 END IF;
 RETURN staff.record_mutation(v_operation,'GRANT',v_staff,v_target,
  jsonb_build_object('code','GRANT_CHANGE','ticketRef',CASE v_intent WHEN 'AI_WORK_READER_GIVE' THEN 'ai-work-reader:give' ELSE 'ai-work-reader:take-back' END),
  v_user,p_alert,jsonb_build_array(v_staff,p_binding,p_command));
END $$;

-- 6. Owners and the exact grants -----------------------------------------------------------------------------------------------------
-- The identity tables and functions take the identity owner of 0200's objects (the owner of identity.read_email_settings), as 0200's
-- switch does; the staff table, the doors and the body are the staff owner's, as 0186's, 0196's and 0234's are, and that owner may call
-- the three identity functions the doors call. No login reads or writes a table.
-- n1: reviewed gives only the new objects their owners and their grants; touches no earlier object
DO $ai_work_reading_owner$
DECLARE v_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid='identity.read_email_settings(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['identity.improve_setting','identity.ai_work_opening'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.ai_work_public_run_internal(uuid)','identity.ai_work_basis_internal(uuid,uuid)',
    'identity.improve_setting_state_internal(uuid)','identity.read_improve_setting(jsonb)',
    'identity.turn_off_improve_setting(jsonb,jsonb)','identity.turn_on_improve_setting(jsonb,jsonb)',
    'identity.ai_work_open_internal(uuid,uuid,uuid,boolean)','identity.ai_work_sealed_internal(uuid,uuid,uuid)',
    'identity.ai_work_confirm_internal(uuid,uuid,boolean)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  -- What the identity functions call and read: the step refuses to apply where their owner could not.
  FOREACH v_name IN ARRAY ARRAY['identity.consume_runtime_audit_attempt()','identity.assert_session_current(uuid,uuid,text)',
    'identity.email_code_assert_source_internal(jsonb)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamp with time zone,jsonb,text,boolean,text)',
    'core.run_private_content_is_live(uuid)','ledger.ai_cost_roots(uuid[])','core.current_publication_of_run(uuid)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner,v_name,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AI_WORK_READING_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity."user"','identity.account_erasure_request','ledger.raw_artifact','ledger.ledger_entry',
    'core.run_ownership_event','core.run','identity.free_public_ask','identity.public_contribution'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner,v_name,'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='AI_WORK_READING_OWNER_UNABLE '||v_name;
    END IF;
  END LOOP;
END
$ai_work_reading_owner$;
ALTER TABLE staff.ai_work_reader OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.ai_work_access_internal(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_ai_problems_v2(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.confirm_ai_work(jsonb,text,uuid,boolean) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_ai_work_readers(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.ai_work_reader_body(jsonb) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON identity.improve_setting,identity.ai_work_opening,staff.ai_work_reader
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON identity.improve_setting,identity.ai_work_opening FROM debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.ai_work_public_run_internal(uuid),identity.ai_work_basis_internal(uuid,uuid),
  identity.improve_setting_state_internal(uuid),identity.read_improve_setting(jsonb),
  identity.turn_off_improve_setting(jsonb,jsonb),identity.turn_on_improve_setting(jsonb,jsonb),
  identity.ai_work_open_internal(uuid,uuid,uuid,boolean),identity.ai_work_sealed_internal(uuid,uuid,uuid),
  identity.ai_work_confirm_internal(uuid,uuid,boolean),
  staff.ai_work_access_internal(jsonb,text),staff.read_ai_problems_v2(jsonb,text,integer,boolean),
  staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean),staff.confirm_ai_work(jsonb,text,uuid,boolean),
  staff.read_ai_work_readers(jsonb,text),staff.ai_work_reader_body(jsonb),staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The person's setting: the API's authorization login, as 0200's.
GRANT EXECUTE ON FUNCTION identity.read_improve_setting(jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.turn_off_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.turn_on_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;
-- The staff owner calls the three opening functions from its doors.
GRANT EXECUTE ON FUNCTION identity.ai_work_open_internal(uuid,uuid,uuid,boolean) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.ai_work_sealed_internal(uuid,uuid,uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.ai_work_confirm_internal(uuid,uuid,boolean) TO debateai_staff_security_owner;
-- The team's doors: the API's billing role, as 0186's, 0209's and 0234's.
GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v2(jsonb,text,integer,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.confirm_ai_work(jsonb,text,uuid,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_ai_work_readers(jsonb,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------------
DO $ai_work_reading_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.improve_setting','identity.ai_work_opening','staff.ai_work_reader'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid=pg_catalog.to_regclass(v_name)
        AND t.tgname=CASE WHEN v_name='staff.ai_work_reader' THEN 'ai_work_reader_kept' ELSE 'reject_truncate' END AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT truncate %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime',
      'debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role,v_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  -- The identity tables are the identity functions' alone; the staff owner reaches them only through those functions.
  IF pg_catalog.has_table_privilege('debateai_staff_security_owner','identity.improve_setting','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR pg_catalog.has_table_privilege('debateai_staff_security_owner','identity.ai_work_opening','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT staff owner table';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid='identity.ai_work_opening'::regclass AND t.tgname='ai_work_opening_immutable' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT immutable';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.ai_work_public_run_internal(uuid)','identity.ai_work_basis_internal(uuid,uuid)',
    'identity.improve_setting_state_internal(uuid)','identity.read_improve_setting(jsonb)',
    'identity.turn_off_improve_setting(jsonb,jsonb)','identity.turn_on_improve_setting(jsonb,jsonb)',
    'identity.ai_work_open_internal(uuid,uuid,uuid,boolean)','identity.ai_work_sealed_internal(uuid,uuid,uuid)',
    'identity.ai_work_confirm_internal(uuid,uuid,boolean)',
    'staff.ai_work_access_internal(jsonb,text)','staff.read_ai_problems_v2(jsonb,text,integer,boolean)',
    'staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)','staff.confirm_ai_work(jsonb,text,uuid,boolean)',
    'staff.read_ai_work_readers(jsonb,text)','staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig='{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure('staff.ai_work_reader_body(jsonb)')
      AND NOT p.prosecdef AND p.provolatile='i' AND pg_catalog.pg_get_userbyid(p.proowner)='debateai_staff_security_owner') THEN
    RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT body';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.ai_work_public_run_internal(uuid)','identity.ai_work_basis_internal(uuid,uuid)',
    'identity.improve_setting_state_internal(uuid)','identity.read_improve_setting(jsonb)',
    'identity.turn_off_improve_setting(jsonb,jsonb)','identity.turn_on_improve_setting(jsonb,jsonb)',
    'identity.ai_work_open_internal(uuid,uuid,uuid,boolean)','identity.ai_work_sealed_internal(uuid,uuid,uuid)',
    'identity.ai_work_confirm_internal(uuid,uuid,boolean)',
    'staff.ai_work_access_internal(jsonb,text)','staff.read_ai_problems_v2(jsonb,text,integer,boolean)',
    'staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)','staff.confirm_ai_work(jsonb,text,uuid,boolean)',
    'staff.read_ai_work_readers(jsonb,text)','staff.ai_work_reader_body(jsonb)','staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)'] LOOP
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime',
      'debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role,v_name,'EXECUTE') <> (
          (v_role='debateai_authorization_runtime' AND v_name IN ('identity.read_improve_setting(jsonb)','identity.turn_off_improve_setting(jsonb,jsonb)',
            'identity.turn_on_improve_setting(jsonb,jsonb)'))
          OR (v_role='debateai_billing_runtime' AND v_name IN ('staff.read_ai_problems_v2(jsonb,text,integer,boolean)','staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)',
            'staff.confirm_ai_work(jsonb,text,uuid,boolean)','staff.read_ai_work_readers(jsonb,text)','staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)'))) THEN
        RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.ai_work_access_internal(jsonb,text)','staff.read_ai_problems_v2(jsonb,text,integer,boolean)',
    'staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)','staff.confirm_ai_work(jsonb,text,uuid,boolean)',
    'staff.read_ai_work_readers(jsonb,text)','staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)'] LOOP
    IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure(v_name)))<>'debateai_staff_security_owner' THEN
      RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT door %', v_name;
    END IF;
  END LOOP;
  IF pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid='staff.ai_work_reader'::regclass))<>'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT reader table';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.ai_work_open_internal(uuid,uuid,uuid,boolean)','identity.ai_work_sealed_internal(uuid,uuid,uuid)',
    'identity.ai_work_confirm_internal(uuid,uuid,boolean)','staff.require_http_authority(jsonb,text,text)','staff.read_current_context(jsonb,text)',
    'staff.authorize_action(jsonb,text)','staff.record_mutation(uuid,text,uuid,uuid,jsonb,uuid,jsonb,jsonb)',
    'staff.consume_action(jsonb,uuid,jsonb,text,text,uuid,uuid)','identity.read_account_security_hold(uuid)',
    'identity.lock_security_subjects(uuid[])','register.canonical_json_text(text)','ledger.read_ai_problems(integer)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner',v_name,'EXECUTE') THEN
      RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege('debateai_staff_security_owner','staff.audit_event','SELECT') THEN
    RAISE EXCEPTION 'AI_WORK_READING_0235_CONTRACT staff owner audit';
  END IF;
END
$ai_work_reading_contract$;
