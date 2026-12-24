"use client";

import { useId, type ReactNode } from "react";
import { I } from "@/components/ui/kit";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import type { PathPlanRow, PlanPath } from "@/lib/v4/pathPlan";

/*
 * The rows of the ticked list (V4PathPicker.tsx holds what they do): one path, with its tick box and one second control
 * beside it; and a linked path, its paths in one blue band under one number, with the joined words under them.
 */

const icon = (paths: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
);
const LinkIcon = () => icon(<><path d="M10 14a4.5 4.5 0 0 0 6.6.4l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.4 1.4" /><path d="M14 10a4.5 4.5 0 0 0-6.6-.4l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4" /></>);
const UnlinkIcon = () => icon(<path d="M17 13.8l2.6-2.4A4.5 4.5 0 0 0 13.2 5l-1.6 1.6M7 10.2l-2.6 2.4A4.5 4.5 0 0 0 10.8 19l1.6-1.6M4 4l16 16" />);
const OverlapIcon = () => icon(<><circle cx="9" cy="12" r="6" /><circle cx="15" cy="12" r="6" /></>);

/** The names of paths put together, as one name. */
export function namesOf(paths: readonly PlanPath[]): string {
  return paths.map((path) => path.title).join(" + ");
}

/** The words every one of the AIs' texts is marked with; none on the person's. */
export const aiMark = (path: PlanPath): "true" | undefined => path.wording === "PERSON" ? undefined : "true";

/** While the person chooses what to link: the row they started from, one they can press, or one out of reach. */
export type LinkingRole = "SOURCE" | "TARGET" | "AWAY" | null;

/** What a row's controls do; the picker owns the plan, the focus and what is read out. */
export type RowActs = Readonly<{
  toggle(key: string, on: boolean): void;
  startLinking(key: string): void;
  cancelLinking(): void;
  linkTo(key: string): void;
  takeOut(key: string): void;
  takeApart(key: string): void;
  remove(key: string): void;
  dismissNote(key: string): void;
}>;

/** The whole row as one target while the person chooses what to link with. */
function LinkTarget({ rowKey, name, linking, unticked, overlaps, catalog, acts }: Readonly<{
  rowKey: string; name: string; linking: string; unticked: boolean; overlaps: boolean; catalog: MessageCatalog; acts: RowActs;
}>) {
  const label = [
    t(catalog, "v4.pick.a11y.linkWith", { from: linking, title: name }),
    ...(unticked ? [t(catalog, "v4.pick.a11y.notTicked")] : []), ...(overlaps ? [t(catalog, "v4.pick.a11y.overlaps")] : [])
  ].join(" ");
  return (
    <button
      type="button" className={overlaps ? "pk-over pk-over--best" : "pk-over"} data-pick-target={rowKey} data-pick-unticked={unticked ? "true" : undefined}
      aria-label={label} onClick={() => acts.linkTo(rowKey)}
    />
  );
}

/** What sits beside a path: Link, Cancel, Take out or Remove; or, on a row that can be pressed, what a press there does. */
function SecondControl({ act, label, name, children, plain, onPress }: Readonly<{
  act: string; label: string; name: string; children: ReactNode; plain: boolean; onPress(): void;
}>) {
  return (
    <button type="button" className={plain ? "pk-lk pk-lk--plain" : "pk-lk"} data-pick-act={act} aria-label={name} onClick={onPress}>
      <span aria-hidden="true">{children}</span>{label}
    </button>
  );
}

/**
 * What a dig's card has beside its words: what it is, above them; under the card, what can be done with it. `held`: why no dig can take it
 * now, in place of its tick box; among linked ones it can only be taken out. `lang`: the language of its words, where not the page's.
 */
export type RowExtras = Readonly<{ above?: ReactNode; below?: ReactNode; held?: ReactNode; lang?: string }>;

export type V4PathRowProps = RowExtras & Readonly<{
  path: PlanPath;
  n: number | null;
  ticked: boolean;
  /** The person added it: it can be taken off the list while it is not ticked. */
  own: boolean;
  /** Inside a linked path of this many; null: a path of its own. */
  linkedOf: number | null;
  role: LinkingRole;
  /** What is being linked, by name, while something is. */
  linking: string | null;
  /** There is a row it can be linked with. */
  linkable: boolean;
  /** The title of the path it overlaps with, and whether that one is the path being linked. */
  overlap: Readonly<{ title: string; withLinking: boolean }> | null;
  /** Why a press here did nothing, with a way on. */
  note: string | null;
  /** Its question alone, in full: a card's title is only the start of it. */
  whole?: boolean;
  catalog: MessageCatalog;
  acts: RowActs;
}>;

