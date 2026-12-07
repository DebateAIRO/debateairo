"use client";

import { useGo } from "@/lib/navigationPending";
import { useCallback, useRef, useState } from "react";
import { contractClient, validateSession } from "@/lib/contractClient";
import { RoomNotice } from "@/components/billing/RoomNotice";
import { useAskRoom, waitingRoomOf, type AskRoomQuery } from "@/lib/billing/room";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { classifyRequestFailure, requestFailureMessage } from "@/lib/v3/requestFailure";
import { useSensitiveDataConsent } from "@/components/SensitiveDataConsent";
import { isCrisisSupportRefusal, useCrisisSupport } from "@/components/CrisisSupport";
import { I, Tile } from "@/components/ui/kit";
import { BusyMark } from "@/components/ui/PendingMark";

/* The composer asks with /new's Free defaults; the room depends on the ask's settings. */
const COMPOSER_ROOM_QUERY: AskRoomQuery = Object.freeze({ plan_tier: "free", composition_budget_tier: "low", depth: 2 });
const NO_ROOM_CATALOG: MessageCatalog = Object.freeze({});

/**
 * The ask page with the question filled in. `/new?topic=…` only sends the browser on to this same address (app/new/page.tsx),
 * so the composer goes straight there, with /new's own cut of a long question, and the page arrives one step sooner.
 */
function askAddress(topic: string): string {
  // The cut /new made on the way (app/new/page.tsx): at the ask page's own length, and a cut through a character written
  // in two halves (an emoji) drops the half, so the address can always be written.
  const cut = topic.trim().slice(0, 4000);
  const last = cut.charCodeAt(cut.length - 1);
  return `/debates?topic=${encodeURIComponent(last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut)}`;
}

/* The claim field rests at one line and grows with what is typed. */
function grow(field: HTMLTextAreaElement | null): void {
  if (field === null) return;
  field.style.height = "auto";
  const border = field.offsetHeight - field.clientHeight;
  field.style.height = `${field.scrollHeight + border}px`;
}

