"use client";

import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { I } from "@/components/ui/kit";
import { focusIsLost } from "@/lib/focusGuard";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import {
  PATH_PLAN_LIMITS, pathPlanCanLink, pathPlanHasWords, pathPlanMembersKey, pathPlanOverlaps, pathPlanReduce, pathPlanRows, type PathLinkAction, type PathPlan, type PathPlanRefusal, type PathPlanRow, type PlanPath
} from "@/lib/v4/pathPlan";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { V4JoinedText } from "./V4JoinedText";
import { namesOf, V4PathGroup, V4PathRow, type LinkingRole, type RowActs, type RowExtras } from "./V4PathRow";

/*
 * The list the person ticks paths on. A tick means "look into this", and every ticked path is one of its own; Link joins it to
 * another, and the two move together under one number, with the joined words under them.
 *  - The plan and every change to it are the page's (`dispatch`); so is what is being linked (`linking`), because the page's
 *    bar says what to press next (V4PathLinkPrompt) while the list waits for it.
 *  - Focus is never lost: a row that moves into a link or out of it keeps the focus on its own box or button; a link made
 *    gives it to the linked path; asking for the joined words gives it to their box, where they land.
 *  - What a press did is read out once, in one line.
 *  - Motion: rows glide to their places and the pressed one stays under the finger; none of it with reduced motion.
 */

export type V4PathPickerProps = Readonly<{
  plan: PathPlan;
  catalog: MessageCatalog;
  locale: string;
  /** The most paths the person's plan allows. */
  max: number;
  /** A new question's paths, with "Tick the first" and "Add your own path"; or a dig's cards, which come from its map. */
  place: "QUESTION" | "DIG";
  /** "Tick the first": the widths offered. */
  widths?: readonly number[];
  /** One change to the plan; its refusal, or null. CARDS_FULL: a dig takes no more cards, linked or not (`cardsFull` says so). */
  dispatch(action: PathLinkAction): PickerRefusal | null;
  /** The key of the row being linked, or null, and its change. */
  linking: string | null;
  onLinking(key: string | null): void;
  /** Start found a joined path without words (pathPlanEmptyJoined): the box is shown and takes the focus. A new object asks again. */
  empty?: Readonly<{ key: string; field: "TITLE" | "QUESTION" }> | null;
  /** The linked paths an AI's words are here for, or on their way (pathPlanMembersKey): their button names no cost. */
  asked?: ReadonlySet<string>;
  /** Asked with the words of an own path before it is added; true: the page has taken over (its help screen), and nothing is added. */
  stopOwn?(text: string): boolean | Promise<boolean>;
  /** Whether two rows may be linked; absent: the plan's own rule. */
  canLink?(key: string, withKey: string): boolean;
  /** What CARDS_FULL says. */
  cardsFull?: string;
  /** What a dig's card says above its words, and what it offers under them. */
  extras?(path: PlanPath): RowExtras;
}>;
export type PickerRefusal = PathPlanRefusal | "CARDS_FULL";

const DEFAULT_WIDTHS: readonly number[] = Object.freeze([3, 5, 7]);
const GLIDE_MS = 380;

/** Where the focus goes once the change is drawn. `path`: a path's own key, wherever it then is. */
type NextFocus =
  | Readonly<{ part: "BOX" | "BESIDE" | "LINKED" | "JOINED"; path: string }>
  | Readonly<{ part: "PARTNER"; smoothly: boolean }>
  | Readonly<{ part: "FIELD"; key: string; field: "TITLE" | "QUESTION" }>;

const lessMotion = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The row holding a path, and the name a row goes by. */
const rowOf = (rows: readonly PathPlanRow[], path: string): PathPlanRow | undefined =>
  rows.find((row) => row.key === path || (row.kind === "LINKED" && row.from.some((one) => one.key === path)));
const nameOf = (row: PathPlanRow): string => row.kind === "LINKED" ? namesOf(row.from) : row.path.title;
const pathsIn = (row: PathPlanRow): readonly string[] => row.kind === "LINKED" ? row.from.map((path) => path.key) : [row.key];

