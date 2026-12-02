-- 0202 · One dig per card under a public debate's main question (migrations/lineage/README.md "One dig per card under a public
-- debate's main question (0202)").
--
-- Plain words. On a public debate a dig on a card under the main question ("what would change the answer", an objection, a path
-- left out before Start) adds one new path to the page, named after its card ("added:w", "added:o:3", "added:more-kp07"). One
-- card adds one path: once a dig on the card is running, or its path is on the page, nobody may start another dig on that card,
-- and people dig the new path instead. The API's request login cannot see another person's dig, so this step adds one definer:
--   identity.read_public_card_state   for one publication and one card reference: FREE, DIGGING or DUG; null when the
--                                     publication is not public now or the reference names no card (only the three kinds the
--                                     contract's publicAddedPathRefOf makes). Nothing else: no run, no account, no text. The asks
--                                     route reads it before anything is charged, and refuses a press on a card that is not FREE.
-- A card dig joins as every public dig joins, with 0147's identity.join_public_tree under the debate itself, on the card's reference.
-- Two presses in the same instant both read FREE and both join: the first allowed adds the path, the later one changes it through the
-- path's line, as any later dig on a path does, and each person's dig reaches the page.
-- A card is DIGGING while a dig joined on its reference under the debate itself has no decided result, its run still belongs to a
-- live account, its own debate has not failed, it is not paused at the month wall and no review took it out. It is DUG while such a
-- dig is allowed, no review took it out, and its own rewrite of the path (its newest step-0 row, 0196) is on the page or about to
-- be: the page's copy of that row is there and the page shows it (0150's identity.public_review_row_off, the rule the page's reader
-- uses), or no copy is there yet and none was given up on (0147's identity.public_page_skip). A dig the check kept private, one a
-- review took out, one whose own debate failed, one settled UNAVAILABLE, and an allowed one whose row the page hides or will never
-- copy free the card. A failed dig a later release reopens (0196) is undecided again, and holds the card again from then on; a
-- second dig admitted meanwhile writes on the same path after it, through the path's line. A paused dig frees the card: it goes on
-- in the next month and then writes on the same path too, through the line.
--
-- Who may call it. EXECUTE is the API's billing role's alone (debateai_billing_runtime), as for 0147's join and its read of a
-- dig's parent: the asks route calls it on the request login.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new function, which the release before never calls; no table, no column, no earlier
--                   function and no grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: it reads 0137's identity.public_contribution, which no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- One card under a public debate's main question: FREE, DIGGING or DUG; null when the debate is not public now or the reference
-- names no card. The reference check is the contract's: "added:" and what would change the answer ("w"), an objection by its place
-- ("o:<n>", no leading zero) or a path left out before Start ("more-" and the start menu's item, kp00 to kp59), at most 150 long.
CREATE OR REPLACE FUNCTION identity.read_public_card_state(p_publication_ref uuid, p_position_ref text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_publication_ref IS NULL OR p_position_ref IS NULL OR pg_catalog.length(p_position_ref) > 150
      OR p_position_ref !~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9])$' THEN NULL
    WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL
    WHEN EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
        JOIN identity.path_update_turn AS turn ON turn.run_id = contribution.dig_run_id AND turn.kind = 'PUBLIC_DIG'
        JOIN identity.path_update AS own ON own.update_id = turn.update_id AND own.outcome <> 'FAILED'
      WHERE contribution.publication_ref = p_publication_ref AND contribution.parent_run_id = debate.run_id AND contribution.position_ref = p_position_ref
        AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
          WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt)
        AND (EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id AND copy.publication_ref = p_publication_ref
              AND NOT identity.public_review_row_off(p_publication_ref, copy.update_id, copy.dig_run_id, copy.update_seq))
          OR (NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id)
            AND NOT EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = turn.update_id)))) THEN 'DUG'
    WHEN EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.publication_ref = p_publication_ref AND contribution.parent_run_id = debate.run_id AND contribution.position_ref = p_position_ref
        AND contribution.outcome IS NULL AND identity.web_evidence_run_owner(contribution.dig_run_id) IS NOT NULL
        AND NOT identity.public_review_dig_out(contribution.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = contribution.dig_run_id AND work.state = 'FAILED')
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = contribution.dig_run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)) THEN 'DIGGING'
    ELSE 'FREE' END
  FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS debate
$$;

-- Owned by the owner of 0147's join and 0137's contributions (0115's export owner); the step refuses to apply where that owner could
-- not read what the read reads or run what it runs, so it never meets a table or function it cannot use.
-- n1: reviewed sets the owner of the one function this step creates and checks what that owner may read and run; the release before never calls it
DO $public_card_dig_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_card_state(uuid,text) OWNER TO %I', v_owner);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.path_update_turn', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.path_update', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_debate_update', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_page_skip', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.run_pause_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_CARD_DIG_OWNER_UNABLE';
  END IF;
END
$public_card_dig_owner$;

REVOKE ALL ON FUNCTION identity.read_public_card_state(uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The asks route, on the API's request login, as 0147's read of a dig's parent and its join.
GRANT EXECUTE ON FUNCTION identity.read_public_card_state(uuid,text) TO debateai_billing_runtime;
