/**
 * The one look of every mail the site sends: the mark and the name, a headline, the mail's blocks, and a quiet footer.
 *
 * It is written for real mail programs. There is no picture (a blocked image would hide it), no web font (Gmail
 * ignores them), and no style sheet (several programs strip one): every rule is on its own element, and the layout
 * is tables, which Outlook for Windows needs. A plain-text part with the same words travels beside the HTML.
 *
 * This file imports nothing, so a caller that may not depend on the catalogues can still use it.
 */

/** Words that may hold a link: `html` is already escaped, `text` is the same words for the plain part. */
export type FrameWords = Readonly<{ html: string; text: string }>;

export type FrameBlock =
  /** A sentence or two of body text. */
  | Readonly<{ kind: "paragraph" } & FrameWords>
  /** Small print: validity, conditions, legal notes. */
  | Readonly<{ kind: "small" } & FrameWords>
  /** The closing line of a mail. */
  | Readonly<{ kind: "sign" } & FrameWords>
  /**
   * The one action of the mail. `fallback` introduces the full link for a mail program where the button fails; null
   * leaves that line out, for a mail whose sentence above the button already prints the link.
   */
  | Readonly<{ kind: "button"; label: string; url: string; fallback: string | null }>
  /** A second, quieter action, such as "Cancel this request". */
  | Readonly<{ kind: "link"; label: string; url: string }>
  /** A code the person types, shown large. */
  | Readonly<{ kind: "code"; value: string }>
  /** The grey box that says what to do when the person did not ask for this mail. */
  | Readonly<{ kind: "aside"; title: string } & FrameWords>
  /** Label and value rows: a receipt, or the facts of a decision. */
  | Readonly<{ kind: "facts"; rows: ReadonlyArray<Readonly<{ label: string } & FrameWords>> }>
  /** Preformatted lines, for commands the owner copies. */
  | Readonly<{ kind: "pre"; value: string }>
  /** The title of a part of a longer mail. */
  | Readonly<{ kind: "heading"; title: string }>
  /** A count at a few moments, as columns with the number above each; null where nothing was counted. */
  | Readonly<{ kind: "columns"; points: ReadonlyArray<Readonly<{ label: string; value: number | null }>> }>
  /** How each company answers: a line of words, then a bar for each stretch of time with the numbers beside it. */
  | Readonly<{ kind: "answers"; rows: ReadonlyArray<FrameAnswers> }>
  /** What happened, each with its time, and a closing line. */
  | Readonly<{ kind: "moments"; rows: ReadonlyArray<Readonly<{ at: string; words: string }>>; after: string | null }>;

export type FrameAnswers = Readonly<{
  name: string; state: string; calls: ReadonlyArray<Readonly<{ label: string; answered: number; notAnswered: number }>>; note: string | null;
}>;

export type FrameInput = Readonly<{
  /** The catalogue code of the mail's language, for `lang`. */
  language: string;
  direction: "ltr" | "rtl";
  subject: string;
  /** The line an inbox shows after the subject; null shows the start of the body instead. */
  preheader: string | null;
  brand: string;
  headline: string;
  blocks: ReadonlyArray<FrameBlock>;
  /** Small lines under the card: where to ask, and who sends the mail. */
  footer: ReadonlyArray<string>;
}>;

export function escapeMailHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const INK = "#121826";
const SOFT = "#4A5468";
const MUTED = "#5E6779";
const GROUND = "#F3F5F9";
const CARD = "#FFFFFF";
const LINE = "#E3E7EF";
const LINE_STRONG = "#D3D9E4";
const ACCENT = "#FF8A2A";
/** The two colours of a bar. The numbers stand beside every bar, so nothing is told by colour alone. */
const ANSWERED = "#2350D8";
const NOT_ANSWERED = "#E8701A";
const COLUMN_HEIGHT = 72;
const ANSWERS_LEGEND = "Blue: calls answered. Orange: calls not answered.";
const SANS = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
/** A fact longer than this is a sentence: its rows then read label above value, not side by side. */
const LONG_FACT = 64;

