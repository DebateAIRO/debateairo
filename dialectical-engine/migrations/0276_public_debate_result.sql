-- 0276 · The result on a public page (migrations/lineage/README.md "The result on a public page (0276)"; intent first, part 3b,
-- plan decision 10).
--
-- Plain words. When the person asked for a thing (a recipe, a plan, a letter), the debate hands it over (0275), and a published debate
-- shows it on its public page too. The page's first copy (serve.publication_snapshot) cannot hold it: the release before reads that copy
-- strictly, and one member it does not know would make it skip the whole page. So the result the debate had when it went public is kept
-- beside the copy, in its own row, sealed under the publication's own key as a report's copy is (0147's identity.public_debate_report):
-- once per publication, never changed, readable only while the debate is public. When it stops being public its key is destroyed by the
-- publication's key cleanup, as for every other copy of the page; the row stays unreadable, never shown.
--   §1 identity.public_debate_result: one row per publication, its result sealed under the publication's key.
--   §2 identity.record_public_debate_result and identity.read_public_debate_result. Only the API calls them; no role reads the table.
--      The writer asks 0206's two questions of whoever calls it (0171's identity.request_owner_matches, then 0131's
--      identity.page_memory_run_owned): only the debate's owner, in their own request, or a login holding 0130's cross-account marker
--      (the API's sweeps that publish a Free debate and a Publish that waited for its checks) writes a debate's result; any other caller
--      reads NOT_FOUND, so no one can put a row in the place of another person's result.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and two new functions; the release before reads and writes none of them, and no earlier
--                   object is changed (0147's copy, 0137's core.run_of_publication, 0039's core.run_is_published, 0171's
--                   identity.request_owner_matches, 0131's identity.page_memory_run_owned, 0056's truncate guard and 0000's
--                   core.reject_mutation are called, not redefined).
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

-- Append-only, as 0147's copy: nothing updates or deletes a row.
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_debate_result;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON identity.public_debate_result
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The writer and its reader -------------------------------------------------------------------------------------------------------
-- The publication's result, once, right after it went public: RECORDED, ALREADY (the first stays) or NOT_FOUND (no such publication, it
-- is not public now, or the caller is not its debate's owner p_owner_ref, as 0206's readers ask it). p_content is the envelope under the
-- publication's key; the table's check refuses any other. Refusal 22023 PUBLIC_RESULT_INVALID before any read.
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
  IF NOT COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false) THEN RETURN 'NOT_FOUND'; END IF;
  INSERT INTO identity.public_debate_result (publication_ref, content_ciphertext) VALUES (p_publication_ref, p_content)
  ON CONFLICT (publication_ref) DO NOTHING;
  IF FOUND THEN RETURN 'RECORDED'; END IF;
  RETURN 'ALREADY';
END;
$$;

-- The page's result, while it is public: {recorded_at, content}; NULL when it has none or is not public now. The caller opens the envelope.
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
$$;

-- 3. Owners and grants --------------------------------------------------------------------------------------------------------------
-- The table and both functions are the owner's of 0147's reader of the page's reports (identity.read_public_debate_reports), as 0206's
-- page readers are. The step refuses to apply where that owner could not read a table its functions read, or run a function they call.
-- n1: reviewed sets the owner of the one table and two functions this step creates and checks what that owner may read and run; the release before never touches them
DO $public_debate_result_owner$
DECLARE
  v_page name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_page FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_debate_result OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) OWNER TO %I', v_page);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_debate_result(uuid) OWNER TO %I', v_page);
  IF NOT pg_catalog.has_table_privilege(v_page, 'identity.public_debate_result', 'SELECT,INSERT')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['serve.publication_snapshot', 'core.run_ownership_event', 'identity."user"']::regclass[]) AS t(rel)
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
-- read, as 0147's reader of the page's reports.
REVOKE ALL ON identity.public_debate_result FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_public_debate_result(uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION identity.read_public_debate_result(uuid) TO debateai_runtime;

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
      AND t.tgname = 'reject_mutation' AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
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
END
$public_debate_result_contract$;
