import { useEffect, useRef } from "react";
import type { ContractClient, OtherCompanyChecked } from "@debateai/contract";
import { contractClient } from "../contractClient.js";

/*
 * Whether only AIs from one company took part is a fact of the debate's tree, as the API serves it at each read: a debate of one company
 * stops being one once a dig written by several companies has served on it (its notes drop). A page that stays open while a dig lands
 * reads it again then, riding on the moments it already reads the digs at (no reads of its own between them).
 */

/**
 * Reads the debate's run again each time `settledKey` changes after its first known value (null: the page does not know its digs' states
 * yet, so nothing is compared), and hands over its `one_company` and `other_company_checked`. The first known value is the page's own reading as it opened: only a
 * change after it (a dig finished, failed, or stopped working below) reads the fact again. A failed read changes nothing.
 */
export function useOneCompanyFollow(runId: string | null, settledKey: string | null, onRead: (runId: string, oneCompany: boolean, otherChecked?: OtherCompanyChecked) => void,
  client: Pick<ContractClient, "readRun"> = contractClient): void {
  const seen = useRef<Readonly<{ runId: string | null; key: string }> | null>(null);
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });
  useEffect(() => {
    if (runId === null || settledKey === null) return;
    const before = seen.current;
    seen.current = { runId, key: settledKey };
    if (before === null || before.runId !== runId || before.key === settledKey) return;
    let active = true;
    client.readRun(runId).then(
      (run) => { if (active) onReadRef.current(runId, run.one_company === true, run.other_company_checked); },
      () => undefined
    );
    return () => { active = false; };
  }, [runId, settledKey, client]);
}
