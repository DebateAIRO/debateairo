-- 0295 · A person's Delete is a request the site keeps and finishes by itself (migrations/lineage/README.md "A person's Delete is a
-- request the site keeps (0295)").
--
-- Plain words. Ana presses Delete on a debate that is still being worked on. Until now the site could only say "try again later": a debate
-- cannot be erased while something reads or writes it. From this step the press is KEPT, in one transaction with her confirmation: the work
-- on the debate and on its digs is closed, a publication that was waiting or half made is stopped, and every one of its runs is written
-- down as leaving. Then the site erases them piece by piece, as each is free, until none is left: when she closes the page, when the
-- server restarts, and when one piece takes longer than the others.
--
--   debate_deletion.request             one row for each debate its person asked to delete: whose, when, the tries, how far it is.
--   debate_deletion.member              every run that goes with it: the debate's own (0123's chain) and its digs (0247's rule).
--   debate_deletion.press               the person's press: kept, also when something holds the debate, or the reason why it is not.
--   debate_deletion.advance             one pass over one request: finds what joined it since, marks what is free, says how far it is.
--   debate_deletion.due                 the requests whose next pass may start.
--   debate_deletion.is_leaving          whether a run is being deleted, or is gone: whoever works on a debate asks this first.
--   debate_deletion.leaving_of          an account's runs that are leaving, for its own list.
--   debate_deletion.read_own            how far one deletion is, for the person whose debate it is.
--   debate_deletion.publish_may_go_on   asked inside the publishing transaction, under the debate's row lock.
--   debate_deletion.overdue             how many deletions are taking longer than they should, for the alarm.
--   debate_deletion.retire              takes the note of a deletion away, 30 days after the deletion was finished.
--   debate_deletion.live_list_marks, .live_debate_marks   what an open page is told by (beside 0276's marks).
--   debate_deletion.question_request    a question kept for later whose Delete was pressed: it goes a few seconds later, or is taken back.
-- Ids, codes and times only: nothing a person or a model wrote.
--
-- How a run is erased does not change. It is MARKED as 0123 and 0247 mark one (four references, the audit binding, the cleanup intent, the
-- attestation secret gone), under the confirmation the person gave at the press and at the press's own instant; from there the release
-- before and this one finish it by the same functions (0247's resume and finalize), with the same audit record. Two things are new. The runs
-- of a debate are marked one by one, each when nothing holds it, where 0247 marked all of them or none: the debate first, and a dig only
-- after it, because a dig is finished only beside its debate's own mark. What goes with the debate is written down first, so nothing is
-- lost when the debate's own links are erased before a dig that was still busy. A debate that goes by another road meanwhile (the release
-- before deletes it, or the end-of-debate check does) takes its digs with it under that road's own record. And a run whose
-- attestation secret is already gone is marked all the same, with that written down (member.proof_missing): its key is destroyed as any
-- other's, where 0247 refused the whole deletion.
--
-- What it costs the person: nothing is given back for their own Delete. The closed work carries the code the site already records for a
-- debate its person erased while it ran (PRIVATE_CONTENT_ERASED), which every release reads as the person's own act: no retry, no Continue,
-- no give-back. A debate that waits in line gets no code at all: a marked run has left the line, and until it is marked nobody starts it.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new schema with three tables and new functions, which the release before never names; no earlier table, column,
--                   index, trigger, function or grant changes. The rows it writes in earlier tables have the shapes every release writes.
--                   A schema of its own, as 0247's erasure_digs: the release before counts every function the erasure login may run in the
--                   schemas it knows when it starts, and would refuse to start with one more there.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT the new tables.
--
-- Replay-safe in the repository's form: the schema made only when missing, CREATE TABLE and INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION
-- of names no earlier migration defines, and core.install_truncate_guard (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS debate_deletion;
GRANT USAGE ON SCHEMA debate_deletion TO debateai_runtime;
GRANT USAGE ON SCHEMA debate_deletion TO debateai_billing_runtime;
GRANT USAGE ON SCHEMA debate_deletion TO debateai_erasure_runtime;
GRANT USAGE ON SCHEMA debate_deletion TO debateai_rls_all_accounts;
GRANT USAGE ON SCHEMA debate_deletion TO debateai_data_export_worker;

-- 1. What is kept ------------------------------------------------------------------------------------------------------------------------
-- The row stays for 30 days after the deletion is finished, so that every page can say so and a problem can be looked into, or until the
-- account goes, if that is sooner. No key to core.run: a request outlives what it deletes.
CREATE TABLE IF NOT EXISTS debate_deletion.request (
  run_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  -- The confirmation the person gave: used once, at the press; every run is marked under it.
  grant_id uuid NOT NULL,
  asked_at timestamptz NOT NULL,
  tries integer NOT NULL DEFAULT 0 CONSTRAINT debate_deletion_tries_check CHECK (tries >= 0),
  next_try_at timestamptz NOT NULL,
  -- Why the last pass did not finish, a code.
  last_code text CONSTRAINT debate_deletion_code_check CHECK (last_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  -- Every run found so far is marked: nobody can read any of it any more.
  marked_at timestamptz,
  -- Every run found so far is erased.
  finished_at timestamptz,
  -- No pass is made any more: finished and looked at once more later, or the debate turned out to be public.
  closed_at timestamptz,
  CONSTRAINT debate_deletion_order_check CHECK ((finished_at IS NULL OR marked_at IS NOT NULL)
    AND (closed_at IS NULL OR finished_at IS NOT NULL OR last_code = 'WENT_PUBLIC'))
);
CREATE INDEX IF NOT EXISTS debate_deletion_due ON debate_deletion.request (next_try_at, run_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS debate_deletion_owner ON debate_deletion.request (owner_ref);
SELECT core.install_truncate_guard('debate_deletion.request');

CREATE TABLE IF NOT EXISTS debate_deletion.member (
  run_id uuid PRIMARY KEY,
  request_run_id uuid NOT NULL REFERENCES debate_deletion.request(run_id) ON DELETE CASCADE,
  -- A run of the debate itself (a debate that waited through an upload has more than one), or a dig.
  own boolean NOT NULL,
  -- Its attestation secret was already gone when it was marked: a damaged run, erased all the same.
  proof_missing boolean NOT NULL DEFAULT false,
  found_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS debate_deletion_member_request ON debate_deletion.member (request_run_id);
SELECT core.install_truncate_guard('debate_deletion.member');

CREATE TABLE IF NOT EXISTS debate_deletion.question_request (
  saved_question_id uuid PRIMARY KEY REFERENCES identity.saved_question(saved_question_id) ON DELETE CASCADE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  asked_at timestamptz NOT NULL,
  goes_at timestamptz NOT NULL,
  tries integer NOT NULL DEFAULT 0 CONSTRAINT debate_deletion_question_tries_check CHECK (tries >= 0),
  CONSTRAINT debate_deletion_question_order_check CHECK (goes_at >= asked_at)
);
CREATE INDEX IF NOT EXISTS debate_deletion_question_due ON debate_deletion.question_request (goes_at, saved_question_id);
CREATE INDEX IF NOT EXISTS debate_deletion_question_owner ON debate_deletion.question_request (owner_ref);
SELECT core.install_truncate_guard('debate_deletion.question_request');

-- 2. Is this run leaving -----------------------------------------------------------------------------------------------------------------
-- True for every run a request names, from the press on, for every run its person's Delete has marked, and for every run that is erased,
-- whoever erased it, for good: when the request's own note is taken away, the erasure's records answer. True as well for a run made from one of them that no pass has found
-- yet: a dig whose place under its debate was written a moment after the press, or a waiting run's new row; not when the debate turned out
-- to be public, for then only what was already marked of it goes. A signed-in page may link any two of its own debates (0131), so a link
-- counts only for a run that carries a dig's own mark.
CREATE OR REPLACE FUNCTION debate_deletion.is_leaving(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p_run_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM identity.private_erasure_audit_binding AS marked WHERE marked.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM (
        SELECT binding.carry_on_parent_run_id AS run_id FROM identity.run_execution_binding AS binding WHERE binding.run_id = p_run_id
        UNION ALL SELECT binding.readmitted_from_run_id FROM identity.run_execution_binding AS binding WHERE binding.run_id = p_run_id
        UNION ALL SELECT edge.run_id FROM (
          SELECT link.parent_run_id AS run_id FROM identity.dig_link AS link WHERE link.child_run_id = p_run_id
          UNION ALL SELECT place.parent_run_id FROM identity.investigation_member AS place WHERE place.run_id = p_run_id
          UNION ALL SELECT picks.parent_run_id FROM identity.dig_pick_set AS picks WHERE picks.run_id = p_run_id
          UNION ALL SELECT turn.parent_run_id FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id
        ) AS edge WHERE EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id = p_run_id)
      ) AS parent
      JOIN debate_deletion.member AS above ON above.run_id = parent.run_id
      JOIN debate_deletion.request AS request ON request.run_id = above.request_run_id AND request.last_code IS DISTINCT FROM 'WENT_PUBLIC'))
$$;

-- 3. What goes with a debate ---------------------------------------------------------------------------------------------------------------
-- Adds to a request every run made from the ones it has, until nothing new is found. Own runs: the runs one debate has been (0123's chain,
-- both ways, of one account). Digs: 0247's five records, each kept only when it carries a dig's mark, is this account's encrypted run from
-- first to last, was never public, has no publication copy and is no public contribution, with its own re-admitted copies. A run already
-- erased is not taken again. No limit on their number: 0247's stood for one transaction over all of them. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.find_members(p_request uuid, p_owner_ref uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_found integer;
  v_all integer := 0;
BEGIN
  LOOP
    INSERT INTO debate_deletion.member (run_id, request_run_id, own)
    SELECT found.run_id, p_request, bool_or(found.own)
    FROM (
      SELECT copy.run_id, above.own FROM debate_deletion.member AS above
        JOIN identity.run_execution_binding AS binding ON binding.run_id = above.run_id
        JOIN identity.run_execution_binding AS copy ON copy.user_id = binding.user_id
          AND (copy.readmitted_from_run_id = above.run_id OR copy.run_id = binding.readmitted_from_run_id)
        WHERE above.request_run_id = p_request
      UNION ALL
      SELECT edge.run_id, false FROM (
        SELECT link.child_run_id AS run_id, link.parent_run_id FROM identity.dig_link AS link
        UNION ALL SELECT place.run_id, place.parent_run_id FROM identity.investigation_member AS place
        UNION ALL SELECT picks.run_id, picks.parent_run_id FROM identity.dig_pick_set AS picks
        UNION ALL SELECT turn.run_id, turn.parent_run_id FROM identity.path_rewrite_turn AS turn
        UNION ALL SELECT binding.run_id, binding.carry_on_parent_run_id FROM identity.run_execution_binding AS binding
      ) AS edge JOIN debate_deletion.member AS above ON above.run_id = edge.parent_run_id
      WHERE above.request_run_id = p_request
    ) AS found
    WHERE NOT EXISTS (SELECT 1 FROM debate_deletion.member AS known WHERE known.run_id = found.run_id)
      AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = found.run_id)
      AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = found.run_id AND run.content_encryption_version = 1)
      AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = found.run_id ORDER BY event.at_seq ASC LIMIT 1)
      AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = found.run_id ORDER BY event.at_seq DESC LIMIT 1)
      AND (found.own OR (EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id = found.run_id)
        AND NOT EXISTS (SELECT 1 FROM core.run_visibility_event AS event WHERE event.run_id = found.run_id AND event.state = 'PUBLISHED')
        AND NOT EXISTS (SELECT 1 FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id = found.run_id)
        AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = found.run_id)))
    GROUP BY found.run_id
    ON CONFLICT (run_id) DO NOTHING;
    GET DIAGNOSTICS v_found = ROW_COUNT;
    EXIT WHEN v_found = 0;
    v_all := v_all + v_found;
  END LOOP;
  RETURN v_all;
