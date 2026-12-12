-- 0261 · A private copy's way out: a dig decided before it is paid for, a dig that ends with nothing on the copy tried again, and the
-- copy's Delete that takes its dig debates too (migrations/lineage/README.md "A private copy's way out (0261)").
--
-- Plain words. 0256 joined a dig to the person's private copy only after its debate was made and charged, and re-checked the place then:
-- a page that changed in between left a paid dig on no copy, which nobody could delete. From this step the place is decided once, before
-- anything is paid: the API reserves the dig's place on the copy under the copy's and the public tree's locks (the debate is public and
-- not hidden, the place is not newer than the copy, the parent and the level are right), and the join after the debate is made takes
-- that reservation and cannot be refused for a reason the person could not see first. A dig under a place another person's public dig
-- found is named by the page's public reference of that dig, as 0150's read_public_dig_parent resolves it.
--
--   held_copy.reservation  one row per Start that kept a dig private and has not joined yet: the run it is for (its id chosen by the API
--                          and given to the run's creation, so the reservation names the run from the moment the run exists), the copy
--                          it was decided on (none: the join makes the copy, resting on the moment kept here), the parent, the place and
--                          the level. No text. The join takes it away, and so does Start when it ends without making the run. One whose
--                          run exists is never given back: the runner places that run (on its copy, or as a stray). One whose run was
--                          never made holds the copy's Delete back for an hour at most, and is removed by the person's next reservation on
--                          the page or by the copy's Delete once it is seven days old, and with the account (the copy's Delete removes the
--                          reservations whose run exists, with their runs).
--   held_copy.stray        a run that could not join its copy: the copy erased or deleted meanwhile, the page taken down, or a re-admitted
--                          run of a dig of the copy. Its run, the page and the reason. A run in another tree or made without the dig mark
--                          is never one: its reservation goes, and it stays reachable by its own means. No text. Its owner reads it beside the copy and deletes it with the same Delete; it
--                          goes with its run.
--   held_copy.dig_end      how each round of a dig's work on the copy ended: WRITTEN (its rewrite and everything it climbed to are on the
--                          copy), PARTLY (its rewrite is there, a step above it is not) or UNWRITTEN (nothing of it is on the copy), with
--                          the code that stopped it. Codes and times only.
--   held_copy.reopen       the owner's "try again" of a dig that ended PARTLY or UNWRITTEN: rounds 1 and 2. The copy's line allows three
--                          attempts per step (0256), the first round's and one for each re-open, so a dig is re-opened twice at most.
--   held_copy.trouble      when the first failed try of a round since its last progress happened, so the runner's give-up clock is the
--                          database's, not one runner process's.
--
-- Who may call what. No login has a right on a table. The API's billing role, inside the person's own signed-in request only (0130's
-- context): held_copy.reserve_dig, held_copy.join_reserved, held_copy.release_reservation (one its Start did not use),
-- held_copy.reopen_dig and held_copy.read_own_page (the copy as 0256 reads it, with each dig's end, its re-opens, the strays, whether a
-- reservation is pending and the Delete's target). The runner's cross-account marker: held_copy.record_end (the round's end, which also
-- writes 0256's end mark), held_copy.read_round, held_copy.read_reopened, held_copy.note_trouble, held_copy.clear_trouble,
-- held_copy.is_copy_dig (whether a run belongs to a copy, read from its own rows only, for the runner when its fuller read of the dig
-- fails), held_copy.read_bound and held_copy.join_bound (the runs a Start did not join, placed). The export worker:
-- held_copy.read_data_export_way_out. Helpers no login runs: held_copy.guard_reservation, held_copy.end_reopenable,
-- held_copy.settle_reservation and held_copy.readmitted_from.
--
-- The copy's Delete, on the erasure side. erasure_held_copy.prepare_copy_erasure, the erasure login's, is the one press for everything the
-- person keeps private on the page: under the person's one-time confirmation for one of its debates it marks every dig debate of every
-- copy of theirs on the page, every stray and every run made for a reservation, each with its re-admission chain and the digs made from
-- it, for deletion, in one transaction, all or nothing. The debate the confirmation names goes through 0247's prepare unchanged (which
-- consumes the confirmation); each other debate is marked as 0247 marks a debate's digs, under the same confirmation and at the same
-- instant, so 0247's resume and finalize, unchanged, finish each one (its key destroyed, its records forgotten). Each run's attestation
-- secret goes when it is marked, and with it every row of the copy (0256's cascades). It answers RUNNING and marks nothing while any of
-- those runs works or a reservation of the page is less than an hour old; a run paused at the month wall is deleted with the rest, so it
-- can never join a later copy. It lives in a schema of its own, owned by the migration executor as 0248's erasure_dig_rule is: the
-- release before counts every function the erasure login may run in identity, core, serve, erasure_reconcile, erasure_digs and
-- erasure_dig_rule, and never looks in erasure_held_copy.
--
-- No question, answer, path or page text is stored or returned: ids, codes, numbers, times.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: five new tables and eighteen new functions in 0256's schema, and one new schema with one function,
--                   which the release before never reads, writes or calls. No earlier table, function, trigger, CHECK or grant changes:
--                   0256's guard_record, page_state, copy_running, read_own_copy and mark_finished, 0247's prepare and lock helper, and
--                   0132's and 0056's guards are called, not changed; the foreign keys to identity."user", serve.publication_snapshot,
--                   core.run_content_attestation_secret and held_copy.dig add only the database's own internal triggers.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; the owner's functions answer only inside the
--                   owner's own signed-in request, never outside a request.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE / INDEX IF NOT EXISTS, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its
-- own tables, CREATE OR REPLACE FUNCTION of names no earlier migration defines, core.install_truncate_guard (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS erasure_held_copy;
GRANT USAGE ON SCHEMA erasure_held_copy TO debateai_erasure_runtime;

-- 1. The reservation ----------------------------------------------------------------------------------------------------------------
-- copy_id: the person's live copy the place was decided on; null when there was none, and the join then makes the copy resting on
-- rests_on_* (the newest page change when the first such reservation was made). parent_kind PUBLIC: the debate (parent_update_id null)
-- or an allowed dig on its page (parent_update_id: that dig's page row, resolved from the page's public reference); HELD: an earlier dig
-- of the copy. run_id: the run the API made this reservation for, chosen by the server before the run is made and given to the run's
-- creation, so from the moment the run exists the reservation names it, and nothing can leave the run on no copy and no stray.
CREATE TABLE IF NOT EXISTS held_copy.reservation (
  reservation_id uuid PRIMARY KEY,
  run_id uuid NOT NULL CONSTRAINT reservation_run_once UNIQUE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  copy_id uuid,
  rests_on_seq integer NOT NULL CONSTRAINT reservation_rests_on_seq_check CHECK (rests_on_seq BETWEEN 0 AND 100000),
  rests_on_update_id uuid,
  rests_on_at timestamptz NOT NULL,
  parent_kind text NOT NULL CONSTRAINT reservation_parent_kind_check CHECK (parent_kind IN ('PUBLIC','HELD')),
  parent_run_id uuid NOT NULL,
  parent_update_id uuid,
  position_ref text NOT NULL CONSTRAINT reservation_position_check CHECK (position_ref ~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'),
  dig_level smallint NOT NULL CONSTRAINT reservation_level_check CHECK (dig_level BETWEEN 1 AND 10),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reservation_rests_on_shape CHECK ((rests_on_seq = 0) = (rests_on_update_id IS NULL)),
  CONSTRAINT reservation_parent_shape CHECK ((parent_kind = 'PUBLIC' OR (parent_update_id IS NULL AND copy_id IS NOT NULL)))
);
CREATE INDEX IF NOT EXISTS reservation_page ON held_copy.reservation (owner_ref, publication_ref, reserved_at);
SELECT core.install_truncate_guard('held_copy.reservation');

-- 2. A dig that could not join its copy -------------------------------------------------------------------------------------------
-- COPY_GONE: the copy it was decided on was erased or deleted meanwhile; PAGE_TAKEN_DOWN: the public debate was taken down; READMITTED: a
-- re-admitted run of a dig of the copy. A run that is in another tree (the public page, an investigation) or carries no dig mark is never
-- kept here: it is reachable by its own means.
CREATE TABLE IF NOT EXISTS held_copy.stray (
  run_id uuid PRIMARY KEY CONSTRAINT stray_run_fk REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  reason text NOT NULL CONSTRAINT stray_reason_check CHECK (reason IN ('COPY_GONE','PAGE_TAKEN_DOWN','READMITTED')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS stray_page ON held_copy.stray (owner_ref, publication_ref);
SELECT core.install_truncate_guard('held_copy.stray');

-- 3. How a dig's work on the copy ended, the owner's re-opens, and when a round's trouble began ----------------------------------------
-- round 0 is the dig's first round; round n (1 or 2) the one its n-th re-open began.
CREATE TABLE IF NOT EXISTS held_copy.dig_end (
  run_id uuid NOT NULL,
  round smallint NOT NULL CONSTRAINT dig_end_round_check CHECK (round BETWEEN 0 AND 2),
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  outcome text NOT NULL CONSTRAINT dig_end_outcome_check CHECK (outcome IN ('WRITTEN','PARTLY','UNWRITTEN')),
  failure_code text CONSTRAINT dig_end_failure_code_check CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, round),
  CONSTRAINT dig_end_shape CHECK ((outcome = 'WRITTEN') = (failure_code IS NULL)),
  CONSTRAINT dig_end_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dig_end_owner ON held_copy.dig_end (owner_ref);
SELECT core.install_truncate_guard('held_copy.dig_end');

CREATE TABLE IF NOT EXISTS held_copy.reopen (
  run_id uuid NOT NULL,
  round smallint NOT NULL CONSTRAINT reopen_round_check CHECK (round BETWEEN 1 AND 2),
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  reopened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, round),
  CONSTRAINT reopen_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS reopen_owner ON held_copy.reopen (owner_ref);
SELECT core.install_truncate_guard('held_copy.reopen');

CREATE TABLE IF NOT EXISTS held_copy.trouble (
  run_id uuid NOT NULL,
  round smallint NOT NULL CONSTRAINT trouble_round_check CHECK (round BETWEEN 0 AND 2),
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  first_failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, round),
  CONSTRAINT trouble_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS trouble_owner ON held_copy.trouble (owner_ref);
SELECT core.install_truncate_guard('held_copy.trouble');

-- 4. The guards --------------------------------------------------------------------------------------------------------------------
-- The ends, re-opens and strays are insert only, under 0256's guard as it is (a row goes only with another row's deletion, or with its
-- copy's Delete mark). A reservation and a round's trouble clock are never changed; only the definers below delete one (a reservation:
-- its join, the person's later reservation once it is old, the copy's Delete; a clock: the round's progress), and the cascades.
CREATE OR REPLACE FUNCTION held_copy.guard_reservation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='HELD_COPY_APPEND_ONLY'; END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS guard_record ON held_copy.reservation;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.reservation FOR EACH ROW EXECUTE FUNCTION held_copy.guard_reservation();
DROP TRIGGER IF EXISTS guard_record ON held_copy.stray;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.stray FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.dig_end;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.dig_end FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.reopen;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.reopen FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.trouble;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.trouble FOR EACH ROW EXECUTE FUNCTION held_copy.guard_reservation();

-- Whether a round that ended so may be re-opened: it ended PARTLY or UNWRITTEN, it was not the last round, and its code is one a later
-- try can get past. Material of another shape and a card whose text is not in the material stay so; a main-answer version is written
-- once per cause (0256), so a failed one is not written again.
CREATE OR REPLACE FUNCTION held_copy.end_reopenable(p_outcome text, p_failure_code text, p_round smallint) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(p_outcome IN ('PARTLY','UNWRITTEN') AND p_round < 2
    AND p_failure_code NOT IN ('HELD_COPY_MATERIAL_MALFORMED','HELD_COPY_CARD_UNREAD','HELD_COPY_DIG_READMITTED') AND p_failure_code !~ '^MAIN_ANSWER_', false)
$$;

-- 5. The API's, on the billing role, inside the person's own signed-in request ------------------------------------------------------
-- Before anything is paid: the dig's place on the person's copy, decided once under the public tree's lock, the person's lock on the
-- page and the copy's. RESERVED with the reservation and the dig's level; NOT_PUBLIC; HIDDEN (hidden for a review: the copy is closed);
-- PARENT_UNKNOWN (the parent is not the debate, an allowed dig on its page named by its public reference, or a dig of the person's live
-- copy); NEWER_THAN_COPY (the place changed on the page after the copy's moment); TOO_DEEP (past level ten); BUSY (sixteen reservations of
-- the person's on the page are still waiting for their join). p_parent_ref: the page's public reference of the dig the place belongs to
-- (identity.public_update_ref, as the page and 0150's read_public_dig_parent name it); null for the debate itself or a dig of the copy.
-- p_run_id: the id of the run the API makes next for this dig, chosen by the server (never by the page) and given to the run's creation.
CREATE OR REPLACE FUNCTION held_copy.reserve_dig(p_owner_ref uuid, p_publication_ref uuid, p_parent_run_id uuid, p_parent_ref uuid, p_position_ref text,
  p_run_id uuid)
RETURNS TABLE (outcome text, reservation_id uuid, dig_level integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
  v_state text;
  v_copy held_copy.copy%ROWTYPE;
  v_parent held_copy.dig%ROWTYPE;
  v_kind text;
  v_update uuid;
  v_level integer := 1;
  v_step uuid;
  v_hops integer := 0;
  v_seq integer;
  v_seq_update uuid;
  v_at timestamptz;
  v_reused boolean := false;
  v_id uuid := gen_random_uuid();
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_parent_run_id IS NULL OR p_run_id IS NULL
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  -- The run is to be made after this reservation: an id a run or a reservation already has is no new run's.
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS taken WHERE taken.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || p_owner_ref::text || ':' || p_publication_ref::text, 0));
  v_state := held_copy.page_state(p_publication_ref);
  IF v_state = 'TAKEN_DOWN' THEN RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::uuid, NULL::integer; RETURN; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN QUERY SELECT 'HIDDEN'::text, NULL::uuid, NULL::integer; RETURN; END IF;
  v_root := core.run_of_publication(p_publication_ref);
  -- A reservation whose run was never made is the person's own: removed once it is a week old, so the table never grows past what Start
  -- leaves. One whose run exists stays until the runner's sweep places the run.
  DELETE FROM held_copy.reservation AS old WHERE old.owner_ref = p_owner_ref AND old.publication_ref = p_publication_ref
    AND old.reserved_at < pg_catalog.clock_timestamp() - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = old.run_id);
  IF (SELECT pg_catalog.count(*) FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
      AND waiting.publication_ref = p_publication_ref AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour') >= 16 THEN
    RETURN QUERY SELECT 'BUSY'::text, NULL::uuid, NULL::integer; RETURN;
  END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
    AND copy.deleted_at IS NULL;
  IF FOUND THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
  END IF;
  -- The parent: the debate, a dig on its page named by its public reference, or a dig of the person's live copy.
  IF p_parent_ref IS NOT NULL THEN
    SELECT update_row.update_id INTO v_update FROM identity.public_update_ref AS reference
      JOIN identity.public_debate_update AS update_row ON update_row.update_id = reference.update_id
      JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = update_row.dig_run_id
    WHERE reference.public_ref = p_parent_ref AND update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH'
      AND update_row.dig_run_id = p_parent_run_id AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id);
    IF NOT FOUND THEN RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer; RETURN; END IF;
    v_kind := 'PUBLIC';
    v_step := p_parent_run_id;
    WHILE v_step <> v_root AND v_hops < 12 LOOP
      v_level := v_level + 1;
      v_hops := v_hops + 1;
      SELECT contribution.parent_run_id INTO v_step FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_step;
      EXIT WHEN NOT FOUND;
    END LOOP;
  ELSIF p_parent_run_id = v_root THEN
    v_kind := 'PUBLIC';
  ELSE
    SELECT * INTO v_parent FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_parent_run_id AND dig.copy_id = v_copy.copy_id;
    IF v_copy.copy_id IS NULL OR NOT FOUND THEN RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer; RETURN; END IF;
    v_kind := 'HELD';
    v_level := v_parent.dig_level + 1;
  END IF;
  IF v_level > 10 THEN RETURN QUERY SELECT 'TOO_DEEP'::text, NULL::uuid, NULL::integer; RETURN; END IF;
  -- The moment the dig is decided on: the copy's, or, with no copy yet, the one every reservation of the page still waiting shares (so
  -- whichever joins first makes the copy on the moment the others were decided on), else the newest page change now.
  IF v_copy.copy_id IS NOT NULL THEN
    v_seq := v_copy.rests_on_seq; v_seq_update := v_copy.rests_on_update_id; v_at := v_copy.rests_on_at; v_reused := true;
  ELSE
    SELECT waiting.rests_on_seq, waiting.rests_on_update_id, waiting.rests_on_at INTO v_seq, v_seq_update, v_at FROM held_copy.reservation AS waiting
    WHERE waiting.owner_ref = p_owner_ref AND waiting.publication_ref = p_publication_ref AND waiting.copy_id IS NULL
      AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'
    ORDER BY waiting.reserved_at LIMIT 1;
    v_reused := FOUND;
    IF NOT v_reused THEN
      SELECT update_row.update_seq, update_row.update_id INTO v_seq, v_seq_update FROM identity.public_debate_update AS update_row
      WHERE update_row.publication_ref = p_publication_ref ORDER BY update_row.update_seq DESC LIMIT 1;
      v_seq := COALESCE(v_seq, 0);
      v_at := pg_catalog.clock_timestamp();
    END IF;
  END IF;
  -- 0256's rule, against that moment whenever it is an earlier one (the copy's, or a waiting reservation's): a public place that changed
  -- on the page after it (the dig it names reached the page later, or a row of the page rewrote this path later).
  IF v_reused AND v_kind = 'PUBLIC' AND EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
      LEFT JOIN identity.path_update_turn AS turn ON turn.update_id = update_row.update_id
    WHERE update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH' AND update_row.update_seq > v_seq
      AND ((p_parent_run_id <> v_root AND update_row.dig_run_id = p_parent_run_id)
        OR (turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref))) THEN
    RETURN QUERY SELECT 'NEWER_THAN_COPY'::text, NULL::uuid, NULL::integer; RETURN;
  END IF;
  INSERT INTO held_copy.reservation (reservation_id, run_id, owner_ref, publication_ref, copy_id, rests_on_seq, rests_on_update_id, rests_on_at,
    parent_kind, parent_run_id, parent_update_id, position_ref, dig_level)
  VALUES (v_id, p_run_id, p_owner_ref, p_publication_ref, v_copy.copy_id, v_seq, v_seq_update, v_at, v_kind, p_parent_run_id, v_update, p_position_ref, v_level);
  RETURN QUERY SELECT 'RESERVED'::text, v_id, v_level;
END;
$$;

-- A reservation's run, once it exists, joins the copy the reservation was decided on (made now when there was none), or is kept as a
-- stray of the page when it cannot: never neither. Nothing the person could not see before paying refuses the join: not the page's
-- state, not a change of the place, not the run's own work having started or ended. Under the public tree's lock, the person's lock on
-- the page and the copy's. JOINED with the copy, the dig's order and level and whether it holds private text; ALREADY (the run is on the
-- copy already); STRAYED with the reason (the copy erased or deleted meanwhile, the page taken down, the run re-admitted); ELSEWHERE (the
-- run is in another tree or not made as a dig: reachable by its own means, never a stray; the reservation goes); NOT_YET (the run is not made yet: the reservation waits); GONE (the run was erased: nothing left to place); NOT_OWNED
-- (the run is not the reservation's person's: the reservation goes, nothing of theirs is left). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.settle_reservation(p_reservation_id uuid)
RETURNS TABLE (outcome text, copy_id uuid, dig_order integer, dig_level integer, holds_private_text boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_reservation held_copy.reservation%ROWTYPE;
  v_found held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_root uuid;
  v_order integer;
  v_stray text;
BEGIN
  SELECT * INTO v_reservation FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_RESERVED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || v_reservation.publication_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || v_reservation.owner_ref::text || ':'
    || v_reservation.publication_ref::text, 0));
  SELECT * INTO v_reservation FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_RESERVED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = v_reservation.run_id) THEN
    IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = v_reservation.run_id) THEN
      DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
      RETURN QUERY SELECT 'GONE'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
    END IF;
    RETURN QUERY SELECT 'NOT_YET'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  SELECT * INTO v_found FROM held_copy.dig AS dig WHERE dig.dig_run_id = v_reservation.run_id;
  IF FOUND THEN
    DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
    RETURN QUERY SELECT 'ALREADY'::text, v_found.copy_id, v_found.dig_order, v_found.dig_level::integer, v_found.holds_private_text; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = v_reservation.run_id) THEN
    DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
    RETURN QUERY SELECT 'STRAYED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  IF NOT identity.page_memory_run_owned(v_reservation.owner_ref, v_reservation.run_id)
    OR identity.web_evidence_run_owner(v_reservation.run_id) IS DISTINCT FROM v_reservation.owner_ref THEN
    DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
    RETURN QUERY SELECT 'NOT_OWNED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  v_root := core.run_of_publication(v_reservation.publication_ref);
  -- A run that is the debate itself, in another tree (the public page, an investigation) or carries no dig mark is no dig of a copy and
  -- never a stray: it is reachable by its own means (and never erased by the copy's Delete). The reservation goes; ELSEWHERE says so.
  IF v_reservation.run_id = v_root OR NOT identity.run_is_dig(v_reservation.run_id)
    OR EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = v_reservation.run_id)
    OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_reservation.run_id) THEN
    DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
    RETURN QUERY SELECT 'ELSEWHERE'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  -- Where it goes: a page taken down makes no copy; a copy the reservation was decided on that is erased, deleted or made anew takes
  -- nothing more.
  IF EXISTS (SELECT 1 FROM core.run_supersession AS superseded WHERE superseded.old_run_id = v_reservation.run_id) THEN
    v_stray := 'READMITTED';
  ELSIF held_copy.page_state(v_reservation.publication_ref) = 'TAKEN_DOWN' THEN
    v_stray := 'PAGE_TAKEN_DOWN';
  ELSIF v_reservation.copy_id IS NOT NULL THEN
    SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_reservation.copy_id AND copy.deleted_at IS NULL;
    IF NOT FOUND THEN v_stray := 'COPY_GONE'; END IF;
  ELSE
    SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = v_reservation.owner_ref
      AND copy.publication_ref = v_reservation.publication_ref AND copy.deleted_at IS NULL;
    IF NOT FOUND THEN
      INSERT INTO held_copy.copy (copy_id, owner_ref, publication_ref, root_run_id, first_run_id, rests_on_seq, rests_on_update_id, rests_on_at)
      VALUES (gen_random_uuid(), v_reservation.owner_ref, v_reservation.publication_ref, v_root, v_reservation.run_id, v_reservation.rests_on_seq,
        v_reservation.rests_on_update_id, v_reservation.rests_on_at)
      RETURNING * INTO v_copy;
    END IF;
  END IF;
  IF v_stray IS NOT NULL THEN
    INSERT INTO held_copy.stray (run_id, owner_ref, publication_ref, reason)
    VALUES (v_reservation.run_id, v_reservation.owner_ref, v_reservation.publication_ref, v_stray);
    DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
    RETURN QUERY SELECT 'STRAYED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
  SELECT COALESCE(pg_catalog.max(dig.dig_order), 0) + 1 INTO v_order FROM held_copy.dig AS dig WHERE dig.copy_id = v_copy.copy_id;
  INSERT INTO held_copy.dig (dig_run_id, copy_id, owner_ref, dig_order, parent_kind, parent_run_id, parent_update_id, held_parent_run_id,
    position_ref, dig_level, holds_private_text, copy_version)
  VALUES (v_reservation.run_id, v_copy.copy_id, v_reservation.owner_ref, v_order, v_reservation.parent_kind, v_reservation.parent_run_id,
    v_reservation.parent_update_id, CASE WHEN v_reservation.parent_kind = 'HELD' THEN v_reservation.parent_run_id END, v_reservation.position_ref,
    v_reservation.dig_level, v_order > 1, v_copy.version);
  DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id;
  RETURN QUERY SELECT 'JOINED'::text, v_copy.copy_id, v_order, v_reservation.dig_level::integer, v_order > 1;
