-- 0206 · What a debate really cost in AI money (migrations/lineage/README.md "What a debate really cost in AI money (0206)").
--
-- Plain words. Every AI call and web search is already one row of 0066's ledger.model_spend: what it was charged, in millionths
-- of a dollar. When a call is settled the code also knows what the call would have cost at the list price and on what basis it was
-- charged (the vendor's own figure, the vendor's prices, the list price, or the list price because the vendor's figure could not be
-- used), but only a log line kept that. This step keeps it, beside the charge, and gives the Owner two reads of the money for the
-- Team page:
--   ledger.model_spend_basis        one row per charge: its id, what it would have cost at the list price, and its basis. Ids,
--                                   amounts and codes only. Append-only, as the ledger. A side table, so ledger.model_spend and
--                                   every function that writes or reads it stay as they are. A charge settled before this step,
--                                   or by a release before it, simply has no row.
--   ledger.record_spend_basis       the runner's and the API's system login's writer of that row, called right after the charge
--                                   is written.
--   ledger.read_ai_cost_span        a span of the last 1 to 90 UTC days: everything charged in it, the debates charged in it
--                                   with each one's whole cost (the debate, its digs and its story, over all their days), the
--                                   charges that belong to no debate, and each vendor's charges by month for this month and
--                                   the two before it.
--   ledger.read_ai_cost_debate      one debate, named by the id of its run, of one of its digs or of its public page: its runs
--                                   and its charges added up by run, step, job and model, as packages/budget's cost read-out
--                                   adds them up.
--   staff.read_ai_cost, staff.read_ai_cost_debate   the Owner's two doors to the two reads, behind TEAM_GRANT, as 0196's.
-- A debate is a tree of runs: its root run and every dig under it, linked by 0133's identity.investigation_member.parent_run_id
-- and 0137's identity.public_contribution.parent_run_id (a dig someone else made on a public debate). A run in no investigation
-- and nobody's contribution is its own root. The walk is bounded: 32 levels, 500 runs a debate.
-- Nothing a person or a model wrote is stored or returned: ids, codes, counts, amounts and times only.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and seven new functions, which the release before never calls; no column, no
--                   earlier function and no grant of an earlier object changes. ledger.model_spend gains no trigger, key or
--                   reference: the basis row names its charge by id and the writer checks that the charge is there.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0165's and 0196's tables: no login has any right on the new table; it is written
--                   and read only through the definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER, core.install_truncate_guard (idempotent, 0056).