/** Every kind of block is drawn; a kind added to the type and forgotten here stops the build. */
function exhaustive(block: never): never {
  throw new TypeError(`MAIL_FRAME_BLOCK_UNKNOWN:${JSON.stringify(block)}`);
}

/** A six-digit code is shown as two groups of three; copying it still gives the digits alone. */
function codeHtml(value: string): string {
  const safe = escapeMailHtml(value);
  return /^\d{6}$/.test(value)
    ? `<span>${safe.slice(0, 3)}</span><span style="padding-left:0.4em">${safe.slice(3)}</span>`
    : safe;
}

/** Bars are table cells with a background: no picture to block, and nothing to run. */
function columnsHtml(points: ReadonlyArray<Readonly<{ label: string; value: number | null }>>): string {
  const top = Math.max(1, ...points.map((point) => point.value ?? 0));
  const bar = (value: number): string => {
    const height = Math.max(1, Math.round(value / top * COLUMN_HEIGHT));
    return `<table ${TABLE} width="100%"><tr><td height="${height}" bgcolor="${ANSWERED}" style="height:${height}px;font-size:1px;line-height:1px">&nbsp;</td></tr></table>`;
  };
  return `<table ${TABLE} width="100%" style="table-layout:fixed;margin:0 0 6px"><tr>`
    + points.map(({ value }) => `<td valign="bottom" align="center" height="96" style="padding:0 2px;font-size:13px;color:${INK}">${value === null ? "?" : `${value}${value > 0 ? bar(value) : ""}`}</td>`).join("")
    + "</tr><tr>"
    + points.map((point) => `<td align="center" style="border-top:1px solid ${LINE_STRONG};padding-top:5px;font-size:11px;color:${SOFT}">${escapeMailHtml(point.label)}</td>`).join("")
    + "</tr></table>";
}

const answeredWords = (answered: number, notAnswered: number): string => answered + notAnswered === 0 ? "no calls" : `${answered} of ${answered + notAnswered}`;

function answersHtml(rows: ReadonlyArray<FrameAnswers>, side: "left" | "right"): string {
  const part = (width: number, colour: string): string =>
    width === 0 ? "" : `<td width="${width}%" height="10" bgcolor="${colour}" style="font-size:1px;line-height:10px">&nbsp;</td>`;
  const stretch = ({ label, answered, notAnswered }: FrameAnswers["calls"][number]): string => {
    const all = answered + notAnswered;
    // A few calls that failed among many still show: the bar is full only when every call was answered, and empty only when none was.
    const width = all === 0 ? 0 : answered === all ? 100 : answered === 0 ? 0 : Math.min(99, Math.max(1, Math.round(answered / all * 100)));
    return `<tr><td width="84" style="padding:3px 6px 3px 0;font-size:13px;color:${SOFT}">${escapeMailHtml(label)}</td><td style="padding:3px 0">`
      + (all === 0 ? "&nbsp;" : `<table ${TABLE} width="100%"><tr>${part(width, ANSWERED)}${part(100 - width, NOT_ANSWERED)}</tr></table>`)
      + `</td><td width="76" align="right" style="padding:3px 0 3px 6px;font-size:13px">${answeredWords(answered, notAnswered)}</td></tr>`;
  };
  return `<table ${TABLE} width="100%" style="border:1px solid ${LINE};border-radius:10px;margin:0 0 8px">`
    + rows.map((row, index) => `<tr><td style="${index === 0 ? "" : `border-top:1px solid ${LINE};`}padding:12px 14px;text-align:${side}"><strong>${escapeMailHtml(row.name)}</strong>: ${escapeMailHtml(row.state)}`
      + `<table ${TABLE} width="100%" style="table-layout:fixed;margin:6px 0 4px">${row.calls.map(stretch).join("")}</table>`
      + (row.note === null ? "" : `<span style="font-size:14px;color:${SOFT}">${escapeMailHtml(row.note)}</span>`) + "</td></tr>").join("")
    + `</table><p style="margin:0 0 6px;font-size:13px;color:${SOFT}">${ANSWERS_LEGEND}</p>`;
}