END;
$$;

-- After the dig's debate is made, in the person's own request: its reservation's run joins the copy or is kept as a stray
-- (held_copy.settle_reservation). NOT_RESERVED: no such reservation of the person's for this run (nothing changes).
CREATE OR REPLACE FUNCTION held_copy.join_reserved(p_owner_ref uuid, p_reservation_id uuid, p_dig_run_id uuid)
RETURNS TABLE (outcome text, copy_id uuid, dig_order integer, dig_level integer, holds_private_text boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_found held_copy.dig%ROWTYPE;
BEGIN
  IF p_owner_ref IS NULL OR p_reservation_id IS NULL OR p_dig_run_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id
      AND reservation.owner_ref = p_owner_ref AND reservation.run_id = p_dig_run_id) THEN
    -- Joined already (by this request's first ask, or by the runner's sweep): the same answer again.
    SELECT * INTO v_found FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_dig_run_id AND dig.owner_ref = p_owner_ref;
    IF FOUND THEN
      RETURN QUERY SELECT 'ALREADY'::text, v_found.copy_id, v_found.dig_order, v_found.dig_level::integer, v_found.holds_private_text; RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = p_dig_run_id AND stray.owner_ref = p_owner_ref) THEN
      RETURN QUERY SELECT 'STRAYED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
    END IF;
    RETURN QUERY SELECT 'NOT_RESERVED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  RETURN QUERY SELECT settled.outcome, settled.copy_id, settled.dig_order, settled.dig_level, settled.holds_private_text
    FROM held_copy.settle_reservation(p_reservation_id) AS settled;