END
$$;

-- Closes what still waits to be worked on or is being worked on, for every run of a request: a runner that holds the job loses it at its
-- next look and nothing can take it again. The code is the one every release records for a debate its person erased while it ran, and it
-- stands for every job that ended after the press, whatever a copy that had not looked yet wrote there. A job that had already ended keeps
-- its own reason, so nothing we gave back before is taken away. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.close_work(p_request uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_closed integer;
BEGIN
  UPDATE core.work_item AS item SET state = 'FAILED', terminal_reason = 'PRIVATE_CONTENT_ERASED', claimed_by = NULL, claim_deadline = NULL,
    failed_at = CASE WHEN item.state = 'FAILED' THEN item.failed_at ELSE pg_catalog.clock_timestamp() END
  FROM debate_deletion.member AS mine JOIN debate_deletion.request AS request ON request.run_id = mine.request_run_id
  WHERE mine.request_run_id = p_request AND item.run_id = mine.run_id AND (item.state IN ('READY', 'CLAIMED')
    OR (item.state = 'FAILED' AND item.failed_at >= request.asked_at AND item.terminal_reason IS DISTINCT FROM 'PRIVATE_CONTENT_ERASED'));
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN v_closed;
END
$$;

-- Stops everything that could still make one run public: the wait for its checks (0237) ends as taken back by its person, and a publication
-- key made for a publish that has not been written yet expires now, so that publish finds no key to publish with. Asked with the run's row
-- locked, which every publish locks as well. A Make public the site keeps as a request of its own ends with the reason DELETED, through that
-- step's own function, where the database has it. A publication asked for in any other way is stopped here too. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.stop_publishing(p_run_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE identity.publish_wait AS wait SET outcome = 'CANCELLED', ended_at = pg_catalog.clock_timestamp()
  WHERE wait.run_id = p_run_id AND wait.outcome IS NULL;
  UPDATE serve.publication_key_provision_intent AS provision SET expires_at = LEAST(provision.expires_at,
    GREATEST(pg_catalog.clock_timestamp(), provision.requested_at + interval '1 microsecond'))
  WHERE provision.run_id = p_run_id AND provision.cleanup_state = 'PREPARED'
    AND NOT EXISTS (SELECT 1 FROM serve.publication_snapshot AS snapshot WHERE snapshot.publication_ref = provision.publication_ref);
  IF pg_catalog.to_regprocedure('identity.end_publish_request_internal(uuid,text,jsonb)') IS NOT NULL THEN
    EXECUTE 'SELECT identity.end_publish_request_internal($1, $2, NULL)' USING p_run_id, 'DELETED';
  END IF;
END
$$;

-- 4. Marking one run ------------------------------------------------------------------------------------------------------------------------
-- A run of the debate itself as 0123 marks one, under the request's own confirmation, sign-in and instant. A dig as 0247 does, and only
-- when a run of its debate is marked: under the very confirmation, sign-in and instant of that mark (0247 finishes a dig only beside such a
-- mark, whichever release made it), or, when the end-of-debate check deleted the debate, by 0126's own record, which that check finishes.
-- Until then a dig stays whole, so that no road can leave it half deleted.
-- MARKED (now or before), ERASED, or why not yet: AFTER_THE_DEBATE (a dig whose debate is not marked), BUSY (something still reads or writes
-- it, or a lock was not free), PUBLICATION_PENDING (a publication key of it is still being taken back), PUBLISHED, REFUSED (with nothing
-- written). It never waits for the run's content unless p_wait says so, and then at most as long as the transaction's lock_timeout. No
-- login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.mark_run(p_run_id uuid, p_wait boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_lease bigint := pg_catalog.hashtextextended('debateai:run-content-lease:v1:' || p_run_id::text, 0);
  v_asked record;
  v_under record;
  v_check record;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_refs uuid[];
  v_ref uuid[];
  v_attempt integer := 0;
BEGIN
  SELECT request.run_id, request.owner_ref, request.user_id, request.session_id, request.grant_id, request.asked_at, mine.own INTO v_asked
  FROM debate_deletion.member AS mine JOIN debate_deletion.request AS request ON request.run_id = mine.request_run_id WHERE mine.run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'REFUSED'; END IF;
  IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id) THEN RETURN 'ERASED'; END IF;
  IF EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = p_run_id) THEN RETURN 'MARKED'; END IF;
  IF p_wait THEN PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  ELSE PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE NOWAIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id) THEN RETURN 'REFUSED'; END IF;
  -- Read again under the run's row lock, which every marking and every publish takes.
  IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id) THEN RETURN 'ERASED'; END IF;
  IF EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = p_run_id) THEN RETURN 'MARKED'; END IF;
  IF (SELECT event.state FROM core.run_visibility_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1) = 'PUBLISHED' THEN
    RETURN 'PUBLISHED';
  END IF;
  PERFORM debate_deletion.stop_publishing(p_run_id);
  -- Whose mark it goes under: the request's own, or, for a dig, its debate's.
  SELECT v_asked.user_id AS user_id, v_asked.session_id AS session_id, v_asked.grant_id AS grant_id, v_asked.asked_at AS created_at INTO v_under;
  IF NOT v_asked.own THEN
    SELECT binding.user_id, binding.session_id, binding.grant_id, binding.created_at INTO v_under
    FROM debate_deletion.member AS debate JOIN identity.private_erasure_audit_binding AS binding ON binding.run_id = debate.run_id
      JOIN identity.step_up_grant AS step_grant ON step_grant.step_up_grant_id = binding.grant_id AND step_grant.action = 'DELETE_PRIVATE_DEBATE'
        AND step_grant.consumed_at IS NOT NULL
    WHERE debate.request_run_id = v_asked.run_id AND debate.own AND binding.user_id = v_asked.user_id ORDER BY binding.created_at, binding.run_id LIMIT 1;
    IF NOT FOUND THEN
      SELECT bound.owner_ref, bound.reason INTO v_check
      FROM debate_deletion.member AS debate JOIN identity.synthesis_check_erasure_binding AS bound ON bound.run_id = debate.run_id
      WHERE debate.request_run_id = v_asked.run_id AND debate.own AND bound.owner_ref = v_asked.owner_ref ORDER BY bound.created_at, bound.run_id LIMIT 1;
      IF NOT FOUND THEN RETURN 'AFTER_THE_DEBATE'; END IF;
    END IF;
  END IF;
  IF p_wait THEN PERFORM pg_catalog.pg_advisory_xact_lock(v_lease);
  ELSIF NOT pg_catalog.pg_try_advisory_xact_lock(v_lease) THEN RETURN 'BUSY'; END IF;
  IF EXISTS (SELECT 1 FROM serve.publication_key_provision_intent AS provision WHERE provision.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM serve.publication_snapshot AS snapshot
      LEFT JOIN serve.publication_key_cleanup_intent AS cleanup ON cleanup.publication_ref = snapshot.publication_ref AND cleanup.completed_at IS NOT NULL
      WHERE snapshot.run_id = p_run_id AND cleanup.publication_ref IS NULL) THEN
    RETURN 'PUBLICATION_PENDING';
  END IF;
  SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref), ARRAY[]::uuid[]) INTO v_refs
  FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id = p_run_id;
  LOOP
    v_attempt := v_attempt + 1;
    IF v_attempt > 8 THEN RETURN 'REFUSED'; END IF;
    v_ref := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
    BEGIN
      IF v_under.grant_id IS NULL THEN
        INSERT INTO core.publication_ref_tombstone (ref, ref_kind, created_at) VALUES
          (v_ref[1], 'synthesis_check_erasure_request', v_now), (v_ref[2], 'synthesis_check_erasure_audit_id', v_now),
          (v_ref[3], 'synthesis_check_erasure_audit_actor', v_now), (v_ref[4], 'synthesis_check_erasure_audit_target', v_now);
        INSERT INTO identity.synthesis_check_erasure_binding (request_ref, run_id, owner_ref, audit_id, audit_actor_ref, audit_target_ref, created_at, reason)
        VALUES (v_ref[1], p_run_id, v_check.owner_ref, v_ref[2], v_ref[3], v_ref[4], v_now, v_check.reason);
        INSERT INTO serve.private_run_key_cleanup_intent (request_ref, user_id, run_id, requested_at, cleanup_publication_refs)
        VALUES (v_ref[1], v_asked.user_id, p_run_id, v_now, v_refs);
      ELSE
        INSERT INTO core.publication_ref_tombstone (ref, ref_kind, created_at) VALUES
          (v_ref[1], 'private_erasure_request', v_under.created_at), (v_ref[2], 'private_erasure_audit_id', v_under.created_at),
          (v_ref[3], 'private_erasure_audit_actor', v_under.created_at), (v_ref[4], 'private_erasure_audit_target', v_under.created_at);
        INSERT INTO identity.private_erasure_audit_binding (request_ref, user_id, session_id, run_id, grant_id, audit_id, audit_actor_ref,
          audit_target_ref, created_at)
        VALUES (v_ref[1], v_under.user_id, v_under.session_id, p_run_id, v_under.grant_id, v_ref[2], v_ref[3], v_ref[4], v_under.created_at);
        INSERT INTO serve.private_run_key_cleanup_intent (request_ref, user_id, run_id, requested_at, cleanup_publication_refs)
        VALUES (v_ref[1], v_under.user_id, p_run_id, v_under.created_at, v_refs);
      END IF;
      EXIT;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END LOOP;
  DELETE FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = p_run_id;
  IF NOT FOUND THEN UPDATE debate_deletion.member AS mine SET proof_missing = true WHERE mine.run_id = p_run_id; END IF;
  RETURN 'MARKED';
