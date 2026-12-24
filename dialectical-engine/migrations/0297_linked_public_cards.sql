-- 0297 · Several cards of a public debate in one dig, and which cards are being dug (migrations/lineage/README.md "Several cards of a
-- public debate in one dig, and which cards are being dug (0297)").
--
-- Plain words. On a public debate a dig on a card under the main question adds one path, named after its card (0202). From this step one
-- dig may be made of two to four such cards that a person linked: it adds ONE path, named after the first of them, and the others are
-- recorded beside it, so each of the linked cards is taken while the dig works and gone once its path is on the page. And two presses in the
-- same instant no longer both start: the cards are held before anything is charged, under the public tree's lock, so one press has them
-- and the other is told which card is not free. This step adds:
--   identity.public_card_hold        the cards of a Start that has not joined yet: the run it is for (its id chosen by the API before the
--                                    run is made), the person, the debate and the cards. The join takes the rows away, and so does a Start
--                                    that ends without a run. A hold nobody took away stops counting after ten minutes.
--   identity.public_dig_also_card    the second to fourth card of a dig made of several, in their order. Goes with its contribution.
--   identity.hold_public_cards       every card free, or none held: HELD; NOT_PUBLIC; CARD_TAKEN with the first card that is not free.
--   identity.join_public_cards       0147's join on the first card's reference, with the others recorded in the same transaction. A run
--                                    whose hold stands joins; one with no hold joins only if every card is free (CARD_TAKEN otherwise).
--   identity.release_public_cards    a Start that made no contribution gives its cards back.
--   identity.read_public_cards       every card that is not free with how far its dig got, and beside each row of the page a dig of several
--                                    cards wrote, those cards, for Start's first check and for the page. References only: no run, no
--                                    account, no text.
--   identity.count_public_dig_cards  how many cards a dig was made of: a number, which the page's copy of its path keeps. After the account of
--                                    the dig's person is deleted the page's read no longer gives which cards; their rows stay, with no owner.
--   identity.read_live_card_marks    for the pages that stay open: a mark that moves exactly when the held cards of a debate do.
--   identity.read_data_export_linked_cards  the other cards of the person's own digs, for their data export.
--   identity.public_cards_taken      the one rule all of them read; with public_cards_now, public_card_list_valid and the other table's
--                                    guard, a helper no login runs.
-- A card is taken by 0202's rule, word for word, for every card of the dig: DIGGING while a dig on it has no decided result, its run
-- belongs to a live account, its own debate has not failed, it is not paused at the month wall and no review took it out; so a dig that
-- waits in line holds its cards, and one that failed, was paused, was kept private or was taken off by a review frees them all, and holds
-- them again if it goes on. ARRIVING while an allowed dig's path is about to reach the page, DUG once it is there (0202 calls both DUG).
--
-- Who may call what. No login has a right on the two tables. The API's billing role, in the person's own request: the hold, the join and
-- the release. The page's read is debateai_runtime's, as the page's other readers. The mark and the count are the cross-account
-- marker's (debateai_rls_all_accounts), as 0276's. The export's read is the export worker's (debateai_data_export_worker), behind 0128's lease gate.
--
-- Not in the person's export: a hold, which lives for the seconds of a Start.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          two new tables and eleven new functions, which the release before never touches; no column, trigger, earlier function or
--                   grant of an earlier object changes. That release sees a joined dig as a dig on its first card alone, so it may let
--                   somebody dig one of the others: a second path, and nothing lost. The API offers linking only once it is gone.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT the new tables.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, each trigger dropped if it exists and created again, and
-- CREATE OR REPLACE of names no earlier migration defines.

-- 1. The cards of a Start that has not joined yet ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.public_card_hold (
  run_id uuid NOT NULL,
  card_no smallint NOT NULL CONSTRAINT public_card_hold_no_check CHECK (card_no BETWEEN 1 AND 4),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  position_ref text NOT NULL CONSTRAINT public_card_hold_position_check CHECK (position_ref ~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9])$' AND length(position_ref) <= 150),
  held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, card_no),
  CONSTRAINT public_card_hold_once UNIQUE (run_id, position_ref)
);
CREATE INDEX IF NOT EXISTS public_card_hold_publication ON identity.public_card_hold (publication_ref);
CREATE INDEX IF NOT EXISTS public_card_hold_owner ON identity.public_card_hold (owner_ref);
SELECT core.install_truncate_guard('identity.public_card_hold');
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_card_hold;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_card_hold FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The other cards of a dig made of several -----------------------------------------------------------------------------------------
-- card_no 2 to 4: the first card is the contribution's own position_ref.
CREATE TABLE IF NOT EXISTS identity.public_dig_also_card (
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  card_no smallint NOT NULL CONSTRAINT public_dig_also_card_no_check CHECK (card_no BETWEEN 2 AND 4),
  position_ref text NOT NULL CONSTRAINT public_dig_also_card_position_check CHECK (position_ref ~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9])$' AND length(position_ref) <= 150),
  PRIMARY KEY (dig_run_id, card_no),
  CONSTRAINT public_dig_also_card_once UNIQUE (dig_run_id, position_ref)
);
SELECT core.install_truncate_guard('identity.public_dig_also_card');
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_dig_also_card;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_dig_also_card FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();
-- A row goes only with its contribution: a delete is the cascade's alone (from inside another trigger), as 0206's.
CREATE OR REPLACE FUNCTION identity.guard_public_dig_also_card() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_delete ON identity.public_dig_also_card;
CREATE TRIGGER guard_delete BEFORE DELETE ON identity.public_dig_also_card FOR EACH ROW EXECUTE FUNCTION identity.guard_public_dig_also_card();