END;
$$;

-- A reservation its Start did not use (the question check refused the dig, or nothing was started): gone at once, so the copy's Delete does
-- not wait for it. RELEASED; NOT_FOUND (none of the person's, or already joined); RUN_MADE (its run exists after all: the reservation
-- stays, and the runner's sweep places the run).
CREATE OR REPLACE FUNCTION held_copy.release_reservation(p_owner_ref uuid, p_reservation_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_reservation_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.reservation AS reservation JOIN core.run AS run ON run.run_id = reservation.run_id
      WHERE reservation.reservation_id = p_reservation_id AND reservation.owner_ref = p_owner_ref) THEN
    RETURN 'RUN_MADE';
  END IF;
  DELETE FROM held_copy.reservation AS reservation WHERE reservation.reservation_id = p_reservation_id AND reservation.owner_ref = p_owner_ref;
  RETURN CASE WHEN FOUND THEN 'RELEASED' ELSE 'NOT_FOUND' END;
END;
$$;

-- The owner's "try again" for a dig of their live, open copy whose round ended PARTLY or UNWRITTEN (held_copy.end_reopenable): the runner
-- picks it up again and goes on from the rows already there. REOPENED; NOT_FOUND (no such dig of the person's live copy of the page);
-- HIDDEN (the copy is closed while its debate is under review); NOT_ENDED (its work on the copy has not ended); WRITTEN (nothing is
-- missing); NOT_REOPENABLE (a later try cannot get past what stopped it); NO_MORE (re-opened twice already); RUNNING (its own debate runs).
CREATE OR REPLACE FUNCTION held_copy.reopen_dig(p_owner_ref uuid, p_publication_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_round smallint;
  v_end held_copy.dig_end%ROWTYPE;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || p_owner_ref::text || ':' || p_publication_ref::text, 0));
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  IF held_copy.page_state(p_publication_ref) = 'TAKEN_DOWN' THEN RETURN 'NOT_FOUND'; END IF;
  IF held_copy.page_state(p_publication_ref) <> 'OPEN' THEN RETURN 'HIDDEN'; END IF;
  SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id;
  SELECT * INTO v_end FROM held_copy.dig_end AS ended WHERE ended.run_id = p_run_id AND ended.round = v_round;
  IF NOT FOUND THEN RETURN 'NOT_ENDED'; END IF;
  IF v_end.outcome = 'WRITTEN' THEN RETURN 'WRITTEN'; END IF;
  IF v_round >= 2 THEN RETURN 'NO_MORE'; END IF;
  IF NOT held_copy.end_reopenable(v_end.outcome, v_end.failure_code, v_round) THEN RETURN 'NOT_REOPENABLE'; END IF;
  IF EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = p_run_id AND work.state NOT IN ('DONE','FAILED')) THEN RETURN 'RUNNING'; END IF;
  INSERT INTO held_copy.reopen (run_id, round, copy_id, owner_ref) VALUES (p_run_id, v_round + 1, v_dig.copy_id, p_owner_ref);
  RETURN 'REOPENED';
