-- 0203 · What the person's own lists need, for a page of their debates at once (migrations/lineage/README.md "What the person's own
-- lists need (0203)").
--
-- Plain words. A card in the person's own lists ("Your debates", "My questions") says the same totals line as its debate's page: how
-- many AIs, AI calls, web searches and pages read, the debate and its digs counted together. The debate's page counts them from
-- 0133's investigation reader and 0132's web evidence reader, one debate at a time; a list of 32 debates would ask them hundreds of
-- times. This step adds one definer that answers the same for many debates in one call:
--   identity.read_own_run_totals   for one owner and up to 256 runs: each run that is that owner's, with the members of its
--                                  investigation that are that owner's (each run and the run it was dug from) and whether it was
--                                  dug from another, and, for that run and those members, each web search's outcome and each
--                                  reading's page, maker and outcome. For a run that is that owner's dig on a public debate, also
--                                  whether that debate's page is still the debate's current publication. Nothing else: no text, no
--                                  sealed content, no amount.
-- A run that is not that owner's, or that does not exist, is simply not in the answer: the two read the same. The members and the web
-- rows follow the rules of the readers the debate's page uses: a member only of that owner's (0133's reader, as 0171 keeps it), a
-- run's web rows only while the run is that owner's, the account is live and the debate not erased (0132's reader, as 0171 keeps
-- it, through 0131's identity.page_memory_run_owned). A connection whose request names another owner gets nothing
-- (0171's identity.request_owner_matches). The AI calls are read beside it, as the debate's page reads them, from the ledger the
-- request may read.
--
-- Who may call it. EXECUTE is debateai_runtime's, as for 0132's and 0133's run-keyed readers: the answer list is read on that login.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new function, which the release before never calls; no table, no column, no earlier
--                   function and no grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: it reads 0133's identity.investigation_member, 0132's identity.web_search and
--                   identity.web_reading and 0137's identity.public_contribution, which no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- For one owner and up to 256 runs: each of that owner's runs with its investigation's members of that owner, whether it was dug from
-- another, and whether its public page, for that owner's dig on a public debate, is still its debate's current publication; and the
-- web searches' outcomes and the readings of those runs, while each is that owner's.
CREATE OR REPLACE FUNCTION identity.read_own_run_totals(p_owner_ref uuid, p_run_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH asked AS (
    SELECT DISTINCT asked.run_id FROM pg_catalog.unnest(p_run_ids[1:256]) AS asked(run_id)
    WHERE p_owner_ref IS NOT NULL AND asked.run_id IS NOT NULL AND identity.request_owner_matches(p_owner_ref)
      AND identity.page_memory_run_owned(p_owner_ref, asked.run_id)
  ), membership AS (
    SELECT asked.run_id AS asked_run_id, member.run_id, member.parent_run_id
    FROM asked
    JOIN identity.investigation_member AS own ON own.run_id = asked.run_id AND own.owner_ref = p_owner_ref
    JOIN identity.investigation_member AS member ON member.investigation_id = own.investigation_id AND member.owner_ref = p_owner_ref
  ), counted AS (
    SELECT asked.run_id FROM asked UNION SELECT membership.run_id FROM membership
  )
  SELECT pg_catalog.jsonb_build_object(
    'runs', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'run_id', asked.run_id,
        'member', own.run_id IS NOT NULL,
        'parent_run_id', own.parent_run_id,
        'members', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', membership.run_id, 'parent_run_id', membership.parent_run_id)
            ORDER BY membership.run_id) FROM membership WHERE membership.asked_run_id = asked.run_id), '[]'::jsonb),
        'public_page_current', (SELECT core.current_publication_of_run(contribution.root_run_id) IS NOT DISTINCT FROM contribution.publication_ref
            FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = asked.run_id AND contribution.owner_ref = p_owner_ref))
        ORDER BY asked.run_id)
      FROM asked LEFT JOIN identity.investigation_member AS own ON own.run_id = asked.run_id AND own.owner_ref = p_owner_ref), '[]'::jsonb),
    'web', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'run_id', counted.run_id,
        'searches', COALESCE((SELECT pg_catalog.jsonb_agg(search.outcome ORDER BY search.searched_at, search.search_id)
            FROM identity.web_search AS search WHERE search.run_id = counted.run_id), '[]'::jsonb),
        'readings', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('page_id', reading.page_id, 'maker', reading.maker, 'outcome', reading.outcome)
            ORDER BY reading.page_id, reading.reader) FROM identity.web_reading AS reading WHERE reading.run_id = counted.run_id), '[]'::jsonb))
        ORDER BY counted.run_id)
      FROM counted WHERE identity.page_memory_run_owned(p_owner_ref, counted.run_id)), '[]'::jsonb))
$$;

-- Owned by the owner of 0133's and 0132's readers' tables and of 0137's contributions (0115's export owner); the step refuses to apply
-- where that owner could not read what the read reads or run what it runs, so it never meets a table or function it cannot use.
-- n1: reviewed sets the owner of the one function this step creates and checks what that owner may read and run; the release before never calls it
DO $own_run_totals_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_own_run_totals(uuid,uuid[]) OWNER TO %I', v_owner);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.investigation_member', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.web_search', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.web_reading', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.current_publication_of_run(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='OWN_RUN_TOTALS_OWNER_UNABLE';
  END IF;
END
$own_run_totals_owner$;

REVOKE ALL ON FUNCTION identity.read_own_run_totals(uuid,uuid[])
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The answer list, on the API's request login, as 0132's and 0133's run-keyed readers.
GRANT EXECUTE ON FUNCTION identity.read_own_run_totals(uuid,uuid[]) TO debateai_runtime;
