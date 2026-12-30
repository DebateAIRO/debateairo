-- 0304 · A report sent straight to the team (migrations/lineage/README.md "A report straight to the team (0304)").
--
-- Plain words. Ana reports a public debate, and the automatic check finds no breach, so nobody would read her report. The dialog now offers her a
-- button that sends it straight to the team, where a person reads it. Each person has three of these a day; the fourth waits for tomorrow, or goes
-- by email. The report itself is a row of 0151's identity.public_flag, made waiting for a person, so the team's queue, the notice to the team, the
-- answers by email, the deletion of its words after six months and the person's export all treat it as any other report.
--
--   identity.public_flag_to_team          which reports went straight to the team, and the press that sent each. No text, no person.
--   identity.public_flags_to_team_left    how many of the three are left to a person today. The day is Romania's, where the site is.
--   identity.read_public_flag_to_team     what the dialog says before the press: how many are left, and which report of this person's on this debate
--                                         the automatic check has just read and found nothing in (none: it may not have run at all).
--   identity.send_public_flag_to_team     the press. The same press sent twice (a line that broke) counts once. It names the report it goes on from,
--                                         so the emails and the author's statement say that an AI read it first (0172's M1 and 0175 read the verdict).
--
-- The three is public: the dialog draws three stamps. packages/contract/src/web.ts PUBLIC_FLAGS_TO_TEAM_A_DAY is the same number, and
-- tests/unit/report-to-team-route.test.ts holds the two together.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new table and three new functions, which the release before never reads or calls; no earlier table, column, index, trigger,
--                   function or view changes. That release shows a report sent here in its queue as one that waits for a person.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE ... IF NOT EXISTS and CREATE OR REPLACE of names no earlier migration defines.