END;
$$;

-- What the page needs of the person's private things on one public debate, for its owner only: {page_state (0256's), copy (0256's read_own_copy, null when
-- none), ends: [{run_id, round, ended, outcome, failure_code, reopenable}] (each dig of the copy, its current round), strays: [{run_id,
-- reason, recorded_at}], reserved (a reservation of the page is waiting for its join), delete_target (the debate the Delete's one
-- confirmation names: the first of the debates the Delete would take that still exists: a dig of any copy of theirs on the page, live or
-- marked deleted, then a stray, then a run made for a reservation)}. The copy is there with its state, TAKEN_DOWN too, so a person can
-- always delete what they keep. Null outside the person's own request, and when they have nothing of the page.
CREATE OR REPLACE FUNCTION held_copy.read_own_page(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_copy jsonb;
  v_copy_id uuid;
  v_ends jsonb;
  v_strays jsonb;
  v_target uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  v_copy := held_copy.read_own_copy(p_owner_ref, p_publication_ref);
  SELECT listed.run_id INTO v_target FROM (
      SELECT dig.dig_run_id AS run_id, 0 AS rank, copy.made_at AS at, dig.dig_order AS position FROM held_copy.dig AS dig
        JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
      UNION ALL SELECT stray.run_id, 1, stray.recorded_at, 0 FROM held_copy.stray AS stray
      WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = p_publication_ref
      UNION ALL SELECT reservation.run_id, 2, reservation.reserved_at, 0 FROM held_copy.reservation AS reservation
      WHERE reservation.owner_ref = p_owner_ref AND reservation.publication_ref = p_publication_ref) AS listed
  WHERE EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = listed.run_id)
  ORDER BY listed.rank, listed.at, listed.position, listed.run_id LIMIT 1;
  SELECT copy.copy_id INTO v_copy_id FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref
    AND copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', current.dig_run_id, 'round', current.round,
      'ended', ended.run_id IS NOT NULL, 'outcome', ended.outcome, 'failure_code', ended.failure_code,
      'reopenable', ended.run_id IS NOT NULL AND held_copy.end_reopenable(ended.outcome, ended.failure_code, current.round))
      ORDER BY current.dig_order), '[]'::jsonb) INTO v_ends
  FROM (SELECT dig.dig_run_id, dig.dig_order, COALESCE((SELECT pg_catalog.max(reopen.round) FROM held_copy.reopen AS reopen
        WHERE reopen.run_id = dig.dig_run_id), 0)::smallint AS round
      FROM held_copy.dig AS dig WHERE dig.copy_id = v_copy_id) AS current
    LEFT JOIN held_copy.dig_end AS ended ON ended.run_id = current.dig_run_id AND ended.round = current.round;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', stray.run_id, 'reason', stray.reason, 'recorded_at', stray.recorded_at)
      ORDER BY stray.recorded_at, stray.run_id), '[]'::jsonb) INTO v_strays
  FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = p_publication_ref;
  IF v_copy IS NULL AND v_target IS NULL THEN RETURN NULL; END IF;
  RETURN pg_catalog.jsonb_build_object('page_state', held_copy.page_state(p_publication_ref), 'copy', v_copy, 'ends', v_ends, 'strays', v_strays,
    'reserved', EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
      AND waiting.publication_ref = p_publication_ref AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'),
    'delete_target', v_target);
END;
$$;

