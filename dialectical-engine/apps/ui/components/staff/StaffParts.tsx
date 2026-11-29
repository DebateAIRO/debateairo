"use client";

/*
 * The parts the staff pages are put together from (build/app/screens/60-staff.js): a head (a tile, then words), a group
 * of the page (a tray with its head), a tag, the plain button that decides, the confirm box every change opens, a result
 * said in place, the fields. They render that module's markup exactly; their words always come from the caller.
 */
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type JSX, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx, I, Tile, type IconName, type TileKind } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";

/** A word the staff catalogue does not hold (it is kept in `misc`): the page hands it in with the staff words; English otherwise. */
export function tm(catalog: MessageCatalog | undefined, key: string, vars?: Readonly<Record<string, string | number>>): string {
  return t(catalog !== undefined && key in catalog ? catalog : (miscEnglish as MessageCatalog), key, vars);
}

/**
 * A catalogue sentence cut where the design shows two parts: its first sentence, and the rest (null when there is none).
 * The words are the catalogue's own, in its own order.
 */
export function firstSentence(text: string): readonly [string, string | null] {
  const match = /^(.+?[.?!。？！])\s+(\S[\s\S]*)$/u.exec(text);
  return match === null ? [text, null] : [match[1]!, match[2]!];
}

const SLOT = "⁣⁣";
/** A catalogue line with one value set apart (an id in `.sf-id`): the words around it stay the catalogue's. */
export function withSlot(catalog: MessageCatalog | undefined, key: string, name: string, value: ReactNode, vars: Readonly<Record<string, string | number>> = {}): JSX.Element {
  const [before = "", after = ""] = t(catalog, key, { ...vars, [name]: SLOT }).split(SLOT);
  return <>{before}{value}{after}</>;
}

/** A chip (kit `tag`): kind "", ink, line, tell, ask. */
export function Tag({ kind = "", children }: { kind?: "" | "ink" | "line" | "tell" | "ask"; children: ReactNode }): JSX.Element {
  return <span className={cx("tag", kind)}>{children}</span>;
}
/** A list of chips (`sf-tags`). */
export function Tags({ items, label }: { items: readonly ReactNode[]; label?: string }): JSX.Element {
  return <ul className="sf-tags" aria-label={label}>{items.map((item, index) => <li key={index}><Tag>{item}</Tag></li>)}</ul>;
}

/** A head: a tile that says what kind of block this is, then its words. `lead` is the larger head that leads a group or a panel. */
export function Hd({ icon, kind = "", lead = false, children }: { icon: IconName; kind?: TileKind; lead?: boolean; children: ReactNode }): JSX.Element {
  return (
    <div className={cx("sf-hd", lead && "md")}>
      <Tile icon={icon} kind={kind} size={lead ? "" : "sm"} />
      <div className="sf-hdT">{children}</div>
    </div>
  );
}

/** A button that approves, refuses, removes, hides or disables: it never lifts, it only darkens. A switched-off one is drawn off. */
export const Plain = forwardRef(function Plain({ cls = "", className, disabled, type = "button", ...rest }: { cls?: string } & ButtonHTMLAttributes<HTMLButtonElement>, ref: Ref<HTMLButtonElement>): JSX.Element {
  return <button ref={ref} type={type} className={cx("btn", cls, "sf-plain", disabled && "off", className)} disabled={disabled} {...rest} />;
});
/** Any other button (kit `btn`). A switched-off one is drawn off. */
export const Btn = forwardRef(function Btn({ cls = "", className, disabled, type = "button", ...rest }: { cls?: string } & ButtonHTMLAttributes<HTMLButtonElement>, ref: Ref<HTMLButtonElement>): JSX.Element {
  return <button ref={ref} type={type} className={cx("btn", cls, disabled && "off", className)} disabled={disabled} {...rest} />;
});

