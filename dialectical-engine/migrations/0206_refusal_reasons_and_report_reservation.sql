-- 0206 · A refusal says why to its own person, and a public report keeps its reservation line (migrations/lineage/README.md "A
-- refusal says why, and a public report's reservation (0206)").
--
-- Plain words. Before anything goes public an AI check judges it, and what it refuses stays private. The person was told only
-- that it "did not pass the check". The reasons are kept as codes, never as text: 0081's serve.publication_check_record (the
-- publication check of a Free debate, of a dig's contribution and of what the dig changed above it, each under the debate's or
-- the dig's run), 0149's identity.public_report_check (the same check of a report on a public debate, under the report) and
-- 0147's identity.public_page_skip (what the page's sweep left off the page, and why, by source). The runner's own check of a
-- dig's contribution returns a reason too (CONTENT, PERSONAL, OFF_TOPIC or UNSURE), which was only logged. This step:
--   identity.public_contribution_refusal          one row per contribution the runner's check refused: its reason, a code. Insert
--                                                 only; it goes with its contribution (ON DELETE CASCADE), so an erased dig takes it,
--                                                 and no other delete is taken (identity.guard_public_contribution_refusal).
--   identity.settle_public_contribution_refused   the runner's refusal: settles 0137's contribution REFUSED, as 0137's settle does,
--                                                 and when that settle is the one that records it, keeps the reason beside it.
--   identity.read_free_debate_refusal             for one debate of one owner: the record that kept a Free debate private (the
--                                                 newest BLOCK or UNSURE record of the debate whose Free ask was refused): its
--                                                 outcome, rules and ground. Null otherwise.
--   identity.read_own_dig_refusals                for one owner, their own contributions around a debate (0137's own reader's
--                                                 scope): each the check refused, with the runner's reason or the publication
--                                                 check's record; and each update of an allowed one (the climb's path, the main
--                                                 answer) the page's check refused, with its record.
--   identity.read_own_public_report_refusals      for one owner and one public debate, while it is public, each report they pressed
--                                                 for that the page's check refused, with its record (the newest 100).
--   identity.read_public_debate_report_outcomes   for one public debate, each report its page shows with the outcome the runner
--                                                 recorded (READY or READY_WITH_RESERVATION): no text, no person.
-- A record's outcome, rules and ground are codes: never any text, never a quote of what was refused.
--
-- Not in the person's export: a refusal's reason is a code the checks keep about what the site did with a person's text, as the check
-- records it sits beside (0081's and 0149's, which no export reads either), not something the person gave; the person reads it on the
-- page of the debate, the dig or the report it is about, for as long as that stands.
--
-- Who learns which. Each reason only to its own person: the owner of the Free debate (the two questions of 0189's reader, in
-- its order: 0171's identity.request_owner_matches, then 0131's identity.page_memory_run_owned), the digger (the contribution's
-- owner_ref, as 0137's identity.read_own_public_contributions since 0171) and the person who pressed for the report (the report's
-- writer_ref). Every other caller, and a debate, run or report that does not exist, reads alike: null for the Free debate's,
-- an empty list for the others. EXECUTE on the three is the API's billing role's alone (debateai_billing_runtime), as 0189's
-- and 0137's readers: the owner's reads ask them on the request login, inside the person's own request. The outcomes of the
-- reports a page shows are the page's own, as 0150's identity.read_public_debate_reports, so debateai_runtime's, the role
-- that reader has. The runner's settle is the cross-account marker's (debateai_rls_all_accounts), as 0137's settle is since 0171.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and six new functions, which the release before never touches; no column, no
--                   earlier function and no grant of an earlier object changes. The release before keeps settling a refusal
--                   with 0137's settle, which records no reason: its contribution then reads with none, and the person is told
--                   it was kept private without one.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: the new table and every table the readers read are ones no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, each trigger dropped if it exists and created again, and
-- CREATE OR REPLACE of names no earlier migration defines.

