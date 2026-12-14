-- 0271 · A private copy's loose ends after the site's deletion: what it kept goes twelve months later, a leftover it cannot take no
-- longer keeps the whole copy, and a person told of a closure is not told again after her own Delete (migrations/lineage/README.md
-- "A private copy's loose ends (0271)").
--
-- Plain words. Since 0269 the site deletes what a person keeps on a public debate closed for good, 30 days after she was told. This step
-- makes what is kept afterwards match the Privacy Policy, and closes three gaps.
--   - After a site deletion, the deletion record (held_copy.site_deletion), her notices for that page and the mark that she was told go
--     twelve months after the deletion, all by one helper (held_copy.site_record_expired), in the runner's sweep (which runs while the API's
--     switch is off too) and in the site's deletion. A closed notice is queued only for someone with something there the deletion can
--     take, so nobody is told of a deletion that cannot come; the note of a run left behind stays while that run is kept there.
--   - A run the site's deletion cannot take (not marked a dig, changed hands, or gone public) no longer keeps the rest: what can be taken is
--     deleted, the record written and her notice marked done; the leftover stays where it is, noted in held_copy.left_behind, and its code
--     says how many and why. It brings the notice back no more and gets no new mail.
--   - When her notices go with her own Delete, or the site finds nothing of hers left, a mark that she was told of the closure stays
--     (held_copy.closure_told: who, which page, which closure, when told; no mail and no text), so a run of hers that turns up there later
--     becomes a closed notice that is not mailed (dropped_reason TOLD_BEFORE), counted from when she was told: taken at once.
--
--   held_copy.closure_told                         the mark that a person was told of a closure, after her notices were deleted.
--   held_copy.left_behind                          the runs a site deletion could not take, and why.
--   held_copy.notice_dropped_reason_check          0269's CHECK on held_copy.notice, with one more reason: TOLD_BEFORE.
--   held_copy.site_record_expired(timestamptz)     whether a moment is twelve months past (UTC): the one place that number lives.
--   held_copy.owner_has_takeable(uuid,uuid)        whether a person has on a page something the site's deletion could take.
--   held_copy.keep_closure_told()                  a trigger on 0269's held_copy.notice: the mark stays when her closed notice of a closure in
--                                                  force is deleted (with her copy, or by the site finding nothing of hers left).
--   held_copy.page_owed(uuid)                      0269's, word for word, but a person already told counts as told, and is owed a pass only for
--                                                  something the site could take.
--   held_copy.settle_copy_pages(integer)           0269's, word for word, with the twelve months' purge, the mark turned into an unmailed notice,
--                                                  and nobody marked told again.
--   held_copy.mark_deleted(uuid)                   0269's, word for word, keeping the mark of a closure still in force before her notices go.
--   erasure_held_copy.prepare_closed_copy_erasures 0269's, word for word, with the twelve months' purge, a mark on GONE, and a leftover noted
--   (integer,timestamptz,uuid)                     instead of keeping the whole copy.
-- Codes, ids and times only: no question, answer, path or page text is read or written in the clear here.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates 0269's page_owed, settle_copy_pages and prepare_closed_copy_erasures and 0265's (and 0269's) mark_deleted in
--                   place, and replaces a CHECK of 0269's held_copy.notice; their steps' postconditions digest them whole, so 0256, 0265 and
--                   0269 are declared as amended (amendsPostconditionsOf), and a release that does not know this step refuses the database
--                   (AMENDMENT_BINDING_DRIFT) and never runs beside it. The private copy is switched off (PRIVATE_COPY_OFFERED) in the
--                   release before, and every row it could write still meets the rules.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0256: no login has any right on the new tables or helpers.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, DROP/ADD CONSTRAINT, CREATE OR REPLACE FUNCTION,
-- core.install_truncate_guard (idempotent, 0056).

-- 1. The new tables --------------------------------------------------------------------------------------------------------------
-- A person was told of a closure (told_at: when her closed notice was queued) and her notices of it were deleted since (marked_at): by
-- her own Delete, or by the site finding nothing of hers left; delivered: whether that notice had reached her. Gone twelve months after
-- it was marked, or with the account.
CREATE TABLE IF NOT EXISTS held_copy.closure_told (
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL,
  happened_at timestamptz NOT NULL,
  told_at timestamptz NOT NULL,
  delivered boolean NOT NULL DEFAULT false,
  marked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT closure_told_once PRIMARY KEY (owner_ref, publication_ref, happened_at)
);
SELECT core.install_truncate_guard('held_copy.closure_told');

-- A run of hers a site deletion could not take, left where it is: why (NOT_A_DIG, OWNER_CHANGED, PUBLIC). Kept while that run is kept
-- there (so she is not told of a deletion that cannot come), then gone; gone with the account.
CREATE TABLE IF NOT EXISTS held_copy.left_behind (
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL,
  run_id uuid NOT NULL,
  reason text NOT NULL CONSTRAINT left_behind_reason_check CHECK (reason IN ('NOT_A_DIG','OWNER_CHANGED','PUBLIC')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT left_behind_once PRIMARY KEY (owner_ref, publication_ref, run_id)
);
SELECT core.install_truncate_guard('held_copy.left_behind');

-- 0269's reasons a notice was not sent, and TOLD_BEFORE: a closed notice made from the mark of a closure she was told of already.
ALTER TABLE held_copy.notice DROP CONSTRAINT IF EXISTS notice_dropped_reason_check;
ALTER TABLE held_copy.notice ADD CONSTRAINT notice_dropped_reason_check CHECK (dropped_reason IN ('ACCOUNT_GONE','COPY_GONE','OVERTAKEN',
  'CLOSED_NOT_TOLD','ADDRESS_REFUSED','MAIL_FAILED','TOLD_BEFORE'));

-- 2. Helpers --------------------------------------------------------------------------------------------------------------------
-- Whether p_at is twelve months or more before now, counted in UTC: what the site kept after deleting a closed copy is kept no longer
-- (the Privacy Policy's row). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.site_record_expired(p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_at <= ((pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months') AT TIME ZONE 'UTC'
$$;

-- Whether the person has on the page something the site's deletion could take: a live copy, or a stray or a reserved run that was made,
-- neither of them noted as left behind. A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.owner_has_takeable(p_owner_ref uuid, p_publication_ref uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
      AND copy.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = p_publication_ref
      AND NOT EXISTS (SELECT 1 FROM held_copy.left_behind AS kept WHERE kept.owner_ref = p_owner_ref AND kept.publication_ref = p_publication_ref
        AND kept.run_id = stray.run_id))
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref AND waiting.publication_ref = p_publication_ref
      AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = waiting.run_id)
      AND NOT EXISTS (SELECT 1 FROM held_copy.left_behind AS kept WHERE kept.owner_ref = p_owner_ref AND kept.publication_ref = p_publication_ref
        AND kept.run_id = waiting.run_id))
