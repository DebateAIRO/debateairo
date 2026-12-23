import type { ForwardStepAnchor, ForwardStepPlan } from './migration-forward-chain.js';
import { loadConcurrentIndexStep } from './migration-forward-concurrent-index.js';

/**
 * Deletes by debate (migrations/lineage/README.md "Deletes by debate (0277)"): the outside-transaction chain step after what was made before
 * Start comes back when we stop the debate (0276), whose whole body is `CREATE INDEX CONCURRENTLY IF NOT EXISTS
 * private_erasure_audit_binding_run ON identity.private_erasure_audit_binding (run_id)`. 0276's rule asks through it when a debate's person
 * deleted it. The shared loader (migration-forward-concurrent-index.ts) checks its manifest, its n1 header's index and, as its postcondition,
 * the index row.
 */
export const loadForward0277=(anchor:ForwardStepAnchor):Promise<ForwardStepPlan>=>loadConcurrentIndexStep({
 name:'0277_private_erasure_audit_binding_run.sql',version:'private-erasure-audit-binding-run-forward0277-v1',manifestPath:'lineage/private-erasure-audit-binding-run-forward0277.json',
 previous:'0276_before_start_link.sql',refusal:'MIGRATION_FORWARD0277_',schema:'identity',table:'private_erasure_audit_binding',index:'private_erasure_audit_binding_run'
},anchor);
