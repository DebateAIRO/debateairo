-- 0265 · A private copy when its public debate is hidden or closed, and two defects of the copy's digs (migrations/lineage/README.md "A private
-- copy when its public debate is hidden or closed (0265)").
--
-- Plain words. A person on a paid plan may keep their digs on a public debate private, on their own copy of that debate (0256, 0262). This
-- step decides what happens to that copy while the team reviews the public debate, and when the debate is closed for good.
--   - Closed for good also means the team decided the debate stays hidden (0157's DECIDE, which writes no review row). While the debate is
--     hidden and a decision was taken during that hide, the copy reads as closed for good; a later REPUBLISH opens it again.
--   - While the debate is hidden for a review no work goes on for a copy of it: the runner's doors answer HIDDEN and write nothing, and the
--     runner waits, with no give-up clock, until the review ends. The copy's Delete answers UNDER_REVIEW and spends nothing.
--   - When the debate is closed for good, a dig of a copy is closed cleanly: each of its turns left with no row gets a FAILED row whose code
--     says the page was closed, its round gets its end and its end mark, and its give-up clock goes. Before this step such a turn kept the
--     copy "running" for ever, so its Delete never went through.
--   - When a review changed the public debate (a sentence corrected, a dig removed or put back, a report hidden) after a dig's material was
--     sealed, the dig never goes on with the old material, and the copy's doors refuse a write built from it (REVIEWED): its round ends with
--     a code that says so, and its "try again" compares the page as it reads now with that material. The same words: the material counts
--     as read now (a check row) and what was paid is replayed. Other words: new material is sealed, a row of its own beside the old one,
--     which stays as it is.
--   - A round the page ended (closed for good, or reviewed) uses up none of the person's two retries; a dig may run seven rounds in all.
--     A page closed for good and then opened again lets the person try such a dig again.
--   - A dig of a page under review is not listed for the runner's sweep, so waiting digs never stop the others.
--   - Two runner processes never advance the same dig at once: a dig is advanced only under a hold that ends by itself after two hours.
--   - A dig's own rewrite on a copy whose checker could never be asked is kept, marked "not checked", as 0260 allows on the public page.
--
--   held_copy.page_state(uuid)                     0256's, word for word, but a debate hidden with a decision taken during that hide answers
--                                                  TAKEN_DOWN.
--   held_copy.take_turn, record_update,            0256's, word for word, each with one more answer: HIDDEN while the debate is hidden for a
--   record_answer, record_input                    review (nothing written); all but record_input also REVIEWED when the dig's material is
--                                                  out of date; take_turn takes seven attempts. record_update hands its work to
--                                                  record_update_with_check.
--   held_copy.mark_deleted(uuid)                   0256's, word for word, and it also takes the copy's fresh material and its checks.
--   held_copy.read_unfinished, read_reopened       0256's and 0262's, word for word, without the digs of a page under review.
--   held_copy.reopen_dig, read_own_page            0262's, word for word, counting retries without the rounds the page ended.
--   turn_attempt_check, dig_end_round_check,       0256's and 0262's, widened to seven attempts and rounds 0 to 6.
--   reopen_round_check, trouble_round_check
--   held_copy.take_down(uuid)                      0256's, unchanged, but no longer the runner's login's to run.
--   erasure_held_copy.prepare_copy_erasure(...)    0262's, word for word, with one more answer: UNDER_REVIEW while the debate is hidden for a
--                                                  review (nothing marked, the confirmation unused).
--   held_copy.line_update.not_checked              the code that kept a dig's own rewrite's checker from ever being asked, or NULL;
--   line_update_outcome_shape                      0256's rule with "names its checker" read as "names its checker, or is marked not checked,
--                                                  never both", a mark only on a row kept with a reservation (0260's rule).
--   held_copy.record_update_with_check(...)        0256's writer of a row of the copy's line with the mark, only on a dig's own turn (step 0).
--   held_copy.fresh_material                       material sealed again after a review changed the page, beside the dig's first material.
--   held_copy.record_fresh_material(...)           the API's: seals it, only when a review changed the page after the dig's newest material.
--   held_copy.read_newest_material(uuid)           the runner's: the dig's newest material, and whether a review changed the page after it.
--   held_copy.material_reviewed(uuid,timestamptz)  helpers: whether a review changed the page after a moment, whether a dig's material is out
--   held_copy.dig_material_reviewed(uuid)          of date, and how many retries a dig's earlier rounds used up.
--   held_copy.retries_used(uuid,smallint)
--   held_copy.material_check                       the API's checks that the page still gives a dig's newest material word for word.
--   held_copy.read_own_newest_material(uuid,uuid), the API's, inside the person's own request: the dig's newest material to compare, and the
--   confirm_material(uuid,uuid,uuid,integer)       confirmation that the page gives it word for word; both doors that seal or confirm
--                                                  material refuse when a review step came after the page was read (text_revision).
--   held_copy.text_revision(uuid),                 helpers: the page's newest review step that can change text, and its newest REPUBLISH.
--   review_ended_at(uuid)
--   held_copy.note_trouble, read_round             0262's, word for word, but a round's give-up clock never counts the time a review took.
--   held_copy.close_dig(uuid)                      the runner's: a dig closed cleanly when its page is closed for good, or when a review
--                                                  changed the page after its material.
--   held_copy.read_closed_owed(integer)            the runner's: the digs on pages closed for good still owed that close.
--   held_copy.dig_hold, take_dig_hold(uuid,uuid),  the hold one runner takes on a dig before advancing it, and gives back after.
--   release_dig_hold(uuid,uuid)
--   held_copy.read_own_copy_digs(uuid,uuid[])      the API's, inside the person's own request: which of a page of their runs are digs of a copy
--                                                  of theirs (or reserved for one), and the public debate each belongs to, so their list
--                                                  never shows such a dig as a debate of its own.
-- Codes, ids and times only: no question, answer, path or page text is read or written in the clear here.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates seven functions of 0256 (page_state, take_turn, record_update, record_answer, record_input, mark_deleted,
--                   read_unfinished) and six of 0262 (read_reopened, reopen_dig, read_own_page, note_trouble, read_round,
--                   erasure_held_copy.prepare_copy_erasure) in
--                   place, takes 0256's take_down from the runner's login, adds a column with its CHECK to 0256's held_copy.line_update,
--                   swaps its line_update_outcome_shape for a looser one and widens four round and attempt CHECKs of 0256's and 0262's tables;
--                   0256's and 0262's postconditions digest those objects whole, so both are declared as amended (amendsPostconditionsOf), and a release that does not know this
--                   step refuses the database (AMENDMENT_BINDING_DRIFT) and never runs beside it. The private copy is switched off
--                   (PRIVATE_COPY_OFFERED) in the release before, and every row it could write still meets the rules.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0256: no login has any right on the new tables; the API's new functions answer only inside
--                   the person's own signed-in request.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT by name, DROP
-- TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, CREATE OR REPLACE FUNCTION, core.install_truncate_guard (idempotent, 0056).

-- 1. Closed for good ---------------------------------------------------------------------------------------------------------------
-- 0256's page_state, word for word, with one more rule: a debate hidden for a review whose hide carries a decision (0157's
-- identity.moderation_decision, taken while the debate was held, so at or after the newest HIDE's revision) stays hidden for good:
-- TAKEN_DOWN. Only a REPUBLISH ends a hide (0157), so a later REPUBLISH answers OPEN again.
CREATE OR REPLACE FUNCTION held_copy.page_state(p_publication_ref uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_root uuid := core.run_of_publication(p_publication_ref);
BEGIN
  -- The debate's newest visibility event, read whole: 0150's readers count a hidden page as not published, and a hidden page is closed,
  -- not gone.
  IF v_root IS NULL OR NOT COALESCE((SELECT event.state = 'PUBLISHED' AND event.publication_ref = p_publication_ref
      FROM core.run_visibility_event AS event WHERE event.run_id = v_root ORDER BY event.at_seq DESC LIMIT 1), false) THEN
    RETURN 'TAKEN_DOWN';
  END IF;
  IF identity.public_review_held(p_publication_ref) THEN
    -- The team decided, during this hide, that the debate stays hidden: closed for good.
    IF EXISTS (SELECT 1 FROM identity.moderation_decision AS decision WHERE decision.publication_ref = p_publication_ref
        AND decision.revision >= (SELECT pg_catalog.max(event.revision) FROM identity.public_review_event AS event
          WHERE event.publication_ref = p_publication_ref AND event.action = 'HIDE')) THEN
      RETURN 'TAKEN_DOWN';
    END IF;
    RETURN 'UNDER_REVIEW';
  END IF;
  RETURN 'OPEN';
END;
$$;

-- 2. A dig's own rewrite kept unchecked ---------------------------------------------------------------------------------------------
-- 0260's mark on 0256's row: a written row names its checker or is marked not checked, never both, and only a row kept with a reservation
-- is marked. Everything else in 0256's rule stays as it was. Validated: every stored row names its checker and none is marked.
ALTER TABLE held_copy.line_update ADD COLUMN IF NOT EXISTS not_checked text NULL;
ALTER TABLE held_copy.line_update DROP CONSTRAINT IF EXISTS line_update_not_checked_check;
ALTER TABLE held_copy.line_update ADD CONSTRAINT line_update_not_checked_check CHECK (not_checked IS NULL OR not_checked ~ '^[A-Z][A-Z0-9_]{0,95}$');
ALTER TABLE held_copy.line_update DROP CONSTRAINT IF EXISTS line_update_outcome_shape;
ALTER TABLE held_copy.line_update ADD CONSTRAINT line_update_outcome_shape CHECK (
  (outcome = 'FAILED') = (failure_code IS NOT NULL)
  AND (outcome = 'FAILED') = (fate_after IS NULL)
  AND (outcome = 'FAILED') = (content_ciphertext IS NULL)
  AND (outcome = 'FAILED') = (changed IS NULL)
  AND (outcome = 'FAILED' OR (rounds >= 1 AND writer_lineage IS NOT NULL AND (checker_lineage IS NULL) = (not_checked IS NOT NULL)))
  AND (not_checked IS NULL OR outcome = 'READY_WITH_RESERVATION'));

-- 2b. More rounds for ends the page caused ------------------------------------------------------------------------------------------
-- A round that ended because of the page (closed for good, or reviewed after the dig's material) never had its try, so it uses up none of
-- the person's two retries (held_copy.reopen_dig). Each re-open is one more attempt at a step, so a dig may now run seven rounds at most
-- (rounds 0 to 6, attempts 1 to 7) instead of three; every other rule of the four CHECKs stays. Validated: every stored row is within the
-- old, narrower bounds. 0262's note above held_copy.dig_end ("round n (1 or 2)") now reads: round n (1 to 6) is the one its n-th re-open began.
ALTER TABLE held_copy.turn DROP CONSTRAINT IF EXISTS turn_attempt_check;
ALTER TABLE held_copy.turn ADD CONSTRAINT turn_attempt_check CHECK (attempt BETWEEN 1 AND 7);
ALTER TABLE held_copy.dig_end DROP CONSTRAINT IF EXISTS dig_end_round_check;
ALTER TABLE held_copy.dig_end ADD CONSTRAINT dig_end_round_check CHECK (round BETWEEN 0 AND 6);
ALTER TABLE held_copy.reopen DROP CONSTRAINT IF EXISTS reopen_round_check;
ALTER TABLE held_copy.reopen ADD CONSTRAINT reopen_round_check CHECK (round BETWEEN 1 AND 6);
ALTER TABLE held_copy.trouble DROP CONSTRAINT IF EXISTS trouble_round_check;
ALTER TABLE held_copy.trouble ADD CONSTRAINT trouble_round_check CHECK (round BETWEEN 0 AND 6);

-- 3. Material sealed again after a review, and the hold on a dig ---------------------------------------------------------------------
-- What a dig's AI reads, sealed again by the API under the dig's key after a review changed the public debate following the dig's newest
-- material. Insert only, under 0256's guard as it is; its rows go with the copy's Delete mark, the dig, or the account.
CREATE TABLE IF NOT EXISTS held_copy.fresh_material (
  material_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT fresh_material_content_size CHECK (octet_length(content_ciphertext::text) <= 4194304),
  content_attestation bytea NOT NULL,
  CONSTRAINT fresh_material_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS fresh_material_dig ON held_copy.fresh_material (run_id, recorded_at);
CREATE INDEX IF NOT EXISTS fresh_material_owner ON held_copy.fresh_material (owner_ref);
SELECT core.install_truncate_guard('held_copy.fresh_material');
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON held_copy.fresh_material;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON held_copy.fresh_material
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('material_id');
DROP TRIGGER IF EXISTS guard_record ON held_copy.fresh_material;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.fresh_material FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- One runner's hold on a dig while it advances it: who holds it (a fresh id per pass) and until when, two hours at most, so a hold left by a
-- runner that stopped ends by itself. Never changed: the takers below delete one and write the next (0262's guard, as for a round's
-- trouble clock); it goes with its dig and its account.
CREATE TABLE IF NOT EXISTS held_copy.dig_hold (
  run_id uuid PRIMARY KEY,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  holder uuid NOT NULL,
  taken_at timestamptz NOT NULL,
  held_until timestamptz NOT NULL,
  CONSTRAINT dig_hold_bounded CHECK (held_until > taken_at AND held_until <= taken_at + interval '2 hours'),
  CONSTRAINT dig_hold_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dig_hold_owner ON held_copy.dig_hold (owner_ref);
SELECT core.install_truncate_guard('held_copy.dig_hold');
DROP TRIGGER IF EXISTS guard_record ON held_copy.dig_hold;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.dig_hold FOR EACH ROW EXECUTE FUNCTION held_copy.guard_reservation();

-- The API's check, on a dig's "try again" after a review, that the page as it reads now gives the dig's newest material word for word (a
-- digest of the opened text, compared where it is open): from then on that material counts as read at the moment of the check, so the
-- next round goes on from what is already paid for. Ids and times only. Insert only, under 0256's guard as it is; it goes with the copy's
-- Delete mark, the dig and the account.
CREATE TABLE IF NOT EXISTS held_copy.material_check (
  check_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  material_id uuid NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT material_check_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS material_check_dig ON held_copy.material_check (run_id, checked_at);
CREATE INDEX IF NOT EXISTS material_check_owner ON held_copy.material_check (owner_ref);
SELECT core.install_truncate_guard('held_copy.material_check');
DROP TRIGGER IF EXISTS guard_record ON held_copy.material_check;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.material_check FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- Whether a review changed what the public debate shows after a moment: a sentence corrected, a dig removed or put back, a report hidden.
-- A hide and its REPUBLISH alone change nothing a dig's AI reads. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.material_reviewed(p_publication_ref uuid, p_since timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.public_review_event AS event WHERE event.publication_ref = p_publication_ref
    AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT') AND event.recorded_at > p_since)
$$;

-- The newest review step of a page that can change what it shows (its revision; 0 when none): what the API read the page at, so a door that
-- seals or confirms material after a later such step refuses it. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.text_revision(p_publication_ref uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.max(event.revision), 0) FROM identity.public_review_event AS event WHERE event.publication_ref = p_publication_ref
    AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT')
$$;

-- Whether a dig's material is out of date: a review changed the page after the newest of its material's moments (its first material, one
-- sealed again, or the newest check that found the page saying the same). False for a dig with no material. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.dig_material_reviewed(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((SELECT held_copy.material_reviewed(copy.publication_ref, moment.at)
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    CROSS JOIN LATERAL (SELECT pg_catalog.max(sealed.at) AS at FROM (
        SELECT material.recorded_at AS at FROM held_copy.material AS material WHERE material.run_id = dig.dig_run_id
        UNION ALL SELECT fresh.recorded_at FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = dig.dig_run_id
        UNION ALL SELECT checked.checked_at FROM held_copy.material_check AS checked WHERE checked.run_id = dig.dig_run_id) AS sealed) AS moment
    WHERE dig.dig_run_id = p_run_id AND moment.at IS NOT NULL), false)
$$;

-- How many of a dig's retries its rounds before p_round used up: each round that ended with something missing for a reason of the dig's
-- own, never one the page caused (closed for good, or reviewed after the dig's material). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.retries_used(p_run_id uuid, p_round smallint) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.count(*)::smallint FROM held_copy.dig_end AS ended WHERE ended.run_id = p_run_id AND ended.round < p_round
    AND ended.failure_code IS NOT NULL AND ended.failure_code NOT IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED')
$$;

-- 4. The copy's doors while the debate is hidden for a review ------------------------------------------------------------------------
-- 0256's mark_deleted, word for word, with the copy's fresh material and its checks taken too.
CREATE OR REPLACE FUNCTION held_copy.mark_deleted(p_copy_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE held_copy.copy SET deleted_at = pg_catalog.clock_timestamp(), deleted_xid = pg_catalog.pg_current_xact_id()
  WHERE copy_id = p_copy_id AND deleted_at IS NULL;
  DELETE FROM held_copy.answer WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.turn WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.input WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.material WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.fresh_material WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.material_check WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.finished WHERE copy_id = p_copy_id;
  PERFORM identity.open_forget_scope('dig_picks');
  DELETE FROM identity.dig_pick_set AS picked WHERE picked.run_id IN (SELECT dig.dig_run_id FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id);
  PERFORM identity.close_forget_scope('dig_picks');
END;
$$;

-- 0256's record_input, word for word, with one more answer: HIDDEN while the debate is hidden for a review (nothing written; the runner
-- rebuilds the dig's own paths from its stored result once the review ends).
CREATE OR REPLACE FUNCTION held_copy.record_input(p_run_id uuid, p_work_item_id text, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_work_item_id IS NULL OR p_content IS NULL OR p_attestation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NOT NULL) THEN RETURN 'DELETED'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM v_dig.owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state((SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id)) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF held_copy.page_state((SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id)) = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.input AS input WHERE input.dig_run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  INSERT INTO held_copy.input (dig_run_id, run_id, copy_id, owner_ref, work_item_id, content_ciphertext, content_attestation)
  VALUES (p_run_id, p_run_id, v_dig.copy_id, v_dig.owner_ref, p_work_item_id, p_content, p_attestation);
  RETURN 'RECORDED';
END;
$$;

-- 0256's take_turn, word for word, with two more answers and seven attempts in place of three (one more for each round the page ended):
-- HIDDEN while the debate is hidden for a review (no turn taken, and a turn taken before the hide is not answered ALREADY either, so nothing
-- is composed for it until the review ends), and REVIEWED when a review changed the page after the dig's material (nothing taken: the
-- runner ends the round as reviewed).
CREATE OR REPLACE FUNCTION held_copy.take_turn(p_update_id uuid, p_run_id uuid, p_parent_run_id uuid, p_position_ref text, p_kind text,
  p_climb_step smallint, p_cause_kind text, p_cause_id uuid, p_attempt smallint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_turn held_copy.turn%ROWTYPE;
BEGIN
  IF p_update_id IS NULL OR p_run_id IS NULL OR p_parent_run_id IS NULL OR p_run_id = p_parent_run_id
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'
    OR p_kind IS NULL OR p_kind NOT IN ('CLIMB','DIG') OR p_climb_step IS NULL OR p_climb_step NOT BETWEEN 0 AND 10
    OR p_cause_kind IS NULL OR p_cause_kind NOT IN ('PATH_UPDATE','DIG_SETTLED') OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 7
    OR (p_kind = 'DIG') <> (p_climb_step = 0) OR (p_kind = 'DIG') <> (p_cause_kind = 'DIG_SETTLED')
    OR (p_cause_kind = 'DIG_SETTLED') <> (p_cause_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN 'DELETED'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM v_dig.owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF held_copy.dig_material_reviewed(p_run_id) THEN RETURN 'REVIEWED'; END IF;
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id
    OR (turn.run_id = p_run_id AND turn.climb_step = p_climb_step AND turn.attempt = p_attempt);
  IF FOUND THEN
    IF v_turn.update_id = p_update_id AND v_turn.run_id = p_run_id AND v_turn.parent_run_id = p_parent_run_id
      AND v_turn.position_ref = p_position_ref AND v_turn.climb_step = p_climb_step AND v_turn.attempt = p_attempt THEN
      RETURN 'ALREADY';
    END IF;
    RETURN 'CONFLICT';
  END IF;
  IF p_attempt > 1 AND NOT EXISTS (SELECT 1 FROM held_copy.turn AS before JOIN held_copy.line_update AS written ON written.update_id = before.update_id
      WHERE before.run_id = p_run_id AND before.climb_step = p_climb_step AND before.attempt = p_attempt - 1 AND written.outcome = 'FAILED') THEN
    RETURN 'CONFLICT';
  END IF;
  IF p_kind = 'DIG' THEN
    IF p_parent_run_id <> v_dig.parent_run_id OR p_position_ref <> v_dig.position_ref THEN RETURN 'NOT_A_DIG'; END IF;
  ELSE
    IF p_parent_run_id <> v_copy.root_run_id
      AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS parent WHERE parent.dig_run_id = p_parent_run_id
        AND parent.publication_ref = v_copy.publication_ref AND parent.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(parent.dig_run_id))
      AND NOT EXISTS (SELECT 1 FROM held_copy.dig AS parent WHERE parent.dig_run_id = p_parent_run_id AND parent.copy_id = v_copy.copy_id) THEN
      RETURN 'NOT_A_DIG';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM held_copy.line_update AS below WHERE below.update_id = p_cause_id AND below.run_id = p_run_id AND below.changed) THEN
      RETURN 'NO_CAUSE';
    END IF;
  END IF;
  INSERT INTO held_copy.turn (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, kind, climb_step, attempt, cause_kind, cause_id, copy_version)
  VALUES (p_update_id, p_run_id, v_copy.copy_id, v_dig.owner_ref, p_parent_run_id, p_position_ref, p_kind, p_climb_step, p_attempt, p_cause_kind,
    p_cause_id, v_copy.version);
  RETURN 'TAKEN';
END;
$$;

-- 0256's record_update, word for word, with the mark of a dig's own rewrite served not checked (p_not_checked: the code that kept its
-- checker from ever being asked), allowed only on a dig's own turn (step 0), with no checker, on a row kept with a reservation (22023
-- HELD_COPY_INVALID otherwise, before anything is written), and two more answers: HIDDEN while the debate is hidden for a review (nothing
-- written: the row is made again once the review ends, from what is already paid for when nothing it read changed), and REVIEWED when a
-- review changed the page after the dig's newest material, which the row was built from (nothing written: the runner ends the round as
-- reviewed). The check compares with the dig's newest material's moment, so a hide, a correction and a put-back during one composition are
-- caught at the door.
CREATE OR REPLACE FUNCTION held_copy.record_update_with_check(p_update_id uuid, p_based_on_kind text, p_based_on_id uuid, p_outcome text,
  p_failure_code text, p_changed boolean, p_fate_before text, p_fate_after text, p_writer_lineage jsonb, p_checker_lineage jsonb,
  p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_not_checked text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_turn held_copy.turn%ROWTYPE;
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_front record;
BEGIN
  IF p_update_id IS NULL OR p_artifact_refs IS NULL OR p_based_on_kind IS NULL OR p_based_on_kind NOT IN ('PAGE','HELD')
    OR (p_not_checked IS NOT NULL AND (p_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  IF p_not_checked IS NOT NULL AND v_turn.kind <> 'DIG' THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_turn.copy_id::text, 0));
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = v_turn.run_id;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_turn.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN 'DELETED'; END IF;
  IF identity.web_evidence_run_owner(v_turn.run_id) IS DISTINCT FROM v_dig.owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF held_copy.dig_material_reviewed(v_turn.run_id) THEN RETURN 'REVIEWED'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = p_update_id) THEN RETURN 'ALREADY'; END IF;
  SELECT * INTO v_front FROM held_copy.line_front(v_turn.copy_id, v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
  IF v_front.waiting > 0 THEN RETURN 'WAIT_TURN'; END IF;
  IF v_front.base_kind IS DISTINCT FROM p_based_on_kind OR (p_based_on_kind = 'HELD' AND v_front.base_id IS DISTINCT FROM p_based_on_id)
    OR (p_based_on_kind = 'PAGE' AND p_based_on_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
      WHERE update_row.update_id = p_based_on_id AND update_row.publication_ref = v_copy.publication_ref AND update_row.update_seq <= v_copy.rests_on_seq)) THEN
    RETURN 'BASE_MOVED';
  END IF;
  INSERT INTO held_copy.line_update (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome,
    failure_code, changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation,
    not_checked)
  VALUES (p_update_id, v_turn.run_id, v_turn.copy_id, v_turn.owner_ref, v_turn.parent_run_id, v_turn.position_ref, p_based_on_kind, p_based_on_id,
    p_outcome, p_failure_code, p_changed, p_fate_before, p_fate_after, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs,
    p_content, p_attestation, p_not_checked);
  RETURN 'RECORDED';
END;
$$;

-- 0256's record_update, same arguments and answers, through the writer above with no mark (so HIDDEN while the debate is under review).
CREATE OR REPLACE FUNCTION held_copy.record_update(p_update_id uuid, p_based_on_kind text, p_based_on_id uuid, p_outcome text,
  p_failure_code text, p_changed boolean, p_fate_before text, p_fate_after text, p_writer_lineage jsonb, p_checker_lineage jsonb,
  p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN held_copy.record_update_with_check(p_update_id, p_based_on_kind, p_based_on_id, p_outcome, p_failure_code, p_changed, p_fate_before,
    p_fate_after, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs, p_content, p_attestation, NULL);
END;
$$;

-- 0256's record_answer, word for word, with two more answers: HIDDEN while the debate is hidden for a review (nothing written; a version
-- already recorded is answered ALREADY only once the review ends), and REVIEWED when a review changed the page after the dig's material.
CREATE OR REPLACE FUNCTION held_copy.record_answer(p_update_id uuid, p_run_id uuid, p_based_on_update_id uuid, p_trigger_id uuid,
  p_outcome text, p_failure_code text, p_writer_lineage jsonb, p_checker_lineage jsonb, p_rounds smallint, p_artifact_refs jsonb,
  p_spent_micros bigint, p_content jsonb, p_attestation bytea)
RETURNS TABLE (outcome text, answer_seq integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_existing integer;
  v_seq integer;
BEGIN
  IF p_update_id IS NULL OR p_run_id IS NULL OR p_trigger_id IS NULL OR p_artifact_refs IS NULL OR p_spent_micros IS NULL
    OR (p_content IS NULL) <> (p_attestation IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::integer; RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::integer; RETURN; END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN QUERY SELECT 'DELETED'::text, NULL::integer; RETURN; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM v_dig.owner_ref THEN RETURN QUERY SELECT 'NOT_LIVE'::text, NULL::integer; RETURN; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'TAKEN_DOWN' THEN RETURN QUERY SELECT 'TAKEN_DOWN'::text, NULL::integer; RETURN; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'UNDER_REVIEW' THEN RETURN QUERY SELECT 'HIDDEN'::text, NULL::integer; RETURN; END IF;
  IF held_copy.dig_material_reviewed(p_run_id) THEN RETURN QUERY SELECT 'REVIEWED'::text, NULL::integer; RETURN; END IF;
  SELECT found.answer_seq INTO v_existing FROM held_copy.answer AS found
  WHERE found.update_id = p_update_id OR (found.copy_id = v_copy.copy_id AND found.trigger_kind = 'PATH_UPDATE' AND found.trigger_id = p_trigger_id)
  LIMIT 1;
  IF FOUND THEN RETURN QUERY SELECT 'ALREADY'::text, v_existing; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = p_trigger_id AND written.run_id = p_run_id
      AND written.changed AND written.parent_run_id = v_copy.root_run_id) THEN
    RETURN QUERY SELECT 'NO_CAUSE'::text, NULL::integer; RETURN;
  END IF;
  IF (SELECT found.update_id FROM held_copy.answer AS found
      WHERE found.copy_id = v_copy.copy_id AND found.outcome IN ('READY','READY_WITH_RESERVATION')
      ORDER BY found.answer_seq DESC LIMIT 1) IS DISTINCT FROM p_based_on_update_id THEN
    RETURN QUERY SELECT 'BASE_MOVED'::text, NULL::integer; RETURN;
  END IF;
  SELECT COALESCE(pg_catalog.max(found.answer_seq), 0) + 1 INTO v_seq FROM held_copy.answer AS found WHERE found.copy_id = v_copy.copy_id;
  INSERT INTO held_copy.answer (update_id, run_id, copy_id, owner_ref, answer_seq, based_on_update_id, trigger_kind, trigger_id, outcome,
    failure_code, writer_lineage, checker_lineage, rounds, artifact_refs, spent_micros, copy_version, content_ciphertext, content_attestation)
  VALUES (p_update_id, p_run_id, v_copy.copy_id, v_dig.owner_ref, v_seq, p_based_on_update_id, 'PATH_UPDATE', p_trigger_id, p_outcome,
    p_failure_code, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs, p_spent_micros, v_copy.version, p_content, p_attestation);
  RETURN QUERY SELECT 'RECORDED'::text, v_seq;
END;
$$;

-- 5. Material after a review ---------------------------------------------------------------------------------------------------------
-- The API's, on the billing role, inside the person's own signed-in request: what the dig's AI reads, sealed again under the dig's key
-- from the page as it reads now and bound to p_material_id, once a review changed the page after the dig's newest material.
-- p_read_at_revision: the page's text revision (held_copy.text_revision) the API read the page at. RECORDED; READ_AGAIN (a review step that
-- can change text came after that read: nothing written); NOT_REVIEWED (no review changed the page since: nothing written); NO_MATERIAL (the
-- dig has none yet: 0256's record_material keeps the first); ALREADY (this id is used); NOT_A_DIG; NOT_LIVE; TAKEN_DOWN; HIDDEN (the debate
-- is hidden for a review: nothing written).
CREATE OR REPLACE FUNCTION held_copy.record_fresh_material(p_owner_ref uuid, p_material_id uuid, p_run_id uuid, p_content jsonb, p_attestation bytea,
  p_read_at_revision integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_page uuid;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_material_id IS NULL OR p_run_id IS NULL OR p_content IS NULL OR p_attestation IS NULL OR p_read_at_revision IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT copy.publication_ref INTO v_page FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  -- A review step that can change text came after the page was read: the material may miss it.
  IF held_copy.text_revision(v_page) > p_read_at_revision THEN RETURN 'READ_AGAIN'; END IF;
  v_state := held_copy.page_state(v_page);
  IF v_state = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.fresh_material AS fresh WHERE fresh.material_id = p_material_id)
    OR EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.material_id = p_material_id) THEN
    RETURN 'ALREADY';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.run_id = p_run_id) THEN RETURN 'NO_MATERIAL'; END IF;
  IF NOT held_copy.dig_material_reviewed(p_run_id) THEN RETURN 'NOT_REVIEWED'; END IF;
  INSERT INTO held_copy.fresh_material (material_id, run_id, copy_id, owner_ref, content_ciphertext, content_attestation)
  VALUES (p_material_id, p_run_id, v_dig.copy_id, p_owner_ref, p_content, p_attestation);
  RETURN 'RECORDED';
END;
$$;

-- The runner's: the dig's newest material, its first (0256's) or one sealed again after a review: {material_id, recorded_at, content,
-- fresh (sealed again: opened as held_copy.fresh_material), reviewed (a review changed the page after it, so it is not to be read)}; null
-- when none, the copy is deleted or its page closed for good.
CREATE OR REPLACE FUNCTION held_copy.read_newest_material(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('material_id', newest.material_id, 'recorded_at', newest.recorded_at, 'content', newest.content_ciphertext,
    'fresh', newest.fresh, 'reviewed', held_copy.dig_material_reviewed(dig.dig_run_id))
  FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  CROSS JOIN LATERAL (
    SELECT sealed.material_id, sealed.recorded_at, sealed.content_ciphertext, sealed.fresh FROM (
        SELECT material.material_id, material.recorded_at, material.content_ciphertext, false AS fresh FROM held_copy.material AS material
        WHERE material.run_id = dig.dig_run_id
        UNION ALL SELECT fresh.material_id, fresh.recorded_at, fresh.content_ciphertext, true FROM held_copy.fresh_material AS fresh
        WHERE fresh.run_id = dig.dig_run_id) AS sealed
    ORDER BY sealed.recorded_at DESC, sealed.fresh DESC LIMIT 1) AS newest
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
$$;

-- The API's, on the billing role, inside the person's own signed-in request: the dig's newest material, so the "try again" after a review
-- can compare it, opened, with the page as it reads now: {material_id, fresh, content, reviewed, text_revision (the page's newest review step
-- that can change text, which the API passes back with what it seals or confirms)}. Asked first: when `reviewed` is false no page is read. Null when none, outside the person's request, for another person's dig, a copy deleted or a page closed for good.
CREATE OR REPLACE FUNCTION held_copy.read_own_newest_material(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object('material_id', newest.material_id, 'fresh', newest.fresh, 'content', newest.content_ciphertext,
      'reviewed', held_copy.dig_material_reviewed(dig.dig_run_id), 'text_revision', held_copy.text_revision(copy.publication_ref))
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    CROSS JOIN LATERAL (
      SELECT sealed.material_id, sealed.recorded_at, sealed.content_ciphertext, sealed.fresh FROM (
          SELECT material.material_id, material.recorded_at, material.content_ciphertext, false AS fresh FROM held_copy.material AS material
          WHERE material.run_id = dig.dig_run_id
          UNION ALL SELECT fresh.material_id, fresh.recorded_at, fresh.content_ciphertext, true FROM held_copy.fresh_material AS fresh
          WHERE fresh.run_id = dig.dig_run_id) AS sealed
      ORDER BY sealed.recorded_at DESC, sealed.fresh DESC LIMIT 1) AS newest
    WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.deleted_at IS NULL
      AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN');
END;
$$;

-- The API's, on the billing role, inside the person's own signed-in request: the page as it reads now gives the dig's newest material
-- (p_material_id) word for word, as the API found by comparing the two opened at the page's text revision p_read_at_revision. CONFIRMED (the
-- material counts as read now: nothing is sealed again and the next round replays what is already paid for); READ_AGAIN (a review step that
-- can change text came after that read: nothing written); NOT_NEWEST (another material is newer); NOT_REVIEWED (no review since:
-- nothing to confirm); NOT_A_DIG; TAKEN_DOWN; HIDDEN.
CREATE OR REPLACE FUNCTION held_copy.confirm_material(p_owner_ref uuid, p_run_id uuid, p_material_id uuid, p_read_at_revision integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_page uuid;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_material_id IS NULL OR p_read_at_revision IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT copy.publication_ref INTO v_page FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  v_state := held_copy.page_state(v_page);
  IF v_state = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF held_copy.text_revision(v_page) > p_read_at_revision THEN RETURN 'READ_AGAIN'; END IF;
  IF (SELECT sealed.material_id FROM (
        SELECT material.material_id, material.recorded_at, false AS fresh FROM held_copy.material AS material WHERE material.run_id = p_run_id
        UNION ALL SELECT fresh.material_id, fresh.recorded_at, true FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = p_run_id) AS sealed
      ORDER BY sealed.recorded_at DESC, sealed.fresh DESC LIMIT 1) IS DISTINCT FROM p_material_id THEN
    RETURN 'NOT_NEWEST';
  END IF;
  IF NOT held_copy.dig_material_reviewed(p_run_id) THEN RETURN 'NOT_REVIEWED'; END IF;
  INSERT INTO held_copy.material_check (run_id, copy_id, owner_ref, material_id) VALUES (p_run_id, v_dig.copy_id, p_owner_ref, p_material_id);
  RETURN 'CONFIRMED';
END;
$$;

-- 6. A dig closed cleanly ------------------------------------------------------------------------------------------------------------
-- The runner's: a dig of a live copy whose page is closed for good (code HELD_COPY_PAGE_CLOSED), or whose newest material a review made
-- out of date while the page is open (code HELD_COPY_PAGE_REVIEWED), is closed: each of its turns with no row gets a FAILED row with the
-- code (on the copy's text that turn found, its fate before that text's fate when the copy wrote it, else set aside; nothing written,
-- nothing paid), its current round gets its end unless it already has one, its end mark is written, and the round's give-up clock is
-- cleared. The end says what the rows say, as the runner's own end does: UNWRITTEN when the dig's own rewrite is not on the copy, PARTLY
-- when a step of this round failed and was not written later or its main answer failed, PARTLY with the page's code when the work is not
-- shown to be whole (no main answer of the dig, and its newest written row changed its path, so a step above is owed), else WRITTEN; its
-- code is the round's own failure when one came before (the page's code only when the page is the reason). A FAILED row for a turn on the
-- page's own text records "set aside": that text's fate is sealed under the page's key, which the database cannot open. Under the copy's lock. outcome: CLOSED (something was written),
-- ALREADY (nothing was owed), OPEN (the page is open and its material is not out of date: nothing written), HIDDEN (the debate is hidden for
-- a review: nothing written), NOT_A_DIG, DELETED; failure_code: the round's end's code (or the page's code when nothing was owed);
-- ended: the round's end outcome when one is there.
CREATE OR REPLACE FUNCTION held_copy.close_dig(p_run_id uuid) RETURNS TABLE (outcome text, failure_code text, ended text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_state text;
  v_code text;
  v_round smallint;
  v_since timestamptz;
  v_turn held_copy.turn%ROWTYPE;
  v_front record;
  v_wrote boolean := false;
  v_end text;
  v_end_code text;
  v_stuck text;
  v_answer text;
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::text, NULL::text; RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::text, NULL::text; RETURN; END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN QUERY SELECT 'DELETED'::text, NULL::text, NULL::text; RETURN; END IF;
  v_state := held_copy.page_state(v_copy.publication_ref);
  IF v_state = 'UNDER_REVIEW' THEN RETURN QUERY SELECT 'HIDDEN'::text, NULL::text, NULL::text; RETURN; END IF;
  IF v_state = 'TAKEN_DOWN' THEN
    v_code := 'HELD_COPY_PAGE_CLOSED';
  ELSIF held_copy.dig_material_reviewed(p_run_id) THEN
    v_code := 'HELD_COPY_PAGE_REVIEWED';
  ELSE
    RETURN QUERY SELECT 'OPEN'::text, NULL::text, NULL::text; RETURN;
  END IF;
  SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id;
  v_since := COALESCE((SELECT reopen.reopened_at FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id AND reopen.round = v_round),
    '-infinity'::timestamptz);
  FOR v_turn IN SELECT * FROM held_copy.turn AS turn WHERE turn.run_id = p_run_id
      AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id)
      ORDER BY turn.taken_at, turn.update_id LOOP
    SELECT * INTO v_front FROM held_copy.line_front(v_turn.copy_id, v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
    INSERT INTO held_copy.line_update (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome,
      failure_code, changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation)
    VALUES (v_turn.update_id, v_turn.run_id, v_turn.copy_id, v_turn.owner_ref, v_turn.parent_run_id, v_turn.position_ref, v_front.base_kind,
      v_front.base_id, 'FAILED', v_code, NULL,
      COALESCE((SELECT base.fate_after FROM held_copy.line_update AS base WHERE base.update_id = v_front.base_id), 'SET_ASIDE'),
      NULL, NULL, NULL, 0, '[]'::jsonb, NULL, NULL);
    v_wrote := true;
  END LOOP;
  SELECT round_end.outcome, round_end.failure_code INTO v_end, v_end_code FROM held_copy.dig_end AS round_end
  WHERE round_end.run_id = p_run_id AND round_end.round = v_round;
  IF NOT FOUND THEN
    -- A step of this round that failed and was not written later at the same step: the dig's own failure first, the page's after.
    SELECT written.failure_code INTO v_stuck FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
    WHERE turn.run_id = p_run_id AND turn.taken_at >= v_since AND written.outcome = 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM held_copy.turn AS later JOIN held_copy.line_update AS done ON done.update_id = later.update_id
        WHERE later.run_id = p_run_id AND later.climb_step = turn.climb_step AND later.taken_at >= turn.taken_at
          AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
    ORDER BY (written.failure_code IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED')), turn.taken_at LIMIT 1;
    SELECT failed.failure_code INTO v_answer FROM held_copy.answer AS failed WHERE failed.run_id = p_run_id AND failed.outcome = 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM held_copy.answer AS done WHERE done.run_id = p_run_id AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
    ORDER BY failed.answer_seq DESC LIMIT 1;
    IF NOT EXISTS (SELECT 1 FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
        WHERE turn.run_id = p_run_id AND turn.kind = 'DIG' AND written.outcome IN ('READY','READY_WITH_RESERVATION')) THEN
      v_end := 'UNWRITTEN';
      v_end_code := COALESCE(v_stuck, v_code);
    ELSIF v_stuck IS NOT NULL THEN
      v_end := 'PARTLY';
      v_end_code := v_stuck;
    ELSIF v_answer IS NOT NULL THEN
      v_end := 'PARTLY';
      v_end_code := v_answer;
    -- The page stopped the dig: WRITTEN only when its work is shown to be whole (its main answer is on the copy, or its newest written
    -- row changed nothing, so nothing above it is owed); else the steps above are owed, PARTLY with the page's code, re-openable.
    ELSIF NOT EXISTS (SELECT 1 FROM held_copy.answer AS done WHERE done.run_id = p_run_id AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
      AND COALESCE((SELECT written.changed FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
        WHERE turn.run_id = p_run_id AND written.outcome IN ('READY','READY_WITH_RESERVATION')
        ORDER BY turn.climb_step DESC, turn.taken_at DESC LIMIT 1), true) THEN
      v_end := 'PARTLY';
      v_end_code := v_code;
    ELSE
      v_end := 'WRITTEN';
      v_end_code := NULL;
    END IF;
    INSERT INTO held_copy.dig_end (run_id, round, copy_id, owner_ref, outcome, failure_code)
    VALUES (p_run_id, v_round, v_dig.copy_id, v_dig.owner_ref, v_end, v_end_code);
    v_wrote := true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = p_run_id) THEN
    INSERT INTO held_copy.finished (run_id, copy_id, owner_ref) VALUES (p_run_id, v_dig.copy_id, v_dig.owner_ref);
    v_wrote := true;
  END IF;
  DELETE FROM held_copy.trouble AS trouble WHERE trouble.run_id = p_run_id AND trouble.round = v_round;
  RETURN QUERY SELECT CASE WHEN v_wrote THEN 'CLOSED' ELSE 'ALREADY' END, COALESCE(v_end_code, CASE WHEN v_end = 'WRITTEN' THEN NULL ELSE v_code END), v_end;
END;
$$;

-- The runner's: the digs of live copies whose page is closed for good and that are still owed held_copy.close_dig (a turn with no row, no
-- end of their current round, or no end mark), the digs 0256's list no longer names (marked finished before this step) included, oldest
-- first, at most p_limit (1 to 500): a JSON array of run ids.
CREATE OR REPLACE FUNCTION held_copy.read_closed_owed(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(owed.dig_run_id ORDER BY owed.joined_at, owed.dig_run_id) FROM (
      SELECT dig.dig_run_id, dig.joined_at FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE copy.deleted_at IS NULL
        AND (EXISTS (SELECT 1 FROM held_copy.turn AS turn WHERE turn.run_id = dig.dig_run_id
            AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id))
          OR NOT EXISTS (SELECT 1 FROM held_copy.dig_end AS ended WHERE ended.run_id = dig.dig_run_id
            AND ended.round = COALESCE((SELECT pg_catalog.max(reopen.round) FROM held_copy.reopen AS reopen WHERE reopen.run_id = dig.dig_run_id), 0))
          OR NOT EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id))
        AND held_copy.page_state(copy.publication_ref) = 'TAKEN_DOWN'
      ORDER BY dig.joined_at, dig.dig_run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- 7. One runner per dig ---------------------------------------------------------------------------------------------------------------
-- The runner's: the hold on a dig of a live copy for p_holder (a fresh id for each pass), for two hours, under the dig's own lock. TAKEN
-- (free, ended, or already this holder's: held again from now); HELD (another holder has it and its time has not ended: this pass does
-- nothing for the dig); NOT_A_DIG.
CREATE OR REPLACE FUNCTION held_copy.take_dig_hold(p_run_id uuid, p_holder uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_hold held_copy.dig_hold%ROWTYPE;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_run_id IS NULL OR p_holder IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:hold:' || p_run_id::text, 0));
  SELECT * INTO v_hold FROM held_copy.dig_hold AS hold WHERE hold.run_id = p_run_id;
  IF FOUND AND v_hold.holder <> p_holder AND v_hold.held_until > v_now THEN RETURN 'HELD'; END IF;
  DELETE FROM held_copy.dig_hold AS hold WHERE hold.run_id = p_run_id;
  INSERT INTO held_copy.dig_hold (run_id, copy_id, owner_ref, holder, taken_at, held_until)
  VALUES (p_run_id, v_dig.copy_id, v_dig.owner_ref, p_holder, v_now, v_now + interval '2 hours');
  RETURN 'TAKEN';
END;
$$;

-- The runner's: the hold given back once its pass is done. True when p_holder held it.
CREATE OR REPLACE FUNCTION held_copy.release_dig_hold(p_run_id uuid, p_holder uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_run_id IS NULL OR p_holder IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:hold:' || p_run_id::text, 0));
  DELETE FROM held_copy.dig_hold AS hold WHERE hold.run_id = p_run_id AND hold.holder = p_holder;
  RETURN FOUND;
END;
$$;

-- 7b. The person's list -------------------------------------------------------------------------------------------------------------
-- The API's, on the billing role, inside the person's own signed-in request: of the run ids of one page of the person's list (at most
-- 1,000), each that is a dig of a copy of theirs (live, or marked deleted while its run waits for its deletion) or the run a reservation of
-- theirs names, with the public debate it belongs to: [{run_id, publication_ref}], a JSON array, read by the person's own index. A stray is
-- not named: it is kept as the person's own debate. Another person's run gives nothing. Null outside the person's own request. Ids only.
CREATE OR REPLACE FUNCTION held_copy.read_own_copy_digs(p_owner_ref uuid, p_run_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_ids IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  IF pg_catalog.cardinality(p_run_ids) > 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', named.run_id, 'publication_ref', named.publication_ref)
      ORDER BY named.run_id) FROM (
      SELECT dig.dig_run_id AS run_id, copy.publication_ref FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE dig.owner_ref = p_owner_ref AND dig.dig_run_id = ANY(p_run_ids)
      UNION
      SELECT reservation.run_id, reservation.publication_ref FROM held_copy.reservation AS reservation
      WHERE reservation.owner_ref = p_owner_ref AND reservation.run_id = ANY(p_run_ids)) AS named), '[]'::jsonb);
END;
$$;

-- 7c. The sweep and the person's retries ----------------------------------------------------------------------------------------------
-- 0256's read_unfinished, word for word, but a dig of a page hidden for a review is not listed: it waits with nothing to do, and so never
-- takes the place of a dig that can go on.
CREATE OR REPLACE FUNCTION held_copy.read_unfinished(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(owed.dig_run_id ORDER BY owed.joined_at, owed.dig_run_id) FROM (
      SELECT dig.dig_run_id, dig.joined_at FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE copy.deleted_at IS NULL AND dig.joined_at < p_before
        AND NOT EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id)
        AND identity.web_evidence_run_owner(dig.dig_run_id) IS NOT NULL
        AND held_copy.page_state(copy.publication_ref) <> 'UNDER_REVIEW'
        AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id AND work.state NOT IN ('DONE','FAILED'))
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = dig.dig_run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)
      ORDER BY dig.joined_at, dig.dig_run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- 0262's read_reopened, word for word, with the same rule: a re-opened round of a page hidden for a review is not listed.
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
        AND held_copy.page_state(copy.publication_ref) NOT IN ('TAKEN_DOWN','UNDER_REVIEW')
        AND identity.web_evidence_run_owner(reopen.run_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = reopen.run_id AND work.state NOT IN ('DONE','FAILED'))
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = reopen.run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)
      ORDER BY reopen.reopened_at, reopen.run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- 0262's reopen_dig, word for word, but a round the page ended (HELD_COPY_PAGE_CLOSED, HELD_COPY_PAGE_REVIEWED) uses up none of the
-- person's two retries (held_copy.retries_used counts only rounds that ended for the dig's own reasons), within seven rounds in all. A page
-- closed for good is never re-opened: the door still asks for an OPEN page.
CREATE OR REPLACE FUNCTION held_copy.reopen_dig(p_owner_ref uuid, p_publication_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_round smallint;
  v_end held_copy.dig_end%ROWTYPE;
  v_used smallint;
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
  -- A round the page ended (closed for good, or reviewed after the dig's material) never had its try: it uses up none of the person's two
  -- retries, within seven rounds in all.
  v_used := CASE WHEN v_end.failure_code IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED') THEN 0 ELSE held_copy.retries_used(p_run_id, v_round) END;
  IF v_round >= 6 OR v_used >= 2 THEN RETURN 'NO_MORE'; END IF;
  IF NOT held_copy.end_reopenable(v_end.outcome, v_end.failure_code, v_used) THEN RETURN 'NOT_REOPENABLE'; END IF;
  IF EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = p_run_id AND work.state NOT IN ('DONE','FAILED')) THEN RETURN 'RUNNING'; END IF;
  INSERT INTO held_copy.reopen (run_id, round, copy_id, owner_ref) VALUES (p_run_id, v_round + 1, v_dig.copy_id, p_owner_ref);
  RETURN 'REOPENED';
END;
$$;

-- 0262's read_own_page, word for word, but whether a dig may be tried again counts its retries as reopen_dig now does.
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
      'reopenable', ended.run_id IS NOT NULL AND current.round < 6 AND held_copy.end_reopenable(ended.outcome, ended.failure_code,
        CASE WHEN ended.failure_code IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED') THEN 0::smallint
          ELSE held_copy.retries_used(current.dig_run_id, current.round) END))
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

-- held_copy.take_down wipes every text of every copy of a page and no code calls it; since this step it would also act after a decision the
-- team may still undo. The runner's login no longer may run it (the function itself stays).
REVOKE EXECUTE ON FUNCTION held_copy.take_down(uuid) FROM debateai_rls_all_accounts;

-- 7d. Review time never counts toward giving up --------------------------------------------------------------------------------------
-- When the page of a copy was last put back after a review (its newest REPUBLISH), or null. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.review_ended_at(p_copy_id uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.max(event.recorded_at) FROM held_copy.copy AS copy JOIN identity.public_review_event AS event
    ON event.publication_ref = copy.publication_ref AND event.action = 'REPUBLISH'
  WHERE copy.copy_id = p_copy_id
$$;

-- 0262's note_trouble, word for word, but the round's give-up clock answers no earlier than the page's newest REPUBLISH, so the days a review
-- lasted never make the dig give up at its first failure after it.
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
  -- The time a review of the page took never counts: the clock starts again at the page's newest REPUBLISH.
  RETURN GREATEST(v_at, held_copy.review_ended_at(v_dig.copy_id));
END;
$$;

-- 0262's read_round, word for word, with one more member, review_ended_at (the page's newest REPUBLISH, or null), from which the runner also
-- counts a step's own give-up clock.
CREATE OR REPLACE FUNCTION held_copy.read_round(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('round', current.round, 'open', ended.run_id IS NULL,
    'reopened_at', (SELECT reopen.reopened_at FROM held_copy.reopen AS reopen WHERE reopen.run_id = current.dig_run_id AND reopen.round = current.round),
    'first_failed_at', (SELECT trouble.first_failed_at FROM held_copy.trouble AS trouble WHERE trouble.run_id = current.dig_run_id AND trouble.round = current.round),
    'outcome', ended.outcome, 'failure_code', ended.failure_code, 'review_ended_at', held_copy.review_ended_at(current.copy_id))
  FROM (SELECT dig.dig_run_id, dig.copy_id, COALESCE((SELECT pg_catalog.max(reopen.round) FROM held_copy.reopen AS reopen WHERE reopen.run_id = dig.dig_run_id), 0)::smallint AS round
      FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id) AS current
    LEFT JOIN held_copy.dig_end AS ended ON ended.run_id = current.dig_run_id AND ended.round = current.round
$$;

-- 8. The copy's Delete while the debate is hidden for a review ----------------------------------------------------------------------
-- 0262's prepare_copy_erasure, word for word, with one more answer, UNDER_REVIEW, after the person's confirmation is checked (not spent) and
-- the locks are taken and before anything is marked: the public debate is hidden for a review. Account erasure does not come here: an
-- account closed takes its copies whatever the page's state (0256's cascades and 0178's erasure of its runs).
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
  -- UNDER_REVIEW, and nothing marked: the public debate is hidden for a review, so the copy's Delete is not offered until the review ends
  -- (0256's page_state; a debate closed for good is no longer under review, and its copy may be deleted).
  IF held_copy.page_state(p_publication_ref)='UNDER_REVIEW' THEN
    RETURN QUERY SELECT 'UNDER_REVIEW'::text,NULL::uuid,NULL::text; RETURN;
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

-- 9. One owner, then the grants ---------------------------------------------------------------------------------------------------
-- The new tables and functions are the owner's of 0256's objects (the owner of 0137's contributions), who owns what they read and write.
-- The restated functions keep their owners, definer flags, paths and grants (CREATE OR REPLACE keeps them).
-- n1: reviewed gives only this step's three new tables and fifteen new held_copy functions the owner of 0256's objects; the restated functions keep their owners
DO $private_copy_closed_pages_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.fresh_material', 'held_copy.dig_hold', 'held_copy.material_check'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['held_copy.material_reviewed(uuid,timestamptz)',
    'held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text)',
    'held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)', 'held_copy.read_newest_material(uuid)', 'held_copy.close_dig(uuid)',
    'held_copy.read_closed_owed(integer)', 'held_copy.take_dig_hold(uuid,uuid)', 'held_copy.release_dig_hold(uuid,uuid)',
    'held_copy.read_own_copy_digs(uuid,uuid[])', 'held_copy.dig_material_reviewed(uuid)', 'held_copy.retries_used(uuid,smallint)',
    'held_copy.read_own_newest_material(uuid,uuid)', 'held_copy.confirm_material(uuid,uuid,uuid,integer)', 'held_copy.text_revision(uuid)',
    'held_copy.review_ended_at(uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_closed_pages_owner$;

-- Grants. The tables are no login's, and neither are the five helpers. The API's four new doors are the billing role's, asked on the
-- request login and answering only inside the person's own signed-in request; the runner's six are the cross-account marker's.
REVOKE ALL ON held_copy.fresh_material, held_copy.dig_hold, held_copy.material_check
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION held_copy.material_reviewed(uuid,timestamptz),
  held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text),
  held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer), held_copy.read_newest_material(uuid), held_copy.close_dig(uuid),
  held_copy.read_closed_owed(integer), held_copy.take_dig_hold(uuid,uuid), held_copy.release_dig_hold(uuid,uuid),
  held_copy.read_own_copy_digs(uuid,uuid[]), held_copy.dig_material_reviewed(uuid), held_copy.retries_used(uuid,smallint),
  held_copy.read_own_newest_material(uuid,uuid), held_copy.confirm_material(uuid,uuid,uuid,integer), held_copy.text_revision(uuid),
  held_copy.review_ended_at(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_own_copy_digs(uuid,uuid[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_own_newest_material(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.confirm_material(uuid,uuid,uuid,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_newest_material(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.close_dig(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_closed_owed(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.take_dig_hold(uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.release_dig_hold(uuid,uuid) TO debateai_rls_all_accounts;

-- 10. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- held_copy now holds 16 tables (0256's 8, 0262's 5 and these 3) and 63 functions (0256's 28, 0262's 18, 0264's 2 and these 15). The
-- new functions share 0256's owner, are definers with the pinned path, and that owner may read what page_state and the helpers now read;
-- the billing role may run the API's four, the cross-account marker the runner's six, no other login any of them, and no login a helper or
-- any right on a new table; the runner's login no longer may run take_down. Each new table carries its truncate guard and its guard; the material its content check. The restated functions
-- keep their owners, definer flags, paths and grants; 0256's rule on the copy's rows is 0260's; the copy's Delete, still the migration
-- executor's and the erasure login's alone, may read the page's state.
DO $private_copy_closed_pages_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_executor oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname = current_user);
  v_api text[] := ARRAY['held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)', 'held_copy.read_own_copy_digs(uuid,uuid[])',
    'held_copy.read_own_newest_material(uuid,uuid)', 'held_copy.confirm_material(uuid,uuid,uuid,integer)'];
  v_runner text[] := ARRAY['held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text)',
    'held_copy.read_newest_material(uuid)', 'held_copy.close_dig(uuid)', 'held_copy.read_closed_owed(integer)', 'held_copy.take_dig_hold(uuid,uuid)',
    'held_copy.release_dig_hold(uuid,uuid)'];
  v_helpers text[] := ARRAY['held_copy.material_reviewed(uuid,timestamptz)', 'held_copy.dig_material_reviewed(uuid)', 'held_copy.retries_used(uuid,smallint)',
    'held_copy.text_revision(uuid)', 'held_copy.review_ended_at(uuid)'];
  v_restated_api text[] := ARRAY['held_copy.reopen_dig(uuid,uuid,uuid)', 'held_copy.read_own_page(uuid,uuid)'];
  v_restated_runner text[] := ARRAY['held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)',
    'held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)',
    'held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)', 'held_copy.record_input(uuid,text,jsonb,bytea)',
    'held_copy.read_unfinished(timestamptz,integer)', 'held_copy.read_reopened(timestamptz,integer)', 'held_copy.note_trouble(uuid)', 'held_copy.read_round(uuid)'];
  v_restated_helpers text[] := ARRAY['held_copy.page_state(uuid)', 'held_copy.mark_deleted(uuid)', 'held_copy.take_down(uuid)'];
  v_entry text := 'erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)';
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 16
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 63
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r' AND c.relowner <> v_owner)
    OR NOT has_table_privilege(v_owner, 'identity.public_review_event', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.moderation_decision', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_held(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.enforce_web_evidence_content()', 'EXECUTE')
    OR NOT has_function_privilege(v_executor, 'held_copy.page_state(uuid)', 'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.line_update'::regclass AND k.conname = 'line_update_outcome_shape'
      AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%not_checked IS NOT NULL%')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.line_update'::regclass AND k.conname = 'line_update_not_checked_check'
      AND k.convalidated)
    OR pg_catalog.pg_get_functiondef('held_copy.end_reopenable(text,text,smallint)'::regprocedure) LIKE '%HELD_COPY_PAGE_CLOSED%'
    OR has_function_privilege('debateai_rls_all_accounts', 'held_copy.take_down(uuid)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.turn'::regclass AND k.conname = 'turn_attempt_check'
      AND (NOT k.convalidated OR pg_catalog.pg_get_constraintdef(k.oid) NOT LIKE '%7%'))
    OR pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(v_entry)) NOT LIKE '%''UNDER_REVIEW''::text%' THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_api || v_runner || v_helpers || v_restated_api || v_restated_runner || v_restated_helpers LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner AND procedure.prosecdef
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
      'debateai_staff_security_owner'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT'; END IF;
    END LOOP;
    IF has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_api || v_restated_api))
      OR has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner || v_restated_runner))
      OR has_function_privilege('debateai_data_export_worker', v_signature, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = pg_catalog.to_regprocedure(v_entry) AND procedure.proowner = v_executor
      AND procedure.prosecdef AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp'])
    OR NOT has_function_privilege('debateai_erasure_runtime', v_entry, 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_publication_cleanup',
    'debateai_content_provision', 'debateai_replay', 'debateai_billing_runtime', 'debateai_rls_all_accounts', 'debateai_data_export_worker'] LOOP
    IF has_function_privilege(v_role, v_entry, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT'; END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY ARRAY['held_copy.fresh_material', 'held_copy.dig_hold', 'held_copy.material_check'] LOOP
    IF (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_signature))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'guard_record'
        AND t.tgfoid = (CASE WHEN v_signature = 'held_copy.dig_hold' THEN 'held_copy.guard_reservation()' ELSE 'held_copy.guard_record()' END)::regprocedure
        AND NOT t.tgisinternal AND t.tgenabled = 'O')
      OR (v_signature = 'held_copy.fresh_material' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t
        WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'aaa_enforce_web_evidence_content'
          AND t.tgfoid = 'identity.enforce_web_evidence_content()'::regprocedure AND NOT t.tgisinternal AND t.tgenabled = 'O')) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF has_table_privilege(v_role, v_signature, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_CLOSED_PAGES_0265_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END $private_copy_closed_pages_contract$;
