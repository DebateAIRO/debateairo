-- 0277 · What an open page is told the moment it changes (migrations/lineage/README.md "What an open page is told the moment it changes (0277)").
--
-- Plain words. A page that stays open holds one line to the server, and the line says "read again" when what the page shows has changed.
-- To know that, the API looks every few seconds at a MARK: a digest of what a page is made of, which is another one exactly when the page
-- would read differently. This step adds the reads of those marks and one read of a sign-in, and nothing else:
--   identity.read_live_public_marks   for public debates: is each one public now, held for review, and the mark of what its page shows.
--   identity.read_live_own_marks      for accounts: the mark of each account's own list (its debates and digs, what waits, what is being
--                                     made public, the questions kept for later, its private copies).
--   identity.read_live_debate_marks   for one account's own debate each: the mark of that debate with its digs, and the public page it has.
--   identity.read_live_sessions       for sign-ins: which are still good, WITHOUT counting as a use, so an open page keeps nobody signed in.
-- Three helpers no login runs serve them: identity.live_page_mark, identity.live_private_things and identity.live_private_page.
-- Every mark is read from rows the product writes anyway, whichever release writes them. Digests only: no text, name or id comes out that
-- was not asked with. What digests a time fixes the time zone, because a time inside a digest must read the same on every connection.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          seven new functions, which the release before never calls; no table, column, index, trigger, earlier function or
--                   grant of an earlier object changes.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. The public page's mark ------------------------------------------------------------------------------------------------------
-- The digest of what the public read shows of a page and nothing it does not: the author's name, the contributions on the page with their
-- names, the newest main answer on it, the reports on it with their names and what the page says of their checks, the newest correction of
-- each place on it, whether the page says it was changed after a review, and whether its newest report is older than a change. So these move
-- nothing: a dig that is running, refused or private, a report being written or refused, a vote, a complaint, a team action with no result on
-- the page, a newer sealing of the same words, and an older main answer the page no longer shows. The rows a review took off the page are
-- left out by 0150's own rules, asked only of a debate that has a review step (p_stepped).
-- p_until_seq, p_until_at: the page as it was at that change and moment, with today's reviews, as a private copy shows it; null: as it is now.
-- A helper no login runs.
CREATE OR REPLACE FUNCTION identity.live_page_mark(p_publication_ref uuid, p_stepped boolean, p_until_seq integer, p_until_at timestamptz)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  WITH shown AS MATERIALIZED (
    SELECT page.update_id, page.update_seq, page.kind, page.recorded_at,
      (SELECT person.pseudonym FROM identity."user" AS person WHERE person.owner_ref = contribution.owner_ref) AS contributor
    FROM identity.public_debate_update AS page
      JOIN identity.public_update_ref AS reference ON reference.update_id = page.update_id
      LEFT JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = page.dig_run_id
    WHERE page.publication_ref = p_publication_ref
      AND (page.kind = 'MAIN_ANSWER' OR (page.position_ref IS NOT NULL AND contribution.dig_run_id IS NOT NULL))
      AND (p_until_seq IS NULL OR page.update_seq <= p_until_seq)
      AND NOT (p_stepped AND identity.public_review_row_off(p_publication_ref, page.update_id, page.dig_run_id, page.update_seq))
  ), main AS (
    SELECT shown.update_id, shown.update_seq FROM shown WHERE shown.kind = 'MAIN_ANSWER' ORDER BY shown.update_seq DESC LIMIT 1
  ), written AS MATERIALIZED (
    SELECT copy.report_id, copy.report_version, report.requested_at, report.outcome, report.answer_not_checked IS NOT NULL AS answer_not_checked,
      EXISTS (SELECT 1 FROM identity.public_report_story_not_checked AS unchecked WHERE unchecked.report_id = copy.report_id) AS story_not_checked,
      (SELECT person.pseudonym FROM identity."user" AS person WHERE person.owner_ref = report.writer_ref) AS writer
    FROM identity.public_debate_report AS copy JOIN identity.public_report AS report ON report.report_id = copy.report_id
    WHERE copy.publication_ref = p_publication_ref
      AND (p_until_at IS NULL OR pg_catalog.date_trunc('milliseconds', copy.recorded_at) <= pg_catalog.date_trunc('milliseconds', p_until_at))
      AND NOT (p_stepped AND identity.public_review_report_off(p_publication_ref, copy.report_id, report.requested_at))
  )
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    (SELECT person.pseudonym FROM identity."user" AS person WHERE person.owner_ref = (SELECT ownership.owner_ref
      FROM core.run_ownership_event AS ownership WHERE ownership.run_id = (SELECT snapshot.run_id FROM serve.publication_snapshot AS snapshot WHERE snapshot.publication_ref = p_publication_ref) ORDER BY ownership.at_seq DESC LIMIT 1)),
    (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(shown.update_seq, shown.contributor) ORDER BY shown.update_seq) FROM shown
      WHERE shown.kind <> 'MAIN_ANSWER'),
    (SELECT main.update_seq FROM main),
    (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(written.report_version, written.writer, written.outcome, written.story_not_checked,
      written.answer_not_checked) ORDER BY written.report_version) FROM written),
    (SELECT pg_catalog.max(shown.recorded_at) FROM shown) > (SELECT written.requested_at FROM written ORDER BY written.report_version DESC LIMIT 1),
    p_stepped AND EXISTS (SELECT 1 FROM identity.public_review_event AS step WHERE step.publication_ref = p_publication_ref
      AND step.action IN ('CORRECT','REMOVE_DIG','HIDE_REPORT')),
    (SELECT pg_catalog.jsonb_agg(newest.revision ORDER BY newest.revision) FROM (
      SELECT DISTINCT ON (correction.piece_kind, correction.piece_id, correction.pointer) correction.revision
      FROM identity.public_review_correction AS correction
      WHERE p_stepped AND correction.publication_ref = p_publication_ref AND (correction.piece_kind = 'SNAPSHOT'
        OR (correction.piece_kind = 'UPDATE' AND (correction.piece_id IN (SELECT shown.update_id FROM shown WHERE shown.kind <> 'MAIN_ANSWER')
          OR correction.piece_id IN (SELECT main.update_id FROM main)))
        OR (correction.piece_kind = 'REPORT' AND correction.piece_id IN (SELECT written.report_id FROM written)))
      ORDER BY correction.piece_kind, correction.piece_id, correction.pointer, correction.revision DESC) AS newest)
  )::text, 'UTF8')), 'hex')