-- 6. The runner's, on the cross-account marker -------------------------------------------------------------------------------------
-- How the dig's current round ended, once, and 0256's end mark with it (so 0256's list of unfinished digs no longer names it).
-- RECORDED, ALREADY, NOT_A_DIG, DELETED.
CREATE OR REPLACE FUNCTION held_copy.record_end(p_run_id uuid, p_outcome text, p_failure_code text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_round smallint;
BEGIN
  IF p_run_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('WRITTEN','PARTLY','UNWRITTEN') OR (p_outcome = 'WRITTEN') <> (p_failure_code IS NULL)
    OR (p_failure_code IS NOT NULL AND p_failure_code !~ '^[A-Z][A-Z0-9_]{0,95}$') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  IF EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NOT NULL) THEN RETURN 'DELETED'; END IF;
  SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id;
  IF EXISTS (SELECT 1 FROM held_copy.dig_end AS ended WHERE ended.run_id = p_run_id AND ended.round = v_round) THEN
    PERFORM held_copy.mark_finished(p_run_id);
    RETURN 'ALREADY';
  END IF;
  INSERT INTO held_copy.dig_end (run_id, round, copy_id, owner_ref, outcome, failure_code)
  VALUES (p_run_id, v_round, v_dig.copy_id, v_dig.owner_ref, p_outcome, p_failure_code);
  PERFORM held_copy.mark_finished(p_run_id);
  RETURN 'RECORDED';
END;
$$;

-- Where a dig stands in its rounds: {round, open (the round has not ended), reopened_at (null for round 0), first_failed_at (null while no
-- try of the round failed), outcome and failure_code of the round's end}; null when it is no dig of a copy.
CREATE OR REPLACE FUNCTION held_copy.read_round(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('round', current.round, 'open', ended.run_id IS NULL,
    'reopened_at', (SELECT reopen.reopened_at FROM held_copy.reopen AS reopen WHERE reopen.run_id = current.dig_run_id AND reopen.round = current.round),
    'first_failed_at', (SELECT trouble.first_failed_at FROM held_copy.trouble AS trouble WHERE trouble.run_id = current.dig_run_id AND trouble.round = current.round),
    'outcome', ended.outcome, 'failure_code', ended.failure_code)
  FROM (SELECT dig.dig_run_id, COALESCE((SELECT pg_catalog.max(reopen.round) FROM held_copy.reopen AS reopen WHERE reopen.run_id = dig.dig_run_id), 0)::smallint AS round
      FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id) AS current
    LEFT JOIN held_copy.dig_end AS ended ON ended.run_id = current.dig_run_id AND ended.round = current.round
$$;

-- The re-opened digs whose round a runner still owes: on a live copy whose page is still public, re-opened before p_before, the round not
-- ended, their run's work all ended and not paused, oldest first, at most p_limit (1 to 500): a JSON array of run ids.
CREATE OR REPLACE FUNCTION held_copy.read_reopened(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(owed.run_id ORDER BY owed.reopened_at, owed.run_id) FROM (
      SELECT reopen.run_id, reopen.reopened_at FROM held_copy.reopen AS reopen
        JOIN held_copy.copy AS copy ON copy.copy_id = reopen.copy_id
      WHERE copy.deleted_at IS NULL AND reopen.reopened_at < p_before
        AND reopen.round = (SELECT pg_catalog.max(later.round) FROM held_copy.reopen AS later WHERE later.run_id = reopen.run_id)
        AND NOT EXISTS (SELECT 1 FROM held_copy.dig_end AS ended WHERE ended.run_id = reopen.run_id AND ended.round = reopen.round)
        AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
        AND identity.web_evidence_run_owner(reopen.run_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = reopen.run_id AND work.state NOT IN ('DONE','FAILED'))
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = reopen.run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)
      ORDER BY reopen.reopened_at, reopen.run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- When the current round's first failed try happened: written by the first call of the round, read back by every later one, so the
-- give-up counts from it whichever runner process asks. Null when it is no dig of a live copy.
CREATE OR REPLACE FUNCTION held_copy.note_trouble(p_run_id uuid) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_round smallint;
  v_at timestamptz;
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id;
  INSERT INTO held_copy.trouble (run_id, round, copy_id, owner_ref) VALUES (p_run_id, v_round, v_dig.copy_id, v_dig.owner_ref)
  ON CONFLICT (run_id, round) DO NOTHING;
  SELECT trouble.first_failed_at INTO v_at FROM held_copy.trouble AS trouble WHERE trouble.run_id = p_run_id AND trouble.round = v_round;
  RETURN v_at;
END;
$$;

-- The runs a run was re-admitted from (0123's core.run_supersession, newest first, at most seventeen): a re-admitted run is the same dig.
CREATE OR REPLACE FUNCTION held_copy.readmitted_from(p_run_id uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_found uuid[] := ARRAY[]::uuid[];
  v_step uuid := p_run_id;
BEGIN
  FOR v_hop IN 1..17 LOOP
    SELECT superseded.old_run_id INTO v_step FROM core.run_supersession AS superseded WHERE superseded.new_run_id = v_step;
    EXIT WHEN NOT FOUND OR v_step = ANY(v_found);
    v_found := v_found || v_step;
  END LOOP;
  RETURN v_found;
END;
$$;

-- Whether a run belongs to a copy: a dig of one, the run a reservation was made for, or a re-admitted run of a dig, a stray or a reserved
-- run that is not kept as a stray itself yet. Read from those rows alone (no page, no copy state), for the runner when its fuller read of
-- the dig fails: such a run's story is not bought, and the held sweep places it (held_copy.read_bound lists it).
CREATE OR REPLACE FUNCTION held_copy.is_copy_dig(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS reservation WHERE reservation.run_id = p_run_id)
    OR (NOT EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = p_run_id)
      AND EXISTS (SELECT 1 FROM pg_catalog.unnest(held_copy.readmitted_from(p_run_id)) AS chain(run_id)
        WHERE EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.dig_run_id = chain.run_id)
          OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = chain.run_id)
          OR EXISTS (SELECT 1 FROM held_copy.reservation AS reservation WHERE reservation.run_id = chain.run_id)))
$$;

-- The runner's half of the join, for a run its Start did not join (the API stopped between making the run and joining it, or its join
-- failed): the reservation made for this run is settled as the API would settle it (held_copy.settle_reservation: JOINED, ALREADY, STRAYED,
-- NOT_YET, GONE, NOT_OWNED). A re-admitted run of a dig of a copy, of a stray or of a reserved run is kept as a stray of the same page
-- (READMITTED: its work cannot land under the run the copy names), and the dig it was re-admitted from ends UNWRITTEN
-- (HELD_COPY_DIG_READMITTED), so neither is left unreachable. NONE: the run belongs to no copy.
CREATE OR REPLACE FUNCTION held_copy.join_bound(p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_reservation uuid;
  v_outcome text;
  v_from uuid;
  v_dig held_copy.dig%ROWTYPE;
  v_owner uuid;
  v_page uuid;
  v_round smallint;
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT reservation.reservation_id INTO v_reservation FROM held_copy.reservation AS reservation WHERE reservation.run_id = p_run_id;
  IF FOUND THEN
    SELECT settled.outcome INTO v_outcome FROM held_copy.settle_reservation(v_reservation) AS settled;
    RETURN v_outcome;
  END IF;
  IF EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = p_run_id) THEN RETURN 'STRAYED'; END IF;
  FOREACH v_from IN ARRAY held_copy.readmitted_from(p_run_id) LOOP
    v_owner := NULL; v_page := NULL; v_reservation := NULL; v_dig := NULL;
    SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = v_from;
    IF FOUND THEN
      v_owner := v_dig.owner_ref;
      SELECT copy.publication_ref INTO v_page FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id;
    ELSE
      SELECT stray.owner_ref, stray.publication_ref INTO v_owner, v_page FROM held_copy.stray AS stray WHERE stray.run_id = v_from;
      IF NOT FOUND THEN
        SELECT reservation.owner_ref, reservation.publication_ref, reservation.reservation_id INTO v_owner, v_page, v_reservation
        FROM held_copy.reservation AS reservation WHERE reservation.run_id = v_from;
      END IF;
    END IF;
    CONTINUE WHEN v_owner IS NULL;
    IF NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = p_run_id) THEN RETURN 'GONE'; END IF;
    IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM v_owner THEN RETURN 'NOT_OWNED'; END IF;
    -- The public tree's lock, then the person's on the page, as every door of the copy takes them.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || v_page::text, 0));
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || v_owner::text || ':' || v_page::text, 0));
    INSERT INTO held_copy.stray (run_id, owner_ref, publication_ref, reason) VALUES (p_run_id, v_owner, v_page, 'READMITTED')
    ON CONFLICT (run_id) DO NOTHING;
    IF v_dig.dig_run_id IS NOT NULL THEN
      SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = v_dig.dig_run_id;
      IF NOT EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM held_copy.dig_end AS ended WHERE ended.run_id = v_dig.dig_run_id AND ended.round = v_round) THEN
        INSERT INTO held_copy.dig_end (run_id, round, copy_id, owner_ref, outcome, failure_code)
        VALUES (v_dig.dig_run_id, v_round, v_dig.copy_id, v_dig.owner_ref, 'UNWRITTEN', 'HELD_COPY_DIG_READMITTED');
        PERFORM held_copy.mark_finished(v_dig.dig_run_id);
      END IF;
    ELSIF v_reservation IS NOT NULL THEN
      PERFORM held_copy.settle_reservation(v_reservation);
    END IF;
    RETURN 'STRAYED';
  END LOOP;
  RETURN 'NONE';
