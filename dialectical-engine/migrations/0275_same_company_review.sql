-- 0275 · A one-company debate's points checked by the same company (migrations/lineage/README.md "A one-company debate's points checked by
-- the same company (0275)").
--
-- Plain words. A point's review (agree, dispute, cannot assess) is written by an AI of another company than the point's author, and 0019's
-- trigger refuses a review whose two texts come from one company. A debate that could only start on the AIs of one company has no other
-- company to ask, so none of its points could ever be reviewed. This step lets the same company review a point there, and only there:
--
--   ledger.reject_same_maker_node_review()   0019's, word for word, with one exception to its refusal of equal makers: the review's own
--                                            run says in its receipt that it is a one-company debate (core.run.envelope_basis holds
--                                            `one_company`, exactly the JSON value true), and the review's text is another record than
--                                            the author's, both of them written in that same run. No such run row, or one the writer may
--                                            not see, is a refusal. A missing maker is refused as before.
--
-- The receipt is written once, when the debate is admitted, and core.run refuses every later change of it (0177's guard), so a debate of
-- several companies can never become one of these, also when it loses a company while it runs. For every other review the function gives
-- 0019's answer: the refusals keep their codes, and a review by another company is taken in both kinds of debate. The table's own rules
-- stay: one review per point, never changed, never deleted.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates one function of 0019 in place (whose path 0056 pinned). No step of the chain digests that function, so
--                   none is declared as amended. The release before keeps working on it: it never writes a same-company review, and every
--                   review it does write gets the same answer.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no relation is created or granted.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION.

-- The function runs with the writer's own rights, as before, so row security decides what it can see: what it cannot see, it refuses.
CREATE OR REPLACE FUNCTION ledger.reject_same_maker_node_review()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  author_maker text;
  reviewer_maker text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM core.node
    WHERE node_id = NEW.node_id AND run_id = NEW.run_id
      AND provenance_ref = NEW.author_raw_artifact_ref
  ) THEN
    RAISE EXCEPTION 'NODE_REVIEW_AUTHOR_LINEAGE_MISMATCH: node %', NEW.node_id;
  END IF;
  SELECT maker INTO author_maker FROM ledger.raw_artifact WHERE raw_artifact_id = NEW.author_raw_artifact_ref;
  SELECT maker INTO reviewer_maker FROM ledger.raw_artifact WHERE raw_artifact_id = NEW.review_raw_artifact_ref;
  IF author_maker IS NULL OR reviewer_maker IS NULL OR (author_maker = reviewer_maker AND NOT (
    -- One company on both sides: only another text than the author's, both of this run, and only when this run's receipt says one company.
    NEW.review_raw_artifact_ref <> NEW.author_raw_artifact_ref
    AND EXISTS (SELECT 1 FROM ledger.raw_artifact AS author WHERE author.raw_artifact_id = NEW.author_raw_artifact_ref AND author.run_id = NEW.run_id)
    AND EXISTS (SELECT 1 FROM ledger.raw_artifact AS review WHERE review.raw_artifact_id = NEW.review_raw_artifact_ref AND review.run_id = NEW.run_id)
    AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = NEW.run_id AND run.envelope_basis->'one_company' = 'true'::jsonb)
  )) THEN
    RAISE EXCEPTION 'PRODUCER_GRADING_FORBIDDEN: node % author % reviewer %', NEW.node_id, author_maker, reviewer_maker;
  END IF;
  RETURN NEW;
END;
$$;

-- What this step promises, checked when it applies: the function still runs with the writer's rights and 0056's path, no login may call
-- it, and it still stands before every new review.
DO $same_company_review$
DECLARE
  v_guard text := 'ledger.reject_same_maker_node_review()';
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_guard)
      AND NOT p.prosecdef AND p.provolatile = 'v' AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SAME_COMPANY_REVIEW_0275_DRIFT';
  END IF;
  -- tgtype 7: before, insert, for each row. tgenabled O: on.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'ledger.node_review'::pg_catalog.regclass
      AND t.tgname = 'reject_same_maker_node_review' AND t.tgfoid = pg_catalog.to_regprocedure(v_guard)
      AND t.tgtype = 7 AND t.tgenabled = 'O' AND t.tgqual IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SAME_COMPANY_REVIEW_0275_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, v_guard, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SAME_COMPANY_REVIEW_0275_DRIFT';
    END IF;
  END LOOP;
END $same_company_review$;
