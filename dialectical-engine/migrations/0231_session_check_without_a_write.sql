-- 0231 · A session is checked without a lock or a write when it was seen within the minute (migrations/lineage/README.md
-- "A session checked without a write (0231)").
--
-- Plain words. Every signed-in request asks identity.authenticate_session_t9_v2 (0203) whose session it carries. That lookup
-- locks the account (identity.lock_account_t9_internal), locks the session row and writes the session's last use and its
-- sliding idle end, on every request. One page sends 10 to 15 requests at once; they waited for one another on those locks,
-- and every read of the site was also a write. This step adds the lookup the API calls from now on:
--   identity.authenticate_session_t9_v3   the same checks on every request, read without a lock: the session token's hash,
--                                         not revoked, a CSRF hash set, its idle end and its absolute end (at most 30 days
--                                         after it was made) still ahead, the account there, active, with its audit token,
--                                         and not held. When all of that holds and the session's last use is less than a
--                                         minute old, it answers from the stored row and writes nothing. In every other case
--                                         it hands the request to identity.authenticate_session_t9_v2, which locks, checks
--                                         again and writes as before.
-- A sign-out, a revoked session, a held, suspended or deleted account is refused on the very next request: the checks are
-- the same and are made each time; only the write of the last use waits up to a minute.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new function beside identity.authenticate_session_t9_v2, which stays as it is: the release before
--                   keeps calling it while an upload runs, and the new one calls it too. No table, column, earlier function
--                   or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    the same owner as identity.authenticate_session_t9_v2 (a superuser since 0178 checked it), so it reads
--                   identity.session exactly as that one does.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- The ordinary lookup of a signed-in request. Same arguments and same columns back as identity.authenticate_session_t9_v2.
-- The quick answer reads, in one statement and so one snapshot, what v2 checks after its locks:
--   the session row     by the token's hash: not revoked, a CSRF hash set, its idle end and its absolute end ahead (v2's
--                       UPDATE conditions word for word);
--   the account row     there, active and with an audit token (identity.lock_account_t9_internal returns no row otherwise);
--   the account's hold  not held (identity.lock_account_t9_internal returns nothing for a held account).
-- identity.lock_account_t9_internal writes nothing: it takes locks and reads, so a read without the locks leaves nothing out.
-- The locks only made a request wait for a security change still in progress; a change that has committed is seen here.
CREATE OR REPLACE FUNCTION identity.authenticate_session_t9_v3(
  p_token_hash text,p_occurred_at timestamptz,p_idle_expires_at timestamptz
)
RETURNS TABLE(
  session_id uuid,user_id uuid,owner_ref uuid,csrf_token_hash text,
  created_at timestamptz,last_seen_at timestamptz,idle_expires_at timestamptz,
  absolute_expires_at timestamptz,last_mfa_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  -- How old the stored last use may be for the quick answer. It trades two things: the "last seen" a person's session list
  -- shows is at most a minute behind, and because the idle end slides only when the row is written, an idle session can
  -- time out up to a minute earlier than under v2, never later.
  c_seen_within CONSTANT interval := interval '60 seconds';
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN QUERY
  SELECT session.session_id,session.user_id,identity_user.owner_ref,
    session.csrf_token_hash,session.created_at,session.last_seen_at,
    LEAST(session.idle_expires_at,session.absolute_expires_at,session.created_at+interval '720 hours'),
    LEAST(session.absolute_expires_at,session.created_at+interval '720 hours'),session.last_mfa_at
  FROM identity.session AS session
  JOIN identity."user" AS identity_user ON identity_user.user_id=session.user_id
  WHERE session.token_hash=p_token_hash
    AND session.revoked_at IS NULL AND session.csrf_token_hash IS NOT NULL
    AND session.idle_expires_at>v_now
    AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>v_now
    AND session.last_seen_at>v_now-c_seen_within
    AND identity_user.state='active'
    AND identity_user.audit_token IS NOT NULL
    AND NOT COALESCE((SELECT hold.held FROM identity.account_security_hold AS hold WHERE hold.user_id=session.user_id),false);
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM identity.authenticate_session_t9_v2(p_token_hash,p_occurred_at,p_idle_expires_at);
END;
$$;

-- Owned by the owner of identity.authenticate_session_t9_v2 (0178 refuses one that is not a superuser); the step refuses to
-- apply where that owner could not read what the quick answer reads or run v2.
-- n1: reviewed sets the owner of the one function this step creates to the owner of the lookup before it and checks what that owner may read and run; the release before never calls it
DO $session_check_without_a_write_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)'::regprocedure;
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.session', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.account_security_hold', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='SESSION_CHECK_OWNER_UNABLE';
  END IF;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz) OWNER TO %I', v_owner);
END
$session_check_without_a_write_owner$;

REVOKE ALL ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;
-- The API's authorization login, the only login the lookup before it was granted to (0203).
GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz) TO debateai_authorization_runtime;
