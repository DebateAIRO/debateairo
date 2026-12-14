-- 0269 · A private copy after a team review: the page text a copy keeps is deleted, a dig made on a removed part is hidden, the copy's
-- owner is told, and a copy closed for good is deleted by the site after 30 days (migrations/lineage/README.md "A private copy after a
-- review (0269)").
--
-- Plain words. A person on a paid plan may keep their digs on a public debate private, on their own copy of that debate (0256 to 0266).
-- This step decides what a copy keeps and shows after the team reviews the public debate.
--   - The page text a copy keeps for its digs' AIs (each dig's material, and material sealed again after a review) is deleted when the
--     public debate is closed for good, and when a review that changed text has ended and that text is older than the review. Nothing is
--     deleted while that review is still open (text stale against an earlier, ended review goes even then). Each deletion writes a drop record first (which dig, when, why; no text), and the copy's
--     guard lets a material row go only in the transaction that wrote its record. A dig left with no material ends its round as reviewed
--     (no retry used); its "try again" builds new material from the page as it is now.
--   - A person's own dig made on a part a review removed (a public row the page itself no longer shows: a public dig taken out, or a row
--     the rule takes off after it), or made on one of her own digs that is hidden, is hidden: computed at every read, never stored, so it comes back by itself when the part is put back.
--     A hidden dig gives nothing to the copy's view or to any AI: each line of the copy (a path's line, the main answer) shows its newest
--     version that was neither written by a hidden dig nor built on such a version (each row records what it was built on). No new dig is
--     reserved under a hidden dig or a public row that is off, a hidden dig is not tried again (HIDDEN_BY_REVIEW), and every door that
--     writes for a dig refuses a hidden one as reviewed (its round ends with no retry used).
--   - The copy's reads say how many of her digs are hidden now, whether a text-changing review ended after her oldest dig was made, and,
--     for a page closed for good, since when and the day the copy is due to be deleted (held_copy.closed_copy_keep_days, the one place
--     that number lives).
--   - A notice for the copy's owner, one per person, page and event: the copy is closed (with the deletion day), part of the public
--     debate changed after a review (with whether a dig of hers is hidden), the copy is open again (only after a closed notice that was
--     delivered). A notice waits, with no try used, while a new review is open; a failed send is tried again later and later. Never a
--     reason, a reporter, a team member or any word of the debate.
--   - A copy whose public debate has stayed closed for good for 30 full days since its closure began is deleted by the site: the runs
--     the person's own Delete would take, marked as 0126 marks a run the site erases (its binding says CLOSED_COPY, never the check's
--     removal), finished by 0126's own finalize; one deletion record per copy, with no text, kept twelve months.
--
--   held_copy.material_drop                        a drop record per material row deleted: which material and dig, why, and its transaction.
--   held_copy.guard_record()                       0256's, word for word, with one more branch: a material or fresh material row may go in the
--                                                  transaction that wrote its drop record.
--   held_copy.page_seen                            the page's text revision and closed state as the sweep last settled them (insert only):
--                                                  what makes a page owed again, and the start of a closure.
--   held_copy.settle_copy_pages(integer)           the runner's sweep: for each owed page, its stale material dropped, its state recorded,
--                                                  its notices queued.
--   held_copy.material_stale, page_owed            helpers of the sweep.
--   held_copy.hidden_digs, hidden_rows,            helpers: the digs a review hid, the line rows and main-answer versions written by them or
--   hidden_answers                                 built on them.
--   held_copy.review_facts(uuid,text)              helper: hidden_by_review, changed_by_review, closed_at, delete_on of a copy.
--   held_copy.closed_copy_keep_days()              the days a copy of a page closed for good is kept: 30.
--   held_copy.line_front, line_json, answers_json, 0256's, word for word, but leaving out what a review hid; digs_json says which digs are
--   digs_json, read_own_copy                       hidden; read_own_copy carries the copy's review facts.
--   held_copy.reserve_dig                          0262's, word for word, with one more answer: HIDDEN_BY_REVIEW for a parent dig a review hid.
--   held_copy.list_own_copies                      0264's, word for word, counting no hidden dig and carrying each live copy's review facts.
--   held_copy.read_newest_material, reopen_dig,    0265's, word for word: a dig whose material was dropped reads as reviewed; a hidden dig is
--   read_own_page, record_answer                   not re-opened (HIDDEN_BY_REVIEW) and not re-openable; a main answer is built on the newest
--                                                  version a review did not hide.
--   held_copy.dig_material_reviewed(uuid)          0266's, word for word, and also true for a dig whose every material was dropped.
--   held_copy.notice                               the notices to copy owners, in 0156's shape (claim, complete, twenty tries).
--   held_copy.claim_notices(integer),              the API's mail loop, on its system login: claim, read (the account's address and the
--   read_notice(uuid,uuid),                        notice's facts only) and settle.
--   complete_notice(uuid,uuid,text)
--   held_copy.notice_verdict, settled_revision,    helpers: what to do with a notice now; the text revision of the ended reviews; whether
--   page_material_stale, page_closed_at,           recent material is stale; when the page's closure began; the deletion day.
--   copy_delete_on
--   held_copy.fill_page_base(), page_base_id       which public row a copy row or main-answer version was built on (0256's line_update and
--                                                  answer gain the column and a trigger that sets it on insert): such a row taken off the
--                                                  page hides its dig.
--   held_copy.mark_deleted, read_dig               0265's and 0256's, word for word: the copy's notices go with it; a dig's read says whether a
--                                                  review hid it.
--   held_copy.site_deletion                        one row per copy the site deleted (reason SITE_CLOSED_FOR_GOOD, no text, twelve months).
--   erasure_held_copy.copy_erasure_runs,           the run set both Deletes take, moved out of 0265's prepare_copy_erasure (restated to call
--   prepare_copy_erasure                           it, word for word otherwise).
--   erasure_held_copy.prepare_closed_copy_erasures the site's deletion, on the erasure login.
--   serve.run_removed_by_synthesis_check(uuid)     0126's, word for word, counting only bindings whose reason is SYNTHESIS_CHECK; 0126's
--                                                  identity.synthesis_check_erasure_binding gains that reason.
-- Codes, ids, numbers, dates and times only: no question, answer, path or page text is read or written in the clear here.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates 0126's run_removed_by_synthesis_check (and adds a column to its erasure binding), adds a column and an
--                   insert trigger to 0256's line_update and answer, restates 0256's guard_record,
--                   line_front, line_json, answers_json, digs_json, read_own_copy, read_dig and mark_deleted, 0262's reserve_dig and
--                   prepare_copy_erasure, 0264's list_own_copies, 0265's read_newest_material, reopen_dig, read_own_page, record_answer and
--                   mark_deleted, and 0266's dig_material_reviewed in place; their steps' postconditions digest them whole, so 0126, 0256,
--                   0262, 0264, 0265 and 0266 are
--                   declared as amended (amendsPostconditionsOf), and a release that does not know this step refuses the database
--                   (AMENDMENT_BINDING_DRIFT) and never runs beside it. The private copy is switched off (PRIVATE_COPY_OFFERED) in the
--                   release before, and every row it could write still meets the rules.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0256: no login has any right on the new tables; the API's notice doors are the
--                   cross-account marker's (its system login), never a request login's, and give an account's address only under a live claim.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables,
-- CREATE OR REPLACE FUNCTION, core.install_truncate_guard (idempotent, 0056).