/** A result said in place (recorded, registered, approved): a small card with the ink tile of "done". */
export function Done({ title, text }: { title?: ReactNode; text?: ReactNode }): JSX.Element {
  return (
    <ul className="facts">
      <li className="fact"><Tile icon="tick" kind="done" size="sm" /><div>{title ? <p className="b">{title}</p> : null}{text ? <p>{text}</p> : null}</div></li>
    </ul>
  );
}
/** Something did not go through (kit's error line). */
export function Failed({ children, id }: { children: ReactNode; id?: string }): JSX.Element {
  return <p className="err" id={id}><I.warn /><span>{children}</span></p>;
}
/** An outcome said where it happened: done, or the error line, in a live region. */
export const Outcome = forwardRef(function Outcome({ good, text, focusable = false, className, ...rest }: { good: boolean; text: ReactNode; focusable?: boolean; className?: string } & Record<`data-${string}`, string | undefined>, ref: Ref<HTMLDivElement>): JSX.Element {
  return <div ref={ref} role="status" className={cx("sf-outcome", className)} tabIndex={focusable ? -1 : undefined} data-good={good ? "true" : "false"} {...rest}>{good ? <Done title={text} /> : <Failed>{text}</Failed>}</div>;
});

/**
 * The confirm box every change opens: the question, what follows from it, the security-key line, Confirm and Cancel. It
 * asks the person, so the question sits on the orange tint. With `inner` (a form that belongs to the step) only the question
 * is tinted and the form stays plain under it, inside the same outline. `line` is the catalogue's sentence, cut in two where
 * the design shows two parts.
 */
export function AskBox({ line, keyLine, confirm, cancel, onConfirm, onCancel, confirmDisabled = false, cancelDisabled = false, inner, confirmRef, lineRef, attrs = {} }: {
  line: string; keyLine: ReactNode; confirm: ReactNode; cancel: ReactNode; onConfirm: () => void; onCancel: () => void;
  confirmDisabled?: boolean; cancelDisabled?: boolean; inner?: ReactNode; confirmRef?: Ref<HTMLButtonElement>; lineRef?: Ref<HTMLDivElement>;
  attrs?: Record<`data-${string}`, string>;
}): JSX.Element {
  const [question, rest] = firstSentence(line);
  const acts = (
    <div className="row g8 sf-askActs">
      <Plain ref={confirmRef} cls="sm" disabled={confirmDisabled} onClick={onConfirm}>{confirm}</Plain>
      <Plain cls="out sm" disabled={cancelDisabled} onClick={onCancel}>{cancel}</Plain>
    </div>
  );
  // The sentence stays one line for a screen reader (and for focus, which lands on it): its two parts, with the space between.
  const words = <div className="sf-askLine" ref={lineRef} tabIndex={lineRef === undefined ? undefined : -1}><p className="b">{question}</p>{rest !== null ? <>{" "}<p>{rest}</p></> : null}</div>;
  return inner !== undefined && inner !== null
    ? (
      <div className="sf-askBox" role="group" {...attrs}>
        <div className="note ask sf-ask"><I.key /><div>{words}</div></div>
        <div className="sf-askIn">{inner}<p className="t2">{keyLine}</p>{acts}</div>
      </div>
    )
    : (
      <div className="note ask sf-ask" role="group" {...attrs}>
        <I.key />
        <div>{words}<p className="sm t2">{keyLine}</p>{acts}</div>
      </div>
    );
}

/**
 * A group of the page: its tile (what kind of group it is right now), its name, what it is for, the actions that belong to
 * the whole group, then its panels. kind "ask" while something waits on a staff member there, "tell" where it reports.
 * `count` is how many things wait on a staff member there; the page's tabs show it on the group's tab.
 */