$$;

-- One row for each asked publication that is public now, under this very reference; none for any other (private, deleted, never there),
-- which the caller cannot tell apart. HELD: hidden while the team looks at it; its mark is one fixed word, because the page then says one
-- fixed line, so what the team does meanwhile moves nothing.
CREATE OR REPLACE FUNCTION identity.read_live_public_marks(p_publication_refs uuid[])
RETURNS TABLE(publication_ref uuid, state text, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT asked.ref, CASE WHEN review.held THEN 'HELD' ELSE 'SHOWN' END,
    CASE WHEN review.held THEN 'HELD' ELSE identity.live_page_mark(asked.ref, review.stepped, NULL, NULL) END
  FROM (SELECT DISTINCT one.ref FROM pg_catalog.unnest(p_publication_refs) AS one(ref)) AS asked
    JOIN serve.publication_snapshot AS snapshot ON snapshot.publication_ref = asked.ref
    CROSS JOIN LATERAL (SELECT event.state, event.publication_ref FROM core.run_visibility_event AS event
      WHERE event.run_id = snapshot.run_id ORDER BY event.at_seq DESC LIMIT 1) AS latest
    CROSS JOIN LATERAL (SELECT identity.public_review_held(asked.ref) AS held,
      EXISTS (SELECT 1 FROM identity.public_review_event AS step WHERE step.publication_ref = asked.ref) AS stepped) AS review
  WHERE latest.state = 'PUBLISHED' AND latest.publication_ref = asked.ref
$$;

-- 2. What a person keeps private on a public debate -----------------------------------------------------------------------------
-- Every run of the person's kept beside a public debate, as the list of private copies counts them: a dig of the copy they have (DIG) or of
-- one they deleted (LEFT), a dig kept apart (STRAY), a place reserved whose run was made (RESERVED), and a place reserved within the hour,
-- which the list shows as waiting (WAITING). Read by the person's own index of each table. A helper no login runs.
CREATE OR REPLACE FUNCTION identity.live_private_things(p_owner_ref uuid) RETURNS TABLE(publication_ref uuid, kind text, run_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT copy.publication_ref, CASE WHEN copy.deleted_at IS NULL THEN 'DIG' ELSE 'LEFT' END, dig.dig_run_id
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id WHERE dig.owner_ref = p_owner_ref
  UNION ALL SELECT stray.publication_ref, 'STRAY', stray.run_id FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref
  UNION ALL SELECT made.publication_ref, 'RESERVED', made.run_id FROM held_copy.reservation AS made WHERE made.owner_ref = p_owner_ref
    AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = made.run_id)
  UNION ALL SELECT waiting.publication_ref, 'WAITING', waiting.run_id FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
    AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'
$$;

-- What the person is told of one such page and of their copy of it, by the copy's own rules (0256, 0265, 0269): the page's state now, the
-- copy with its version and whether a dig of it still works, what a review did to it (how many digs it hid, whether it changed the text,
-- when the page was closed for good and the day the copy goes), which of its digs are hidden, and the newest correction of the question the
-- list names it by, once the page is open again. The review's part is worked out only for a page that has a review step or is closed. A
-- helper no login runs.
CREATE OR REPLACE FUNCTION identity.live_private_page(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT pg_catalog.jsonb_build_array(page.state, mine.copy_id, mine.version, mine.copy_id IS NOT NULL AND held_copy.copy_running(mine.copy_id),
    CASE WHEN mine.copy_id IS NULL THEN CASE WHEN page.state = 'TAKEN_DOWN' THEN held_copy.person_page_facts(p_owner_ref, p_publication_ref) END
      WHEN page.stepped OR page.state = 'TAKEN_DOWN' THEN held_copy.review_facts(mine.copy_id, page.state)
      ELSE '{"hidden_by_review":0,"changed_by_review":false}'::jsonb END,
    CASE WHEN mine.copy_id IS NOT NULL AND page.stepped THEN (SELECT pg_catalog.jsonb_agg(hidden.dig_run_id ORDER BY hidden.dig_run_id)
      FROM held_copy.hidden_digs(mine.copy_id) AS hidden) END,
    CASE WHEN page.state = 'OPEN' AND page.stepped THEN (SELECT pg_catalog.max(correction.revision) FROM identity.public_review_correction AS correction
      WHERE correction.publication_ref = p_publication_ref AND correction.piece_kind = 'SNAPSHOT' AND correction.pointer = '/question') END)
  FROM (SELECT held_copy.page_state(p_publication_ref) AS state,
      EXISTS (SELECT 1 FROM identity.public_review_event AS step WHERE step.publication_ref = p_publication_ref) AS stepped) AS page
    LEFT JOIN held_copy.copy AS mine ON mine.owner_ref = p_owner_ref AND mine.publication_ref = p_publication_ref AND mine.deleted_at IS NULL
$$;

-- 3. The account's own list ------------------------------------------------------------------------------------------------------
-- One row for each asked account. The mark holds, for each debate and dig the account owns now: the states of its work and its newest
-- failure, whether it waits and for what, its answers, whether it is gone from the list (deleted, removed or replaced) or was ended, its
-- month pause, whether it is public or held, and what the checks before that said; then what is being made public, the questions kept for
-- later, what became of the account's digs of public debates, and what it keeps private on public debates, with what a review did to it. A
-- claim's deadline, which moves all the time while a debate runs, is not in it, and neither are the running debate's own events, which have
-- a line of their own. A dig by someone else moves nothing here.
CREATE OR REPLACE FUNCTION identity.read_live_own_marks(p_owner_refs uuid[])
RETURNS TABLE(owner_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT asked.ref, (
    WITH mine AS MATERIALIZED (
      SELECT DISTINCT held.run_id FROM core.run_ownership_event AS held WHERE held.owner_ref = asked.ref
        AND NOT EXISTS (SELECT 1 FROM core.run_ownership_event AS later WHERE later.run_id = held.run_id AND later.at_seq > held.at_seq)
    )
    SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(mine.run_id,
          EXISTS (SELECT 1 FROM core.run_supersession AS replaced WHERE replaced.old_run_id = mine.run_id)
            OR EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS leaving WHERE leaving.run_id = mine.run_id)
            OR EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = mine.run_id)
            OR EXISTS (SELECT 1 FROM serve.synthesis_check_removal_request AS removed WHERE removed.run_id = mine.run_id)
            OR EXISTS (SELECT 1 FROM identity.synthesis_check_erasure_binding AS bound WHERE bound.run_id = mine.run_id),
          EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = mine.run_id),
          (SELECT pg_catalog.max(answer.sealed_at_seq) FROM serve.answer AS answer WHERE answer.run_id = mine.run_id),
          (SELECT CASE WHEN event.state = 'PUBLISHED' THEN CASE WHEN identity.public_review_held(event.publication_ref) THEN 'HELD' ELSE 'PUBLIC' END ELSE event.state END
            FROM core.run_visibility_event AS event WHERE event.run_id = mine.run_id ORDER BY event.at_seq DESC LIMIT 1)
        ) ORDER BY mine.run_id) FROM mine),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(work) ORDER BY work.run_id, work.state) FROM (
        SELECT item.run_id, item.state, pg_catalog.count(*) AS items, pg_catalog.max(item.failed_at) AS failed_at
        FROM mine JOIN core.work_item AS item ON item.run_id = mine.run_id GROUP BY item.run_id, item.state) AS work),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(waiting.run_id,
          (SELECT why.waits_for FROM core.run_wait_reason AS why WHERE why.run_id = waiting.run_id ORDER BY why.recorded_at DESC, why.reason_id DESC LIMIT 1))
          ORDER BY waiting.run_id)
        FROM mine JOIN core.run_wait AS waiting ON waiting.run_id = mine.run_id
        WHERE NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = waiting.run_id)),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(paused.run_id, paused.event_no) ORDER BY paused.run_id) FROM (
        SELECT pause.run_id, pg_catalog.max(pause.event_no) AS event_no FROM identity.run_pause_event AS pause
        WHERE pause.owner_ref = asked.ref GROUP BY pause.run_id) AS paused),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(checked.run_id, checked.checks) ORDER BY checked.run_id) FROM (
        SELECT result.run_id, pg_catalog.count(*) AS checks FROM mine JOIN serve.synthesis_check_result AS result ON result.run_id = mine.run_id
        GROUP BY result.run_id) AS checked),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(request.review_ref, decision.outcome) ORDER BY request.review_ref)
        FROM mine JOIN serve.answer AS answer ON answer.run_id = mine.run_id
          JOIN serve.publication_review_request AS request ON request.answer_id = answer.answer_id
          LEFT JOIN serve.publication_review_decision AS decision ON decision.review_ref = request.review_ref),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(asking.run_id, asking.asked_at, asking.tries, asking.outcome, asking.ended_seen_at IS NOT NULL)
          ORDER BY asking.run_id) FROM identity.publish_wait AS asking WHERE asking.owner_ref = asked.ref),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(kept.saved_question_id, kept.revision) ORDER BY kept.saved_question_id)
        FROM identity.saved_question AS kept WHERE kept.owner_ref = asked.ref),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(dig.dig_run_id, dig.outcome, dig.checked_at) ORDER BY dig.dig_run_id)
        FROM identity.public_contribution AS dig WHERE dig.owner_ref = asked.ref),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(page.publication_ref, page.things, identity.live_private_page(asked.ref, page.publication_ref))
          ORDER BY page.publication_ref)
        FROM (SELECT thing.publication_ref, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(thing.kind, thing.run_id) ORDER BY thing.kind, thing.run_id) AS things
          FROM identity.live_private_things(asked.ref) AS thing GROUP BY thing.publication_ref) AS page),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(ending.run_id, ending.round, ending.outcome) ORDER BY ending.run_id, ending.round)
        FROM held_copy.dig_end AS ending WHERE ending.owner_ref = asked.ref),
      (SELECT pg_catalog.count(*) FROM held_copy.finished AS done WHERE done.owner_ref = asked.ref)
    )::text, 'UTF8')), 'hex'))
  FROM (SELECT DISTINCT one.ref FROM pg_catalog.unnest(p_owner_refs) AS one(ref) WHERE one.ref IS NOT NULL) AS asked
