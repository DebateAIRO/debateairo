-- 0256 · A private copy of a public debate, for the digs a person on a paid plan keeps to themselves (migrations/lineage/README.md
-- "A private copy of a public debate (0256)").
--
-- Plain words. A person on a paid plan may dig on a public debate and keep it to themselves. Such a dig changes nothing on the public
-- page. It lands on the person's own private copy of that debate: one copy per person and public debate, the debate as they have it,
-- which grows with each dig made on it. On the copy a dig does what a dig does on the person's own debate: it rewrites the path it was
-- dug on, climbs up through the paths above it and writes a new main answer, all on the copy only. The copy is the private thing, not
-- each dig; nobody else reads it. This step adds the store and its doors; nothing calls them yet, and nothing a person sees changes.
--
--   held_copy.copy        one row per person and public debate: the publication, the page moment the copy rests on (the newest page
--                         change then, its number, id and time), its version, when it was made, and its first dig. No text.
--   held_copy.dig         one row per dig on the copy, kept so the copy can later be carried onto the public page in order: its order on
--                         the copy, its parent (a public place: the debate or a dig on the page; or a place an earlier dig of this copy
--                         found), its level (at most ten), the copy's version it was made on, and whether it holds private text (every
--                         dig after the copy's first may carry words of an earlier dig of the copy that no check has read). No text.
--   held_copy.turn        the copy's own line, one turn per rewrite of a path (the dig's own rewrite, step 0, or a climb's, step 1 on),
--   held_copy.line_update in the shape of 0138's public turn and row, each row sealed under the key of the dig that wrote it.
--   held_copy.answer      the copy's main-answer versions, numbered per copy, each on the version before (none: the page's answer as of
--                         the copy's moment), sealed under the key of the dig that wrote it.
--   held_copy.input       each dig's own paths as its run gave them, so a stopped runner writes its rewrite from the store alone.
--   held_copy.material    what the dig's AI reads at Start (the page as of the copy's moment and the copy's rows), sealed under the
--                         dig's key by the API: it needs no public row.
--   held_copy.finished    the dig's work on the copy (rewrite, climb, main answer) has ended.
-- Picks and Start's "nothing typed" go into 0135's identity.dig_pick_set and identity.dig_pick through held_copy.record_picks, the same
-- columns 0255's writer fills, with the pick set's path left empty (as a public dig's is, so 0135's sweep never takes it). The writer
-- refuses "nothing typed" for a dig that holds private text.
--
-- Who may call what. No login may read or write a table of this schema. The API's billing role, inside the person's own signed-in
-- request only (0130's context): held_copy.join_dig (the copy made or reused, the dig joined), record_picks, record_material,
-- read_own_copy and delete_copy. The runner's cross-account marker: read_dig, read_material,
-- record_input, read_input, read_line, read_climb_next, take_turn, read_turn, record_update, read_answers, record_answer, mark_finished,
-- read_unfinished, and take_down for the later take-down sweep. The export worker: read_data_export. The rest are helpers no login runs.
-- Nothing outside this schema names it: the public page's readers, the page sweep, card states, counts, reports, another person's dig
-- and the person's own later public dig read only the public tree (tests/architecture/private-copy-0256-contract.test.ts).
--
-- Delete. There is one Delete: the person's whole copy, with every dig on it (delete_copy); there is none for a single dig. It waits
-- (RUNNING) while any dig of the copy is still running. At once it takes every text of the copy (the line's turns and rows, the
-- main-answer versions, the inputs, the materials, the end marks) and the digs' picks in 0135's tables with their sealed text. What
-- stays, with no text: the copy's row and its digs' rows, naming the dig runs, and the dig runs themselves (each its own private debate,
-- under its own key). Each run's own deletion removes its attestation secret, which takes its dig's row (ON DELETE CASCADE), and the
-- first dig's takes the copy's. No door deletes those runs yet: 0248's rule refuses a marked dig, so the Delete route must not ship before
-- a run-deletion entry point for a copy's dig debates exists. A copy closes while its public debate is hidden for a review (state
-- UNDER_REVIEW: no new dig joins, a running dig finishes) and goes with a take-down (take_down does what delete_copy does to every copy
-- of a page no longer public and names their dig runs, for the sweep that deletes them and sends each person a notice); after a
-- take-down no door writes on a copy or reads its material. Closing the account takes every row (owner_ref ON DELETE CASCADE).
--
-- A dig of a copy is never also a public contribution. join_dig refuses a run already in the public tree, under the public tree's own
-- lock (identity:public-tree:<publication>), which 0147's join takes too. The other way round is not the database's yet: 0147's
-- identity.join_public_tree does not look at this schema, and a guard on its table would change 0137's postcondition (an amendment the
-- release before refuses), so it waits for a drained step. Until then the API's Start must refuse a public join for any run
-- held_copy.read_dig finds on a copy.
--
-- No question, answer, path or page text is stored or returned in the clear: ids, codes, numbers, times and sealed envelopes.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new schema, eight new tables and twenty-eight new functions in it, which the release before
--                   never reads, writes or calls. No earlier table, function, trigger, CHECK or grant changes: 0132's
--                   identity.enforce_web_evidence_content and core.install_truncate_guard are called, not changed; 0135's two pick
--                   tables gain rows only through the columns 0255's writer fills; the foreign keys to identity."user",
--                   serve.publication_snapshot and core.run_content_attestation_secret add only the database's own internal triggers.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; the owner's functions answer only inside the
--                   owner's own signed-in request, never outside a request.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE / INDEX IF NOT EXISTS, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its
-- own tables, CREATE OR REPLACE FUNCTION of names no earlier migration defines, core.install_truncate_guard (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS held_copy;
GRANT USAGE ON SCHEMA held_copy TO debateai_billing_runtime;
GRANT USAGE ON SCHEMA held_copy TO debateai_rls_all_accounts;
GRANT USAGE ON SCHEMA held_copy TO debateai_data_export_worker;

-- 1. The copy and its digs ---------------------------------------------------------------------------------------------------------
-- One live copy per person and public debate. rests_on_seq: the newest page change's number when the copy was made (0: the first
-- snapshot only). first_run_id: the copy's first dig; its run's deletion removes its attestation secret, and the copy goes with it.
-- deleted_at/deleted_xid: marked by delete_copy or take_down, in their own transaction; the copy and its digs' rows then wait, with no
-- text, for their runs' deletion.
CREATE TABLE IF NOT EXISTS held_copy.copy (
  copy_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  root_run_id uuid NOT NULL,
  first_run_id uuid NOT NULL CONSTRAINT copy_first_dig_fk REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE,
  rests_on_seq integer NOT NULL CONSTRAINT copy_rests_on_seq_check CHECK (rests_on_seq BETWEEN 0 AND 100000),
  rests_on_update_id uuid,
  rests_on_at timestamptz NOT NULL,
  -- 1 until "bring my copy up to date" (a later step) moves the moment to now and redoes every dig's rows on the page as it is then:
  -- that step raises the version by one and restates held_copy.guard_record to allow that one change; each row keeps the version it was
  -- written on, so the old version's rows can be told apart and erased once the new one is complete.
  version integer NOT NULL DEFAULT 1 CONSTRAINT copy_version_check CHECK (version BETWEEN 1 AND 100000),
  made_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  deleted_xid xid8,
  CONSTRAINT copy_rests_on_shape CHECK ((rests_on_seq = 0) = (rests_on_update_id IS NULL)),
  CONSTRAINT copy_deleted_shape CHECK ((deleted_at IS NULL) = (deleted_xid IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS copy_one_live_per_page ON held_copy.copy (owner_ref, publication_ref) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS copy_publication ON held_copy.copy (publication_ref);
CREATE INDEX IF NOT EXISTS copy_first_run ON held_copy.copy (first_run_id);
SELECT core.install_truncate_guard('held_copy.copy');

-- One row per dig on the copy, insert-once. dig_order: 1 for the copy's first, then one more for each dig
-- joined (never reused). parent_kind PUBLIC: parent_run_id is the debate (parent_update_id null) or an allowed dig on its page
-- (parent_update_id, the page row of that dig the place belongs to); HELD: an earlier dig of this copy (held_parent_run_id).
CREATE TABLE IF NOT EXISTS held_copy.dig (
  dig_run_id uuid PRIMARY KEY CONSTRAINT dig_run_fk REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE,
  copy_id uuid NOT NULL REFERENCES held_copy.copy(copy_id) ON DELETE CASCADE,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  dig_order integer NOT NULL CONSTRAINT dig_order_check CHECK (dig_order BETWEEN 1 AND 100000),
  parent_kind text NOT NULL CONSTRAINT dig_parent_kind_check CHECK (parent_kind IN ('PUBLIC','HELD')),
  parent_run_id uuid NOT NULL,
  parent_update_id uuid,
  held_parent_run_id uuid CONSTRAINT dig_held_parent_fk REFERENCES held_copy.dig(dig_run_id) ON DELETE CASCADE,
  position_ref text NOT NULL CONSTRAINT dig_position_check CHECK (position_ref ~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'),
  dig_level smallint NOT NULL CONSTRAINT dig_level_check CHECK (dig_level BETWEEN 1 AND 10),
  holds_private_text boolean NOT NULL,
  copy_version integer NOT NULL CONSTRAINT dig_copy_version_check CHECK (copy_version BETWEEN 1 AND 100000),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dig_order_once UNIQUE (copy_id, dig_order),
  CONSTRAINT dig_of_copy UNIQUE (dig_run_id, copy_id),
  CONSTRAINT dig_not_itself CHECK (parent_run_id <> dig_run_id),
  CONSTRAINT dig_parent_shape CHECK ((parent_kind = 'HELD') = (held_parent_run_id IS NOT NULL)
    AND (held_parent_run_id IS NULL OR held_parent_run_id = parent_run_id)
    AND (parent_kind = 'PUBLIC' OR parent_update_id IS NULL)),
  -- Only the copy's first dig was started on a copy with no private text in it.
  CONSTRAINT dig_private_text_shape CHECK (holds_private_text = (dig_order > 1))
);
CREATE INDEX IF NOT EXISTS dig_owner ON held_copy.dig (owner_ref);
CREATE INDEX IF NOT EXISTS dig_held_parent ON held_copy.dig (held_parent_run_id);
SELECT core.install_truncate_guard('held_copy.dig');

-- 2. The copy's own line -------------------------------------------------------------------------------------------------------
-- 0138's turn, on the copy: kind DIG (the dig's own rewrite, step 0, taken when its run settled) or CLIMB (step 1 on, caused by a
-- changed row of the same dig below it). attempt: a later try only after the one before ended FAILED. copy_version: the version written on.
CREATE TABLE IF NOT EXISTS held_copy.turn (
  update_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  parent_run_id uuid NOT NULL,
  position_ref text NOT NULL CONSTRAINT turn_position_check CHECK (position_ref ~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'),
  kind text NOT NULL CONSTRAINT turn_kind_check CHECK (kind IN ('CLIMB','DIG')),
  climb_step smallint NOT NULL CONSTRAINT turn_step_check CHECK (climb_step BETWEEN 0 AND 10),
  attempt smallint NOT NULL DEFAULT 1 CONSTRAINT turn_attempt_check CHECK (attempt BETWEEN 1 AND 3),
  cause_kind text NOT NULL CONSTRAINT turn_cause_check CHECK (cause_kind IN ('PATH_UPDATE','DIG_SETTLED')),
  cause_id uuid,
  copy_version integer NOT NULL CONSTRAINT turn_copy_version_check CHECK (copy_version BETWEEN 1 AND 100000),
  taken_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT turn_once UNIQUE (run_id, climb_step, attempt),
  CONSTRAINT turn_key UNIQUE (update_id, run_id, parent_run_id, position_ref),
  CONSTRAINT turn_not_itself CHECK (parent_run_id <> run_id),
  CONSTRAINT turn_shape CHECK (
    (kind = 'DIG') = (climb_step = 0)
    AND (kind = 'DIG') = (cause_kind = 'DIG_SETTLED')
    AND (cause_kind = 'DIG_SETTLED') = (cause_id IS NULL)),
  CONSTRAINT turn_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS turn_path ON held_copy.turn (copy_id, parent_run_id, position_ref, taken_at);
CREATE INDEX IF NOT EXISTS turn_owner ON held_copy.turn (owner_ref);
SELECT core.install_truncate_guard('held_copy.turn');

-- 0138's row, on its turn, insert-once. based_on PAGE: the page's text of the path as of the copy's moment (based_on_id: the page row it
-- came from, none for the first snapshot); HELD: a row of the copy's own line.
CREATE TABLE IF NOT EXISTS held_copy.line_update (
  update_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  parent_run_id uuid NOT NULL,
  position_ref text NOT NULL,
  based_on_kind text NOT NULL CONSTRAINT line_update_based_on_check CHECK (based_on_kind IN ('PAGE','HELD')),
  based_on_id uuid,
  outcome text NOT NULL CONSTRAINT line_update_outcome_check CHECK (outcome IN ('READY','READY_WITH_RESERVATION','FAILED')),
  failure_code text CONSTRAINT line_update_failure_code_check CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  changed boolean,
  fate_before text NOT NULL CONSTRAINT line_update_fate_before_check CHECK (fate_before IN ('HELD_UP','PARTLY_HELD','FELL','SET_ASIDE')),
  fate_after text CONSTRAINT line_update_fate_after_check CHECK (fate_after IS NULL OR fate_after IN ('HELD_UP','PARTLY_HELD','FELL','SET_ASIDE')),
  writer_lineage jsonb CONSTRAINT line_update_writer_lineage_check CHECK (writer_lineage IS NULL OR jsonb_typeof(writer_lineage) = 'object'),
  checker_lineage jsonb CONSTRAINT line_update_checker_lineage_check CHECK (checker_lineage IS NULL OR jsonb_typeof(checker_lineage) = 'object'),
  rounds smallint NOT NULL CONSTRAINT line_update_rounds_check CHECK (rounds BETWEEN 0 AND 32),
  artifact_refs jsonb NOT NULL CONSTRAINT line_update_artifact_refs_check CHECK (jsonb_typeof(artifact_refs) = 'array'
    AND jsonb_array_length(artifact_refs) <= 64),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb CONSTRAINT line_update_content_size CHECK (content_ciphertext IS NULL OR octet_length(content_ciphertext::text) <= 524288),
  content_attestation bytea,
  CONSTRAINT line_update_turn_fk FOREIGN KEY (update_id, run_id, parent_run_id, position_ref)
    REFERENCES held_copy.turn(update_id, run_id, parent_run_id, position_ref) ON DELETE CASCADE,
  CONSTRAINT line_update_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE,
  CONSTRAINT line_update_base_shape CHECK (based_on_kind = 'PAGE' OR based_on_id IS NOT NULL),
  CONSTRAINT line_update_outcome_shape CHECK (
    (outcome = 'FAILED') = (failure_code IS NOT NULL)
    AND (outcome = 'FAILED') = (fate_after IS NULL)
    AND (outcome = 'FAILED') = (content_ciphertext IS NULL)
    AND (outcome = 'FAILED') = (changed IS NULL)
    AND (outcome = 'FAILED' OR (rounds >= 1 AND writer_lineage IS NOT NULL AND checker_lineage IS NOT NULL)))
);
CREATE INDEX IF NOT EXISTS line_update_dig ON held_copy.line_update (run_id);
CREATE INDEX IF NOT EXISTS line_update_owner ON held_copy.line_update (owner_ref);
SELECT core.install_truncate_guard('held_copy.line_update');

-- 3. The copy's main answer ------------------------------------------------------------------------------------------------------
-- 0138's version, on the copy: numbered per copy, set once per trigger (a changed row of the same dig on a path of the debate itself).
CREATE TABLE IF NOT EXISTS held_copy.answer (
  update_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  answer_seq integer NOT NULL CONSTRAINT answer_seq_check CHECK (answer_seq BETWEEN 1 AND 100000),
  based_on_update_id uuid,
  trigger_kind text NOT NULL CONSTRAINT answer_trigger_check CHECK (trigger_kind = 'PATH_UPDATE'),
  trigger_id uuid NOT NULL CONSTRAINT answer_trigger_fk REFERENCES held_copy.line_update(update_id) ON DELETE CASCADE,
  outcome text NOT NULL CONSTRAINT answer_outcome_check CHECK (outcome IN ('READY','READY_WITH_RESERVATION','FAILED')),
  failure_code text CONSTRAINT answer_failure_code_check CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,95}$'),
  writer_lineage jsonb CONSTRAINT answer_writer_lineage_check CHECK (writer_lineage IS NULL OR jsonb_typeof(writer_lineage) = 'object'),
  checker_lineage jsonb CONSTRAINT answer_checker_lineage_check CHECK (checker_lineage IS NULL OR jsonb_typeof(checker_lineage) = 'object'),
  rounds smallint NOT NULL CONSTRAINT answer_rounds_check CHECK (rounds BETWEEN 0 AND 32),
  artifact_refs jsonb NOT NULL CONSTRAINT answer_artifact_refs_check CHECK (jsonb_typeof(artifact_refs) = 'array'
    AND jsonb_array_length(artifact_refs) <= 64),
  spent_micros bigint NOT NULL CONSTRAINT answer_spent_check CHECK (spent_micros BETWEEN 0 AND 100000000),
  copy_version integer NOT NULL CONSTRAINT answer_copy_version_check CHECK (copy_version BETWEEN 1 AND 100000),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb CONSTRAINT answer_content_size CHECK (content_ciphertext IS NULL OR octet_length(content_ciphertext::text) <= 1048576),
  content_attestation bytea,
  CONSTRAINT answer_once UNIQUE (copy_id, answer_seq),
  CONSTRAINT answer_one_per_trigger UNIQUE (copy_id, trigger_kind, trigger_id),
  CONSTRAINT answer_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE,
  CONSTRAINT answer_shape CHECK (
    (outcome = 'FAILED') = (failure_code IS NOT NULL)
    AND (outcome = 'FAILED') = (content_ciphertext IS NULL)
    AND (outcome = 'FAILED' OR (rounds >= 1 AND writer_lineage IS NOT NULL AND checker_lineage IS NOT NULL)))
);
CREATE INDEX IF NOT EXISTS answer_dig ON held_copy.answer (run_id);
CREATE INDEX IF NOT EXISTS answer_owner ON held_copy.answer (owner_ref);
SELECT core.install_truncate_guard('held_copy.answer');

-- 4. Each dig's stored input, its AI material, and the end of its work -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS held_copy.input (
  dig_run_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  work_item_id text NOT NULL CONSTRAINT input_work_item_check CHECK (work_item_id ~ '^[\x21-\x7e]{1,200}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT input_content_size CHECK (octet_length(content_ciphertext::text) <= 1048576),
  content_attestation bytea NOT NULL,
  CONSTRAINT input_its_own_run CHECK (run_id = dig_run_id),
  CONSTRAINT input_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS input_owner ON held_copy.input (owner_ref);
SELECT core.install_truncate_guard('held_copy.input');

-- One per dig, written by the API at Start: the page as of the copy's moment with the copy's rows on it, as the dig's AI reads it.
CREATE TABLE IF NOT EXISTS held_copy.material (
  material_id uuid PRIMARY KEY,
  run_id uuid NOT NULL CONSTRAINT material_one_per_dig UNIQUE,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT material_content_size CHECK (octet_length(content_ciphertext::text) <= 4194304),
  content_attestation bytea NOT NULL,
  CONSTRAINT material_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS material_owner ON held_copy.material (owner_ref);
SELECT core.install_truncate_guard('held_copy.material');

CREATE TABLE IF NOT EXISTS held_copy.finished (
  run_id uuid PRIMARY KEY,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT finished_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS finished_owner ON held_copy.finished (owner_ref);
SELECT core.install_truncate_guard('held_copy.finished');

-- 5. The guards --------------------------------------------------------------------------------------------------------------------
-- Every text is sealed under the key of the dig that wrote it: 0132's check, called as it is, bound to the row's own id under its
-- run_id (the run must use content encryption, its private content must be live, the envelope must carry the runner's or the API's
-- attestation under that run's secret).
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON held_copy.line_update;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON held_copy.line_update
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('update_id');
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON held_copy.answer;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON held_copy.answer
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('update_id');
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON held_copy.input;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON held_copy.input
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('dig_run_id');
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON held_copy.material;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON held_copy.material
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('material_id');

-- Insert only. One change a copy's row allows: its Delete mark, set once, by the transaction that sets it, nothing else changed. A row
-- goes only with another row's deletion (the cascades: its copy's, its dig's or its account's, or an attestation secret's), or, for a
-- turn, a row, a version, an input, a material or an end mark, inside the transaction that marked its copy deleted. Anything else is
-- refused, 55000 HELD_COPY_APPEND_ONLY, whoever asks. It reads no setting.
CREATE OR REPLACE FUNCTION held_copy.guard_record() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_old jsonb := pg_catalog.to_jsonb(OLD);
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_new := pg_catalog.to_jsonb(NEW);
    IF TG_TABLE_NAME = 'copy' AND (v_old->>'deleted_at') IS NULL AND (v_new->>'deleted_at') IS NOT NULL
      AND (v_new->>'deleted_xid')::xid8 = pg_catalog.pg_current_xact_id()
      AND (v_new - 'deleted_at' - 'deleted_xid') = (v_old - 'deleted_at' - 'deleted_xid') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='HELD_COPY_APPEND_ONLY';
  END IF;
  IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME NOT IN ('copy','dig') AND EXISTS (SELECT 1 FROM held_copy.copy AS copy
      WHERE copy.copy_id = (v_old->>'copy_id')::uuid AND copy.deleted_xid = pg_catalog.pg_current_xact_id()) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='HELD_COPY_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_record ON held_copy.copy;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.copy FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.dig;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.dig FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.turn;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.turn FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.line_update;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.line_update FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.answer;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.answer FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.input;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.input FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.material;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.material FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();
DROP TRIGGER IF EXISTS guard_record ON held_copy.finished;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.finished FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- 6. Helpers (no login's) --------------------------------------------------------------------------------------------------------
-- The public page's state for a copy of it: OPEN, UNDER_REVIEW (hidden for a review: the copy is closed) or TAKEN_DOWN (no longer
-- public: the copy goes).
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
  IF identity.public_review_held(p_publication_ref) THEN RETURN 'UNDER_REVIEW'; END IF;
  RETURN 'OPEN';
END;
$$;

-- Where a turn taken at p_taken_at stands on the copy's line of one path: how many earlier turns have no row yet, and the text it
-- writes on: the newest finished row before it (HELD), else the page as of the copy's moment (PAGE).
CREATE OR REPLACE FUNCTION held_copy.line_front(p_copy_id uuid, p_parent_run_id uuid, p_position_ref text, p_taken_at timestamptz)
RETURNS TABLE (waiting integer, base_kind text, base_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT
    (SELECT pg_catalog.count(*)::integer FROM held_copy.turn AS turn
      WHERE turn.copy_id = p_copy_id AND turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref
        AND turn.taken_at < p_taken_at
        AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id)),
    CASE WHEN base.update_id IS NULL THEN 'PAGE' ELSE 'HELD' END, base.update_id
  FROM (SELECT 1) AS one LEFT JOIN LATERAL (SELECT written.update_id FROM held_copy.turn AS turn
      JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
    WHERE turn.copy_id = p_copy_id AND turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref
      AND turn.taken_at < p_taken_at AND written.outcome IN ('READY','READY_WITH_RESERVATION')
    ORDER BY turn.taken_at DESC, turn.update_id LIMIT 1) AS base ON true
$$;

-- The copy's own line, every turn in order, with its row when written: [{update_id, run_id, parent_run_id, position_ref,
-- kind, climb_step, attempt, cause_kind, cause_id, copy_version, taken_at, state (WRITING or the outcome), changed, based_on_kind,
-- based_on_id, fate_before, fate_after, failure_code, writer_lineage, checker_lineage, rounds, artifact_refs, recorded_at, content}].
-- Each envelope opens under its own run_id.
CREATE OR REPLACE FUNCTION held_copy.line_json(p_copy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('update_id', turn.update_id, 'run_id', turn.run_id,
      'parent_run_id', turn.parent_run_id, 'position_ref', turn.position_ref, 'kind', turn.kind, 'climb_step', turn.climb_step,
      'attempt', turn.attempt, 'cause_kind', turn.cause_kind, 'cause_id', turn.cause_id, 'copy_version', turn.copy_version,
      'taken_at', turn.taken_at, 'state', COALESCE(written.outcome, 'WRITING'), 'changed', written.changed,
      'based_on_kind', written.based_on_kind, 'based_on_id', written.based_on_id, 'fate_before', written.fate_before,
      'fate_after', written.fate_after, 'failure_code', written.failure_code, 'writer_lineage', written.writer_lineage,
      'checker_lineage', written.checker_lineage, 'rounds', written.rounds, 'artifact_refs', written.artifact_refs,
      'recorded_at', written.recorded_at, 'content', written.content_ciphertext)
      ORDER BY turn.parent_run_id, turn.position_ref, turn.taken_at, turn.update_id), '[]'::jsonb)
  FROM held_copy.turn AS turn LEFT JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
  WHERE turn.copy_id = p_copy_id
$$;

-- The copy's main-answer versions, oldest first, in 0138's shape. Each envelope opens under its own run_id.
CREATE OR REPLACE FUNCTION held_copy.answers_json(p_copy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('update_id', answer.update_id, 'run_id', answer.run_id,
      'answer_seq', answer.answer_seq, 'based_on_update_id', answer.based_on_update_id, 'trigger_kind', answer.trigger_kind,
      'trigger_id', answer.trigger_id, 'outcome', answer.outcome, 'failure_code', answer.failure_code, 'copy_version', answer.copy_version,
      'recorded_at', answer.recorded_at, 'content', answer.content_ciphertext) ORDER BY answer.answer_seq), '[]'::jsonb)
  FROM held_copy.answer AS answer WHERE answer.copy_id = p_copy_id
$$;

-- The copy's digs, in order: [{dig_run_id, dig_order, parent_kind, parent_run_id, parent_update_id, position_ref, dig_level,
-- holds_private_text, copy_version, joined_at, finished}].
CREATE OR REPLACE FUNCTION held_copy.digs_json(p_copy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', dig.dig_run_id, 'dig_order', dig.dig_order,
      'parent_kind', dig.parent_kind, 'parent_run_id', dig.parent_run_id, 'parent_update_id', dig.parent_update_id,
      'position_ref', dig.position_ref, 'dig_level', dig.dig_level, 'holds_private_text', dig.holds_private_text,
      'copy_version', dig.copy_version, 'joined_at', dig.joined_at,
      'finished', EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id)) ORDER BY dig.dig_order), '[]'::jsonb)
  FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id
