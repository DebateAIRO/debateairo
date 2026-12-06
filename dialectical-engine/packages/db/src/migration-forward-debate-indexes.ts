import type { ForwardStepAnchor, ForwardStepPlan } from './migration-forward-chain.js';
import { loadConcurrentIndexStep } from './migration-forward-concurrent-index.js';

/**
 * Indexes by debate (migrations/lineage/README.md "Indexes by debate (0210-0230)"): twenty-one outside-transaction
 * chain steps after a gate re-opened from the Team page (0209), each one `CREATE INDEX CONCURRENTLY IF NOT EXISTS <index> ON
 * <schema>.<table> …` on a table whose rows belong to one debate, one answer or one point of a debate. A read of one
 * debate's rows found them only by going through every debate's; with the index it reads that debate's alone. The shared
 * loader (migration-forward-concurrent-index.ts) checks each step's manifest, its n1 header's index and, as its
 * postcondition, the index row.
 *
 * A step is named by its number and its index: `NNNN_<index>.sql`, its manifest `lineage/<index with dashes>-forwardNNNN.json`,
 * its version that stem and `-v1`, its refusals `MIGRATION_FORWARDNNNN_*`.
 */
type Loader=(anchor:ForwardStepAnchor)=>Promise<ForwardStepPlan>;
const step=(number:string,schema:string,table:string,index:string,previous:string):Loader=>{
 const stem=`${index.replaceAll('_','-')}-forward${number}`;
 return anchor=>loadConcurrentIndexStep({name:`${number}_${index}.sql`,version:`${stem}-v1`,manifestPath:`lineage/${stem}.json`,
  previous,refusal:`MIGRATION_FORWARD${number}_`,schema,table,index},anchor);
};

export const loadForward0210=step('0210','ledger','ledger_entry','ledger_entry_run','0209_gate_reopen.sql');
export const loadForward0211=step('0211','core','run_progress_event','run_progress_event_run','0210_ledger_entry_run.sql');
export const loadForward0212=step('0212','core','work_item','work_item_run','0211_run_progress_event_run.sql');
export const loadForward0213=step('0213','core','work_item','work_item_settled_artifact','0212_work_item_run.sql');
export const loadForward0214=step('0214','serve','answer','answer_run','0213_work_item_settled_artifact.sql');
export const loadForward0215=step('0215','serve','answer','answer_work_item','0214_answer_run.sql');
export const loadForward0216=step('0216','serve','abstention','abstention_answer','0215_answer_work_item.sql');
export const loadForward0217=step('0217','serve','condition_mark','condition_mark_answer','0216_abstention_answer.sql');
export const loadForward0218=step('0218','serve','served_number','served_number_answer','0217_condition_mark_answer.sql');
export const loadForward0219=step('0219','serve','served_number_event','served_number_event_number','0218_served_number_answer.sql');
export const loadForward0220=step('0220','ledger','reduced_judgement','reduced_judgement_node','0219_served_number_event_number.sql');
export const loadForward0221=step('0221','core','stranger_restatement','stranger_restatement_subject','0220_reduced_judgement_node.sql');
export const loadForward0222=step('0222','ledger','node_review','node_review_run','0221_stranger_restatement_subject.sql');
export const loadForward0223=step('0223','ledger','propagation_run','propagation_run_run','0222_node_review_run.sql');
export const loadForward0224=step('0224','core','value_hinge','value_hinge_run','0223_propagation_run_run.sql');
export const loadForward0225=step('0225','core','reversal_point','reversal_point_hinge','0224_value_hinge_run.sql');
export const loadForward0226=step('0226','core','run_row_activation_event','run_row_activation_event_run','0225_reversal_point_hinge.sql');
export const loadForward0227=step('0227','memory','memory_link','memory_link_source_run','0226_run_row_activation_event_run.sql');
export const loadForward0228=step('0228','memory','memory_link_event','memory_link_event_link','0227_memory_link_source_run.sql');
export const loadForward0229=step('0229','memory','candidate_record','candidate_record_source_run','0228_memory_link_event_link.sql');
export const loadForward0230=step('0230','memory','pull_record','pull_record_link','0229_candidate_record_source_run.sql');