$$;

-- 4. One debate of the account's own ---------------------------------------------------------------------------------------------
-- The two arrays go in pairs: an account and a debate it should own. One row for each pair where the account is the debate's latest owner;
-- none for any other pair, so someone else's debate and one that never was are the same nothing. Whether the owner is still served the debate
-- is the read's to decide, not the mark's: whatever that depends on (replaced, being deleted, erased, removed by the end check, hidden by a
-- review) moves the mark. The debate is taken with its digs: every debate of the same investigation, or of the same private copy.
-- The mark holds their states as the list's does, their answers and stories, what each dig changed (the rewritten paths, the paths above
-- them, the main answer), the investigation with its reports, work that came late, and what the check said of a dig of a public debate. Of a
-- dig of a private copy it holds the copy's page: what the person keeps on that public debate, its rows and versions with those a review hid,
-- and the public page as of the copy's moment while the copy is open.
-- publication_ref: the public page this debate has now, or none (also while it is held).
CREATE OR REPLACE FUNCTION identity.read_live_debate_marks(p_owner_refs uuid[], p_run_ids uuid[])
RETURNS TABLE(owner_ref uuid, run_id uuid, publication_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT asked.owner, asked.run, core.current_publication_of_run(asked.run), (
    WITH place AS MATERIALIZED (
      SELECT (SELECT member.investigation_id FROM identity.investigation_member AS member WHERE member.run_id = asked.run AND member.owner_ref = asked.owner) AS investigation_id,
        (SELECT dig.copy_id FROM held_copy.dig AS dig WHERE dig.dig_run_id = asked.run AND dig.owner_ref = asked.owner) AS copy_id
    ), tree AS MATERIALIZED (
      SELECT asked.run AS run_id
      UNION SELECT member.run_id FROM place JOIN identity.investigation_member AS member ON member.investigation_id = place.investigation_id AND member.owner_ref = asked.owner
      UNION SELECT dig.dig_run_id FROM place JOIN held_copy.dig AS dig ON dig.copy_id = place.copy_id AND dig.owner_ref = asked.owner
    )
    SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(tree.run_id,
          EXISTS (SELECT 1 FROM core.run_supersession AS replaced WHERE replaced.old_run_id = tree.run_id),
          EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS leaving WHERE leaving.run_id = tree.run_id),
          EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = tree.run_id),
          serve.run_removed_by_synthesis_check(tree.run_id),
          EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = tree.run_id),
          EXISTS (SELECT 1 FROM core.run_wait AS waiting WHERE waiting.run_id = tree.run_id)
            AND NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = tree.run_id),
          (SELECT why.waits_for FROM core.run_wait_reason AS why WHERE why.run_id = tree.run_id ORDER BY why.recorded_at DESC, why.reason_id DESC LIMIT 1),
          (SELECT pg_catalog.max(answer.sealed_at_seq) FROM serve.answer AS answer WHERE answer.run_id = tree.run_id),
          (SELECT event.at_seq FROM core.run_visibility_event AS event WHERE event.run_id = tree.run_id ORDER BY event.at_seq DESC LIMIT 1),
          core.current_publication_of_run(tree.run_id) IS NOT NULL,
          (SELECT pg_catalog.max(pause.event_no) FROM identity.run_pause_event AS pause WHERE pause.run_id = tree.run_id),
          (SELECT pg_catalog.count(*) FROM serve.synthesis_check_result AS result WHERE result.run_id = tree.run_id),
          (SELECT pg_catalog.jsonb_build_array(asking.asked_at, asking.tries, asking.outcome, asking.ended_seen_at IS NOT NULL) FROM identity.publish_wait AS asking WHERE asking.run_id = tree.run_id),
          (SELECT pg_catalog.jsonb_build_array(dig.outcome, dig.checked_at) FROM identity.public_contribution AS dig WHERE dig.dig_run_id = tree.run_id),
          (SELECT pg_catalog.count(*) FROM dig_check.verdict AS said WHERE said.dig_run_id = tree.run_id)
        ) ORDER BY tree.run_id) FROM tree),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(work) ORDER BY work.run_id, work.state) FROM (
        SELECT item.run_id, item.state, pg_catalog.count(*) AS items, pg_catalog.max(item.failed_at) AS failed_at
        FROM tree JOIN core.work_item AS item ON item.run_id = tree.run_id GROUP BY item.run_id, item.state) AS work),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(story.story_id, story.outcome) ORDER BY story.story_id)
        FROM tree JOIN serve.answer_story AS story ON story.run_id = tree.run_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(late.kind, late.item_id, late.state, late.round) ORDER BY late.kind, late.item_id)
        FROM tree JOIN identity.late_work AS late ON late.run_id = tree.run_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(turn.run_id, turn.attempt,
          (SELECT rewrite.outcome FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = turn.run_id AND rewrite.attempt = turn.attempt)) ORDER BY turn.run_id, turn.attempt)
        FROM tree JOIN identity.path_rewrite_turn AS turn ON turn.run_id = tree.run_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(turn.update_id,
          (SELECT above.outcome FROM identity.path_update AS above WHERE above.update_id = turn.update_id)) ORDER BY turn.update_id)
        FROM tree JOIN identity.path_update_turn AS turn ON turn.run_id = tree.run_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(main.run_id, main.answer_seq, main.outcome) ORDER BY main.run_id, main.answer_seq)
        FROM tree JOIN identity.main_answer_update AS main ON main.run_id = tree.run_id),
      (SELECT pg_catalog.jsonb_build_array(whole.state, whole.report_version) FROM place JOIN identity.investigation AS whole ON whole.investigation_id = place.investigation_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(closing.report_version, closing.reopened_at IS NOT NULL, closing.report_ref) ORDER BY closing.report_version)
        FROM place JOIN identity.investigation_closing AS closing ON closing.investigation_id = place.investigation_id),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(report.report_version, report.outcome, report.story_outcome) ORDER BY report.report_version)
        FROM place JOIN identity.investigation_report AS report ON report.investigation_id = place.investigation_id),
      (SELECT pg_catalog.jsonb_build_array(copy.version, copy.deleted_at, page.told,
          (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(thing.kind, thing.run_id) ORDER BY thing.kind, thing.run_id)
            FROM identity.live_private_things(asked.owner) AS thing WHERE thing.publication_ref = copy.publication_ref),
          CASE WHEN page.stepped THEN (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(hidden.kind, hidden.id) ORDER BY hidden.kind, hidden.id)
            FROM held_copy.hidden_set(copy.copy_id) AS hidden) END,
          CASE WHEN page.told->>0 = 'OPEN' THEN identity.live_page_mark(copy.publication_ref, page.stepped, copy.rests_on_seq, copy.rests_on_at) END,
          (SELECT pg_catalog.count(*) FROM held_copy.line_update AS line JOIN tree ON tree.run_id = line.run_id),
          (SELECT pg_catalog.max(answer.answer_seq) FROM held_copy.answer AS answer WHERE answer.copy_id = copy.copy_id),
          (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(again.run_id, again.round) ORDER BY again.run_id, again.round)
            FROM tree JOIN held_copy.reopen AS again ON again.run_id = tree.run_id),
          (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(ending.run_id, ending.round, ending.outcome) ORDER BY ending.run_id, ending.round)
            FROM tree JOIN held_copy.dig_end AS ending ON ending.run_id = tree.run_id),
          (SELECT pg_catalog.count(*) FROM tree JOIN held_copy.finished AS done ON done.run_id = tree.run_id))
        FROM place JOIN held_copy.copy AS copy ON copy.copy_id = place.copy_id
          CROSS JOIN LATERAL (SELECT identity.live_private_page(asked.owner, copy.publication_ref) AS told,
            EXISTS (SELECT 1 FROM identity.public_review_event AS step WHERE step.publication_ref = copy.publication_ref) AS stepped) AS page)
    )::text, 'UTF8')), 'hex'))
  FROM (SELECT DISTINCT one.owner, one.run FROM ROWS FROM (pg_catalog.unnest(p_owner_refs), pg_catalog.unnest(p_run_ids)) AS one(owner, run)) AS asked
  WHERE asked.owner IS NOT NULL
    AND (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = asked.run ORDER BY event.at_seq DESC LIMIT 1) = asked.owner
