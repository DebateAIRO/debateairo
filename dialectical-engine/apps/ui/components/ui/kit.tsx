/*
 * The parts every screen of the redesign is put together from, in React: the same icons, small builders and markup as
 * the design's own kit (build/app/kit.js), so a screen built from these looks exactly like its design. The classes are
 * the ones in app/design/app.css. Words are never written here: every builder takes its words from the caller, who reads
 * them from the catalogue.
 */
import type { ReactNode, JSX, HTMLAttributes } from "react";

/* ---------- icons: one family, a 16 grid, 1.5 stroke (kit.js I) ---------- */
type IconProps = { className?: string };
const svg = (paths: ReactNode) =>
  function Icon({ className = "ic" }: IconProps): JSX.Element {
    return (
      <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {paths}
      </svg>
    );
  };

export const I = {
  tick: svg(<path d="M3.5 8.5 6.5 11.5 12.5 4.5" />),
  chev: svg(<path d="M4 6l4 4 4-4" />),
  right: svg(<path d="M6 4l4 4-4 4" />),
  left: svg(<path d="M10 4 6 8l4 4" />),
  x: svg(<path d="M4 4l8 8M12 4l-8 8" />),
  plus: svg(<path d="M8 3v10M3 8h10" />),
  globe: svg(<><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12" /></>),
  info: svg(<><circle cx="8" cy="8" r="6" /><path d="M8 7.4v3.4M8 5.2v.1" /></>),
  warn: svg(<><path d="M8 2.6 14 13H2L8 2.6z" /><path d="M8 6.8v2.8M8 11.3v.1" /></>),
  lock: svg(<><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></>),
  key: svg(<><circle cx="5.5" cy="10.5" r="2.5" /><path d="M7.4 8.6 13 3M11 5l1.6 1.6M9.4 6.6l1.2 1.2" /></>),
  mail: svg(<><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M2.5 4.5 8 9l5.5-4.5" /></>),
  phone: svg(<><rect x="4.5" y="2" width="7" height="12" rx="1.5" /><path d="M7.4 11.6h1.2" /></>),
  user: svg(<><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" /></>),
  users: svg(<><circle cx="6" cy="5.5" r="2.2" /><path d="M1.8 13c.5-2.2 2.1-3.4 4.2-3.4s3.7 1.2 4.2 3.4M10.6 3.6a2.2 2.2 0 0 1 0 3.9M12 9.9c1.2.5 2 1.6 2.3 3.1" /></>),
  card: svg(<><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M2 6.6h12M4.5 10h2.5" /></>),
  doc: svg(<><path d="M4 2h5l3 3v9H4V2z" /><path d="M9 2v3h3M6 8.5h4M6 11h4" /></>),
  download: svg(<path d="M8 2.5v8M4.8 7.6 8 10.8l3.2-3.2M3 13.5h10" />),
  upload: svg(<path d="M8 10.5v-8M4.8 5.4 8 2.2l3.2 3.2M3 13.5h10" />),
  search: svg(<><circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3.3 3.3" /></>),
  clock: svg(<><circle cx="8" cy="8" r="6" /><path d="M8 4.8V8l2.2 1.6" /></>),
  flag: svg(<path d="M4 14V2.5M4 3h8.5l-2 2.75 2 2.75H4" />),
  link: svg(<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />),
  eye: svg(<><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.8" /></>),
  trash: svg(<path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.8 7v3.6M9.2 7v3.6" />),
  pencil: svg(<path d="M10.5 2.8 13.2 5.5 5.6 13.1 2.6 13.4l.3-3 7.6-7.6z" />),
  send: svg(<path d="M13.5 2.5 2.5 7l4.3 1.7L8.5 13l5-10.5z" />),
  menu: svg(<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />),
  more: svg(<path d="M3.5 8h.1M8 8h.1M12.5 8h.1" />),
  copy: svg(<><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" /></>),
  refresh: svg(<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.4h-2.4" />),
  shield: svg(<path d="M8 2 13 4v4c0 3-2.2 5.2-5 6-2.8-.8-5-3-5-6V4l5-2z" />),
  out: svg(<path d="M6.5 2.5h-3v11h3M10 5l3 3-3 3M13 8H6.5" />),
  gear: svg(<><circle cx="8" cy="8" r="2" /><path d="M6.6 3.6L6.8 1.7L9.2 1.7L9.4 3.6L11.1 4.6L12.8 3.8L14.1 5.9L12.5 7L12.5 9L14.1 10.1L12.8 12.2L11.1 11.4L9.4 12.4L9.2 14.3L6.8 14.3L6.6 12.4L4.9 11.4L3.2 12.2L1.9 10.1L3.5 9L3.5 7L1.9 5.9L3.2 3.8L4.9 4.6z" /></>),
  book: svg(<path d="M3 3h4a1.5 1.5 0 0 1 1 .5 1.5 1.5 0 0 1 1-.5h4v9.5H9a1.5 1.5 0 0 0-1 .5 1.5 1.5 0 0 0-1-.5H3V3zM8 3.5V13" />),
  rows: svg(<><rect x="2.5" y="2.5" width="11" height="4.5" rx="1.2" /><rect x="2.5" y="9" width="11" height="4.5" rx="1.2" /></>),
  map: svg(<><circle cx="3.5" cy="8" r="1.5" /><circle cx="12.5" cy="3.5" r="1.5" /><circle cx="12.5" cy="12.5" r="1.5" /><path d="M5 8h2.5c1.6 0 1.6-4.5 3.5-4.5M7.5 8c1.6 0 1.6 4.5 3.5 4.5" /></>),
  chat: svg(<path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5V3.5z" />),
  help: svg(<><circle cx="8" cy="8" r="6" /><path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.7c-.5.3-.8.6-.8 1.2M8 11.3v.1" /></>),
  sun: svg(<><circle cx="8" cy="8" r="2.6" /><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" /></>),
  moon: svg(<path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" />)
} as const;
export type IconName = keyof typeof I;

/** One icon by name: `<Icon name="lock" />`. */
export function Icon({ name, className }: { name: IconName; className?: string }): JSX.Element {
  const Glyph = I[name];
  return <Glyph className={className} />;
}

export function Heart(): JSX.Element {
  return (
    <svg className="heart" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M12 21s-7.5-4.6-9.8-9.3C.6 8.2 2.6 4.5 6.2 4.5c2.1 0 3.9 1.1 5.8 3.3 1.9-2.2 3.7-3.3 5.8-3.3 3.6 0 5.6 3.7 4 7.2C19.5 16.4 12 21 12 21z" />
    </svg>
  );
}
export function RomanianFlag(): JSX.Element {
  return (
    <svg className="flag" viewBox="0 0 18 12" aria-hidden="true" focusable="false">
      <rect width="6" height="12" fill="#002B7F" /><rect x="6" width="6" height="12" fill="#FCD116" /><rect x="12" width="6" height="12" fill="#CE1126" />
    </svg>
  );
}
export function Spinner(): JSX.Element {
  return (
    <svg className="spin" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" opacity=".25" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(" ");

/* ---------- the trust words, the two sides, the four shades ---------- */
export type Trust = "sure" | "case" | "argued" | "failed" | "check";
const TRUST_CLASS: Record<Trust, string> = { sure: "t-sure", case: "t-case", argued: "t-argued", failed: "t-failed", check: "t-check" };
/** A trust word chip (kit.tw). */
export function TrustWord({ kind, children }: { kind: Trust; children: ReactNode }): JSX.Element {
  return <span className={`tw ${TRUST_CLASS[kind]}`}>{children}</span>;
}
/**
 * The four shades of a debate or a path (kit.mix): how many points ended sure, sure for the case, still argued, didn't hold. `same`: how many
 * only an AI of the writer's own company agreed with, in a grey of their own, so the bar never stands full of another shade over them.
 */
export function Mix({ sure = 0, cased = 0, same = 0, argued = 0, fell = 0 }: { sure?: number; cased?: number; same?: number; argued?: number; fell?: number }): JSX.Element {
  const parts: Array<[string, number]> = [["sh-sure", sure], ["sh-case", cased], ["sh-same", same], ["sh-argued", argued], ["sh-fell", fell]];
  return (
    <span className="mix" aria-hidden="true">
      {parts.filter(([, n]) => n > 0).map(([c, n]) => <span key={c} className={c} style={{ flexGrow: n }} />)}
    </span>
  );
}
/** What the four shades mean, in words (kit.key). `same`: the grey one's words, on a page whose bar shows it. */
export function ShadeKey({ sure, cased, same, argued, fell, only }: { sure: ReactNode; cased: ReactNode; same?: ReactNode; argued: ReactNode; fell: ReactNode;
  /** Only these shades, in their order (a page that never shows the others); none: no key. Absent: all four, as always. */
  only?: ReadonlySet<"SURE" | "SURE_FOR_CASE" | "STILL_ARGUED" | "DIDNT_HOLD"> }): JSX.Element | null {
  const grey = same === undefined ? null : <span><i className="sh-same" />{same}</span>;
  if (only !== undefined) {
    const shown = ([["SURE", "sh-sure", sure], ["SURE_FOR_CASE", "sh-case", cased], ["STILL_ARGUED", "sh-argued", argued], ["DIDNT_HOLD", "sh-fell", fell]] as const)
      .filter(([word]) => only.has(word));
    if (shown.length === 0 && grey === null) return null;
    return <p className="key">{shown.map(([word, shade, words]) => <span key={word}><i className={shade} />{words}</span>)}{grey}</p>;
  }
  return (
    <p className="key">
      <span><i className="sh-sure" />{sure}</span><span><i className="sh-case" />{cased}</span>
      <span><i className="sh-argued" />{argued}</span><span><i className="sh-fell" />{fell}</span>{grey}
    </p>
  );
}
/** "How sure: ..." over the large bar (kit.howSure). */
export function HowSure({ label, sentence, shares }: { label: ReactNode; sentence: ReactNode; shares: Parameters<typeof Mix>[0] }): JSX.Element {
  return (
    <div className="howSure">
      <p className="sm"><span className="mut">{label}</span> <span className="b">{sentence}</span></p>
      <Mix {...shares} />
    </div>
  );
}
/** Where a person is among the four steps of a question (kit.steps); at = 1 to 4. */
export function Steps({ labels, at, label }: { labels: readonly ReactNode[]; at: number; label: string }): JSX.Element {
  return (
    <ol className="steps" aria-label={label}>
      {labels.map((text, i) => (
        <li key={i} className={i + 1 < at ? "done" : i + 1 === at ? "on" : undefined} aria-current={i + 1 === at ? "step" : undefined}>
          <span className="knot" aria-hidden="true" /><span className="stepT">{text}</span>
        </li>
      ))}
    </ol>
  );
}
/** One line that says what a debate, a dig or a report is doing (kit.state): run, wait, done, bad. */
export function State({ kind = "done", children, extra, ...rest }: { kind?: "run" | "wait" | "done" | "bad"; children: ReactNode; extra?: ReactNode } & HTMLAttributes<HTMLSpanElement>): JSX.Element {
  return (
    <span className={`state ${kind}`} {...rest}>
      <i aria-hidden="true" /><span>{children}</span>{extra ? <span className="mut">{extra}</span> : null}
    </span>
  );
}
/** The line that says the text is made by AI, or that the product is in Beta (kit.aiNote / kit.betaNote). */
export function BadgeNote({ badge, children }: { badge: ReactNode; children: ReactNode }): JSX.Element {
  return <p className="ainote"><span className="aiBadge">{badge}</span><span>{children}</span></p>;
}
export function Stance({ side, children }: { side: "pro" | "con"; children: ReactNode }): JSX.Element {
  return <span className={`stance ${side}`}>{children}</span>;
}

/* ---------- colour and nicer cards (app.css "colour and nicer cards") ---------- */
export type TileKind = "" | "tell" | "ask" | "done" | "bad" | "pair";
/** An icon on a tinted square (kit.tile): "" grey, tell blue, ask orange, done ink, bad red, pair both. */
export function Tile({ icon, kind = "", size = "" }: { icon: IconName; kind?: TileKind; size?: "" | "sm" | "lg" }): JSX.Element {
  return <span className={cx("tile", kind, size)} aria-hidden="true"><Icon name={icon} /></span>;
}
export type FactItem = { icon?: IconName; kind?: TileKind; title?: ReactNode; text: ReactNode; key?: string };
/** Short facts as small cards with a tile each, where a bullet list would be (kit.facts). kind defaults to "tell". */
export function Facts({ items, cols = "", className }: { items: readonly FactItem[]; cols?: "" | "two" | "three"; className?: string }): JSX.Element {
  return (
    <ul className={cx("facts", cols, className)}>
      {items.map((f, i) => (
        <li className="fact" key={f.key ?? i}>
          <Tile icon={f.icon ?? "tick"} kind={f.kind === undefined ? "tell" : f.kind} size="sm" />
          <div>{f.title ? <p className="b">{f.title}</p> : null}<p>{f.text}</p></div>
        </li>
      ))}
    </ul>
  );
}
/** The round mark of a page that only says something (kit.spot); run = the ring turns (something is really running). */
export function Spot({ icon, kind = "pair", run = false }: { icon: IconName; kind?: TileKind; run?: boolean }): JSX.Element {
  return <span className={cx("spot", run && "run")} aria-hidden="true"><Tile icon={icon} kind={kind} size="lg" /></span>;
}
type SaysProps = {
  icon: IconName; kind?: TileKind; run?: boolean; label?: ReactNode; title: ReactNode; text?: ReactNode; acts?: ReactNode;
  more?: ReactNode; h?: "h-page" | "h-sec" | "h-huge" | "h-big"; tag?: "h1" | "h2" | "h3" | "p"; cls?: string; id?: string;
} & Omit<HTMLAttributes<HTMLElement>, "title">;
/** A page or a panel that only says one thing (kit.says): the round mark, a small label, the sentence, a line, the way on. */
export function Says({ icon, kind = "pair", run = false, label, title, text, acts, more, h = "h-page", tag = "h2", cls, id, className, ...rest }: SaysProps): JSX.Element {
  const Tag = tag;
  return (
    <section className={cx("says panel lg lit crest", cls, className)} {...rest}>
      <Spot icon={icon} kind={kind} run={run} />
      <div className="saysT">
        {label ? <p className="sm mut">{label}</p> : null}
        <Tag className={h} id={id}>{title}</Tag>
        {text ? <p className="t2">{text}</p> : null}
        {more}
        {acts ? <div className="saysA">{acts}</div> : null}
      </div>
    </section>
  );
}
/** A short thread travelling a surface's edge (kit.beam): only inside a positioned surface that is really running. */
export function Beam(): JSX.Element {
  return <span className="beam" aria-hidden="true" />;
}
/** The round mark on a card that says "this opens" (kit.cardGo). */
export function CardGo(): JSX.Element {
  return <span className="cardGo" aria-hidden="true"><I.right /></span>;
}

/* ---------- notices, dots ---------- */
/** A notice: an icon and words, never a coloured stripe (kit.note). kind: "", quiet, bad, tell, ask. */
export function Note({ kind = "", title, children, icon, role, className }: { kind?: "" | "quiet" | "bad" | "tell" | "ask"; title?: ReactNode; children?: ReactNode; icon?: IconName; role?: string; className?: string }): JSX.Element {
  return (
    <div className={cx("note", kind, className)} role={role}>
      <Icon name={icon ?? (kind === "bad" ? "warn" : "info")} />
      <div>{title ? <p className="b">{title}</p> : null}{children !== undefined && children !== null && children !== false ? (typeof children === "string" ? <p className="t2">{children}</p> : children) : null}</div>
    </div>
  );
}
/** Step n of a short flow, as dashes (kit.dots). */
export function Dots({ n, at, label }: { n: number; at: number; label: string }): JSX.Element {
  return (
    <span className="dots" role="img" aria-label={label}>
      {Array.from({ length: n }, (_, i) => <i key={i} className={i < at ? "on" : undefined} />)}
    </span>
  );
}

/* ---------- the upvote box (kit.vote / kit.voteMark) ---------- */
export function VoteArrow(): JSX.Element {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5 21 13h-5.2v7.5H8.2V13H3z" /></svg>;
}
/** The number as the upvote box writes it: whole below a thousand, then 1.2k, 12.3k, 123k, 1.2M, never rounded up. */
export function shortCount(n: number): string {
  return n < 1000 ? String(n) : n < 100000 ? `${Math.floor(n / 100) / 10}k` : n < 1000000 ? `${Math.floor(n / 1000)}k` : `${Math.floor(n / 100000) / 10}M`;
}

/* ---------- small helpers for class names ---------- */
export { cx };