$$;

-- Whether a dig of the copy is still running: work of its run not ended (and not paused at the month wall), or a turn on the copy's
-- line with no row yet.
CREATE OR REPLACE FUNCTION held_copy.copy_running(p_copy_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id
    AND ((EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id AND work.state NOT IN ('DONE','FAILED'))
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = dig.dig_run_id
          ORDER BY pause.event_no DESC LIMIT 1), false))
      OR EXISTS (SELECT 1 FROM held_copy.turn AS turn WHERE turn.run_id = dig.dig_run_id
        AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id))))
$$;

-- Marks the copy deleted and takes every text of it at once: its digs' turns with their rows, its versions, inputs, materials and end
-- marks, and its digs' picks in 0135's tables (inside 0171's scope for them, which 0135's guard asks). The copy's row and its digs' rows
-- stay, with no text, until each dig's run's deletion takes them; the dig runs themselves stay until their own deletion.
CREATE OR REPLACE FUNCTION held_copy.mark_deleted(p_copy_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE held_copy.copy SET deleted_at = pg_catalog.clock_timestamp(), deleted_xid = pg_catalog.pg_current_xact_id()
  WHERE copy_id = p_copy_id AND deleted_at IS NULL;
  DELETE FROM held_copy.answer WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.turn WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.input WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.material WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.finished WHERE copy_id = p_copy_id;
  PERFORM identity.open_forget_scope('dig_picks');
  DELETE FROM identity.dig_pick_set AS picked WHERE picked.run_id IN (SELECT dig.dig_run_id FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id);
  PERFORM identity.close_forget_scope('dig_picks');
END;
$$;

-- 7. The API's, on the billing role, inside the person's own signed-in request ------------------------------------------------------
-- Each writer refuses 42501 REQUEST_OWNER_MISMATCH outside p_owner_ref's own signed-in request (0130's context, never true outside a
-- request, for any login); each reader answers null there. Every API door takes the person's lock on the page first, then the copy's.