-- 1. The new tables ---------------------------------------------------------------------------------------------------------------
-- A drop record per material row deleted, written in the same transaction before the row goes. No text.
CREATE TABLE IF NOT EXISTS held_copy.material_drop (
  drop_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL,
  run_id uuid NOT NULL,
  copy_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT material_drop_kind_check CHECK (kind IN ('FIRST','FRESH')),
  reason text NOT NULL CONSTRAINT material_drop_reason_check CHECK (reason IN ('PAGE_CLOSED','PAGE_REVIEWED')),
  dropped_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  drop_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CONSTRAINT material_drop_dig_fk FOREIGN KEY (run_id, copy_id) REFERENCES held_copy.dig(dig_run_id, copy_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS material_drop_dig ON held_copy.material_drop (run_id, dropped_at);
CREATE INDEX IF NOT EXISTS material_drop_material ON held_copy.material_drop (material_id, drop_xid);
CREATE INDEX IF NOT EXISTS material_drop_owner ON held_copy.material_drop (owner_ref);
SELECT core.install_truncate_guard('held_copy.material_drop');
DROP TRIGGER IF EXISTS guard_record ON held_copy.material_drop;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.material_drop FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- What the sweep last settled for a page with copies: its text revision and whether it was closed for good, and since when a closure
-- began. Insert only; the newest row per page counts. The first row of a page is where its watch starts: nothing before it is told.
CREATE TABLE IF NOT EXISTS held_copy.page_seen (
  seen_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_ref uuid NOT NULL,
  text_revision integer NOT NULL CONSTRAINT page_seen_revision_check CHECK (text_revision >= 0),
  closed boolean NOT NULL,
  closed_since timestamptz,
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT page_seen_closed_shape CHECK (closed = (closed_since IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS page_seen_page ON held_copy.page_seen (publication_ref, seen_at DESC);
SELECT core.install_truncate_guard('held_copy.page_seen');
DROP TRIGGER IF EXISTS guard_record ON held_copy.page_seen;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.page_seen FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- The notices to copy owners, in 0156's shape: one row per person, page, kind and settled state (a COPY_CLOSED once per closure), claimed
-- for five minutes, settled once. A notice that must wait (its page under a new review, or the closed notice an open-again follows not yet
-- decided) uses no try; a failed send is tried again later and later (next_try_at), the twentieth failure final. COPY_CLOSED carries the
-- deletion day, COPY_PART_CHANGED how many of the person's digs are hidden, COPY_OPEN_AGAIN the closed notice it follows. A notice not
-- sent says why (dropped_reason). copy_id is null for a person whose only runs on the page are strays or reserved runs. The moment a
-- COPY_CLOSED is queued (created_at) is the moment she was told: her copy's 30 days count from it. ended_at: its closure ended (the page
-- opened, or a new closure began); site_deleted_at: the site deleted what she had there for this closure; she is not told again.
CREATE TABLE IF NOT EXISTS held_copy.notice (
  notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  copy_id uuid REFERENCES held_copy.copy(copy_id) ON DELETE CASCADE,
  publication_ref uuid NOT NULL,
  seen_id uuid NOT NULL REFERENCES held_copy.page_seen(seen_id),
  kind text NOT NULL CONSTRAINT notice_kind_check CHECK (kind IN ('COPY_CLOSED','COPY_PART_CHANGED','COPY_OPEN_AGAIN')),
  delete_on date,
  hidden_count integer CONSTRAINT notice_hidden_count_check CHECK (hidden_count BETWEEN 0 AND 100000),
  mail_locale text NOT NULL CONSTRAINT notice_mail_locale_check CHECK (mail_locale IN ('bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr')),
  happened_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CONSTRAINT notice_attempts_check CHECK (attempts BETWEEN 0 AND 20),
  next_try_at timestamptz,
  follows uuid REFERENCES held_copy.notice(notice_id) ON DELETE CASCADE,
  ended_at timestamptz,
  site_deleted_at timestamptz,
  dropped_reason text CONSTRAINT notice_dropped_reason_check CHECK (dropped_reason IN ('ACCOUNT_GONE','COPY_GONE','OVERTAKEN','CLOSED_NOT_TOLD',
    'ADDRESS_REFUSED','MAIL_FAILED')),
  claim_token uuid,
  claim_expires_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  CONSTRAINT notice_once UNIQUE (owner_ref, publication_ref, kind, seen_id),
  CONSTRAINT notice_facts_shape CHECK ((kind = 'COPY_CLOSED') = (delete_on IS NOT NULL) AND (kind = 'COPY_PART_CHANGED') = (hidden_count IS NOT NULL)),
  CONSTRAINT notice_claim_shape CHECK ((claim_token IS NULL) = (claim_expires_at IS NULL)),
  CONSTRAINT notice_settled_once CHECK (NOT (delivered_at IS NOT NULL AND failed_at IS NOT NULL)),
  CONSTRAINT notice_dropped_shape CHECK ((failed_at IS NOT NULL) = (dropped_reason IS NOT NULL)),
  CONSTRAINT notice_follows_shape CHECK ((kind = 'COPY_OPEN_AGAIN') = (follows IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS notice_closed_once ON held_copy.notice (owner_ref, publication_ref, happened_at) WHERE kind = 'COPY_CLOSED';
CREATE INDEX IF NOT EXISTS notice_open ON held_copy.notice (created_at, notice_id) WHERE delivered_at IS NULL AND failed_at IS NULL;
CREATE INDEX IF NOT EXISTS notice_follows ON held_copy.notice (follows) WHERE follows IS NOT NULL;
CREATE INDEX IF NOT EXISTS notice_owner ON held_copy.notice (owner_ref);
CREATE INDEX IF NOT EXISTS notice_copy ON held_copy.notice (copy_id);
CREATE INDEX IF NOT EXISTS notice_closed_told ON held_copy.notice (created_at, notice_id)
  WHERE kind = 'COPY_CLOSED' AND ended_at IS NULL AND site_deleted_at IS NULL;
SELECT core.install_truncate_guard('held_copy.notice');

-- The site's deletion of what a person kept on a page closed for good, held_copy.closed_copy_keep_days() after she was told: one row per
-- deletion (copy_id null when she had only strays or reserved runs there), no text, written in the transaction that marks its runs.
-- reason SITE_CLOSED_FOR_GOOD tells it from the person's own Delete, which writes none. Kept twelve months (the runner's sweep and the
-- site's deletion both remove older rows, so they go also while the API's deletion is switched off), gone with the account; no login
-- reads it.
CREATE TABLE IF NOT EXISTS held_copy.site_deletion (
  deletion_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  copy_id uuid,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL,
  closed_at timestamptz NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CONSTRAINT site_deletion_reason_check CHECK (reason = 'SITE_CLOSED_FOR_GOOD'),
  run_count integer NOT NULL CONSTRAINT site_deletion_run_count_check CHECK (run_count BETWEEN 0 AND 100000),
  CONSTRAINT site_deletion_once UNIQUE (copy_id)
);
CREATE INDEX IF NOT EXISTS site_deletion_owner ON held_copy.site_deletion (owner_ref);
CREATE INDEX IF NOT EXISTS site_deletion_kept ON held_copy.site_deletion (deleted_at);
SELECT core.install_truncate_guard('held_copy.site_deletion');
DROP TRIGGER IF EXISTS guard_record ON held_copy.site_deletion;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON held_copy.site_deletion FOR EACH ROW EXECUTE FUNCTION held_copy.guard_record();

-- When the runner's sweep last looked at a page, kept whatever the page's own settle did (one that throws included): owed pages are taken
-- least recently looked at first, so a page that throws every time goes behind the others. One row per page; no text.
CREATE TABLE IF NOT EXISTS held_copy.page_attempt (
  publication_ref uuid PRIMARY KEY,
  attempted_at timestamptz NOT NULL
);
SELECT core.install_truncate_guard('held_copy.page_attempt');

-- 0126's erasure binding says why the site erased a run: SYNTHESIS_CHECK (the end-of-debate check removed the debate; every row before
-- this step) or CLOSED_COPY (a private copy's run, deleted after its public debate stayed closed for good). Only the first means the
-- check removed it (serve.run_removed_by_synthesis_check, restated below).
ALTER TABLE identity.synthesis_check_erasure_binding ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT 'SYNTHESIS_CHECK';
ALTER TABLE identity.synthesis_check_erasure_binding DROP CONSTRAINT IF EXISTS synthesis_check_erasure_binding_reason_check;
ALTER TABLE identity.synthesis_check_erasure_binding ADD CONSTRAINT synthesis_check_erasure_binding_reason_check
  CHECK (reason IN ('SYNTHESIS_CHECK','CLOSED_COPY'));

-- 2. The copy's guard ------------------------------------------------------------------------------------------------------------
-- 0256's guard_record, word for word, with one more branch before its refusal: a row of held_copy.material or held_copy.fresh_material
-- may be deleted only in the transaction that wrote its drop record. A delete with no such record is still refused.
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
  -- A dig's material, or one sealed again, goes only in the transaction that wrote its drop record (held_copy.material_drop).
  IF TG_TABLE_NAME IN ('material','fresh_material') AND EXISTS (SELECT 1 FROM held_copy.material_drop AS dropped
      WHERE dropped.material_id = (v_old->>'material_id')::uuid AND dropped.drop_xid = pg_catalog.pg_current_xact_id()) THEN
    RETURN OLD;
  END IF;
  -- A site deletion record goes once its twelve months are over.
  IF TG_TABLE_NAME = 'site_deletion' AND (v_old->>'deleted_at')::timestamptz < pg_catalog.clock_timestamp() - interval '12 months' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='HELD_COPY_APPEND_ONLY';
END;
$$;

-- 3. What a review hid --------------------------------------------------------------------------------------------------------------
-- Which public row a copy row was built on, kept for the copy's own reads and never sent anywhere: for a line row on the page (based_on_kind
-- PAGE), the newest row of the public page on that path, found as 0256's newer-than-copy rule finds a path's rows (a row whose turn wrote
-- that path, as a public dig's or a sub-dig's rewrite of it; on a public dig's path also that dig's own row there), that the copy rests on (update_seq at most its rests_on_seq) and that the page shows when the row is written; for a main-answer version
-- built on the public answer (based_on_update_id null), the newest public main-answer row so shown. Null: built on the public debate's
-- own text. Set once, on insert, by held_copy.fill_page_base, whatever the writer passed. A row written before this step carries none and
-- is never hidden by it: which rows the page showed at its moment cannot be read back.
ALTER TABLE held_copy.line_update ADD COLUMN IF NOT EXISTS page_base_id uuid;
ALTER TABLE held_copy.answer ADD COLUMN IF NOT EXISTS page_base_id uuid;

-- At the moment a row is written its doors have already refused a dig whose material a review made out of date, so the page as it shows
-- now is the page the dig's AIs read: the row it shows on that path is the row the new row was built on. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.fill_page_base() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_copy held_copy.copy%ROWTYPE;
BEGIN
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = NEW.copy_id;
  IF TG_TABLE_NAME = 'line_update' THEN
    NEW.page_base_id := CASE WHEN NEW.based_on_kind = 'PAGE' THEN (SELECT update_row.update_id FROM identity.public_debate_update AS update_row
      LEFT JOIN identity.path_update_turn AS turn ON turn.update_id = update_row.update_id
      WHERE update_row.publication_ref = v_copy.publication_ref AND update_row.kind = 'PATH' AND update_row.update_seq <= v_copy.rests_on_seq
        AND ((NEW.parent_run_id <> v_copy.root_run_id AND update_row.dig_run_id = NEW.parent_run_id AND update_row.position_ref = NEW.position_ref)
          OR (turn.parent_run_id = NEW.parent_run_id AND turn.position_ref = NEW.position_ref))
        AND NOT identity.public_review_row_off(v_copy.publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)
      ORDER BY update_row.update_seq DESC LIMIT 1) END;
  ELSE
    NEW.page_base_id := CASE WHEN NEW.based_on_update_id IS NULL THEN (SELECT update_row.update_id FROM identity.public_debate_update AS update_row
      WHERE update_row.publication_ref = v_copy.publication_ref AND update_row.kind = 'MAIN_ANSWER' AND update_row.update_seq <= v_copy.rests_on_seq
        AND NOT identity.public_review_row_off(v_copy.publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)
      ORDER BY update_row.update_seq DESC LIMIT 1) END;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS fill_page_base ON held_copy.line_update;
CREATE TRIGGER fill_page_base BEFORE INSERT ON held_copy.line_update FOR EACH ROW EXECUTE FUNCTION held_copy.fill_page_base();
DROP TRIGGER IF EXISTS fill_page_base ON held_copy.answer;
CREATE TRIGGER fill_page_base BEFORE INSERT ON held_copy.answer FOR EACH ROW EXECUTE FUNCTION held_copy.fill_page_base();

-- The person's digs on the copy that a review hid: made on a public row the page itself no longer shows (0150's public_review_row_off: a
-- dig the review took out, or a row the rule takes off after it and nobody put back), or with a row or a main-answer version of its own
-- built on such a row (page_base_id), or made on one of her own digs that is hidden, or whose own rewrite is hidden (built on or caused by
-- a hidden row); and the turns of the copy's line it hid: every turn of a hidden dig, and every row built (based_on_id) on or caused
-- (a climb's cause_id) by a row so hidden. Found together, until nothing more is. A public dig merely held back while a review ran
-- (detached) hides nothing, and neither does public text a dig's AIs only read as background. Read at every call; nothing is stored.
-- A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.hidden_set(p_copy_id uuid) RETURNS TABLE (kind text, id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_digs uuid[];
  v_rows uuid[];
  v_more uuid[];
BEGIN
  v_digs := ARRAY(
    SELECT dig.dig_run_id FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    WHERE dig.copy_id = p_copy_id AND dig.parent_kind = 'PUBLIC' AND dig.parent_run_id <> copy.root_run_id
      AND EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row WHERE update_row.publication_ref = copy.publication_ref
        AND (update_row.update_id = dig.parent_update_id OR (dig.parent_update_id IS NULL AND update_row.dig_run_id = dig.parent_run_id
          AND update_row.kind = 'PATH'))
        AND identity.public_review_row_off(copy.publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq))
    UNION
    SELECT written.run_id FROM held_copy.line_update AS written JOIN held_copy.copy AS copy ON copy.copy_id = written.copy_id
      JOIN identity.public_debate_update AS update_row ON update_row.update_id = written.page_base_id
    WHERE written.copy_id = p_copy_id AND written.outcome <> 'FAILED'
      AND identity.public_review_row_off(copy.publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)
    UNION
    SELECT version.run_id FROM held_copy.answer AS version JOIN held_copy.copy AS copy ON copy.copy_id = version.copy_id
      JOIN identity.public_debate_update AS update_row ON update_row.update_id = version.page_base_id
    WHERE version.copy_id = p_copy_id AND version.outcome <> 'FAILED'
      AND identity.public_review_row_off(copy.publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)
  );
  LOOP
    -- The digs made on hidden digs, at every level.
    v_digs := ARRAY(WITH RECURSIVE down(dig_run_id) AS (
        SELECT listed.dig_run_id FROM unnest(v_digs) AS listed(dig_run_id)
        UNION SELECT child.dig_run_id FROM held_copy.dig AS child JOIN down ON child.held_parent_run_id = down.dig_run_id WHERE child.copy_id = p_copy_id)
      SELECT down.dig_run_id FROM down);
    -- Their turns, and every row built on or caused by one, at every level.
    v_rows := ARRAY(WITH RECURSIVE gone(update_id) AS (
        SELECT turn.update_id FROM held_copy.turn AS turn WHERE turn.copy_id = p_copy_id AND turn.run_id = ANY(v_digs)
        UNION
        SELECT turn.update_id FROM held_copy.turn AS turn LEFT JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
          JOIN gone ON (written.based_on_kind = 'HELD' AND written.based_on_id = gone.update_id)
            OR (turn.cause_kind = 'PATH_UPDATE' AND turn.cause_id = gone.update_id)
        WHERE turn.copy_id = p_copy_id)
      SELECT gone.update_id FROM gone);
    -- A dig whose own rewrite (its DIG turn) is so hidden is a hidden dig itself; then again, until nothing more is found.
    v_more := ARRAY(SELECT DISTINCT turn.run_id FROM held_copy.turn AS turn WHERE turn.copy_id = p_copy_id AND turn.kind = 'DIG'
      AND turn.update_id = ANY(v_rows) AND NOT turn.run_id = ANY(v_digs));
    EXIT WHEN pg_catalog.cardinality(v_more) = 0;
    v_digs := v_digs || v_more;
  END LOOP;
  RETURN QUERY SELECT 'DIG'::text, listed.id FROM unnest(v_digs) AS listed(id)
    UNION ALL SELECT 'ROW'::text, listed.id FROM unnest(v_rows) AS listed(id);
END;
$$;

-- The person's digs on the copy that a review hid (held_copy.hidden_set). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.hidden_digs(p_copy_id uuid) RETURNS TABLE (dig_run_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT hidden.id FROM held_copy.hidden_set(p_copy_id) AS hidden WHERE hidden.kind = 'DIG'
$$;

-- The turns of the copy's line a review hid (held_copy.hidden_set). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.hidden_rows(p_copy_id uuid) RETURNS TABLE (update_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT hidden.id FROM held_copy.hidden_set(p_copy_id) AS hidden WHERE hidden.kind = 'ROW'
$$;

-- The copy's main-answer versions a review hid: written by a hidden dig, caused by a line row a review hid, or built (through
-- based_on_update_id) on a version so hidden. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.hidden_answers(p_copy_id uuid) RETURNS TABLE (update_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE gone(update_id) AS (
    SELECT answer.update_id FROM held_copy.answer AS answer
    WHERE answer.copy_id = p_copy_id AND (answer.run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(p_copy_id) AS hidden)
      OR answer.trigger_id IN (SELECT hidden.update_id FROM held_copy.hidden_rows(p_copy_id) AS hidden))
    UNION
    SELECT later.update_id FROM held_copy.answer AS later JOIN gone ON later.based_on_update_id = gone.update_id
    WHERE later.copy_id = p_copy_id
  )
  SELECT gone.update_id FROM gone
$$;

-- The days a copy of a page closed for good is kept before it is due for deletion: the one place this number lives (the sweep's
-- deletion day and every read's delete_on). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.closed_copy_keep_days() RETURNS integer
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT 30
$$;

-- When the page's current closure for good began: the start of the unbroken stretch in which it has been closed for good, however its
-- closures overlapped. Each take-down closes it until this page is published again; each team decision during a hide closes it until
-- that hide's REPUBLISH (a REPUBLISH may come while a take-down holds, as 0150's step asks only that the page be held). The start is found
-- by walking back from now through the stretches that touch it, so a take-down after a decision, or a decision lifted while a take-down
-- holds, moves nothing: one closure, one mail, one day. Null when the page is not closed for good. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.page_closed_at(p_publication_ref uuid) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_root uuid := core.run_of_publication(p_publication_ref);
  v_start timestamptz := pg_catalog.clock_timestamp();
  v_earlier timestamptz;
  v_steps integer := 0;
BEGIN
  IF v_root IS NULL OR held_copy.page_state(p_publication_ref) <> 'TAKEN_DOWN' THEN RETURN NULL; END IF;
  LOOP
    SELECT pg_catalog.min(stretch.started) INTO v_earlier FROM (
        SELECT event.occurred_at AS started, (SELECT pg_catalog.min(published.occurred_at) FROM core.run_visibility_event AS published
            WHERE published.run_id = v_root AND published.at_seq > event.at_seq AND published.state = 'PUBLISHED'
              AND published.publication_ref = p_publication_ref) AS ended
        FROM core.run_visibility_event AS event
        WHERE event.run_id = v_root AND NOT (event.state = 'PUBLISHED' AND event.publication_ref = p_publication_ref)
        UNION ALL
        SELECT decision.recorded_at, (SELECT pg_catalog.min(lifted.recorded_at) FROM identity.public_review_event AS lifted
            WHERE lifted.publication_ref = p_publication_ref AND lifted.action = 'REPUBLISH' AND lifted.revision > decision.revision)
        FROM identity.moderation_decision AS decision
        WHERE decision.publication_ref = p_publication_ref
          AND decision.revision >= COALESCE((SELECT pg_catalog.max(hide.revision) FROM identity.public_review_event AS hide
            WHERE hide.publication_ref = p_publication_ref AND hide.action = 'HIDE' AND hide.revision <= decision.revision), 0)) AS stretch
      WHERE stretch.started < v_start AND COALESCE(stretch.ended, 'infinity'::timestamptz) >= v_start;
    EXIT WHEN v_earlier IS NULL;
    v_start := v_earlier;
    v_steps := v_steps + 1;
    EXIT WHEN v_steps > 1000;
  END LOOP;
  RETURN CASE WHEN v_steps = 0 THEN NULL ELSE v_start END;
END;
$$;

-- The day shown as a copy's deletion day for a person told at p_told (the moment her closed notice was queued), D: the UTC day of p_told
-- plus the keep days plus twelve hours. UTC only, whatever the session's time zone. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.copy_delete_day(p_told timestamptz) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT ((p_told AT TIME ZONE 'UTC') + pg_catalog.make_interval(days => held_copy.closed_copy_keep_days(), hours => 12))::date
$$;

-- The moment that copy is due: 12:00 UTC on D. Always at least the keep days in full after she was told and at most one day more, and
-- never before D has begun anywhere in the world. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.copy_due_at(p_told timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT (held_copy.copy_delete_day(p_told) + TIME '12:00') AT TIME ZONE 'UTC'
$$;

-- D as YYYY-MM-DD, for the reads and the mail. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.copy_delete_on(p_told timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.to_char(held_copy.copy_delete_day(p_told), 'YYYY-MM-DD')
$$;

-- What a person is told of a page closed for good, by person and page, whether she keeps a copy there or only strays or a reserved run:
-- closed_at (when the closure began) and, once her closed notice for it was queued, delete_on (held_copy.copy_delete_on of that moment).
-- {} when the page is not closed for good. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.person_page_facts(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN closure.at IS NULL THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('closed_at', closure.at)
    || COALESCE((SELECT pg_catalog.jsonb_build_object('delete_on', held_copy.copy_delete_on(told.created_at)) FROM held_copy.notice AS told
      WHERE told.owner_ref = p_owner_ref AND told.publication_ref = p_publication_ref AND told.kind = 'COPY_CLOSED' AND told.happened_at = closure.at),
      '{}'::jsonb) END
  FROM (SELECT held_copy.page_closed_at(p_publication_ref) AS at) AS closure
$$;

-- The people with something of theirs on a page that its closure concerns: each owner of a live copy (with it), and each person with a
-- stray or a reservation whose run was made there and no live copy (with none). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.page_owners(p_publication_ref uuid) RETURNS TABLE (owner_ref uuid, copy_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT copy.owner_ref, copy.copy_id FROM held_copy.copy AS copy WHERE copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL
  UNION
  SELECT held.owner_ref, NULL::uuid FROM (
      SELECT stray.owner_ref FROM held_copy.stray AS stray WHERE stray.publication_ref = p_publication_ref
      UNION SELECT waiting.owner_ref FROM held_copy.reservation AS waiting WHERE waiting.publication_ref = p_publication_ref
        AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = waiting.run_id)) AS held
  WHERE NOT EXISTS (SELECT 1 FROM held_copy.copy AS live WHERE live.owner_ref = held.owner_ref AND live.publication_ref = p_publication_ref
    AND live.deleted_at IS NULL)
$$;

-- A copy's review facts for its owner's reads: hidden_by_review (how many of the copy's digs are hidden now), changed_by_review (a review
-- step that can change text came after the oldest of its digs was made), and for a page closed for good closed_at (when its closure
-- began, held_copy.page_closed_at) and, once she was told of that closure, delete_on (D: held_copy.copy_delete_on of the moment her
-- closed notice was queued). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.review_facts(p_copy_id uuid, p_state text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object(
      'hidden_by_review', (SELECT pg_catalog.count(*)::integer FROM held_copy.hidden_digs(p_copy_id) AS hidden),
      'changed_by_review', EXISTS (SELECT 1 FROM identity.public_review_event AS event
        WHERE event.publication_ref = copy.publication_ref AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT')
          AND event.recorded_at > (SELECT pg_catalog.min(dig.joined_at) FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id)))
    || CASE WHEN p_state = 'TAKEN_DOWN' THEN held_copy.person_page_facts(copy.owner_ref, copy.publication_ref) ELSE '{}'::jsonb END
  FROM held_copy.copy AS copy
  WHERE copy.copy_id = p_copy_id
$$;

-- 4. The copy's reads leave out what a review hid -----------------------------------------------------------------------------------
-- 0256's line_front, word for word, but a row a review hid is never a base, and a hidden dig's turn never holds the line.
CREATE OR REPLACE FUNCTION held_copy.line_front(p_copy_id uuid, p_parent_run_id uuid, p_position_ref text, p_taken_at timestamptz)
RETURNS TABLE (waiting integer, base_kind text, base_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT
    (SELECT pg_catalog.count(*)::integer FROM held_copy.turn AS turn
      WHERE turn.copy_id = p_copy_id AND turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref
        AND turn.taken_at < p_taken_at
        AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id)
        AND turn.run_id NOT IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(p_copy_id) AS hidden)),
    CASE WHEN base.update_id IS NULL THEN 'PAGE' ELSE 'HELD' END, base.update_id
  FROM (SELECT 1) AS one LEFT JOIN LATERAL (SELECT written.update_id FROM held_copy.turn AS turn
      JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
    WHERE turn.copy_id = p_copy_id AND turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref
      AND turn.taken_at < p_taken_at AND written.outcome IN ('READY','READY_WITH_RESERVATION')
      AND written.update_id NOT IN (SELECT gone.update_id FROM held_copy.hidden_rows(p_copy_id) AS gone)
    ORDER BY turn.taken_at DESC, turn.update_id LIMIT 1) AS base ON true
$$;

-- 0256's line_json, word for word, without the turns a review hid (the owner's read of the copy and the runner's read of its line).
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
  WHERE turn.copy_id = p_copy_id AND turn.update_id NOT IN (SELECT gone.update_id FROM held_copy.hidden_rows(p_copy_id) AS gone)
$$;

-- 0256's answers_json, word for word, without the versions a review hid.
CREATE OR REPLACE FUNCTION held_copy.answers_json(p_copy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('update_id', answer.update_id, 'run_id', answer.run_id,
      'answer_seq', answer.answer_seq, 'based_on_update_id', answer.based_on_update_id, 'trigger_kind', answer.trigger_kind,
      'trigger_id', answer.trigger_id, 'outcome', answer.outcome, 'failure_code', answer.failure_code, 'copy_version', answer.copy_version,
      'recorded_at', answer.recorded_at, 'content', answer.content_ciphertext) ORDER BY answer.answer_seq), '[]'::jsonb)
  FROM held_copy.answer AS answer WHERE answer.copy_id = p_copy_id
    AND answer.update_id NOT IN (SELECT gone.update_id FROM held_copy.hidden_answers(p_copy_id) AS gone)
$$;

-- 0265's mark_deleted, word for word, and the copy's notices go with it.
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
  DELETE FROM held_copy.notice WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.finished WHERE copy_id = p_copy_id;
  PERFORM identity.open_forget_scope('dig_picks');
  DELETE FROM identity.dig_pick_set AS picked WHERE picked.run_id IN (SELECT dig.dig_run_id FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id);
  PERFORM identity.close_forget_scope('dig_picks');
END;
$$;

-- 0256's read_dig, word for word, with one more member: hidden_by_review (the runner's and the API's system read of a dig).
CREATE OR REPLACE FUNCTION held_copy.read_dig(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object('copy_id', dig.copy_id, 'publication_ref', copy.publication_ref, 'root_run_id', copy.root_run_id,
    'owner_ref', dig.owner_ref, 'dig_order', dig.dig_order, 'parent_kind', dig.parent_kind, 'parent_run_id', dig.parent_run_id,
    'parent_update_id', dig.parent_update_id, 'position_ref', dig.position_ref, 'dig_level', dig.dig_level,
    'holds_private_text', dig.holds_private_text, 'copy_version', dig.copy_version, 'rests_on_seq', copy.rests_on_seq,
    'rests_on_update_id', copy.rests_on_update_id, 'rests_on_at', copy.rests_on_at, 'state', held_copy.page_state(copy.publication_ref),
    'deleted', copy.deleted_at IS NOT NULL,
    'finished', EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id),
    'hidden_by_review', dig.dig_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(dig.copy_id) AS hidden))
  FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id
$$;

-- 0256's digs_json, word for word, with one more member: hidden_by_review.
CREATE OR REPLACE FUNCTION held_copy.digs_json(p_copy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', dig.dig_run_id, 'dig_order', dig.dig_order,
      'parent_kind', dig.parent_kind, 'parent_run_id', dig.parent_run_id, 'parent_update_id', dig.parent_update_id,
      'position_ref', dig.position_ref, 'dig_level', dig.dig_level, 'holds_private_text', dig.holds_private_text,
      'copy_version', dig.copy_version, 'joined_at', dig.joined_at,
      'finished', EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = dig.dig_run_id),
      'hidden_by_review', dig.dig_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(p_copy_id) AS hidden)) ORDER BY dig.dig_order), '[]'::jsonb)
  FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id
$$;

-- 0256's read_own_copy, word for word, with the copy's review facts (held_copy.review_facts) added.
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
    'answers', CASE WHEN v_state = 'OPEN' THEN held_copy.answers_json(v_copy.copy_id) ELSE '[]'::jsonb END)
    || held_copy.review_facts(v_copy.copy_id, v_state);