$$;

-- A person's closed notice of a closure still in force deleted with her copy (her own Delete takes the copy row, and its notices with it)
-- or by the site finding nothing of hers left: the mark that she was told stays. Not for a notice already marked done (its twelve months
-- are over), nor when her account goes (the account's rows are gone by then). A helper no login runs.
CREATE OR REPLACE FUNCTION held_copy.keep_closure_told() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.kind = 'COPY_CLOSED' AND OLD.ended_at IS NULL AND OLD.site_deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM identity."user" AS account WHERE account.owner_ref = OLD.owner_ref)
      AND held_copy.page_closed_at(OLD.publication_ref) IS NOT DISTINCT FROM OLD.happened_at THEN
    INSERT INTO held_copy.closure_told (owner_ref, publication_ref, happened_at, told_at, delivered)
    VALUES (OLD.owner_ref, OLD.publication_ref, OLD.happened_at, OLD.created_at, OLD.delivered_at IS NOT NULL) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS keep_closure_told ON held_copy.notice;
CREATE TRIGGER keep_closure_told BEFORE DELETE ON held_copy.notice FOR EACH ROW EXECUTE FUNCTION held_copy.keep_closure_told();

-- 3. The restated functions -------------------------------------------------------------------------------------------------------
-- 0269's page_owed, word for word, but a person already told of the closure is owed a pass only for something the site could take.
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
      -- Closed, and someone with something there the site could take not yet told of this closure (a stray joined after it, or a first
      -- switch-on): nobody is told of a deletion that could not come; or told
      -- already (a notice of it, kept or marked done, or the mark left when her notices were deleted) and holding something the site
      -- could take again with no notice still to act on it.
      OR (page.state = 'TAKEN_DOWN' AND EXISTS (SELECT 1 FROM held_copy.page_owners(p_publication_ref) AS owner
        WHERE CASE WHEN EXISTS (SELECT 1 FROM held_copy.notice AS told WHERE told.owner_ref = owner.owner_ref AND told.publication_ref = p_publication_ref AND told.kind = 'COPY_CLOSED' AND told.happened_at = held_copy.page_closed_at(p_publication_ref)) OR EXISTS (SELECT 1 FROM held_copy.closure_told AS mark WHERE mark.owner_ref = owner.owner_ref AND mark.publication_ref = p_publication_ref AND mark.happened_at = held_copy.page_closed_at(p_publication_ref))
          THEN held_copy.owner_has_takeable(owner.owner_ref, p_publication_ref)
            AND NOT EXISTS (SELECT 1 FROM held_copy.notice AS told WHERE told.owner_ref = owner.owner_ref AND told.publication_ref = p_publication_ref AND told.kind = 'COPY_CLOSED' AND told.happened_at = held_copy.page_closed_at(p_publication_ref) AND told.site_deleted_at IS NULL)
          ELSE held_copy.owner_has_takeable(owner.owner_ref, p_publication_ref) END))
  END
  FROM (SELECT held_copy.page_state(p_publication_ref) AS state) AS page
  LEFT JOIN LATERAL (SELECT newest.seen_id, newest.text_revision, newest.closed, newest.closed_since, newest.seen_at FROM held_copy.page_seen AS newest
    WHERE newest.publication_ref = p_publication_ref ORDER BY newest.seen_at DESC, newest.seen_id LIMIT 1) AS seen ON true
