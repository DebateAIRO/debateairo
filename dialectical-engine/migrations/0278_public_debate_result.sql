-- 0278 · The end game on a public page (migrations/lineage/README.md "The result on a public page (0278)"; design 2026-12-22).
--
-- Plain words. When the person asked for a thing (a recipe, a plan, a letter), the debate's answer is that thing (0277's parts), and a
-- published debate shows it on its public page too. The page's own copies (serve.publication_snapshot, 0137's identity.public_debate_update)
-- cannot hold its structure: the release before reads the first strictly, and one member it does not know would make it skip the whole
-- page. So the structure is kept beside the copies, in rows of its own, each sealed under the publication's own key as a report's copy is
-- (0147's identity.public_debate_report), written once, never changed, readable only while the debate is public. A row is a PIECE:
--   'first'     the end game of the page's first copy, with what its paths settled and the page's own notebook;
--   an update   the end game of a later main answer the page shows, named by that version's id;
--   'advice'    whether the debate's answer carries the advice line. It outlives the others.
-- When the debate stops being public its key is destroyed by the publication's key cleanup, as for every other copy of the page; the rows
-- stay unreadable, never shown. Decision 36 reaches them too: once 0151's six-month purge has taken a copy (its receipt), the piece beside
-- that copy is never shown again, and the API's purge sweep deletes it right after, in the same pass or, if that fails, the next: 'first'
-- by the SNAPSHOT's receipt, an update's piece by that UPDATE's. 'advice' holds no text and is never taken. A row goes under the table's own
-- guard, which lets it go only once its receipt is there: no guard is ever switched off (0065's law: no definer path switches one).
--   §1 identity.public_debate_result: the pieces of each publication; its guards (UPDATE and TRUNCATE always refused; DELETE refused unless
--      the copy the piece stands beside was purged).
--   §2 identity.record_public_debate_result ('first' and 'advice'), identity.record_public_debate_result_update (an update's piece) and
--      identity.read_public_debate_result. Only the API calls them; no role reads the table.
--   §2b identity.purge_public_debate_results: decision 36's sweep deletes the piece beside every purged copy.
--      The first writer asks 0206's two questions of whoever calls it (0171's identity.request_owner_matches, then 0131's
--      identity.page_memory_run_owned): only the debate's owner, in their own request, or a login holding 0130's cross-account marker
--      (the API's sweeps that publish a Free debate and a Publish that waited for its checks) writes a debate's pieces; any other caller
--      reads NOT_FOUND, so no one can put a row in the place of another person's. The second asks for no owner, who may be gone: it is the
--      marker's alone, and asks that the version is one the page may show.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and five new functions; the release before reads and writes none of them, and no
--                   earlier object is changed (0147's copy, 0137's core.run_of_publication, 0039's core.run_is_published, 0150's
--                   identity.public_review_row_closed and identity.public_review_row_off, 0171's identity.request_owner_matches, 0131's
--                   identity.page_memory_run_owned, 0056's truncate guard and 0000's core.reject_mutation are called, not redefined; the
--                   tables of 0137, 0138, 0147, 0149 and 0151 are read, not changed).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- THE RULE 0063 WROTE DOWN, obeyed here: never CREATE OR REPLACE a function another migration defines. Replay-safe in the repository's form,
-- as 0147.

-- 1. The pieces beside the page's copies ---------------------------------------------------------------------------------------------
-- 0147's content check of identity.public_debate_report, word for word, its 2 MiB bound included (a piece holds an end game, the settled
-- lines and a notebook in one value), and one thing more: the whole check is COALESCEd to false. A CHECK passes when its expression is NULL,
-- and 0147's is NULL for an object that lacks the envelope's members (->> of a missing key is NULL), so there an object with none of them
-- passes; here it is refused. `piece` is a fixed word or an id, never a person's text.
CREATE TABLE IF NOT EXISTS identity.public_debate_result (
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  piece text NOT NULL CONSTRAINT public_debate_result_piece_check
    CHECK (piece IN ('first', 'advice') OR piece ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT public_debate_result_content_check CHECK (COALESCE(
    jsonb_typeof(content_ciphertext) = 'object'
    AND content_ciphertext->>'v' = '1'
    AND content_ciphertext->>'keyId' = 'publication-snapshot:' || publication_ref::text || ':v1'
    AND length(content_ciphertext->>'nonce') > 0
    AND length(content_ciphertext->>'ct') > 0
    AND length(content_ciphertext->>'tag') > 0
    AND octet_length(content_ciphertext::text) <= 2097152, false)),
  CONSTRAINT public_debate_result_pkey PRIMARY KEY (publication_ref, piece)
);
SELECT core.install_truncate_guard('identity.public_debate_result');

-- Append-only, as 0147's copy: nothing updates a row (0000's own guard, as on every append-only table). A row is deleted only once
-- decision 36 has purged the copy its piece stands beside (0151's receipt: the SNAPSHOT's for 'first', the UPDATE's for that update's
-- piece; no receipt ever names 'advice'), by this table's own guard below, so the purge (2b) deletes under it and nothing switches a guard
-- off. Every other DELETE, the superuser's and the table owner's included, is refused with 0000's SQLSTATE and words; no runtime role holds
-- DELETE at all (3), so the purge's definer is the only way in and the guard is a second lock. A guard of the trigger machinery's own: no
-- caller runs it, so PUBLIC loses it (3).
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_debate_result;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_debate_result
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

CREATE OR REPLACE FUNCTION identity.public_debate_result_delete_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE (purged.piece_kind = 'SNAPSHOT' AND OLD.piece = 'first' AND purged.piece_id = OLD.publication_ref)
    OR (purged.piece_kind = 'UPDATE' AND purged.piece_id::text = OLD.piece)) THEN
    RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS reject_unpurged_delete ON identity.public_debate_result;
CREATE TRIGGER reject_unpurged_delete BEFORE DELETE ON identity.public_debate_result
FOR EACH ROW EXECUTE FUNCTION identity.public_debate_result_delete_guard();

-- 2. The writers and the reader ------------------------------------------------------------------------------------------------------
-- The publication's 'first' and 'advice', in one call, once, right after it went public: RECORDED (one of them was written), ALREADY (both
-- were there, or the one given: the first stays) or NOT_FOUND (no such publication, it is not public now, its first copy was purged
-- (decision 36: its piece went with it and never comes back), or the caller is not its debate's owner p_owner_ref, as 0206's readers ask
-- it). p_content may be null: a debate whose first end game cannot be read still keeps its advice line; p_advice never. Each is an
-- envelope under the publication's key; the table's check refuses any other. Refusal 22023 PUBLIC_RESULT_INVALID before any read.
CREATE OR REPLACE FUNCTION identity.record_public_debate_result(p_publication_ref uuid, p_owner_ref uuid, p_content jsonb, p_advice jsonb) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_publication_ref IS NULL OR p_owner_ref IS NULL OR p_advice IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_RESULT_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref)
    OR NOT identity.page_memory_run_owned(p_owner_ref, core.run_of_publication(p_publication_ref)) THEN RETURN 'NOT_FOUND'; END IF;
  IF NOT COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)
    OR EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = p_publication_ref) THEN
    RETURN 'NOT_FOUND';
  END IF;
  INSERT INTO identity.public_debate_result (publication_ref, piece, content_ciphertext)
  SELECT p_publication_ref, given.piece, given.content FROM (VALUES ('first', p_content), ('advice', p_advice)) AS given(piece, content)
  WHERE given.content IS NOT NULL
  ON CONFLICT (publication_ref, piece) DO NOTHING;
  IF FOUND THEN RETURN 'RECORDED'; END IF;
  RETURN 'ALREADY';