END;
$$;

-- 0262's reserve_dig, word for word, with one more answer: HIDDEN_BY_REVIEW when the parent is a dig of the copy a review hid.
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
      AND update_row.dig_run_id = p_parent_run_id AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)
      AND NOT identity.public_review_row_off(p_publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq);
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
    -- A dig of the copy that a review hid (it was made on a part the review removed): nothing is reserved under it.
    IF v_parent.dig_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(v_copy.copy_id) AS hidden) THEN
      RETURN QUERY SELECT 'HIDDEN_BY_REVIEW'::text, NULL::uuid, NULL::integer; RETURN;
    END IF;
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

-- 0264's list_own_copies, word for word, but a live copy's dig_count leaves out hidden digs and each live copy carries its review facts.
CREATE OR REPLACE FUNCTION held_copy.list_own_copies(p_owner_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_refs uuid[];
  v_ats timestamptz[];
  v_copies jsonb;
BEGIN
  IF p_owner_ref IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  -- The pages, newest activity first, one more than the ceiling so the answer can say whether there are more. Every source here and in
  -- each entry below is read by the person's own index of its table; a dig's run that is gone takes its dig's rows with it (0256's cascades), so a page whose things
  -- are all gone is not listed.
  SELECT pg_catalog.array_agg(ordered.publication_ref ORDER BY ordered.last_at DESC, ordered.publication_ref),
    pg_catalog.array_agg(ordered.last_at ORDER BY ordered.last_at DESC, ordered.publication_ref)
  INTO v_refs, v_ats
  FROM (SELECT activity.publication_ref, pg_catalog.max(activity.at) AS last_at FROM (
        SELECT copy.publication_ref, copy.made_at AS at FROM held_copy.copy AS copy
        WHERE copy.owner_ref = p_owner_ref AND copy.deleted_at IS NULL
        UNION ALL SELECT copy.publication_ref, dig.joined_at FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
        WHERE dig.owner_ref = p_owner_ref
        UNION ALL SELECT copy.publication_ref, ended.recorded_at FROM held_copy.dig_end AS ended JOIN held_copy.copy AS copy ON copy.copy_id = ended.copy_id
        WHERE ended.owner_ref = p_owner_ref
        UNION ALL SELECT stray.publication_ref, stray.recorded_at FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref
        UNION ALL SELECT reservation.publication_ref, reservation.reserved_at FROM held_copy.reservation AS reservation
        WHERE reservation.owner_ref = p_owner_ref
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = reservation.run_id)) AS activity
      GROUP BY activity.publication_ref
      ORDER BY pg_catalog.max(activity.at) DESC, activity.publication_ref
      LIMIT 51) AS ordered;
  IF v_refs IS NULL THEN RETURN pg_catalog.jsonb_build_object('copies', '[]'::jsonb, 'more', false); END IF;
  -- The person's own digs with their copy's page and whether it is marked deleted, read once by the dig's owner index and each copy's key:
  -- the digs of their deleted copies are counted from these, so no other person's copy of the same debate is walked to find them (deleted
  -- copies have no index of their owner).
  WITH mine AS MATERIALIZED (SELECT copy.publication_ref, copy.deleted_at IS NOT NULL AS gone
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id WHERE dig.owner_ref = p_owner_ref)
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('publication_ref', page.publication_ref,
      'page_state', held_copy.page_state(page.publication_ref),
      'copy', CASE WHEN live.copy_id IS NULL THEN 'GONE' ELSE 'LIVE' END,
      'made_at', live.made_at, 'rests_on_at', live.rests_on_at,
      'dig_count', CASE WHEN live.copy_id IS NULL THEN 0
        ELSE (SELECT pg_catalog.count(*)::integer FROM held_copy.dig AS dig WHERE dig.copy_id = live.copy_id
          AND dig.dig_run_id NOT IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(live.copy_id) AS hidden)) END,
      'running', (live.copy_id IS NOT NULL AND held_copy.copy_running(live.copy_id))
        OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = page.publication_ref
          AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = stray.run_id AND work.state NOT IN ('DONE','FAILED'))
          AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = stray.run_id
            ORDER BY pause.event_no DESC LIMIT 1), false)),
      'waiting', EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
        AND waiting.publication_ref = page.publication_ref AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'),
      'stray_count', (SELECT pg_catalog.count(*)::integer FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref
        AND stray.publication_ref = page.publication_ref),
      'left_count', (SELECT pg_catalog.count(*)::integer FROM mine WHERE mine.publication_ref = page.publication_ref AND mine.gone)
        + (SELECT pg_catalog.count(*)::integer FROM held_copy.reservation AS reservation WHERE reservation.owner_ref = p_owner_ref
          AND reservation.publication_ref = page.publication_ref
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = reservation.run_id)),
      'last_activity_at', page.last_at)
      || CASE WHEN live.copy_id IS NULL THEN held_copy.person_page_facts(p_owner_ref, page.publication_ref) ELSE held_copy.review_facts(live.copy_id, held_copy.page_state(page.publication_ref)) END
      ORDER BY page.place), '[]'::jsonb)
  INTO v_copies
  FROM ROWS FROM (pg_catalog.unnest(v_refs[1:50]), pg_catalog.unnest(v_ats[1:50])) WITH ORDINALITY AS page(publication_ref, last_at, place)
    LEFT JOIN held_copy.copy AS live ON live.owner_ref = p_owner_ref AND live.publication_ref = page.publication_ref AND live.deleted_at IS NULL;
  RETURN pg_catalog.jsonb_build_object('copies', v_copies, 'more', pg_catalog.array_length(v_refs, 1) > 50);
