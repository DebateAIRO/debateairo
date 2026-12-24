import { Fragment, type ReactNode } from "react";
import { cx, Tile, type IconName, type TileKind } from "@/components/ui/kit";
import type { LegalBlock, LegalDocumentKey, LegalTable } from "@/lib/legalDocument";
import { LEGAL_INVENTORY } from "@/lib/legal/pages";

/**
 * The parts a legal text is drawn with (build/app/screens/50-legal.js): a page's head, a numbered section's blocks and
 * the tables. Shared by the legal pages (server) and the legal-document dialog (client), so the two draw the same
 * generated text the same way. No state and no legal words of their own: every word comes from the data they are given.
 */

/** The stored-item names of record, longest first, as one alternation (a fixed allow-list, never a pattern). */
const INVENTORY_NAMES = new RegExp(
  `(${LEGAL_INVENTORY.map(({ name }) => name)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})`
);
const INVENTORY_SET = new Set(LEGAL_INVENTORY.map(({ name }) => name));

/**
 * Text with every stored-item name as its own left-to-right run: on a right-to-left page a bare `__Host-debateai-session`
 * is drawn `Host-debateai-session__` (REV-S01 p2 PT2-N2). Used by the legal pages and by the legal-document dialog.
 */
export function withNames(text: string): ReactNode {
  const parts = text.split(INVENTORY_NAMES);
  if (parts.length === 1) return text;
  return parts.map((part, index) => (index % 2 === 1 ? <bdi dir="ltr" key={index}>{part}</bdi> : part));
}

/**
 * A paragraph's words. When the draft opens the paragraph with a bold run ("Delivery.", "Cancelling."), that run is
 * drawn bold, so a reader can find the paragraph by eye; the words a reader gets are `text` either way.
 */
export function LegalParagraphText({ block }: { block: Extract<LegalBlock, { kind: "p" }> }): ReactNode {
  if (block.lead === undefined || !block.text.startsWith(block.lead)) return withNames(block.text);
  return (
    <>
      <strong>{withNames(block.lead)}</strong>
      {withNames(block.text.slice(block.lead.length))}
    </>
  );
}

/**
 * A line written with " · " between its parts ("All first-party · no advertising …", a document's version line), as
 * the design draws it: one line, its parts joined by the comma of the line's own script. The words are the line's own.
 */
export function partsLine(text: string): string {
  const parts = text.split(/\s+·\s+/u);
  if (parts.length === 1) return text;
  const comma = /[぀-ヿ㐀-鿿]/u.test(text) ? "、" : /[؀-ۿ]/u.test(text) ? "، " : ", ";
  return parts.join(comma);
}

/**
 * A stored item's name (kit `name`): written as code, always left to right so a copy is the real key, and it may wrap
 * only after a dot (the `<wbr>`). The text is the name exactly.
 */
export function InventoryName({ name, className = "lg-code lg-name" }: { name: string; className?: string }) {
  const parts = name.split(/(?<=\.)/);
  return (
    <code className={className} dir="ltr">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </code>
  );
}

/** The head of a legal page (kit `head`): a surface with the crest and the two lights, and a blue tile. */
export function LegalHead({ icon, eyebrow, title, meta }: { icon: IconName; eyebrow: ReactNode; title: ReactNode; meta?: ReactNode }) {
  return (
    <header className="docHead lg-head panel lg lit crest">
      <Tile icon={icon} kind="tell" size="lg" />
      <div className="lg-headT">
        <p className="sm">{eyebrow}</p>
        <h1 className="h-page">{title}</h1>
        {meta ? <p className="lead">{meta}</p> : null}
      </div>
    </header>
  );
}

/** A heading that is not a numbered section, with a small tile that says what kind of thing follows (kit `h2t`). */
export function TileHeading({ icon, kind = "tell", id, level: Heading = "h2", children }: {
  icon: IconName; kind?: TileKind; id?: string; level?: "h2" | "h3"; children: ReactNode;
}) {
  return (
    <Heading className="h-sec lg-h lg-hT" id={id}>
      <Tile icon={icon} kind={kind} size="sm" />
      <span>{children}</span>
    </Heading>
  );
}

/** The one sentence a page most wants read, on the blue tint (kit `tell`). */
export function TellLine({ children }: { children: ReactNode }) {
  return <p className="say tell lg-tell">{children}</p>;
}

/**
 * A table of labels and values with no column names (kit `kv`). The roles are written out: on a phone the rows are laid
 * out as blocks, and Safari then drops a table's meaning (WCAG 1.3.1).
 */