EXCEPTION WHEN lock_not_available OR deadlock_detected OR serialization_failure THEN RETURN 'BUSY';
END
$$;

-- 5. The press --------------------------------------------------------------------------------------------------------------------------------
-- Writes the request and everything that goes with it. A request that ended because the debate was public starts again; any other that is
-- there already makes this end as a unique violation. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.write_down(p_run_id uuid, p_chain uuid[], p_owner_ref uuid, p_user_id uuid, p_session_id uuid,
  p_grant uuid, p_now timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO debate_deletion.request AS request (run_id, owner_ref, user_id, session_id, grant_id, asked_at, next_try_at)
  VALUES (p_run_id, p_owner_ref, p_user_id, p_session_id, p_grant, p_now, p_now)
  ON CONFLICT (run_id) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, grant_id = excluded.grant_id,
    asked_at = excluded.asked_at, next_try_at = excluded.next_try_at, tries = 0, last_code = NULL, marked_at = NULL, finished_at = NULL, closed_at = NULL
  WHERE request.last_code = 'WENT_PUBLIC' AND request.owner_ref = excluded.owner_ref;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='unique_violation', MESSAGE='DEBATE_DELETION_ASKED_BEFORE'; END IF;
  INSERT INTO debate_deletion.member (run_id, request_run_id, own)
  SELECT chain.run_id, p_run_id, true FROM unnest(p_chain) AS chain(run_id)
  WHERE p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = chain.run_id ORDER BY event.at_seq ASC LIMIT 1)
    AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = chain.run_id ORDER BY event.at_seq DESC LIMIT 1)
  ON CONFLICT (run_id) DO NOTHING;
  PERFORM debate_deletion.find_members(p_run_id, p_owner_ref);
