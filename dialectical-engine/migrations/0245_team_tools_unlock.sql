-- 0245 · The key touch unlocks the team tools (migrations/lineage/README.md "The key touch unlocks the team tools (0245)").
--
-- Plain words. Every change on the Team page sends an independent security alert, and the site refuses a change unless the
-- alert path was proven to work a moment ago. Only a root service on the server can renew that proof: it keeps the team tools
-- unlocked for one hour (debateai-preview-team-unlock). Until this step root started it by hand. Now the key touch that opens
-- the Team page asks for that hour by itself: the API writes a note here, and a small root service on the server, woken
-- through a socket, reads the note from this database, takes it once and starts the hour. The socket carries no authority:
-- root acts only on a note this database holds.
--
-- What a note needs, checked here and nowhere else:
--   - an ACTIVE team member with a current staff session (0087's staff.read_current_context, the same check every staff door
--     makes): any member, the Owner or not; what each may change afterwards is still their own permissions;
--   - a FRESH key touch: the member's staff session was opened by a touch of the security key at most 5 minutes ago. A staff
--     session lasts up to 8 hours, longer than the hour, so "after the hour, one more touch" holds: the page asks for the
--     key again before it asks for another hour;
--   - it does NOT need the alert proof: that proof is exactly what the hour brings.
-- At most one note waits at a time (a note is fresh for 2 minutes), at most ten notes a UTC day are taken, and none is written
-- while an hour that root took a note for is starting (5 minutes); starting the hour by hand on the server is not counted and
-- not limited.
--
-- The alert. The staff audit row and its alert cannot be written while the tools are locked: 0088's guards on staff.audit_event
-- and staff.alert_outbox refuse every event but DISABLE without the alert proof, and changing those guards is no expand step.
-- So the note is the record until the tools are unlocked; then the API, outside any request, writes one audit row for each note
-- root took (0085's change event GRANT, as 0196's "Try again", 0209's re-open and 0242's press, by the member who touched the
-- key, reason SECURITY_RESPONSE, reference "team-tools-unlock") with its independent alert, which the dispatcher sends at once.
-- The row says what always happened: a member's key touch asked for the team tools to be unlocked, and root took the ask. It is
-- written at the next unlock within a day of the take: normally the hour that note started, or, if that hour did not start (or
-- the site's program was down for all of it), the next hour, by hand or asked again.
--
--   staff.tools_unlock_request    one row per note: who (the staff member and the staff session that touched the key), the
--                                 audit row's operation, when it was asked, when root took it, when its audit row and alert
--                                 were written. Ids and times only. Rows are kept: never deleted (a statement guard).
--
-- The API's request login (debateai_billing_runtime, inside the member's own request), as 0242's doors:
--   staff.request_tools_unlock(context, token)   a fresh touch writes a note: REQUESTED; a note already waits: PENDING; an
--                                                hour is starting: STARTING; refusals TOOLS_UNLOCK_TOUCH_STALE and
--                                                TOOLS_UNLOCK_DAY_LIMIT.
--   staff.read_tools_unlock(context, token)      what the page shows: a note waits, an hour is starting, until when the hour
--                                                root took the newest note for lasts, how many were taken today, the limit.
-- Root (the postgres administrator on the server's own socket; no login is granted it):
--   staff.take_tools_unlock_request()            the newest fresh note whose member and staff session still pass the check of
--                                                every staff door (0092's staff.context_internal), taken once: TAKEN, or
--                                                DAY_LIMIT, STARTING or NO_REQUEST.
-- The API's system login outside any request (the cross-account marker, debateai_rls_all_accounts, as 0088's alert claim since 0171):
--   staff.read_tools_unlock_unalerted(limit)     the notes taken in the last 24 hours whose audit row is not written yet.
--   staff.record_tools_unlock_alert(note, alert) the note's audit row and alert, once; refused while the tools are locked
--                                                (0088's guards), so it is written at the next unlock.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and seven new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger, CHECK or grant changes. The audit row uses 0085's existing event
--                   GRANT with the reason SECURITY_RESPONSE, as 0196, 0209, 0235 and 0242 do.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier
-- migration defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own table.

-- 1. The notes ------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff.tools_unlock_request (
 request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 -- The operation of the audit row written for the note at the next unlock (staff.audit_event.operation_id).
 operation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 staff_id uuid NOT NULL REFERENCES staff.subject,
 -- The staff session the key touch opened. No foreign key: a session row goes with its account, a note stays.
 privilege_session_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- When root took the note and started the hour.
 taken_at timestamptz,
 -- When the note's audit row and its alert were written.
 alerted_at timestamptz,
 CHECK(taken_at IS NULL OR taken_at>=requested_at),
 CHECK(alerted_at IS NULL OR (taken_at IS NOT NULL AND alerted_at>=taken_at))
);
CREATE INDEX IF NOT EXISTS tools_unlock_request_requested ON staff.tools_unlock_request(requested_at);
CREATE INDEX IF NOT EXISTS tools_unlock_request_taken ON staff.tools_unlock_request(taken_at) WHERE taken_at IS NOT NULL;

-- A note only moves forward: taken once, then alerted once; nothing else of it changes.
CREATE OR REPLACE FUNCTION staff.guard_tools_unlock_request() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.operation_id IS DISTINCT FROM OLD.operation_id
  OR NEW.staff_id IS DISTINCT FROM OLD.staff_id OR NEW.privilege_session_id IS DISTINCT FROM OLD.privilege_session_id
  OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
  OR (OLD.taken_at IS NOT NULL AND NEW.taken_at IS DISTINCT FROM OLD.taken_at)
  OR (OLD.alerted_at IS NOT NULL AND NEW.alerted_at IS DISTINCT FROM OLD.alerted_at) THEN
  RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='STAFF_RECORD_IMMUTABLE';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_tools_unlock_request ON staff.tools_unlock_request;
CREATE TRIGGER guard_tools_unlock_request BEFORE UPDATE ON staff.tools_unlock_request
 FOR EACH ROW EXECUTE FUNCTION staff.guard_tools_unlock_request();
-- The notes are the record of every automatic unlock asked for: none is deleted.
DROP TRIGGER IF EXISTS tools_unlock_request_kept ON staff.tools_unlock_request;
CREATE TRIGGER tools_unlock_request_kept BEFORE DELETE OR TRUNCATE ON staff.tools_unlock_request
 FOR EACH STATEMENT EXECUTE FUNCTION staff.reject_mutation();

-- 2. What the page shows ------------------------------------------------------------------------------------------------------
-- At p_now: a note waits (asked at most 2 minutes ago, not taken), root took a note at most 5 minutes ago (its hour is
-- starting), until when the hour of the newest taken note lasts (60 minutes from the take, while that is still ahead; the
-- unlock service's own window, deploy/preview-lifecycle/v1/unlock-team-tools.mjs WINDOW_MS), how many notes were taken this
-- UTC day, and the day's limit.
CREATE OR REPLACE FUNCTION staff.tools_unlock_standing_internal(p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'pending',EXISTS(SELECT 1 FROM staff.tools_unlock_request AS r WHERE r.taken_at IS NULL
    AND r.requested_at>p_now-interval '2 minutes' AND r.requested_at<=p_now),
  'startedAt',(SELECT max(r.taken_at) FROM staff.tools_unlock_request AS r WHERE r.taken_at>p_now-interval '5 minutes' AND r.taken_at<=p_now),
  'until',(SELECT max(r.taken_at)+interval '60 minutes' FROM staff.tools_unlock_request AS r
    WHERE r.taken_at>p_now-interval '60 minutes' AND r.taken_at<=p_now),
  'usedToday',(SELECT count(*) FROM staff.tools_unlock_request AS r
    WHERE r.taken_at>=(date_trunc('day',p_now AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')),
  'dayLimit',10,
  'now',p_now)
$$;

-- 3. The member's request -----------------------------------------------------------------------------------------------------
-- On the API's billing role, inside the member's own request. p_context and p_token are the staff context and the ordinary
-- session's token hash the API authenticated, as every staff door takes them.
CREATE OR REPLACE FUNCTION staff.request_tools_unlock(p_context jsonb,p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_now timestamptz; v_staff uuid; v_privilege uuid; v_touched timestamptz; v_standing jsonb;
BEGIN
 -- An active member with a current staff session: the session's own check, which every staff door makes.
 IF staff.read_current_context(p_context,p_token) IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_AUTHORITY_INVALID';
 END IF;
 v_staff:=(p_context->>'staffId')::uuid; v_privilege:=(p_context->>'privilegeSessionId')::uuid;
 -- A fresh touch: the staff session was opened by a key touch at most 5 minutes ago. A session lasts longer than the hour, so
 -- an hour after the last one needs another touch.
 SELECT p.created_at INTO v_touched FROM staff.privilege_session AS p
  WHERE p.privilege_session_id=v_privilege AND p.staff_id=v_staff AND p.revoked_at IS NULL;
 IF v_touched IS NULL OR v_touched<=clock_timestamp()-interval '5 minutes' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='TOOLS_UNLOCK_TOUCH_STALE';
 END IF;
 -- One request or take at a time, so a waiting note and the day's count are read and written together.
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:tools-unlock',0));
 v_now:=clock_timestamp();
 v_standing:=staff.tools_unlock_standing_internal(v_now);
 IF (v_standing->>'pending')::boolean THEN
  RETURN jsonb_build_object('outcome','PENDING');
 END IF;
 IF (v_standing->>'usedToday')::integer>=(v_standing->>'dayLimit')::integer THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='TOOLS_UNLOCK_DAY_LIMIT';
 END IF;
 IF v_standing->>'startedAt' IS NOT NULL THEN
  RETURN jsonb_build_object('outcome','STARTING');
 END IF;
 INSERT INTO staff.tools_unlock_request(staff_id,privilege_session_id,requested_at) VALUES(v_staff,v_privilege,v_now);
 RETURN jsonb_build_object('outcome','REQUESTED');
END $$;

CREATE OR REPLACE FUNCTION staff.read_tools_unlock(p_context jsonb,p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF staff.read_current_context(p_context,p_token) IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_AUTHORITY_INVALID';
 END IF;
 RETURN staff.tools_unlock_standing_internal(clock_timestamp());
END $$;

-- 4. Root's take ---------------------------------------------------------------------------------------------------------------
-- Called by root's request service as the postgres administrator; no login is granted it. Unless ten were taken this UTC day or
-- an hour root took a note for is starting, it takes the newest note asked at most 2 minutes ago whose member and staff session
-- still pass 0092's staff.context_internal, the check every staff door makes: the member active, the staff session the key
-- opened not ended and unchanged (epochs, grant revision, idle and absolute limits), and 0085's staff.live_account: the
-- account active and not held, its email verified, its authenticator active, no erasure asked, and its sign-in session neither
-- signed out nor expired. So a disable, a sign-out (one or everywhere), a lost second step, an unverified email or a requested
-- erasure within those two minutes voids the note. A taken note is never taken again. Root starts the hour only on TAKEN.
CREATE OR REPLACE FUNCTION staff.take_tools_unlock_request() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_now timestamptz; v_standing jsonb; v_note staff.tools_unlock_request%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:tools-unlock',0));
 v_now:=clock_timestamp();
 v_standing:=staff.tools_unlock_standing_internal(v_now);
 IF (v_standing->>'usedToday')::integer>=(v_standing->>'dayLimit')::integer THEN
  RETURN jsonb_build_object('outcome','DAY_LIMIT');
 END IF;
 IF v_standing->>'startedAt' IS NOT NULL THEN
  RETURN jsonb_build_object('outcome','STARTING');
 END IF;
 SELECT r.* INTO v_note FROM staff.tools_unlock_request AS r
  JOIN staff.subject AS s ON s.staff_id=r.staff_id
  JOIN staff.privilege_session AS p ON p.privilege_session_id=r.privilege_session_id AND p.staff_id=r.staff_id AND p.user_id=s.user_id
  WHERE r.taken_at IS NULL AND r.requested_at>v_now-interval '2 minutes' AND r.requested_at<=v_now AND s.user_id IS NOT NULL
   AND staff.context_internal(s.user_id,p.ordinary_session_id,p.privilege_session_id) IS NOT NULL
  ORDER BY r.requested_at DESC,r.request_id LIMIT 1 FOR UPDATE OF r;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('outcome','NO_REQUEST');
 END IF;
 UPDATE staff.tools_unlock_request SET taken_at=v_now WHERE request_id=v_note.request_id AND taken_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TOOLS_UNLOCK_TAKE_LOST'; END IF;
 RETURN jsonb_build_object('outcome','TAKEN','requestId',v_note.request_id,'takenAt',v_now,
  'usedToday',(v_standing->>'usedToday')::integer+1,'dayLimit',(v_standing->>'dayLimit')::integer);
END $$;

-- 5. The audit row and the alert, at the next unlock ------------------------------------------------------------------------------
-- The API's system login outside any request (the cross-account marker). The newest first, so one that cannot be written never
-- holds the others back; a note taken more than a day ago is no longer offered.
CREATE OR REPLACE FUNCTION staff.read_tools_unlock_unalerted(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>10 THEN RAISE EXCEPTION 'TOOLS_UNLOCK_LIMIT_INVALID'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('requestId',n.request_id,'operationId',n.operation_id,'staffId',n.staff_id,'userId',n.user_id)
   ORDER BY n.taken_at DESC,n.request_id)
  FROM (SELECT r.request_id,r.operation_id,r.staff_id,s.user_id,r.taken_at FROM staff.tools_unlock_request AS r
   JOIN staff.subject AS s ON s.staff_id=r.staff_id
   WHERE r.taken_at IS NOT NULL AND r.alerted_at IS NULL AND r.taken_at>clock_timestamp()-interval '24 hours' AND s.user_id IS NOT NULL
   ORDER BY r.taken_at DESC,r.request_id LIMIT p_limit) AS n),'[]'::jsonb);
END $$;

-- p_alert is the independent alert the API sealed for the member's key: 0085's change event GRANT under the note's operation.
-- 0088's guards refuse the audit row and the alert unless the hour's alert proof is current and the API authorized this
-- operation under it, so the row is written only once the tools are unlocked.
CREATE OR REPLACE FUNCTION staff.record_tools_unlock_alert(p_request uuid,p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_note staff.tools_unlock_request%ROWTYPE; v_user uuid; v_receipt jsonb;
BEGIN
 IF p_request IS NULL OR p_alert IS NULL THEN RAISE EXCEPTION 'TOOLS_UNLOCK_ALERT_INVALID'; END IF;
 SELECT s.user_id INTO v_user FROM staff.tools_unlock_request AS r JOIN staff.subject AS s ON s.staff_id=r.staff_id WHERE r.request_id=p_request;
 IF v_user IS NULL THEN RAISE EXCEPTION 'TOOLS_UNLOCK_ALERT_INVALID'; END IF;
 PERFORM identity.lock_security_subjects(ARRAY[v_user]);
 SELECT r.* INTO v_note FROM staff.tools_unlock_request AS r WHERE r.request_id=p_request FOR UPDATE;
 IF v_note.taken_at IS NULL THEN RAISE EXCEPTION 'TOOLS_UNLOCK_ALERT_INVALID'; END IF;
 IF v_note.alerted_at IS NOT NULL THEN
  RETURN jsonb_build_object('outcome','ALREADY','operationId',v_note.operation_id);
 END IF;
 v_receipt:=staff.record_mutation(v_note.operation_id,'GRANT',v_note.staff_id,v_note.staff_id,
  jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','team-tools-unlock'),v_user,p_alert,
  jsonb_build_array(v_note.staff_id,v_note.request_id,v_note.requested_at,v_note.taken_at));
 UPDATE staff.tools_unlock_request SET alerted_at=clock_timestamp() WHERE request_id=v_note.request_id;
 RETURN jsonb_build_object('outcome','RECORDED','operationId',v_note.operation_id,'recordedAt',v_receipt->'recordedAt');
END $$;

-- 6. Owners and the exact grants ------------------------------------------------------------------------------------------------
ALTER TABLE staff.tools_unlock_request OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.guard_tools_unlock_request() OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.tools_unlock_standing_internal(timestamptz) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.request_tools_unlock(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_tools_unlock(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.take_tools_unlock_request() OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_tools_unlock_unalerted(integer) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.record_tools_unlock_alert(uuid,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON staff.tools_unlock_request
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION staff.guard_tools_unlock_request(),staff.tools_unlock_standing_internal(timestamptz),
  staff.request_tools_unlock(jsonb,text),staff.read_tools_unlock(jsonb,text),staff.take_tools_unlock_request(),
  staff.read_tools_unlock_unalerted(integer),staff.record_tools_unlock_alert(uuid,jsonb)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The member's two doors: the API's billing role, as 0242's.
GRANT EXECUTE ON FUNCTION staff.request_tools_unlock(jsonb,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_tools_unlock(jsonb,text) TO debateai_billing_runtime;
-- The audit row's two: the cross-account marker, which only the system logins hold, as 0088's alert claim since 0171.
GRANT EXECUTE ON FUNCTION staff.read_tools_unlock_unalerted(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION staff.record_tools_unlock_alert(uuid,jsonb) TO debateai_rls_all_accounts;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------
DO $team_tools_unlock_contract$
DECLARE
  v_table regclass := pg_catalog.to_regclass('staff.tools_unlock_request');
  v_name text;
  v_role text;
BEGIN
  IF v_table IS NULL
    OR pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)) <> 'debateai_staff_security_owner'
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'tools_unlock_request_kept' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'guard_tools_unlock_request' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'TEAM_TOOLS_UNLOCK_0245_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'TEAM_TOOLS_UNLOCK_0245_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.guard_tools_unlock_request()', 'staff.tools_unlock_standing_internal(timestamptz)',
    'staff.request_tools_unlock(jsonb,text)', 'staff.read_tools_unlock(jsonb,text)', 'staff.take_tools_unlock_request()',
    'staff.read_tools_unlock_unalerted(integer)', 'staff.record_tools_unlock_alert(uuid,jsonb)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef = (v_name <> 'staff.guard_tools_unlock_request()') AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner') THEN
      RAISE EXCEPTION 'TEAM_TOOLS_UNLOCK_0245_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the API's billing role the member's two doors, the marker the audit row's
    -- two; the guard, the standing and root's take are nobody's to call.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'staff.request_tools_unlock(jsonb,text)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_tools_unlock(jsonb,text)' THEN 'debateai_billing_runtime'
          WHEN 'staff.read_tools_unlock_unalerted(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'staff.record_tools_unlock_alert(uuid,jsonb)' THEN 'debateai_rls_all_accounts'
          ELSE '' END) THEN
        RAISE EXCEPTION 'TEAM_TOOLS_UNLOCK_0245_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
END
$team_tools_unlock_contract$;