export function V4PathPicker(props: V4PathPickerProps) {
  const { plan, catalog, locale, max, place, widths = DEFAULT_WIDTHS, dispatch, linking, onLinking, empty = null, cardsFull = "" } = props;
  const canLink = props.canLink ?? ((key: string, withKey: string): boolean => pathPlanCanLink(plan, key, withKey));
  const root = useRef<HTMLDivElement>(null);
  const rows = pathPlanRows(plan);
  const overlaps = pathPlanOverlaps(plan);
  const [said, setSaid] = useState("");
  /** The row whose press was refused, and why. */
  const [note, setNote] = useState<Readonly<{ key: string; title: string; text: string; ticked: number }> | null>(null);
  const next = useRef<NextFocus | null>(null);
  /** Where each row was before a change, and the one pressed. */
  const before = useRef<Readonly<{ tops: ReadonlyMap<string, number>; pressed: string | null }> | null>(null);

  const find = (selector: string): HTMLElement | null => root.current?.querySelector<HTMLElement>(selector) ?? null;
  const at = (attribute: string, key: string): HTMLElement | null => find(`[${attribute}="${CSS.escape(key)}"]`);
  const say = (text: string): void => setSaid((now) => now === text ? `${text}\u00a0` : text);
  const total = (count: number): string => count === 0 ? t(catalog, "v4.pick.say.none") : tPlural(catalog, "v4.pick.say.total", count, locale);

  /** Remember where the rows are, for the glide once the change is drawn. */
  const measure = (pressed: string | null): void => {
    const tops = new Map<string, number>();
    for (const row of root.current?.querySelectorAll<HTMLElement>("[data-pick-row]") ?? []) tops.set(row.dataset.pickRow!, row.getBoundingClientRect().top);
    before.current = { tops, pressed };
  };

  /** Send one change and say what came of it: `line` reads the list as it then is. */
  const change = (action: PathLinkAction, pressed: string | null, focus: NextFocus | null, line: (rows: readonly PathPlanRow[], count: number) => string): PickerRefusal | null => {
    const after = pathPlanReduce(plan, action);
    measure(pressed);
    const refusal = dispatch(action);
    if (refusal !== null) {
      before.current = null;
      return refusal;
    }
    setNote(null);
    next.current = focus;
    if (after.plan !== plan) say(line(pathPlanRows(after.plan), after.plan.paths.length));
    return null;
  };
  const outOfDate = (row: PathPlanRow | undefined): string =>
    row?.kind === "LINKED" && row.words.state === "WRITTEN" && row.words.changed !== null ? ` ${t(catalog, "v4.pick.say.outOfDate")}` : "";
  const refuse = (key: string, text: string, title = titleOf(key)): void => {
    setNote({ key, title, text, ticked: plan.paths.length });
    say(text);
  };

  /** Those no dig can take now: out of a link they are no path of their own, their tick goes too. */
  const heldOf = (keys: readonly string[]): readonly string[] => keys.filter((key) => {
    const path = [...plan.paths, ...plan.more].flatMap((one) => one.linked?.from ?? [one]).find((one) => one.key === key);
    return path !== undefined && props.extras?.(path).held !== undefined;
  });
  const unticked = (keys: readonly string[], count: number): string =>
    t(catalog, "v4.pick.say.unticked", { title: keys.map(titleOf).join(" + "), total: total(count - keys.length) });

  const acts: RowActs = {
    toggle(key, on) {
      if (!on) {
        change({ type: "UNTICK", key }, key, { part: "BOX", path: key }, (_after, count) =>
          t(catalog, "v4.pick.say.unticked", { title: titleOf(key), total: total(count) }));
        return;
      }
      const refusal = change({ type: "TICK", key, max }, key, { part: "BOX", path: key }, (after, count) =>
        t(catalog, "v4.pick.say.ticked", { title: titleOf(key), n: rowOf(after, key)?.n ?? count, total: total(count) }));
      if (refusal !== null) refuse(key, refusal === "CARDS_FULL" ? cardsFull : t(catalog, "v4.pick.full", { max, ticked: plan.paths.length, title: titleOf(key) }));
    },
    startLinking(key) {
      setNote(null);
      next.current = { part: "PARTNER", smoothly: true };
      onLinking(key);
      const row = rowOf(rows, key);
      if (row !== undefined) say(`${t(catalog, "v4.pick.prompt", { title: nameOf(row) })} ${t(catalog, "v4.pick.free")}`);
    },
    cancelLinking() {
      if (linking !== null) next.current = { part: "BESIDE", path: linking };
      onLinking(null);
      say(t(catalog, "v4.pick.say.cancelled"));
    },
    linkTo(withKey) {
      if (linking === null) return;
      const source = rowOf(rows, linking);
      const refusal = change({ type: "LINK", key: linking, withKey }, withKey, { part: "LINKED", path: pathsIn(rowOf(rows, withKey)!)[0]! }, (after, count) => {
        const made = rowOf(after, pathsIn(rowOf(rows, withKey)!)[0]!);
        return t(catalog, "v4.pick.say.linked", { titles: made === undefined ? "" : nameOf(made), n: made?.n ?? count, total: total(count) }) + outOfDate(made);
      });
      if (refusal !== null) {
        next.current = { part: "BESIDE", path: linking };
        if (source !== undefined) refuse(source.key, refusal === "CARDS_FULL" ? cardsFull : t(catalog, refusal === "OWN_WORDS_FULL" ? "v4.pick.ownFull" : `v4.start.refusal.${refusal}`, { count: PATH_PLAN_LIMITS.questionMaxChars }));
      }
      onLinking(null);
    },
    takeOut(key) {
      const others = pathsIn(rowOf(rows, key)!).filter((one) => one !== key);
      const rests = heldOf([key]).length > 0;
      change({ type: "TAKE_OUT", key }, key, { part: "BESIDE", path: rests ? others[0]! : key }, (after, count) =>
        (rests ? unticked([key], count) : t(catalog, "v4.pick.say.takenOut", { title: titleOf(key), total: total(count) })) + outOfDate(rowOf(after, others[0]!)));
    },
    takeApart(key) {
      const row = rowOf(rows, key);
      if (row === undefined || row.kind !== "LINKED") return;
      const stood = row.path.linked!.at;
      const resting = heldOf(pathsIn(row));
      const free = pathsIn(row).find((one) => !resting.includes(one));
      change({ type: "TAKE_APART", key }, stood, { part: "BESIDE", path: resting.includes(stood) ? free ?? stood : stood }, (_after, count) =>
        resting.length > 0 ? unticked(resting, count) : t(catalog, "v4.pick.say.apart", { titles: nameOf(row), total: total(count) }));
    },
    remove(key) {
      const place = rows.findIndex((row) => row.key === key);
      const beside = rows[place + 1] ?? rows[place - 1];
      change({ type: "REMOVE_OWN_PATH", key }, null, beside === undefined ? null : { part: "BOX", path: pathsIn(beside)[0]! }, () => t(catalog, "v4.pick.say.removed"));
    },
    dismissNote(key) {
      setNote(null);
      next.current = { part: "BOX", path: key };
    }
  };
  const titleOf = (key: string): string => {
    const row = rowOf(rows, key);
    return row === undefined ? "" : row.kind === "PATH" ? row.path.title : row.from.find((path) => path.key === key)?.title ?? nameOf(row);
  };

  /** The note as long as it is true: Undo in the page's bar may tick or untick paths, and a list written again may name another path by its key. */
  const noteNow = note?.ticked === plan.paths.length && note.title === titleOf(note.key) ? note : null;

  /** The person's own path: its row is there also when the plan has no room for it, unticked, with what to do about it. */
  const addOwn = (text: string): string | null => {
    if (text.trim() !== "" && pathPlanHasWords(plan, text)) return t(catalog, "v4.pick.ownTwice");
    const action: PathLinkAction = { type: "ADD_OWN_PATH", text, max };
    const after = pathPlanReduce(plan, action);
    const refusal = dispatch(action);
    if (refusal === "EMPTY" || refusal === "TOO_LONG") return t(catalog, `v4.start.refusal.${refusal}`, { count: PATH_PLAN_LIMITS.ownTextMaxChars });
    const made = pathPlanRows(after.plan).find((row) => !rows.some((one) => one.key === row.key));
    if (made === undefined) return null;
    next.current = { part: "BOX", path: made.key };
    if (refusal === "PATHS_FULL") refuse(made.key, t(catalog, "v4.pick.full", { max, ticked: after.plan.paths.length, title: nameOf(made) }), nameOf(made));
    else {
      setNote(null);
      say(t(catalog, "v4.pick.say.ticked", { title: nameOf(made), n: made.n ?? after.plan.paths.length, total: total(after.plan.paths.length) }));
    }
    return null;
  };

  const onJoined = (action: PathLinkAction & Readonly<{ key: string }>): void => {
    const row = rows.find((one) => one.key === action.key);
    if (row === undefined || row.kind !== "LINKED") return;
    if (action.type === "SET_JOINED_WORDS") {
      dispatch(action);
      return;
    }
    const joined: NextFocus = action.type === "WRITE_MYSELF" ? { part: "FIELD", key: row.key, field: "TITLE" } : { part: "JOINED", path: row.from[0]!.key };
    change(action, null, joined, () => {
      switch (action.type) {
        case "WRITE_JOINED": return t(catalog, "v4.pick.say.writing", { titles: nameOf(row) });
        case "BACK_TO_AI_WORDS": return t(catalog, "v4.pick.say.back");
        case "KEEP_JOINED_WORDS": return t(catalog, "v4.pick.say.kept");
        default: return "";
      }
    });
  };

  // The change is drawn: focus goes where it belongs, the pressed row stays where the finger is, the others glide to their places.
  useBrowserLayoutEffect(() => {
    const focus = next.current;
    next.current = null;
    if (focus !== null) focusOn(focus);
    const was = before.current;
    before.current = null;
    if (was === null) return;
    const rowAt = (key: string): HTMLElement | null => at("data-pick-row", key);
    const pressedTop = was.pressed === null ? undefined : was.tops.get(was.pressed);
    const pressedNow = was.pressed === null ? null : rowAt(was.pressed);
    if (pressedTop !== undefined && pressedNow !== null) {
      const moved = pressedNow.getBoundingClientRect().top - pressedTop;
      if (Math.abs(moved) > 1) window.scrollBy(0, moved);
    }
    if (lessMotion()) return;
    for (const [key, top] of was.tops) {
      const row = rowAt(key);
      if (row === null || typeof row.animate !== "function") continue;
      const moved = top - row.getBoundingClientRect().top;
      if (Math.abs(moved) > 2) row.animate([{ transform: `translateY(${moved}px)` }, { transform: "none" }], { duration: GLIDE_MS, easing: "cubic-bezier(.23,1,.32,1)" });
    }
  });

  function focusOn(focus: NextFocus): void {
    const target = ((): HTMLElement | null => {
      switch (focus.part) {
        case "BOX": return at("data-pick-box", focus.path);
        // A row that is not ticked has no Link: its box then.
        case "BESIDE": return at("data-pick-row", focus.path)?.querySelector<HTMLElement>("[data-pick-act]")
          ?? at("data-pick-group", focus.path)?.querySelector<HTMLElement>('[data-pick-act="more"]') ?? at("data-pick-box", focus.path);
        case "LINKED": return at("data-pick-row", focus.path)?.closest<HTMLElement>("[data-pick-band]") ?? null;
        case "JOINED": return at("data-pick-row", focus.path)?.closest<HTMLElement>("[data-pick-band]")?.querySelector<HTMLElement>("[data-pick-join]") ?? null;
        case "FIELD": return at("data-pick-group", focus.key)?.querySelector<HTMLElement>(`[data-pick-field="${focus.field}"]`) ?? null;
        case "PARTNER": return find(".pk-over--best") ?? find("[data-pick-target]:not([data-pick-unticked])") ?? find("[data-pick-target]");
      }
    })();
    if (target === null) return;
    target.focus({ preventScroll: true });
    // It may be past the window's edge: a partner, the joined words, or the row's button when the person had moved on before they gave the
    // linking up. Only as far as it takes to see it (the page's bar is kept clear by its scroll padding); a row that was pressed stays put.
    if (focus.part !== "BOX" && (focus.part !== "BESIDE" || before.current === null)) target.scrollIntoView?.({ block: "nearest", behavior: lessMotion() ? "auto" : "smooth" });
  }

  // Linking ended from outside the list (Cancel in the page's bar): the focus that button held comes back to the row.
  const wasLinking = useRef(linking);
  useBrowserLayoutEffect(() => {
    const was = wasLinking.current;
    wasLinking.current = linking;
    if (was !== null && linking === null && focusIsLost()) focusOn({ part: "BESIDE", path: was });
  }, [linking]);

  // What is being linked went from the list (an Undo): there is nothing to link any more.
  const gone = linking !== null && !rows.some((row) => row.key === linking);
  useEffect(() => { if (gone) onLinking(null); });

  // Escape gives up the linking, or closes the note a full list put under a row.
  const noted = noteNow?.key ?? null;
  useEffect(() => {
    if (linking === null && noted === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (linking !== null) acts.cancelLinking();
      else if (noted !== null) acts.dismissNote(noted);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // An AI's words land, or do not, some time after the press: that is read out too.
  const states = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const was = states.current;
    states.current = new Map(rows.flatMap((row) => row.kind === "LINKED" ? [[row.key, row.words.state] as const] : []));
    for (const row of rows) {
      if (row.kind !== "LINKED" || was.get(row.key) !== "WRITING" || row.words.state === "WRITING") continue;
      if (row.words.state === "FAILED") say(t(catalog, "v4.pick.failed"));
      // Stopped, or taken back with Undo, before any words came: there is nothing to be out of date.
      if (row.words.state !== "WRITTEN") continue;
      if (row.words.failed) say(t(catalog, "v4.pick.failedKept"));
      else if (row.words.changed !== null) say(t(catalog, "v4.pick.say.outOfDate"));
      else if (row.words.by === "AI") say(t(catalog, "v4.pick.say.written", { title: row.words.title, question: row.words.question }));
    }
  });

  // Start waits for words in an empty box.
  useBrowserLayoutEffect(() => {
    if (empty !== null) focusOn({ part: "FIELD", key: empty.key, field: empty.field });
  }, [empty]);

  const source = linking === null ? undefined : rowOf(rows, linking);
  const linkingName = source === undefined ? null : nameOf(source);
  const roleOf = (row: PathPlanRow): LinkingRole => source === undefined ? null
    : row === source ? "SOURCE" : canLink(source.key, row.key) ? "TARGET" : "AWAY";
  const linkable = (row: PathPlanRow): boolean => rows.some((other) => canLink(row.key, other.key));
  /** The row a path overlaps with, unless they are linked together already. */
  const overlapOf = (path: string): Readonly<{ title: string; withLinking: boolean }> | null => {
    const other = overlaps.get(path);
    return other === undefined ? null : { title: titleOf(other), withLinking: source !== undefined && pathsIn(source).includes(other) };
  };
  // A dig has no bar of its own to say what to press next: it is said under the row being linked.
  const prompt = (row: PathPlanRow) => place !== "DIG" || linking === null || row !== source ? null : (
    <li className="pk-askRow"><V4PathLinkPrompt plan={plan} linking={linking} catalog={catalog} /></li>
  );
  const extrasOf = (path: PlanPath): RowExtras => props.extras?.(path) ?? {};
  const quick = place === "QUESTION" ? widths.filter((width) => width <= max && width <= rows.flatMap(pathsIn).length) : [];
  return (
    <div ref={root} className="pk" data-pick-linking={linking === null ? undefined : "true"}>
      <p className="pk-intro">{t(catalog, place === "QUESTION" ? "v4.pick.intro" : "v4.pick.digIntro")}</p>
      {quick.length === 0 && plan.paths.length === 0 ? null : (
        <div className="pk-quick" inert={linking !== null}>
          {quick.length === 0 ? null : <span>{t(catalog, "v4.pick.first")}</span>}
          {quick.map((count) => (
            <button
              key={count} type="button" className="btn out pk-quickN" data-pick-first={count} aria-label={t(catalog, "v4.pick.a11y.first", { n: count })}
              onClick={() => change({ type: "TICK_FIRST", count }, null, null, (_after, ticked) => total(ticked))}
            >{count}</button>
          ))}
          {plan.paths.length === 0 ? null : (
            <button
              type="button" className="btn quiet pk-quiet" data-pick-act="clear"
              onClick={() => change({ type: "UNTICK_ALL" }, null, rows[0] === undefined ? null : { part: "BOX", path: pathsIn(rows[0])[0]! }, () => t(catalog, "v4.pick.say.cleared"))}
            >{t(catalog, "v4.pick.clear")}</button>
          )}
        </div>
      )}
      <ul className="pk-list" aria-label={t(catalog, place === "QUESTION" ? "v4.pick.a11y.paths" : "v4.pick.a11y.cards")}>
        {rows.map((row) => {
          const role = roleOf(row);
          if (row.kind === "PATH") {
            return (
              <Fragment key={row.key}>
                <V4PathRow
                  path={row.path} n={row.n} ticked={row.n !== null} own={row.own} linkedOf={null} role={role} linking={linkingName} linkable={linkable(row)}
                  overlap={overlapOf(row.key)} note={noteNow?.key === row.key ? noteNow.text : null} whole={place === "DIG"} {...extrasOf(row.path)} catalog={catalog} acts={acts}
                />
                {prompt(row)}
              </Fragment>
            );
          }
          return (
            <Fragment key={row.key}>
            <V4PathGroup
              row={row} role={role} linking={linkingName} linkable={linkable(row)} overlaps={row.from.some((path) => overlapOf(path.key)?.withLinking === true)}
              note={noteNow?.key === row.key ? noteNow.text : null} catalog={catalog} locale={locale} acts={acts}
              joined={(
                <V4JoinedText
                  pathKey={row.key} words={row.words} count={row.from.length} counts={props.asked?.has(pathPlanMembersKey(row.path)) !== true} catalog={catalog} locale={locale} inert={linking !== null}
                  empty={empty?.key === row.key ? empty.field : null} act={(action) => onJoined(action as PathLinkAction & Readonly<{ key: string }>)}
                />
              )}
            >
              {row.from.map((path) => (
                <V4PathRow
                  key={path.key} path={path} n={null} ticked own={false} linkedOf={row.from.length} role={null} linking={linkingName} linkable={false}
                  overlap={overlapOf(path.key)} note={null} whole={place === "DIG"} {...extrasOf(path)} catalog={catalog} acts={acts}
                />
              ))}
            </V4PathGroup>
            {prompt(row)}
            </Fragment>
          );
        })}
      </ul>
      {place === "DIG" ? null : <OwnPath catalog={catalog} inert={linking !== null} onAdd={addOwn} {...(props.stopOwn === undefined ? {} : { stop: props.stopOwn })} />}
      <p className="sr" role="status">{said}</p>
    </div>
  );
}

/** "Add your own path": a button, then one box; `onAdd` answers why the words cannot be added, or null. */
function OwnPath({ catalog, inert, onAdd, stop }: Readonly<{
  catalog: MessageCatalog; inert: boolean; onAdd(text: string): string | null; stop?: V4PathPickerProps["stopOwn"];
}>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useBrowserLayoutEffect(() => {
    if (open) box.current?.focus();
    else if (back.current) opener.current?.focus();
    back.current = false;
  }, [open]);
  const close = (): void => {
    back.current = true;
    setOpen(false);
    setText("");
    setRefused(null);
  };
  // The list may change while the page looks at the words, so they are added to the list as it then is, once.
  const add = useRef(onAdd);
  add.current = onAdd;
  const asked = useRef(false);
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (asked.current) return;
    const stopped = text.trim() === "" || stop === undefined ? false : stop(text.trim());
    if (stopped !== false) {
      asked.current = true;
      try {
        if (stopped === true || await stopped) return;
      } finally {
        asked.current = false;
      }
    }
    const why = add.current(text);
    if (why === null) {
      setOpen(false);
      setText("");
    }
    setRefused(why);
    if (why !== null) box.current?.focus();
  };
  const onKeyDown = (event: ReactKeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    close();
  };
  return (
    <div className="pk-own" inert={inert}>
      {!open ? <button ref={opener} type="button" className="btn out" data-pick-act="own" onClick={() => setOpen(true)}><I.plus />{t(catalog, "v4.start.own.label")}</button> : (
        <form noValidate onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown}>
          <label className="label" htmlFor={id}>{t(catalog, "v4.start.own.hint")}</label>
          <input
            ref={box} id={id} className="input" dir="auto" autoComplete="off" maxLength={PATH_PLAN_LIMITS.ownTextMaxChars} value={text}
            aria-invalid={refused === null ? undefined : true} aria-describedby={refused === null ? undefined : `${id}e`}
            onChange={(event) => { setText(event.target.value); setRefused(null); }}
          />
          <p className="pk-err" id={`${id}e`} role="alert">{refused}</p>
          <div className="pk-ownActs">
            <button type="submit" className="btn">{t(catalog, "v4.start.own.add")}</button>
            <button type="button" className="btn quiet" onClick={close}>{t(catalog, "v4.start.rewrite.cancel")}</button>
          </div>
        </form>
      )}
    </div>
  );
}

/** What to press next while a path is being linked: its name, that it is free, and Cancel (absent: the row being linked has it). */
export function V4PathLinkPrompt({ plan, linking, catalog, onCancel }: Readonly<{
  plan: PathPlan; linking: string | null; catalog: MessageCatalog; onCancel?(): void;
}>) {
  const row = linking === null ? undefined : rowOf(pathPlanRows(plan), linking);
  if (row === undefined) return null;
  return (
    <div className="pk-ask" data-pick-prompt="true">
      <div>
        <b>{t(catalog, "v4.pick.prompt", { title: nameOf(row) })}</b>
        <span className="sm">{t(catalog, "v4.pick.free")}</span>
      </div>
      {onCancel === undefined ? null : <button type="button" className="btn out pk-askNo" onClick={onCancel}>{t(catalog, "v4.start.rewrite.cancel")}</button>}
    </div>
  );
}