export function KvTable({ rows, className }: { rows: ReadonlyArray<readonly [ReactNode, ReactNode, string?]>; className?: string }) {
  return (
    <div className="tblWrap lg-wrap">
      <table className={cx("tbl lg-kv", className)} role="table">
        <tbody role="rowgroup">
          {rows.map(([label, value, key], index) => (
            <tr role="row" key={key ?? index}>
              <th scope="row" role="rowheader">{label}</th>
              <td role="cell">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One row of the stored-items list (kit `inv`): the name and its kind on the left, the rest on the right. */
export type InventoryRowCells = Readonly<{ name: string; kind: ReactNode; purpose: ReactNode; facts: ReadonlyArray<readonly [label: string, value: ReactNode]> }>;

/**
 * The list of stored items (kit `inv`): a real table, its column names out of sight but there for screen readers, each
 * row laid out as the name and its kind beside what it is for, who gets it and how long it lasts.
 */
export function InventoryTable({ head, rows, className }: { head: readonly string[]; rows: readonly InventoryRowCells[]; className?: string }) {
  return (
    <div className="tblWrap lg-wrap">
      <table className={cx("tbl lg-inv", className)} role="table">
        <thead role="rowgroup">
          <tr role="row">
            {head.map((name, index) => (
              <th scope="col" role="columnheader" key={index}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr role="row" key={row.name}>
              <th scope="row" role="rowheader" className="lg-n"><InventoryName name={row.name} /></th>
              <td role="cell" className="lg-ty">{row.kind}</td>
              <td role="cell" className="lg-why">{row.purpose}</td>
              {row.facts.map(([label, value], index) => (
                <td role="cell" className="lg-f" key={index}>
                  <span className="lg-fl" aria-hidden="true">{label}</span>
                  <span>{value}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The column widths and the row heads the design gives each table of the two documents (kit `cols`), by document and
 * section. The tables are the same in every language, so the section number names them; any other table gets even
 * columns and its first cell as the row's head.
 */
const TABLE_LOOK: Readonly<Record<string, { widths: readonly string[]; rowHead: boolean }>> = {
  "privacy:02": { widths: ["27%", "46%", "27%"], rowHead: true },
  "privacy:04": { widths: ["34%", "30%", "36%"], rowHead: false },
  "privacy:07": { widths: ["27%", "39%", "34%"], rowHead: true },
  "privacy:10": { widths: ["32%", "68%"], rowHead: true }
};

/** A table with column names (kit `cols`); on a phone each row becomes a block and every cell carries its column's name. */
function ColumnsTable({ table, rows, look }: { table: LegalTable; rows: readonly (readonly string[])[]; look?: { widths: readonly string[]; rowHead: boolean } }) {
  const rowHead = look?.rowHead ?? true;
  const widths = look?.widths ?? table.head.map(() => `${(100 / table.head.length).toFixed(2)}%`);
  return (
    <div className="tblWrap lg-wrap">
      <table className="tbl lg-cols" role="table">
        <thead role="rowgroup">
          <tr role="row">
            {table.head.map((name, index) => (
              <th scope="col" role="columnheader" style={{ width: widths[index] }} key={index}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((cells, rowIndex) => (
            <tr role="row" key={rowIndex}>
              {cells.map((cell, index) =>
                index === 0 && rowHead ? (
                  <th scope="row" role="rowheader" key={index}>{withNames(cell)}</th>
                ) : (
                  <td role="cell" key={index}>
                    <span className="lg-lab" aria-hidden="true">{table.head[index]}</span>
                    {withNames(cell)}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type TableGroup = { kind: "table"; table: LegalTable; rows: (readonly string[])[] };
type BlockGroup = { kind: "block"; block: LegalBlock } | TableGroup;

/**
 * A section's blocks, with every markdown table as one table. A table the draft broke with blank lines arrives as
 * several tables of the same width one after another, the later ones with a row read as their column names; they are
 * drawn as the one table they are, with the rows the text shows (the rows read as column names were never shown and
 * still are not: a content fix belongs in the draft).
 */
function grouped(blocks: readonly LegalBlock[]): BlockGroup[] {
  const groups: BlockGroup[] = [];
  for (const block of blocks) {
    const last = groups.at(-1);
    if (block.kind === "list" && block.table !== undefined) {
      if (last?.kind === "table" && last.table.head.length === block.table.head.length) {
        last.rows.push(...block.table.rows);
        continue;
      }
      groups.push({ kind: "table", table: block.table, rows: [...block.table.rows] });
      continue;
    }
    groups.push({ kind: "block", block });
  }
  return groups;
}

/** The blocks of one numbered section of a generated document: paragraphs, lists and tables (kit `sec` body). */
export function LegalDocBlocks({ docKey, sectionNo, blocks }: { docKey: LegalDocumentKey; sectionNo: string; blocks: readonly LegalBlock[] }) {
  return (
    <>
      {grouped(blocks).map((group, index) => {
        if (group.kind === "block") {
          const { block } = group;
          if (block.kind === "p") {
            return (
              <p key={index}>
                <LegalParagraphText block={block} />
              </p>
            );
          }
          return (
            <ul className="list" key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{withNames(item)}</li>
              ))}
            </ul>
          );
        }
        const { table, rows } = group;
        if (table.head.every((name) => name.trim().length === 0)) {
          return <KvTable key={index} rows={rows.map((cells) => [withNames(cells[0] ?? ""), withNames(cells.slice(1).join(" "))] as const)} />;
        }
        if (table.head.length >= 3 && rows.length > 0 && rows.every((cells) => INVENTORY_SET.has(cells[0] ?? ""))) {
          return (
            <InventoryTable
              key={index}
              head={table.head}
              rows={rows.map((cells) => ({
                name: cells[0] ?? "",
                kind: cells[1] ?? "",
                purpose: withNames(cells[2] ?? ""),
                facts: cells.slice(3).map((cell, factIndex) => [table.head[factIndex + 3] ?? "", withNames(cell)] as const)
              }))}
            />
          );
        }
        return <ColumnsTable key={index} table={table} rows={rows} look={TABLE_LOOK[`${docKey}:${sectionNo}`]} />;
      })}
    </>
  );
}
