import type { ForwardStepAnchor, ForwardStepPlan } from './migration-forward-chain.js';
import { loadConcurrentIndexStep } from './migration-forward-concurrent-index.js';

/**
 * The call records by debate (migrations/lineage/README.md "Call records by debate (0246)"): the outside-transaction chain
 * step after the key touch unlocks the team tools (0245), whose whole body is `CREATE INDEX CONCURRENTLY IF NOT EXISTS
 * call_prompt_run_recorded ON ledger.call_prompt (run_id, recorded_at)`. A debate taken up again after its runner died reads
 * its own sends of the last 80 minutes that got no answer through it. The shared loader (migration-forward-concurrent-index.ts)
 * checks its manifest, its n1 header's index and, as its postcondition, the index row.
 */
export const loadForward0246=(anchor:ForwardStepAnchor):Promise<ForwardStepPlan>=>loadConcurrentIndexStep({
 name:'0246_call_prompt_run_recorded.sql',version:'call-prompt-run-recorded-forward0246-v1',manifestPath:'lineage/call-prompt-run-recorded-forward0246.json',
 previous:'0245_team_tools_unlock.sql',refusal:'MIGRATION_FORWARD0246_',schema:'ledger',table:'call_prompt',index:'call_prompt_run_recorded'
},anchor);