END;
$$;

-- 0265's record_answer, word for word, but the version a new one must be built on is the newest one a review did not hide.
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
        AND found.update_id NOT IN (SELECT gone.update_id FROM held_copy.hidden_answers(v_copy.copy_id) AS gone)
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

-- 0265's reopen_dig, word for word, with one more answer: HIDDEN_BY_REVIEW for a dig a review hid (nothing re-opened, no retry used).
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
  -- Made on a part a review removed: hidden, and never tried again while it is (it comes back by itself if the part is put back).
  IF p_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(v_dig.copy_id) AS hidden) THEN RETURN 'HIDDEN_BY_REVIEW'; END IF;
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

-- 0265's read_own_page, word for word, with hidden_by_review on each dig's end, and a hidden dig never re-openable.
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
      'hidden_by_review', current.hidden,
      'reopenable', ended.run_id IS NOT NULL AND NOT current.hidden AND current.round < 6 AND held_copy.end_reopenable(ended.outcome, ended.failure_code,
        CASE WHEN ended.failure_code IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED') THEN 0::smallint
          ELSE held_copy.retries_used(current.dig_run_id, current.round) END))
      ORDER BY current.dig_order), '[]'::jsonb) INTO v_ends
  FROM (SELECT dig.dig_run_id, dig.dig_order, COALESCE((SELECT pg_catalog.max(reopen.round) FROM held_copy.reopen AS reopen
        WHERE reopen.run_id = dig.dig_run_id), 0)::smallint AS round,
        dig.dig_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(v_copy_id) AS hidden) AS hidden
      FROM held_copy.dig AS dig WHERE dig.copy_id = v_copy_id) AS current
    LEFT JOIN held_copy.dig_end AS ended ON ended.run_id = current.dig_run_id AND ended.round = current.round;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', stray.run_id, 'reason', stray.reason, 'recorded_at', stray.recorded_at)
      ORDER BY stray.recorded_at, stray.run_id), '[]'::jsonb) INTO v_strays
  FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = p_publication_ref;
  IF v_copy IS NULL AND v_target IS NULL THEN RETURN NULL; END IF;
  RETURN pg_catalog.jsonb_build_object('page_state', held_copy.page_state(p_publication_ref), 'copy', v_copy, 'ends', v_ends, 'strays', v_strays,
    'reserved', EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
      AND waiting.publication_ref = p_publication_ref AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'),
    'delete_target', v_target)
    || held_copy.person_page_facts(p_owner_ref, p_publication_ref);
END;
$$;

-- 5. Material dropped -------------------------------------------------------------------------------------------------------------
-- 0266's dig_material_reviewed, word for word, and also true for a dig whose every material was dropped (it was read before a review
-- that changed text, or its page is closed for good): such a dig is out of date until new material is kept.
CREATE OR REPLACE FUNCTION held_copy.dig_material_reviewed(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM held_copy.dig AS dig CROSS JOIN LATERAL held_copy.hidden_digs(dig.copy_id) AS hidden
      WHERE dig.dig_run_id = p_run_id AND hidden.dig_run_id = p_run_id) THEN true
    WHEN NOT EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.run_id = p_run_id)
      AND NOT EXISTS (SELECT 1 FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = p_run_id)
      THEN EXISTS (SELECT 1 FROM held_copy.material_drop AS dropped WHERE dropped.run_id = p_run_id)
    ELSE (
  SELECT COALESCE((SELECT CASE WHEN known.revision IS NOT NULL THEN held_copy.text_revision(copy.publication_ref) > known.revision
      ELSE held_copy.material_reviewed(copy.publication_ref, known.at) END
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    CROSS JOIN LATERAL (SELECT pg_catalog.max(sealed.at) AS at, pg_catalog.max(sealed.revision) AS revision FROM (
        SELECT material.recorded_at AS at, material.read_at_revision AS revision FROM held_copy.material AS material WHERE material.run_id = dig.dig_run_id
        UNION ALL SELECT fresh.recorded_at, fresh.read_at_revision FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = dig.dig_run_id
        UNION ALL SELECT checked.checked_at, checked.read_at_revision FROM held_copy.material_check AS checked WHERE checked.run_id = dig.dig_run_id) AS sealed) AS known
    WHERE dig.dig_run_id = p_run_id AND known.at IS NOT NULL), false)
    )
  END
$$;