-- The dig joins the person's copy of the public debate, made now when there is none (its moment: the newest page change now; its first
-- dig: this one). JOINED with the copy, the dig's order and level and whether it holds private text; ALREADY (the same join again, with
-- the same answers); NOT_OWNED (the run is not the person's live debate); NOT_PUBLIC; HIDDEN (hidden for a review: the copy is closed);
-- CONFLICT (the run is already a dig elsewhere, or the debate itself); NOT_A_DIG (the run carries no dig mark: only a run made as a dig
-- may join, so 0248's rule keeps it from being deleted alone); NOT_FRESH (the run already has picks or work that ended: it may carry
-- text of its own, so it cannot be a copy's dig, least of all the first); PARENT_UNKNOWN (the parent is not the debate, an allowed dig on
-- its page named with its page row, or a dig of this copy); NEWER_THAN_COPY (the place changed on the page after the copy's
-- moment); TOO_DEEP (past level ten); NOT_LIVE (the run keeps no attestation secret, or its private content is gone).
CREATE OR REPLACE FUNCTION held_copy.join_dig(p_owner_ref uuid, p_publication_ref uuid, p_dig_run_id uuid, p_parent_run_id uuid,
  p_parent_update_id uuid, p_position_ref text)
RETURNS TABLE (outcome text, copy_id uuid, dig_order integer, dig_level integer, holds_private_text boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
  v_copy held_copy.copy%ROWTYPE;
  v_found held_copy.dig%ROWTYPE;
  v_parent held_copy.dig%ROWTYPE;
  v_kind text;
  v_level integer := 1;
  v_step uuid;
  v_hops integer := 0;
  v_order integer;
  v_holds boolean;
  v_seq integer;
  v_update uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_dig_run_id IS NULL OR p_parent_run_id IS NULL OR p_parent_run_id = p_dig_run_id
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  -- The public tree's own lock first, as 0147's join takes it, so a public join of the same run waits for this one and then finds it.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || p_owner_ref::text || ':' || p_publication_ref::text, 0));
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_dig_run_id) OR identity.web_evidence_run_owner(p_dig_run_id) IS DISTINCT FROM p_owner_ref THEN
    RETURN QUERY SELECT 'NOT_OWNED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  SELECT * INTO v_found FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_dig_run_id;
  IF FOUND THEN
    IF v_found.owner_ref = p_owner_ref AND v_found.parent_run_id = p_parent_run_id AND v_found.position_ref = p_position_ref
      AND v_found.parent_update_id IS NOT DISTINCT FROM p_parent_update_id
      AND EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = v_found.copy_id AND copy.publication_ref = p_publication_ref
        AND copy.deleted_at IS NULL) THEN
      RETURN QUERY SELECT 'ALREADY'::text, v_found.copy_id, v_found.dig_order, v_found.dig_level::integer, v_found.holds_private_text; RETURN;
    END IF;
    RETURN QUERY SELECT 'CONFLICT'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  v_root := core.run_of_publication(p_publication_ref);
  IF held_copy.page_state(p_publication_ref) = 'TAKEN_DOWN' THEN
    RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  IF held_copy.page_state(p_publication_ref) = 'UNDER_REVIEW' THEN
    RETURN QUERY SELECT 'HIDDEN'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  -- A debate already in a tree, a public contribution, or the debate itself is no dig of a copy.
  IF p_dig_run_id = v_root OR EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = p_dig_run_id)
    OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_dig_run_id) THEN
    RETURN QUERY SELECT 'CONFLICT'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  -- Only a run made as a dig (0171's mark, which the statement that creates a dig's run writes), and only while it is fresh: no picks yet
  -- and no work of it ended (Start joins right after the run is made, when its first work may already be queued or claimed).
  IF NOT identity.run_is_dig(p_dig_run_id) THEN
    RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM identity.dig_pick_set AS picked WHERE picked.run_id = p_dig_run_id)
    OR EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = p_dig_run_id AND work.state IN ('DONE','FAILED')) THEN
    RETURN QUERY SELECT 'NOT_FRESH'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = p_dig_run_id)
    OR NOT COALESCE(core.run_private_content_is_live(p_dig_run_id), false) THEN
    RETURN QUERY SELECT 'NOT_LIVE'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
    AND copy.deleted_at IS NULL;
  IF FOUND THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
  END IF;
  -- The parent.
  IF p_parent_run_id = v_root THEN
    IF p_parent_update_id IS NOT NULL THEN
      RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
    END IF;
    v_kind := 'PUBLIC';
  ELSE
    SELECT * INTO v_parent FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_parent_run_id AND dig.copy_id = v_copy.copy_id;
    IF FOUND THEN
      IF p_parent_update_id IS NOT NULL THEN
        RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
      END IF;
      v_kind := 'HELD';
      v_level := v_parent.dig_level + 1;
    ELSE
      IF p_parent_update_id IS NULL OR NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
          JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = update_row.dig_run_id
        WHERE update_row.update_id = p_parent_update_id AND update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH'
          AND update_row.dig_run_id = p_parent_run_id AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(p_parent_run_id)) THEN
        RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
      END IF;
      v_kind := 'PUBLIC';
      v_step := p_parent_run_id;
      WHILE v_step <> v_root AND v_hops < 12 LOOP
        v_level := v_level + 1;
        v_hops := v_hops + 1;
        SELECT contribution.parent_run_id INTO v_step FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_step;
        EXIT WHEN NOT FOUND;
      END LOOP;
    END IF;
  END IF;
  IF v_level > 10 THEN
    RETURN QUERY SELECT 'TOO_DEEP'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  -- A public place that changed on the page after the copy's moment: the dig it names reached the page later, or a row of the page
  -- rewrote this path later.
  IF v_copy.copy_id IS NOT NULL AND v_kind = 'PUBLIC' AND EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
      LEFT JOIN identity.path_update_turn AS turn ON turn.update_id = update_row.update_id
    WHERE update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH' AND update_row.update_seq > v_copy.rests_on_seq
      AND ((p_parent_run_id <> v_root AND update_row.dig_run_id = p_parent_run_id)
        OR (turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref))) THEN
    RETURN QUERY SELECT 'NEWER_THAN_COPY'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
  END IF;
  IF v_copy.copy_id IS NULL THEN
    IF v_kind = 'HELD' THEN
      RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::boolean; RETURN;
    END IF;
    SELECT update_row.update_seq, update_row.update_id INTO v_seq, v_update FROM identity.public_debate_update AS update_row
    WHERE update_row.publication_ref = p_publication_ref ORDER BY update_row.update_seq DESC LIMIT 1;
    INSERT INTO held_copy.copy (copy_id, owner_ref, publication_ref, root_run_id, first_run_id, rests_on_seq, rests_on_update_id, rests_on_at)
    VALUES (gen_random_uuid(), p_owner_ref, p_publication_ref, v_root, p_dig_run_id, COALESCE(v_seq, 0), v_update, pg_catalog.clock_timestamp())
    RETURNING * INTO v_copy;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
  END IF;
  SELECT COALESCE(pg_catalog.max(dig.dig_order), 0) + 1 INTO v_order FROM held_copy.dig AS dig WHERE dig.copy_id = v_copy.copy_id;
  v_holds := v_order > 1;
  INSERT INTO held_copy.dig (dig_run_id, copy_id, owner_ref, dig_order, parent_kind, parent_run_id, parent_update_id, held_parent_run_id,
    position_ref, dig_level, holds_private_text, copy_version)
  VALUES (p_dig_run_id, v_copy.copy_id, p_owner_ref, v_order, v_kind, p_parent_run_id, p_parent_update_id,
    CASE WHEN v_kind = 'HELD' THEN p_parent_run_id END, p_position_ref, v_level, v_holds, v_copy.version);
  RETURN QUERY SELECT 'JOINED'::text, v_copy.copy_id, v_order, v_level, v_holds;
