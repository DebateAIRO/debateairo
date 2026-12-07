-- 0232 · The list of public debates kept in a table of its own (migrations/lineage/README.md "The list of public debates (0232)").
--
-- Plain words. The public list (GET /v1/public/debates) chose its debates with one statement that read the newest visibility
-- event of EVERY debate ever made, private ones too, kept the public ones not held by moderation, sorted them all and counted
-- them all, on every visit. So each visit cost more with every debate on the site. From this step the database keeps the list
-- itself, and a visit reads one page of it and one stored number:
--   serve.public_listing          one row per debate whose newest visibility event is PUBLISHED: its publication's id, the
--                                 debate's id and the sequence number of that event (the list's order). Identifiers only:
--                                 no question, pseudonym, verdict or any other text.
--   serve.public_listing_count    one row: how many rows serve.public_listing had at its last update.
--   serve.public_listing_change   +1 or -1 for each row added to or removed from serve.public_listing since then. Writers
--                                 only append here, so two writers never wait for one another on the number; the list's
--                                 read folds the changes into the count.
--   serve.read_public_listing     the page's publication ids in the list's order, and the total.
-- A database trigger after each visibility event keeps the table current, so every release that publishes, unpublishes, takes
-- down or erases a debate keeps it current, the release before this one included. Its function cannot fail the transaction it
-- runs in, whatever the rows hold (see it below).
-- Moderation's hold is not stored here: whether a publication is held is decided by 0150's review log, and a trigger on that
-- log would change what 0150's own check measures (it measures its tables' triggers). So the read asks
-- identity.public_review_held for each row it walks, as the old statement did, and counts the held ones from the review log.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          three new tables, two new functions and one trigger on core.run_visibility_event that only writes the new
--                   tables. The release before never reads the new tables; its publish, unpublish, takedown and erasure
--                   writes meet the trigger, which adds rows to tables of its own and raises nothing (reviewed below). No
--                   earlier table, column, function or grant changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER, and a fill that first empties the step's own tables.

-- 1. The tables ------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS serve.public_listing (
  publication_ref uuid PRIMARY KEY,
  run_id uuid NOT NULL UNIQUE,
  -- at_seq of the PUBLISHED event that listed it; the list is newest first.
  listed_seq bigint NOT NULL
);
-- The list's read: newest first, ties by publication id.
CREATE INDEX IF NOT EXISTS public_listing_page ON serve.public_listing (listed_seq DESC, publication_ref);

-- One row only: the primary key is a boolean that must be true.
CREATE TABLE IF NOT EXISTS serve.public_listing_count (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  listed bigint NOT NULL
);

-- No constraint a trigger could break: the trigger writes only +1 or -1, and the identity column fills itself.
CREATE TABLE IF NOT EXISTS serve.public_listing_change (
  change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  delta smallint NOT NULL
);
SELECT core.install_truncate_guard('serve.public_listing');
SELECT core.install_truncate_guard('serve.public_listing_count');
SELECT core.install_truncate_guard('serve.public_listing_change');