-- 0265's read_newest_material, word for word, but a dig whose every material was dropped reads {material_id: null, dropped: true,
-- reviewed: true}, so the runner ends its round as reviewed rather than as material never kept.
CREATE OR REPLACE FUNCTION held_copy.read_newest_material(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((SELECT pg_catalog.jsonb_build_object('material_id', newest.material_id, 'recorded_at', newest.recorded_at, 'content', newest.content_ciphertext,
    'fresh', newest.fresh, 'reviewed', held_copy.dig_material_reviewed(dig.dig_run_id))
  FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  CROSS JOIN LATERAL (
    SELECT sealed.material_id, sealed.recorded_at, sealed.content_ciphertext, sealed.fresh FROM (
        SELECT material.material_id, material.recorded_at, material.content_ciphertext, false AS fresh FROM held_copy.material AS material
        WHERE material.run_id = dig.dig_run_id
        UNION ALL SELECT fresh.material_id, fresh.recorded_at, fresh.content_ciphertext, true FROM held_copy.fresh_material AS fresh
        WHERE fresh.run_id = dig.dig_run_id) AS sealed
    ORDER BY sealed.recorded_at DESC, sealed.fresh DESC LIMIT 1) AS newest
  WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'),
    (SELECT pg_catalog.jsonb_build_object('material_id', NULL, 'dropped', true, 'reviewed', true)
      FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
      WHERE dig.dig_run_id = p_run_id AND copy.deleted_at IS NULL AND held_copy.page_state(copy.publication_ref) <> 'TAKEN_DOWN'
        AND EXISTS (SELECT 1 FROM held_copy.material_drop AS dropped WHERE dropped.run_id = p_run_id)))
$$;

-- The newest text revision of a page whose review has ended: the page's text revision, but while a review is open only the steps taken
-- before that review began (no dig runs during a review, so text stale against an ended review may go even then). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.settled_revision(p_publication_ref uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN held_copy.page_state(p_publication_ref) <> 'UNDER_REVIEW' THEN held_copy.text_revision(p_publication_ref)
    ELSE COALESCE((SELECT pg_catalog.max(event.revision) FROM identity.public_review_event AS event WHERE event.publication_ref = p_publication_ref
      AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT')
      AND event.revision < (SELECT pg_catalog.max(hide.revision) FROM identity.public_review_event AS hide
        WHERE hide.publication_ref = p_publication_ref AND hide.action = 'HIDE')), 0) END
$$;

-- Whether a row of a dig's material is stale: its page is closed for good, or the page's settled text revision (held_copy.settled_revision)
-- is greater than the newest one the row is known to match (its own read_at_revision, or a check that found the page saying the same);
-- for a row with no revision, an ended review changed the page after the newest of its moments, as 0266's fallback. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.material_stale(p_publication_ref uuid, p_material_id uuid, p_read_at_revision integer, p_recorded_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT held_copy.page_state(p_publication_ref) = 'TAKEN_DOWN'
    OR CASE WHEN known.revision IS NOT NULL THEN known.revision < held_copy.settled_revision(p_publication_ref)
      ELSE EXISTS (SELECT 1 FROM identity.public_review_event AS event WHERE event.publication_ref = p_publication_ref
        AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT') AND event.recorded_at > known.at
        AND event.revision <= held_copy.settled_revision(p_publication_ref)) END
  FROM (SELECT GREATEST(p_read_at_revision, (SELECT pg_catalog.max(checked.read_at_revision) FROM held_copy.material_check AS checked
        WHERE checked.material_id = p_material_id)) AS revision,
      GREATEST(p_recorded_at, (SELECT pg_catalog.max(checked.checked_at) FROM held_copy.material_check AS checked
        WHERE checked.material_id = p_material_id)) AS at) AS known
$$;

-- Whether any material row of the live copies of a page, kept at or after p_since (null: any), is stale. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.page_material_stale(p_publication_ref uuid, p_since timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM held_copy.copy AS copy JOIN held_copy.material AS material ON material.copy_id = copy.copy_id
      WHERE copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL AND (p_since IS NULL OR material.recorded_at >= p_since)
        AND held_copy.material_stale(p_publication_ref, material.material_id, material.read_at_revision, material.recorded_at))
    OR EXISTS (SELECT 1 FROM held_copy.copy AS copy JOIN held_copy.fresh_material AS fresh ON fresh.copy_id = copy.copy_id
      WHERE copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL AND (p_since IS NULL OR fresh.recorded_at >= p_since)
        AND held_copy.material_stale(p_publication_ref, fresh.material_id, fresh.read_at_revision, fresh.recorded_at))
$$;

-- Whether a page with live copies is owed a settle, read cheaply: its text revision, closed state or closure moved since the newest
-- held_copy.page_seen row (or it has none), or material kept since that row (ten minutes' margin for a transaction still open then) is
-- stale; every older row was settled then and can only go stale when one of those moves. While a review is open: only material stale
-- against the ended reviews, looked at in full while the newest ended review is not yet settled. Closed: also when someone with
-- something on the page was not yet told of its closure. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.page_owed(p_publication_ref uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN page.state = 'UNDER_REVIEW' THEN held_copy.page_material_stale(p_publication_ref,
      CASE WHEN seen.seen_id IS NULL OR seen.text_revision < held_copy.settled_revision(p_publication_ref) THEN NULL
        ELSE seen.seen_at - interval '10 minutes' END)
    WHEN seen.seen_id IS NULL THEN true
    ELSE seen.text_revision <> held_copy.text_revision(p_publication_ref)
      OR seen.closed <> (page.state = 'TAKEN_DOWN')
      OR (seen.closed AND seen.closed_since IS DISTINCT FROM COALESCE(held_copy.page_closed_at(p_publication_ref), seen.closed_since))
      OR held_copy.page_material_stale(p_publication_ref, seen.seen_at - interval '10 minutes')
      -- Closed, and someone with something there was not yet told of this closure (a stray joined after it, or a first switch-on), or
      -- something of hers appeared again after the site deleted what she had for it.
      OR (page.state = 'TAKEN_DOWN' AND EXISTS (SELECT 1 FROM held_copy.page_owners(p_publication_ref) AS owner
        WHERE NOT EXISTS (SELECT 1 FROM held_copy.notice AS told WHERE told.owner_ref = owner.owner_ref AND told.publication_ref = p_publication_ref
          AND told.kind = 'COPY_CLOSED' AND told.happened_at = held_copy.page_closed_at(p_publication_ref) AND told.site_deleted_at IS NULL)))
  END
  FROM (SELECT held_copy.page_state(p_publication_ref) AS state) AS page
  LEFT JOIN LATERAL (SELECT newest.seen_id, newest.text_revision, newest.closed, newest.closed_since, newest.seen_at FROM held_copy.page_seen AS newest
    WHERE newest.publication_ref = p_publication_ref ORDER BY newest.seen_at DESC, newest.seen_id LIMIT 1) AS seen ON true
$$;

-- 6. The runner's sweep ---------------------------------------------------------------------------------------------------------
-- At most p_limit (1 to 100) owed pages, each in a subtransaction of its own under the lock of each of its live copies: every stale
-- material row of their digs is dropped (its drop record first); then, unless a review is open, the page's text revision, closed state
-- and closure are recorded when they moved, and the notices that move calls for are queued, once per person, page, kind and recorded
-- state (ON CONFLICT nothing). A page that throws is rolled back alone and its code returned; the pages after it still settle. Safe to
-- run twice: a settled page is owed nothing. {pages, dropped, queued, failures: [code]}.
CREATE OR REPLACE FUNCTION held_copy.settle_copy_pages(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_page uuid;
  v_copy uuid;
  v_state text;
  v_revision integer;
  v_open_revision integer;
  v_closed boolean;
  v_seen held_copy.page_seen%ROWTYPE;
  v_seen_id uuid;
  v_since timestamptz;
  v_changed_at timestamptz;
  v_pages integer := 0;
  v_dropped integer := 0;
  v_queued integer := 0;
  v_count integer;
  v_failures text[] := ARRAY[]::text[];
  v_now timestamptz;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  DELETE FROM held_copy.site_deletion AS kept
  WHERE kept.deleted_at < ((pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months') AT TIME ZONE 'UTC';
  -- Least recently looked at first, so no page, not even one that throws every time, keeps the others waiting.
  FOR v_page IN SELECT pages.publication_ref FROM (SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.deleted_at IS NULL
        UNION SELECT stray.publication_ref FROM held_copy.stray AS stray
        UNION SELECT waiting.publication_ref FROM held_copy.reservation AS waiting) AS pages
      LEFT JOIN held_copy.page_attempt AS attempt ON attempt.publication_ref = pages.publication_ref
      WHERE held_copy.page_owed(pages.publication_ref) ORDER BY attempt.attempted_at NULLS FIRST, pages.publication_ref LIMIT p_limit LOOP
  INSERT INTO held_copy.page_attempt (publication_ref, attempted_at) VALUES (v_page, pg_catalog.clock_timestamp())
  ON CONFLICT (publication_ref) DO UPDATE SET attempted_at = EXCLUDED.attempted_at;
  BEGIN
    FOR v_copy IN SELECT copy.copy_id FROM held_copy.copy AS copy WHERE copy.publication_ref = v_page AND copy.deleted_at IS NULL
        ORDER BY copy.copy_id LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy::text, 0));
    END LOOP;
    v_state := held_copy.page_state(v_page);
    v_pages := v_pages + 1;
    v_revision := held_copy.text_revision(v_page);
    v_closed := v_state = 'TAKEN_DOWN';
    -- The page text the copies keep: each stale row's drop record, then the row.
    INSERT INTO held_copy.material_drop (material_id, run_id, copy_id, owner_ref, kind, reason)
    SELECT stale.material_id, stale.run_id, stale.copy_id, stale.owner_ref, stale.kind, CASE WHEN v_closed THEN 'PAGE_CLOSED' ELSE 'PAGE_REVIEWED' END
    FROM (SELECT material.material_id, material.run_id, material.copy_id, material.owner_ref, 'FIRST' AS kind, material.read_at_revision,
          material.recorded_at FROM held_copy.material AS material JOIN held_copy.copy AS copy ON copy.copy_id = material.copy_id
        WHERE copy.publication_ref = v_page AND copy.deleted_at IS NULL
        UNION ALL SELECT fresh.material_id, fresh.run_id, fresh.copy_id, fresh.owner_ref, 'FRESH', fresh.read_at_revision, fresh.recorded_at
        FROM held_copy.fresh_material AS fresh JOIN held_copy.copy AS copy ON copy.copy_id = fresh.copy_id
        WHERE copy.publication_ref = v_page AND copy.deleted_at IS NULL) AS stale
    WHERE held_copy.material_stale(v_page, stale.material_id, stale.read_at_revision, stale.recorded_at);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_dropped := v_dropped + v_count;
    DELETE FROM held_copy.material AS material WHERE material.material_id IN (SELECT dropped.material_id FROM held_copy.material_drop AS dropped
      WHERE dropped.drop_xid = pg_catalog.pg_current_xact_id() AND dropped.kind = 'FIRST');
    DELETE FROM held_copy.fresh_material AS fresh WHERE fresh.material_id IN (SELECT dropped.material_id FROM held_copy.material_drop AS dropped
      WHERE dropped.drop_xid = pg_catalog.pg_current_xact_id() AND dropped.kind = 'FRESH');
    -- While a review is open the page's state is not settled and nobody is told: that waits for the review's end.
    IF v_state <> 'UNDER_REVIEW' THEN
    -- The page's state as settled now, when it moved; and what that move tells each person who keeps a copy of it.
    SELECT * INTO v_seen FROM held_copy.page_seen AS seen WHERE seen.publication_ref = v_page ORDER BY seen.seen_at DESC, seen.seen_id LIMIT 1;
    -- The closure's own moment (when the page was taken down, or the team decided it stays hidden), not when this sweep saw it.
    v_since := CASE WHEN v_closed THEN COALESCE(held_copy.page_closed_at(v_page), v_seen.closed_since, pg_catalog.clock_timestamp()) END;
    IF NOT (v_seen.seen_id IS NOT NULL AND v_seen.text_revision = v_revision AND v_seen.closed = v_closed
        AND v_seen.closed_since IS NOT DISTINCT FROM v_since) THEN
    -- The text revision the people with a copy last saw the page open at (the newest open row; the newest row when none is open).
    v_open_revision := COALESCE((SELECT open.text_revision FROM held_copy.page_seen AS open WHERE open.publication_ref = v_page AND NOT open.closed
      ORDER BY open.seen_at DESC, open.seen_id LIMIT 1), v_seen.text_revision);
    INSERT INTO held_copy.page_seen (publication_ref, text_revision, closed, closed_since) VALUES (v_page, v_revision, v_closed, v_since)
    RETURNING seen_id INTO v_seen_id;
    IF NOT v_closed AND v_seen.closed THEN
      -- Open again before its deletion: queued after the closed notice of this closure that is not dropped, and sent only once that one
      -- was delivered (held_copy.notice_verdict).
      INSERT INTO held_copy.notice (owner_ref, copy_id, publication_ref, seen_id, kind, mail_locale, happened_at, follows)
      SELECT copy.owner_ref, copy.copy_id, v_page, v_seen_id, 'COPY_OPEN_AGAIN', held_copy.notice_locale(copy.owner_ref), pg_catalog.clock_timestamp(),
        told.notice_id
      FROM held_copy.page_owners(v_page) AS copy JOIN held_copy.notice AS told ON told.owner_ref = copy.owner_ref AND told.publication_ref = v_page
        AND told.kind = 'COPY_CLOSED' AND told.happened_at = v_seen.closed_since AND told.failed_at IS NULL
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_queued := v_queued + v_count;
    END IF;
    IF NOT v_closed AND v_seen.seen_id IS NOT NULL AND v_revision > v_open_revision THEN
      -- A review that changed text ended (also one that ended in a closure the page has come back from): told to each person with a dig on
      -- the copy made before it, after any open-again notice.
      SELECT pg_catalog.max(event.recorded_at) INTO v_changed_at FROM identity.public_review_event AS event
      WHERE event.publication_ref = v_page AND event.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT') AND event.revision > v_open_revision;
      INSERT INTO held_copy.notice (owner_ref, copy_id, publication_ref, seen_id, kind, hidden_count, mail_locale, happened_at)
      SELECT copy.owner_ref, copy.copy_id, v_page, v_seen_id, 'COPY_PART_CHANGED',
        (SELECT pg_catalog.count(*)::integer FROM held_copy.hidden_digs(copy.copy_id) AS hidden), held_copy.notice_locale(copy.owner_ref),
        COALESCE(v_changed_at, pg_catalog.clock_timestamp())
      FROM held_copy.copy AS copy WHERE copy.publication_ref = v_page AND copy.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM held_copy.dig AS dig WHERE dig.copy_id = copy.copy_id AND dig.joined_at < COALESCE(v_changed_at, pg_catalog.clock_timestamp()))
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_queued := v_queued + v_count;
    END IF;
    END IF;
    -- The closed notices of closures that ended are history: marked, so the site's deletion never looks at them again.
    UPDATE held_copy.notice AS told SET ended_at = pg_catalog.clock_timestamp()
    WHERE told.publication_ref = v_page AND told.kind = 'COPY_CLOSED' AND told.ended_at IS NULL AND told.happened_at IS DISTINCT FROM v_since;
    IF v_closed THEN
      -- Something of hers there again after the site deleted what she had for this closure (a reserved run made into a stray later): taken
      -- by the site's next pass, with no new mail and no new 30 days.
      UPDATE held_copy.notice AS told SET site_deleted_at = NULL
      WHERE told.publication_ref = v_page AND told.kind = 'COPY_CLOSED' AND told.happened_at = v_since AND told.site_deleted_at IS NOT NULL
        AND told.owner_ref IN (SELECT owner.owner_ref FROM held_copy.page_owners(v_page) AS owner);
      -- Closed: each person with something on the page is told once per closure (held_copy.notice_closed_once), however many passes see
      -- it; one who was not yet told (a stray joined after the closure, or a first switch-on) is told now. The moment it is queued is the
      -- moment she was told, and her deletion day counts from it.
      v_now := pg_catalog.clock_timestamp();
      INSERT INTO held_copy.notice (owner_ref, copy_id, publication_ref, seen_id, kind, delete_on, mail_locale, happened_at, created_at)
      SELECT owner.owner_ref, owner.copy_id, v_page,
        (SELECT seen.seen_id FROM held_copy.page_seen AS seen WHERE seen.publication_ref = v_page ORDER BY seen.seen_at DESC, seen.seen_id LIMIT 1),
        'COPY_CLOSED', held_copy.copy_delete_day(v_now), held_copy.notice_locale(owner.owner_ref), v_since, v_now
      FROM held_copy.page_owners(v_page) AS owner
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_queued := v_queued + v_count;
    END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_failures := v_failures || CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
  END;
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('pages', v_pages, 'dropped', v_dropped, 'queued', v_queued, 'failures', pg_catalog.to_jsonb(v_failures));
END;
$$;

-- The language a person's mails use: the one they last accepted the Terms in (as 0156's notices), English when it is none of the 35.
-- A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.notice_locale(p_owner_ref uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN accepted.locale = ANY (ARRAY['bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr'])
    THEN accepted.locale ELSE 'en' END
  FROM (SELECT (SELECT acceptance.locale FROM legal.acceptance AS acceptance WHERE acceptance.owner_ref = p_owner_ref AND acceptance.kind = 'TERMS'
      ORDER BY acceptance.accepted_at DESC, acceptance.recorded_at DESC LIMIT 1) AS locale) AS accepted
$$;

-- 7. The API's mail loop: claim, read, settle ----------------------------------------------------------------------------------
-- Oldest first, at most p_limit (1 to 100) notices whose next try is due, each claimed for five minutes; a claim that runs out is claimable
-- again.
CREATE OR REPLACE FUNCTION held_copy.claim_notices(p_limit integer) RETURNS TABLE (notice_id uuid, claim_token uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  RETURN QUERY WITH picked AS (
    SELECT n.notice_id FROM held_copy.notice AS n
    WHERE n.delivered_at IS NULL AND n.failed_at IS NULL AND (n.claim_expires_at IS NULL OR n.claim_expires_at <= pg_catalog.clock_timestamp())
      AND (n.next_try_at IS NULL OR n.next_try_at <= pg_catalog.clock_timestamp())
      -- A page under review is left out until the review ends: its notices are decided then, with no try used meanwhile.
      AND held_copy.page_state(n.publication_ref) <> 'UNDER_REVIEW'
    ORDER BY n.created_at, n.notice_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE held_copy.notice AS n SET claim_token = gen_random_uuid(), claim_expires_at = pg_catalog.clock_timestamp() + interval '5 minutes'
    FROM picked WHERE n.notice_id = picked.notice_id RETURNING n.notice_id, n.claim_token;
END;
$$;

-- What is to be done with a notice now: SEND; WAIT (its page is under a new review, which may last days, or the closed notice an
-- open-again follows is not decided yet); or why it is not sent: ACCOUNT_GONE, COPY_GONE, OVERTAKEN (the page is no longer as the notice
-- says: closed by another closure or open again for a COPY_CLOSED, closed for good for the others), CLOSED_NOT_TOLD (an open-again whose
-- closed notice was never delivered). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.notice_verdict(p_notice uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM identity."user" AS account WHERE account.owner_ref = n.owner_ref AND account.state = 'active') THEN 'ACCOUNT_GONE'
    WHEN CASE WHEN n.copy_id IS NOT NULL THEN NOT EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.copy_id = n.copy_id AND copy.deleted_at IS NULL)
      ELSE NOT EXISTS (SELECT 1 FROM held_copy.page_owners(n.publication_ref) AS owner WHERE owner.owner_ref = n.owner_ref) END THEN 'COPY_GONE'
    WHEN page.state = 'UNDER_REVIEW' THEN 'WAIT'
    WHEN n.kind = 'COPY_CLOSED' THEN CASE WHEN page.state = 'TAKEN_DOWN' AND n.happened_at = held_copy.page_closed_at(n.publication_ref)
      THEN 'SEND' ELSE 'OVERTAKEN' END
    WHEN page.state = 'TAKEN_DOWN' THEN 'OVERTAKEN'
    WHEN n.kind = 'COPY_OPEN_AGAIN' THEN COALESCE((SELECT CASE WHEN closed.delivered_at IS NOT NULL THEN 'SEND' WHEN closed.failed_at IS NULL THEN 'WAIT'
      ELSE 'CLOSED_NOT_TOLD' END FROM held_copy.notice AS closed WHERE closed.notice_id = n.follows), 'CLOSED_NOT_TOLD')
    ELSE 'SEND'
  END
  FROM held_copy.notice AS n CROSS JOIN LATERAL (SELECT held_copy.page_state(n.publication_ref) AS state) AS page
  WHERE n.notice_id = p_notice
$$;

-- What the sender needs, under a live claim, when the notice is to be sent: the account's own address (sealed under its key), the kind,
-- the moment, the language, the page's public reference (for the copy's link), the deletion day and the number of hidden digs.
-- {wait: true} when it must wait; NULL when there is no live claim or the notice is not to be sent (held_copy.notice_verdict).
CREATE OR REPLACE FUNCTION held_copy.read_notice(p_notice uuid, p_claim uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE verdict.value
    WHEN 'WAIT' THEN pg_catalog.jsonb_build_object('wait', true)
    WHEN 'SEND' THEN pg_catalog.jsonb_build_object('userId', account.user_id, 'kind', n.kind, 'happenedAt', n.happened_at, 'mailLocale', n.mail_locale,
      'emailCiphertext', account.email_ciphertext, 'publicationRef', n.publication_ref, 'deleteOn', n.delete_on, 'hiddenCount', n.hidden_count)
  END
  FROM held_copy.notice AS n
    CROSS JOIN LATERAL (SELECT held_copy.notice_verdict(n.notice_id) AS value) AS verdict
    LEFT JOIN identity."user" AS account ON account.owner_ref = n.owner_ref AND account.state = 'active'
  WHERE n.notice_id = p_notice AND n.claim_token = p_claim AND n.claim_expires_at > pg_catalog.clock_timestamp()
$$;

-- SENT: delivered. WAIT: released with no try used, looked at again in fifteen minutes. RETRY: the transport failed; tried again after a
-- wait that doubles from one minute up to six hours, so the twenty tries span about three days; the twentieth failure is final.
-- DROPPED: nothing to send; final at once, with the verdict's reason (ADDRESS_REFUSED when the notice was due but its address does not
-- pass the mail guard). Answers DONE, GAVE_UP (the twentieth failure), or NULL (the claim was not live, nothing changed).
CREATE OR REPLACE FUNCTION held_copy.complete_notice(p_notice uuid, p_claim uuid, p_outcome text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_attempts integer;
  v_verdict text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('SENT','RETRY','DROPPED','WAIT') THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT n.attempts INTO v_attempts FROM held_copy.notice AS n
  WHERE n.notice_id = p_notice AND n.claim_token = p_claim AND n.claim_expires_at > pg_catalog.clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_verdict := held_copy.notice_verdict(p_notice);
  UPDATE held_copy.notice AS n SET claim_token = NULL, claim_expires_at = NULL,
    attempts = CASE WHEN p_outcome = 'RETRY' THEN LEAST(n.attempts + 1, 20) ELSE n.attempts END,
    next_try_at = CASE p_outcome WHEN 'WAIT' THEN pg_catalog.clock_timestamp() + interval '15 minutes'
      WHEN 'RETRY' THEN pg_catalog.clock_timestamp() + pg_catalog.make_interval(mins => LEAST(pg_catalog.power(2, n.attempts)::integer, 360)) END,
    delivered_at = CASE WHEN p_outcome = 'SENT' THEN pg_catalog.clock_timestamp() END,
    failed_at = CASE WHEN p_outcome = 'DROPPED' OR (p_outcome = 'RETRY' AND n.attempts >= 19) THEN pg_catalog.clock_timestamp() END,
    dropped_reason = CASE WHEN p_outcome = 'DROPPED' THEN CASE WHEN v_verdict IN ('SEND','WAIT') OR v_verdict IS NULL THEN 'ADDRESS_REFUSED' ELSE v_verdict END
      WHEN p_outcome = 'RETRY' AND n.attempts >= 19 THEN 'MAIL_FAILED' END
  WHERE n.notice_id = p_notice;
  RETURN CASE WHEN p_outcome = 'RETRY' AND v_attempts >= 19 THEN 'GAVE_UP' ELSE 'DONE' END;
END;
$$;

-- 7b. The site's deletion of a copy closed for good -----------------------------------------------------------------------------
-- 0126's run_removed_by_synthesis_check, word for word, but a run the site erased only because its private copy's page stayed closed
-- (reason CLOSED_COPY) was not removed by the check: the check's notice, its REMOVED state and every reader of that test pass it by.
CREATE OR REPLACE FUNCTION serve.run_removed_by_synthesis_check(p_run_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS(SELECT 1 FROM serve.synthesis_check_removal_request WHERE run_id=p_run_id)
    OR EXISTS(SELECT 1 FROM identity.synthesis_check_erasure_binding WHERE run_id=p_run_id AND reason='SYNTHESIS_CHECK')
$$;

-- The runs a copy's Delete takes, and whether one of them still works: 0265's prepare_copy_erasure's own lines, moved here unchanged so the
-- person's Delete and the site's deletion take exactly the same runs (each dig of every copy of the person's on the page, each stray,
-- each run made for a reservation, their re-admission chains and the digs made from them, kept only as 0247 would erase them).
-- base: the runs before the chains; runs: what is erased; running: a run still works, a turn of the line has no row, or a reservation is
-- under an hour old. A helper no login runs.
CREATE OR REPLACE FUNCTION erasure_held_copy.copy_erasure_runs(p_owner_ref uuid, p_publication_ref uuid)
RETURNS TABLE(base uuid[], runs uuid[], running boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_base uuid[];
  v_runs uuid[];
BEGIN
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
  RETURN QUERY SELECT v_base, v_runs, (EXISTS (SELECT 1 FROM unnest(v_runs) AS listed(run_id)
        WHERE (EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id=listed.run_id AND work.state NOT IN ('DONE','FAILED'))
            AND NOT COALESCE((SELECT pause.kind='PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id=listed.run_id
              ORDER BY pause.event_no DESC LIMIT 1), false)
            AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS superseded WHERE superseded.old_run_id=listed.run_id))
          OR EXISTS (SELECT 1 FROM held_copy.turn AS turn WHERE turn.run_id=listed.run_id
            AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id=turn.update_id)))
      OR EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref=p_owner_ref AND waiting.publication_ref=p_publication_ref
        AND waiting.reserved_at>clock_timestamp()-interval '1 hour'));
END;
$$;

-- 0265's prepare_copy_erasure, word for word, but its run set and its RUNNING test are erasure_held_copy.copy_erasure_runs.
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
  v_running boolean;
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
  SELECT found.base, found.runs, found.running INTO v_base, v_runs, v_running
  FROM erasure_held_copy.copy_erasure_runs(p_owner_ref, p_publication_ref) AS found;
  IF NOT EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE chain.run_id=ANY(v_base)) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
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
  IF v_running THEN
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

-- The site's deletion of what a person keeps on a page closed for good, once she was told: each closed notice of the page's current
-- closure (held_copy.notice, kind COPY_CLOSED) whose due moment (held_copy.copy_due_at of the moment it was queued for her) has come is a
-- candidate, whatever happened to its delivery; with no such notice nothing is due. On the erasure login; at most p_look (1 to 200)
-- candidates after (p_after_at, p_after_notice), oldest first, and at most one copy deleted a call, so one call holds the locks of one
-- copy only and the API calls again for the next. Accounts that are not active are left out of the candidates (their own erasure takes
-- everything); the first call of a pass answers how many first, once, as one ACCOUNT_CLOSING row with no copy. For each candidate, in a
-- subtransaction of its own, nothing waited on: the page's review lock (a REPUBLISH or a team decision waits for it), the person's page
-- lock, the copy's lock, the debate's run shared (its author's Publish locks it for update), each tried at once, and two seconds at most
-- for any other lock; then everything checked again under them (the page still closed by the same closure, the moment due, something of
-- hers still on the page, the account active); then each run the person's Delete would take (erasure_held_copy.copy_erasure_runs, locked
-- as 0247 locks digs) is marked as 0126 and 0247 mark a run the site erases: four refs in the tombstone registry, an erasure binding
-- (reason CLOSED_COPY), its key-cleanup intent, its attestation secret deleted, which takes the copy's rows with it. Her reservations
-- on the page go, her copy is marked deleted, her other notices of the page go while her closed notice stays marked done (so she is
-- never told of this closure again, and anything of hers seen there later is taken at once), and the deletion record is written.
-- 0126's finalize then destroys each run's key on the API's erasure loop and writes debate.system.erased. Every outcome but PREPARED
-- rolls its subtransaction back, so it changes nothing and keeps no lock; GONE alone removes the notices left of what is no longer there.
-- Answers one row per candidate looked at, with the candidate's notice as the cursor (its moment as text, exact): PREPARED, ENDED (its
-- closure ended: marked so, never looked at again), GONE, NOT_DUE (not yet due), FAILED with CLOSED_COPY_ERASURE_LEFT_BEHIND (something
-- of hers the run set cannot take would stay: nothing deleted), RUNNING, ACCOUNT_CLOSING, CONTENDED (busy: the next pass tries again),
-- FAILED (with a code).
CREATE OR REPLACE FUNCTION erasure_held_copy.prepare_closed_copy_erasures(p_look integer, p_after_at timestamptz, p_after_notice uuid)
RETURNS TABLE(outcome text, copy_id uuid, failure_code text, notice_id uuid, notice_at text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_notice held_copy.notice%ROWTYPE;
  v_copy_id uuid;
  v_user_id uuid;
  v_runs uuid[];
  v_running boolean;
  v_run uuid;
  v_now timestamptz;
  v_attempt integer;
  v_request_ref uuid;
  v_audit_id uuid;
  v_audit_actor_ref uuid;
  v_audit_target_ref uuid;
  v_cleanup_publication_refs uuid[];
  v_outcome text;
  v_code text;
  v_closing integer;
  v_due_before timestamptz := ((pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') - pg_catalog.make_interval(days => held_copy.closed_copy_keep_days())) AT TIME ZONE 'UTC';
BEGIN
  IF p_look IS NULL OR p_look NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  PERFORM pg_catalog.set_config('lock_timeout', '2s', true);
  IF p_after_at IS NULL THEN
    DELETE FROM held_copy.site_deletion AS kept
    WHERE kept.deleted_at < ((pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months') AT TIME ZONE 'UTC';
    SELECT pg_catalog.count(DISTINCT due.owner_ref)::integer INTO v_closing FROM held_copy.notice AS due
    WHERE due.kind = 'COPY_CLOSED' AND due.ended_at IS NULL AND due.site_deleted_at IS NULL AND due.created_at <= v_due_before
      AND NOT EXISTS (SELECT 1 FROM identity."user" AS account WHERE account.owner_ref = due.owner_ref AND account.state = 'active');
    IF v_closing > 0 THEN
      RETURN QUERY SELECT 'ACCOUNT_CLOSING'::text, NULL::uuid, v_closing::text, NULL::uuid, NULL::text;
    END IF;
  END IF;
  -- An index read (held_copy.notice_closed_told), in its own order: closed notices of a closure still in force and not yet acted on, queued
  -- at least the keep days ago (UTC; a notice younger than that can never be due), after the cursor (the moment exactly, as text).
  FOR v_notice IN SELECT due.* FROM held_copy.notice AS due
      WHERE due.kind = 'COPY_CLOSED' AND due.ended_at IS NULL AND due.site_deleted_at IS NULL AND due.created_at <= v_due_before
        AND (p_after_at IS NULL OR (due.created_at, due.notice_id) > (p_after_at, p_after_notice))
        AND EXISTS (SELECT 1 FROM identity."user" AS account WHERE account.owner_ref = due.owner_ref AND account.state = 'active')
      ORDER BY due.created_at, due.notice_id LIMIT p_look LOOP
    v_outcome := NULL;
    v_code := NULL;
    -- Her live copy, read before the locks so every answer names it, and again under them.
    SELECT live.copy_id INTO v_copy_id FROM held_copy.copy AS live
    WHERE live.owner_ref = v_notice.owner_ref AND live.publication_ref = v_notice.publication_ref AND live.deleted_at IS NULL;
    BEGIN
      IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || v_notice.publication_ref::text, 0))
        OR NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:page:' || v_notice.owner_ref::text || ':' || v_notice.publication_ref::text, 0)) THEN
        RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='CLOSED_COPY_ERASURE_PAGE_BUSY';
      END IF;
      SELECT live.copy_id INTO v_copy_id FROM held_copy.copy AS live
      WHERE live.owner_ref = v_notice.owner_ref AND live.publication_ref = v_notice.publication_ref AND live.deleted_at IS NULL;
      IF v_copy_id IS NOT NULL AND NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_copy_id::text, 0)) THEN
        RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='CLOSED_COPY_ERASURE_COPY_BUSY';
      END IF;
      -- The debate's own run, shared: its author's Publish locks it for update before writing a visibility event, so no publish can land
      -- between the check below and this transaction's end.
      PERFORM 1 FROM core.run AS root WHERE root.run_id = core.run_of_publication(v_notice.publication_ref) FOR SHARE NOWAIT;
      SELECT account.user_id INTO v_user_id FROM identity."user" AS account WHERE account.owner_ref = v_notice.owner_ref;
      IF v_user_id IS NOT NULL AND NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('identity:account:' || v_user_id::text, 0)) THEN
        RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='CLOSED_COPY_ERASURE_ACCOUNT_BUSY';
      END IF;
      -- Read again under the account's lock.
      IF NOT EXISTS (SELECT 1 FROM identity."user" AS account WHERE account.user_id = v_user_id AND account.state = 'active') THEN
        v_user_id := NULL;
      END IF;
      IF held_copy.page_state(v_notice.publication_ref) <> 'TAKEN_DOWN'
          OR held_copy.page_closed_at(v_notice.publication_ref) IS DISTINCT FROM v_notice.happened_at THEN
        -- Its closure ended: marked as history, so it is never looked at again.
        UPDATE held_copy.notice AS told SET ended_at = pg_catalog.clock_timestamp() WHERE told.notice_id = v_notice.notice_id;
        v_outcome := 'ENDED';
      ELSIF pg_catalog.clock_timestamp() < held_copy.copy_due_at(v_notice.created_at) THEN
        v_outcome := 'NOT_DUE';
      ELSIF v_user_id IS NULL THEN
        v_outcome := 'ACCOUNT_CLOSING';
      ELSIF NOT EXISTS (SELECT 1 FROM held_copy.page_owners(v_notice.publication_ref) AS owner WHERE owner.owner_ref = v_notice.owner_ref) THEN
        -- Nothing of hers is left on the page (deleted meanwhile): the notices that were about it go.
        DELETE FROM held_copy.notice AS told WHERE told.owner_ref = v_notice.owner_ref AND told.publication_ref = v_notice.publication_ref;
        v_outcome := 'GONE';
      ELSE
        SELECT found.runs, found.running INTO v_runs, v_running
        FROM erasure_held_copy.copy_erasure_runs(v_notice.owner_ref, v_notice.publication_ref) AS found;
        IF v_running THEN
          v_outcome := 'RUNNING';
        ELSE
          v_runs := erasure_digs.private_erasure_lock_digs(ARRAY[]::uuid[], v_runs, v_notice.owner_ref);
          -- Her closed notice of this closure stays, marked done, so she is never told of it again; it is loosed from the copy first, as
          -- the copy goes with its last run's secret below.
          UPDATE held_copy.notice AS told SET site_deleted_at = pg_catalog.clock_timestamp(), copy_id = NULL WHERE told.notice_id = v_notice.notice_id;
          v_now := pg_catalog.clock_timestamp();
          FOREACH v_run IN ARRAY v_runs LOOP
            SELECT COALESCE(pg_catalog.array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref), ARRAY[]::uuid[])
            INTO v_cleanup_publication_refs FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id = v_run;
            v_attempt := 0;
            LOOP
              v_attempt := v_attempt + 1;
              IF v_attempt > 8 THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLOSED_COPY_ERASURE_REFS_EXHAUSTED'; END IF;
              v_request_ref := gen_random_uuid();
              v_audit_id := gen_random_uuid();
              v_audit_actor_ref := gen_random_uuid();
              v_audit_target_ref := gen_random_uuid();
              CONTINUE WHEN (SELECT pg_catalog.count(DISTINCT value) FROM unnest(ARRAY[v_request_ref, v_audit_id, v_audit_actor_ref, v_audit_target_ref]) AS value) <> 4
                OR ARRAY[v_request_ref, v_audit_id, v_audit_actor_ref, v_audit_target_ref] && (ARRAY[v_notice.notice_id, v_user_id, v_notice.owner_ref] || v_runs);
              BEGIN
                INSERT INTO core.publication_ref_tombstone(ref, ref_kind, created_at) VALUES
                  (v_request_ref, 'synthesis_check_erasure_request', v_now),
                  (v_audit_id, 'synthesis_check_erasure_audit_id', v_now),
                  (v_audit_actor_ref, 'synthesis_check_erasure_audit_actor', v_now),
                  (v_audit_target_ref, 'synthesis_check_erasure_audit_target', v_now);
                INSERT INTO identity.synthesis_check_erasure_binding(request_ref, run_id, owner_ref, audit_id, audit_actor_ref, audit_target_ref, created_at, reason)
                VALUES (v_request_ref, v_run, v_notice.owner_ref, v_audit_id, v_audit_actor_ref, v_audit_target_ref, v_now, 'CLOSED_COPY');
                INSERT INTO serve.private_run_key_cleanup_intent(request_ref, user_id, run_id, requested_at, cleanup_publication_refs)
                VALUES (v_request_ref, v_user_id, v_run, v_now, v_cleanup_publication_refs);
                DELETE FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = v_run;
                IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED'; END IF;
                EXIT;
              EXCEPTION WHEN unique_violation THEN
                NULL;
              END;
            END LOOP;
          END LOOP;
          DELETE FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = v_notice.owner_ref AND waiting.publication_ref = v_notice.publication_ref
            AND (EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = waiting.run_id) OR waiting.reserved_at < pg_catalog.clock_timestamp() - interval '7 days');
          IF v_copy_id IS NOT NULL AND EXISTS (SELECT 1 FROM held_copy.copy AS live WHERE live.copy_id = v_copy_id AND live.deleted_at IS NULL) THEN
            PERFORM held_copy.mark_deleted(v_copy_id);
          END IF;
          DELETE FROM held_copy.notice AS told WHERE told.owner_ref = v_notice.owner_ref AND told.publication_ref = v_notice.publication_ref
            AND told.notice_id <> v_notice.notice_id;
          -- Something of hers the run set cannot take (a run not marked a dig, or one that changed hands) would stay, and be found again
          -- every pass: refused with its code instead, nothing deleted.
          IF EXISTS (SELECT 1 FROM held_copy.page_owners(v_notice.publication_ref) AS owner WHERE owner.owner_ref = v_notice.owner_ref) THEN
            RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLOSED_COPY_ERASURE_LEFT_BEHIND';
          END IF;
          INSERT INTO held_copy.site_deletion (copy_id, owner_ref, publication_ref, closed_at, reason, run_count)
          VALUES (v_copy_id, v_notice.owner_ref, v_notice.publication_ref, v_notice.happened_at, 'SITE_CLOSED_FOR_GOOD', pg_catalog.cardinality(v_runs));
          v_outcome := 'PREPARED';
        END IF;
      END IF;
      -- Anything but a deletion (or the removal of notices left of nothing) changes nothing: rolled back with its locks.
      IF v_outcome NOT IN ('PREPARED', 'GONE', 'ENDED') THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CLOSED_COPY_ERASURE_SKIPPED';
      END IF;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN
        v_outcome := 'CONTENDED';
      WHEN OTHERS THEN
        IF v_outcome IS NULL OR SQLERRM <> 'CLOSED_COPY_ERASURE_SKIPPED' THEN
          v_outcome := 'FAILED';
          v_code := CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
        END IF;
    END;
    RETURN QUERY SELECT v_outcome, v_copy_id, v_code, v_notice.notice_id, v_notice.created_at::text;
    EXIT WHEN v_outcome = 'PREPARED';
  END LOOP;