-- 3. The one rule --------------------------------------------------------------------------------------------------------------------
-- Every card of a debate that is not free, once for each dig or hold that has it: that run, and the card's place in it. Nothing for a debate
-- that is not public now. A helper no login runs.
CREATE OR REPLACE FUNCTION identity.public_cards_taken(p_publication_ref uuid) RETURNS TABLE(run_id uuid, card_no smallint, card_ref text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH debate AS MATERIALIZED (
    SELECT found.run_id FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS found
    WHERE found.run_id IS NOT NULL AND core.run_is_published(found.run_id, p_publication_ref)
  ), dig AS (
    SELECT contribution.dig_run_id, contribution.position_ref, contribution.outcome
    FROM debate JOIN identity.public_contribution AS contribution ON contribution.publication_ref = p_publication_ref
      AND contribution.parent_run_id = debate.run_id
    WHERE contribution.position_ref ~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9])$'
      AND (contribution.outcome IS NULL OR contribution.outcome = 'ALLOWED')
      AND NOT identity.public_review_dig_out(contribution.dig_run_id)
  ), standing AS (
    SELECT dig.dig_run_id, dig.position_ref, CASE WHEN dig.outcome IS NULL THEN
        CASE WHEN identity.web_evidence_run_owner(dig.dig_run_id) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = dig.dig_run_id AND work.state = 'FAILED')
          AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = dig.dig_run_id
            ORDER BY pause.event_no DESC LIMIT 1), false) THEN 'DIGGING' END
      ELSE (SELECT pg_catalog.max(CASE
            WHEN EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id AND copy.publication_ref = p_publication_ref
              AND NOT identity.public_review_row_off(p_publication_ref, copy.update_id, copy.dig_run_id, copy.update_seq)) THEN 'DUG'
            WHEN NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id)
              AND NOT EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = turn.update_id) THEN 'ARRIVING' END)
          FROM identity.path_update_turn AS turn JOIN identity.path_update AS own ON own.update_id = turn.update_id AND own.outcome <> 'FAILED'
          WHERE turn.run_id = dig.dig_run_id AND turn.kind = 'PUBLIC_DIG'
            AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
              WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt)) END AS state
    FROM dig
  ), card AS (
    SELECT standing.dig_run_id, 1::smallint, standing.position_ref, standing.state FROM standing
    UNION ALL SELECT standing.dig_run_id, also.card_no, also.position_ref, standing.state
      FROM standing JOIN identity.public_dig_also_card AS also ON also.dig_run_id = standing.dig_run_id
    UNION ALL SELECT hold.run_id, hold.card_no, hold.position_ref, 'DIGGING'
      FROM debate JOIN identity.public_card_hold AS hold ON hold.publication_ref = p_publication_ref
      WHERE hold.held_at > pg_catalog.clock_timestamp() - interval '10 minutes'
  )
  SELECT card.* FROM card WHERE card.state IS NOT NULL
$$;

