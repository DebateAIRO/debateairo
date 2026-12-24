"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { cx, I, Tile } from "@/components/ui/kit";
import { publicPageHref, usePublicStage, type PublicStage } from "@/lib/v4/publicState";
import { useOpenSide } from "@/lib/v4/useOpenSide";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { V4RefusalFacts } from "@/components/v4/V4RefusalFacts";

/*
 * V4 screen review (owner picks 3 Nov 2026): one small grey line with a globe mark, in the same spot under the answer (while
 * the debate runs, under the question) on every page of a debate that has a public page (journey-f20's "Public · Copy link", public-f26's line under the
 * breadcrumb with "See its page" and "Copy link"; on a phone "Copy link" opens the phone's own share sheet). Before it is
 * public, and when it was kept private, it says that stage instead, once the server says it (lib/v4/publicState.ts).
 * A stage that changes while the page is open changes at once, with the shared 1-second soft highlight. Nothing is kept
 * in the browser; the link is the public page's own address.
 */

type CopyState = "IDLE" | "COPIED" | "FAILED";

/** A phone (a coarse pointer) with the browser's share sheet: the link goes through it; anywhere else it is copied. */
function sharesBySheet(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

async function shareOrCopy(url: string): Promise<CopyState | "SHARED"> {
  if (sharesBySheet()) {
    try {
      await navigator.share({ url });
      return "SHARED";
    } catch (failure) {
      // The person closed the sheet: nothing to say.
      if (failure instanceof Error && failure.name === "AbortError") return "IDLE";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "COPIED";
  } catch {
    return "FAILED";
  }
}

/**
 * "Copy link" for a public page's address (on a phone, the phone's own share sheet), with its quiet "Link copied." line.
 * public-f26 (owner's screen review): the same button on the debate's own pages (in the line below) and at the top of the
 * public page itself. The link is the public page's own address; nothing is kept.
 */
export function V4CopyLink({ href, catalog, className = "link mp-sLinkBtn", icon = false, lineClassName = "pd-copied v4PublicMarkCopied" }: Readonly<{
  href: string; catalog: MessageCatalog; className?: string;
  /** The redesign's button carries the link mark before its words (the public page's head). */
  icon?: boolean;
  /** The quiet line's class (the public page's head draws it in the design's small grey text). */
  lineClassName?: string;
}>) {
  const [copy, setCopy] = useState<CopyState>("IDLE");
  // RC-2 (the checks of the last fixes, 4 Nov): the line opens toward the room from the link (`data-side`), so the longer
  // "We couldn't copy the link…" stays inside the window too. On the public page's head the redesign puts the line on a
  // row of its own under the actions (app/design/screens/18-public-help.css `.pd-copied`).
  const button = useRef<HTMLButtonElement>(null);
  const side = useOpenSide(button, copy !== "IDLE");
  const press = async (): Promise<void> => {
    const url = new URL(href, window.location.origin).toString();
    // The owner's answer to question 35 (5 Nov, A, "in both places"): "Link copied." stays until the next press, and that
    // press clears it first, so a second "Link copied." is a new line the status region reads out again (setting the same
    // words twice changes nothing, and a screen reader says nothing). The report page's Share line does the same.
    setCopy("IDLE");
    const outcome = await shareOrCopy(url);
    setCopy(outcome === "SHARED" ? "IDLE" : outcome);
  };
  return (
    <>
      <button ref={button} type="button" className={className} data-public-copy-link="" onClick={() => void press()}>
        {icon ? <I.link /> : null}{t(catalog, "v4.publicMark.copyLink")}
      </button>
      <span className={lineClassName} role="status" data-side={side} data-public-copied="">
        {copy === "COPIED" ? t(catalog, "v4.publicMark.linkCopied") : copy === "FAILED" ? t(catalog, "v4.publicMark.copyFailed") : ""}
      </span>
    </>
  );
}

export function V4PublicMark({ stage, catalog, onPublicPage = false, copyLink = true }: Readonly<{
  stage: PublicStage | null; catalog: MessageCatalog;
  /** Drawn on the public page itself (for its owner): "See its page" would lead to the page already open, so it is left out. */
  onPublicPage?: boolean;
  /** False where the page already offers "Copy link" beside it (a debate's head has one at its end side, for every reader). */
  copyLink?: boolean;
}>) {
  // A stage after another one on this page gets the 1-second highlight (the first one does not). The line is keyed by
  // its stage, so each change plays it once.
  const shown = useRef<string | null>(null);
  const [glow, setGlow] = useState(false);
  // ACCESS-16 (the wave-2 review, 4 Nov): one region that stays on the page says a stage that follows another one out loud
  // (a region drawn with its words already in it is often not read); the first stage is read with the page.
  const [said, setSaid] = useState("");
  const kind = stage?.kind ?? null;
  useEffect(() => {
    if (kind === null) return;
    if (shown.current !== null && shown.current !== kind) {
      setGlow(true);
      setSaid(t(catalog, kind === "PUBLIC" ? "v4.publicMark.public" : `v4.publicMark.${kind}`));
    }
    shown.current = kind;
  }, [kind, catalog]);
  const live = <span className="sr" role="status" data-public-stage-said="">{said}</span>;
  if (stage === null) return live;
  // The redesign draws a debate's public mark once, at the head of its public page (18-public-help.js `.pd-by`: the globe in
  // a pair tile, then the small grey line); the map and the report draw the same parts under their question. Not on paper
  // (`mp-sNoPrint`, 12-map.css). The parts are set apart by the row's gap: no middle dots between them (the design's rule).
  const className = cx("pd-by mp-sNoPrint v4PublicMark", glow && "v4Highlight");
  if (stage.kind === "KEPT_PRIVATE") {
    // Migration 0206: why it was kept private, from the check's codes, with what every refusal says beside its reason. Without a reason from
    // the server the line says what it said before.
    return (
      <>
        <div key={stage.kind} className={className} data-public-stage={stage.kind}>
          <div className="pd-byW">
            <Tile icon="globe" kind="pair" size="sm" />
            <div className="stack g4">
              <p className="sm t2" data-refusal-why={stage.reason === undefined ? "UNKNOWN" : refusalWhyKey(stage.reason)}>
                {stage.reason === undefined ? t(catalog, "v4.publicMark.KEPT_PRIVATE")
                  : t(catalog, "v4.publicMark.KEPT_PRIVATE_WHY", { why: t(catalog, refusalWhyKey(stage.reason)) })}
              </p>
              <V4RefusalFacts catalog={catalog} stillPrivate />
            </div>
          </div>
        </div>
        {live}
      </>
    );
  }
  if (stage.kind !== "PUBLIC") {
    return (
      <>
        <div key={stage.kind} className={className} data-public-stage={stage.kind}>
          <div className="pd-byW">
            <Tile icon="globe" kind="pair" size="sm" />
            <p className="sm t2">{t(catalog, `v4.publicMark.${stage.kind}`)}</p>
          </div>
        </div>
        {live}
      </>
    );
  }
  const href = publicPageHref(stage.publicRef);
  return (
    <>
      <div key={stage.kind} className={className} data-public-stage="PUBLIC">
        <div className="pd-byW">
          <Tile icon="globe" kind="pair" size="sm" />
          <p className="sm t2 row g8">
            <span className="b v4PublicMarkWord">{t(catalog, "v4.publicMark.public")}</span>{" "}
            {onPublicPage ? null : <><Link className="link" href={href}>{t(catalog, "v4.publicMark.seePage")}</Link>{" "}</>}
            {copyLink ? <V4CopyLink href={href} catalog={catalog} /> : null}
          </p>
        </div>
      </div>
      {live}
    </>
  );
}

/** The line for one debate, reading its stage itself (a page that has no other use for it: the report). */
export function V4PublicMarkFor({ runId, catalog }: Readonly<{ runId: string | null; catalog: MessageCatalog }>) {
  const stage = usePublicStage(runId) ?? null;
  return <V4PublicMark stage={stage} catalog={catalog} />;
}
