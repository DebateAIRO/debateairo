"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type RefObject } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { PATH_PLAN_LIMITS, type JoinedPathChange, type JoinedPathWords, type PathLinkAction } from "@/lib/v4/pathPlan";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";

/*
 * The words of a linked path, under the paths it was made of, so the person can compare them: the button that asks an AI to
 * write them (with what it costs, before the press; no cost is named where the words are here already), the wait, the AI's words
 * in two boxes the person may change, whose words they are (one line: the AI's, or changed by the person), the note once the
 * linked paths are not the ones the words were written for, and what to do when no words came. The words are the plan's;
 * nothing is asked or kept from here.
 */

export type V4JoinedTextProps = Readonly<{
  /** The linked path's key in the plan. */
  pathKey: string;
  words: JoinedPathWords;
  /** How many paths are linked. */
  count: number;
  /** Asking an AI for the words counts: they are not here yet, nor on their way. */
  counts: boolean;
  catalog: MessageCatalog;
  locale: string;
  /** Out of reach while the person chooses a path to link. */
  inert: boolean;
  /** Start found this box empty and waits for words in it. */
  empty: "TITLE" | "QUESTION" | null;
  act(action: PathLinkAction): void;
}>;

function changedLine(changed: JoinedPathChange, catalog: MessageCatalog): string {
  switch (changed.kind) {
    case "LINKED": return t(catalog, "v4.pick.changed.linked", { title: changed.title });
    case "TAKEN_OUT": return t(catalog, "v4.pick.changed.takenOut", { title: changed.title });
    case "OTHER": return t(catalog, "v4.pick.changed.other");
  }
}

/** A text box as tall as its words, at every width. */
function useOwnHeight(value: string): RefObject<HTMLTextAreaElement | null> {
  const box = useRef<HTMLTextAreaElement>(null);
  const fit = (): void => {
    if (box.current === null || box.current.offsetWidth === 0) return;
    box.current.style.height = "0";
    box.current.style.height = `${box.current.scrollHeight + 2}px`;
  };
  useBrowserLayoutEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return box;
}