-- Each of those cards once, at the furthest any dig on it got: DUG, then ARRIVING, then DIGGING. A helper no login runs.
CREATE OR REPLACE FUNCTION identity.public_cards_now(p_publication_ref uuid) RETURNS TABLE(card_ref text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT taken.card_ref, CASE WHEN pg_catalog.bool_or(taken.state = 'DUG') THEN 'DUG' WHEN pg_catalog.bool_or(taken.state = 'ARRIVING') THEN 'ARRIVING' ELSE 'DIGGING' END
  FROM identity.public_cards_taken(p_publication_ref) AS taken GROUP BY taken.card_ref
$$;

-- 4. Start's three steps, on the billing role, in the person's own request --------------------------------------------------------------
-- One to four cards of a public debate, each named once, or 22023.
CREATE OR REPLACE FUNCTION identity.public_card_list_valid(p_position_refs text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.array_ndims(p_position_refs) = 1 AND pg_catalog.cardinality(p_position_refs) BETWEEN 1 AND 4
    AND (SELECT pg_catalog.count(DISTINCT card.ref) = pg_catalog.cardinality(p_position_refs)
        AND pg_catalog.bool_and(card.ref ~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9])$' AND pg_catalog.length(card.ref) <= 150)
      FROM pg_catalog.unnest(p_position_refs) AS card(ref)), false)
$$;

-- p_run_id: the id of the run the API makes next for this dig, chosen by the server (never by the page) and given to the run's creation.
CREATE OR REPLACE FUNCTION identity.hold_public_cards(p_owner_ref uuid, p_publication_ref uuid, p_run_id uuid, p_position_refs text[])
RETURNS TABLE(outcome text, card_ref text, card_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_run_id IS NULL OR NOT identity.public_card_list_valid(p_position_refs) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARDS_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  -- The run is to be made after this hold: an id a run or a hold already has is no new run's.
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM identity.public_card_hold AS hold WHERE hold.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARDS_INVALID';
  END IF;
  v_root := core.run_of_publication(p_publication_ref);
  IF v_root IS NULL OR NOT core.run_is_published(v_root, p_publication_ref) THEN
    RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::text, NULL::text; RETURN;
  END IF;
  DELETE FROM identity.public_card_hold AS hold WHERE hold.publication_ref = p_publication_ref
    AND hold.held_at <= pg_catalog.clock_timestamp() - interval '10 minutes';
  RETURN QUERY SELECT 'CARD_TAKEN'::text, taken.card_ref, CASE taken.state WHEN 'DIGGING' THEN 'DIGGING' ELSE 'DUG' END
    FROM pg_catalog.unnest(p_position_refs) WITH ORDINALITY AS asked(ref, place)
      JOIN identity.public_cards_now(p_publication_ref) AS taken ON taken.card_ref = asked.ref
    ORDER BY asked.place LIMIT 1;
  IF FOUND THEN RETURN; END IF;
  INSERT INTO identity.public_card_hold (run_id, card_no, owner_ref, publication_ref, position_ref)
    SELECT p_run_id, asked.place, p_owner_ref, p_publication_ref, asked.ref FROM pg_catalog.unnest(p_position_refs) WITH ORDINALITY AS asked(ref, place);
  RETURN QUERY SELECT 'HELD'::text, NULL::text, NULL::text;
END;
$$;

-- 0147's outcomes, and CARD_TAKEN. The hold decides, not its age: a run charged for these cards is never turned away because Start was slow.
CREATE OR REPLACE FUNCTION identity.join_public_cards(p_owner_ref uuid, p_publication_ref uuid, p_parent_run_id uuid, p_child_run_id uuid, p_position_refs text[])
RETURNS TABLE(outcome text, dig_level integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_joined record;
  v_held boolean;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_child_run_id IS NULL OR NOT identity.public_card_list_valid(p_position_refs) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARDS_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  v_held := COALESCE((SELECT pg_catalog.array_agg(hold.position_ref ORDER BY hold.card_no) = p_position_refs FROM identity.public_card_hold AS hold
    WHERE hold.run_id = p_child_run_id AND hold.owner_ref = p_owner_ref AND hold.publication_ref = p_publication_ref), false);
  IF NOT v_held AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_child_run_id)
    AND EXISTS (SELECT 1 FROM identity.public_cards_taken(p_publication_ref) AS taken WHERE taken.card_ref = ANY(p_position_refs)) THEN
    RETURN QUERY SELECT 'CARD_TAKEN'::text, NULL::integer; RETURN;
  END IF;
  SELECT joined.outcome, joined.dig_level INTO v_joined
    FROM identity.join_public_tree(p_owner_ref, p_publication_ref, p_parent_run_id, p_child_run_id, p_position_refs[1]) AS joined;
  IF v_joined.outcome = 'JOINED' THEN
    INSERT INTO identity.public_dig_also_card (dig_run_id, card_no, position_ref)
      SELECT p_child_run_id, asked.place, asked.ref FROM pg_catalog.unnest(p_position_refs) WITH ORDINALITY AS asked(ref, place) WHERE asked.place > 1;
  END IF;
  DELETE FROM identity.public_card_hold AS hold WHERE hold.run_id = p_child_run_id AND hold.owner_ref = p_owner_ref;
  RETURN QUERY SELECT v_joined.outcome::text, v_joined.dig_level::integer;
END;
$$;

-- A Start that ended without a contribution gives its cards back. RELEASED or NONE.
CREATE OR REPLACE FUNCTION identity.release_public_cards(p_owner_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARDS_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  DELETE FROM identity.public_card_hold AS hold WHERE hold.run_id = p_run_id AND hold.owner_ref = p_owner_ref;
  RETURN CASE WHEN FOUND THEN 'RELEASED' ELSE 'NONE' END;
END;
$$;

-- 5. What a page shows of the cards --------------------------------------------------------------------------------------------------
-- {"cards": [{"card", "state"}, ...], "joined": {"<row>": [card, card, ...], ...}}: every card that is not free, and, for each row of the
-- page that a dig of several cards wrote, that dig's cards in their order, the one that names the path first. A row is named by its public
-- reference (0149), as the page's own read names it: two digs can land on one path, and each says its own cards. Null: not public now.
CREATE OR REPLACE FUNCTION identity.read_public_cards(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object(
    'cards', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('card', now.card_ref, 'state', now.state) ORDER BY now.card_ref)
      FROM identity.public_cards_now(p_publication_ref) AS now), '[]'::jsonb),
    'joined', COALESCE((SELECT pg_catalog.jsonb_object_agg(reference.public_ref, dig.cards) FROM (
        SELECT taken.run_id, pg_catalog.jsonb_agg(taken.card_ref ORDER BY taken.card_no) AS cards
        FROM identity.public_cards_taken(p_publication_ref) AS taken GROUP BY taken.run_id HAVING pg_catalog.count(*) > 1) AS dig
      JOIN identity.public_debate_update AS copy ON copy.publication_ref = p_publication_ref AND copy.dig_run_id = dig.run_id AND copy.kind = 'PATH'
      JOIN identity.public_update_ref AS reference ON reference.update_id = copy.update_id), '{}'::jsonb))
  FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS debate
  WHERE debate.run_id IS NOT NULL AND core.run_is_published(debate.run_id, p_publication_ref)