END;
$$;

-- The dig's picks and Start's decision that nothing was typed, into 0135's tables as 0255's writer stores them, for a dig of the
-- person's live copy. The decision may be true only beside picks that are each an AI suggestion as it was, and never for a dig that holds
-- private text (22023 HELD_COPY_NOTHING_TYPED_REFUSED: its material may carry words no check has read). RECORDED, ALREADY (the set is
-- there: a second write changes nothing), NOT_A_DIG, NOT_OWNED, TAKEN_DOWN (the page is no longer public: nothing more is written). The set's path is left empty, so 0135's sweep never takes it.
CREATE OR REPLACE FUNCTION held_copy.record_picks(p_owner_ref uuid, p_run_id uuid, p_picks jsonb, p_nothing_typed boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_count integer;
BEGIN
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_nothing_typed IS NULL
    OR p_picks IS NULL OR pg_catalog.jsonb_typeof(p_picks) <> 'array' OR pg_catalog.jsonb_array_length(p_picks) > 16
    OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_picks) AS pick(value)
      WHERE pg_catalog.jsonb_typeof(pick.value) <> 'object'
        OR (SELECT pg_catalog.array_agg(key ORDER BY key) FROM pg_catalog.jsonb_object_keys(pick.value) AS key)
          IS DISTINCT FROM ARRAY['attestation','author','content','kind','place','suggestion_id']
        OR pg_catalog.jsonb_typeof(pick.value->'kind') <> 'string' OR pg_catalog.jsonb_typeof(pick.value->'place') <> 'string'
        OR pg_catalog.jsonb_typeof(pick.value->'author') <> 'string'
        OR pg_catalog.jsonb_typeof(pick.value->'suggestion_id') NOT IN ('string','null')
        OR pg_catalog.jsonb_typeof(pick.value->'content') <> 'object'
        OR pg_catalog.jsonb_typeof(pick.value->'attestation') <> 'string'
        OR (pick.value->>'attestation') !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_PICKS_INVALID';
  END IF;
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  -- 0135's per-run locks, lower run first, as every picks writer and the deletion take them.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_run_id, v_dig.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_run_id, v_dig.parent_run_id)::text, 0));
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_OWNED'; END IF;
  IF held_copy.page_state((SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id)) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF EXISTS (SELECT 1 FROM identity.dig_pick_set AS pick_set WHERE pick_set.run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  IF p_nothing_typed AND v_dig.holds_private_text THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_NOTHING_TYPED_REFUSED';
  END IF;
  IF p_nothing_typed AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_picks) AS pick(value) WHERE pick.value->>'author' <> 'AI_SUGGESTION') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_PICKS_INVALID';
  END IF;
  v_count := pg_catalog.jsonb_array_length(p_picks);
  INSERT INTO identity.dig_pick_set (run_id, owner_ref, parent_run_id, position_ref, pick_count, nothing_typed)
  VALUES (p_run_id, p_owner_ref, v_dig.parent_run_id, NULL, v_count, p_nothing_typed);
  INSERT INTO identity.dig_pick (run_id, pick_no, owner_ref, kind, suggestion_id, place, author, content_ciphertext, content_attestation)
  SELECT p_run_id, pick.ordinality::smallint, p_owner_ref, pick.value->>'kind', pick.value->>'suggestion_id', pick.value->>'place',
    pick.value->>'author', pick.value->'content', pg_catalog.decode(pick.value->>'attestation', 'hex')
  FROM pg_catalog.jsonb_array_elements(p_picks) WITH ORDINALITY AS pick(value, ordinality)
  ORDER BY pick.ordinality;
  RETURN 'RECORDED';
