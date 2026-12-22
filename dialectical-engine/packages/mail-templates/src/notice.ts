import { escapeMailHtml, type FrameBlock, type FrameWords } from "./frame.js";

/**
 * The body of a mail whose blocks depend on the counts of the moment: which companies answer, how many wait, what changed. The site
 * composes the blocks and hands them over as one `notice` param, a line of JSON; nothing else of a mail is ever free. It is read back
 * strictly: only the shapes below, only plain words (every one escaped by the frame), at most 40 blocks, and only https links.
 */
/** Words, some of them in bold. */
export type NoticeWords = ReadonlyArray<string | Readonly<{ bold: string }>>;
export type NoticeCalls = Readonly<{ label: string; answered: number; not_answered: number }>;
export type NoticeBlock =
  | Readonly<{ kind: "paragraph"; words: NoticeWords }>
  | Readonly<{ kind: "small"; words: NoticeWords }>
  | Readonly<{ kind: "heading"; title: string }>
  | Readonly<{ kind: "button"; label: string; url: string }>
  | Readonly<{ kind: "columns"; points: ReadonlyArray<Readonly<{ label: string; value: number | null }>> }>
  | Readonly<{ kind: "answers"; rows: ReadonlyArray<Readonly<{ name: string; state: string; calls: ReadonlyArray<NoticeCalls>; note: string | null }>> }>
  | Readonly<{ kind: "moments"; rows: ReadonlyArray<Readonly<{ at: string; words: string }>>; after: string | null }>;

const refuse = (): never => { throw new TypeError("MAIL_NOTICE_INVALID"); };
const record = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse();
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key)) ? value as Record<string, unknown> : refuse();
};
const line = (value: unknown, longest = 600): string =>
  typeof value === "string" && value.length > 0 && value.length <= longest && !/[\u0000-\u001f\u007f]/u.test(value) ? value : refuse();
const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000_000 ? value as number : refuse();
const list = <T>(value: unknown, most: number, read: (item: unknown) => T): T[] =>
  Array.isArray(value) && value.length > 0 && value.length <= most ? value.map(read) : refuse();

const wordsOf = (value: unknown): FrameWords => {
  const parts = list(value, 20, (part) => typeof part === "string" ? { words: line(part), bold: false } : { words: line(record(part, ["bold"]).bold), bold: true });
  return {
    html: parts.map((part) => part.bold ? `<strong>${escapeMailHtml(part.words)}</strong>` : escapeMailHtml(part.words)).join(""),
    text: parts.map((part) => part.words).join("")
  };
};

type NoticeButton = Readonly<{ linkOf: (url: string) => string | null; fallback: string }>;

/** How each kind of block is read back. A kind that is not here is refused. */
const BLOCKS: Readonly<Record<NoticeBlock["kind"], (value: unknown, button: NoticeButton) => FrameBlock>> = {
  paragraph: (value) => ({ kind: "paragraph", ...wordsOf(record(value, ["kind", "words"]).words) }),
  small: (value) => ({ kind: "small", ...wordsOf(record(value, ["kind", "words"]).words) }),
  heading: (value) => ({ kind: "heading", title: line(record(value, ["kind", "title"]).title, 120) }),
  button: (value, button) => {
    const block = record(value, ["kind", "label", "url"]);
    const url = line(block.url, 2_048);
    return button.linkOf(url) === url ? { kind: "button", label: line(block.label, 80), url, fallback: button.fallback } : refuse();
  },
  columns: (value) => ({ kind: "columns", points: list(record(value, ["kind", "points"]).points, 12, (point) => {
    const own = record(point, ["label", "value"]);
    return { label: line(own.label, 12), value: own.value === null ? null : count(own.value) };
  }) }),
  answers: (value) => ({ kind: "answers", rows: list(record(value, ["kind", "rows"]).rows, 10, (row) => {
    const own = record(row, ["name", "state", "calls", "note"]);
    return { name: line(own.name, 80), state: line(own.state, 160), note: own.note === null ? null : line(own.note, 300),
      calls: list(own.calls, 2, (stretch) => {
        const calls = record(stretch, ["label", "answered", "not_answered"]);
        return { label: line(calls.label, 24), answered: count(calls.answered), notAnswered: count(calls.not_answered) };
      }) };
  }) }),
  moments: (value) => {
    const block = record(value, ["kind", "rows", "after"]);
    if (!Array.isArray(block.rows)) return refuse();
    return { kind: "moments", after: block.after === null ? null : line(block.after),
      rows: block.rows.length === 0 ? [] : list(block.rows, 12, (row) => {
        const own = record(row, ["at", "words"]);
        return { at: line(own.at, 24), words: line(own.words, 300) };
      }) };
  }
};

function blockOf(value: unknown, button: NoticeButton): FrameBlock {
  const kind = typeof value === "object" && value !== null ? (value as { kind?: unknown }).kind : undefined;
  return typeof kind === "string" && Object.hasOwn(BLOCKS, kind) ? BLOCKS[kind as NoticeBlock["kind"]](value, button) : refuse();
}

/**
 * The blocks of a `notice` param. Refuses (`MAIL_NOTICE_INVALID`) anything that is not exactly the shapes above. `button.fallback` is the
 * line that introduces the full link under a button, which is also how the plain part gets the link.
 */
export function noticeBlocksOf(value: string, button: NoticeButton): FrameBlock[] {
  if (value.length > 65_536) return refuse();
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return refuse(); }
  return list(parsed, 40, (block) => blockOf(block, button));
}