END
$$;

-- The press of a debate one of whose locks somebody holds: a start being decided, an open write, a publish. The same questions, read
-- without those locks, and the request is kept with nothing else done: the passes close the work, stop a publish and mark the runs, each
-- when its lock is free. It still takes the locks of 0248's rule, so that a dig being joined is never taken for a debate of its own.
-- A publish that commits meanwhile has won: the first pass finds the debate public and leaves it whole. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.keep_for_the_passes(p_run_id uuid, p_user_id uuid, p_owner_ref uuid, p_session_id uuid,
  p_grant_token_hash text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz;
  v_chain uuid[];
  v_grant uuid;
  v_verdict text;
  v_one uuid;
BEGIN
  BEGIN
    v_chain := core.private_erasure_run_chain(p_run_id);
  EXCEPTION WHEN OTHERS THEN v_chain := ARRAY[p_run_id];
  END;
  IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id) THEN RETURN 'ERASED'; END IF;
  IF EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = p_run_id) THEN RETURN 'LEAVING'; END IF;
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id AND run.content_encryption_version IS DISTINCT FROM 1) THEN RETURN 'LEGACY'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE (SELECT event.state FROM core.run_visibility_event AS event
    WHERE event.run_id = chain.run_id ORDER BY event.at_seq DESC LIMIT 1) = 'PUBLISHED') THEN RETURN 'PUBLISHED'; END IF;
  FOR v_one IN SELECT chain.run_id FROM unnest(v_chain) AS chain(run_id) ORDER BY chain.run_id LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:page-memory:' || v_one::text, 0));
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || v_one::text, 0));
  END LOOP;
  BEGIN
    v_verdict := erasure_dig_rule.private_erasure_dig_verdict(v_chain, p_owner_ref);
  EXCEPTION
    WHEN lock_not_available OR deadlock_detected THEN RAISE;
    WHEN OTHERS THEN RETURN 'DIG_RULE_UNREAD';
  END;
  IF v_verdict = 'NOT_DELETABLE' THEN RETURN 'DIG_NOT_DELETABLE'; END IF;
  v_now := pg_catalog.clock_timestamp();
  IF NOT EXISTS (SELECT 1 FROM identity."user" AS account JOIN identity.session AS session ON session.user_id = account.user_id
    WHERE account.user_id = p_user_id AND account.owner_ref = p_owner_ref AND account.state = 'active' AND session.session_id = p_session_id
      AND session.revoked_at IS NULL AND session.idle_expires_at > v_now
      AND LEAST(session.absolute_expires_at, session.created_at + interval '720 hours') > v_now) THEN RETURN 'NOT_FOUND'; END IF;
  UPDATE identity.step_up_grant AS step_grant SET consumed_at = v_now
  WHERE step_grant.token_hash = p_grant_token_hash AND step_grant.session_id = p_session_id AND step_grant.user_id = p_user_id
    AND step_grant.action = 'DELETE_PRIVATE_DEBATE' AND step_grant.target_run_id = ANY(v_chain) AND step_grant.target_account_id IS NULL
    AND step_grant.consumed_at IS NULL AND step_grant.issued_at <= v_now AND step_grant.expires_at > v_now
  RETURNING step_grant.step_up_grant_id INTO v_grant;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  PERFORM debate_deletion.write_down(p_run_id, v_chain, p_owner_ref, p_user_id, p_session_id, v_grant, v_now);
  RETURN 'KEPT';
EXCEPTION
  -- Two presses at once: the other one is kept, and this one's confirmation is not used.
  WHEN unique_violation THEN RETURN 'LEAVING';
  WHEN lock_not_available OR deadlock_detected OR serialization_failure THEN RETURN 'BUSY';
END
$$;