-- 1. The runner's reason ------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.public_contribution_refusal (
  dig_run_id uuid PRIMARY KEY REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  reason text NOT NULL CONSTRAINT public_contribution_refusal_reason_check CHECK (reason IN ('CONTENT','PERSONAL','OFF_TOPIC','UNSURE')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
SELECT core.install_truncate_guard('identity.public_contribution_refusal');
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_contribution_refusal;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_contribution_refusal
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();
-- A reason goes only with its contribution: a delete is the cascade's alone (fired from the contribution's own delete, so from inside
-- another trigger); one asked of the table itself is refused, 55000 PUBLIC_DEBATE_APPEND_ONLY, whoever asks.
CREATE OR REPLACE FUNCTION identity.guard_public_contribution_refusal() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_delete ON identity.public_contribution_refusal;
CREATE TRIGGER guard_delete BEFORE DELETE ON identity.public_contribution_refusal
FOR EACH ROW EXECUTE FUNCTION identity.guard_public_contribution_refusal();

-- The runner's check refused a contribution: 0137's settle, REFUSED under the check's id, and the reason when that settle records it.
-- RECORDED, ALREADY (a check is there, the first stays, and no reason is added), NOT_FOUND. Refusal 22023 PUBLIC_CONTRIBUTION_INVALID.
CREATE OR REPLACE FUNCTION identity.settle_public_contribution_refused(p_run_id uuid, p_check_ref uuid, p_reason text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_outcome text;
BEGIN
  IF p_run_id IS NULL OR p_check_ref IS NULL OR p_reason IS NULL OR p_reason NOT IN ('CONTENT','PERSONAL','OFF_TOPIC','UNSURE') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CONTRIBUTION_INVALID';
  END IF;
  v_outcome := identity.settle_public_contribution(p_run_id, 'REFUSED', p_check_ref);
  IF v_outcome = 'RECORDED' THEN
    INSERT INTO identity.public_contribution_refusal (dig_run_id, reason) VALUES (p_run_id, p_reason);
  END IF;
  RETURN v_outcome;
END;
$$;

-- 2. A Free debate kept private -----------------------------------------------------------------------------------------------
-- The record that kept this Free debate of this owner's private: {outcome, rules, ground} of the newest BLOCK or UNSURE record of a
-- debate whose Free ask was refused; null when there is none, or when it is not theirs to ask.
CREATE OR REPLACE FUNCTION identity.read_free_debate_refusal(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN NULL
    WHEN identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN (
      SELECT pg_catalog.jsonb_build_object('outcome', checked.outcome, 'rules', pg_catalog.to_jsonb(checked.rules), 'ground', checked.ground)
      FROM identity.free_public_ask AS ask
        JOIN serve.publication_check_record AS checked ON checked.run_id = ask.run_id AND checked.outcome IN ('BLOCK','UNSURE')
      WHERE ask.run_id = p_run_id AND ask.owner_ref = p_owner_ref AND ask.outcome = 'REFUSED'
      ORDER BY checked.attempted_at DESC LIMIT 1) END
$$;

-- 3. A dig's contribution and what it changed above itself --------------------------------------------------------------------
-- The owner's own contributions around a debate (the dig itself, its parent or its root), each the check refused: the runner's
-- reason when its check refused it (the contribution names that check), else the publication check's newest BLOCK or UNSURE record
-- of the dig from before it was settled; and each update of an allowed one that the page's check refused (a skip REFUSED of the
-- climb's path or of the main answer it wrote), with the dig's newest BLOCK or UNSURE record from before that skip. Oldest first.
CREATE OR REPLACE FUNCTION identity.read_own_dig_refusals(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH own AS (
    SELECT contribution.dig_run_id, contribution.outcome, contribution.check_ref, contribution.checked_at
    FROM identity.public_contribution AS contribution
    WHERE contribution.owner_ref = p_owner_ref AND p_owner_ref IS NOT NULL AND identity.request_owner_matches(p_owner_ref)
      AND (contribution.dig_run_id = p_run_id OR contribution.parent_run_id = p_run_id OR contribution.root_run_id = p_run_id)
      AND contribution.outcome IN ('REFUSED','ALLOWED')
  ), refused AS (
    SELECT own.dig_run_id, 'CONTRIBUTION'::text AS part, own.checked_at AS at,
      (SELECT refusal.reason FROM identity.public_contribution_refusal AS refusal
        WHERE refusal.dig_run_id = own.dig_run_id AND own.check_ref IS NOT NULL) AS reason,
      (SELECT checked FROM serve.publication_check_record AS checked
        WHERE own.check_ref IS NULL AND checked.run_id = own.dig_run_id AND checked.outcome IN ('BLOCK','UNSURE')
        ORDER BY checked.attempted_at <= own.checked_at DESC, checked.attempted_at DESC LIMIT 1) AS record
    FROM own WHERE own.outcome = 'REFUSED'
    UNION ALL
    SELECT own.dig_run_id, skip.kind, skip.recorded_at, NULL::text,
      (SELECT checked FROM serve.publication_check_record AS checked
        WHERE checked.run_id = own.dig_run_id AND checked.outcome IN ('BLOCK','UNSURE')
        ORDER BY checked.attempted_at <= skip.recorded_at DESC, checked.attempted_at DESC LIMIT 1)
    FROM own
      CROSS JOIN LATERAL (
        SELECT path_update.update_id FROM identity.path_update AS path_update WHERE path_update.run_id = own.dig_run_id
        UNION ALL SELECT answer.update_id FROM identity.main_answer_update AS answer WHERE answer.trigger_run_id = own.dig_run_id
        UNION ALL SELECT answer.update_id FROM identity.public_answer_update AS answer WHERE answer.run_id = own.dig_run_id) AS made
      JOIN identity.public_page_skip AS skip ON skip.source_id = made.update_id AND skip.code = 'REFUSED' AND skip.kind IN ('PATH','MAIN_ANSWER')
    WHERE own.outcome = 'ALLOWED'
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', refused.dig_run_id, 'part', refused.part, 'reason', refused.reason,
      'outcome', (refused.record).outcome, 'rules', pg_catalog.to_jsonb((refused.record).rules), 'ground', (refused.record).ground)
      ORDER BY refused.at, refused.dig_run_id, refused.part), '[]'::jsonb)
  FROM refused
$$;

-- 4. A report on a public debate ----------------------------------------------------------------------------------------------
-- The owner's own reports on one public debate (they pressed for them) that the page's check refused (a skip REFUSED), each with its
-- newest BLOCK or UNSURE record (0149's): the newest 100, oldest first, while the debate is public under this very link (the question
-- the page's own readers ask; a page no longer public reads as one that does not exist). Another's report is never in it.
CREATE OR REPLACE FUNCTION identity.read_own_public_report_refusals(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_version', newest.report_version,
      'outcome', (newest.record).outcome, 'rules', pg_catalog.to_jsonb((newest.record).rules), 'ground', (newest.record).ground)
      ORDER BY newest.report_version), '[]'::jsonb)
  FROM (
    SELECT report.report_version, found.record
    FROM identity.public_report AS report
      JOIN identity.public_page_skip AS skip ON skip.source_id = report.report_id AND skip.kind = 'REPORT' AND skip.code = 'REFUSED'
      LEFT JOIN LATERAL (SELECT checked FROM identity.public_report_check AS checked
        WHERE checked.report_id = report.report_id AND checked.outcome IN ('BLOCK','UNSURE')
        ORDER BY checked.attempted_at DESC LIMIT 1) AS found(record) ON true
    WHERE p_owner_ref IS NOT NULL AND p_publication_ref IS NOT NULL AND identity.request_owner_matches(p_owner_ref)
      AND report.publication_ref = p_publication_ref AND report.writer_ref = p_owner_ref
      AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)
    ORDER BY report.report_version DESC LIMIT 100) AS newest
