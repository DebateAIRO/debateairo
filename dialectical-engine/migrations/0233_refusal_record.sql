-- 0233 · What a refused reply broke, kept readable beside the sealed reply (migrations/lineage/README.md "The refusal record (0233)").
--
-- Plain words. When a step's own check refuses an AI's reply, the gateway seals the reply and the refusal's whole detail with the
-- run (a refusal's detail can quote the reply's words) and keeps only CONTENT_PARSE_FAILED or CONTENT_SCHEMA_FAILED readable in
-- parse_error. So which rule a refused reply broke, and where, could not be read afterwards without opening the reply. This step
-- adds one column to ledger.raw_artifact (one row per model-call attempt), written once with the row and never updated:
--   refusal_issues   for a refused reply, at most eight entries, each `code` or `code@path`:
--                      code   the machine code of the broken rule (the schema library's issue code, or the step's own code):
--                             letters, digits and underscore, 1 to 64 characters;
--                      path   where in the reply: segments joined by dots, each a field name the step's own answer form states,
--                             a list position (at most six digits), or `?` for any other name (a key the AI invented); 1 to 96
--                             characters. No path: the refusal names no place (a reply no JSON could be read from).
--                    NULL for a reply its check did not refuse, and for every row written before this step.
-- The code that writes it (packages/providers refusal-record.ts) keeps a name only when the step's answer form states it, and reads
-- no value of the reply at all; the CHECK below holds the shape, so nothing but codes, form names, numbers and `?` can be stored.
-- The reply and the refusal's whole detail stay sealed exactly as before.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one nullable column without a default (no row rewritten or filled), and its CHECK added NOT VALID on the new
--                   column only: every row already there holds NULL, and the release before never names the column, so its
--                   inserts write NULL, which the CHECK admits. No earlier column, constraint, function, trigger or grant changes;
--                   the runtime's table-level INSERT covers the new column, as it covered 0120's.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    0130's policies on ledger.raw_artifact are unchanged and cover the new column as every other.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, and the CHECK dropped IF EXISTS before it is added.

ALTER TABLE ledger.raw_artifact ADD COLUMN IF NOT EXISTS refusal_issues text[] NULL;
COMMENT ON COLUMN ledger.raw_artifact.refusal_issues IS
  'The refusal record (0233): for a reply its step''s check refused, at most eight entries, each `code` or `code@path` (a machine code; a path of the answer form''s own field names, list positions and ?). NULL for a reply not refused, and for rows written before 0233. Codes and names only, never a word of the reply.';
-- The shape, joined with one space (no entry may hold one): each entry a code of 1 to 64 characters, then optionally `@` and a path
-- of 1 to 96 characters; and each path's segments a list position, a name, or `?`.
-- n1: reviewed a new restriction on the new column only; the release before never writes it
ALTER TABLE ledger.raw_artifact DROP CONSTRAINT IF EXISTS raw_artifact_refusal_issues_shaped;
ALTER TABLE ledger.raw_artifact ADD CONSTRAINT raw_artifact_refusal_issues_shaped CHECK (
  refusal_issues IS NULL OR (
    array_ndims(refusal_issues) = 1
    AND cardinality(refusal_issues) BETWEEN 1 AND 8
    AND array_position(refusal_issues, NULL) IS NULL
    AND strpos(array_to_string(refusal_issues, ''), ' ') = 0
    AND array_to_string(refusal_issues, ' ')
      ~ '^[A-Za-z0-9_]{1,64}(@[A-Za-z0-9_.?]{1,96})?( [A-Za-z0-9_]{1,64}(@[A-Za-z0-9_.?]{1,96})?)*$'
    AND array_to_string(refusal_issues, ' ')
      ~ '^[A-Za-z0-9_]+(@(\?|[0-9]{1,6}|[A-Za-z_][A-Za-z0-9_]{0,63})(\.(\?|[0-9]{1,6}|[A-Za-z_][A-Za-z0-9_]{0,63}))*)?( [A-Za-z0-9_]+(@(\?|[0-9]{1,6}|[A-Za-z_][A-Za-z0-9_]{0,63})(\.(\?|[0-9]{1,6}|[A-Za-z_][A-Za-z0-9_]{0,63}))*)?)*$'
  )
) NOT VALID;