export function Tray({ id, title, hint, fact, icon, kind = "", acts, children, busy, count, attrs = {} }: {
  id: string; title: ReactNode; hint?: ReactNode; fact?: ReactNode; icon: IconName; kind?: TileKind; acts?: ReactNode; children: ReactNode; busy?: boolean;
  count?: number; attrs?: Record<`data-${string}`, string | undefined>;
}): JSX.Element {
  return (
    <section className="tray" id={`sf-${id}`} aria-labelledby={`sf-${id}-t`} aria-busy={busy} data-nav-section={id} data-tab-count={count === undefined ? undefined : String(count)} {...attrs}>
      <div className="sf-top">
        <Hd icon={icon} kind={kind} lead>
          <div className="stack g4">
            <h2 className="h-sec" id={`sf-${id}-t`}>{title}</h2>
            {hint ? <p className="sm t2 sf-hint">{hint}</p> : null}
            {fact ? <p className="b sf-fact">{fact}</p> : null}
          </div>
        </Hd>
        {acts ? <div className="row g8 nowrap sf-topActs">{acts}</div> : null}
      </div>
      {children}
    </section>
  );
}
/** A group with nothing in it: an open slot, not a card. */
export function None({ children, ...rest }: { children: ReactNode } & Record<`data-${string}`, string | undefined>): JSX.Element {
  return <p className="sf-none" {...rest}>{children}</p>;
}

/** A log of what changed: its head, then one row per line, newest first. */
export function LogPanel({ title, empty, children, attrs = {} }: { title: ReactNode; empty: ReactNode; children: readonly ReactNode[]; attrs?: Record<`data-${string}`, string | undefined> }): JSX.Element {
  return (
    <div className="panel stack g16">
      <Hd icon="clock"><h3 className="sf-h">{title}</h3></Hd>
      {children.length > 0 ? <ul className="rows" {...attrs}>{children}</ul> : <p className="t2">{empty}</p>}
    </div>
  );
}
export function LogRow({ what, who, at, when, children, whatClass = "sf-id" }: { what: ReactNode; who: ReactNode; at: string; when: ReactNode; children?: ReactNode; whatClass?: string }): JSX.Element {
  return (
    <li className="sf-logRow">
      <div className="stack g4"><p className={whatClass}>{what}</p><p className="sm t2 sf-id">{who}</p>{children}</div>
      <time className="sm t2 num nowrap" dateTime={at}>{when}</time>
    </li>
  );
}

/* ---------- fields (kit field, area, select, chk, rad): the real controls, drawn the design's way ---------- */
type FieldProps = { label: ReactNode; id: string; help?: ReactNode; helpId?: string } & InputHTMLAttributes<HTMLInputElement>;
export const Field = forwardRef(function Field({ label, id, help, helpId, className, ...input }: FieldProps, ref: Ref<HTMLInputElement>): JSX.Element {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <input ref={ref} className={cx("input", className)} id={id} {...input} />
      {help ? <p className="help" id={helpId}>{help}</p> : null}
    </div>
  );
});
export const Area = forwardRef(function Area({ label, id, help, className, ...area }: { label: ReactNode; id: string; help?: ReactNode } & TextareaHTMLAttributes<HTMLTextAreaElement>, ref: Ref<HTMLTextAreaElement>): JSX.Element {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <textarea ref={ref} className={cx("textarea", className)} id={id} {...area} />
      {help ? <p className="help">{help}</p> : null}
    </div>
  );
});
export function Select({ label, id, children, ...select }: { label: ReactNode; id: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>): JSX.Element {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <span className="selWrap"><select className="select" id={id} {...select}>{children}</select><I.chev /></span>
    </div>
  );
}
/** A checkbox: the real one is kept for the form and the keyboard, the drawn box shows its state. */
export function Chk({ label, className, ...input }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">): JSX.Element {
  return (
    <label className={cx("chk", input.checked === true && "on", className)}>
      <input type="checkbox" className="sf-in" {...input} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span><span>{label}</span>
    </label>
  );
}
export function Rad({ label, className, ...input }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">): JSX.Element {
  return (
    <label className={cx("rad", input.checked === true && "on", className)}>
      <input type="radio" className="sf-in" {...input} />
      <span className="radBox" aria-hidden="true" /><span>{label}</span>
    </label>
  );
}
