-- 0249 · The list of public debates read by language (migrations/lineage/README.md "The list of public debates by language
-- (0249)").
--
-- Plain words. Every debate's language is saved with the debate when it is made: core.run.argument_language_tag (0072), a
-- BCP-47 tag the question-language check sets, or `und` when no language could be told. The Debates library shows each reader
-- the public debates in their own site language and in the languages they added (design of 11 Dec 2026), so the list is read
-- by that saved language, here, in the database. Two new reads beside 0232's list, nothing else:
--   serve.read_public_listing_languages()             each language that has public debates now, not held by moderation, with
--                                                     how many: (language, total), most debates first.
--   serve.read_public_listing_in(languages, limit, offset)
--                                                     one page of the list in those languages, newest first (ties by publication
--                                                     id), each row with its language, and the total in those languages; one
--                                                     row with no id when the page is empty, so the total always comes back.
-- A debate's language is the first part of its tag (`pt-BR` is `pt`), so it matches a site language (`ro`, `zh`, `pt`). Each read
-- joins 0232's list (identifiers only) to core.run by its key, and moderation's hold is asked as 0232's read asks it: per row of the
-- page, and for the totals only for the publications the review log ever hid or republished. So a read grows with the number of
-- public debates, never with the number of debates. Storing the language as a column of 0232's list would replace 0232's trigger
-- function, which only a drained step may do; the saved tag already is the debate's language.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new functions, which the release before never calls; no table, column, index, trigger, earlier function
--                   or grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The languages ---------------------------------------------------------------------------------------------------------------
-- Each language with public debates not held now, and how many. The held ones are counted from the review log's side, as 0232's
-- total counts them; a language whose every debate is held is left out.
CREATE OR REPLACE FUNCTION serve.read_public_listing_languages()
RETURNS TABLE(language text, total bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH listed AS (
    SELECT listing.publication_ref, split_part(run.argument_language_tag, '-', 1) AS language
    FROM serve.public_listing AS listing
    JOIN core.run AS run ON run.run_id = listing.run_id
  ), held AS (
    SELECT listed.language, count(*) AS n FROM listed
    WHERE listed.publication_ref IN (
        SELECT event.publication_ref FROM identity.public_review_event AS event WHERE event.action IN ('HIDE','REPUBLISH'))
      AND identity.public_review_held(listed.publication_ref)
    GROUP BY listed.language
  ), counted AS (
    SELECT listed.language, count(*) AS n FROM listed GROUP BY listed.language
  )
  SELECT counted.language, (counted.n - COALESCE(held.n, 0))::bigint AS total
  FROM counted
  LEFT JOIN held ON held.language = counted.language
  WHERE counted.n - COALESCE(held.n, 0) > 0
  ORDER BY 2 DESC, 1
$$;

-- 2. One page in some languages -------------------------------------------------------------------------------------------------
-- The page walks the list newest first and skips a publication while identity.public_review_held says it is held, so LIMIT and
-- OFFSET count only the listed debates not held, as 0232's read does. The total is the listed debates in those languages minus
-- the held ones among them. No language asked (an empty or null list) reads an empty page and a total of 0.
CREATE OR REPLACE FUNCTION serve.read_public_listing_in(p_languages text[], p_limit integer, p_offset integer)
RETURNS TABLE(publication_ref uuid, language text, total bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH listed AS (
    SELECT listing.publication_ref, listing.listed_seq, split_part(run.argument_language_tag, '-', 1) AS language
    FROM serve.public_listing AS listing
    JOIN core.run AS run ON run.run_id = listing.run_id
    WHERE split_part(run.argument_language_tag, '-', 1) = ANY (COALESCE(p_languages, ARRAY[]::text[]))
  ), page AS (
    SELECT listed.publication_ref, listed.listed_seq, listed.language FROM listed
    WHERE NOT identity.public_review_held(listed.publication_ref)
    ORDER BY listed.listed_seq DESC, listed.publication_ref
    LIMIT p_limit OFFSET p_offset
  ), held AS (
    SELECT count(*) AS n FROM listed
    WHERE listed.publication_ref IN (
        SELECT event.publication_ref FROM identity.public_review_event AS event WHERE event.action IN ('HIDE','REPUBLISH'))
      AND identity.public_review_held(listed.publication_ref)
  )
  SELECT page.publication_ref, page.language,
    ((SELECT count(*) FROM listed) - (SELECT held.n FROM held))::bigint
  FROM (SELECT 1) AS one
  LEFT JOIN page ON true
  ORDER BY page.listed_seq DESC NULLS LAST, page.publication_ref
$$;

-- 3. One owner, then the grants --------------------------------------------------------------------------------------------------
-- The owner of 0232's read, serve.read_public_listing, which reads 0232's list and the review log and asks the hold as these do.
-- They also read two columns of core.run, so the step refuses to apply where that owner could not read them, or the list, the
-- review log, or ask the hold.
-- n1: reviewed gives only the two new functions the owner of 0232's read and checks what that owner may read and run; touches no earlier object
DO $public_listing_languages_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'serve.read_public_listing(integer,integer)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['serve.read_public_listing_languages()','serve.read_public_listing_in(text[],integer,integer)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_table_privilege(v_owner, 'serve.public_listing', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.run', 'run_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.run', 'argument_language_tag', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_review_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_held(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_LISTING_LANGUAGES_OWNER_UNABLE';
  END IF;
END
$public_listing_languages_owner$;

REVOKE ALL ON FUNCTION serve.read_public_listing_languages(), serve.read_public_listing_in(text[],integer,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;

-- The public list's reads (site X10), on the API's system login, as 0232 granted its read.
GRANT EXECUTE ON FUNCTION serve.read_public_listing_languages() TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION serve.read_public_listing_in(text[],integer,integer) TO debateai_rls_all_accounts;