-- {outcome}: KEPT (now; the confirmation is used), LEAVING (it was asked before, from any device: nothing is used), ERASED (it is gone
-- already), PUBLISHED, DIG_NOT_DELETABLE and DIG_RULE_UNREAD (0248's rule), LEGACY (a debate from before encryption), BUSY (the rows of the
-- account itself were not free: nothing is kept or used, and the API asks again by itself), NOT_FOUND (not this person's, or no good
-- confirmation).
--
-- Everything is one transaction, so of a Delete and any of these exactly one wins:
--   a waiting debate's start   both take the person's own lock (packages/budget withSpendDecisionLock; a cancel too) first; the press marks
--                              a waiting run before it commits, so the start that waited finds it gone from the line, and a press that
--                              waited finds a started debate and stops it.
--   a publish                  both lock the debate's row; after the press the publish has no key, no wait and a leaving debate.
--   a Continue                 both lock the debate's rows; a job Continue opened before the press is closed here, and after the press
--                              nothing here can be continued: its code is the person's own act, and the debate is marked.
-- Nothing is waited for longer than p_lock_ms. When one of those locks does not come in time the press is kept all the same
-- (keep_for_the_passes): what needed the lock is done by the first pass that gets it, and whoever works on the debate meanwhile, starts it
-- or would publish it asks is_leaving first.
CREATE OR REPLACE FUNCTION debate_deletion.press(p_run_id uuid, p_user_id uuid, p_owner_ref uuid, p_session_id uuid, p_grant_token_hash text,
  p_lock_ms integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz;
  v_chain uuid[];
  v_grant uuid;
  v_verdict text;
  v_account record;
  v_member record;
BEGIN
  IF p_run_id IS NULL OR p_user_id IS NULL OR p_owner_ref IS NULL OR p_session_id IS NULL OR p_grant_token_hash IS NULL
    OR p_lock_ms IS NULL OR p_lock_ms NOT BETWEEN 100 AND 30000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_DELETION_INVALID';
  END IF;
  -- Whose it is comes first and reads the same for a debate of somebody else's and one that never was.
  IF NOT EXISTS (SELECT 1 FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id)
    OR p_owner_ref IS DISTINCT FROM (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq ASC LIMIT 1)
    OR p_owner_ref IS DISTINCT FROM (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
    OR NOT EXISTS (SELECT 1 FROM identity."user" AS account JOIN identity.session AS session ON session.user_id = account.user_id
      WHERE account.user_id = p_user_id AND account.owner_ref = p_owner_ref AND account.state = 'active' AND session.session_id = p_session_id
        AND session.revoked_at IS NULL AND session.idle_expires_at > pg_catalog.clock_timestamp()
        AND LEAST(session.absolute_expires_at, session.created_at + interval '720 hours') > pg_catalog.clock_timestamp()) THEN
    RETURN 'NOT_FOUND';
  END IF;
  IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id) THEN RETURN 'ERASED'; END IF;
  IF EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = p_run_id) THEN RETURN 'LEAVING'; END IF;
  BEGIN
    v_chain := core.private_erasure_run_chain(p_run_id);
  EXCEPTION WHEN OTHERS THEN v_chain := ARRAY[p_run_id];
  END;
  v_now := pg_catalog.clock_timestamp();
  IF NOT EXISTS (SELECT 1 FROM identity.step_up_grant AS step_grant
    WHERE step_grant.token_hash = p_grant_token_hash AND step_grant.session_id = p_session_id AND step_grant.user_id = p_user_id
      AND step_grant.action = 'DELETE_PRIVATE_DEBATE' AND step_grant.target_run_id = ANY(v_chain) AND step_grant.target_account_id IS NULL
      AND step_grant.consumed_at IS NULL AND step_grant.issued_at <= v_now AND step_grant.expires_at > v_now) THEN
    RETURN 'NOT_FOUND';
  END IF;
  -- Set out here: a setting made inside the block below is undone with it, and the second way in must not wait for ever.
  PERFORM pg_catalog.set_config('lock_timeout', p_lock_ms::text || 'ms', true);
  BEGIN
    -- The person's own lock first (no start decides beside this), then a publish's order: the account's subjects, the runs, the account.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debateai.cost_envelope.person:' || p_owner_ref::text, 0));
    PERFORM identity.lock_security_subjects(ARRAY[p_user_id]);
    PERFORM 1 FROM core.run AS run WHERE run.run_id = ANY(v_chain) ORDER BY run.run_id FOR UPDATE;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:account:' || p_user_id::text, 0));
    SELECT * INTO v_account FROM identity.lock_account_t9_internal(p_user_id, true);
    IF v_account.owner_ref IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_FOUND'; END IF;
    -- A run made again while this waited (0123) belongs to the debate too.
    BEGIN
      v_chain := core.private_erasure_run_chain(p_run_id);
    EXCEPTION WHEN OTHERS THEN v_chain := ARRAY[p_run_id];
    END;
    PERFORM 1 FROM core.run AS run WHERE run.run_id = ANY(v_chain) ORDER BY run.run_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id) THEN RETURN 'ERASED'; END IF;
    IF EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = p_run_id) THEN RETURN 'LEAVING'; END IF;
    IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id AND run.content_encryption_version IS DISTINCT FROM 1) THEN RETURN 'LEGACY'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE (SELECT event.state FROM core.run_visibility_event AS event
      WHERE event.run_id = chain.run_id ORDER BY event.at_seq DESC LIMIT 1) = 'PUBLISHED') THEN RETURN 'PUBLISHED'; END IF;
    -- 0248's rule, with its locks: a dig joined to this one meanwhile is seen, or waits until the press has committed.
    FOR v_member IN SELECT chain.run_id FROM unnest(v_chain) AS chain(run_id) ORDER BY chain.run_id LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:page-memory:' || v_member.run_id::text, 0));
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || v_member.run_id::text, 0));
    END LOOP;
    BEGIN
      v_verdict := erasure_dig_rule.private_erasure_dig_verdict(v_chain, p_owner_ref);
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN RAISE;
      WHEN OTHERS THEN RETURN 'DIG_RULE_UNREAD';
    END;
    IF v_verdict = 'NOT_DELETABLE' THEN RETURN 'DIG_NOT_DELETABLE'; END IF;
    v_now := pg_catalog.clock_timestamp();
    PERFORM 1 FROM identity.session AS session WHERE session.session_id = p_session_id AND session.user_id = p_user_id AND session.revoked_at IS NULL
      AND session.idle_expires_at > v_now AND LEAST(session.absolute_expires_at, session.created_at + interval '720 hours') > v_now FOR KEY SHARE;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    UPDATE identity.step_up_grant AS step_grant SET consumed_at = v_now
    WHERE step_grant.token_hash = p_grant_token_hash AND step_grant.session_id = p_session_id AND step_grant.user_id = p_user_id
      AND step_grant.action = 'DELETE_PRIVATE_DEBATE' AND step_grant.target_run_id = ANY(v_chain) AND step_grant.target_account_id IS NULL
      AND step_grant.consumed_at IS NULL AND step_grant.issued_at <= v_now AND step_grant.expires_at > v_now
    RETURNING step_grant.step_up_grant_id INTO v_grant;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM debate_deletion.write_down(p_run_id, v_chain, p_owner_ref, p_user_id, p_session_id, v_grant, v_now);
    PERFORM debate_deletion.stop_publishing(mine.run_id) FROM debate_deletion.member AS mine WHERE mine.request_run_id = p_run_id;
    PERFORM debate_deletion.close_work(p_run_id);
    -- What is free is marked here and now, a run that still waits in line with a short wait for it: once it is marked no release starts it.
    -- A run that cannot be marked now, whatever the reason, is the passes' and never stands in the way of the press.
    FOR v_member IN SELECT mine.run_id, EXISTS (SELECT 1 FROM core.run_waiting_v AS line WHERE line.run_id = mine.run_id) AS waits
      FROM debate_deletion.member AS mine WHERE mine.request_run_id = p_run_id ORDER BY mine.own DESC, mine.run_id LOOP
      BEGIN
        PERFORM debate_deletion.mark_run(v_member.run_id, v_member.waits);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END LOOP;
    PERFORM debate_deletion.settle(p_run_id);
  EXCEPTION WHEN lock_not_available OR deadlock_detected OR serialization_failure THEN
    RETURN debate_deletion.keep_for_the_passes(p_run_id, p_user_id, p_owner_ref, p_session_id, p_grant_token_hash);
  END;
  RETURN 'KEPT';
END
$$;

-- 6. The passes ------------------------------------------------------------------------------------------------------------------------------
-- How far a request is, written on it. The next pass: every two seconds for the first minute, then twice as long each time, at most five
-- minutes, for as long as it takes. It is not finished while a dig of it is still being made. A finished request is looked at once more ten
-- minutes later, for a dig whose place under the debate was written late. No login may call it.
CREATE OR REPLACE FUNCTION debate_deletion.settle(p_request uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_unmarked integer;
  v_unerased integer;
  v_over boolean;
BEGIN
  SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = mine.run_id)
      AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id)),
    count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id))
  INTO v_unmarked, v_unerased FROM debate_deletion.member AS mine WHERE mine.request_run_id = p_request;
  v_over := v_unerased = 0 AND NOT EXISTS (SELECT 1 FROM debate_deletion.request AS request WHERE request.run_id = p_request AND request.last_code = 'DIG_BEING_MADE');
  UPDATE debate_deletion.request AS request SET
    marked_at = CASE WHEN v_unmarked = 0 THEN COALESCE(request.marked_at, v_now) ELSE request.marked_at END,
    finished_at = CASE WHEN v_over THEN COALESCE(request.finished_at, v_now) ELSE request.finished_at END,
    last_code = CASE WHEN v_over THEN NULL ELSE request.last_code END,
    next_try_at = CASE
      WHEN v_over THEN v_now + interval '10 minutes'
      WHEN v_now < request.asked_at + interval '1 minute' THEN v_now + interval '2 seconds'
      ELSE v_now + LEAST(pg_catalog.make_interval(secs => 5 * (2 ^ LEAST(GREATEST(request.tries - 30, 0), 6))), interval '5 minutes') END,
    closed_at = CASE WHEN v_over AND request.finished_at < v_now - interval '9 minutes' THEN v_now ELSE NULL END
  WHERE request.run_id = p_request AND request.closed_at IS NULL;
