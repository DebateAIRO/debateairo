-- 0259 · A report's story served not checked (migrations/lineage/README.md "A report's story served not checked (0259)").
--
-- Plain words. A report is written in two checked steps: its answer, then its story (the short answer, what would change it, how the
-- investigation went, what is still open). When the second AI that checks the story could never be asked, because our own size line
-- on the checker's packet (the 100,000-token line) refused the call before anything was sent, the story the person had already paid for
-- was thrown away and the report kept its answer alone. From the release that carries this step and 0260 that story is served, and the
-- report says that a second AI could not check it, as a debate's own story has done since its reservation code NOT_CHECKED. A story a
-- checker answered (accepted, or found fault with) is stored exactly as before. The report's own row has no place to say "not checked"
-- apart from a story a checker objected to, and its table's columns and CHECKs are pinned by earlier steps (0136, 0147, 0169), so the
-- mark is a row of its own beside it:
--   identity.report_story_not_checked              one row per private report (0136's identity.investigation_report) whose story was
--                                                  served not checked: the report's id, the code that kept the checker from being asked,
--                                                  when. It goes with its report (ON DELETE CASCADE), so whatever deletes a report (its
--                                                  closing's, its account's or its debate's deletion) takes it; nothing else does.
--   identity.public_report_story_not_checked       the same for a report on a public debate (0147's identity.public_report).
--   identity.guard_report_story_not_checked()      the two tables' guard: a mark only for a written report whose story is kept with a
--                                                  reservation (else 23514 REPORT_STORY_MARK_INVALID), never changed, and gone only with
--                                                  its report (the cascade, from inside another trigger); any other UPDATE or DELETE is
--                                                  refused, 55000 REPORT_STORY_MARK_APPEND_ONLY.
-- Its writers and readers are 0260's (identity.record_investigation_report_with_checks, identity.record_public_report_with_checks,
-- identity.read_report_checks, identity.read_public_debate_report_outcomes_v3), which write and read the report's answer's mark too.
-- Ids, codes and times only: no question, answer, story or page text is read or written here.
--
-- Not in the person's data export: a mark is a code about how the site served a report, which the person reads on the report itself
-- (its page and its PDF), as 0206's refusal reasons are not exported either; the report's own export section names no story.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new tables and their guard, which the release before never reads or writes. No earlier table,
--                   column, CHECK, function or grant changes: the two foreign keys add only the database's own internal triggers to 0136's
--                   and 0147's tables. A release before it writes no mark, and its reports read as before.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through
--                   0260's definers.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION of a name no earlier migration defines,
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

-- A mark only for a written report whose story is kept with a reservation, as the write-and-check loop serves a story not checked: the
-- report row is written first in the same transaction (0260's writers), so it is read here. A mark is never changed, and it goes only
-- with its report: a delete is the cascade's alone (fired from the report's own delete, so from inside another trigger); one asked of the
-- table itself is refused, whoever asks.
CREATE OR REPLACE FUNCTION identity.guard_report_story_not_checked() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'report_story_not_checked' THEN
      PERFORM 1 FROM identity.investigation_report AS report WHERE report.report_id = NEW.report_id
        AND report.outcome IN ('READY','READY_WITH_RESERVATION') AND report.story_outcome = 'READY_WITH_RESERVATION';
    ELSE
      PERFORM 1 FROM identity.public_report AS report WHERE report.report_id = NEW.report_id
        AND report.outcome IN ('READY','READY_WITH_RESERVATION') AND report.story_outcome = 'READY_WITH_RESERVATION';
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='REPORT_STORY_MARK_INVALID';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='REPORT_STORY_MARK_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_report_story_not_checked ON identity.report_story_not_checked;
CREATE TRIGGER guard_report_story_not_checked BEFORE INSERT OR UPDATE OR DELETE ON identity.report_story_not_checked
FOR EACH ROW EXECUTE FUNCTION identity.guard_report_story_not_checked();
DROP TRIGGER IF EXISTS guard_report_story_not_checked ON identity.public_report_story_not_checked;
CREATE TRIGGER guard_report_story_not_checked BEFORE INSERT OR UPDATE OR DELETE ON identity.public_report_story_not_checked
FOR EACH ROW EXECUTE FUNCTION identity.guard_report_story_not_checked();

-- 2. Owners --------------------------------------------------------------------------------------------------------------------------
-- Each table takes the owner of the report table its key names (so its foreign key is that owner's), and the guard the private mark's
-- owner. The guard runs as whoever writes a mark (0260's writers, as their definers), who must read the report table; 0260 checks that.
-- n1: reviewed gives only the two new tables and their guard the owners of the report tables they stand beside; touches no earlier object
DO $report_story_served_not_checked_owner$
DECLARE
  v_private name;
  v_public name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_private FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.investigation_report'::regclass;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_public FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.public_report'::regclass;
  EXECUTE pg_catalog.format('ALTER TABLE identity.report_story_not_checked OWNER TO %I', v_private);
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_report_story_not_checked OWNER TO %I', v_public);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.guard_report_story_not_checked() OWNER TO %I', v_private);
END
$report_story_served_not_checked_owner$;

-- 3. Grants --------------------------------------------------------------------------------------------------------------------------
-- None: the tables and the guard to nobody.
REVOKE ALL ON identity.report_story_not_checked, identity.public_report_story_not_checked
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.guard_report_story_not_checked()
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------------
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
        AND t.tgname = 'guard_report_story_not_checked' AND NOT t.tgisinternal AND t.tgenabled = 'O'
        AND pg_catalog.pg_get_triggerdef(t.oid) LIKE '%BEFORE INSERT OR DELETE OR UPDATE ON%')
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
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'identity.guard_report_story_not_checked()', 'EXECUTE') THEN
      RAISE EXCEPTION 'REPORT_STORY_NOT_CHECKED_CONTRACT guard privilege %', v_role;
    END IF;
  END LOOP;
END
$report_story_served_not_checked_contract$;