END;
$$;

-- The runs owed a place, made before p_before, oldest first, at most p_limit (1 to 500): those whose reservation still waits for its join
-- and that exist now (their Start stopped before the join, or its join failed), and the re-admitted runs of a dig, a stray or a reserved
-- run that are not placed yet. A JSON array of run ids, for the runner's sweep to settle with held_copy.join_bound.
CREATE OR REPLACE FUNCTION held_copy.read_bound(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(owed.run_id ORDER BY owed.at, owed.run_id) FROM (
      SELECT listed.run_id, listed.at FROM (
        SELECT reservation.run_id, reservation.reserved_at AS at FROM held_copy.reservation AS reservation
        WHERE reservation.reserved_at < p_before AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = reservation.run_id)
        UNION ALL
        SELECT superseded.new_run_id, superseded.recorded_at FROM core.run_supersession AS superseded
        WHERE superseded.recorded_at < p_before
          AND (EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.dig_run_id = superseded.old_run_id)
            OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = superseded.old_run_id)
            OR EXISTS (SELECT 1 FROM held_copy.reservation AS reservation WHERE reservation.run_id = superseded.old_run_id))
          AND NOT EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = superseded.new_run_id)
          AND NOT EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.dig_run_id = superseded.new_run_id)
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = superseded.new_run_id)) AS listed
      ORDER BY listed.at, listed.run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- The current round made progress (a row written): its give-up clock starts again at the next failed try. True when a clock was cleared.
CREATE OR REPLACE FUNCTION held_copy.clear_trouble(p_run_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  DELETE FROM held_copy.trouble AS trouble WHERE trouble.run_id = p_run_id
    AND trouble.round = (SELECT COALESCE(pg_catalog.max(reopen.round), 0) FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id);
  RETURN FOUND;
END;
$$;

-- The leased export's account (0128's gate): how each round of its copies' digs ended, its re-opens, and its strays, as codes and times
-- (beside 0256's read_data_export). A reservation is left out: it holds no text, and within moments of its Start it is a dig of a copy
-- or a stray, which are listed.
CREATE OR REPLACE FUNCTION held_copy.read_data_export_way_out(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN pg_catalog.jsonb_build_object(
    'ends', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', ended.run_id, 'round', ended.round, 'outcome', ended.outcome,
        'failure_code', ended.failure_code, 'recorded_at', ended.recorded_at) ORDER BY ended.recorded_at, ended.run_id, ended.round)
      FROM held_copy.dig_end AS ended WHERE ended.owner_ref = v_owner_ref), '[]'::jsonb),
    'reopens', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', reopen.run_id, 'round', reopen.round,
        'reopened_at', reopen.reopened_at) ORDER BY reopen.reopened_at, reopen.run_id, reopen.round)
      FROM held_copy.reopen AS reopen WHERE reopen.owner_ref = v_owner_ref), '[]'::jsonb),
    'strays', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', stray.run_id, 'publication_ref', stray.publication_ref,
        'reason', stray.reason, 'recorded_at', stray.recorded_at) ORDER BY stray.recorded_at, stray.run_id)
      FROM held_copy.stray AS stray WHERE stray.owner_ref = v_owner_ref), '[]'::jsonb));
END;
$$;

-- 7. The copy's Delete, on the erasure login ----------------------------------------------------------------------------------------
-- The person's one Delete of everything they keep private on one public debate: every dig debate of every copy of theirs on it, every
-- stray of the page and every run made for a reservation of theirs on it, each with its re-admission chain and the digs made from it, under
-- one confirmation (a step-up grant DELETE_PRIVATE_DEBATE for one of those debates, p_run_id). 0178's opaque preauthorization first, as
-- 0248 repeats it (nothing locked before it answers); then the person's lock on the page and each copy's; RUNNING (nothing marked, the
-- confirmation unused) while any of those runs works (a run paused at the month wall does not count, and is deleted with the rest) or a
-- reservation of the page is less than an hour old. Then, in one subtransaction: 0247's
-- prepare for p_run_id, unchanged, which consumes the confirmation and marks that debate; then every other debate of the list locked by
-- 0247's lock helper and marked as 0247 marks a debate's digs (four refs in the tombstone registry, the audit binding under the same grant
-- and session and at the same instant, the cleanup intent, the attestation secret deleted), so 0247's resume and finalize finish each one.
-- A lock not free answers CONTENDED and any other failure DIGS_UNRESOLVED with a code, both with everything undone. Answers 0247's rows,
-- or NOT_FOUND, RUNNING, CONTENDED, DIGS_UNRESOLVED.
CREATE OR REPLACE FUNCTION erasure_held_copy.prepare_copy_erasure(p_publication_ref uuid, p_run_id uuid, p_user_id uuid, p_owner_ref uuid,
  p_session_id uuid, p_grant_token_hash text)