$$;

-- 0269's mark_deleted, word for word, keeping the mark of a closure still in force before her notices go.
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
  -- Her notices go with the copy; what stays is only the mark that she was told of a closure still in force (no mail, no text), so what
  -- turns up of hers on that page later is taken with no new mail and no new 30 days.
  INSERT INTO held_copy.closure_told (owner_ref, publication_ref, happened_at, told_at, delivered)
  SELECT told.owner_ref, told.publication_ref, told.happened_at, told.created_at, told.delivered_at IS NOT NULL FROM held_copy.notice AS told
  WHERE told.copy_id = p_copy_id AND told.kind = 'COPY_CLOSED' AND told.ended_at IS NULL
  ON CONFLICT DO NOTHING;
  DELETE FROM held_copy.notice WHERE copy_id = p_copy_id;
  DELETE FROM held_copy.finished WHERE copy_id = p_copy_id;
  PERFORM identity.open_forget_scope('dig_picks');
  DELETE FROM identity.dig_pick_set AS picked WHERE picked.run_id IN (SELECT dig.dig_run_id FROM held_copy.dig AS dig WHERE dig.copy_id = p_copy_id);
  PERFORM identity.close_forget_scope('dig_picks');
END;
$$;

-- 0269's settle_copy_pages, word for word, with the twelve months' purge, the mark turned into a closed notice that is not mailed, and
-- nobody with a mark told again.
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
  -- What the site kept after deleting a closed copy goes twelve months after the deletion (held_copy.site_record_expired): the deletion
  -- record, her notices of the page, the mark that she was told, the runs left behind.
  DELETE FROM held_copy.site_deletion AS kept WHERE held_copy.site_record_expired(kept.deleted_at);
  DELETE FROM held_copy.notice AS told WHERE told.site_deleted_at IS NOT NULL AND held_copy.site_record_expired(told.site_deleted_at);
  DELETE FROM held_copy.closure_told AS mark WHERE held_copy.site_record_expired(mark.marked_at);
  -- The note of a run left behind stays while that run is still kept there (it is what keeps her from being told and counted again).
  DELETE FROM held_copy.left_behind AS kept WHERE NOT EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = kept.run_id
      AND stray.owner_ref = kept.owner_ref AND stray.publication_ref = kept.publication_ref)
    AND NOT EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.run_id = kept.run_id AND waiting.owner_ref = kept.owner_ref
      AND waiting.publication_ref = kept.publication_ref);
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
        AND held_copy.owner_has_takeable(told.owner_ref, v_page);
      -- The same after her notices were deleted (her own Delete, or nothing left at the site's last look): the mark of this closure becomes
      -- a closed notice that is not mailed (TOLD_BEFORE) and counts from when she was told, so the site takes it at once.
      -- It counts as delivered exactly when her original closed notice was, so an open-again mail follows the same rule as everywhere.
      INSERT INTO held_copy.notice (owner_ref, copy_id, publication_ref, seen_id, kind, delete_on, mail_locale, happened_at, created_at, delivered_at,
        failed_at, dropped_reason)
      SELECT mark.owner_ref, owner.copy_id, v_page,
        (SELECT seen.seen_id FROM held_copy.page_seen AS seen WHERE seen.publication_ref = v_page ORDER BY seen.seen_at DESC, seen.seen_id LIMIT 1),
        'COPY_CLOSED', held_copy.copy_delete_day(mark.told_at), held_copy.notice_locale(mark.owner_ref), v_since, mark.told_at,
        CASE WHEN mark.delivered THEN pg_catalog.clock_timestamp() END, CASE WHEN NOT mark.delivered THEN pg_catalog.clock_timestamp() END,
        CASE WHEN NOT mark.delivered THEN 'TOLD_BEFORE' END
      FROM held_copy.closure_told AS mark JOIN held_copy.page_owners(v_page) AS owner ON owner.owner_ref = mark.owner_ref
      WHERE mark.publication_ref = v_page AND mark.happened_at = v_since AND held_copy.owner_has_takeable(mark.owner_ref, v_page)
      ON CONFLICT DO NOTHING;
      DELETE FROM held_copy.closure_told AS mark WHERE mark.publication_ref = v_page AND mark.happened_at = v_since
        AND EXISTS (SELECT 1 FROM held_copy.notice AS told WHERE told.owner_ref = mark.owner_ref AND told.publication_ref = v_page
          AND told.kind = 'COPY_CLOSED' AND told.happened_at = v_since);
      -- Closed: each person with something on the page is told once per closure (held_copy.notice_closed_once), however many passes see
      -- it; one who was not yet told (a stray joined after the closure, or a first switch-on) is told now. The moment it is queued is the
      -- moment she was told, and her deletion day counts from it.
      v_now := pg_catalog.clock_timestamp();
      INSERT INTO held_copy.notice (owner_ref, copy_id, publication_ref, seen_id, kind, delete_on, mail_locale, happened_at, created_at)
      SELECT owner.owner_ref, owner.copy_id, v_page,
        (SELECT seen.seen_id FROM held_copy.page_seen AS seen WHERE seen.publication_ref = v_page ORDER BY seen.seen_at DESC, seen.seen_id LIMIT 1),
        'COPY_CLOSED', held_copy.copy_delete_day(v_now), held_copy.notice_locale(owner.owner_ref), v_since, v_now
      FROM held_copy.page_owners(v_page) AS owner
      WHERE NOT EXISTS (SELECT 1 FROM held_copy.closure_told AS mark WHERE mark.owner_ref = owner.owner_ref AND mark.publication_ref = v_page
        AND mark.happened_at = v_since)
        -- Only someone with something there the site's deletion could take: never a mail about leftovers alone.
        AND held_copy.owner_has_takeable(owner.owner_ref, v_page)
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

-- 0269's prepare_closed_copy_erasures, word for word, with the twelve months' purge, a mark on GONE, and a leftover noted instead of
-- keeping the whole copy.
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
    -- What the site kept after deleting a closed copy goes twelve months after the deletion (held_copy.site_record_expired): the deletion
    -- record, her notices of the page, the mark that she was told, the runs left behind.
    DELETE FROM held_copy.site_deletion AS kept WHERE held_copy.site_record_expired(kept.deleted_at);
    DELETE FROM held_copy.notice AS told WHERE told.site_deleted_at IS NOT NULL AND held_copy.site_record_expired(told.site_deleted_at);
    DELETE FROM held_copy.closure_told AS mark WHERE held_copy.site_record_expired(mark.marked_at);
    -- The note of a run left behind stays while that run is still kept there (it is what keeps her from being told and counted again).
    DELETE FROM held_copy.left_behind AS kept WHERE NOT EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = kept.run_id
        AND stray.owner_ref = kept.owner_ref AND stray.publication_ref = kept.publication_ref)
      AND NOT EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.run_id = kept.run_id AND waiting.owner_ref = kept.owner_ref
        AND waiting.publication_ref = kept.publication_ref);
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
      ELSIF NOT held_copy.owner_has_takeable(v_notice.owner_ref, v_notice.publication_ref) THEN
        -- Nothing of hers the site can take is left on the page (deleted meanwhile): the notices that were about it go, and a mark that she
        -- was told of this closure stays, so what turns up later is taken with no new mail and no new 30 days.
        INSERT INTO held_copy.closure_told (owner_ref, publication_ref, happened_at, told_at, delivered)
        VALUES (v_notice.owner_ref, v_notice.publication_ref, v_notice.happened_at, v_notice.created_at, v_notice.delivered_at IS NOT NULL)
        ON CONFLICT DO NOTHING;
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
          -- What the run set cannot take (a run not marked a dig, one whose first or last owner is not her, or one that went public) stays
          -- where it is, noted before her reservations go, so it neither brings a notice back nor is looked for again.
          INSERT INTO held_copy.left_behind (owner_ref, publication_ref, run_id, reason)
          SELECT v_notice.owner_ref, v_notice.publication_ref, kept.run_id,
            CASE WHEN NOT EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id = kept.run_id) THEN 'NOT_A_DIG'
              WHEN v_notice.owner_ref IS DISTINCT FROM (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = kept.run_id
                  ORDER BY event.at_seq DESC LIMIT 1)
                OR v_notice.owner_ref IS DISTINCT FROM (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = kept.run_id
                  ORDER BY event.at_seq ASC LIMIT 1) THEN 'OWNER_CHANGED'
              ELSE 'PUBLIC' END
          FROM (SELECT dig.dig_run_id AS run_id FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
              WHERE copy.owner_ref = v_notice.owner_ref AND copy.publication_ref = v_notice.publication_ref AND dig.owner_ref = v_notice.owner_ref
              UNION SELECT stray.run_id FROM held_copy.stray AS stray WHERE stray.owner_ref = v_notice.owner_ref AND stray.publication_ref = v_notice.publication_ref
              UNION SELECT waiting.run_id FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = v_notice.owner_ref
                AND waiting.publication_ref = v_notice.publication_ref) AS kept
          WHERE EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = kept.run_id)
          ON CONFLICT DO NOTHING;
          DELETE FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = v_notice.owner_ref AND waiting.publication_ref = v_notice.publication_ref
            AND (EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = waiting.run_id) OR waiting.reserved_at < pg_catalog.clock_timestamp() - interval '7 days');
          IF v_copy_id IS NOT NULL AND EXISTS (SELECT 1 FROM held_copy.copy AS live WHERE live.copy_id = v_copy_id AND live.deleted_at IS NULL) THEN
            PERFORM held_copy.mark_deleted(v_copy_id);
          END IF;
          DELETE FROM held_copy.notice AS told WHERE told.owner_ref = v_notice.owner_ref AND told.publication_ref = v_notice.publication_ref
            AND told.notice_id <> v_notice.notice_id;
          IF EXISTS (SELECT 1 FROM held_copy.left_behind AS kept WHERE kept.owner_ref = v_notice.owner_ref AND kept.publication_ref = v_notice.publication_ref) THEN
            SELECT 'CLOSED_COPY_ERASURE_LEFT_BEHIND_' || pg_catalog.count(*) FILTER (WHERE kept.reason = 'NOT_A_DIG') || '_NOT_A_DIG_'
                || pg_catalog.count(*) FILTER (WHERE kept.reason = 'OWNER_CHANGED') || '_OWNER_CHANGED_'
                || pg_catalog.count(*) FILTER (WHERE kept.reason = 'PUBLIC') || '_PUBLIC'
            INTO v_code FROM held_copy.left_behind AS kept WHERE kept.owner_ref = v_notice.owner_ref AND kept.publication_ref = v_notice.publication_ref;
          END IF;
          -- A deletion that took nothing (only leftovers were there) writes no record: her notice is marked done, and that is all.
          IF v_copy_id IS NULL AND pg_catalog.cardinality(v_runs) = 0 THEN
            v_outcome := 'GONE';
          ELSE
            INSERT INTO held_copy.site_deletion (copy_id, owner_ref, publication_ref, closed_at, reason, run_count)
            VALUES (v_copy_id, v_notice.owner_ref, v_notice.publication_ref, v_notice.happened_at, 'SITE_CLOSED_FOR_GOOD', pg_catalog.cardinality(v_runs));
            v_outcome := 'PREPARED';
          END IF;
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