function blockHtml(block: FrameBlock, side: "left" | "right"): string {
  switch (block.kind) {
    case "paragraph":
      return `<p style="margin:0 0 16px">${block.html}</p>`;
    case "small":
      return `<p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:${SOFT}">${block.html}</p>`;
    case "sign":
      return `<p style="margin:4px 0 16px;color:${SOFT}">${block.html}</p>`;
    case "button":
      return [
        `<table ${TABLE} style="margin:4px 0 12px"><tr><td bgcolor="${ACCENT}" style="border-radius:8px">`
          + `<a style="display:inline-block;padding:13px 22px;font-family:${SANS};font-size:16px;font-weight:bold;color:${INK};text-decoration:none" href="${escapeMailHtml(block.url)}">${escapeMailHtml(block.label)}</a>`
          + "</td></tr></table>",
        ...(block.fallback === null ? [] : [
          `<p style="margin:0 0 16px;font-size:12.5px;line-height:1.5;color:${MUTED};word-break:break-all">${escapeMailHtml(block.fallback)}<br>`
            + `<a href="${escapeMailHtml(block.url)}">${escapeMailHtml(block.url)}</a></p>`
        ])
      ].join("\n");
    case "link":
      return `<p style="margin:0 0 16px;font-weight:bold"><a href="${escapeMailHtml(block.url)}">${escapeMailHtml(block.label)}</a></p>`;
    case "code":
      return `<p style="margin:0 0 16px;padding:16px 10px;background:${GROUND};border:1px solid ${LINE_STRONG};border-radius:10px;`
        + `text-align:center;font-family:Menlo,Consolas,monospace;font-size:32px;line-height:1.2;font-weight:bold;letter-spacing:3px">${codeHtml(block.value)}</p>`;
    case "aside":
      return `<table ${TABLE} width="100%" style="margin:4px 0 16px"><tr><td style="padding:14px 16px;background:${GROUND};border-radius:10px;`
        + `font-size:14.5px;line-height:1.55;color:${SOFT};text-align:${side}"><strong style="color:${INK}">${escapeMailHtml(block.title)}</strong><br>${block.html}</td></tr></table>`;
    case "facts": {
      // Short facts (a receipt) sit side by side, the value in bold at the far edge. Facts that are sentences (the
      // reasons of a decision) would wrap badly that way, so each is a small label with its sentence below.
      const stacked = block.rows.some((row) => row.text.length > LONG_FACT);
      return `<table ${TABLE} width="100%" style="margin:0 0 16px;border:1px solid ${LINE};border-radius:10px;font-size:15px">`
        + block.rows.map((row, index) => {
          const edge = index === 0 ? "" : `border-top:1px solid ${LINE};`;
          if (stacked) {
            return `<tr><td style="${edge}padding:10px 14px;text-align:${side}"><span style="font-size:13px;color:${SOFT}">${escapeMailHtml(row.label)}</span><br>${row.html}</td></tr>`;
          }
          return `<tr><td valign="top" style="${edge}padding:10px 14px;color:${SOFT};text-align:${side}">${escapeMailHtml(row.label)}</td>`
            + `<td valign="top" style="${edge}padding:10px 14px;font-weight:bold;text-align:${side === "left" ? "right" : "left"}">${row.html}</td></tr>`;
        }).join("")
        + "</table>";
    }
    case "pre":
      return `<pre style="white-space:pre-wrap;font-family:monospace">${escapeMailHtml(block.value)}</pre>`;
    case "heading":
      return `<p style="margin:26px 0 10px;font-size:17px;font-weight:bold">${escapeMailHtml(block.title)}</p>`;
    case "columns":
      return columnsHtml(block.points);
    case "answers":
      return answersHtml(block.rows, side);
    case "moments":
      return `<p style="margin:0 0 16px;font-size:15px">${[
        ...block.rows.map((row) => `<strong>${escapeMailHtml(row.at)}</strong>&nbsp; ${escapeMailHtml(row.words)}`),
        ...(block.after === null ? [] : [escapeMailHtml(block.after)])
      ].join("<br>")}</p>`;
    default:
      return exhaustive(block);
  }
}