RETURNS TABLE(outcome text, erasure_id uuid, failure_code text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_chain uuid[];
  v_base uuid[];
  v_runs uuid[];
  v_copy uuid;
  v_outcome text;
  v_erasure_id uuid;
  v_grant_id uuid;
  v_marked_at timestamptz;
  v_audit_token uuid;
  v_digs uuid[];
  v_dig uuid;
  v_attempt integer;
  v_request_ref uuid;
  v_audit_id uuid;
  v_audit_actor_ref uuid;
  v_audit_target_ref uuid;
  v_cleanup_publication_refs uuid[];
  v_failure text;
BEGIN
  IF p_publication_ref IS NULL OR p_run_id IS NULL OR p_owner_ref IS NULL THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  v_chain := core.private_erasure_run_chain(p_run_id);
  -- 0178's preauthorization (0178:1329-1361), as 0247 and 0248 repeat it: nothing is locked before it answers.
  IF NOT EXISTS (
    SELECT 1
    FROM identity."user" AS account
    JOIN identity.session AS session
      ON session.user_id=account.user_id
     AND session.session_id=p_session_id
    JOIN identity.step_up_grant AS step_grant
      ON step_grant.user_id=account.user_id
     AND step_grant.session_id=session.session_id
    WHERE account.user_id=p_user_id
      AND account.owner_ref=p_owner_ref
      AND account.state='active'
      AND session.revoked_at IS NULL
      AND session.idle_expires_at>v_now
      AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>GREATEST(v_now,clock_timestamp())
      AND step_grant.token_hash=p_grant_token_hash
      AND step_grant.action='DELETE_PRIVATE_DEBATE'
      AND step_grant.target_run_id=ANY(v_chain)
      AND step_grant.target_account_id IS NULL
      AND step_grant.consumed_at IS NULL
      AND step_grant.issued_at<=v_now
      AND step_grant.expires_at>v_now
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq ASC LIMIT 1
      )
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq DESC LIMIT 1
      )
  ) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  -- The person's lock on the page, then each copy's, as every door of the copy takes them.
  PERFORM pg_advisory_xact_lock(hashtextextended('held_copy:page:'||p_owner_ref::text||':'||p_publication_ref::text,0));
  FOR v_copy IN SELECT copy.copy_id FROM held_copy.copy AS copy WHERE copy.owner_ref=p_owner_ref AND copy.publication_ref=p_publication_ref
      ORDER BY copy.copy_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('held_copy:copy:'||v_copy::text,0));
  END LOOP;
  -- Every debate that hangs on the person's copies of the page: each dig of every copy of theirs on it (live, or marked and still waiting
  -- for its runs), each stray, each run made for a reservation of theirs on it; then, as 0247 would take them for each, its re-admission
  -- chain and every dig made from any of them (an ordinary or carry-on dig made under a copy's dig too), at every level.
  v_base := ARRAY(
    SELECT listed.run_id FROM (
      SELECT dig.dig_run_id AS run_id, copy.made_at AS at, dig.dig_order AS position FROM held_copy.dig AS dig
        JOIN held_copy.copy AS copy ON copy.copy_id=dig.copy_id
      WHERE copy.owner_ref=p_owner_ref AND copy.publication_ref=p_publication_ref AND dig.owner_ref=p_owner_ref
      UNION ALL
      SELECT stray.run_id, stray.recorded_at, 0 FROM held_copy.stray AS stray
      WHERE stray.owner_ref=p_owner_ref AND stray.publication_ref=p_publication_ref
      UNION ALL
      SELECT reservation.run_id, reservation.reserved_at, 0 FROM held_copy.reservation AS reservation
      WHERE reservation.owner_ref=p_owner_ref AND reservation.publication_ref=p_publication_ref
        AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id=reservation.run_id)
    ) AS listed ORDER BY listed.at, listed.position, listed.run_id);
  IF NOT EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE chain.run_id=ANY(v_base)) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  v_runs := ARRAY(SELECT DISTINCT expanded.run_id FROM (
      SELECT base.run_id FROM unnest(v_base) AS base(run_id)
      UNION SELECT chained.run_id FROM unnest(v_base) AS base(run_id) CROSS JOIN LATERAL unnest(core.private_erasure_run_chain(base.run_id)) AS chained(run_id)
    ) AS expanded ORDER BY expanded.run_id);
  v_runs := ARRAY(SELECT DISTINCT expanded.run_id FROM unnest(v_runs || erasure_digs.private_erasure_dig_runs(v_runs,p_owner_ref)) AS expanded(run_id)
    ORDER BY expanded.run_id);
  -- Only what 0247 itself would erase as a dig: a run marked a dig, never published, no public contribution, the person's from its first
  -- ownership event to its last. Anything else is never reached through the copy's Delete.
  v_runs := ARRAY(SELECT listed.run_id FROM unnest(v_runs) AS listed(run_id)
    WHERE EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id=listed.run_id)
      AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id=listed.run_id)
      AND NOT EXISTS (SELECT 1 FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id=listed.run_id)
      AND NOT EXISTS (SELECT 1 FROM core.run_visibility_event AS event WHERE event.run_id=listed.run_id AND event.state='PUBLISHED')
      AND p_owner_ref=(SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id=listed.run_id ORDER BY event.at_seq ASC LIMIT 1)
      AND p_owner_ref=(SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id=listed.run_id ORDER BY event.at_seq DESC LIMIT 1)
    ORDER BY listed.run_id);
  IF NOT EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE chain.run_id=ANY(v_runs)) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  -- RUNNING, and nothing marked: a run of any of them still working (its work not ended, not paused at the month wall, not superseded by
  -- a re-admission), a turn of the copy's line with no row yet, or a reservation of the page less than an hour old.
  IF EXISTS (SELECT 1 FROM unnest(v_runs) AS listed(run_id)
      WHERE (EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id=listed.run_id AND work.state NOT IN ('DONE','FAILED'))
          AND NOT COALESCE((SELECT pause.kind='PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id=listed.run_id
            ORDER BY pause.event_no DESC LIMIT 1), false)
          AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS superseded WHERE superseded.old_run_id=listed.run_id))
        OR EXISTS (SELECT 1 FROM held_copy.turn AS turn WHERE turn.run_id=listed.run_id
          AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id=turn.update_id)))
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref=p_owner_ref AND waiting.publication_ref=p_publication_ref
      AND waiting.reserved_at>clock_timestamp()-interval '1 hour') THEN
    RETURN QUERY SELECT 'RUNNING'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  BEGIN
    SELECT delegated.outcome,delegated.erasure_id INTO v_outcome,v_erasure_id
    FROM erasure_digs.prepare_private_run_erasure_with_digs(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash) AS delegated;
    IF v_outcome='PREPARED' THEN
      BEGIN
        -- The grant that prepare consumed and the instant it marked the named debate, read from the binding it just wrote.
        SELECT binding.grant_id,binding.created_at INTO v_grant_id,v_marked_at
        FROM identity.private_erasure_audit_binding AS binding
        WHERE binding.request_ref=v_erasure_id AND binding.user_id=p_user_id AND binding.session_id=p_session_id
          AND binding.consumed_at IS NULL AND binding.run_id=ANY(v_chain);
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_ERASURE_BINDING_UNRESOLVED';
        END IF;
        SELECT account.audit_token INTO v_audit_token FROM identity."user" AS account WHERE account.user_id=p_user_id;
        -- 0247's prepare marked the confirmed debate's chain and the digs made from it; the rest are marked here, each once.
        v_digs := ARRAY(SELECT listed.run_id FROM unnest(v_runs) AS listed(run_id) WHERE listed.run_id<>ALL(v_chain)
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id=listed.run_id));
        v_digs := erasure_digs.private_erasure_lock_digs(v_chain,v_digs,p_owner_ref);
        FOREACH v_dig IN ARRAY v_digs LOOP
          SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref),ARRAY[]::uuid[])
          INTO v_cleanup_publication_refs
          FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id=v_dig;
          v_attempt := 0;
          LOOP
            v_attempt := v_attempt+1;
            IF v_attempt>8 THEN
              RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_ERASURE_REFS_EXHAUSTED';
            END IF;
            v_request_ref := gen_random_uuid();
            v_audit_id := gen_random_uuid();
            v_audit_actor_ref := gen_random_uuid();
            v_audit_target_ref := gen_random_uuid();
            CONTINUE WHEN (SELECT count(DISTINCT value) FROM unnest(ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ]) AS value)<>4 OR ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ] && (ARRAY[
              p_run_id,p_user_id,p_owner_ref,p_session_id,v_grant_id,v_audit_token
            ]||v_chain||v_runs);
            BEGIN
              INSERT INTO core.publication_ref_tombstone(ref,ref_kind,created_at) VALUES
                (v_request_ref,'private_erasure_request',v_marked_at),
                (v_audit_id,'private_erasure_audit_id',v_marked_at),
                (v_audit_actor_ref,'private_erasure_audit_actor',v_marked_at),
                (v_audit_target_ref,'private_erasure_audit_target',v_marked_at);
              INSERT INTO identity.private_erasure_audit_binding(
                request_ref,user_id,session_id,run_id,grant_id,audit_id,
                audit_actor_ref,audit_target_ref,created_at
              ) VALUES (
                v_request_ref,p_user_id,p_session_id,v_dig,v_grant_id,v_audit_id,
                v_audit_actor_ref,v_audit_target_ref,v_marked_at
              );
              INSERT INTO serve.private_run_key_cleanup_intent(
                request_ref,user_id,run_id,requested_at,cleanup_publication_refs
              ) VALUES (v_request_ref,p_user_id,v_dig,v_marked_at,v_cleanup_publication_refs);
              DELETE FROM core.run_content_attestation_secret WHERE run_id=v_dig;
              IF NOT FOUND THEN
                RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED';
              END IF;
              EXIT;
            EXCEPTION WHEN unique_violation THEN
              NULL;
            END;
          END LOOP;
        END LOOP;
        -- The page's reservations whose run exists go with it (their runs are marked above). One whose run is not made yet stays until its
        -- week is out, so a run made late still finds it and is kept as a stray rather than on nothing.
        DELETE FROM held_copy.reservation AS waiting WHERE waiting.owner_ref=p_owner_ref AND waiting.publication_ref=p_publication_ref
          AND (EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id=waiting.run_id)
            OR waiting.reserved_at<clock_timestamp()-interval '7 days');
      EXCEPTION
        WHEN lock_not_available THEN RAISE;
        WHEN deadlock_detected OR serialization_failure THEN
          RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='PRIVATE_COPY_ERASURE_CLASH';
        WHEN OTHERS THEN
          v_failure := CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
      END;
      IF v_failure IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='DG257', MESSAGE=v_failure;
      END IF;
    END IF;
  EXCEPTION
    WHEN lock_not_available THEN
      RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,NULL::text; RETURN;
    WHEN SQLSTATE 'DG257' THEN
      RETURN QUERY SELECT 'DIGS_UNRESOLVED'::text,NULL::uuid,SQLERRM; RETURN;
  END;
  RETURN QUERY SELECT v_outcome,v_erasure_id,NULL::text;