-- 1. The basis of each charge ---------------------------------------------------------------------------------------------------
-- One row per charge of ledger.model_spend, written once. list_micros: what the call would have cost at the list price (never
-- below what it was charged; the writer checks). charge_basis: VENDOR_FIGURE (the vendor's own figure for the call),
-- VENDOR_PRICES (the vendor's prices applied to the tokens it reported), LIST_PRICE (the list price, the vendor giving no figure),
-- LIST_FALLBACK (the list price, because the vendor's figure could not be used).
CREATE TABLE IF NOT EXISTS ledger.model_spend_basis (
  spend_id uuid PRIMARY KEY,
  list_micros bigint NOT NULL CONSTRAINT model_spend_basis_list_check CHECK (list_micros >= 0),
  charge_basis text NOT NULL CONSTRAINT model_spend_basis_basis_check
    CHECK (charge_basis IN ('VENDOR_FIGURE','VENDOR_PRICES','LIST_PRICE','LIST_FALLBACK')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
SELECT core.install_truncate_guard('ledger.model_spend_basis');
-- Rows never change and never go, as the charges they describe.
DROP TRIGGER IF EXISTS reject_mutation ON ledger.model_spend_basis;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ledger.model_spend_basis
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The writer -----------------------------------------------------------------------------------------------------------------
-- true when the row was written; false when no charge has that id or the charge has its row already (a settle that runs twice
-- writes once and is never an error). Refuses (22023, SPEND_BASIS_INVALID) a missing value, a negative amount, an unknown basis,
-- or a list price below what the charge was charged.
CREATE OR REPLACE FUNCTION ledger.record_spend_basis(p_spend_id uuid, p_list_micros bigint, p_charge_basis text) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_charged bigint;
  v_written integer;
BEGIN
  IF p_spend_id IS NULL OR p_list_micros IS NULL OR p_list_micros < 0 OR p_charge_basis IS NULL
    OR p_charge_basis NOT IN ('VENDOR_FIGURE','VENDOR_PRICES','LIST_PRICE','LIST_FALLBACK') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='SPEND_BASIS_INVALID';
  END IF;
  SELECT spend.charge_micros INTO v_charged FROM ledger.model_spend AS spend WHERE spend.spend_id = p_spend_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_list_micros < v_charged THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='SPEND_BASIS_INVALID'; END IF;
  INSERT INTO ledger.model_spend_basis (spend_id, list_micros, charge_basis) VALUES (p_spend_id, p_list_micros, p_charge_basis)
  ON CONFLICT (spend_id) DO NOTHING;
  GET DIAGNOSTICS v_written = ROW_COUNT;
  RETURN v_written = 1;
END;
$$;

-- 3. The tree of a debate -------------------------------------------------------------------------------------------------------
-- The root of each run named: climb from the run to the run it was dug from (its investigation member row's parent, else its
-- public contribution's parent) until a run has none, at most 32 levels. A run with no link is its own root.
CREATE OR REPLACE FUNCTION ledger.ai_cost_roots(p_run_ids uuid[]) RETURNS TABLE (run_id uuid, root_run_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH RECURSIVE climb (run_id, at_run, depth) AS (
    SELECT DISTINCT named.run_id, named.run_id, 0 FROM pg_catalog.unnest(p_run_ids) AS named(run_id) WHERE named.run_id IS NOT NULL
    UNION ALL
    SELECT climb.run_id, up.parent_run_id, climb.depth + 1
    FROM climb
    CROSS JOIN LATERAL (SELECT COALESCE(
        (SELECT member.parent_run_id FROM identity.investigation_member AS member WHERE member.run_id = climb.at_run),
        (SELECT contribution.parent_run_id FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = climb.at_run))
      AS parent_run_id) AS up
    WHERE up.parent_run_id IS NOT NULL AND climb.depth < 32
  )
  SELECT DISTINCT ON (climb.run_id) climb.run_id, climb.at_run FROM climb ORDER BY climb.run_id, climb.depth DESC
$$;

-- Every run of each root's tree: the root (no parent), then every run dug from a run of the tree, by either link, at most 32
-- levels down and the first 500 runs by level and id. Each run once, with the run it was dug from.
CREATE OR REPLACE FUNCTION ledger.ai_cost_trees(p_root_run_ids uuid[]) RETURNS TABLE (root_run_id uuid, run_id uuid, parent_run_id uuid, depth integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH RECURSIVE link (run_id, parent_run_id) AS (
    SELECT member.run_id, member.parent_run_id FROM identity.investigation_member AS member WHERE member.parent_run_id IS NOT NULL
    UNION
    SELECT contribution.dig_run_id, contribution.parent_run_id FROM identity.public_contribution AS contribution
  ), tree (root_run_id, run_id, parent_run_id, depth) AS (
    SELECT DISTINCT named.run_id, named.run_id, NULL::uuid, 0 FROM pg_catalog.unnest(p_root_run_ids) AS named(run_id) WHERE named.run_id IS NOT NULL
    UNION
    SELECT tree.root_run_id, link.run_id, link.parent_run_id, tree.depth + 1
    FROM tree JOIN link ON link.parent_run_id = tree.run_id
    WHERE tree.depth < 32 AND link.run_id <> tree.root_run_id
  ), once AS (
    SELECT DISTINCT ON (tree.root_run_id, tree.run_id) tree.root_run_id, tree.run_id, tree.parent_run_id, tree.depth
    FROM tree ORDER BY tree.root_run_id, tree.run_id, tree.depth, tree.parent_run_id
  )
  SELECT numbered.root_run_id, numbered.run_id, numbered.parent_run_id, numbered.depth
  FROM (SELECT once.*, pg_catalog.row_number() OVER (PARTITION BY once.root_run_id ORDER BY once.depth, once.run_id) AS place FROM once) AS numbered
  WHERE numbered.place <= 500
$$;

-- 4. The span of days -----------------------------------------------------------------------------------------------------------
-- The last p_days UTC days, today included (1 to 90), and at most p_limit dearest debates (1 to 50); else 22023,
-- AI_COST_INPUT_INVALID. {from, to, total: {charge_micros, charges}, debate_count, median_micros, ninetieth_micros,
-- dearest: [{root_run_id, started_at, plan_tier, publication_ref, digs, charge_micros, charges, list_micros, listed_charge_micros,
-- listed_charges}], outside: [{spend_source, charge_micros, charges}], vendors: [{month, provider_ref, charge_micros, charges}]}.
-- total: every charge whose day is in the span. A debate counts when one of its runs was charged in the span; its sums are its
-- whole cost, every run of its tree on every day, and the median and the ninetieth percentile are over those whole costs,
-- rounded to whole millionths (null when no debate was charged). started_at: when the root debate was asked (core.run.as_of);
-- plan_tier: the root's plan; publication_ref: the root's current public page (0137's core.current_publication_of_run), else
-- null. list_micros: what the charges that have a basis row would have cost at the list price; listed_charge_micros and
-- listed_charges: what those same charges were charged, and how many they are. outside: the span's charges with no run, by
-- source, dearest first. vendors: every charge of this UTC month and the two before it, by month (newest first) and provider ref.
CREATE OR REPLACE FUNCTION ledger.read_ai_cost_span(p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_today date;
  v_from date;
  v_months_from date;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='AI_COST_INPUT_INVALID';
  END IF;
  v_today := (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_from := v_today - (p_days - 1);
  v_months_from := (pg_catalog.date_trunc('month', v_today::timestamp) - interval '2 months')::date;
  RETURN (
    WITH span AS (
      SELECT spend.run_id, spend.spend_source, spend.charge_micros FROM ledger.model_spend AS spend
      WHERE spend.charged_on BETWEEN v_from AND v_today
    ), roots AS (
      SELECT DISTINCT found.root_run_id
      FROM ledger.ai_cost_roots(ARRAY(SELECT DISTINCT span.run_id FROM span WHERE span.run_id IS NOT NULL)) AS found
    ), trees AS (
      SELECT tree.root_run_id, tree.run_id FROM ledger.ai_cost_trees(ARRAY(SELECT roots.root_run_id FROM roots)) AS tree
    ), debates AS (
      SELECT trees.root_run_id, pg_catalog.count(DISTINCT trees.run_id) - 1 AS digs,
        COALESCE(pg_catalog.sum(spend.charge_micros), 0)::bigint AS charge_micros, pg_catalog.count(spend.spend_id) AS charges,
        COALESCE(pg_catalog.sum(basis.list_micros), 0)::bigint AS list_micros,
        COALESCE(pg_catalog.sum(spend.charge_micros) FILTER (WHERE basis.spend_id IS NOT NULL), 0)::bigint AS listed_charge_micros,
        pg_catalog.count(basis.spend_id) AS listed_charges
      FROM trees
      LEFT JOIN ledger.model_spend AS spend ON spend.run_id = trees.run_id
      LEFT JOIN ledger.model_spend_basis AS basis ON basis.spend_id = spend.spend_id
      GROUP BY trees.root_run_id
    )
    SELECT pg_catalog.jsonb_build_object(
      'from', pg_catalog.to_char(v_from, 'YYYY-MM-DD'),
      'to', pg_catalog.to_char(v_today, 'YYYY-MM-DD'),
      'total', (SELECT pg_catalog.jsonb_build_object('charge_micros', COALESCE(pg_catalog.sum(span.charge_micros), 0)::bigint,
          'charges', pg_catalog.count(*)) FROM span),
      'debate_count', (SELECT pg_catalog.count(*) FROM debates),
      'median_micros', (SELECT pg_catalog.round((pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY debates.charge_micros::double precision))::numeric)::bigint
        FROM debates),
      'ninetieth_micros', (SELECT pg_catalog.round((pg_catalog.percentile_cont(0.9) WITHIN GROUP (ORDER BY debates.charge_micros::double precision))::numeric)::bigint
        FROM debates),
      'dearest', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'root_run_id', dear.root_run_id, 'started_at', run.as_of, 'plan_tier', run.plan_tier,
          'publication_ref', core.current_publication_of_run(dear.root_run_id), 'digs', dear.digs,
          'charge_micros', dear.charge_micros, 'charges', dear.charges, 'list_micros', dear.list_micros,
          'listed_charge_micros', dear.listed_charge_micros, 'listed_charges', dear.listed_charges)
          ORDER BY dear.charge_micros DESC, dear.root_run_id)
        FROM (SELECT debates.* FROM debates ORDER BY debates.charge_micros DESC, debates.root_run_id LIMIT p_limit) AS dear
        LEFT JOIN core.run AS run ON run.run_id = dear.root_run_id), '[]'::jsonb),
      'outside', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('spend_source', alone.spend_source,
          'charge_micros', alone.charge_micros, 'charges', alone.charges) ORDER BY alone.charge_micros DESC, alone.spend_source)
        FROM (SELECT span.spend_source, pg_catalog.sum(span.charge_micros)::bigint AS charge_micros, pg_catalog.count(*) AS charges
          FROM span WHERE span.run_id IS NULL GROUP BY span.spend_source) AS alone), '[]'::jsonb),
      'vendors', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('month', vendor.month, 'provider_ref', vendor.provider_ref,
          'charge_micros', vendor.charge_micros, 'charges', vendor.charges) ORDER BY vendor.month DESC, vendor.provider_ref)
        FROM (SELECT pg_catalog.to_char(spend.charged_on, 'YYYY-MM') AS month, spend.provider_ref,
            pg_catalog.sum(spend.charge_micros)::bigint AS charge_micros, pg_catalog.count(*) AS charges
          FROM ledger.model_spend AS spend
          WHERE spend.charged_on >= v_months_from AND spend.charged_on < (v_months_from + interval '3 months')::date
          GROUP BY 1, 2) AS vendor), '[]'::jsonb))
  );
