-- 0195 · Where each report on a public debate stands, for the owner's own pages (migrations/lineage/README.md "Where each
-- report on a public debate stands (0195)").
--
-- Plain words. On a public debate "Write my report" writes the report on the public page (0147's identity.public_report),
-- by the debate's owner or by anyone else. The owner's map and report page show the report being written, written, or
-- not written, as they do for a private debate's report. The API's request login could only learn the reports the page
-- shows (0151's identity.read_public_debate_reports) and whether one is being written (identity.read_public_dig_parent):
-- not one that failed, nor one the page's check kept off the page, nor when a report was asked for.
-- identity.read_public_report_states answers that, for one public debate, one entry per report version, oldest first:
--   report_version   the version's number on the public page (0147's, 1, 2, 3…; a version that never started keeps its number).
--   state            NOT_STARTED  the press opened the version but never sealed its copy (it answered NO_CARRIER); never written.
--                    WRITING      being written: no outcome yet, its copy sealed, its carrier alive (0147's rule for "being written").
--                    FAILED       no report: the runner recorded FAILED, or its carrier went before it was written.
--                    CHECKING     written, and the page's check has not decided yet (the report is not on the page yet).
--                    ON_PAGE      written and on the public page.
--                    KEPT_OFF     written, and the page's sweep left it off the page (its check refused it, could not run for
--                                 a day, or its copy could not be opened: 0147's identity.public_page_skip).
--                    TAKEN_OFF    written, and a review keeps it off the page (0150's identity.public_review_report_off).
--   requested_at     when the version was asked for (its press).
--   recorded_at      when the runner recorded its outcome, or null while it is written.
--   own              whether the asking account wrote it. No other account is named, and no content leaves here.
--
-- Who may learn it. The connection must be the asking account's (0171's identity.request_owner_matches: a request login
-- inside that account's own request, or a system login), the debate must be public now (core.run_is_published under this
-- very link), and the account must be the debate's owner by 0131's rule (identity.page_memory_run_owned of the debate's
-- run) or have a dig on it (0137's identity.public_contribution). Otherwise it returns null, the same for every debate.
-- EXECUTE is the API's billing role's alone (debateai_billing_runtime): the owner's investigation read
-- (GET /v1/runs/{id}/investigation) asks it on the request login, inside the owner's own request.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new function, which the release before never calls; no table, no column, no
--                   earlier function and no grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: it reads 0147's report tables, which no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- One public debate's report versions as the asking account may know them, oldest first; null when it is not theirs to ask.
CREATE OR REPLACE FUNCTION identity.read_public_report_states(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_owner_ref IS NULL OR p_publication_ref IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN NULL
    WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL
    WHEN NOT (identity.page_memory_run_owned(p_owner_ref, debate.run_id)
      OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
        WHERE contribution.publication_ref = p_publication_ref AND contribution.owner_ref = p_owner_ref)) THEN NULL
    ELSE COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'report_version', report.report_version,
        'state', CASE
          WHEN report.outcome = 'FAILED' THEN 'FAILED'
          WHEN report.outcome IS NULL AND NOT EXISTS (SELECT 1 FROM identity.public_material AS material
            WHERE material.material_id = report.report_id) THEN 'NOT_STARTED'
          WHEN report.outcome IS NULL AND identity.web_evidence_run_owner(report.carrier_run_id) IS NULL THEN 'FAILED'
          WHEN report.outcome IS NULL THEN 'WRITING'
          WHEN identity.public_review_report_off(p_publication_ref, report.report_id, report.requested_at) THEN 'TAKEN_OFF'
          WHEN EXISTS (SELECT 1 FROM identity.public_debate_report AS copy WHERE copy.report_id = report.report_id) THEN 'ON_PAGE'
          WHEN EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = report.report_id) THEN 'KEPT_OFF'
          ELSE 'CHECKING' END,
        'requested_at', report.requested_at,
        'recorded_at', report.recorded_at,
        'own', report.writer_ref IS NOT DISTINCT FROM p_owner_ref) ORDER BY report.report_version)
      FROM identity.public_report AS report WHERE report.publication_ref = p_publication_ref), '[]'::jsonb) END
  FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS debate
$$;

-- Owned by the owner of 0147's report tables (0115's export owner, which also owns identity.request_owner_matches); the step
-- refuses to apply where that owner could not read the five tables or ask the six questions, so the read never meets a
-- function it cannot run.
-- n1: reviewed sets the owner of the one function this step creates and checks what that owner may read; the release before never calls it
DO $public_report_states_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_report_states(uuid,uuid) OWNER TO %I', v_owner);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_material', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_debate_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_page_skip', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_report_off(uuid,uuid,timestamp with time zone)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_REPORT_STATES_OWNER_UNABLE';
  END IF;
END
$public_report_states_owner$;

REVOKE ALL ON FUNCTION identity.read_public_report_states(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The owner's investigation read, on the API's request login inside the owner's own request, as 0189's function.
GRANT EXECUTE ON FUNCTION identity.read_public_report_states(uuid,uuid) TO debateai_billing_runtime;