END;
$$;

-- An update's piece, once, by the page's sweep BEFORE it puts that version on the page: RECORDED, ALREADY or NOT_FOUND. The version must be
-- one the page may show, asked as 0250's identity.read_public_page_owed asks it: a finished main answer (0138's, or 0147's when the first
-- debate's key is gone) that an ALLOWED contribution on this very page caused, not closed by a review, on a page that is public now, and
-- not purged. So a refused version, one of the owner's private digs, and one of another page read NOT_FOUND. No owner is asked for: the first
-- debate may be gone, so the marker alone runs it (3). Refusal 22023 PUBLIC_RESULT_INVALID before any read.
CREATE OR REPLACE FUNCTION identity.record_public_debate_result_update(p_publication_ref uuid, p_update_id uuid, p_content jsonb) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_publication_ref IS NULL OR p_update_id IS NULL OR p_content IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_RESULT_INVALID';
  END IF;
  IF NOT COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)
    OR EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'UPDATE' AND purged.piece_id = p_update_id)
    OR NOT EXISTS (
      SELECT 1 FROM (
        SELECT answer.trigger_run_id AS dig_run_id, answer.run_id AS root_run_id, answer.recorded_at FROM identity.main_answer_update AS answer
          WHERE answer.update_id = p_update_id AND answer.outcome <> 'FAILED'
        UNION ALL
        SELECT answer.run_id, answer.root_run_id, answer.recorded_at FROM identity.public_answer_update AS answer
          WHERE answer.update_id = p_update_id AND answer.outcome <> 'FAILED' AND answer.publication_ref = p_publication_ref
      ) AS version JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = version.dig_run_id
      WHERE contribution.outcome = 'ALLOWED' AND contribution.publication_ref = p_publication_ref AND contribution.root_run_id = version.root_run_id
        AND NOT identity.public_review_row_closed(version.dig_run_id, version.recorded_at)) THEN
    RETURN 'NOT_FOUND';
  END IF;
  INSERT INTO identity.public_debate_result (publication_ref, piece, content_ciphertext) VALUES (p_publication_ref, p_update_id::text, p_content)
  ON CONFLICT (publication_ref, piece) DO NOTHING;
  IF FOUND THEN RETURN 'RECORDED'; END IF;
  RETURN 'ALREADY';
