"use client";

import { useEffect,useRef,useState } from "react";
import { useChromeI18n } from "../../lib/i18n/I18nProvider";
import { t } from "../../lib/i18n/translate";
import { I } from "../ui/kit";
import { Assistant } from "./Assistant.js";
import { useSupportOffered } from "./availability.js";

// The panel folds back into the dock corner on the way out, and those frames need
// it shown, so the widget holds a "closing" state for exactly that long. Reduced
// motion skips the phase rather than sitting through frames nobody is shown.
const CLOSE_FRAMES_MS = 180;
// A page holds one widget, so the words its mark says while the panel is shut have one fixed id.
const NOTE_ID = "support-widget-note";

function motionWanted(): boolean {
  return typeof matchMedia === "function"
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SupportWidget() {
  const { catalog } = useChromeI18n();
  const offered = useSupportOffered();
  const [expanded,setExpanded] = useState(false);
  const [closing,setClosing] = useState(false);
  // The panel is mounted the first time it opens and then stays, hidden while shut: a reply asked for before the panel
  // was closed still lands (the mark turns fast while it is written, and an orange dot says it came), and the draft is
  // still in the field when the panel opens again.
  const [mounted,setMounted] = useState(false);
  const [writing,setWriting] = useState(false);
  const [waiting,setWaiting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  const expandedRef = useRef(false);
  expandedRef.current = expanded;
  // Whether closing gives focus back to the toggle: not when the panel closes because focus already went elsewhere.
  const refocus = useRef(true);
  // The last thing the person did was a pointer press, not a key: the focus it moves is their own click or tap, and it
  // leaves the panel as it was. Kept until the next key press, not until the pointer lifts: on a touch screen the focus
  // moves only after the finger is up (round 4 review: a tap outside closed the panel and lost the draft).
  const pressed = useRef(false);

  useEffect(() => {
    if (!expanded) return;
    opened.current = true;
    root.current?.querySelector<HTMLElement>('[name="support-message"]')?.focus();
    pressed.current = false;
    const press = (): void => { pressed.current = true; };
    const key = (): void => { pressed.current = false; };
    document.addEventListener("pointerdown",press,true);
    document.addEventListener("keydown",key,true);
    return () => {
      document.removeEventListener("pointerdown",press,true);
      document.removeEventListener("keydown",key,true);
    };
  },[expanded]);

  // The toggle is the only thing left to carry focus once the panel is dismissed,
  // and it is where the keyboard has to land to reopen it.
  useEffect(() => {
    if (expanded || !opened.current) return;
    if (refocus.current) toggle.current?.focus();
    refocus.current = true;
  },[expanded]);

  useEffect(() => {
    if (!closing) return;
    const frames = setTimeout(() => setClosing(false),CLOSE_FRAMES_MS);
    return () => clearTimeout(frames);
  },[closing]);

  function open(): void {
    setClosing(false);
    setMounted(true);
    setWaiting(false);
    setExpanded(true);
  }

  function close(returnFocus = true): void {
    if (!expanded) return;
    refocus.current = returnFocus;
    setExpanded(false);
    if (motionWanted()) setClosing(true);
  }

  const label = t(catalog,"chrome.help");
  const state = expanded ? "expanded" : closing ? "closing" : "collapsed";
  // What the mark says while the panel is shut, for a screen reader too: a reply is being written, or one is waiting.
  const note = expanded ? "" : waiting ? t(catalog,"support.replyWaiting") : writing ? t(catalog,"support.writing") : "";
  if (offered !== "offered") return null;
  // The redesign (95-help-widget.js): the dock in the corner, the panel over the page (it springs out of the mark;
  // the crest and the two lights: the engine's own voice), and under it the mark in its floating button.
  return (
    <div
      ref={root}
      className="supportWidget sw-dock"
      data-widget-state={state}
      // Keyboard audit round 4 (12 Nov 2026): the open panel sits over the corner of the page. Focus that leaves for
      // another control closes the panel and stays there (the widget is not modal: Tab is never held). Focus that falls
      // to nowhere, or moves with a pointer press, leaves the panel as it was.
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!expanded || next === null || pressed.current || event.currentTarget.contains(next)) return;
        close(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        // Escape that only cancels an IME candidate belongs to the composer: closing would lose the draft
        // (keyboard audit 2026-11-12).
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        close();
      }}
    >
      {mounted ? (
        <section className="sw-panel crest" aria-label={label} data-support-widget-panel hidden={!expanded && !closing}>
          <Assistant
            onClose={() => close()}
            onBusyChange={setWriting}
            onReply={() => { if (!expandedRef.current) setWaiting(true); }}
            fullPageLink={<a className="link sm" href="/help" data-support-full-page="">{t(catalog,"support.fullPage")}</a>}
          />
        </section>
      ) : null}
      <button
        ref={toggle}
        type="button"
        className="sw-launch"
        data-light=""
        data-support-widget-toggle
        aria-label={label}
        aria-expanded={expanded}
        aria-describedby={note === "" ? undefined : NOTE_ID}
        onClick={() => expanded ? close() : open()}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (expanded) close(); else open();
        }}
      >
        <span className={`sw-orb${writing && !expanded ? " run" : ""}`} aria-hidden="true">
          <span className="sw-core"><span className="sw-mark sw-chat"><I.chat /></span><span className="sw-mark sw-shut"><I.x /></span></span>
          {waiting && !expanded ? <i className="sw-dot" data-support-reply-waiting="" /> : null}
        </span>
        <span className="sw-word">{label}</span>
      </button>
      <span className="sr" id={NOTE_ID} role="status">{note}</span>
    </div>
  );
}