END;
$$;

-- 8. One owner, then the grants ---------------------------------------------------------------------------------------------------
-- The new tables and functions are the owner's of 0256's objects (the owner of 0137's contributions), who owns what they read and write.
-- The restated functions keep their owners, definer flags, paths and grants (CREATE OR REPLACE keeps them).
-- n1: reviewed gives only this step's five new tables and twenty-three new functions the owner of 0256's objects; the restated functions keep their owners
DO $private_copy_after_a_review_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.material_drop', 'held_copy.page_seen', 'held_copy.notice', 'held_copy.site_deletion', 'held_copy.page_attempt'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['held_copy.hidden_digs(uuid)', 'held_copy.hidden_rows(uuid)', 'held_copy.hidden_answers(uuid)',
    'held_copy.closed_copy_keep_days()', 'held_copy.review_facts(uuid,text)', 'held_copy.material_stale(uuid,uuid,integer,timestamptz)',
    'held_copy.page_owed(uuid)', 'held_copy.settle_copy_pages(integer)', 'held_copy.notice_locale(uuid)', 'held_copy.claim_notices(integer)',
    'held_copy.read_notice(uuid,uuid)', 'held_copy.complete_notice(uuid,uuid,text)', 'held_copy.page_closed_at(uuid)',
    'held_copy.copy_delete_on(timestamptz)', 'held_copy.settled_revision(uuid)', 'held_copy.page_material_stale(uuid,timestamptz)',
    'held_copy.notice_verdict(uuid)', 'held_copy.fill_page_base()', 'held_copy.hidden_set(uuid)', 'held_copy.page_owners(uuid)',
    'held_copy.copy_delete_day(timestamptz)', 'held_copy.copy_due_at(timestamptz)', 'held_copy.person_page_facts(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_after_a_review_owner$;

-- Grants. The tables are no login's, and neither are the helpers. The runner's sweep and the API's three notice doors are the
-- cross-account marker's: the API asks them on its system login, which holds the marker, and no request login does, so no person's request
-- can claim or read another person's notice.
REVOKE ALL ON held_copy.material_drop, held_copy.page_seen, held_copy.notice, held_copy.site_deletion, held_copy.page_attempt
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION held_copy.hidden_digs(uuid), held_copy.hidden_rows(uuid), held_copy.hidden_answers(uuid), held_copy.closed_copy_keep_days(),
  held_copy.review_facts(uuid,text), held_copy.material_stale(uuid,uuid,integer,timestamptz), held_copy.page_owed(uuid),
  held_copy.settle_copy_pages(integer), held_copy.notice_locale(uuid), held_copy.claim_notices(integer), held_copy.read_notice(uuid,uuid),
  held_copy.complete_notice(uuid,uuid,text), held_copy.page_closed_at(uuid), held_copy.copy_delete_on(timestamptz),
  held_copy.settled_revision(uuid), held_copy.page_material_stale(uuid,timestamptz), held_copy.notice_verdict(uuid), held_copy.fill_page_base(),
  held_copy.hidden_set(uuid), held_copy.page_owners(uuid), held_copy.copy_delete_day(timestamptz), held_copy.copy_due_at(timestamptz), held_copy.person_page_facts(uuid,uuid),
  erasure_held_copy.copy_erasure_runs(uuid,uuid), erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.settle_copy_pages(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.claim_notices(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.read_notice(uuid,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION held_copy.complete_notice(uuid,uuid,text) TO debateai_rls_all_accounts;
-- The site's deletion of a copy closed for good is the erasure login's, as the person's Delete and 0126's deletions are.
GRANT EXECUTE ON FUNCTION erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid) TO debateai_erasure_runtime;

-- 9. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- held_copy now holds 21 tables (0265's 16 and these 5) and 88 functions (0266's 65 and these 23); erasure_held_copy gains the site's
-- deletion (the erasure login's) and the run set both Deletes read (no login's); 0126's binding gains its reason.
-- The new functions share 0256's owner, are definers with the pinned path, and only the cross-account marker may run the four doors; no login
-- a helper or any right on a new table. The guard still refuses a material delete with no drop record (checked by the tests); the
-- restated functions keep their owners, grants, definer flags and paths; the owner may read what the helpers read.
DO $private_copy_after_a_review_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_runner text[] := ARRAY['held_copy.settle_copy_pages(integer)'];
  v_api text[] := ARRAY['held_copy.claim_notices(integer)', 'held_copy.read_notice(uuid,uuid)', 'held_copy.complete_notice(uuid,uuid,text)'];
  v_helpers text[] := ARRAY['held_copy.hidden_digs(uuid)', 'held_copy.hidden_rows(uuid)', 'held_copy.hidden_answers(uuid)', 'held_copy.closed_copy_keep_days()',
    'held_copy.review_facts(uuid,text)', 'held_copy.material_stale(uuid,uuid,integer,timestamptz)', 'held_copy.page_owed(uuid)', 'held_copy.notice_locale(uuid)',
    'held_copy.page_closed_at(uuid)', 'held_copy.copy_delete_on(timestamptz)', 'held_copy.settled_revision(uuid)',
    'held_copy.page_material_stale(uuid,timestamptz)', 'held_copy.notice_verdict(uuid)', 'held_copy.fill_page_base()', 'held_copy.hidden_set(uuid)',
    'held_copy.page_owners(uuid)', 'held_copy.copy_delete_day(timestamptz)', 'held_copy.copy_due_at(timestamptz)', 'held_copy.person_page_facts(uuid,uuid)'];
  v_restated text[] := ARRAY['held_copy.line_front(uuid,uuid,text,timestamptz)', 'held_copy.line_json(uuid)', 'held_copy.answers_json(uuid)',
    'held_copy.digs_json(uuid)', 'held_copy.dig_material_reviewed(uuid)'];
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 21
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 88
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r' AND c.relowner <> v_owner)
    OR NOT has_table_privilege(v_owner, 'legal.acceptance', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.public_debate_update', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR pg_catalog.pg_get_functiondef('held_copy.guard_record()'::regprocedure) NOT LIKE '%material_drop%'
    OR held_copy.closed_copy_keep_days() <> 30
    -- The erasure side's three functions: definers, with the pinned search path.
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('erasure_held_copy')
      AND p.proname IN ('copy_erasure_runs', 'prepare_copy_erasure', 'prepare_closed_copy_erasures') AND p.prosecdef
      AND p.proconfig::text LIKE '%search_path=pg_catalog%') <> 3
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t WHERE t.tgname = 'fill_page_base' AND NOT t.tgisinternal
      AND t.tgrelid IN ('held_copy.line_update'::regclass, 'held_copy.answer'::regclass)
      AND t.tgfoid = 'held_copy.fill_page_base()'::regprocedure) <> 2
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.synthesis_check_erasure_binding'::regclass
      AND k.conname = 'synthesis_check_erasure_binding_reason_check' AND k.convalidated)
    OR pg_catalog.pg_get_functiondef('serve.run_removed_by_synthesis_check(uuid)'::regprocedure) NOT LIKE '%reason=''SYNTHESIS_CHECK''%'
    OR NOT has_function_privilege('debateai_erasure_runtime', 'erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('debateai_erasure_runtime', 'erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_replay',
        'debateai_rls_all_accounts', 'debateai_data_export_worker', 'debateai_erasure_runtime']) AS role(name)
      WHERE has_function_privilege(role.name, 'erasure_held_copy.copy_erasure_runs(uuid,uuid)', 'EXECUTE')
        OR (role.name <> 'debateai_erasure_runtime' AND has_function_privilege(role.name, 'erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)', 'EXECUTE'))) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_runner || v_api || v_helpers || v_restated LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner AND procedure.prosecdef
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_staff_security_owner', 'debateai_data_export_worker'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
      END IF;
    END LOOP;
    IF has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner || v_api)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY ARRAY['held_copy.material_drop', 'held_copy.page_seen', 'held_copy.notice', 'held_copy.site_deletion',
      'held_copy.page_attempt'] LOOP
    IF (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_signature))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      -- The notices and the sweep's last look are updated in place; every other new table is insert-only.
      OR (v_signature NOT IN ('held_copy.notice', 'held_copy.page_attempt') AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_signature)
        AND t.tgname = 'guard_record' AND t.tgfoid = 'held_copy.guard_record()'::regprocedure AND NOT t.tgisinternal AND t.tgenabled = 'O')) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF has_table_privilege(v_role, v_signature, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_AFTER_A_REVIEW_0269_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END $private_copy_after_a_review_contract$;
