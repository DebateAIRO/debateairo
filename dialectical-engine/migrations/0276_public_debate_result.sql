-- 0276 · The result on a public page (migrations/lineage/README.md "The result on a public page (0276)"; intent first, part 3b,
-- plan decision 10).
--
-- Plain words. When the person asked for a thing (a recipe, a plan, a letter), the debate hands it over (0275), and a published debate
-- shows it on its public page too. The page's first copy (serve.publication_snapshot) cannot hold it: the release before reads that copy
-- strictly, and one member it does not know would make it skip the whole page. So the result the debate had when it went public is kept
-- beside the copy, in its own row, sealed under the publication's own key as a report's copy is (0147's identity.public_debate_report):
-- once per publication, never changed, readable only while the debate is public. When it stops being public its key is destroyed by the
-- publication's key cleanup, as for every other copy of the page; the row stays unreadable, never shown. Decision 36 reaches it too: once
-- 0151's six-month purge has taken the page's first copy (its receipt for a SNAPSHOT), the result is never shown again, and the API's
-- purge sweep deletes its row right after, in the same pass or, if that fails, the next. The row goes under the table's own guard, which
-- lets a row go only once that receipt is there: no guard is ever switched off (0065's law: no definer path switches one).
--   §1 identity.public_debate_result: one row per publication, its result sealed under the publication's key; its guards (UPDATE and
--      TRUNCATE always refused; DELETE refused unless the page's first copy was purged).
--   §2 identity.record_public_debate_result and identity.read_public_debate_result. Only the API calls them; no role reads the table.
--   §2b identity.purge_public_debate_results: decision 36's sweep deletes the result beside every purged first copy.
--      The writer asks 0206's two questions of whoever calls it (0171's identity.request_owner_matches, then 0131's
--      identity.page_memory_run_owned): only the debate's owner, in their own request, or a login holding 0130's cross-account marker
--      (the API's sweeps that publish a Free debate and a Publish that waited for its checks) writes a debate's result; any other caller
--      reads NOT_FOUND, so no one can put a row in the place of another person's result.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and four new functions; the release before reads and writes none of them, and no
--                   earlier object is changed (0147's copy, 0137's core.run_of_publication, 0039's core.run_is_published, 0171's
--                   identity.request_owner_matches, 0131's identity.page_memory_run_owned, 0056's truncate guard and 0000's
--                   core.reject_mutation are called, not redefined; 0151's identity.public_review_purged is read, not changed).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- THE RULE 0063 WROTE DOWN, obeyed here: never CREATE OR REPLACE a function another migration defines. Replay-safe in the repository's form,
-- as 0147.

-- 1. The result beside the page's first copy -----------------------------------------------------------------------------------------
-- 0147's content check of identity.public_debate_report, word for word, with 0275's bound (the result is at most that once sealed), and
-- one thing more: the whole check is COALESCEd to false. A CHECK passes when its expression is NULL, and 0147's is NULL for an object
-- that lacks the envelope's members (->> of a missing key is NULL), so there an object with none of them passes; here it is refused.
CREATE TABLE IF NOT EXISTS identity.public_debate_result (
  publication_ref uuid PRIMARY KEY REFERENCES serve.publication_snapshot(publication_ref),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT public_debate_result_content_check CHECK (COALESCE(
    jsonb_typeof(content_ciphertext) = 'object'
    AND content_ciphertext->>'v' = '1'
    AND content_ciphertext->>'keyId' = 'publication-snapshot:' || publication_ref::text || ':v1'
    AND length(content_ciphertext->>'nonce') > 0
    AND length(content_ciphertext->>'ct') > 0
    AND length(content_ciphertext->>'tag') > 0
    AND octet_length(content_ciphertext::text) <= 262144, false))
);
SELECT core.install_truncate_guard('identity.public_debate_result');

-- Append-only, as 0147's copy: nothing updates a row (0000's own guard, as on every append-only table). A row is deleted only once
-- decision 36 has purged its page's first copy (0151's receipt for the SNAPSHOT, asked as the reader and the writer ask it), by this
-- table's own guard below, so the purge (2b) deletes under it and nothing switches a guard off. Every other DELETE, the superuser's and
-- the table owner's included, is refused with 0000's SQLSTATE and words; no runtime role holds DELETE at all (3), so the purge's definer
-- is the only way in and the guard is a second lock. A guard of the trigger machinery's own: no caller runs it, so PUBLIC loses it (3).
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_debate_result;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_debate_result
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

CREATE OR REPLACE FUNCTION identity.public_debate_result_delete_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = OLD.publication_ref) THEN
    RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS reject_unpurged_delete ON identity.public_debate_result;
CREATE TRIGGER reject_unpurged_delete BEFORE DELETE ON identity.public_debate_result
FOR EACH ROW EXECUTE FUNCTION identity.public_debate_result_delete_guard();