$$;

-- How many cards the dig was made of, 1 for a dig on one place; null when it is on no public debate. The page's sweep asks it when it copies
-- the dig's path, on the API's system login, and the copy keeps the number: after the account of the dig's person is deleted the page's read no
-- longer gives which cards; their rows stay, with no owner.
CREATE OR REPLACE FUNCTION identity.count_public_dig_cards(p_dig_run_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT 1 + (SELECT pg_catalog.count(*) FROM identity.public_dig_also_card AS also WHERE also.dig_run_id = contribution.dig_run_id)::integer
  FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_dig_run_id
$$;

-- One row for each asked debate: the digest of its cards whose path is not on the page yet, which is what a page says is being dug, so it
-- moves when, and only when, that list does. A path that reaches the page moves 0276's mark by itself.
CREATE OR REPLACE FUNCTION identity.read_live_card_marks(p_publication_refs uuid[]) RETURNS TABLE(publication_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT asked.ref, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(COALESCE((SELECT pg_catalog.string_agg(held.card_ref, ' ' ORDER BY held.card_ref)
      FROM identity.public_cards_now(asked.ref) AS held WHERE held.state <> 'DUG'), ''), 'UTF8')), 'hex')
  FROM (SELECT DISTINCT one.ref FROM pg_catalog.unnest(p_publication_refs) AS one(ref)) AS asked WHERE asked.ref IS NOT NULL
$$;

