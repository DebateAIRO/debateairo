import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { MoneyLine } from "@/lib/v4/money";

/*
 * The money lines before a dig or a start: its share of today, or when new starts wait for the reset. Never a price.
 *
 * In a file of its own (phone loading, 7 Dec 2026): the ask page shows these lines and nothing else of the dig panel
 * (V4DigSuggest.tsx), which still exports them.
 */
export function V4MoneyLines(props: Readonly<{ lines: readonly MoneyLine[]; catalog: MessageCatalog }>) {
  if (props.lines.length === 0) return null;
  return (
    <>
      {props.lines.map((line) => (
        <p key={line.key} className="sm t2 m4PanelHint m4MoneyLine">{t(props.catalog, line.key, line.values)}</p>
      ))}
    </>
  );
}