END;
$$;

-- What the dig's AI reads, sealed by the API under the dig's key and bound to material_id: once per dig. RECORDED, ALREADY, NOT_A_DIG,
-- NOT_LIVE, TAKEN_DOWN.
CREATE OR REPLACE FUNCTION held_copy.record_material(p_owner_ref uuid, p_material_id uuid, p_run_id uuid, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
BEGIN
  IF p_owner_ref IS NULL OR p_material_id IS NULL OR p_run_id IS NULL OR p_content IS NULL OR p_attestation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state((SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id)) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.material_id = p_material_id OR material.run_id = p_run_id) THEN
    RETURN 'ALREADY';
  END IF;
  INSERT INTO held_copy.material (material_id, run_id, copy_id, owner_ref, content_ciphertext, content_attestation)
  VALUES (p_material_id, p_run_id, v_dig.copy_id, p_owner_ref, p_content, p_attestation);
  RETURN 'RECORDED';
END;
$$;

-- The person's copy of a public debate, the state "this debate is your private copy" for its owner: {copy_id, publication_ref, root_run_id, made_at, rests_on_seq, rests_on_update_id, rests_on_at,
-- version, state, digs, line, answers}. state OPEN, UNDER_REVIEW or TAKEN_DOWN; line and answers (the copy's rows, in the public rows'
-- shapes, each sealed under its own run_id) only while OPEN. Null when the person has no live copy of it, and outside their own request.
CREATE OR REPLACE FUNCTION held_copy.read_own_copy(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_copy held_copy.copy%ROWTYPE;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
    AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_state := held_copy.page_state(p_publication_ref);
  RETURN pg_catalog.jsonb_build_object('copy_id', v_copy.copy_id, 'publication_ref', v_copy.publication_ref, 'root_run_id', v_copy.root_run_id,
    'made_at', v_copy.made_at, 'rests_on_seq', v_copy.rests_on_seq, 'rests_on_update_id', v_copy.rests_on_update_id,
    'rests_on_at', v_copy.rests_on_at, 'version', v_copy.version, 'state', v_state, 'digs', held_copy.digs_json(v_copy.copy_id),
    'line', CASE WHEN v_state = 'OPEN' THEN held_copy.line_json(v_copy.copy_id) ELSE '[]'::jsonb END,
    'answers', CASE WHEN v_state = 'OPEN' THEN held_copy.answers_json(v_copy.copy_id) ELSE '[]'::jsonb END);
END;
$$;

-- The person's Delete of their whole copy of a public debate, with every dig on it. {outcome: DELETED, digs: [the dig runs, in order,
-- whose own deletion is owed]}; RUNNING (a dig of the copy still runs: nothing is taken, the page asks to wait); NOT_FOUND (no live
-- copy of theirs). Every text of the copy goes at once; the runs themselves are deleted by their own deletion, which takes the rows left.
CREATE OR REPLACE FUNCTION held_copy.delete_copy(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_copy held_copy.copy%ROWTYPE;
  v_digs jsonb;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || p_owner_ref::text || ':' || p_publication_ref::text, 0));
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
    AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FOUND', 'digs', '[]'::jsonb); END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
  SELECT COALESCE(pg_catalog.jsonb_agg(dig.dig_run_id ORDER BY dig.dig_order), '[]'::jsonb) INTO v_digs FROM held_copy.dig AS dig
  WHERE dig.copy_id = v_copy.copy_id;
  IF held_copy.copy_running(v_copy.copy_id) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'digs', v_digs);
  END IF;
  PERFORM held_copy.mark_deleted(v_copy.copy_id);
  RETURN pg_catalog.jsonb_build_object('outcome', 'DELETED', 'digs', v_digs);