END;
$$;

-- 5. One debate -----------------------------------------------------------------------------------------------------------------
-- p_ref names a debate run, one of its digs, or a public page (0137's serve.publication_snapshot), tried in that order; the
-- answer is about the root of that run's tree. SQL NULL when it names none of them. {root_run_id, started_at, plan_tier,
-- publication_ref, runs: [{run_id, parent_run_id, started_at, public_dig}] (the root first, then by when each was asked),
-- groups: [...]}. groups adds up every charge of every run of the tree as packages/budget's cost read-out does (cost-readout.ts,
-- groupsSql), and by run as well: the charges of one call are added up first, so a call charged in two rows brings its cached
-- count once; each call's job, call site and stored reply are read once per call, from its newest ledger row; a uuid inside a
-- call site key reads as '#'; a reply's cached count is taken only for a charge booked under the reply's own provider. Beside
-- the read-out's sums: list_micros, listed_charge_micros and listed_charges over the charges with a basis row, and
-- fallback_charges, the charges whose basis is LIST_FALLBACK. public_dig: the run is someone's dig on a public debate.
CREATE OR REPLACE FUNCTION ledger.read_ai_cost_debate(p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_run uuid;
  v_root uuid;
BEGIN
  IF p_ref IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_ref)
    OR EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = p_ref)
    OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_ref) THEN
    v_run := p_ref;
  ELSE
    SELECT snapshot.run_id INTO v_run FROM serve.publication_snapshot AS snapshot WHERE snapshot.publication_ref = p_ref;
    IF v_run IS NULL THEN RETURN NULL; END IF;
  END IF;
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[v_run]) AS found;
  RETURN (
    WITH tree AS (
      SELECT tree.run_id, tree.parent_run_id, tree.depth FROM ledger.ai_cost_trees(ARRAY[v_root]) AS tree
    ), spend AS (
      SELECT spend.spend_source, spend.run_id, spend.provider_ref, spend.attempt_id, spend.charge_micros, spend.input_tokens,
        spend.output_tokens, basis.list_micros, basis.charge_basis
      FROM ledger.model_spend AS spend
      JOIN tree ON tree.run_id = spend.run_id
      LEFT JOIN ledger.model_spend_basis AS basis ON basis.spend_id = spend.spend_id
    ), by_call AS (
      SELECT spend.spend_source, spend.run_id, spend.provider_ref, spend.attempt_id, pg_catalog.count(*) AS charges,
        pg_catalog.sum(spend.charge_micros) AS charge_micros, pg_catalog.sum(spend.input_tokens) AS input_tokens,
        pg_catalog.sum(spend.output_tokens) AS output_tokens, COALESCE(pg_catalog.sum(spend.list_micros), 0) AS list_micros,
        COALESCE(pg_catalog.sum(spend.charge_micros) FILTER (WHERE spend.charge_basis IS NOT NULL), 0) AS listed_charge_micros,
        pg_catalog.count(spend.charge_basis) AS listed_charges,
        pg_catalog.count(*) FILTER (WHERE spend.charge_basis = 'LIST_FALLBACK') AS fallback_charges
      FROM spend GROUP BY spend.spend_source, spend.run_id, spend.provider_ref, spend.attempt_id
    ), calls AS (
      SELECT DISTINCT ON (entry.attempt_id) entry.attempt_id, entry.model_role, entry.call_site_key, entry.raw_artifact_ref
      FROM ledger.ledger_entry AS entry
      WHERE entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IN (SELECT spend.attempt_id FROM spend WHERE spend.attempt_id IS NOT NULL)
      ORDER BY entry.attempt_id, entry.sequence DESC
    ), grouped AS (
      SELECT b.run_id, b.spend_source, c.model_role,
        pg_catalog.regexp_replace(c.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi') AS call_site_key,
        b.provider_ref, a.maker, a.model_id,
        pg_catalog.sum(b.charges)::bigint AS charges, pg_catalog.sum(b.charge_micros)::bigint AS charge_micros,
        pg_catalog.sum(b.input_tokens)::bigint AS input_tokens, pg_catalog.sum(b.output_tokens)::bigint AS output_tokens,
        COALESCE(pg_catalog.sum(a.cached_input_tokens), 0)::bigint AS cached_input_tokens,
        COALESCE(pg_catalog.sum(b.charges) FILTER (WHERE a.cached_input_tokens IS NOT NULL), 0)::bigint AS cached_reported_charges,
        pg_catalog.sum(b.list_micros)::bigint AS list_micros, pg_catalog.sum(b.listed_charge_micros)::bigint AS listed_charge_micros,
        pg_catalog.sum(b.listed_charges)::bigint AS listed_charges, pg_catalog.sum(b.fallback_charges)::bigint AS fallback_charges
      FROM by_call AS b
      LEFT JOIN calls AS c ON c.attempt_id = b.attempt_id
      LEFT JOIN ledger.raw_artifact AS a ON a.raw_artifact_id = c.raw_artifact_ref AND a.provider_ref = b.provider_ref
      GROUP BY 1, 2, 3, 4, 5, 6, 7
    )
    SELECT pg_catalog.jsonb_build_object(
      'root_run_id', v_root,
      'started_at', (SELECT run.as_of FROM core.run AS run WHERE run.run_id = v_root),
      'plan_tier', (SELECT run.plan_tier FROM core.run AS run WHERE run.run_id = v_root),
      'publication_ref', core.current_publication_of_run(v_root),
      'runs', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', tree.run_id, 'parent_run_id', tree.parent_run_id,
          'started_at', run.as_of,
          'public_dig', EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = tree.run_id))
          ORDER BY tree.depth = 0 DESC, run.as_of, tree.run_id)
        FROM tree LEFT JOIN core.run AS run ON run.run_id = tree.run_id),
      'groups', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'run_id', grouped.run_id, 'spend_source', grouped.spend_source, 'model_role', grouped.model_role,
          'call_site_key', grouped.call_site_key, 'provider_ref', grouped.provider_ref, 'maker', grouped.maker, 'model_id', grouped.model_id,
          'charges', grouped.charges, 'charge_micros', grouped.charge_micros, 'input_tokens', grouped.input_tokens,
          'output_tokens', grouped.output_tokens, 'cached_input_tokens', grouped.cached_input_tokens,
          'cached_reported_charges', grouped.cached_reported_charges, 'list_micros', grouped.list_micros,
          'listed_charge_micros', grouped.listed_charge_micros, 'listed_charges', grouped.listed_charges,
          'fallback_charges', grouped.fallback_charges)
          ORDER BY grouped.run_id, grouped.spend_source, grouped.call_site_key NULLS FIRST, grouped.provider_ref,
            grouped.maker NULLS FIRST, grouped.model_id NULLS FIRST, grouped.model_role NULLS FIRST)
        FROM grouped), '[]'::jsonb))
  );