$$;

-- The reports one public page shows (0150's identity.read_public_debate_reports' rows), each with the outcome the runner recorded.
CREATE OR REPLACE FUNCTION identity.read_public_debate_report_outcomes(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_version', copy.report_version, 'outcome', report.outcome)
      ORDER BY copy.report_version), '[]'::jsonb)
  FROM identity.public_debate_report AS copy JOIN identity.public_report AS report ON report.report_id = copy.report_id
  WHERE copy.publication_ref = p_publication_ref AND NOT identity.public_review_report_off(p_publication_ref, copy.report_id, report.requested_at)
    AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)
$$;

-- 5. Owners and grants --------------------------------------------------------------------------------------------------------
-- The table and the settle are the owner's of 0137's contributions, who owns 0137's settle; the Free debate's reader is the owner's of
-- 0171's identity.read_run_is_dig, as 0189's; the three other readers are the owner's of 0150's identity.read_public_debate_reports.
-- The step refuses to apply where an owner could not read a table its functions read, or run a function they call, so no read
-- meets a table or function it cannot use.
-- n1: reviewed sets the owners of the one table and six functions this step creates and checks what each owner may read and run; the release before never touches them
DO $refusal_reasons_owner$
DECLARE
  v_contribution name;
  v_free name;
  v_page name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_contribution FROM pg_catalog.pg_class AS c
    WHERE c.oid = 'identity.public_contribution'::regclass;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_free FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_run_is_dig(uuid,uuid)'::regprocedure;
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_page FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_contribution_refusal OWNER TO %I', v_contribution);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text) OWNER TO %I', v_contribution);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.guard_public_contribution_refusal() OWNER TO %I', v_contribution);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_free_debate_refusal(uuid,uuid) OWNER TO %I', v_free);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_own_dig_refusals(uuid,uuid) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_own_public_report_refusals(uuid,uuid) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_debate_report_outcomes(uuid) OWNER TO %I', v_page);
  IF NOT pg_catalog.has_function_privilege(v_contribution, 'identity.settle_public_contribution(uuid,text,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_free, 'identity.free_public_ask', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_free, 'serve.publication_check_record', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_free, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_free, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.public_contribution', 'identity.public_contribution_refusal',
        'serve.publication_check_record', 'identity.path_update', 'identity.main_answer_update', 'identity.public_answer_update',
        'identity.public_page_skip', 'identity.public_report', 'identity.public_report_check', 'identity.public_debate_report']::regclass[]) AS t(rel)
      WHERE NOT pg_catalog.has_table_privilege(v_page, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.request_owner_matches(uuid)',
        'identity.public_review_report_off(uuid,uuid,timestamp with time zone)', 'core.run_is_published(uuid,uuid)',
        'core.run_of_publication(uuid)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_page, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REFUSAL_REASONS_OWNER_UNABLE';
  END IF;
END
$refusal_reasons_owner$;

REVOKE ALL ON identity.public_contribution_refusal
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.guard_public_contribution_refusal() FROM PUBLIC;
REVOKE ALL ON FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_free_debate_refusal(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_own_dig_refusals(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_own_public_report_refusals(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.read_public_debate_report_outcomes(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The runner's refusal, on the cross-account marker, as 0137's settle since 0171.
GRANT EXECUTE ON FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text) TO debateai_rls_all_accounts;
-- The owner's reads, on the API's request login inside the person's own request, as 0189's and 0137's readers.
GRANT EXECUTE ON FUNCTION identity.read_free_debate_refusal(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_dig_refusals(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_own_public_report_refusals(uuid,uuid) TO debateai_billing_runtime;
-- The public page's read, as 0150's identity.read_public_debate_reports.
GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes(uuid) TO debateai_runtime;