CREATE TABLE IF NOT EXISTS identity.public_flag_to_team (
  flag_id uuid PRIMARY KEY REFERENCES identity.public_flag(flag_id),
  request_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
SELECT core.install_truncate_guard('identity.public_flag_to_team');
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_flag_to_team;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON identity.public_flag_to_team FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

CREATE OR REPLACE FUNCTION identity.public_flags_to_team_left(p_owner_ref uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT GREATEST(0, 3 - pg_catalog.count(*)::integer) FROM identity.public_flag AS flag JOIN identity.public_flag_to_team AS sent ON sent.flag_id = flag.flag_id
  WHERE flag.reporter_ref = p_owner_ref
    AND sent.sent_at >= (pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest')
$$;

-- `a_day`: the same 3 as public_flags_to_team_left above; the page draws one stamp for each and holds no number of its own.
-- `read_report`: the page asks as soon as the check answered, so it is a verdict of the last minute; an older one is about an older report. NULL for a
-- debate that was guessed or taken back: nobody can send a report about it.
CREATE OR REPLACE FUNCTION identity.read_public_flag_to_team(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_FLAG_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF identity.read_public_flag_target(p_publication_ref) IS NULL THEN RETURN NULL; END IF;
  RETURN pg_catalog.jsonb_build_object('left', identity.public_flags_to_team_left(p_owner_ref), 'a_day', 3,
    'read_report', (SELECT flag.flag_id FROM identity.public_flag AS flag WHERE flag.publication_ref = p_publication_ref AND flag.reporter_ref = p_owner_ref
      AND flag.state = 'NOT_FOUND' AND flag.verdict = 'NOT_FOUND' AND flag.judged_at > pg_catalog.clock_timestamp() - interval '1 minute'
      ORDER BY flag.judged_at DESC, flag.flag_id DESC LIMIT 1));
END
$$;

-- SENT (a person will read it; also for a press already taken), NONE_LEFT (nothing is written), NOT_PUBLIC (nothing is written; also when there are no
-- words, which the API sends for a debate it can no longer seal them for, to ask whether this very press was taken before the debate went).
-- p_read_report: the report of this person's, on this debate, that the check read and found nothing in. The same words go on to a person, so the new
-- row carries that verdict, with no model beside it: no AI is asked, and the check's own limits (0151) count only rows with a model.
CREATE OR REPLACE FUNCTION identity.send_public_flag_to_team(p_owner_ref uuid, p_publication_ref uuid, p_flag_id uuid, p_request_id uuid, p_content jsonb, p_read_report uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_state text;
  v_read boolean;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_flag_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_FLAG_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  -- 0151's two locks, in its order.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-flag-person:' || p_owner_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  v_state := CASE
    WHEN EXISTS (SELECT 1 FROM identity.public_flag_to_team AS sent JOIN identity.public_flag AS flag ON flag.flag_id = sent.flag_id
      WHERE sent.request_id = p_request_id AND flag.reporter_ref = p_owner_ref AND flag.publication_ref = p_publication_ref) THEN 'SENT'
    WHEN p_content IS NULL OR identity.read_public_flag_target(p_publication_ref) IS NULL THEN 'NOT_PUBLIC'
    WHEN identity.public_flags_to_team_left(p_owner_ref) = 0 THEN 'NONE_LEFT'
  END;
  IF v_state IS NULL THEN
    v_read := EXISTS (SELECT 1 FROM identity.public_flag AS flag WHERE flag.flag_id = p_read_report AND flag.reporter_ref = p_owner_ref AND flag.publication_ref = p_publication_ref
      AND flag.state = 'NOT_FOUND' AND flag.verdict = 'NOT_FOUND');
    INSERT INTO identity.public_flag (flag_id, publication_ref, reporter_ref, state, verdict, judged_at, content_ciphertext)
      VALUES (p_flag_id, p_publication_ref, p_owner_ref, 'QUEUED', CASE WHEN v_read THEN 'NOT_FOUND' END, CASE WHEN v_read THEN pg_catalog.clock_timestamp() END, p_content);
    INSERT INTO identity.public_flag_to_team (flag_id, request_id) VALUES (p_flag_id, p_request_id);
    PERFORM staff.queue_public_flag_notices(p_flag_id, 'PUBLIC_FLAG_WAITING');
    v_state := 'SENT';
  END IF;
  RETURN pg_catalog.jsonb_build_object('state', v_state, 'left', identity.public_flags_to_team_left(p_owner_ref));
END
$$;

-- Ownership as 0151's: the table and the functions belong to the owner of the reports.
-- n1: reviewed gives only the new table and the new functions their owner; touches no earlier object
DO $report_to_team_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_flag'::regclass;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_flag_to_team OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['identity.public_flags_to_team_left(uuid)', 'identity.read_public_flag_to_team(uuid,uuid)',
    'identity.send_public_flag_to_team(uuid,uuid,uuid,uuid,jsonb,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker', v_name);
  END LOOP;
END
$report_to_team_owner$;
REVOKE ALL ON identity.public_flag_to_team FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
-- The API's request login alone, inside the person's own request.
GRANT EXECUTE ON FUNCTION identity.read_public_flag_to_team(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.send_public_flag_to_team(uuid,uuid,uuid,uuid,jsonb,uuid) TO debateai_billing_runtime;

-- What this step promises, checked when it applies: definers with a pinned path; the two the page calls for the API's login alone, the count for no
-- login; no login touches the table; and their owner may do what they do.
DO $report_to_team$
DECLARE
  v_name text;
  v_role text;
  v_owner oid;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.public_flags_to_team_left(uuid)', 'identity.read_public_flag_to_team(uuid,uuid)',
    'identity.send_public_flag_to_team(uuid,uuid,uuid,uuid,jsonb,uuid)'] LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_flag', 'SELECT,INSERT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.read_public_flag_target(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'staff.queue_public_flag_notices(uuid,text)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='REPORT_TO_TEAM_0304_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE')
          <> (v_role = 'debateai_billing_runtime' AND v_name <> 'identity.public_flags_to_team_left(uuid)')
        OR pg_catalog.has_table_privilege(v_role, 'identity.public_flag_to_team', 'SELECT,INSERT,UPDATE,DELETE') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='REPORT_TO_TEAM_0304_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END
$report_to_team$;
