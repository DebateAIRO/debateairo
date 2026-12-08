import { shownStepName } from "./aiCostWords";

/**
 * A step in a table cell: its short name on one line, and its longer words as the hover hint. A screen reader is given the
 * words too, after the name, since a hover hint is not read out everywhere. The AI cost and AI problems tabs, and every AI call
 * of one debate, name steps so.
 */
export function StepName({ name, words, code }: { name: string | null; words: string | null; code: string }) {
  const shown = shownStepName(name, words, code);
  if (words === null || words === shown) return <>{shown}</>;
  return <span title={words} data-step-hint={code}>{shown}<span className="srOnly">{` (${words})`}</span></span>;
}