function WrittenWords({ pathKey, words, counts, catalog, empty, act }: Readonly<{
  pathKey: string; counts: boolean; words: Extract<JoinedPathWords, { state: "WRITTEN" }>; catalog: MessageCatalog; empty: V4JoinedTextProps["empty"]; act: V4JoinedTextProps["act"];
}>) {
  const id = useId();
  const title = useOwnHeight(words.title);
  const question = useOwnHeight(words.question);
  const missing = empty !== null && (empty === "TITLE" ? words.title : words.question).trim() === "" ? empty : null;
  // Words the person kept without changing a letter are still the AI's text: "Changed by you." is said only of words they changed.
  const ai = words.asAiWrote ? "true" : undefined;
  // What the press does, said before it: that it counts, that the person's words are replaced, both in one line, or nothing.
  const theirs = words.by === "PERSON";
  const before = counts ? theirs ? "v4.pick.againReplaces" : "v4.pick.counts" : theirs ? "v4.pick.replaces" : null;
  const typed = (next: Readonly<{ title?: string; question?: string }>): void =>
    act({ type: "SET_JOINED_WORDS", key: pathKey, title: next.title ?? words.title, question: next.question ?? words.question });
  // A title is one line, however many it wraps to.
  const oneLine = (event: KeyboardEvent): void => { if (event.key === "Enter") event.preventDefault(); };
  return (
    <>
      <h3>{t(catalog, "v4.pick.joined")}</h3>
      {words.asAiWrote && words.changed === null ? <p>{t(catalog, "v4.pick.byAi")}</p> : null}
      {words.changed === null ? null : (
        <div className="pk-old">
          {words.failed ? <p>{t(catalog, "v4.pick.failedKept")}</p> : null}
          <p>{changedLine(words.changed, catalog)}</p>
          <button type="button" className="btn pk-write" data-pick-act="again" onClick={() => act({ type: "WRITE_JOINED", key: pathKey })}><PenIcon />{t(catalog, "v4.pick.again")}</button>
          {before === null ? null : <p>{t(catalog, before)}</p>}
          <button type="button" className="btn quiet pk-quiet" data-pick-act="keep" onClick={() => act({ type: "KEEP_JOINED_WORDS", key: pathKey })}>{t(catalog, "v4.pick.keep")}</button>
        </div>
      )}
      <label htmlFor={`${id}t`}>{t(catalog, "v4.start.rewrite.title")}</label>
      <textarea
        ref={title} id={`${id}t`} className="textarea pk-title" data-pick-field="TITLE" dir="auto" rows={1} autoComplete="off" maxLength={PATH_PLAN_LIMITS.titleMaxChars}
        value={words.title} data-ai-generated={ai} onKeyDown={oneLine} onChange={(event) => typed({ title: event.target.value })}
        aria-invalid={missing === "TITLE" ? true : undefined} aria-describedby={missing === "TITLE" ? `${id}e` : undefined}
      />
      <label htmlFor={`${id}q`}>{t(catalog, "v4.pick.question")}</label>
      <textarea
        ref={question} id={`${id}q`} className="textarea pk-question" data-pick-field="QUESTION" dir="auto" rows={2} maxLength={PATH_PLAN_LIMITS.questionMaxChars}
        value={words.question} data-ai-generated={ai} onChange={(event) => typed({ question: event.target.value })}
        aria-invalid={missing === "QUESTION" ? true : undefined} aria-describedby={missing === "QUESTION" ? `${id}e` : undefined}
      />
      <p className="pk-err" id={`${id}e`} role="alert">{missing === null ? null : t(catalog, words.hasAiWords ? "v4.pick.empty" : "v4.start.refusal.EMPTY")}</p>
      {words.asAiWrote || !words.hasAiWords ? null : (
        <div className="pk-mine">
          <span>{t(catalog, "v4.pick.byYou")}</span>
          <button type="button" className="btn quiet pk-quiet" data-pick-act="back" onClick={() => act({ type: "BACK_TO_AI_WORDS", key: pathKey })}>{t(catalog, "v4.pick.back")}</button>
        </div>
      )}
    </>
  );
}

const PenIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20z" /><path d="M14 6.5l3 3" />
  </svg>
);

/** The joined path's box: a group of its own that takes the focus when its words are asked, land or are given back. */
export function V4JoinedText(props: V4JoinedTextProps) {
  const { pathKey, words, count, counts, catalog, locale, inert, act } = props;
  const write = (label: string) => (
    <button type="button" className="btn pk-write" data-pick-act="write" onClick={() => act({ type: "WRITE_JOINED", key: pathKey })}><PenIcon />{t(catalog, label)}</button>
  );
  const classes = ["pk-join"];
  if (words.state === "WRITTEN") classes.push("pk-join--has");
  if (words.state === "WRITING") classes.push("pk-join--wait");
  return (
    <div className={classes.join(" ")} role="group" tabIndex={-1} aria-label={t(catalog, "v4.pick.joined")} data-pick-join={words.state} inert={inert}>
      {words.state === "NONE" ? <>{write("v4.pick.write")}{counts ? <p>{t(catalog, "v4.pick.writeCost")}</p> : null}</> : null}
      {words.state === "WRITING" ? (
        <>
          <p>{tPlural(catalog, "v4.pick.writing", count, locale)}</p>
          <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
        </>
      ) : null}
      {words.state === "FAILED" ? (
        <>
          <p>{t(catalog, "v4.pick.failed")}</p>
          {write("v4.pick.tryAgain")}
          {counts ? <p>{t(catalog, "v4.pick.counts")}</p> : null}
          <button type="button" className="btn quiet pk-quiet" data-pick-act="self" onClick={() => act({ type: "WRITE_MYSELF", key: pathKey })}>{t(catalog, "v4.pick.self")}</button>
        </>
      ) : null}
      {words.state === "WRITTEN" ? <WrittenWords pathKey={pathKey} words={words} counts={counts} catalog={catalog} empty={props.empty} act={act} /> : null}
    </div>
  );
}
