-- 0253 · A failed debate keeps its page texts and passages for 30 days (migrations/lineage/README.md "A failed debate keeps its
-- texts (0253)").
--
-- Plain words. 0139's passage sweep deletes a debate's whole page texts, its quotes (extracts), its packs and its readers' saved
-- replies once nothing runs on it, and 0139's rule (identity.debate_nothing_runs, as 0197 restated it) counts a FAILED work item as
-- "nothing runs". So a debate that failed lost them within five minutes, and a Continue could not reuse the web reading the person
-- had already paid for. From this step a debate whose work failed keeps them for 30 days from the moment it failed; after that it is
-- swept as before. A debate that is continued is running again (0139's rule keeps it) and is swept as usual once it finishes.
-- Deleting the debate takes everything as before (0139's forget definer and the erasure, unchanged). Every other case of 0139's rule
-- (the month pause, a page added to researched, the private and public dig holds) is the rule itself: the new rule calls it.
--
--   core.work_item.failed_at                        when the work item was written FAILED, by the code that records a failure
--                                                   (packages/battery WorkItemRepository, the runner's team gate). NULL for an
--                                                   item that never failed and for one that failed before this step: such an
--                                                   item holds nothing, as before. Read only while the item is FAILED; Continue
--                                                   leaves it as it was, and a failure after a Continue writes it again.
--   identity.failed_debate_passage_hold()           the 30 days, the one place they are written.
--   identity.failed_debate_holds_passages(uuid)     a work item of the debate is FAILED and failed within the 30 days.
--   identity.debate_nothing_runs_after_hold(uuid)   0139's rule, and the debate holds nothing because of a recent failure.
--   identity.wipe_debate_passages_after_hold(uuid,text)
--                                                   the sweep's deletion: STILL_RUNNING for a debate within its hold, else
--                                                   0139's deletion itself, unchanged (it reads 0139's rule again under the same
--                                                   lock).
--   identity.read_debates_holding_passages_after_hold(integer)
--                                                   the sweep's list: 0139's list with the new rule.
-- The runner of the release that carries this step calls the two last ones in place of 0139's (packages/db passage-retention.ts).
--   ledger.call_waived_attempts_of_run(uuid)        the attempts of one run whose charge the site took over (0165's call waiver: an
--                                                   earlier copy's call bought again, or a call made again because the sweep took its
--                                                   answer), so the run's own ceilings (packages/budget: its money and its attempts)
--                                                   count each call once. The site's day still counts every charge.
-- No question, answer, page or quote text is read or written here: ids, states and times.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one nullable column without a default on core.work_item (no row rewritten or filled; the release before never
--                   names it, so its writes leave it NULL, which reads as before) and six new functions the release before never
--                   calls. No earlier function, trigger, constraint or grant changes: 0139's rule, deletion and list stay as they
--                   are, and a runner of the release before keeps sweeping with them until it stops.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    0130's policies on core.work_item are unchanged and cover the new column as every other; the runtime's
--                   table-level UPDATE covers it, as it covers every column.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. When a work item failed ---------------------------------------------------------------------------------------------------
ALTER TABLE core.work_item ADD COLUMN IF NOT EXISTS failed_at timestamptz NULL;
COMMENT ON COLUMN core.work_item.failed_at IS
  'When the work item was written FAILED (0253), by the code that records a failure. NULL for an item that never failed and for one that failed before 0253. Read only while the item is FAILED: a Continue leaves it as it was, and a failure after a Continue writes it again. Ids and times only.';

-- 2. The 30 days -------------------------------------------------------------------------------------------------------------------
-- How long a debate whose work failed keeps its page texts, quotes, packs and readers' saved replies, counted from when it failed,
-- so the person can continue it without its web reading being bought again. The one place the length is written. Private.
CREATE OR REPLACE FUNCTION identity.failed_debate_passage_hold() RETURNS interval
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog
AS $$
  SELECT interval '30 days'
$$;

-- 3. The rule ------------------------------------------------------------------------------------------------------------------------
-- A work item of the debate is FAILED and was written FAILED less than the 30 days ago. An item with no recorded time (written before
-- this step, or by the release before) holds nothing, as before. Private.
CREATE OR REPLACE FUNCTION identity.failed_debate_holds_passages(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = p_run_id AND item.state = 'FAILED'
    AND item.failed_at IS NOT NULL AND item.failed_at > pg_catalog.clock_timestamp() - identity.failed_debate_passage_hold())
$$;

-- 0139's rule (as 0197 restated it), read as it is, and no recent failure holds the debate. One statement, so both read the same
-- rows. Private.
CREATE OR REPLACE FUNCTION identity.debate_nothing_runs_after_hold(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(identity.debate_nothing_runs(p_run_id), false) AND NOT identity.failed_debate_holds_passages(p_run_id)
$$;

-- 4. The deletion ----------------------------------------------------------------------------------------------------------------------
-- 0139's answers: STILL_RUNNING when a live debate is within its hold (nothing changed), else 0139's deletion called as it is, under
-- the same per-run lock (taken here first; the deletion takes it again in the same transaction), so its own rule, its QUOTES_MISSING
-- guard, its counts and its wipe row are 0139's.
CREATE OR REPLACE FUNCTION identity.wipe_debate_passages_after_hold(p_run_id uuid, p_reason text)
RETURNS TABLE (outcome text, page_texts integer, extracts integer, packs integer, replies integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
#variable_conflict use_column
BEGIN
  IF p_run_id IS NULL OR p_reason IS NULL OR p_reason NOT IN ('NOTHING_RUNS','REPORT_WRITTEN') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PASSAGE_WIPE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:web-evidence:' || p_run_id::text, 0));
  IF identity.web_evidence_run_owner(p_run_id) IS NOT NULL AND identity.failed_debate_holds_passages(p_run_id) THEN
    RETURN QUERY SELECT 'STILL_RUNNING'::text, 0, 0, 0, 0; RETURN;
  END IF;
  RETURN QUERY SELECT wiped.outcome, wiped.page_texts, wiped.extracts, wiped.packs, wiped.replies
    FROM identity.wipe_debate_passages(p_run_id, p_reason) AS wiped;
END;
$$;

-- 5. The sweep's list ------------------------------------------------------------------------------------------------------------------
-- 0139's list word for word but for the rule: live, nothing runs and no recent failure holds it, and holding a passage or a
-- passage-bound text; oldest stored first, at most p_limit (1..500): a JSON array of run ids.
CREATE OR REPLACE FUNCTION identity.read_debates_holding_passages_after_hold(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PASSAGE_WIPE_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(holding.run_id ORDER BY holding.since, holding.run_id)
    FROM (
      SELECT held.run_id, min(held.since) AS since FROM (
        SELECT extract_row.run_id, extract_row.created_at AS since FROM identity.web_extract AS extract_row
        UNION ALL SELECT pack.run_id, pack.created_at FROM identity.web_pack AS pack
        UNION ALL SELECT reply.run_id, reply.stored_at FROM identity.web_reply_text AS reply
        UNION ALL SELECT kept.run_id, kept.stored_at FROM identity.web_page_text AS kept
          WHERE identity.web_page_text_is_passage_bound(kept.run_id, kept.page_id)
      ) AS held
      WHERE identity.web_evidence_run_owner(held.run_id) IS NOT NULL AND identity.debate_nothing_runs_after_hold(held.run_id)
      GROUP BY held.run_id
      ORDER BY since, held.run_id
      LIMIT p_limit
    ) AS holding), '[]'::jsonb);
END;
$$;

-- 6. One owner, then the grants ----------------------------------------------------------------------------------------------------
-- The owner of 0139's deletion, which owns 0139's rule and list as well (0139 gave them all 0115's export owner). It must read the
-- work items' state and the new column, and run 0139's rule, deletion and readers, so the step refuses to apply where it could not.
-- n1: reviewed gives only the five new functions the owner of 0139's deletion and checks what that owner may read and run; touches no earlier object
DO $failed_debate_keeps_texts_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.wipe_debate_passages(uuid,text)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.failed_debate_passage_hold()',
    'identity.failed_debate_holds_passages(uuid)',
    'identity.debate_nothing_runs_after_hold(uuid)',
    'identity.wipe_debate_passages_after_hold(uuid,text)',
    'identity.read_debates_holding_passages_after_hold(integer)'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'run_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'state', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'failed_at', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.debate_nothing_runs(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_page_text_is_passage_bound(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.wipe_debate_passages(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_DEBATE_KEEPS_TEXTS_OWNER_UNABLE';
  END IF;
END
$failed_debate_keeps_texts_owner$;

-- 7. The site's takeovers of one run ---------------------------------------------------------------------------------------------
-- 0165's ledger.call_waived_attempts, for one run instead of one owner: the run's own ceilings leave a charge the site took over out,
-- so a call made again is not counted against them a second time. Owned by the owner of 0165's reader (the one role that reads 0165's
-- table) and granted to the cross-account marker alone, as 0171 left the runner's readers: only the runner's ceilings read it, and no
-- request login may. Ids only.
CREATE OR REPLACE FUNCTION ledger.call_waived_attempts_of_run(p_run_id uuid) RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(pg_catalog.array_agg(waived.attempt_id), '{}'::uuid[]) FROM ledger.model_spend_call_waiver AS waived
  WHERE waived.run_id = p_run_id
$$;
ALTER FUNCTION ledger.call_waived_attempts_of_run(uuid) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON FUNCTION ledger.call_waived_attempts_of_run(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION ledger.call_waived_attempts_of_run(uuid) TO debateai_rls_all_accounts;

REVOKE ALL ON FUNCTION identity.failed_debate_passage_hold(), identity.failed_debate_holds_passages(uuid),
  identity.debate_nothing_runs_after_hold(uuid), identity.wipe_debate_passages_after_hold(uuid,text),
  identity.read_debates_holding_passages_after_hold(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;

-- The sweep's deletion and list, on the cross-account marker alone, as 0171 left 0139's.
GRANT EXECUTE ON FUNCTION identity.wipe_debate_passages_after_hold(uuid,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_debates_holding_passages_after_hold(integer) TO debateai_rls_all_accounts;