$$;

-- 5. Whether a sign-in is still good, read without using it ------------------------------------------------------------------------
-- 0231's conditions for a good sign-in, for each asked token hash, and never its writes: "last seen" and the idle end stay as the person's
-- own requests left them. A hash with no good sign-in gives no row.
CREATE OR REPLACE FUNCTION identity.read_live_sessions(p_token_hashes text[])
RETURNS TABLE(token_hash text, session_id uuid, user_id uuid, owner_ref uuid, csrf_token_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT session.token_hash, session.session_id, session.user_id, person.owner_ref, session.csrf_token_hash
  FROM identity.session AS session JOIN identity."user" AS person ON person.user_id = session.user_id
  WHERE session.token_hash = ANY(p_token_hashes)
    AND session.revoked_at IS NULL AND session.csrf_token_hash IS NOT NULL
    AND session.idle_expires_at > pg_catalog.clock_timestamp()
    AND LEAST(session.absolute_expires_at, session.created_at + interval '720 hours') > pg_catalog.clock_timestamp()
    AND person.state = 'active' AND person.audit_token IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM identity.account_security_hold AS hold WHERE hold.user_id = session.user_id AND hold.held)
$$;

-- 6. Grants ----------------------------------------------------------------------------------------------------------------------
-- All keep the migration's owner, as 0274's read does, and the helpers are nobody else's. The marks are read across accounts, so only the API's system login may ask
-- (the cross-account marker); the sign-in's read goes to the login that already looks sign-ins up (0231).
REVOKE ALL ON FUNCTION identity.read_live_public_marks(uuid[]), identity.read_live_own_marks(uuid[]), identity.read_live_debate_marks(uuid[],uuid[]),
  identity.read_live_sessions(text[]),
  identity.live_page_mark(uuid,boolean,integer,timestamptz), identity.live_private_things(uuid), identity.live_private_page(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_live_public_marks(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_live_own_marks(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_live_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_live_sessions(text[]) TO debateai_authorization_runtime;