END;
$$;

-- The pieces of the versions the page shows, while it is public: [{piece, recorded_at, content}], [] when it has none or is not public now.
-- 'first' until the first copy was purged (0151's receipt, whether or not the sweep has deleted the row yet); an update's piece once its
-- version is on the page (0137's row, not off it by a review, 0150), until that version was purged, named by its public reference (0149's
-- identity.public_update_ref), as the page names it, so no run's own id is told; 'advice' always. The caller opens the envelopes.
CREATE OR REPLACE FUNCTION identity.read_public_debate_result(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('piece', shown.piece, 'recorded_at', shown.recorded_at, 'content', shown.content)
    ORDER BY shown.recorded_at, shown.piece), '[]'::jsonb)
  FROM (
    SELECT result.piece, result.recorded_at, result.content_ciphertext AS content FROM identity.public_debate_result AS result
    WHERE result.publication_ref = p_publication_ref AND (result.piece = 'advice' OR (result.piece = 'first'
      AND NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = p_publication_ref)))
    UNION ALL
    SELECT reference.public_ref::text, result.recorded_at, result.content_ciphertext FROM identity.public_debate_update AS update_row
      JOIN identity.public_update_ref AS reference ON reference.update_id = update_row.update_id
      JOIN identity.public_debate_result AS result ON result.publication_ref = update_row.publication_ref AND result.piece = update_row.update_id::text
    WHERE update_row.publication_ref = p_publication_ref AND update_row.kind = 'MAIN_ANSWER'
      AND NOT identity.public_review_row_off(p_publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)
      AND NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'UPDATE' AND purged.piece_id = update_row.update_id)
  ) AS shown
  WHERE COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)
$$;

-- 2b. Decision 36's six-month purge reaches the pieces -------------------------------------------------------------------------------
-- The piece beside every copy 0151's purge took ('first' by the SNAPSHOT's receipt, an update's by that UPDATE's; never 'advice', which no
-- receipt names), at most p_limit: deleted, and how many. Each goes under the table's own guard (1), which lets exactly such a row go; no
-- trigger is switched. Idempotent: a second call finds none and returns 0. Refusal 22023 PUBLIC_RESULT_INVALID for a limit outside 1..100.
-- The API's purge sweep calls it on its system login after each pass's pieces.
CREATE OR REPLACE FUNCTION identity.purge_public_debate_results(p_limit integer) RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_RESULT_INVALID';
  END IF;
  DELETE FROM identity.public_debate_result AS result WHERE (result.publication_ref, result.piece) IN (
    SELECT due.publication_ref, due.piece FROM identity.public_debate_result AS due
    WHERE EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE (purged.piece_kind = 'SNAPSHOT' AND due.piece = 'first' AND purged.piece_id = due.publication_ref)
      OR (purged.piece_kind = 'UPDATE' AND purged.piece_id::text = due.piece))
    ORDER BY due.publication_ref, due.piece LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

