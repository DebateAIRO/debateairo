-- 0300 · "Email me when it has finished" on a debate or dig that waits for AIs (migrations/lineage/README.md "The email of a debate that waits
-- (0300)").
--
-- Plain words. Ana presses Start while the AIs are busy. Her debate waits, and she may close the page. The page offers the tick a failed
-- debate already has (0257), and she gets one email: when the debate has finished, or when it could not start (her paid plan ended while it
-- waited, say). A debate she takes back herself sends none.
--
--   identity.wish_waiting_mail       the tick, on or off, of the person's own debate or dig that waits for AIs or is on its way. 0257's own
--                                    takes only one that failed.
--   identity.follow_waiting_mails    a waiting debate may be admitted again as a new one (0123). The tick goes with it, and a tick whose
--                                    debate its person took back is dropped.
--   identity.claim_unstarted_mails   the ticks of debates and digs that were closed before they started, claimed for the email, each with the
--                                    code it was closed with.
-- 0257's own functions send the first email, and read and settle both.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          three new functions, which the release before never calls; no table, column, index, trigger, function, view or grant
--                   changes. That release sends the email of a tick made here once its debate is done, as of any other.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of names no earlier migration defines.

-- ON (an email now waits; a tick again keeps it), OFF (none waits), NOT_WAITING (it is over, waits for something else, or is a dig on somebody
-- else's public debate: nothing written), NOT_OWNED (not this person's live private debate).
CREATE OR REPLACE FUNCTION identity.wish_waiting_mail(p_owner_ref uuid, p_run_id uuid, p_mail_locale text, p_on boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_run uuid;
  v_root uuid;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_on IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WAITING_MAIL_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  -- The one that took its place, when it was admitted again.
  v_run := core.run_last_successor(p_run_id);
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) OR identity.web_evidence_run_owner(v_run) IS DISTINCT FROM p_owner_ref
    OR NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = v_run) THEN
    RETURN 'NOT_OWNED';
  END IF;
  IF NOT p_on THEN
    DELETE FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = p_owner_ref AND wish.run_id IN (p_run_id, v_run) AND wish.outcome IS NULL;
    RETURN 'OFF';
  END IF;
  SELECT item.state INTO v_state FROM core.work_item AS item WHERE item.run_id = v_run ORDER BY item.created_at_seq DESC LIMIT 1;
  -- One that started between the page's look and the press is on its way: it finishes too.
  IF v_state IN ('DONE', 'FAILED') OR (v_state IS NULL AND core.run_waits_for_ais(v_run) IS NULL) THEN RETURN 'NOT_WAITING'; END IF;
  -- The debate the email's link opens.
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[v_run]) AS found
  WHERE identity.page_memory_run_owned(p_owner_ref, found.root_run_id);
  v_root := COALESCE(v_root, v_run);
  -- A dig on somebody else's public debate: the email of a dig speaks of its person's own debate, so it takes no tick.
  IF v_root = v_run AND identity.run_is_dig(v_run) THEN RETURN 'NOT_WAITING'; END IF;
  DELETE FROM identity.finished_mail_wish AS wish WHERE wish.owner_ref = p_owner_ref AND wish.run_id = v_run AND wish.outcome IS NOT NULL;
  INSERT INTO identity.finished_mail_wish (owner_ref, run_id, debate_run_id, dig, mail_locale)
  VALUES (p_owner_ref, v_run, v_root, v_root <> v_run,
    CASE WHEN p_mail_locale = ANY (ARRAY['bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr'])
      THEN p_mail_locale ELSE 'en' END)
  ON CONFLICT (owner_ref, run_id) DO NOTHING;
  RETURN 'ON';
END
$$;

-- How many ticks moved or were dropped. A dig is never admitted again as another run.
CREATE OR REPLACE FUNCTION identity.follow_waiting_mails() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_moved integer;
  v_dropped integer;