END
$$;

-- One pass over one request, by one server at a time: {state, marked: [the marked runs' request references, the debate's own first], code}.
-- state: MARKING (some run is still in use), MARKED (nobody can read any of it, keys are still to be destroyed), DONE, WENT_PUBLIC (the
-- debate was public when its turn came: nothing of it that was still whole is deleted or leaving any more), HELD (another server has it), GONE.
-- The caller destroys the keys of what is marked and calls again. A dig marked by the end-of-debate check's record is that check's to finish.
CREATE OR REPLACE FUNCTION debate_deletion.advance(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_request debate_deletion.request%ROWTYPE;
  v_member record;
  v_said text;
  v_code text;
BEGIN
  SELECT * INTO v_request FROM debate_deletion.request AS request WHERE request.run_id = p_request FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('state', CASE WHEN EXISTS (SELECT 1 FROM debate_deletion.request AS request WHERE request.run_id = p_request)
      THEN 'HELD' ELSE 'GONE' END, 'marked', '[]'::jsonb, 'code', NULL);
  END IF;
  IF v_request.closed_at IS NULL THEN
    PERFORM debate_deletion.find_members(p_request, v_request.owner_ref);
    PERFORM pg_catalog.set_config('lock_timeout', '1000ms', true);
    BEGIN
      PERFORM debate_deletion.close_work(p_request);
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN v_code := 'BUSY';
    END;
    FOR v_member IN SELECT mine.run_id, mine.own FROM debate_deletion.member AS mine WHERE mine.request_run_id = p_request
      AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id)
      AND NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = mine.run_id)
      ORDER BY mine.own DESC, mine.run_id LOOP
      BEGIN
        v_said := debate_deletion.mark_run(v_member.run_id, false);
      EXCEPTION WHEN OTHERS THEN v_said := CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE 'SQLSTATE_' || SQLSTATE END;
      END;
      IF v_said = 'PUBLISHED' AND v_member.own THEN
        -- A run whose mark or erasure is written keeps its row: nothing brings it back.
        DELETE FROM debate_deletion.member AS mine WHERE mine.request_run_id = p_request
          AND NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = mine.run_id)
          AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id);
        UPDATE debate_deletion.request AS request SET last_code = 'WENT_PUBLIC', closed_at = pg_catalog.clock_timestamp() WHERE request.run_id = p_request;
        RETURN pg_catalog.jsonb_build_object('state', 'WENT_PUBLIC', 'marked', '[]'::jsonb, 'code', 'WENT_PUBLIC');
      END IF;
      -- A dig that only waits for its debate says nothing the debate's own reason does not say better.
      IF v_said NOT IN ('MARKED', 'ERASED') AND (v_code IS NULL OR v_said <> 'AFTER_THE_DEBATE') THEN v_code := v_said; END IF;
    END LOOP;
    -- A carry-on dig whose run is still being made appears a moment later: the request is not done before it.
    IF v_code IS NULL AND EXISTS (SELECT 1 FROM identity.run_execution_binding AS binding
      JOIN debate_deletion.member AS above ON above.run_id = binding.carry_on_parent_run_id AND above.request_run_id = p_request
      JOIN core.run_key_provision_intent AS provision ON provision.run_id = binding.run_id
      WHERE NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = binding.run_id)) THEN v_code := 'DIG_BEING_MADE'; END IF;
    UPDATE debate_deletion.request AS request SET tries = request.tries + 1, last_code = v_code WHERE request.run_id = p_request;
    PERFORM debate_deletion.settle(p_request);
    SELECT * INTO v_request FROM debate_deletion.request AS request WHERE request.run_id = p_request;
  END IF;
  RETURN pg_catalog.jsonb_build_object(
    'state', debate_deletion.state_of(v_request.marked_at, v_request.finished_at, v_request.last_code),
    'marked', COALESCE((SELECT pg_catalog.jsonb_agg(intent.request_ref ORDER BY mine.own DESC, mine.run_id)
      FROM debate_deletion.member AS mine JOIN serve.private_run_key_cleanup_intent AS intent ON intent.run_id = mine.run_id
      JOIN identity.private_erasure_audit_binding AS binding ON binding.request_ref = intent.request_ref
      WHERE mine.request_run_id = p_request), '[]'::jsonb),
    'code', v_request.last_code);
END
$$;

CREATE OR REPLACE FUNCTION debate_deletion.state_of(p_marked_at timestamptz, p_finished_at timestamptz, p_code text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_code = 'WENT_PUBLIC' THEN 'WENT_PUBLIC' WHEN p_finished_at IS NOT NULL THEN 'DONE' WHEN p_marked_at IS NOT NULL THEN 'MARKED' ELSE 'MARKING' END
$$;

-- The requests whose next pass may start, the longest due first, at most p_limit (1 to 100).
CREATE OR REPLACE FUNCTION debate_deletion.due(p_limit integer) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_DELETION_LIMIT_INVALID'; END IF;
  RETURN QUERY SELECT request.run_id FROM debate_deletion.request AS request
    WHERE request.closed_at IS NULL AND request.next_try_at <= pg_catalog.clock_timestamp() ORDER BY request.next_try_at, request.run_id LIMIT p_limit;
END
$$;

-- For the alarm: how many deletions are not finished p_after seconds after they were asked. A count, no id.
CREATE OR REPLACE FUNCTION debate_deletion.overdue(p_after integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT count(*)::integer FROM debate_deletion.request AS request
  WHERE request.closed_at IS NULL AND request.finished_at IS NULL AND request.asked_at < pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => p_after)
$$;

-- The note of a deletion goes 30 days after the deletion was finished, with the runs it names; one that ended because the debate was public goes
-- 30 days after that. A request that still has a run to erase keeps its note, however old. At most p_limit (1 to 1000) at a time; how many went.
CREATE OR REPLACE FUNCTION debate_deletion.retire(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_gone integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_DELETION_LIMIT_INVALID'; END IF;
  DELETE FROM debate_deletion.request AS request WHERE request.run_id IN (SELECT old.run_id FROM debate_deletion.request AS old
    WHERE old.closed_at IS NOT NULL AND COALESCE(old.finished_at, old.closed_at) < pg_catalog.clock_timestamp() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.request_run_id = old.run_id
        AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id))
    ORDER BY old.closed_at, old.run_id LIMIT p_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  RETURN v_gone;
END
$$;

-- 7. What the person and their pages read -----------------------------------------------------------------------------------------------------
-- {state, asked_at}, or null: no such deletion of this account's. A deletion the release before began has no request: it reads by its own
-- records. So does a dig that was already marked when its debate turned out to be public. The account is the request's own (0171).
CREATE OR REPLACE FUNCTION debate_deletion.read_own(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_answer jsonb;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN RETURN NULL; END IF;
  SELECT pg_catalog.jsonb_build_object('state', debate_deletion.state_of(request.marked_at, request.finished_at, request.last_code), 'asked_at', request.asked_at)
  INTO v_answer FROM debate_deletion.request AS request
  WHERE request.owner_ref = p_owner_ref AND (request.run_id = p_run_id
    OR request.run_id = (SELECT mine.request_run_id FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id))
  ORDER BY request.run_id = p_run_id DESC LIMIT 1;
  IF v_answer->>'state' = 'WENT_PUBLIC' AND EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = p_run_id) THEN
    RETURN pg_catalog.jsonb_set(v_answer, '{state}', pg_catalog.to_jsonb(CASE WHEN EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased
      WHERE erased.run_id = p_run_id) THEN 'DONE' ELSE 'MARKED' END::text));
  END IF;
  IF v_answer IS NOT NULL THEN RETURN v_answer; END IF;
  IF p_owner_ref IS DISTINCT FROM (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1) THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object('state', CASE WHEN EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = p_run_id)
      THEN 'DONE' ELSE 'MARKED' END, 'asked_at', min(binding.created_at))
    FROM identity.private_erasure_audit_binding AS binding WHERE binding.run_id = p_run_id HAVING count(*) > 0);
