-- 0203 · A session survives a change of its browser line (migrations/lineage/README.md "A session survives a change of its
-- browser line (0203)").
--
-- Plain words. A browser sends a User-Agent line with every request. At sign-in the session row keeps a keyed hash of that
-- line (identity.session.binding_context->>'user_agent_hash'), and until now every request's session lookup also asked the
-- request's hash to be the same. The line changes on its own: a phone's "Desktop site" switch, a browser update. Then the
-- person was signed out for no reason of theirs. This step adds the two lookups the API calls from now on, the same as the two
-- before them in every other way, without that comparison:
--   identity.authenticate_session_t9_v2                       the ordinary lookup of a signed-in request: the session token's
--                                                             hash, not revoked, a CSRF hash set, its idle end and its absolute
--                                                             end (at most 30 days after it was made) still ahead, the account
--                                                             active and not held; the idle end slides forward as before.
--   identity.authenticate_account_erasure_status_session_v2   the status page's lookup after an account is suspended for its
--                                                             deletion: only the session that scheduled it, the same checks,
--                                                             no refresh.
-- They answer exactly what the two before them answer. The session row still keeps its hash: sign-in and the step-up rotation
-- still write it, and the short sign-in and confirmation steps that tie two requests of one ceremony to the same browser line
-- still compare it on their own rows (login challenge, emailed code, passkey, authenticator and step-up challenges).
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new functions beside identity.authenticate_session_t9 and
--                   identity.authenticate_account_erasure_status_session, which stay as they are: the release before keeps
--                   calling them while an upload runs. No table, column, earlier function or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    the same owner as the two before them (a superuser since 0178 checked it), so they read identity.session
--                   exactly as those do.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of names no earlier migration defines.

-- The ordinary lookup of a signed-in request. identity.authenticate_session_t9 as 0087 wrote it and 0099 capped it at 30 days,
-- without its comparison of the browser line. p_occurred_at keeps the caller's shape; the database's own clock decides.
CREATE OR REPLACE FUNCTION identity.authenticate_session_t9_v2(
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
DECLARE v_user_id uuid; v_account record; v_now timestamptz;
BEGIN
  SELECT session.user_id INTO v_user_id
  FROM identity.session AS session WHERE session.token_hash=p_token_hash;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_account FROM identity.lock_account_t9_internal(v_user_id,true);
  IF v_account.audit_token IS NULL THEN RETURN; END IF;
  PERFORM 1 FROM identity.session AS locked WHERE locked.token_hash=p_token_hash AND locked.user_id=v_user_id FOR UPDATE;
  v_now:=clock_timestamp();
  RETURN QUERY
  UPDATE identity.session AS session
  SET last_seen_at=v_now,
    idle_expires_at=LEAST(LEAST(session.absolute_expires_at,session.created_at+interval '720 hours'),p_idle_expires_at)
  WHERE session.user_id=v_user_id AND session.token_hash=p_token_hash
    AND session.revoked_at IS NULL AND session.csrf_token_hash IS NOT NULL
    AND session.idle_expires_at>v_now
    AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>GREATEST(v_now,clock_timestamp())
  RETURNING session.session_id,session.user_id,v_account.owner_ref,
    session.csrf_token_hash,session.created_at,session.last_seen_at,
    session.idle_expires_at,LEAST(session.absolute_expires_at,session.created_at+interval '720 hours'),session.last_mfa_at;
END;
$$;

-- The status page's lookup while an account waits to be deleted. identity.authenticate_account_erasure_status_session as 0040
-- wrote it and 0099 capped it at 30 days, without its comparison of the browser line. Only the session that scheduled the
-- deletion, for a suspended account with a prepared request neither cancelled nor committed; it changes nothing.
CREATE OR REPLACE FUNCTION identity.authenticate_account_erasure_status_session_v2(
  p_token_hash text,p_occurred_at timestamptz
)
RETURNS TABLE(
  session_id uuid,user_id uuid,owner_ref uuid,csrf_token_hash text,
  created_at timestamptz,last_seen_at timestamptz,idle_expires_at timestamptz,
  absolute_expires_at timestamptz,last_mfa_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT session.session_id,session.user_id,identity_user.owner_ref,
    session.csrf_token_hash,session.created_at,session.last_seen_at,
    session.idle_expires_at,LEAST(session.absolute_expires_at,session.created_at+interval '720 hours'),session.last_mfa_at
  FROM identity.session AS session
  JOIN identity."user" AS identity_user ON identity_user.user_id=session.user_id
  JOIN identity.account_erasure_request AS request
    ON request.user_id=session.user_id
    AND request.schedule_session_id=session.session_id
  WHERE session.token_hash=p_token_hash
    AND session.revoked_at IS NULL
    AND session.csrf_token_hash IS NOT NULL
    AND session.idle_expires_at>p_occurred_at
    AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>CASE WHEN p_occurred_at IS NULL THEN NULL ELSE GREATEST(p_occurred_at,clock_timestamp()) END
    AND identity_user.state='suspended'
    AND request.prepared_at IS NOT NULL
    AND request.cancelled_at IS NULL
    AND request.committed_at IS NULL
  ORDER BY request.prepared_at DESC,request.erasure_id DESC
  LIMIT 1
$$;

-- Owned by the owner of the two they supersede (one owner; 0178 refuses one that is not a superuser); the step refuses to
-- apply where the two older ones have different owners or that owner could not read, write or run what the new ones do.
-- n1: reviewed sets the owner of the two functions this step creates to the owner of the two they supersede and checks what that owner may read, write and run; the release before never calls them
DO $session_browser_line_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.authenticate_session_t9(text,text,timestamptz,timestamptz)'::regprocedure;
  IF v_owner IS DISTINCT FROM (SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'identity.authenticate_account_erasure_status_session(text,text,timestamptz)'::regprocedure)
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.session', 'SELECT,UPDATE')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.account_erasure_request', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.lock_account_t9_internal(uuid,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='SESSION_BROWSER_LINE_OWNER_UNABLE';
  END IF;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz) OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz) OWNER TO %I', v_owner);
END
$session_browser_line_owner$;

REVOKE ALL ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;
-- The API's authorization login, the only login the two before them were granted to (0040).
GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz) TO debateai_authorization_runtime;
GRANT EXECUTE ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz) TO debateai_authorization_runtime;