-- 4. One owner, then the grants -----------------------------------------------------------------------------------------------------
-- n1: reviewed gives only this step's two new tables and three new functions the owner of 0256's objects; the restated functions keep theirs
DO $private_copy_loose_ends_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.closure_told', 'held_copy.left_behind'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['held_copy.site_record_expired(timestamptz)', 'held_copy.owner_has_takeable(uuid,uuid)',
      'held_copy.keep_closure_told()'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_loose_ends_owner$;

REVOKE ALL ON held_copy.closure_told, held_copy.left_behind
  FROM PUBLIC, debateai_runtime, debateai_billing_runtime, debateai_authorization_runtime, debateai_erasure_runtime, debateai_replay,
    debateai_data_export_worker, debateai_rls_all_accounts, debateai_staff_security_owner;
REVOKE ALL ON FUNCTION held_copy.site_record_expired(timestamptz), held_copy.owner_has_takeable(uuid,uuid), held_copy.keep_closure_told() FROM PUBLIC;

-- 5. What this step promises, checked when it applies -------------------------------------------------------------------------------
DO $private_copy_loose_ends_contract$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 23
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 91
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r' AND pg_catalog.pg_get_userbyid(c.relowner) <> v_owner)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid IN ('held_copy.site_record_expired(timestamptz)'::regprocedure,
        'held_copy.owner_has_takeable(uuid,uuid)'::regprocedure) AND (p.proowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner)
        OR NOT p.prosecdef OR p.proconfig::text NOT LIKE '%search_path=pg_catalog%'))
    OR pg_catalog.pg_get_functiondef('held_copy.mark_deleted(uuid)'::regprocedure) NOT LIKE '%closure_told%'
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'held_copy.notice'::regclass AND t.tgname = 'keep_closure_told'
      AND t.tgfoid = 'held_copy.keep_closure_told()'::regprocedure AND NOT t.tgisinternal)
    OR pg_catalog.pg_get_functiondef('held_copy.settle_copy_pages(integer)'::regprocedure) NOT LIKE '%site_record_expired%'
    OR pg_catalog.pg_get_functiondef('erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)'::regprocedure) NOT LIKE '%left_behind%'
    OR pg_catalog.pg_get_constraintdef((SELECT k.oid FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'held_copy.notice'::regclass
        AND k.conname = 'notice_dropped_reason_check')) NOT LIKE '%TOLD_BEFORE%'
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_replay',
        'debateai_rls_all_accounts', 'debateai_data_export_worker', 'debateai_erasure_runtime', 'debateai_staff_security_owner']) AS role(name)
      WHERE has_table_privilege(role.name, 'held_copy.closure_told', 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege(role.name, 'held_copy.left_behind', 'SELECT,INSERT,UPDATE,DELETE')
        OR has_function_privilege(role.name, 'held_copy.site_record_expired(timestamptz)', 'EXECUTE')
        OR has_function_privilege(role.name, 'held_copy.owner_has_takeable(uuid,uuid)', 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_LOOSE_ENDS_0271_DRIFT';
  END IF;
END
$private_copy_loose_ends_contract$;