export function V4PathRow(props: V4PathRowProps) {
  const { path, n, ticked, own, linkedOf, role, linking, linkable, overlap, note, catalog, acts } = props;
  const id = useId();
  const { key, title, question } = path;
  const classes = ["pk-row"];
  if (ticked) classes.push("pk-row--on");
  if (role !== null) classes.push(`pk-row--${role.toLowerCase()}`);
  let second: ReactNode = null;
  if (role === "SOURCE") {
    second = <SecondControl act="cancel" plain label={t(catalog, "v4.start.rewrite.cancel")} name={t(catalog, "v4.pick.a11y.cancel", { title })} onPress={acts.cancelLinking}><I.x /></SecondControl>;
  } else if (role === "TARGET") {
    second = <div className="pk-lk pk-lk--here" aria-hidden="true"><span><LinkIcon /></span>{t(catalog, "v4.pick.linkHere")}</div>;
  } else if (linking === null && linkedOf !== null && (linkedOf > 2 || props.held !== undefined)) {
    second = <SecondControl act="out" plain label={t(catalog, "v4.pick.takeOut")} name={props.held === undefined ? t(catalog, "v4.pick.a11y.takeOut", { title }) : `${t(catalog, "v4.pick.takeOut")}: ${title}`} onPress={() => acts.takeOut(key)}><UnlinkIcon /></SecondControl>;
  } else if (linking === null && linkedOf === null && ticked && linkable) {
    second = <SecondControl act="link" plain={false} label={t(catalog, "v4.pick.link")} name={t(catalog, "v4.pick.a11y.link", { title })} onPress={() => acts.startLinking(key)}><LinkIcon /></SecondControl>;
  } else if (linking === null && own && !ticked) {
    second = <SecondControl act="remove" plain label={t(catalog, "v4.start.menu.remove")} name={t(catalog, "v4.pick.a11y.remove", { title })} onPress={() => acts.remove(key)}><I.x /></SecondControl>;
  }
  // A question that only says the title again (the person's own words, a pick's) is not said twice.
  const whole = props.whole === true;
  const more = whole || question.trim() === title.trim() ? null : question;
  const describedBy = [more === null ? null : `${id}d`, overlap === null ? null : `${id}o`].filter((one) => one !== null).join(" ");
  const words = (
    <span className="pk-tx">
      {props.above === undefined ? null : <span className="pk-kind">{props.above}</span>}
      <span id={`${id}t`} className={whole ? "pk-ti pk-ti--whole" : "pk-ti"} lang={props.lang} dir="auto" data-ai-generated={aiMark(path)}>{whole ? question : title}</span>
      {more === null ? null : <span id={`${id}d`} className="pk-de" lang={props.lang} dir="auto" data-ai-generated={aiMark(path)}>{more}</span>}
      {path.tag !== "ADDED_BY_YOU" ? null : <span className="pk-de">{t(catalog, "v4.start.tag.ADDED_BY_YOU")}</span>}
      {!path.isNew ? null : <span className="pk-de">{t(catalog, "v4.start.tag.new")}</span>}
      {overlap === null ? null : <span id={`${id}o`} className="pk-ov"><OverlapIcon /><span>{t(catalog, "v4.pick.overlaps", { title: overlap.title })}</span></span>}
    </span>
  );
  return (
    <li className={classes.join(" ")} data-pick-row={key}>
      {linkedOf !== null ? null : (
        <div className="pk-gut" aria-hidden="true">{n === null ? null : <span key={n} className="pk-num">{n}</span>}</div>
      )}
      <div className="pk-card">
        {props.held !== undefined ? <div className="pk-pick" data-pick-held={key}><I.clock />{words}</div> : <label className="pk-pick" inert={linking !== null}>
          <input
            type="checkbox" checked={ticked} data-pick-box={key} aria-labelledby={`${id}t`} aria-describedby={describedBy === "" ? undefined : describedBy}
            onChange={(event) => acts.toggle(key, event.target.checked)}
          />
          <span className="pk-box" aria-hidden="true"><I.tick /></span>
          {words}
        </label>}
        {second}
      </div>
      {props.below === undefined && props.held === undefined ? null : <div className="pk-below" inert={linking !== null}>{props.held}{props.below}</div>}
      {role !== "TARGET" || linking === null ? null : (
        <LinkTarget rowKey={key} name={title} linking={linking} unticked={!ticked} overlaps={overlap?.withLinking === true} catalog={catalog} acts={acts} />
      )}
      {note === null ? null : (
        <div className="pk-cap" data-pick-note={key}>
          <p>{note}</p>
          <div className="pk-acts">
            {!linkable ? null : <button type="button" className="btn quiet pk-quiet" data-pick-act="capLink" aria-label={t(catalog, "v4.pick.a11y.link", { title })} onClick={() => acts.startLinking(key)}><LinkIcon />{t(catalog, "v4.pick.link")}</button>}
            <button type="button" className="btn quiet pk-quiet" data-pick-act="capNo" onClick={() => acts.dismissNote(key)}>{t(catalog, "v4.start.rewrite.cancel")}</button>
          </div>
        </div>
      )}
    </li>
  );
}