export function LibraryComposer({
  catalog,
  newDebateCatalog,
  roomCatalog = NO_ROOM_CATALOG,
  locale,
  crisisCountryHint = null
}: {
  catalog: MessageCatalog;
  /** The interface locale's `newDebate` catalogue: the refusal words /new uses. */
  newDebateCatalog: MessageCatalog;
  /** The room sentences (budget spec §1.3), in the interface's language: `composerRoomCatalog`. */
  roomCatalog?: MessageCatalog;
  /** The interface locale, recorded with the sensitive-data consent. */
  locale: string;
  /** The edge's country, so the crisis screen shows that country's helplines first. */
  crisisCountryHint?: string | null;
}) {
  const go = useGo();
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [room, setRoom, refreshRoom] = useAskRoom(contractClient, COMPOSER_ROOM_QUERY);
  // Start is disabled while a press of it runs, which drops keyboard focus to the page. When the
  // consent or crisis screen then closes, or the press ends in an answer shown here (one question
  // already waits, today's limit), focus comes back to the question instead.
  const claimField = useRef<HTMLTextAreaElement | null>(null);
  const claimRef = useCallback((field: HTMLTextAreaElement | null) => {
    claimField.current = field;
    grow(field);
  }, []);
  const consent = useSensitiveDataConsent({ catalog, locale, returnFocusRef: claimField });
  const crisis = useCrisisSupport({ catalog, locale, countryHint: crisisCountryHint, returnFocusRef: claimField });

  // A question too short to debate still reaches the crisis check ("我想死" is three letters).
  const ready = topic.trim().length > 6 || crisis.flags(topic);

  async function start() {
    if (busy || go.pending) return;
    // V, 2026-09-30: a question that reads as a person in crisis gets help numbers, never a
    // debate — and before anything else, the length rule and the consent screen included.
    // Within the press when the check's script is here; a wait only when it is still on its way (CrisisSupport.tsx).
    const inCrisis = crisis.offerIfCrisis(topic);
    if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
    if (!ready) return;
    // Sentence D: one question already waits, so this one is not sent. The button is disabled
    // too, except for a question the crisis check flags, which the line above has answered.
    if (room?.room === "ALREADY_WAITING") return;
    setBusy(true);
    setError(null);
    try {
      await validateSession();
      // V, 2026-09-29: no debate starts before the one-time sensitive-data consent.
      if (!await consent.ensureConsent()) {
        setBusy(false);
        return;
      }
      // The ask page takes the question from here, filled in.
      go.push(askAddress(topic));
      return;
    } catch (exc) {
      if (isCrisisSupportRefusal(exc)) {
        crisis.offer();
        setBusy(false);
        return;
      }
      // Sentence D where the person typed: from the room re-read, or, when that
      // read fails, from the refusal's own body (its waiting run and start).
      if (classifyRequestFailure("DEBATE_CREATE", exc).kind === "ALREADY_WAITING") {
        const fresh = await refreshRoom();
        if (fresh === null) setRoom(waitingRoomOf(exc));
        setBusy(false);
        claimField.current?.focus();
        return;
      }
      // Task M8 (spec 2026-09-26 §14.4.7): today's limit for new debates is an
      // answer, not a detour. /new would only refuse the same ask again, so the
      // person reads it here, where they typed, in the words /new uses.
      if (classifyRequestFailure("DEBATE_CREATE", exc).kind === "DAILY_LIMIT_REACHED") {
        setError(requestFailureMessage("DEBATE_CREATE", exc, newDebateCatalog));
        setBusy(false);
        claimField.current?.focus();
        return;
      }
      // Anything else goes on to the ask page, which checks the session and the ask itself.
    }
    go.push(askAddress(topic));
    setBusy(false);
  }

  // The redesign (build/app/screens/20-lists-report.js, the library's box): the box wears the crest and the two lights,
  // the question is typed on its first line, the hint and Next sit under it. Next keeps its real `disabled` and wears the
  // design's switched-off look. What the box has to say (the room, today's limit, a declined consent) follows it.
  // While the ask page is on its way the button stays busy, with the spinner, and a second press does nothing.
  const working = busy || go.pending;
  const off = !ready || working || (room?.room === "ALREADY_WAITING" && !crisis.flags(topic));
  return (
    <>
      <section className="lb-comp lit crest" data-support-primary-control id="start-a-debate" aria-label={t(catalog, "home.startDebateLabel")}>
        <label className="sr" htmlFor="library-claim">{t(catalog, "home.debateClaim")}</label>
        <textarea
          id="library-claim"
          className="lb-ta q"
          ref={claimRef}
          rows={1}
          value={topic}
          onChange={(event) => {
            setTopic(event.target.value);
            grow(event.currentTarget);
          }}
          onKeyDown={(event) => {
            // An Enter that commits an IME candidate is the input method's, not a Start (keyboard audit 2026-11-12).
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              void start();
            }
          }}
          placeholder={t(catalog, "home.claimPlaceholder")}
        />
        <div className="lb-foot">
          <span className="lb-hint"><Tile icon="map" kind="tell" size="sm" /><span className="sm t2">{t(catalog, "home.composerHint")}</span></span>
          <button type="button" className={off ? "btn off" : "btn"} data-library-start="" onClick={start} disabled={off} aria-busy={working ? "true" : undefined}>
            {t(catalog, working ? "home.starting" : "home.startDebate")}<BusyMark on={working} />
          </button>
        </div>
      </section>
      <RoomNotice room={room} catalog={roomCatalog} locale={locale} />
      {error ? <p className="err" role="alert" data-library-error=""><I.warn /><span>{error}</span></p> : null}
      {consent.declined ? (
        <p className="sm t2" role="status" data-library-declined="">{t(catalog, "home.sensitiveConsent.declined")}</p>
      ) : null}
      {consent.dialog}
      {crisis.dialog}
    </>
  );
}