END
$$;

-- The runs of an account that are leaving or gone by its own requests, so its list leaves them out from the press on.
CREATE OR REPLACE FUNCTION debate_deletion.leaving_of(p_owner_ref uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(array_agg(mine.run_id), ARRAY[]::uuid[]) FROM debate_deletion.request AS request
    JOIN debate_deletion.member AS mine ON mine.request_run_id = request.run_id
  WHERE request.owner_ref = p_owner_ref AND identity.request_owner_matches(p_owner_ref)
$$;

-- Asked in the publishing transaction itself, before it: takes the account's subjects and the debate's row, in every publish's own order,
-- and holds them until that transaction ends, so a Delete pressed meanwhile waits and then finds the debate public, and a publish that
-- waited for a Delete is told no.
CREATE OR REPLACE FUNCTION debate_deletion.publish_may_go_on(p_run_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT account.user_id INTO v_user_id FROM identity."user" AS account
  WHERE account.owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1);
  IF v_user_id IS NOT NULL THEN PERFORM identity.lock_security_subjects(ARRAY[v_user_id]); END IF;
  PERFORM 1 FROM core.run AS run WHERE run.run_id = p_run_id FOR UPDATE;
  RETURN NOT debate_deletion.is_leaving(p_run_id);
END
$$;

-- Beside 0276's marks, of the same shape: an account gets a row only when it has asked for a deletion, and the mark is another one when a
-- deletion is asked for, when nobody can read the debate any more, when it is done, and when the Delete of a kept question is pressed or
-- taken back.
CREATE OR REPLACE FUNCTION debate_deletion.live_list_marks(p_owner_refs uuid[]) RETURNS TABLE(owner_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT told.owner_ref, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(told.said, ';' ORDER BY told.said), 'UTF8')), 'hex')
  FROM (
    SELECT request.owner_ref, request.run_id::text || debate_deletion.state_of(request.marked_at, request.finished_at, request.last_code) AS said
    FROM debate_deletion.request AS request WHERE request.owner_ref = ANY(p_owner_refs)
    UNION ALL SELECT asked.owner_ref, asked.saved_question_id::text || 'QUESTION' FROM debate_deletion.question_request AS asked WHERE asked.owner_ref = ANY(p_owner_refs)
  ) AS told GROUP BY told.owner_ref
$$;
CREATE OR REPLACE FUNCTION debate_deletion.live_debate_marks(p_owner_refs uuid[], p_run_ids uuid[]) RETURNS TABLE(owner_ref uuid, run_id uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT asked.owner_ref, asked.run_id, debate_deletion.state_of(request.marked_at, request.finished_at, request.last_code)
  FROM (SELECT DISTINCT one.owner_ref, one.run_id FROM ROWS FROM (pg_catalog.unnest(p_owner_refs), pg_catalog.unnest(p_run_ids)) AS one(owner_ref, run_id)) AS asked
  JOIN debate_deletion.request AS request ON request.owner_ref = asked.owner_ref AND request.run_id = COALESCE(
    (SELECT mine.request_run_id FROM debate_deletion.member AS mine WHERE mine.run_id = asked.run_id), asked.run_id)
$$;

-- 8. A question kept for later ------------------------------------------------------------------------------------------------------------------
-- Its Delete is kept at the press and carried out a few seconds later, whether or not the page is still open. ASKED (also when it was asked
-- before: the first press's moment stays), or GONE.
CREATE OR REPLACE FUNCTION debate_deletion.ask_question(p_owner_ref uuid, p_saved_question_id uuid, p_after_ms integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_after_ms IS NULL OR p_after_ms NOT BETWEEN 0 AND 60000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_DELETION_INVALID'; END IF;
  IF p_owner_ref IS NULL OR p_saved_question_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN RETURN 'GONE'; END IF;
  PERFORM 1 FROM identity.saved_question AS question WHERE question.saved_question_id = p_saved_question_id AND question.owner_ref = p_owner_ref FOR KEY SHARE;
  IF NOT FOUND THEN RETURN 'GONE'; END IF;
  INSERT INTO debate_deletion.question_request (saved_question_id, owner_ref, asked_at, goes_at)
  VALUES (p_saved_question_id, p_owner_ref, v_now, v_now + pg_catalog.make_interval(secs => p_after_ms / 1000.0))
  ON CONFLICT (saved_question_id) DO NOTHING;
  RETURN 'ASKED';
END
$$;
-- Undo. KEPT: the question stays (also when no Delete was asked). GONE: it is no longer there.
CREATE OR REPLACE FUNCTION debate_deletion.keep_question(p_owner_ref uuid, p_saved_question_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_saved_question_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref) THEN RETURN 'GONE'; END IF;
  DELETE FROM debate_deletion.question_request AS asked WHERE asked.saved_question_id = p_saved_question_id AND asked.owner_ref = p_owner_ref AND asked.tries = 0;
  RETURN CASE WHEN EXISTS (SELECT 1 FROM identity.saved_question AS question WHERE question.saved_question_id = p_saved_question_id AND question.owner_ref = p_owner_ref)
    AND NOT EXISTS (SELECT 1 FROM debate_deletion.question_request AS asked WHERE asked.saved_question_id = p_saved_question_id) THEN 'KEPT' ELSE 'GONE' END;
END
$$;
-- The account's questions whose Delete was pressed: its list leaves them out.
CREATE OR REPLACE FUNCTION debate_deletion.leaving_questions(p_owner_ref uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(array_agg(asked.saved_question_id), ARRAY[]::uuid[]) FROM debate_deletion.question_request AS asked
  WHERE asked.owner_ref = p_owner_ref AND identity.request_owner_matches(p_owner_ref)
$$;
-- For the API's own pass: the questions whose moment has come, each counted as taken and pushed back, so that one that cannot be removed now
-- is tried again later and Undo no longer takes it back. Only active accounts': a question goes with its key, which takes the account's person.
CREATE OR REPLACE FUNCTION debate_deletion.take_questions(p_limit integer) RETURNS TABLE(saved_question_id uuid, owner_ref uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DEBATE_DELETION_LIMIT_INVALID'; END IF;
  RETURN QUERY UPDATE debate_deletion.question_request AS asked SET tries = asked.tries + 1,
      goes_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => 10 * (2 ^ LEAST(asked.tries, 5)))
    WHERE asked.saved_question_id IN (SELECT ready.saved_question_id FROM debate_deletion.question_request AS ready
      JOIN identity."user" AS account ON account.owner_ref = ready.owner_ref AND account.state = 'active'
      WHERE ready.goes_at <= pg_catalog.clock_timestamp() ORDER BY ready.goes_at, ready.saved_question_id LIMIT p_limit FOR UPDATE OF ready SKIP LOCKED)
    RETURNING asked.saved_question_id, asked.owner_ref;
END
$$;

-- 9. The person's data export (the export worker, behind 0128's lease gate) -----------------------------------------------------------------
-- The leased export's account (0128's gate refuses a wrong worker or lease): each Delete it asked for, oldest first, and an empty list when
-- there is none. The ones whose note is gone, or that were asked for before there were notes, come from the erasure's own record, one for each
-- confirmation, under the debate it was given for. Which debate, when it was asked, how far it got and when it was finished; never the session,
-- the confirmation, the tries or a code.
CREATE OR REPLACE FUNCTION debate_deletion.read_data_export(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', asked.run_id, 'asked_at', asked.asked_at,
      'state', asked.state, 'finished_at', asked.finished_at) ORDER BY asked.asked_at, asked.run_id)
    FROM (
      SELECT request.run_id, request.asked_at, debate_deletion.state_of(request.marked_at, request.finished_at, request.last_code) AS state, request.finished_at
      FROM debate_deletion.request AS request JOIN identity."user" AS account ON account.owner_ref = request.owner_ref
      WHERE account.user_id = v_user
      UNION ALL
      SELECT step_grant.target_run_id, min(binding.created_at), CASE WHEN bool_and(binding.consumed_at IS NOT NULL) THEN 'DONE' ELSE 'MARKED' END,
        CASE WHEN bool_and(binding.consumed_at IS NOT NULL) THEN max(binding.consumed_at) END
      FROM identity.private_erasure_audit_binding AS binding JOIN identity.step_up_grant AS step_grant ON step_grant.step_up_grant_id = binding.grant_id
      WHERE binding.user_id = v_user
        AND NOT EXISTS (SELECT 1 FROM debate_deletion.member AS mine WHERE mine.run_id = binding.run_id)
        AND NOT EXISTS (SELECT 1 FROM debate_deletion.request AS noted WHERE noted.grant_id = binding.grant_id)
      GROUP BY binding.grant_id, step_grant.target_run_id
    ) AS asked), '[]'::jsonb);