END;
$$;

-- 8. One owner, then the grants ---------------------------------------------------------------------------------------------------
-- The new tables and held_copy functions are the owner's of 0256's (the owner of 0137's contributions). The erasure schema and its
-- function stay the migration executor's, as 0248's are, which owns 0247's prepare and lock helper and reads the copy's rows it deletes.
-- n1: reviewed gives only this step's five new tables and eighteen new held_copy functions the owner of 0256's objects; touches no earlier object
DO $private_copy_way_out_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.reservation', 'held_copy.stray', 'held_copy.dig_end', 'held_copy.reopen', 'held_copy.trouble'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['held_copy.guard_reservation()', 'held_copy.end_reopenable(text,text,smallint)',
    'held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)', 'held_copy.settle_reservation(uuid)', 'held_copy.join_reserved(uuid,uuid,uuid)',
    'held_copy.release_reservation(uuid,uuid)', 'held_copy.reopen_dig(uuid,uuid,uuid)', 'held_copy.read_own_page(uuid,uuid)',
    'held_copy.record_end(uuid,text,text)', 'held_copy.read_round(uuid)', 'held_copy.read_reopened(timestamptz,integer)', 'held_copy.note_trouble(uuid)',
    'held_copy.readmitted_from(uuid)', 'held_copy.is_copy_dig(uuid)', 'held_copy.join_bound(uuid)', 'held_copy.read_bound(timestamptz,integer)',
    'held_copy.clear_trouble(uuid)', 'held_copy.read_data_export_way_out(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_way_out_owner$;

REVOKE ALL ON held_copy.reservation, held_copy.stray, held_copy.dig_end, held_copy.reopen, held_copy.trouble
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION held_copy.guard_reservation(), held_copy.end_reopenable(text,text,smallint), held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid),
  held_copy.settle_reservation(uuid), held_copy.join_reserved(uuid,uuid,uuid), held_copy.release_reservation(uuid,uuid), held_copy.reopen_dig(uuid,uuid,uuid),
  held_copy.read_own_page(uuid,uuid), held_copy.record_end(uuid,text,text), held_copy.read_round(uuid), held_copy.read_reopened(timestamptz,integer),
  held_copy.note_trouble(uuid), held_copy.readmitted_from(uuid), held_copy.is_copy_dig(uuid), held_copy.join_bound(uuid),
  held_copy.read_bound(timestamptz,integer), held_copy.clear_trouble(uuid), held_copy.read_data_export_way_out(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.join_reserved(uuid,uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.release_reservation(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.reopen_dig(uuid,uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_own_page(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.record_end(uuid,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_round(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_reopened(timestamptz,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.note_trouble(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.is_copy_dig(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.join_bound(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_bound(timestamptz,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.clear_trouble(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_data_export_way_out(uuid,uuid) TO debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text) TO debateai_erasure_runtime;

-- 9. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- The new tables and held_copy functions share 0256's owner, who may do their work; each definer has the pinned path. The billing role
-- may run the API's five, the cross-account marker the runner's eight, the export worker its reader, the erasure login the copy's Delete; no
-- other login any of them,
-- and no login a helper or any right on a table. Each table carries its truncate guard and its insert-only guard; the ends, re-opens and
-- troubles go with their dig, a stray with its run. The erasure schema and its one function are the migration executor's, which may run
-- 0247's prepare and lock helper and read and delete the copy's rows; the schema holds no table.
DO $private_copy_way_out_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_executor oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname = current_user);
  v_api text[] := ARRAY['held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)', 'held_copy.join_reserved(uuid,uuid,uuid)', 'held_copy.release_reservation(uuid,uuid)',
    'held_copy.reopen_dig(uuid,uuid,uuid)', 'held_copy.read_own_page(uuid,uuid)'];
  v_runner text[] := ARRAY['held_copy.record_end(uuid,text,text)', 'held_copy.read_round(uuid)', 'held_copy.read_reopened(timestamptz,integer)',
    'held_copy.note_trouble(uuid)', 'held_copy.is_copy_dig(uuid)', 'held_copy.join_bound(uuid)', 'held_copy.read_bound(timestamptz,integer)',
    'held_copy.clear_trouble(uuid)'];
  v_export text[] := ARRAY['held_copy.read_data_export_way_out(uuid,uuid)'];
  v_helpers text[] := ARRAY['held_copy.guard_reservation()', 'held_copy.end_reopenable(text,text,smallint)', 'held_copy.settle_reservation(uuid)',
    'held_copy.readmitted_from(uuid)'];
  v_tables text[] := ARRAY['held_copy.reservation', 'held_copy.stray', 'held_copy.dig_end', 'held_copy.reopen', 'held_copy.trouble'];
  v_entry text := 'erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)';
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 13
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 46
    OR NOT has_function_privilege(v_owner, 'held_copy.mark_finished(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'held_copy.read_own_copy(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'held_copy.page_state(uuid)', 'EXECUTE')
    OR NOT has_table_privilege(v_owner, 'identity.public_update_ref', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'core.run_supersession', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'core.run', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')
    OR pg_catalog.to_regnamespace('erasure_held_copy') IS NULL
    OR (SELECT namespace.nspowner FROM pg_catalog.pg_namespace AS namespace WHERE namespace.oid = pg_catalog.to_regnamespace('erasure_held_copy')) <> v_executor
    OR NOT has_schema_privilege('debateai_erasure_runtime', pg_catalog.to_regnamespace('erasure_held_copy'), 'USAGE')
    OR has_schema_privilege('debateai_runtime', pg_catalog.to_regnamespace('erasure_held_copy'), 'USAGE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS relation WHERE relation.relnamespace = pg_catalog.to_regnamespace('erasure_held_copy'))
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS procedure WHERE procedure.pronamespace = pg_catalog.to_regnamespace('erasure_held_copy')) <> 1
    OR NOT has_function_privilege(v_executor, 'erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)', 'EXECUTE')
    OR NOT has_function_privilege(v_executor, 'erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_executor, 'erasure_digs.private_erasure_dig_runs(uuid[],uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_executor, 'core.private_erasure_run_chain(uuid)', 'EXECUTE')
    OR NOT has_schema_privilege(v_executor, pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR NOT has_table_privilege(v_executor, 'held_copy.copy', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.dig', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.stray', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.turn', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.line_update', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.reservation', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'held_copy.reservation', 'DELETE')
    OR NOT has_table_privilege(v_executor, 'core.run_supersession', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'identity.dig_run', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'identity.public_contribution', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'serve.publication_snapshot', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'core.run_visibility_event', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'identity.run_pause_event', 'SELECT')
    OR NOT has_column_privilege(v_executor, 'core.work_item', 'state', 'SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_api || v_runner || v_export || v_helpers LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner
          AND (procedure.prosecdef OR v_signature = 'held_copy.guard_reservation()')
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT'; END IF;
    END LOOP;
    IF has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_api))
      OR has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner))
      OR has_function_privilege('debateai_data_export_worker', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_export)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
    END IF;
  END LOOP;
  IF pg_catalog.to_regprocedure(v_entry) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
      WHERE procedure.oid = pg_catalog.to_regprocedure(v_entry) AND procedure.proowner = v_executor AND procedure.prosecdef
        AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp'])
    OR NOT has_function_privilege('debateai_erasure_runtime', v_entry, 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_publication_cleanup',
    'debateai_content_provision', 'debateai_replay', 'debateai_billing_runtime', 'debateai_rls_all_accounts', 'debateai_data_export_worker'] LOOP
    IF has_function_privilege(v_role, v_entry, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT'; END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY v_tables LOOP
    IF (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_signature)) <> v_owner
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_signature))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'guard_record'
        AND t.tgfoid = (CASE WHEN v_signature IN ('held_copy.reservation', 'held_copy.trouble') THEN 'held_copy.guard_reservation()'
          ELSE 'held_copy.guard_record()' END)::regprocedure
        AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF has_table_privilege(v_role, v_signature, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.stray'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_WAY_OUT_0261_DRIFT';
  END IF;
END $private_copy_way_out_contract$;
