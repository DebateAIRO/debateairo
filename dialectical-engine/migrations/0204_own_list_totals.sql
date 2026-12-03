-- 0204 · What the person's own lists need, for a page of their debates at once (migrations/lineage/README.md "What the person's own
-- lists need (0204)").
--
-- Plain words. A card in the person's own lists ("Your debates", "My questions") says the same totals line as its debate's page: how
-- many AIs, AI calls, web searches and pages read, the debate and its digs counted together. The debate's page counts them from
-- 0133's investigation reader, 0132's web evidence reader and the ledger read on the request login, one debate at a time; a list of
-- 32 debates would ask them hundreds of times. This step adds one definer that answers the same for many debates in one call:
--   identity.read_own_run_totals   for one owner and the first 256 runs named: each run that is that owner's; whether it was dug
--                                  from another and, for a dig, whether its first place is a path's (what its name needs, read from
--                                  the dig's own member row); the run it was dug from while that run is that owner's too, and its
--                                  investigation's first debate while that one is that owner's (where the dig hangs); for a run that
--                                  is no dig, the members of its investigation (each run and the run it was dug from) and, for that
--                                  run and those members, each web search's outcome, each reading's page, maker and outcome, and
--                                  their AI calls counted by run, provider ref and recorded maker. For a run that is that owner's
--                                  dig on a public debate, also whether that debate's page is still the debate's current
--                                  publication. Nothing else: no text, no sealed content, no amount.
-- A run that is not that owner's, or that does not exist, is simply not in the answer: the two read the same. The members and the web
-- rows follow the rules of the readers the debate's page uses: an investigation is read through the asked run's own member row of that
-- owner and gives every member, as 0133's reader does since 0171, so the list walks the same tree the page walks; a run's web rows only
-- while the run is that owner's, the account is live and the debate not erased (0132's reader, as 0171 keeps it, through 0131's
-- identity.page_memory_run_owned). No other owner's run id is handed back as a run's parent or first debate: a member's ids are the
-- tree the server walks, never a row's. A connection whose request names another owner gets nothing (0171's
-- identity.request_owner_matches).
--
-- The ledger, past its row rule. The AI calls are read from ledger.ledger_entry and ledger.raw_artifact, the same rows the debate's
-- page reads on the request login, where 0130's row rule (rls.owns_run of the row's run) is asked of every row. This definer reads
-- both tables as their owner, so the rule is not applied for it; these checks stand in for it, the rule's own question asked with the
-- owner named: a ledger row is read only for a run core.run_is_owned_by finds that owner's (what rls.owns_run asks for the request's
-- owner, and request_owner_matches makes the request's owner this one), asked once per run rather than once per row, so a page of 50
-- debates does not ask it for each of their tens of thousands of calls; and a try's recorded reply (its maker) is read only when it
-- was recorded under that same run or under another run core.run_is_owned_by finds that owner's, so a reply recorded under no run or
-- another account's run reads as no reply, as on the page. The evaluator's own calls are left out as on the page (0040's
-- evaluator.ledger_entry_is_authenticated_scope, asked only of the evaluator provider's rows, the only rows it can hold for).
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
--                   identity.web_reading and 0137's identity.public_contribution, which no request role can SELECT, and the two
--                   ledger tables past their row rule, under the checks above that stand in for it.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- For one owner and the first 256 runs named (an array of any shape is read flat, in order): each of that owner's runs, whether it was
-- dug from another and, for a dig, whether its first place is a path's; the run it was dug from while that run is also that owner's,
-- and the first debate of its investigation while that one is that owner's;
-- for a run that is no dig, the members of its investigation, every one of them, as 0133's reader gives them to the debate's page, and
-- the web searches' outcomes and the readings of that run and those members, while each is that owner's, and their AI calls counted by
-- run, provider ref and recorded maker, as the ledger's row rule gives them to that owner; and, for that owner's dig on a public debate,
-- whether its page is still its debate's current publication.
CREATE OR REPLACE FUNCTION identity.read_own_run_totals(p_owner_ref uuid, p_run_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH named AS (
    SELECT DISTINCT named.run_id FROM pg_catalog.unnest(p_run_ids) WITH ORDINALITY AS named(run_id, at)
    WHERE named.at <= 256 AND named.run_id IS NOT NULL
  ), asked AS (
    SELECT named.run_id, own.investigation_id, own.parent_run_id, own.places,
      (SELECT investigation.root_run_id FROM identity.investigation AS investigation WHERE investigation.investigation_id = own.investigation_id) AS root_run_id,
      own.run_id IS NOT NULL AS in_investigation,
      EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
        WHERE contribution.dig_run_id = named.run_id AND contribution.owner_ref = p_owner_ref) AS public_dig
    FROM named
    LEFT JOIN identity.investigation_member AS own ON own.run_id = named.run_id AND own.owner_ref = p_owner_ref
    WHERE p_owner_ref IS NOT NULL AND identity.request_owner_matches(p_owner_ref) AND identity.page_memory_run_owned(p_owner_ref, named.run_id)
  ), membership AS (
    SELECT asked.run_id AS asked_run_id, member.run_id, member.parent_run_id
    FROM asked JOIN identity.investigation_member AS member ON member.investigation_id = asked.investigation_id
    WHERE asked.parent_run_id IS NULL AND NOT asked.public_dig
  ), counted AS (
    SELECT asked.run_id FROM asked WHERE asked.parent_run_id IS NULL AND NOT asked.public_dig
    UNION SELECT membership.run_id FROM membership
  ), owned AS (
    -- The counted runs 0130's row rule gives this owner: rls.owns_run's own question, asked once per run.
    SELECT counted.run_id FROM counted WHERE COALESCE(core.run_is_owned_by(counted.run_id, p_owner_ref, 'owner:' || p_owner_ref::text), false)
  ), tries AS (
    -- The AI calls of the owned runs, each try once (its newest row), as the debate's page reads them on the request login. The row rule
    -- holds for both tables: a try's recorded reply is read only where the rule would show it, that is when it was recorded under an
    -- owned run (nearly always the try's own) or under another run of this owner's; one recorded under no run or another account's run
    -- reads as no reply, as it does on the page.
    SELECT DISTINCT ON (entry.attempt_id) entry.run_id, entry.attempt_id, entry.actor_ref, artifact.maker
    FROM ledger.ledger_entry AS entry
    LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
      AND CASE WHEN artifact.run_id = entry.run_id THEN true
        ELSE COALESCE(core.run_is_owned_by(artifact.run_id, p_owner_ref, 'owner:' || p_owner_ref::text), false) END
    WHERE entry.run_id IN (SELECT owned.run_id FROM owned)
      AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL AND entry.call_site_key IS NOT NULL
      -- 0040's authenticated scope (the evaluator's own calls, left out of a debate's count) holds only for the evaluator's provider
      -- (0040's evaluator.provider_call_request_is_authorized asks for it first), so it is asked only of that provider's rows.
      AND NOT (entry.actor_ref = 'provider:evaluator-vllm' AND evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id))
    ORDER BY entry.attempt_id, entry.sequence DESC
  )
  SELECT pg_catalog.jsonb_build_object(
    'runs', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'run_id', asked.run_id,
        'dig', asked.parent_run_id IS NOT NULL OR asked.public_dig,
        'member', asked.in_investigation AND (asked.parent_run_id IS NULL OR identity.page_memory_run_owned(p_owner_ref, asked.parent_run_id)),
        'parent_run_id', CASE WHEN identity.page_memory_run_owned(p_owner_ref, asked.parent_run_id) THEN asked.parent_run_id END,
        'path_first', CASE WHEN asked.parent_run_id IS NOT NULL AND pg_catalog.cardinality(asked.places) > 0 THEN asked.places[1] LIKE 'path:%' END,
        'root_run_id', CASE WHEN asked.parent_run_id IS NOT NULL AND identity.page_memory_run_owned(p_owner_ref, asked.root_run_id) THEN asked.root_run_id END,
        'members', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', membership.run_id, 'parent_run_id', membership.parent_run_id)
            ORDER BY membership.run_id) FROM membership WHERE membership.asked_run_id = asked.run_id), '[]'::jsonb),
        'public_page_current', (SELECT core.current_publication_of_run(contribution.root_run_id) IS NOT DISTINCT FROM contribution.publication_ref
            FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = asked.run_id AND contribution.owner_ref = p_owner_ref))
        ORDER BY asked.run_id) FROM asked), '[]'::jsonb),
    'web', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'run_id', counted.run_id,
        'searches', COALESCE((SELECT pg_catalog.jsonb_agg(search.outcome ORDER BY search.searched_at, search.search_id)
            FROM identity.web_search AS search WHERE search.run_id = counted.run_id), '[]'::jsonb),
        'readings', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('page_id', reading.page_id, 'maker', reading.maker, 'outcome', reading.outcome)
            ORDER BY reading.page_id, reading.reader) FROM identity.web_reading AS reading WHERE reading.run_id = counted.run_id), '[]'::jsonb))
        ORDER BY counted.run_id)
      FROM counted WHERE identity.page_memory_run_owned(p_owner_ref, counted.run_id)), '[]'::jsonb),
    'tries', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', grouped.run_id, 'actor_ref', grouped.actor_ref,
        'maker', grouped.maker, 'count', grouped.count, 'first_attempt', grouped.first_attempt) ORDER BY grouped.first_attempt)
      FROM (SELECT tries.run_id, tries.actor_ref, tries.maker, pg_catalog.count(*) AS count, pg_catalog.min(tries.attempt_id::text) AS first_attempt
        FROM tries GROUP BY tries.run_id, tries.actor_ref, tries.maker) AS grouped), '[]'::jsonb))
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
  -- Every table read with the owner's rights, by the function itself or through the helpers that run as their caller (core.run_is_owned_by
  -- reads core.run_ownership_event, identity."user" and core.run; identity.page_memory_run_owned reads core.run_ownership_event,
  -- identity."user" and serve.private_run_erasure_tombstone): the owner may read it, and row security hides none of its rows from the
  -- owner (the table has none, or the owner passes it, or owns the table and it is not forced on its owner); else the function would
  -- count less than the page and say so to nobody. And every function it calls, the owner may run.
  IF EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.investigation_member', 'identity.investigation', 'identity.public_contribution',
        'identity.web_search', 'identity.web_reading', 'ledger.ledger_entry', 'ledger.raw_artifact', 'core.run', 'core.run_ownership_event',
        'identity."user"', 'serve.private_run_erasure_tombstone']::regclass[]) AS t(rel)
      JOIN pg_catalog.pg_class AS c ON c.oid = t.rel
      WHERE NOT pg_catalog.has_table_privilege(v_owner, t.rel, 'SELECT')
        OR (c.relrowsecurity
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = v_owner AND (r.rolsuper OR r.rolbypassrls))
          AND (pg_catalog.pg_get_userbyid(c.relowner) <> v_owner OR c.relforcerowsecurity)))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.request_owner_matches(uuid)', 'identity.page_memory_run_owned(uuid,uuid)',
        'core.current_publication_of_run(uuid)', 'core.run_is_owned_by(uuid,uuid,text)',
        'evaluator.ledger_entry_is_authenticated_scope(uuid)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_owner, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='OWN_RUN_TOTALS_OWNER_UNABLE';
  END IF;
END
$own_run_totals_owner$;

REVOKE ALL ON FUNCTION identity.read_own_run_totals(uuid,uuid[])
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The answer list, on the API's request login, as 0132's and 0133's run-keyed readers.
GRANT EXECUTE ON FUNCTION identity.read_own_run_totals(uuid,uuid[]) TO debateai_runtime;