END
$$;

-- 10. Grants 
-- Everything keeps the migration's owner, as 0247's does. The tables are nobody's to touch. The press and the passes are the erasure login's,
-- as every deletion of a debate; what a person's own request reads is the request login's, checked against the request's own account; the
-- marks, the alarm's count and the pass over kept questions are read across accounts, so only the cross-account marker's; whether a run is
-- leaving is asked by the API and the runner before they work on it.
REVOKE ALL ON debate_deletion.request, debate_deletion.member, debate_deletion.question_request
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA debate_deletion
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.press(uuid,uuid,uuid,uuid,text,integer) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.advance(uuid) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.due(integer) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.is_leaving(uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.publish_may_go_on(uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.read_own(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.leaving_of(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.ask_question(uuid,uuid,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.keep_question(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.leaving_questions(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION debate_deletion.overdue(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.retire(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.take_questions(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.live_list_marks(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.live_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION debate_deletion.read_data_export(uuid,uuid) TO debateai_data_export_worker;

-- 11. What this step promises, checked when it applies: definers with a pinned path, kept by the migration's owner; the tables are nobody's,
-- and each function only the login's named above.
DO $debate_deletion_contract$
DECLARE
  v_owner oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname = current_user);
  v_role text;
  v_item record;
  v_table text;
  v_roles text[] := ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'];
BEGIN
  -- What its functions read, write and call on earlier objects, as their owner: a step that could not would refuse every Delete later.
  FOREACH v_table IN ARRAY ARRAY['identity.publish_wait', 'identity.step_up_grant', 'identity.private_erasure_audit_binding', 'identity.synthesis_check_erasure_binding',
    'core.run', 'core.work_item', 'serve.private_run_key_cleanup_intent', 'serve.publication_key_provision_intent', 'identity.saved_question'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_table, 'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='DEBATE_DELETION_OWNER_UNABLE ' || v_table;
    END IF;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['identity.publish_wait', 'identity.step_up_grant', 'core.work_item', 'serve.publication_key_provision_intent'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_table, 'UPDATE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='DEBATE_DELETION_OWNER_UNABLE ' || v_table;
    END IF;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['core.publication_ref_tombstone', 'identity.private_erasure_audit_binding', 'identity.synthesis_check_erasure_binding',
    'serve.private_run_key_cleanup_intent'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_table, 'INSERT') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='DEBATE_DELETION_OWNER_UNABLE ' || v_table;
    END IF;
  END LOOP;
  IF pg_catalog.to_regprocedure('identity.end_publish_request_internal(uuid,text,jsonb)') IS NOT NULL
    AND NOT pg_catalog.has_function_privilege(v_owner, 'identity.end_publish_request_internal(uuid,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='DEBATE_DELETION_OWNER_UNABLE identity.end_publish_request_internal(uuid,text,jsonb)';
  END IF;
  FOREACH v_table IN ARRAY ARRAY['debate_deletion.request', 'debate_deletion.member', 'debate_deletion.question_request'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DEBATE_DELETION_0295_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY v_roles[2:] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DEBATE_DELETION_0295_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  FOR v_item IN SELECT * FROM (VALUES
      ('press(uuid,uuid,uuid,uuid,text,integer)', 'debateai_erasure_runtime'), ('advance(uuid)', 'debateai_erasure_runtime'), ('due(integer)', 'debateai_erasure_runtime'),
      ('is_leaving(uuid)', 'debateai_runtime'), ('publish_may_go_on(uuid)', 'debateai_runtime'),
      ('read_own(uuid,uuid)', 'debateai_billing_runtime'), ('leaving_of(uuid)', 'debateai_billing_runtime'),
      ('ask_question(uuid,uuid,integer)', 'debateai_billing_runtime'), ('keep_question(uuid,uuid)', 'debateai_billing_runtime'),
      ('leaving_questions(uuid)', 'debateai_billing_runtime'),
      ('overdue(integer)', 'debateai_rls_all_accounts'), ('retire(integer)', 'debateai_rls_all_accounts'), ('take_questions(integer)', 'debateai_rls_all_accounts'),
      ('live_list_marks(uuid[])', 'debateai_rls_all_accounts'), ('live_debate_marks(uuid[],uuid[])', 'debateai_rls_all_accounts'),
      ('read_data_export(uuid,uuid)', 'debateai_data_export_worker'),
      ('find_members(uuid,uuid)', NULL), ('close_work(uuid)', NULL), ('stop_publishing(uuid)', NULL), ('mark_run(uuid,boolean)', NULL),
      ('write_down(uuid,uuid[],uuid,uuid,uuid,uuid,timestamptz)', NULL), ('keep_for_the_passes(uuid,uuid,uuid,uuid,text)', NULL),
      ('settle(uuid)', NULL), ('state_of(timestamptz,timestamptz,text)', NULL)) AS promised (name, caller) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure('debate_deletion.' || v_item.name)
      AND p.proowner = v_owner AND p.prosecdef AND 'search_path=pg_catalog' = ANY(p.proconfig)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DEBATE_DELETION_0295_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY v_roles LOOP
      -- A login that inherits the named one (the request login is a member of the runtime's) may run what that one may.
      IF pg_catalog.has_function_privilege(v_role, 'debate_deletion.' || v_item.name, 'EXECUTE')
        <> (CASE WHEN v_role = 'public' OR v_item.caller IS NULL THEN false ELSE pg_catalog.pg_has_role(v_role, v_item.caller, 'USAGE') END) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DEBATE_DELETION_0295_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = 'debate_deletion'::regnamespace) <> 24 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DEBATE_DELETION_0295_DRIFT';
  END IF;
END
$debate_deletion_contract$;