END;
$$;

-- 8. The runner's, on the cross-account marker -------------------------------------------------------------------------------------
-- A dig of a copy as the runner needs it: {copy_id, publication_ref, root_run_id, owner_ref, dig_order, parent_kind, parent_run_id,
-- parent_update_id, position_ref, dig_level, holds_private_text, copy_version, rests_on_seq, rests_on_update_id, rests_on_at, state,
-- deleted, finished}; null when it is no dig of a copy.
CREATE OR REPLACE FUNCTION held_copy.read_dig(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('copy_id', dig.copy_id, 'publication_ref', copy.publication_ref, 'root_run_id', copy.root_run_id,
    'owner_ref', dig.owner_ref, 'dig_order', dig.dig_order, 'parent_kind', dig.parent_kind, 'parent_run_id', dig.parent_run_id,
    'parent_update_id', dig.parent_update_id, 'position_ref', dig.position_ref, 'dig_level', dig.dig_level,
    'holds_private_text', dig.holds_private_text, 'copy_version', dig.copy_version, 'rests_on_seq', copy.rests_on_seq,
    'rests_on_update_id', copy.rests_on_update_id, 'rests_on_at', copy.rests_on_at, 'state', held_copy.page_state(copy.publication_ref),
    'deleted', copy.deleted_at IS NOT NULL,
    'finished', EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id))
  FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id
$$;

-- The material the API sealed for the dig: {material_id, recorded_at, content}, null when none, the copy is deleted or its page taken down.
CREATE OR REPLACE FUNCTION held_copy.read_material(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('material_id', material.material_id, 'recorded_at', material.recorded_at, 'content', material.content_ciphertext)
  FROM held_copy.material AS material JOIN held_copy.copy AS copy ON copy.copy_id = material.copy_id
  WHERE material.run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
$$;

-- The dig's own paths, once, under its own key: RECORDED, ALREADY, NOT_LIVE, NOT_A_DIG, DELETED, TAKEN_DOWN. And read back: {work_item_id,
-- content}.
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
  IF EXISTS (SELECT 1 FROM held_copy.input AS input WHERE input.dig_run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  INSERT INTO held_copy.input (dig_run_id, run_id, copy_id, owner_ref, work_item_id, content_ciphertext, content_attestation)
  VALUES (p_run_id, p_run_id, v_dig.copy_id, v_dig.owner_ref, p_work_item_id, p_content, p_attestation);
  RETURN 'RECORDED';
END;
$$;

CREATE OR REPLACE FUNCTION held_copy.read_input(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('work_item_id', input.work_item_id, 'content', input.content_ciphertext)
  FROM held_copy.input AS input JOIN held_copy.copy AS copy ON copy.copy_id = input.copy_id
  WHERE input.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
$$;

-- The line of the dig's copy (held_copy.line_json), null when it is no dig of a live copy or its page was taken down.
CREATE OR REPLACE FUNCTION held_copy.read_line(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT held_copy.line_json(dig.copy_id) FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
$$;

-- The main-answer versions of the dig's copy (held_copy.answers_json), null when it is no dig of a live copy or its page was taken down.
CREATE OR REPLACE FUNCTION held_copy.read_answers(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT held_copy.answers_json(dig.copy_id) FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
$$;

-- Where a climb from this run goes next: a dig of a copy names its parent and path (kind HELD); a dig on the public page names its
-- contribution's (kind PUBLIC); null at the debate itself (the main answer is next) or for any other run.
-- {parent_run_id, position_ref, root_run_id, kind}.
CREATE OR REPLACE FUNCTION held_copy.read_climb_next(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(
    (SELECT pg_catalog.jsonb_build_object('parent_run_id', dig.parent_run_id, 'position_ref', dig.position_ref, 'root_run_id', copy.root_run_id, 'kind', 'HELD')
      FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id WHERE dig.dig_run_id = p_run_id),
    (SELECT pg_catalog.jsonb_build_object('parent_run_id', contribution.parent_run_id, 'position_ref', contribution.position_ref,
        'root_run_id', contribution.root_run_id, 'kind', 'PUBLIC')
      FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id))
$$;

-- A turn on the copy's line: 0138's shape and rule, on the copy. DIG: the dig's own path, step 0. CLIMB: a path of the debate, of an
-- allowed dig on its page or of a dig of this copy, caused by a changed row of the same dig. TAKEN, ALREADY, CONFLICT (this id or
-- step and attempt stands elsewhere, or a later attempt with no FAILED one before it), NOT_LIVE, NOT_A_DIG, NO_CAUSE, DELETED, TAKEN_DOWN
-- (the page is no longer public; while it is only hidden for a review, a running dig still writes).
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
    OR p_cause_kind IS NULL OR p_cause_kind NOT IN ('PATH_UPDATE','DIG_SETTLED') OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 3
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

-- Where a turn stands: null when none; else {update_id, run_id, parent_run_id, position_ref, kind, climb_step, attempt, cause_kind,
-- cause_id, state (DONE, FRONT, WAITING), waiting_for, base_kind, base_id}.
CREATE OR REPLACE FUNCTION held_copy.read_turn(p_update_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_turn held_copy.turn%ROWTYPE;
  v_front record;
BEGIN
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_front FROM held_copy.line_front(v_turn.copy_id, v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
  RETURN pg_catalog.jsonb_build_object('update_id', v_turn.update_id, 'run_id', v_turn.run_id, 'parent_run_id', v_turn.parent_run_id,
    'position_ref', v_turn.position_ref, 'kind', v_turn.kind, 'climb_step', v_turn.climb_step, 'attempt', v_turn.attempt,
    'cause_kind', v_turn.cause_kind, 'cause_id', v_turn.cause_id,
    'state', CASE WHEN EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = p_update_id) THEN 'DONE'
      WHEN v_front.waiting = 0 THEN 'FRONT' ELSE 'WAITING' END,
    'waiting_for', v_front.waiting, 'base_kind', v_front.base_kind, 'base_id', v_front.base_id);
END;
$$;

-- The row, set once, on its turn: 0138's rule on the copy. RECORDED, ALREADY, NOT_LIVE, NO_TURN, DELETED, TAKEN_DOWN, WAIT_TURN (an earlier turn of
-- the path holds it), BASE_MOVED (p_based_on is not the copy's text before this turn, or names no page row the copy rests on: nothing
-- written, the runner rebuilds its material). A row that breaks a table rule is refused by that rule; an envelope bound elsewhere by
-- 0132's check.
CREATE OR REPLACE FUNCTION held_copy.record_update(p_update_id uuid, p_based_on_kind text, p_based_on_id uuid, p_outcome text,
  p_failure_code text, p_changed boolean, p_fate_before text, p_fate_after text, p_writer_lineage jsonb, p_checker_lineage jsonb,
  p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_turn held_copy.turn%ROWTYPE;
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_front record;
BEGIN
  IF p_update_id IS NULL OR p_artifact_refs IS NULL OR p_based_on_kind IS NULL OR p_based_on_kind NOT IN ('PAGE','HELD') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_turn.copy_id::text, 0));
  SELECT * INTO v_turn FROM held_copy.turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = v_turn.run_id;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_turn.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN 'DELETED'; END IF;
  IF identity.web_evidence_run_owner(v_turn.run_id) IS DISTINCT FROM v_dig.owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state(v_copy.publication_ref) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = p_update_id) THEN RETURN 'ALREADY'; END IF;
  SELECT * INTO v_front FROM held_copy.line_front(v_turn.copy_id, v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
  IF v_front.waiting > 0 THEN RETURN 'WAIT_TURN'; END IF;
  IF v_front.base_kind IS DISTINCT FROM p_based_on_kind OR (p_based_on_kind = 'HELD' AND v_front.base_id IS DISTINCT FROM p_based_on_id)
    OR (p_based_on_kind = 'PAGE' AND p_based_on_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
      WHERE update_row.update_id = p_based_on_id AND update_row.publication_ref = v_copy.publication_ref AND update_row.update_seq <= v_copy.rests_on_seq)) THEN
    RETURN 'BASE_MOVED';
  END IF;
  INSERT INTO held_copy.line_update (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome,
    failure_code, changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation)
  VALUES (p_update_id, v_turn.run_id, v_turn.copy_id, v_turn.owner_ref, v_turn.parent_run_id, v_turn.position_ref, p_based_on_kind, p_based_on_id,
    p_outcome, p_failure_code, p_changed, p_fate_before, p_fate_after, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs,
    p_content, p_attestation);
  RETURN 'RECORDED';
END;
$$;

-- The copy's next main-answer version, set once per trigger, on the newest (none: the page's answer as of the copy's
-- moment), sealed under the dig's key. RECORDED with its number, ALREADY (this update or this trigger's, with its number), NOT_LIVE,
-- NOT_A_DIG, DELETED, TAKEN_DOWN, NO_CAUSE (the trigger is no changed row of this dig on a path of the debate itself), BASE_MOVED.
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

-- The dig's work on the copy has ended (its rewrite, climb and main answer). RECORDED, ALREADY, NOT_A_DIG, DELETED.
CREATE OR REPLACE FUNCTION held_copy.mark_finished(p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NOT NULL) THEN RETURN 'DELETED'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  INSERT INTO held_copy.finished (run_id, copy_id, owner_ref) VALUES (p_run_id, v_dig.copy_id, v_dig.owner_ref);
  RETURN 'RECORDED';
END;
$$;

-- The digs whose work on the copy a stopped runner still owes: on a live copy, not finished, joined before p_before, their run's work all ended
-- (DONE or FAILED) and not paused, oldest first, at most p_limit (1 to 500): a JSON array of run ids.
CREATE OR REPLACE FUNCTION held_copy.read_unfinished(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(owed.dig_run_id ORDER BY owed.joined_at, owed.dig_run_id) FROM (
      SELECT dig.dig_run_id, dig.joined_at FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE copy.deleted_at IS NULL AND dig.joined_at < p_before
        AND NOT EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id)
        AND identity.web_evidence_run_owner(dig.dig_run_id) IS NOT NULL
        AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id AND work.state NOT IN ('DONE','FAILED'))
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = dig.dig_run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)
      ORDER BY dig.joined_at, dig.dig_run_id LIMIT p_limit) AS owed), '[]'::jsonb);