export type V4PathGroupProps = Readonly<{
  row: Extract<PathPlanRow, { kind: "LINKED" }>;
  role: LinkingRole;
  linking: string | null;
  linkable: boolean;
  /** One of its paths overlaps with what is being linked. */
  overlaps: boolean;
  /** Why the last link was not made. */
  note: string | null;
  /** Its paths' rows. */
  children: ReactNode;
  /** The joined words' box. */
  joined: ReactNode;
  catalog: MessageCatalog;
  locale: string;
  acts: RowActs;
}>;

export function V4PathGroup(props: V4PathGroupProps) {
  const { row, role, linking, linkable, overlaps, note, catalog, locale, acts } = props;
  const names = namesOf(row.from);
  const away = role === "TARGET" || role === "AWAY";
  return (
    <li className={role === null ? "pk-group" : `pk-group pk-group--${role.toLowerCase()}`} data-pick-group={row.key}>
      {/* The bracket takes the paths apart for a pointer; the button under them does the same for everyone. */}
      <button type="button" className="pk-bracket" tabIndex={-1} aria-hidden="true" title={t(catalog, "v4.pick.takeApart")} disabled={linking !== null} onClick={() => acts.takeApart(row.key)}>
        <span key={row.n} className="pk-num"><b>{row.n}</b><UnlinkIcon /></span>
      </button>
      <div className="pk-band" role="group" tabIndex={-1} data-pick-band={row.key} aria-label={t(catalog, "v4.pick.a11y.linked", { n: row.n, titles: names })}>
        <p className="pk-gHead">
          <LinkIcon /><span>{tPlural(catalog, "v4.pick.linked", row.from.length, locale)}</span>
          {role === "TARGET" ? <em><LinkIcon />{t(catalog, "v4.pick.linkHere")}</em> : null}
        </p>
        <ul className="pk-gRows">{props.children}</ul>
        {props.joined}
        <div className="pk-gFoot" inert={away} data-away={away ? "true" : undefined}>
          {note === null ? null : <p className="pk-gNote">{note}</p>}
          <div className="pk-acts">
            {role === "SOURCE" ? (
              <button type="button" className="btn quiet pk-quiet" data-pick-act="cancel" onClick={acts.cancelLinking}><I.x />{t(catalog, "v4.start.rewrite.cancel")}</button>
            ) : (
              <>
                {!linkable ? null : <button type="button" className="btn quiet pk-quiet" data-pick-act="more" onClick={() => acts.startLinking(row.key)}><LinkIcon />{t(catalog, "v4.pick.linkMore")}</button>}
                <button type="button" className="btn quiet pk-quiet" data-pick-act="apart" aria-label={t(catalog, "v4.pick.a11y.takeApart", { titles: names })} onClick={() => acts.takeApart(row.key)}><UnlinkIcon />{t(catalog, "v4.pick.takeApart")}</button>
              </>
            )}
          </div>
        </div>
      </div>
      {role !== "TARGET" || linking === null ? null : (
        <LinkTarget rowKey={row.key} name={names} linking={linking} unticked={false} overlaps={overlaps} catalog={catalog} acts={acts} />
      )}
    </li>
  );
}