END;
$$;

-- 6. The Owner's two doors ------------------------------------------------------------------------------------------------------
-- On the API's billing role, as 0196's: TEAM_GRANT (the Owner's alone) asked before anything is read, and again at the end.
CREATE OR REPLACE FUNCTION staff.read_ai_cost(p_context jsonb, p_token text, p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_ai_cost_span(p_days,p_limit);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION staff.read_ai_cost_debate(p_context jsonb, p_token text, p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=ledger.read_ai_cost_debate(p_ref);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

-- 7. Owners and the exact grants ------------------------------------------------------------------------------------------------
-- The table, the writer, the two walks and the two reads keep the migration's owner, as 0165's spend waiver and 0196's list do
-- (it owns ledger.model_spend and reads the ledger and the trees). The Owner's two doors are the staff owner's, as 0196's are, and
-- that owner may call the two reads they call. No login may read or write the table.
-- The writer goes to the logins that may write a charge into ledger.model_spend today: 0171 moved that INSERT to the
-- cross-account marker debateai_rls_all_accounts, which the runner's login and the API's system login hold.
ALTER FUNCTION staff.read_ai_cost(jsonb,text,integer,integer) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_ai_cost_debate(jsonb,text,uuid) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON ledger.model_spend_basis
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION ledger.record_spend_basis(uuid,bigint,text), ledger.ai_cost_roots(uuid[]), ledger.ai_cost_trees(uuid[]),
  ledger.read_ai_cost_span(integer,integer), ledger.read_ai_cost_debate(uuid),
  staff.read_ai_cost(jsonb,text,integer,integer), staff.read_ai_cost_debate(jsonb,text,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION ledger.record_spend_basis(uuid,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_span(integer,integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_debate(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_ai_cost(jsonb,text,integer,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_ai_cost_debate(jsonb,text,uuid) TO debateai_billing_runtime;

-- 8. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $ai_cost_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF pg_catalog.to_regclass('ledger.model_spend_basis') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'ledger.model_spend_basis'::regclass AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'ledger.model_spend_basis'::regclass AND t.tgname = 'reject_mutation'
      AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'AI_COST_0206_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'ledger.model_spend_basis', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'AI_COST_0206_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['ledger.record_spend_basis(uuid,bigint,text)', 'ledger.ai_cost_roots(uuid[])', 'ledger.ai_cost_trees(uuid[])',
    'ledger.read_ai_cost_span(integer,integer)', 'ledger.read_ai_cost_debate(uuid)', 'staff.read_ai_cost(jsonb,text,integer,integer)',
    'staff.read_ai_cost_debate(jsonb,text,uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'AI_COST_0206_CONTRACT definer %', v_name;
    END IF;
  END LOOP;
  -- The writer is the marker's alone; the two reads the staff owner's alone; the doors the API's billing role's alone.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'ledger.record_spend_basis(uuid,bigint,text)', 'EXECUTE') <> (v_role = 'debateai_rls_all_accounts')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.ai_cost_roots(uuid[])', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.ai_cost_trees(uuid[])', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_cost_span(integer,integer)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'ledger.read_ai_cost_debate(uuid)', 'EXECUTE')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_cost(jsonb,text,integer,integer)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime')
      OR pg_catalog.has_function_privilege(v_role, 'staff.read_ai_cost_debate(jsonb,text,uuid)', 'EXECUTE') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION 'AI_COST_0206_CONTRACT privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.read_ai_cost(jsonb,text,integer,integer)', 'staff.read_ai_cost_debate(jsonb,text,uuid)'] LOOP
    IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name))) <> 'debateai_staff_security_owner' THEN
      RAISE EXCEPTION 'AI_COST_0206_CONTRACT door %', v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_cost_span(integer,integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.read_ai_cost_debate(uuid)', 'EXECUTE')
    OR pg_catalog.has_function_privilege('debateai_staff_security_owner', 'ledger.record_spend_basis(uuid,bigint,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'AI_COST_0206_CONTRACT staff owner';
  END IF;
END
$ai_cost_contract$;