-- 2. The trigger's function ------------------------------------------------------------------------------------------------------
-- After a visibility event: the debate's row follows the debate's newest event (by at_seq, which is unique; index
-- run_visibility_event_latest). Every writer of visibility events locks the debate's core.run row first, so two of them for one
-- debate never run side by side. Why nothing here can raise:
--   the DELETE        run_id is unique, so RETURNING ... INTO gets at most one row;
--   the SELECT        INTO without STRICT; the new event is visible here, so a row is found, and none found would delete only;
--   the INSERT        every column has a value (NEW.run_id and the event's publication_ref and at_seq are NOT NULL there),
--                     and any key conflict does nothing instead of raising (the row of the same debate was just deleted, so
--                     only a publication id already listed for another debate could conflict);
--   the change row    +1 or -1, written only when the number of rows really changed.
CREATE OR REPLACE FUNCTION serve.public_listing_follow_visibility() RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_removed uuid;
  v_added uuid;
  v_ref uuid;
  v_state text;
  v_seq bigint;
BEGIN
  DELETE FROM serve.public_listing AS listing WHERE listing.run_id = NEW.run_id RETURNING listing.publication_ref INTO v_removed;
  SELECT event.publication_ref, event.state, event.at_seq INTO v_ref, v_state, v_seq
  FROM core.run_visibility_event AS event
  WHERE event.run_id = NEW.run_id
  ORDER BY event.at_seq DESC
  LIMIT 1;
  IF v_state = 'PUBLISHED' THEN
    INSERT INTO serve.public_listing AS listing (publication_ref, run_id, listed_seq)
    VALUES (v_ref, NEW.run_id, v_seq)
    ON CONFLICT DO NOTHING
    RETURNING listing.publication_ref INTO v_added;
  END IF;
  IF v_removed IS NULL AND v_added IS NOT NULL THEN
    INSERT INTO serve.public_listing_change (delta) VALUES (1);
  ELSIF v_removed IS NOT NULL AND v_added IS NULL THEN
    INSERT INTO serve.public_listing_change (delta) VALUES (-1);
  END IF;
  RETURN NULL;
END;
$$;

-- 3. The read --------------------------------------------------------------------------------------------------------------------
-- One page of the list, newest first (ties by publication id), each row carrying the total; one row with no id when the page
-- is empty, so the total always comes back. The same rows, order and total as the statement it replaces:
--   the page    walks public_listing_page newest first and skips a publication while identity.public_review_held says it is
--               held, so LIMIT and OFFSET count only the listed debates not held. Each row walked costs one call of that
--               function: one search of 0150's key (publication_ref, revision) from the newest revision down.
--   the total   the stored count plus the changes not folded in yet, minus the listed publications held now. The held ones
--               are counted from the review log's side: only publications that ever had a HIDE or REPUBLISH are asked, so
--               that part grows with the number of moderated publications, never with the number of debates.
-- Before reading, it folds the changes written since the last read into the count, unless another read is folding them right
-- now (SKIP LOCKED: a read never waits for another). Either way the count it returns is the stored number plus the changes it
-- sees, both read in one statement.
CREATE OR REPLACE FUNCTION serve.read_public_listing(p_limit integer, p_offset integer)
RETURNS TABLE(publication_ref uuid, total bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
#variable_conflict use_column
BEGIN
  PERFORM 1 FROM serve.public_listing_count AS counter FOR UPDATE SKIP LOCKED;
  IF FOUND AND EXISTS (SELECT 1 FROM serve.public_listing_change) THEN
    WITH folded AS (DELETE FROM serve.public_listing_change AS change RETURNING change.delta)
    UPDATE serve.public_listing_count AS counter
    SET listed = counter.listed + COALESCE((SELECT sum(folded.delta) FROM folded), 0);
  END IF;
  RETURN QUERY
  WITH page AS (
    SELECT listing.publication_ref, listing.listed_seq FROM serve.public_listing AS listing
    WHERE NOT identity.public_review_held(listing.publication_ref)
    ORDER BY listing.listed_seq DESC, listing.publication_ref
    LIMIT p_limit OFFSET p_offset
  ), held AS (
    SELECT count(*) AS n FROM serve.public_listing AS listing
    WHERE listing.publication_ref IN (
        SELECT event.publication_ref FROM identity.public_review_event AS event WHERE event.action IN ('HIDE','REPUBLISH'))
      AND identity.public_review_held(listing.publication_ref)
  )
  SELECT page.publication_ref,
    (COALESCE((SELECT counter.listed FROM serve.public_listing_count AS counter), 0)
      + COALESCE((SELECT sum(change.delta) FROM serve.public_listing_change AS change), 0)
      - (SELECT held.n FROM held))::bigint
  FROM (SELECT 1) AS one
  LEFT JOIN page ON true
  ORDER BY page.listed_seq DESC NULLS LAST, page.publication_ref;
END;
$$;

-- 4. One owner, then the grants --------------------------------------------------------------------------------------------------
-- The owner of core.run_is_published, which reads core.run_visibility_event as these functions do (it keeps that table's
-- owner) and may ask identity.public_review_held (0150 granted it). The step refuses to apply where that owner could not read
-- the events, the review log or ask the hold.
-- n1: reviewed gives only the three new tables and two new functions the owner of core.run_is_published and checks what that owner may read and run; touches no earlier object
DO $public_listing_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'core.run_is_published(uuid,uuid)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['serve.public_listing','serve.public_listing_count','serve.public_listing_change'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['serve.public_listing_follow_visibility()','serve.read_public_listing(integer,integer)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner, 'core.run_visibility_event', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_review_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_held(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_LISTING_OWNER_UNABLE';
  END IF;
END
$public_listing_owner$;

-- No role reads or writes the tables directly; the list is read only through serve.read_public_listing.
REVOKE ALL ON serve.public_listing, serve.public_listing_count, serve.public_listing_change
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION serve.public_listing_follow_visibility(), serve.read_public_listing(integer,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;

-- 5. The trigger -----------------------------------------------------------------------------------------------------------------
-- Creating the trigger locks its table against writes until this step commits, so the fill below misses no event.
-- n1: reviewed a new trigger on core.run_visibility_event that writes only this step's tables and raises nothing (see its function), so every publish, unpublish, takedown and erasure of the release before still passes
DROP TRIGGER IF EXISTS public_listing_follow ON core.run_visibility_event;
CREATE TRIGGER public_listing_follow AFTER INSERT ON core.run_visibility_event
FOR EACH ROW EXECUTE FUNCTION serve.public_listing_follow_visibility();

-- 6. The fill --------------------------------------------------------------------------------------------------------------------
-- Every debate whose newest visibility event is PUBLISHED, by the statement the list used until now, then the count from it.
DELETE FROM serve.public_listing_change;
DELETE FROM serve.public_listing;
INSERT INTO serve.public_listing (publication_ref, run_id, listed_seq)
SELECT latest.publication_ref, latest.run_id, latest.at_seq
FROM (
  SELECT DISTINCT ON (event.run_id) event.run_id, event.publication_ref, event.state, event.at_seq
  FROM core.run_visibility_event AS event
  ORDER BY event.run_id, event.at_seq DESC
) AS latest
WHERE latest.state = 'PUBLISHED'
ON CONFLICT DO NOTHING;
INSERT INTO serve.public_listing_count (only_row, listed)
SELECT true, count(*) FROM serve.public_listing
ON CONFLICT (only_row) DO UPDATE SET listed = EXCLUDED.listed;

-- The public list's read (site X10), on the API's system login, as 0194 gave the marker the list's upvote counts.
GRANT EXECUTE ON FUNCTION serve.read_public_listing(integer,integer) TO debateai_rls_all_accounts;