END;
$$;

-- 9. A take-down, for the later sweep (the cross-account marker) ---------------------------------------------------------------------
-- Once a page is no longer public, every copy of it goes: each live copy marked deleted and its texts taken at once, and
-- every copy of the page still waiting for its runs' deletion named, so the sweep deletes those runs and tells each person.
-- {outcome: TAKEN_DOWN, copies: [{copy_id, owner_ref, digs: [run ids]}]}; NOT_TAKEN_DOWN while the page is public or hidden for a review
-- (nothing changes).
CREATE OR REPLACE FUNCTION held_copy.take_down(p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_copy held_copy.copy%ROWTYPE;
BEGIN
  IF p_publication_ref IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  IF held_copy.page_state(p_publication_ref) <> 'TAKEN_DOWN' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_TAKEN_DOWN', 'copies', '[]'::jsonb);
  END IF;
  FOR v_copy IN SELECT * FROM held_copy.copy AS copy WHERE copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL
      ORDER BY copy.copy_id LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy.copy_id::text, 0));
    PERFORM held_copy.mark_deleted(v_copy.copy_id);
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('outcome', 'TAKEN_DOWN', 'copies', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'copy_id', copy.copy_id, 'owner_ref', copy.owner_ref,
      'digs', (SELECT COALESCE(pg_catalog.jsonb_agg(dig.dig_run_id ORDER BY dig.dig_order), '[]'::jsonb) FROM held_copy.dig AS dig WHERE dig.copy_id = copy.copy_id))
      ORDER BY copy.made_at, copy.copy_id)
    FROM held_copy.copy AS copy WHERE copy.publication_ref = p_publication_ref), '[]'::jsonb));
END;
$$;

-- 10. The export reader -----------------------------------------------------------------------------------------------------------
-- The leased export's account (0128's gate): its copies and their digs as codes and times, and what its digs wrote on them (the copy's
-- rows, its main-answer versions and each dig's own paths) as envelopes under each dig's own key. The material holds the public page's
-- text, which is no one's: it stays out, as 0147's page copies do.
CREATE OR REPLACE FUNCTION held_copy.read_data_export(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN pg_catalog.jsonb_build_object(
    'copies', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('copy_id', copy.copy_id, 'publication_ref', copy.publication_ref,
        'made_at', copy.made_at, 'rests_on_at', copy.rests_on_at, 'version', copy.version, 'deleted_at', copy.deleted_at,
        'digs', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', dig.dig_run_id, 'dig_order', dig.dig_order,
            'dig_level', dig.dig_level, 'parent_kind', dig.parent_kind, 'position_ref', dig.position_ref,
            'holds_private_text', dig.holds_private_text, 'joined_at', dig.joined_at) ORDER BY dig.dig_order), '[]'::jsonb)
          FROM held_copy.dig AS dig WHERE dig.copy_id = copy.copy_id AND dig.owner_ref = v_owner_ref))
        ORDER BY copy.made_at, copy.copy_id)
      FROM held_copy.copy AS copy WHERE copy.owner_ref = v_owner_ref), '[]'::jsonb),
    'line_updates', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('update_id', written.update_id, 'run_id', written.run_id,
        'copy_id', written.copy_id, 'position_ref', written.position_ref, 'outcome', written.outcome, 'recorded_at', written.recorded_at,
        'content', written.content_ciphertext) ORDER BY written.recorded_at, written.update_id)
      FROM held_copy.line_update AS written WHERE written.owner_ref = v_owner_ref), '[]'::jsonb),
    'answers', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('update_id', answer.update_id, 'run_id', answer.run_id,
        'copy_id', answer.copy_id, 'answer_seq', answer.answer_seq, 'outcome', answer.outcome, 'recorded_at', answer.recorded_at,
        'content', answer.content_ciphertext) ORDER BY answer.recorded_at, answer.update_id)
      FROM held_copy.answer AS answer WHERE answer.owner_ref = v_owner_ref), '[]'::jsonb),
    'inputs', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', input.run_id, 'copy_id', input.copy_id,
        'recorded_at', input.recorded_at, 'content', input.content_ciphertext) ORDER BY input.recorded_at, input.run_id)
      FROM held_copy.input AS input WHERE input.owner_ref = v_owner_ref), '[]'::jsonb));
END;
$$;

