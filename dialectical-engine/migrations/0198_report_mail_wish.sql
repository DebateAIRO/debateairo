-- 0198 · The report by email (migrations/lineage/README.md "The report by email (0198)").
--
-- Plain words. Where a person presses "Write it" for their report they may tick "Email me the report as a PDF when it is
-- ready". The tick is kept here, with the report version the press started or joined: a private debate's closing (0133's
-- identity.investigation_closing) or a public debate's report (0147's identity.public_report). When that version is ready
-- (a private one written READY or READY_WITH_RESERVATION, a public one on the page) the API sends one mail to the account's
-- own sign-in address, once. A version that is not written (it failed, it was reopened before it was written, or the
-- public page's check or a review kept it off the page) sends no mail.
--
--   identity.report_mail_wish   one row per account per report version, and only when the person ticked the box: a second
--                               press that answers the same version keeps the row whether or not it ticked. Ids, a mail
--                               language, times, tries and how it ended. No address, no question and no report text.
--
-- The API's write, on its request login inside the account's own request (debateai_billing_runtime alone):
--   identity.wish_report_mail(owner, run, publication, version, locale)   true when a wish now stands for that version.
--                                publication null: the private closing of the run's investigation; else the public report
--                                with that number on that publication. It asks identity.request_owner_matches first.
-- The mail sweep, on the API's system login outside any request (the cross-account marker alone):
--   identity.claim_report_mail_wishes(limit)       settles the wishes whose version will never be written (NOT_WRITTEN)
--                                                  or waited 14 days (EXPIRED), deletes settled rows after 30 days, and
--                                                  claims at most limit wishes whose version is ready and whose next try
--                                                  is due, each for 15 minutes.
--   identity.read_report_mail_wish(wish, claim)    under a live claim: the account (only while it is active, so its
--                                                  address is its verified sign-in address), the debate, the publication
--                                                  and the mail language.
--   identity.complete_report_mail_wish(wish, claim, outcome)   SENT, RETRY or DROPPED. A retry waits 2, 4, 8 … minutes
--                                                  (at most 6 hours) and the eighth failed try ends GAVE_UP.
-- The account's export, for the export worker alone, behind 0128's lease gate:
--   identity.read_data_export_report_mail_wishes(export, worker)
--
-- Deleting. The account link deletes with the account (0110's identity.finalize_account_erasure deletes the identity."user"
-- row); a private version's wish deletes with its closing (an erased debate takes its investigation, 0133), a public
-- one with its report. A settled wish is deleted 30 days after it settled.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and five new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger or grant changes, and the erasure login gains nothing.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier
-- migration defines, and core.install_truncate_guard (idempotent, 0056).

-- 1. The wishes ---------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.report_mail_wish (
  wish_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  -- The debate the press was made on: the mail's link leads to its report page.
  run_id uuid NOT NULL,
  investigation_id uuid,
  report_version integer,
  public_report_id uuid REFERENCES identity.public_report(report_id) ON DELETE CASCADE,
  mail_locale text NOT NULL CONSTRAINT report_mail_wish_mail_locale_check CHECK (mail_locale IN ('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CONSTRAINT report_mail_wish_attempts_check CHECK (attempts BETWEEN 0 AND 8),
  next_try_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_token uuid,
  claim_expires_at timestamptz,
  outcome text CONSTRAINT report_mail_wish_outcome_check CHECK (outcome IS NULL OR outcome IN ('SENT','NOT_WRITTEN','DROPPED','GAVE_UP','EXPIRED')),
  settled_at timestamptz,
  CONSTRAINT report_mail_wish_closing FOREIGN KEY (investigation_id, report_version)
    REFERENCES identity.investigation_closing(investigation_id, report_version) ON DELETE CASCADE,
  CONSTRAINT report_mail_wish_one_version CHECK ((investigation_id IS NULL) = (report_version IS NULL)
    AND (investigation_id IS NULL) <> (public_report_id IS NULL)),
  CONSTRAINT report_mail_wish_claim_shape CHECK ((claim_token IS NULL) = (claim_expires_at IS NULL)),
  CONSTRAINT report_mail_wish_settled_shape CHECK ((outcome IS NULL) = (settled_at IS NULL)),
  CONSTRAINT report_mail_wish_private_once UNIQUE (owner_ref, investigation_id, report_version),
  CONSTRAINT report_mail_wish_public_once UNIQUE (owner_ref, public_report_id)
);
-- The sweep's queue, and the account's cascade and export.
CREATE INDEX IF NOT EXISTS report_mail_wish_due ON identity.report_mail_wish (next_try_at, wish_id) WHERE outcome IS NULL;
CREATE INDEX IF NOT EXISTS report_mail_wish_owner ON identity.report_mail_wish (owner_ref, requested_at);
CREATE INDEX IF NOT EXISTS report_mail_wish_public_report ON identity.report_mail_wish (public_report_id) WHERE public_report_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS report_mail_wish_closing ON identity.report_mail_wish (investigation_id, report_version) WHERE investigation_id IS NOT NULL;
SELECT core.install_truncate_guard('identity.report_mail_wish');

-- 2. Where a wished version stands ----------------------------------------------------------------------------------------
-- READY: written and readable by its owner (private: READY or READY_WITH_RESERVATION; public: on the page). NOT_WRITTEN: it
-- never will be (private: FAILED, or reopened before it was written; public: FAILED, its carrier gone before it was written,
-- never started within an hour, kept off the page by its check, or taken off by a review). WAITING otherwise. 0195's rule
-- for a public report's state, asked of one report.
CREATE OR REPLACE FUNCTION identity.report_mail_wish_state(p_wish_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN wish.investigation_id IS NOT NULL THEN (
      SELECT CASE
        WHEN report.outcome = 'FAILED' THEN 'NOT_WRITTEN'
        WHEN report.outcome IS NOT NULL THEN 'READY'
        WHEN closing.reopened_at IS NOT NULL THEN 'NOT_WRITTEN'
        ELSE 'WAITING' END
      FROM identity.investigation_closing AS closing
        LEFT JOIN identity.investigation_report AS report
          ON report.investigation_id = closing.investigation_id AND report.report_version = closing.report_version
      WHERE closing.investigation_id = wish.investigation_id AND closing.report_version = wish.report_version)
    ELSE (
      SELECT CASE
        WHEN report.outcome = 'FAILED' THEN 'NOT_WRITTEN'
        WHEN report.outcome IS NULL AND NOT EXISTS (SELECT 1 FROM identity.public_material AS material
          WHERE material.material_id = report.report_id) THEN
          CASE WHEN report.requested_at < clock_timestamp() - interval '1 hour' THEN 'NOT_WRITTEN' ELSE 'WAITING' END
        WHEN report.outcome IS NULL AND identity.web_evidence_run_owner(report.carrier_run_id) IS NULL THEN 'NOT_WRITTEN'
        WHEN report.outcome IS NULL THEN 'WAITING'
        WHEN identity.public_review_report_off(report.publication_ref, report.report_id, report.requested_at) THEN 'NOT_WRITTEN'
        WHEN EXISTS (SELECT 1 FROM identity.public_debate_report AS copy WHERE copy.report_id = report.report_id) THEN 'READY'
        WHEN EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = report.report_id) THEN 'NOT_WRITTEN'
        ELSE 'WAITING' END
      FROM identity.public_report AS report WHERE report.report_id = wish.public_report_id) END
  FROM identity.report_mail_wish AS wish WHERE wish.wish_id = p_wish_id
$$;

-- 3. The API's write (debateai_billing_runtime, the request login inside the account's own request) ------------------------
-- The press answered WRITING for this version; the wish is kept with it. The run must be the account's (0131's rule); a
-- private version must be a closing of the run's own investigation that is still waiting for its report, a public one a
-- report of that publication that has not failed. Anything else writes nothing and answers false.
CREATE OR REPLACE FUNCTION identity.wish_report_mail(p_owner_ref uuid, p_run_id uuid, p_publication_ref uuid, p_report_version integer, p_mail_locale text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_locale text;
  v_investigation uuid;
  v_report uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_report_version IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REPORT_MAIL_WISH_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN false; END IF;
  v_locale := CASE WHEN p_mail_locale = ANY (ARRAY['bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr'])
    THEN p_mail_locale ELSE 'en' END;
  IF p_publication_ref IS NULL THEN
    SELECT closing.investigation_id INTO v_investigation
    FROM identity.investigation_member AS member
      JOIN identity.investigation_closing AS closing ON closing.investigation_id = member.investigation_id
    WHERE member.run_id = p_run_id AND member.owner_ref = p_owner_ref AND closing.report_version = p_report_version
      AND closing.reopened_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM identity.investigation_report AS report
        WHERE report.investigation_id = closing.investigation_id AND report.report_version = closing.report_version);
    IF v_investigation IS NULL THEN RETURN false; END IF;
    INSERT INTO identity.report_mail_wish (owner_ref, run_id, investigation_id, report_version, mail_locale)
    VALUES (p_owner_ref, p_run_id, v_investigation, p_report_version, v_locale)
    ON CONFLICT DO NOTHING;
    RETURN true;
  END IF;
  SELECT report.report_id INTO v_report FROM identity.public_report AS report
  WHERE report.publication_ref = p_publication_ref AND report.report_version = p_report_version
    AND report.outcome IS DISTINCT FROM 'FAILED';
  IF v_report IS NULL THEN RETURN false; END IF;
  INSERT INTO identity.report_mail_wish (owner_ref, run_id, public_report_id, mail_locale)
  VALUES (p_owner_ref, p_run_id, v_report, v_locale)
  ON CONFLICT DO NOTHING;
  RETURN true;
END
$$;

-- 4. The mail sweep (the cross-account marker: the API's system login outside any request) ---------------------------------
CREATE OR REPLACE FUNCTION identity.claim_report_mail_wishes(p_limit integer)
RETURNS TABLE(wish_id uuid, claim_token uuid, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REPORT_MAIL_WISH_LIMIT_INVALID'; END IF;
  -- A version that will never be written sends nothing; a wish that waited 14 days is given up.
  UPDATE identity.report_mail_wish AS wish SET outcome = 'NOT_WRITTEN', settled_at = clock_timestamp()
  WHERE wish.outcome IS NULL AND (wish.claim_expires_at IS NULL OR wish.claim_expires_at <= clock_timestamp())
    AND identity.report_mail_wish_state(wish.wish_id) = 'NOT_WRITTEN';
  UPDATE identity.report_mail_wish AS wish SET outcome = 'EXPIRED', settled_at = clock_timestamp()
  WHERE wish.outcome IS NULL AND (wish.claim_expires_at IS NULL OR wish.claim_expires_at <= clock_timestamp())
    AND wish.requested_at < clock_timestamp() - interval '14 days';
  -- A settled wish is kept only to send at most once; 30 days on it goes.
  DELETE FROM identity.report_mail_wish AS wish WHERE wish.outcome IS NOT NULL AND wish.settled_at < clock_timestamp() - interval '30 days';
  RETURN QUERY WITH picked AS (
    SELECT candidate.wish_id FROM identity.report_mail_wish AS candidate
    WHERE candidate.outcome IS NULL AND candidate.next_try_at <= clock_timestamp()
      AND (candidate.claim_expires_at IS NULL OR candidate.claim_expires_at <= clock_timestamp())
      AND identity.report_mail_wish_state(candidate.wish_id) = 'READY'
    ORDER BY candidate.next_try_at, candidate.wish_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE identity.report_mail_wish AS wish SET claim_token = gen_random_uuid(), claim_expires_at = clock_timestamp() + interval '15 minutes'
    FROM picked WHERE wish.wish_id = picked.wish_id RETURNING wish.wish_id, wish.claim_token, wish.attempts;
END
$$;

-- Under a live claim: the account (only while it is active: its address is then its verified sign-in address), the debate,
-- the publication of a public version, and the mail language. NULL: no live claim, or nobody to send to now.
CREATE OR REPLACE FUNCTION identity.read_report_mail_wish(p_wish_id uuid, p_claim uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('userId', identity_user.user_id, 'ownerRef', wish.owner_ref, 'runId', wish.run_id,
    'publicationRef', (SELECT report.publication_ref FROM identity.public_report AS report WHERE report.report_id = wish.public_report_id),
    'mailLocale', wish.mail_locale, 'emailCiphertext', identity_user.email_ciphertext)
  FROM identity.report_mail_wish AS wish
    JOIN identity."user" AS identity_user ON identity_user.owner_ref = wish.owner_ref AND identity_user.state = 'active'
  WHERE wish.wish_id = p_wish_id AND wish.claim_token = p_claim AND wish.claim_expires_at > clock_timestamp() AND wish.outcome IS NULL
$$;

-- SENT and DROPPED settle the wish. RETRY counts the try and waits 2^tries minutes (at most 6 hours); the eighth ends it
-- GAVE_UP. Answers how the wish now stands (SENT, RETRY, GAVE_UP or DROPPED), or NULL when the claim was not live.
CREATE OR REPLACE FUNCTION identity.complete_report_mail_wish(p_wish_id uuid, p_claim uuid, p_outcome text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('SENT','RETRY','DROPPED') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REPORT_MAIL_WISH_OUTCOME_INVALID';
  END IF;
  UPDATE identity.report_mail_wish AS wish SET claim_token = NULL, claim_expires_at = NULL,
    attempts = least(wish.attempts + 1, 8),
    next_try_at = clock_timestamp() + least(pg_catalog.make_interval(mins => (2 ^ least(wish.attempts + 1, 8))::integer), interval '6 hours'),
    outcome = CASE WHEN p_outcome = 'SENT' THEN 'SENT' WHEN p_outcome = 'DROPPED' THEN 'DROPPED'
      WHEN wish.attempts + 1 >= 8 THEN 'GAVE_UP' END,
    settled_at = CASE WHEN p_outcome <> 'RETRY' OR wish.attempts + 1 >= 8 THEN clock_timestamp() END
  WHERE wish.wish_id = p_wish_id AND wish.claim_token = p_claim AND wish.claim_expires_at > clock_timestamp() AND wish.outcome IS NULL
  RETURNING COALESCE(wish.outcome, 'RETRY') INTO v_result;
  RETURN v_result;
END
$$;

-- 5. The export reader ----------------------------------------------------------------------------------------------------
-- The leased export's account (0128's gate refuses a wrong worker or lease): every wish of the account, oldest first, and an
-- empty list when there is none. Which debate and version, when it was asked, and how it ended.
CREATE OR REPLACE FUNCTION identity.read_data_export_report_mail_wishes(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', wish.run_id,
      'public', wish.public_report_id IS NOT NULL,
      'report_version', COALESCE(wish.report_version,
        (SELECT report.report_version FROM identity.public_report AS report WHERE report.report_id = wish.public_report_id)),
      'requested_at', wish.requested_at, 'outcome', wish.outcome, 'settled_at', wish.settled_at)
      ORDER BY wish.requested_at, wish.wish_id)
    FROM identity.report_mail_wish AS wish WHERE wish.owner_ref = v_owner_ref), '[]'::jsonb);
END
$$;

-- 6. One owner, then the grants -------------------------------------------------------------------------------------------
-- 0115's export owner, as 0194's table and functions: it owns 0133's closings, 0136's reports, 0147's report tables,
-- identity.request_owner_matches and 0128's lease gate, and the step refuses to apply where it could not read or ask what
-- these functions read and ask.
-- n1: reviewed gives only the new table and the six new functions 0115's export owner and checks what that owner may read and call; touches no earlier object
DO $report_mail_wish_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.report_mail_wish OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY[
    'identity.report_mail_wish_state(uuid)',
    'identity.wish_report_mail(uuid,uuid,uuid,integer,text)',
    'identity.claim_report_mail_wishes(integer)',
    'identity.read_report_mail_wish(uuid,uuid)',
    'identity.complete_report_mail_wish(uuid,uuid,text)',
    'identity.read_data_export_report_mail_wishes(uuid,uuid)'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.investigation_member', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.investigation_closing', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.investigation_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_material', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_debate_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_page_skip', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_report_off(uuid,uuid,timestamp with time zone)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REPORT_MAIL_WISH_OWNER_UNABLE';
  END IF;
END
$report_mail_wish_owner$;

-- No role reads or writes the table directly: every access goes through the functions above.
REVOKE ALL ON identity.report_mail_wish
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.report_mail_wish_state(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.wish_report_mail(uuid,uuid,uuid,integer,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.claim_report_mail_wishes(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_report_mail_wish(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.complete_report_mail_wish(uuid,uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_data_export_report_mail_wishes(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The press of "Write my report", on the API's request login inside the account's own request.
GRANT EXECUTE ON FUNCTION identity.wish_report_mail(uuid,uuid,uuid,integer,text) TO debateai_billing_runtime;
-- The mail sweep, on the API's system login outside any request, as 0194 gave the marker its sweep.
GRANT EXECUTE ON FUNCTION identity.claim_report_mail_wishes(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_report_mail_wish(uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.complete_report_mail_wish(uuid,uuid,text) TO debateai_rls_all_accounts;
-- The account's export, behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION identity.read_data_export_report_mail_wishes(uuid,uuid) TO debateai_data_export_worker;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed (0194 §7's shape) ------------------------------------------
DO $report_mail_wish_contract$
DECLARE
  v_owner oid;
  v_table regclass := pg_catalog.to_regclass('identity.report_mail_wish');
  v_name text;
  v_role text;
BEGIN
  SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  IF v_table IS NULL
    OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = v_table) IS DISTINCT FROM v_owner
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = v_table)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = v_table AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'identity.investigation_closing'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = v_table AND k.contype = 'f'
      AND k.confrelid = 'identity.public_report'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'REPORT_MAIL_WISH_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'REPORT_MAIL_WISH_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.report_mail_wish_state(uuid)', 'identity.wish_report_mail(uuid,uuid,uuid,integer,text)',
    'identity.claim_report_mail_wishes(integer)', 'identity.read_report_mail_wish(uuid,uuid)',
    'identity.complete_report_mail_wish(uuid,uuid,text)', 'identity.read_data_export_report_mail_wishes(uuid,uuid)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proowner = v_owner AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'REPORT_MAIL_WISH_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the API's role the write, the marker the sweep, the export worker the
    -- reader; the state is the other functions' own and nobody's to call.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'identity.wish_report_mail(uuid,uuid,uuid,integer,text)' THEN 'debateai_billing_runtime'
          WHEN 'identity.read_data_export_report_mail_wishes(uuid,uuid)' THEN 'debateai_data_export_worker'
          WHEN 'identity.report_mail_wish_state(uuid)' THEN ''
          ELSE 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION 'REPORT_MAIL_WISH_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
END
$report_mail_wish_contract$;