-- 3. Owners and grants --------------------------------------------------------------------------------------------------------------
-- The table and its four definers are the owner's of 0147's reader of the page's reports (identity.read_public_debate_reports), as 0206's
-- page readers are; its delete guard is the creator's, as 0277's guards are. The step refuses to apply where that owner could not read a
-- table its functions (and the guard, which runs as the purge's owner) read, or run a function they call.
-- n1: reviewed sets the owner of the one table and four functions this step creates and checks what that owner may read and run; the release before never touches them
DO $public_debate_result_owner$
DECLARE
  v_page name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_page FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_debate_result OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb,jsonb) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_debate_result_update(uuid,uuid,jsonb) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_debate_result(uuid) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.purge_public_debate_results(integer) OWNER TO %I', v_page);
  IF NOT pg_catalog.has_table_privilege(v_page, 'identity.public_debate_result', 'SELECT,INSERT,DELETE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['serve.publication_snapshot', 'core.run_ownership_event', 'identity."user"',
        'identity.public_review_purged', 'identity.public_debate_update', 'identity.public_update_ref', 'identity.public_contribution',
        'identity.main_answer_update', 'identity.public_answer_update']::regclass[]) AS t(rel)
      WHERE NOT pg_catalog.has_table_privilege(v_page, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['core.run_is_published(uuid,uuid)', 'core.run_of_publication(uuid)',
        'identity.request_owner_matches(uuid)', 'identity.page_memory_run_owned(uuid,uuid)', 'identity.public_review_row_closed(uuid,timestamp with time zone)',
        'identity.public_review_row_off(uuid,uuid,uuid,integer)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_page, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_DEBATE_RESULT_OWNER_UNABLE';
  END IF;
END
$public_debate_result_owner$;

-- As 0147's copy and its reader: no role reads the table, every function leaves PUBLIC first, and the API's runtime runs two: the writer of
-- 'first' and 'advice' right after a publish (an owner's Publish on its request login, a Free debate's and a waiting Publish's on its system login, both of
-- which hold debateai_runtime, the role of 0039's publish transition; the writer itself asks who calls), the reader in the public page's
-- read, as 0147's reader of the page's reports. An update's writer and the purge are the cross-account marker's alone, as 0171 made 0137's
-- page writer and 0151's purge: the API's page sweep and purge sweep run on its system login, which holds it; a person's request login does not.
REVOKE ALL ON identity.public_debate_result FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb,jsonb) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_public_debate_result(uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb,jsonb) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_public_debate_result(uuid) TO debateai_runtime;
REVOKE ALL ON FUNCTION identity.public_debate_result_delete_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION identity.record_public_debate_result_update(uuid,uuid,jsonb) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.record_public_debate_result_update(uuid,uuid,jsonb) TO debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION identity.purge_public_debate_results(integer) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.purge_public_debate_results(integer) TO debateai_rls_all_accounts;

-- 4. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------------
DO $public_debate_result_contract$
DECLARE
  v_role text;
  v_name text;
BEGIN
  IF pg_catalog.to_regclass('identity.public_debate_result') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass('identity.public_debate_result')
      AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass('identity.public_debate_result')
      AND t.tgname = 'reject_mutation' AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgfoid = 'core.reject_mutation()'::regprocedure
      AND t.tgtype = 18)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass('identity.public_debate_result')
      AND t.tgname = 'reject_unpurged_delete' AND NOT t.tgisinternal AND t.tgenabled = 'O'
      AND t.tgfoid = 'identity.public_debate_result_delete_guard()'::regprocedure AND t.tgtype = 11)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = 'identity.public_debate_result_delete_guard()'::regprocedure
      AND (p.prosecdef OR p.proconfig IS DISTINCT FROM '{search_path=pg_catalog}'::text[]
        OR pg_catalog.has_function_privilege('debateai_runtime', p.oid, 'EXECUTE'))) THEN
    RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0278_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'identity.public_debate_result', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0278_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.record_public_debate_result(uuid,uuid,jsonb,jsonb)', 'identity.read_public_debate_result(uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[])
      OR NOT pg_catalog.has_function_privilege('debateai_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_content_provision', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_erasure_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_data_export_worker', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0278_CONTRACT %', v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.record_public_debate_result_update(uuid,uuid,jsonb)', 'identity.purge_public_debate_results(integer)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[])
      OR NOT pg_catalog.has_function_privilege('debateai_rls_all_accounts', v_name, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
          'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision']) AS r(role)
        WHERE pg_catalog.has_function_privilege(r.role, v_name, 'EXECUTE')) THEN
      RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0278_CONTRACT %', v_name;
    END IF;
  END LOOP;
END
$public_debate_result_contract$;