-- 11. One owner, then the grants ---------------------------------------------------------------------------------------------------
-- The tables and the functions are the owner's of 0137's contributions (0115's export owner), who owns 0137's and 0147's public tree,
-- 0250's check and 0255's picks writer: it may read the public rows these functions read and write 0135's pick tables. The schema stays
-- the migration executor's, as 0250's is; that owner may use it. The step refuses to apply where that owner could not do this work.
-- n1: reviewed gives only the new schema's eight tables and twenty-eight functions the owner of 0137's contributions and checks what that owner may use; touches no earlier object
DO $private_copy_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass;
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA held_copy TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['held_copy.copy', 'held_copy.dig', 'held_copy.turn', 'held_copy.line_update', 'held_copy.answer', 'held_copy.input',
    'held_copy.material', 'held_copy.finished'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['held_copy.guard_record()', 'held_copy.page_state(uuid)', 'held_copy.line_front(uuid,uuid,text,timestamptz)',
    'held_copy.line_json(uuid)', 'held_copy.answers_json(uuid)', 'held_copy.digs_json(uuid)', 'held_copy.copy_running(uuid)',
    'held_copy.mark_deleted(uuid)',
    'held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text)', 'held_copy.record_picks(uuid,uuid,jsonb,boolean)',
    'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)', 'held_copy.read_own_copy(uuid,uuid)', 'held_copy.delete_copy(uuid,uuid)',
    'held_copy.read_dig(uuid)', 'held_copy.read_material(uuid)', 'held_copy.record_input(uuid,text,jsonb,bytea)', 'held_copy.read_input(uuid)',
    'held_copy.read_line(uuid)', 'held_copy.read_answers(uuid)', 'held_copy.read_climb_next(uuid)',
    'held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)', 'held_copy.read_turn(uuid)',
    'held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)',
    'held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)',
    'held_copy.mark_finished(uuid)', 'held_copy.read_unfinished(timestamptz,integer)', 'held_copy.take_down(uuid)',
    'held_copy.read_data_export(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_owner$;

-- Grants. The tables are no login's. The helpers and the guard are no login's: the definers call them as their owner. The API's five
-- are the billing role's, asked on the request login, each answering only inside the person's own signed-in request; the runner's
-- thirteen and the take-down's one are the cross-account marker's; the export's one is the export worker's.
REVOKE ALL ON held_copy.copy, held_copy.dig, held_copy.turn, held_copy.line_update, held_copy.answer, held_copy.input, held_copy.material,
  held_copy.finished
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION held_copy.guard_record(), held_copy.page_state(uuid), held_copy.line_front(uuid,uuid,text,timestamptz),
  held_copy.line_json(uuid), held_copy.answers_json(uuid), held_copy.digs_json(uuid), held_copy.copy_running(uuid),
  held_copy.mark_deleted(uuid), held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text), held_copy.record_picks(uuid,uuid,jsonb,boolean),
  held_copy.record_material(uuid,uuid,uuid,jsonb,bytea), held_copy.read_own_copy(uuid,uuid),
  held_copy.delete_copy(uuid,uuid), held_copy.read_dig(uuid), held_copy.read_material(uuid),
  held_copy.record_input(uuid,text,jsonb,bytea), held_copy.read_input(uuid), held_copy.read_line(uuid), held_copy.read_answers(uuid),
  held_copy.read_climb_next(uuid), held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint), held_copy.read_turn(uuid),
  held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea),
  held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea), held_copy.mark_finished(uuid),
  held_copy.read_unfinished(timestamptz,integer), held_copy.take_down(uuid), held_copy.read_data_export(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.record_picks(uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_own_copy(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.delete_copy(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_dig(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_material(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.record_input(uuid,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_input(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_line(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_answers(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_climb_next(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_turn(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.mark_finished(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_unfinished(timestamptz,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.take_down(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_data_export(uuid,uuid) TO debateai_data_export_worker;

-- 12. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- The schema is the migration executor's; its tables and functions share one owner, the owner of 0137's contributions, who may use the
-- schema and read and write what the definers touch; each definer has the pinned path. The billing role may run the API's five, the
-- cross-account marker the runner's thirteen and the take-down, the export worker the export's reader; no other login any of them, and
-- no login any helper or any right on a table. Every table carries its truncate guard and its insert-only guard; each table that holds
-- a text carries 0132's content check; the digs and the copy go with their runs' attestation secrets.
DO $private_copy_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass);
  v_executor oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname = current_user);
  v_api text[] := ARRAY['held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text)', 'held_copy.record_picks(uuid,uuid,jsonb,boolean)',
    'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)', 'held_copy.read_own_copy(uuid,uuid)', 'held_copy.delete_copy(uuid,uuid)'];
  v_runner text[] := ARRAY['held_copy.read_dig(uuid)', 'held_copy.read_material(uuid)', 'held_copy.record_input(uuid,text,jsonb,bytea)',
    'held_copy.read_input(uuid)', 'held_copy.read_line(uuid)', 'held_copy.read_answers(uuid)', 'held_copy.read_climb_next(uuid)',
    'held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)', 'held_copy.read_turn(uuid)',
    'held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)',
    'held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)', 'held_copy.mark_finished(uuid)',
    'held_copy.read_unfinished(timestamptz,integer)', 'held_copy.take_down(uuid)'];
  v_export text[] := ARRAY['held_copy.read_data_export(uuid,uuid)'];
  v_helpers text[] := ARRAY['held_copy.guard_record()', 'held_copy.page_state(uuid)', 'held_copy.line_front(uuid,uuid,text,timestamptz)',
    'held_copy.line_json(uuid)', 'held_copy.answers_json(uuid)', 'held_copy.digs_json(uuid)', 'held_copy.copy_running(uuid)',
    'held_copy.mark_deleted(uuid)'];
  v_tables text[] := ARRAY['held_copy.copy', 'held_copy.dig', 'held_copy.turn', 'held_copy.line_update', 'held_copy.answer', 'held_copy.input',
    'held_copy.material', 'held_copy.finished'];
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT namespace.nspowner FROM pg_catalog.pg_namespace AS namespace WHERE namespace.oid = pg_catalog.to_regnamespace('held_copy')) <> v_executor
    OR NOT has_schema_privilege(v_owner, pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 8
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r' AND c.relowner <> v_owner)
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 28
    OR NOT has_function_privilege(v_owner, 'rls.context_owner_ref()', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_held(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'core.run_private_content_is_live(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')
    OR NOT has_table_privilege(v_owner, 'core.run_visibility_event', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.public_debate_update', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.path_update_turn', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.investigation_member', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.run_pause_event', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity."user"', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.dig_pick_set', 'SELECT,INSERT,DELETE')
    OR NOT has_function_privilege(v_owner, 'identity.run_is_dig(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.open_forget_scope(text)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.close_forget_scope(text)', 'EXECUTE')
    OR NOT has_table_privilege(v_owner, 'identity.dig_pick', 'INSERT')
    OR NOT has_column_privilege(v_owner, 'core.work_item', 'run_id', 'SELECT')
    OR NOT has_column_privilege(v_owner, 'core.work_item', 'state', 'SELECT')
    OR NOT has_column_privilege(v_owner, 'core.run_content_attestation_secret', 'run_id', 'SELECT')
    OR NOT has_schema_privilege('debateai_billing_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR NOT has_schema_privilege('debateai_rls_all_accounts', pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR NOT has_schema_privilege('debateai_data_export_worker', pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR has_schema_privilege('debateai_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR has_schema_privilege('debateai_erasure_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR has_schema_privilege('debateai_authorization_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_api || v_runner || v_export || v_helpers LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner
          AND (procedure.prosecdef OR v_signature = 'held_copy.guard_record()')
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT'; END IF;
    END LOOP;
    IF has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_api))
      OR has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner))
      OR has_function_privilege('debateai_data_export_worker', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_export)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY v_tables LOOP
    IF (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_signature))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'guard_record'
        AND t.tgfoid = 'held_copy.guard_record()'::regprocedure AND NOT t.tgisinternal AND t.tgenabled = 'O')
      OR (v_signature IN ('held_copy.line_update', 'held_copy.answer', 'held_copy.input', 'held_copy.material') AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t
        WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'aaa_enforce_web_evidence_content'
          AND t.tgfoid = 'identity.enforce_web_evidence_content()'::regprocedure AND NOT t.tgisinternal AND t.tgenabled = 'O')) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF has_table_privilege(v_role, v_signature, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.dig'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.copy'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_0256_DRIFT';
  END IF;
END $private_copy_contract$;