-- 6. The person's export -------------------------------------------------------------------------------------------------------------
-- The leased export's account (0128's gate refuses a wrong worker or lease): the second to fourth card of each of their own digs, beside the
-- contribution the export already names by its first card.
CREATE OR REPLACE FUNCTION identity.read_data_export_linked_cards(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN pg_catalog.jsonb_build_object('also_cards', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', also.dig_run_id,
      'card_no', also.card_no, 'position_ref', also.position_ref) ORDER BY also.dig_run_id, also.card_no)
    FROM identity.public_dig_also_card AS also JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = also.dig_run_id
    WHERE contribution.owner_ref = v_owner_ref), '[]'::jsonb));
END;
$$;

-- 7. Owners and grants ---------------------------------------------------------------------------------------------------------------
-- Everything is kept by the owner of 0137's contributions, which owns 0147's join; the step refuses to apply where that owner could not read
-- what the rule reads or run what it runs.
-- n1: reviewed sets the owner of the two tables and eleven functions this step creates and checks what that owner may read and run; the release before never touches them
DO $linked_public_cards_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass;
  FOREACH v_name IN ARRAY ARRAY['identity.public_card_hold', 'identity.public_dig_also_card'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.guard_public_dig_also_card()', 'identity.public_cards_taken(uuid)', 'identity.public_cards_now(uuid)',
    'identity.public_card_list_valid(text[])',
    'identity.hold_public_cards(uuid,uuid,uuid,text[])', 'identity.join_public_cards(uuid,uuid,uuid,uuid,text[])', 'identity.release_public_cards(uuid,uuid)',
    'identity.read_public_cards(uuid)', 'identity.count_public_dig_cards(uuid)', 'identity.read_live_card_marks(uuid[])', 'identity.read_data_export_linked_cards(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.public_contribution', 'identity.path_update_turn', 'identity.path_update',
        'identity.public_debate_update', 'identity.public_update_ref', 'identity.public_page_skip', 'identity."user"', 'core.work_item', 'identity.run_pause_event', 'core.run']::regclass[]) AS t(rel)
      WHERE NOT pg_catalog.has_table_privilege(v_owner, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.web_evidence_run_owner(uuid)', 'identity.public_review_dig_out(uuid)',
        'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'core.run_is_published(uuid,uuid)', 'core.run_of_publication(uuid)',
        'identity.request_owner_matches(uuid)', 'identity.data_export_lease_user(uuid,uuid)', 'identity.join_public_tree(uuid,uuid,uuid,uuid,text)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_owner, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='LINKED_PUBLIC_CARDS_OWNER_UNABLE';
  END IF;
END
$linked_public_cards_owner$;

REVOKE ALL ON identity.public_card_hold, identity.public_dig_also_card
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION identity.guard_public_dig_also_card(), identity.public_cards_taken(uuid), identity.public_cards_now(uuid), identity.public_card_list_valid(text[]),
  identity.hold_public_cards(uuid,uuid,uuid,text[]), identity.join_public_cards(uuid,uuid,uuid,uuid,text[]), identity.release_public_cards(uuid,uuid),
  identity.read_public_cards(uuid), identity.count_public_dig_cards(uuid), identity.read_live_card_marks(uuid[]), identity.read_data_export_linked_cards(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
-- The asks route, on the API's request login, as 0147's join.
GRANT EXECUTE ON FUNCTION identity.hold_public_cards(uuid,uuid,uuid,text[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.join_public_cards(uuid,uuid,uuid,uuid,text[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.release_public_cards(uuid,uuid) TO debateai_billing_runtime;
-- The public page's read, as 0206's identity.read_public_debate_report_outcomes.
GRANT EXECUTE ON FUNCTION identity.read_public_cards(uuid) TO debateai_runtime;
-- The marks, read across debates on the API's system login, as 0276's.
GRANT EXECUTE ON FUNCTION identity.read_live_card_marks(uuid[]) TO debateai_rls_all_accounts;
-- The count, asked by the public page's sweep on the same login.
GRANT EXECUTE ON FUNCTION identity.count_public_dig_cards(uuid) TO debateai_rls_all_accounts;
-- The person's export, as 0261's identity.read_data_export_run_ends.
GRANT EXECUTE ON FUNCTION identity.read_data_export_linked_cards(uuid,uuid) TO debateai_data_export_worker;