BEGIN
  UPDATE identity.finished_mail_wish AS wish SET run_id = moved.run_id, debate_run_id = moved.run_id
  FROM (SELECT DISTINCT ON (core.run_last_successor(ticked.run_id)) ticked.wish_id, core.run_last_successor(ticked.run_id) AS run_id
    FROM identity.finished_mail_wish AS ticked JOIN core.run_supersession AS edge ON edge.old_run_id = ticked.run_id
    WHERE ticked.outcome IS NULL AND ticked.claim_token IS NULL AND NOT ticked.dig
    ORDER BY core.run_last_successor(ticked.run_id), ticked.requested_at) AS moved
  WHERE wish.wish_id = moved.wish_id
    AND NOT EXISTS (SELECT 1 FROM identity.finished_mail_wish AS there WHERE there.owner_ref = wish.owner_ref AND there.run_id = moved.run_id)
    AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = moved.run_id);
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  UPDATE identity.finished_mail_wish AS wish SET outcome = 'DROPPED', settled_at = pg_catalog.clock_timestamp()
  WHERE wish.outcome IS NULL AND wish.claim_token IS NULL AND EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = wish.run_id
    AND item.state = 'FAILED' AND item.terminal_reason = 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON');
  GET DIAGNOSTICS v_dropped = ROW_COUNT;
  RETURN v_moved + v_dropped;
END
$$;

-- As 0257's claim, for the ticks of a debate or dig that was closed before it started. `code`: what stands after RUN_SETUP_FAILED:. Not one being
-- deleted, nor one that another took the place of: that one's own tick tells how it ended.
CREATE OR REPLACE FUNCTION identity.claim_unstarted_mails(p_limit integer) RETURNS TABLE(wish_id uuid, claim_token uuid, attempts integer, code text, is_dig boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='WAITING_MAIL_LIMIT_INVALID'; END IF;
  RETURN QUERY WITH picked AS (
    SELECT candidate.wish_id, pg_catalog.substr(newest.terminal_reason, 18) AS code, identity.run_is_dig(candidate.run_id) AS is_dig FROM identity.finished_mail_wish AS candidate
      CROSS JOIN LATERAL (SELECT item.state, item.terminal_reason FROM core.work_item AS item WHERE item.run_id = candidate.run_id
        ORDER BY item.created_at_seq DESC LIMIT 1) AS newest
    WHERE candidate.outcome IS NULL AND candidate.next_try_at <= pg_catalog.clock_timestamp()
      AND (candidate.claim_expires_at IS NULL OR candidate.claim_expires_at <= pg_catalog.clock_timestamp())
      AND newest.state = 'FAILED' AND pg_catalog.starts_with(newest.terminal_reason, 'RUN_SETUP_FAILED:')
      AND newest.terminal_reason <> 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON'
      AND NOT core.run_is_leaving(candidate.run_id)
      AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS edge WHERE edge.old_run_id = candidate.run_id)
      AND identity.web_evidence_run_owner(candidate.run_id) IS NOT DISTINCT FROM candidate.owner_ref
    ORDER BY candidate.next_try_at, candidate.wish_id LIMIT p_limit FOR UPDATE OF candidate SKIP LOCKED
  ) UPDATE identity.finished_mail_wish AS wish SET claim_token = pg_catalog.gen_random_uuid(),
      claim_expires_at = pg_catalog.clock_timestamp() + interval '15 minutes'
    FROM picked WHERE wish.wish_id = picked.wish_id RETURNING wish.wish_id, wish.claim_token, wish.attempts, picked.code, picked.is_dig;
END
$$;

-- Grants: the tick is the API's request login's, inside the person's own request; the sweep's two are the system login's alone (0130's marker).
REVOKE ALL ON FUNCTION identity.wish_waiting_mail(uuid,uuid,text,boolean)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.follow_waiting_mails()
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.claim_unstarted_mails(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.wish_waiting_mail(uuid,uuid,text,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.follow_waiting_mails() TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_unstarted_mails(integer) TO debateai_rls_all_accounts;

-- What this step promises, checked when it applies: definers with a pinned path, whose owner may write the ticks and read what they ask; each
-- for the marker alone or the API's login alone.
DO $waiting_mail$
DECLARE
  v_name text;
  v_role text;
  v_owner oid;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.wish_waiting_mail(uuid,uuid,text,boolean)', 'identity.follow_waiting_mails()',
    'identity.claim_unstarted_mails(integer)'] LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.finished_mail_wish', 'SELECT,INSERT,UPDATE,DELETE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_supersession', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_content_attestation_secret', 'SELECT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_last_successor(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_waits_for_ais(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_is_leaving(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'ledger.ai_cost_roots(uuid[])', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.run_is_dig(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_MAIL_0300_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') <> (v_role = CASE WHEN v_name = 'identity.wish_waiting_mail(uuid,uuid,text,boolean)'
        THEN 'debateai_billing_runtime' ELSE 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_MAIL_0300_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END
$waiting_mail$;
