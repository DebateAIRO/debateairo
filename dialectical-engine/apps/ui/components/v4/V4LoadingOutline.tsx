"use client";

import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { ownWords } from "@/lib/v4/askText";
import { Spot, Steps } from "@/components/ui/kit";

/*
 * V4 screen review, 3 Nov.
 * map-f6: while the map page loads it shows ONE look, a grey outline of itself (an empty answer card and a few empty
 * question cards), from the session check to the first read, instead of "Checking session…" in the old site look and then
 * a bare "Loading…". It stands still (no shimmer: not one of the approved moves) and changes at once when the page is
 * there. Screen readers hear one "Loading…".
 * wait-f1: when the server says the sign-in has ended, the card says so and offers [Sign in] with the way back here.
 */

const STEP_KEYS = ["v4.rail.stepQuestion", "v4.rail.stepRead", "v4.rail.stepMap", "v4.rail.stepReport"] as const;

/** A grey bar standing in for words not there yet (the design's `.sk`). */
function Sk({ h, w }: Readonly<{ h: number; w: string }>) {
  return <div className="sk" style={{ height: `${h}px`, width: w }} />;
}

/**
 * The outline of the map page's body (MapLoading): the four steps with the map's step marked and a grey line for the question,
 * the answer's dark slab with grey lines, and three empty cards. The page draws it inside its column (`.mp-main`, busy); the
 * wrapper adds no box of its own, so each part is one of the column's rows.
 */
export function V4LoadingOutline(props: Readonly<{ catalog: MessageCatalog }>) {
  const { catalog } = props;
  return (
    <div className="mp-sLoad m4DebOutline">
      <p className="sr" role="status">{t(catalog, "v4.common.loading")}</p>
      <div className="stack g12" aria-hidden="true">
        <Steps labels={STEP_KEYS.map((key) => t(catalog, key))} at={3} label={t(catalog, "v4.rail.label")} />
        <Sk h={20} w="min(620px,80%)" />
      </div>
      <div className="tray m4DebOutlineAnswer" aria-hidden="true">
        <div className="slab mp-ans" style={{ minHeight: "220px" }}>
          <div className="mp-ansL"><Sk h={14} w="140px" /><Sk h={34} w="94%" /><Sk h={34} w="62%" /><Sk h={14} w="80%" /></div>
          <div className="mp-ansR"><Sk h={14} w="72%" /><Sk h={10} w="100%" /><Sk h={14} w="48%" /></div>
        </div>
      </div>
      <div className="grid3 m4DebOutlineCards" aria-hidden="true">
        {[0, 1, 2].map((at) => (
          <div key={at} className="mp-ghost m4DebOutlineCard" style={{ minHeight: "132px" }}>
            <Sk h={14} w="40%" /><Sk h={18} w="86%" /><Sk h={8} w="100%" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The whole page's outline for the moment before the page itself can draw (the session check): the site's one top bar is
 * the layout's, so only the column is drawn here, the same as the page's own loading look.
 */
export function V4LoadingPage(props: Readonly<{ catalog: MessageCatalog }>) {
  return (
    <div className="mp-stage m4DebPage">
      <div className="mp-main m4DebMain" aria-busy="true"><V4LoadingOutline catalog={props.catalog} /></div>
    </div>
  );
}

/** wait-f1: "Please sign in again to see your question." with [Sign in]; the person's own words when the page has them. */
export function V4SignInAgain(props: Readonly<{ questionLine: string | null; signInHref: string; catalog: MessageCatalog }>) {
  const { questionLine, signInHref, catalog } = props;
  const words = questionLine === null ? "" : ownWords(questionLine);
  return (
    <>
      {words.length > 0 ? (
        <div className="stack g8">
          <p className="sm mut m4Eyebrow">{t(catalog, "v4.debate.yourQuestion")}</p>
          <p className="q m4Serif m4DebStatusQuestion">{words}</p>
        </div>
      ) : null}
      {/* k.says: the lock on the orange tile (the person is asked to act), the sentence, the way on. */}
      <section className="says panel lg lit crest m4Card m4DebStatus">
        <Spot icon="lock" kind="ask" />
        <div className="saysT">
          {/* A live region around the heading: someone waiting on this card hears that it changed. */}
          <div role="status"><h1 className="h-sec m4DebStatusTitle">{t(catalog, "v4.debate.signedOut")}</h1></div>
          <div className="saysA m4DebStatusActions">
            {/* A plain link: /login sends a signed-in visitor on to ?next as a full page load (W11 fix 1). */}
            <a className="btn m4Btn m4BtnPrimary" href={signInHref}>{t(catalog, "v4.debate.signIn")}</a>
          </div>
        </div>
      </section>
    </>
  );
}