-- 2. The writer and its reader -------------------------------------------------------------------------------------------------------
-- The publication's result, once, right after it went public: RECORDED, ALREADY (the first stays) or NOT_FOUND (no such publication, it
-- is not public now, its first copy was purged (decision 36: its result went with it and never comes back), or the caller is not its
-- debate's owner p_owner_ref, as 0206's readers ask it). p_content is the envelope under the publication's key; the table's check refuses
-- any other. Refusal 22023 PUBLIC_RESULT_INVALID before any read.
CREATE OR REPLACE FUNCTION identity.record_public_debate_result(p_publication_ref uuid, p_owner_ref uuid, p_content jsonb) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_publication_ref IS NULL OR p_owner_ref IS NULL OR p_content IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_RESULT_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref)
    OR NOT identity.page_memory_run_owned(p_owner_ref, core.run_of_publication(p_publication_ref)) THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM identity.public_debate_result AS result WHERE result.publication_ref = p_publication_ref) THEN RETURN 'ALREADY'; END IF;
  IF NOT COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)
    OR EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = p_publication_ref) THEN
    RETURN 'NOT_FOUND';
  END IF;
  INSERT INTO identity.public_debate_result (publication_ref, content_ciphertext) VALUES (p_publication_ref, p_content)
  ON CONFLICT (publication_ref) DO NOTHING;
  IF FOUND THEN RETURN 'RECORDED'; END IF;
  RETURN 'ALREADY';
END;
$$;

-- The page's result, while it is public: {recorded_at, content}; NULL when it has none, is not public now, or its first copy was purged
-- (0151's receipt for the SNAPSHOT, as 0151's own purge asks it: the piece is the page), whether or not the sweep has deleted the row yet.
-- The caller opens the envelope.
CREATE OR REPLACE FUNCTION identity.read_public_debate_result(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT pg_catalog.jsonb_build_object('recorded_at', result.recorded_at, 'content', result.content_ciphertext)
  FROM identity.public_debate_result AS result
  WHERE result.publication_ref = p_publication_ref
    AND COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)
    AND NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = p_publication_ref)
$$;

-- 2b. Decision 36's six-month purge reaches the result ---------------------------------------------------------------------------------
-- The rows of every page whose first copy 0151's purge took (its receipt for a SNAPSHOT), at most p_limit: deleted, and how many. Each
-- goes under the table's own guard (1), which lets exactly such a row go; no trigger is switched. Idempotent: a second call finds none and
-- returns 0. Refusal 22023 PUBLIC_RESULT_INVALID for a limit outside 1..100. The API's purge sweep calls it on its system login after each
-- pass's pieces.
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
  DELETE FROM identity.public_debate_result AS result WHERE result.publication_ref IN (
    SELECT due.publication_ref FROM identity.public_debate_result AS due
    WHERE EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = due.publication_ref)
    ORDER BY due.publication_ref LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

-- 3. Owners and grants --------------------------------------------------------------------------------------------------------------
-- The table and its three definers are the owner's of 0147's reader of the page's reports (identity.read_public_debate_reports), as 0206's
-- page readers are; its delete guard is the creator's, as 0275's guards are. The step refuses to apply where that owner could not read a
-- table its functions (and the guard, which runs as the purge's owner) read, or run a function they call.
-- n1: reviewed sets the owner of the one table and three functions this step creates and checks what that owner may read and run; the release before never touches them
DO $public_debate_result_owner$
DECLARE
  v_page name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_page FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_debate_result OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_debate_result(uuid) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.purge_public_debate_results(integer) OWNER TO %I', v_page);
  IF NOT pg_catalog.has_table_privilege(v_page, 'identity.public_debate_result', 'SELECT,INSERT,DELETE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['serve.publication_snapshot', 'core.run_ownership_event', 'identity."user"',
        'identity.public_review_purged']::regclass[]) AS t(rel)
      WHERE NOT pg_catalog.has_table_privilege(v_page, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['core.run_is_published(uuid,uuid)', 'core.run_of_publication(uuid)',
        'identity.request_owner_matches(uuid)', 'identity.page_memory_run_owned(uuid,uuid)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_page, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_DEBATE_RESULT_OWNER_UNABLE';
  END IF;
END
$public_debate_result_owner$;

-- As 0147's copy and its reader: no role reads the table, both functions leave PUBLIC first, and the API's runtime runs both: the writer
-- right after a publish (an owner's Publish on its request login, a Free debate's and a waiting Publish's on its system login, both of
-- which hold debateai_runtime, the role of 0039's publish transition; the writer itself asks who calls), the reader in the public page's
-- read, as 0147's reader of the page's reports. The purge is the cross-account marker's alone, as 0171 made 0151's purge: the API's purge
-- sweep runs on its system login, which holds it; a person's request login does not.
REVOKE ALL ON identity.public_debate_result FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_public_debate_result(uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_public_debate_result(uuid) TO debateai_runtime;
REVOKE ALL ON FUNCTION identity.public_debate_result_delete_guard() FROM PUBLIC;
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
    RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0276_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'identity.public_debate_result', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0276_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.record_public_debate_result(uuid,uuid,jsonb)', 'identity.read_public_debate_result(uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[])
      OR NOT pg_catalog.has_function_privilege('debateai_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_content_provision', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_erasure_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_data_export_worker', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0276_CONTRACT %', v_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure('identity.purge_public_debate_results(integer)')
      AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[])
    OR NOT pg_catalog.has_function_privilege('debateai_rls_all_accounts', 'identity.purge_public_debate_results(integer)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
        'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision']) AS r(role)
      WHERE pg_catalog.has_function_privilege(r.role, 'identity.purge_public_debate_results(integer)', 'EXECUTE')) THEN
    RAISE EXCEPTION 'PUBLIC_DEBATE_RESULT_0276_CONTRACT identity.purge_public_debate_results(integer)';
  END IF;
END
$public_debate_result_contract$;