/** The block in the plain part, or null when it adds nothing there. */
function blockText(block: FrameBlock): string | null {
  switch (block.kind) {
    case "paragraph":
    case "small":
    case "sign":
      return block.text;
    case "button":
      // A button with no fallback line follows a sentence that already prints its link.
      if (block.fallback === null) return null;
      return `${block.label}:\n${block.url}`;
    case "link":
      // The link stands on a line of its own, so a long one is never broken by the words before it.
      return `${block.label}:\n${block.url}`;
    case "code":
      return block.value;
    case "aside":
      return `${block.title}\n${block.text}`;
    case "facts":
      // A label that already ends in a colon (a translated lead-in used as a label) is not given a second one.
      return block.rows.map((row) => `${row.label}${/[:：]$/u.test(row.label) ? "" : ":"} ${row.text}`).join("\n");
    case "pre":
      return block.value;
    case "heading":
      return block.title;
    case "columns":
      return block.points.map((point) => `${point.label}: ${point.value ?? "not counted"}`).join("\n");
    case "answers":
      return block.rows.map((row) => [`${row.name}: ${row.state}`,
        ...row.calls.map((calls) => `  ${calls.label}: ${calls.answered + calls.notAnswered === 0 ? "no calls" : `${answeredWords(calls.answered, calls.notAnswered)} calls answered`}`),
        ...(row.note === null ? [] : [`  ${row.note}`])].join("\n")).join("\n");
    case "moments":
      return [...block.rows.map((row) => `${row.at}  ${row.words}`), ...(block.after === null ? [] : [block.after])].join("\n");
    default:
      return exhaustive(block);
  }
}

/** The mail as HTML and as plain text. Both carry the same words in the same order. */
export function renderMailFrame(input: FrameInput): Readonly<{ html: string; text: string }> {
  const side = input.direction === "rtl" ? "right" : "left";
  const preheader = input.preheader === null ? [] : [
    // Shown by the inbox beside the subject, and hidden in the opened mail.
    `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${GROUND}">${escapeMailHtml(input.preheader)}</div>`
  ];
  const html = [
    "<!doctype html>",
    `<html lang="${escapeMailHtml(input.language)}" dir="${input.direction}">`,
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeMailHtml(input.subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:${GROUND};color:${INK};font-family:${SANS};font-size:16px;line-height:1.6">`,
    ...preheader,
    `<table ${TABLE} width="100%" bgcolor="${GROUND}" style="background:${GROUND}"><tr><td align="center" style="padding:28px 14px">`,
    `<table ${TABLE} width="100%" bgcolor="${CARD}" style="max-width:540px;background:${CARD};border:1px solid ${LINE};border-radius:12px">`
      + `<tr><td style="padding:26px 30px 14px;font-family:${SANS};font-size:16px;line-height:1.6;color:${INK};text-align:${side}">`,
    `<p style="margin:0 0 18px;padding:0 0 16px;border-bottom:1px solid ${LINE};font-family:${SERIF};font-size:17px;font-weight:bold">`
      + `<span style="color:${ACCENT}">&#9670;</span>&nbsp; ${escapeMailHtml(input.brand)}</p>`,
    `<h1 style="margin:0 0 16px;font-family:${SERIF};font-size:24px;line-height:1.25;font-weight:bold">${escapeMailHtml(input.headline)}</h1>`,
    ...input.blocks.map((block) => blockHtml(block, side)),
    "</td></tr></table>",
    `<table ${TABLE} width="100%" style="max-width:540px"><tr><td style="padding:16px 8px 0;font-family:${SANS};font-size:12.5px;line-height:1.55;color:${MUTED};text-align:${side}">`,
    ...input.footer.map((line) => `<p style="margin:0 0 6px">${escapeMailHtml(line)}</p>`),
    "</td></tr></table>",
    "</td></tr></table>",
    "</body></html>",
    ""
  ].join("\n");
  const text = [input.headline, ...input.blocks.map(blockText).filter((part) => part !== null)].join("\n\n") + `\n\n-- \n${input.footer.join("\n")}\n`;
  return Object.freeze({ html, text });
}
