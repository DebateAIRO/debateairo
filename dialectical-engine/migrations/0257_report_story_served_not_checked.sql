-- 0257 · A report's story served not checked (migrations/lineage/README.md "A report's story served not checked (0257)").
--
-- Plain words. A report is written in two checked steps: its answer, then its story (the short answer, what would change it, how the
-- investigation went, what is still open). When the second AI that checks the story could never be asked, because our own size line
-- on the checker's packet (the 100,000-token line) refused the call before anything was sent, the story the person had already paid for
-- was thrown away and the report kept its answer alone. From this step that story is served, and the report says that a second AI could
-- not check it, as a debate's own story has done since its reservation code NOT_CHECKED. A story a checker answered (accepted, or found
-- fault with) is stored exactly as before. The report's own row has no place to say "not checked" apart from a story a checker objected
-- to, and its table's columns and CHECKs are pinned by earlier steps (0136, 0147, 0169), so the mark is a row of its own beside it:
--   identity.report_story_not_checked              one row per private report (0136's identity.investigation_report) whose story was
--                                                  served not checked: the report's id, the code that kept the checker from being asked,
--                                                  when. It goes with its report (ON DELETE CASCADE), so whatever deletes a report (its
--                                                  closing's, its account's or its debate's deletion) takes it; nothing else does.
--   identity.public_report_story_not_checked       the same for a report on a public debate (0147's identity.public_report).
--   identity.guard_report_story_not_checked()      the two tables' guard: a row goes only with its report (the cascade, from inside
--                                                  another trigger); any other DELETE is refused, 55000 REPORT_STORY_MARK_APPEND_ONLY.
--   identity.record_investigation_report_with_story_check(..., text)
--                                                  0169's writer of a private report, called as it is, and, when that writer records
--                                                  the row and the story was served not checked, its mark, in the same transaction.
--   identity.record_public_report_with_story_check(..., text)
--                                                  the same over 0169's writer of a public report.
--   identity.read_report_story_not_checked(uuid,uuid)
--                                                  for one owner and one of their debates: the ids of the reports of the debate's
--                                                  investigation whose story was served not checked (0136's owner rule).
--   identity.read_public_debate_report_outcomes_v2(uuid)
--                                                  0206's reader of the reports one public page shows, with the outcome, and whether
--                                                  each story was served not checked.
-- Ids, codes and times only: no question, answer, story or page text is read or written here.
--
-- Not in the person's data export: a mark is a code about how the site served a report, which the person reads on the report itself
-- (its page and its PDF), as 0206's refusal reasons are not exported either; the report's own export section names no story.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new tables, their guard and four new functions, which the release before never reads, writes or
--                   calls. No earlier table, column, CHECK, function or grant changes: 0169's two writers, 0131's
--                   identity.page_memory_run_owned and 0150's identity.public_review_report_off are called, not changed, and the two
--                   foreign keys add only the database's own internal triggers to 0136's and 0147's tables. A release before it writes
--                   no mark: its reports read as before, and a report this step's release wrote reads to it as an ordinary report with
--                   its story (0136's and 0206's readers do not read the new tables).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration defines,
-- DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, and core.install_truncate_guard (idempotent, 0056).

-- 1. The marks ---------------------------------------------------------------------------------------------------------------------
-- cause: the code that kept the story's checker from being asked (the report's 100K line, or the gateway's line on the same tokens).
CREATE TABLE IF NOT EXISTS identity.report_story_not_checked (
  report_id uuid PRIMARY KEY REFERENCES identity.investigation_report(report_id) ON DELETE CASCADE,
  cause text NOT NULL CONSTRAINT report_story_not_checked_cause_check CHECK (cause ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
SELECT core.install_truncate_guard('identity.report_story_not_checked');

CREATE TABLE IF NOT EXISTS identity.public_report_story_not_checked (
  report_id uuid PRIMARY KEY REFERENCES identity.public_report(report_id) ON DELETE CASCADE,
  cause text NOT NULL CONSTRAINT public_report_story_not_checked_cause_check CHECK (cause ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
SELECT core.install_truncate_guard('identity.public_report_story_not_checked');

-- A mark is never changed, and it goes only with its report: a delete is the cascade's alone (fired from the report's own delete, so from
-- inside another trigger); one asked of the table itself is refused, whoever asks.
CREATE OR REPLACE FUNCTION identity.guard_report_story_not_checked() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='REPORT_STORY_MARK_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_report_story_not_checked ON identity.report_story_not_checked;
CREATE TRIGGER guard_report_story_not_checked BEFORE UPDATE OR DELETE ON identity.report_story_not_checked
FOR EACH ROW EXECUTE FUNCTION identity.guard_report_story_not_checked();
DROP TRIGGER IF EXISTS guard_report_story_not_checked ON identity.public_report_story_not_checked;
CREATE TRIGGER guard_report_story_not_checked BEFORE UPDATE OR DELETE ON identity.public_report_story_not_checked
FOR EACH ROW EXECUTE FUNCTION identity.guard_report_story_not_checked();

-- 2. The runner's writers (the cross-account marker) --------------------------------------------------------------------------------
-- 0169's writer of a private report, called as it is, then, when it RECORDED the row and p_story_not_checked names the code that kept
-- the story's checker from being asked, the mark, in the same transaction: a report is never stored with its story unmarked. NULL: the
-- story was checked, or there is none, and nothing is added. A mark only on a written report whose story is kept with a reservation (the
-- write-and-check loop serves a draft not checked so); else 22023 INVESTIGATION_REPORT_RECORD_INVALID before anything is written.
CREATE OR REPLACE FUNCTION identity.record_investigation_report_with_story_check(p_investigation_id uuid, p_report_version integer,
  p_report_id uuid, p_outcome text, p_story_outcome text, p_failure_code text, p_covered_rewrite_id uuid,
  p_covered_rewrite_recorded_at timestamptz, p_dossier_fingerprint text, p_ladder_step smallint, p_left_out integer,
  p_answer_rounds smallint, p_story_rounds smallint, p_writer_lineage jsonb, p_checker_lineage jsonb, p_artifact_refs jsonb,
  p_spent_micros bigint, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_story_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_recorded text;
BEGIN
  IF p_story_not_checked IS NOT NULL AND (p_story_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS NULL OR p_outcome = 'FAILED'
      OR p_story_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVESTIGATION_REPORT_RECORD_INVALID';
  END IF;
  v_recorded := identity.record_investigation_report_version_with_settings(p_investigation_id, p_report_version, p_report_id, p_outcome,
    p_story_outcome, p_failure_code, p_covered_rewrite_id, p_covered_rewrite_recorded_at, p_dossier_fingerprint, p_ladder_step, p_left_out,
    p_answer_rounds, p_story_rounds, p_writer_lineage, p_checker_lineage, p_artifact_refs, p_spent_micros, p_content, p_attestation,
    p_settings_version);
  IF v_recorded = 'RECORDED' AND p_story_not_checked IS NOT NULL THEN
    INSERT INTO identity.report_story_not_checked (report_id, cause) VALUES (p_report_id, p_story_not_checked);
  END IF;
  RETURN v_recorded;
END;
$$;

-- The same over 0169's writer of a report on a public debate (RECORDED, ALREADY, NOT_FOUND); 22023 PUBLIC_REPORT_INVALID for a mark on
-- anything but a written report whose story is kept with a reservation.
CREATE OR REPLACE FUNCTION identity.record_public_report_with_story_check(p_report_id uuid, p_outcome text, p_story_outcome text,
  p_failure_code text, p_fingerprint text, p_ladder_step smallint, p_left_out integer, p_answer_rounds smallint, p_story_rounds smallint,
  p_writer_lineage jsonb, p_checker_lineage jsonb, p_artifact_refs jsonb, p_spent_micros bigint, p_content jsonb, p_attestation bytea,
  p_settings_version bigint, p_story_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_recorded text;
BEGIN
  IF p_story_not_checked IS NOT NULL AND (p_story_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS NULL OR p_outcome = 'FAILED'
      OR p_story_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_REPORT_INVALID';
  END IF;
  v_recorded := identity.record_public_report_with_settings(p_report_id, p_outcome, p_story_outcome, p_failure_code, p_fingerprint,
    p_ladder_step, p_left_out, p_answer_rounds, p_story_rounds, p_writer_lineage, p_checker_lineage, p_artifact_refs, p_spent_micros,
    p_content, p_attestation, p_settings_version);
  IF v_recorded = 'RECORDED' AND p_story_not_checked IS NOT NULL THEN
    INSERT INTO identity.public_report_story_not_checked (report_id, cause) VALUES (p_report_id, p_story_not_checked);
  END IF;
  RETURN v_recorded;
END;
$$;

-- 3. The readers ---------------------------------------------------------------------------------------------------------------------
-- The owner's: under 0136's own rule for the person's reports (identity.read_investigation_reports), null when the debate is not this
-- account's or is in no investigation; else the ids of the reports of its investigation whose story was served not checked, oldest
-- version first ([] when none).
CREATE OR REPLACE FUNCTION identity.read_report_story_not_checked(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_investigation uuid;
BEGIN
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN NULL; END IF;
  SELECT member.investigation_id INTO v_investigation FROM identity.investigation_member AS member
  WHERE member.run_id = p_run_id AND member.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(report.report_id ORDER BY report.report_version)
    FROM identity.investigation_report AS report JOIN identity.report_story_not_checked AS mark ON mark.report_id = report.report_id
    WHERE report.investigation_id = v_investigation), '[]'::jsonb);
END;
$$;

-- The public page's: 0206's reader, the same rows in the same order, each also saying whether its story was served not checked.
CREATE OR REPLACE FUNCTION identity.read_public_debate_report_outcomes_v2(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_version', copy.report_version, 'outcome', report.outcome,
      'story_not_checked', EXISTS (SELECT 1 FROM identity.public_report_story_not_checked AS mark WHERE mark.report_id = report.report_id))
      ORDER BY copy.report_version), '[]'::jsonb)
  FROM identity.public_debate_report AS copy JOIN identity.public_report AS report ON report.report_id = copy.report_id
  WHERE copy.publication_ref = p_publication_ref AND NOT identity.public_review_report_off(p_publication_ref, copy.report_id, report.requested_at)
    AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)
$$;

-- 4. Owners --------------------------------------------------------------------------------------------------------------------------
-- Each table takes the owner of the report table its key names (so its foreign key is that owner's), each writer the owner of the writer it
-- calls, the owner's reader the owner of 0136's reader of the person's reports, and the public page's reader the owner of 0206's; the
-- guard the private mark's owner. The step refuses to apply where an owner could not read a table its functions read, write the mark its
-- writer writes, or run a function they call, so no call meets a table or function it cannot use.
-- n1: reviewed gives only the two new tables and five new functions the owners of the objects they stand beside and checks what each may use; touches no earlier object
DO $report_story_served_not_checked_owner$
DECLARE
  v_private name;
  v_public name;
  v_private_writer name;
  v_public_writer name;
  v_reader name;
  v_page name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_private FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.investigation_report'::regclass;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_public FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.public_report'::regclass;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_private_writer FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.record_investigation_report_version_with_settings(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_public_writer FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.record_public_report_with_settings(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_reader FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_investigation_reports(uuid,uuid)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_page FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_public_debate_report_outcomes(uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.report_story_not_checked OWNER TO %I', v_private);
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_report_story_not_checked OWNER TO %I', v_public);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.guard_report_story_not_checked() OWNER TO %I', v_private);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_investigation_report_with_story_check(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text) OWNER TO %I', v_private_writer);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_report_with_story_check(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text) OWNER TO %I', v_public_writer);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_report_story_not_checked(uuid,uuid) OWNER TO %I', v_reader);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_debate_report_outcomes_v2(uuid) OWNER TO %I', v_page);
  IF NOT pg_catalog.has_table_privilege(v_private_writer, 'identity.report_story_not_checked', 'INSERT')
    OR NOT pg_catalog.has_table_privilege(v_public_writer, 'identity.public_report_story_not_checked', 'INSERT')
    OR NOT pg_catalog.has_function_privilege(v_private_writer, 'identity.record_investigation_report_version_with_settings(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_public_writer, 'identity.record_public_report_with_settings(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.investigation_member', 'identity.investigation_report',
        'identity.report_story_not_checked']::regclass[]) AS t(rel) WHERE NOT pg_catalog.has_table_privilege(v_reader, t.rel, 'SELECT'))
    OR NOT pg_catalog.has_function_privilege(v_reader, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.public_debate_report', 'identity.public_report',
        'identity.public_report_story_not_checked']::regclass[]) AS t(rel) WHERE NOT pg_catalog.has_table_privilege(v_page, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.public_review_report_off(uuid,uuid,timestamp with time zone)',
        'core.run_is_published(uuid,uuid)', 'core.run_of_publication(uuid)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_page, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REPORT_STORY_NOT_CHECKED_OWNER_UNABLE';
  END IF;
END
$report_story_served_not_checked_owner$;

-- 5. Grants --------------------------------------------------------------------------------------------------------------------------
-- Only the new objects. The two writers to the cross-account marker (the runner's login, as 0206's and 0254's writers); the owner's
-- reader to the API's billing role, as 0136's reader of the person's reports; the public page's reader to the runtime role, as 0206's;
-- the guard and the tables to nobody.
REVOKE ALL ON identity.report_story_not_checked, identity.public_report_story_not_checked
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.guard_report_story_not_checked(),
  identity.record_investigation_report_with_story_check(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text),
  identity.record_public_report_with_story_check(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text),
  identity.read_report_story_not_checked(uuid,uuid), identity.read_public_debate_report_outcomes_v2(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.record_investigation_report_with_story_check(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_public_report_with_story_check(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_report_story_not_checked(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes_v2(uuid) TO debateai_runtime;

-- 6. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------------
DO $report_story_served_not_checked_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.report_story_not_checked', 'identity.public_report_story_not_checked'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'guard_report_story_not_checked' AND NOT t.tgisinternal AND t.tgenabled = 'O')
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = pg_catalog.to_regclass(v_name) AND k.contype = 'f'
        AND k.confrelid = (CASE v_name WHEN 'identity.report_story_not_checked' THEN 'identity.investigation_report'::regclass
          ELSE 'identity.public_report'::regclass END) AND k.confdeltype = 'c') THEN
      RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.record_investigation_report_with_story_check(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text)',
    'identity.record_public_report_with_story_check(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text)',
    'identity.read_report_story_not_checked(uuid,uuid)', 'identity.read_public_debate_report_outcomes_v2(uuid)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT definers %', v_name;
    END IF;
    -- The writers the marker's alone; the owner's reader the billing role's and the page's reader the runtime role's (and every role
    -- that holds them).
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (CASE
          WHEN v_name = 'identity.read_report_story_not_checked(uuid,uuid)' THEN pg_catalog.pg_has_role(v_role, 'debateai_billing_runtime', 'USAGE')
          WHEN v_name = 'identity.read_public_debate_report_outcomes_v2(uuid)' THEN pg_catalog.pg_has_role(v_role, 'debateai_runtime', 'USAGE')
          ELSE v_role = 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'identity.guard_report_story_not_checked()', 'EXECUTE') THEN
      RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT guard privilege %', v_role;
    END IF;
  END LOOP;
END
$report_story_served_not_checked_contract$;
