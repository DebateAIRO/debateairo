"use client";

import type { Answer, AnswerFloor, AnswerStory, DebateMapView } from "@debateai/contract";
import DebatePageClient from "./DebatePageClient";
import { AuthGate, type ServerSessionChecks } from "@/components/AuthGate";
import { SupportWidget } from "@/components/support/SupportWidget";
import type { DebateDetail } from "@/lib/types";
import type { LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { DeleteEndings } from "@/lib/v4/deleteEndings";

/**
 * UI-01 (S05): every V3 read is asker-scoped, so the debate workspace needs
 * an identity before it can show anything. AuthGate is V2's own surface for
 * exactly that — with a valid stored token it is invisible.
 */
export default function DebatePageGate({
  id,
  initialDebate,
  initialAnswer,
  initialError,
  initialPending,
  timeCatalog,
  debateChromeCatalog,
  debateDrawersCatalog,
  miscCatalog,
  publicCatalog,
  composeCatalog,
  homeCatalog,
  newDebateCatalog,
  deleteEndings,
  questionLocale = null,
  storyLocale,
  storyCatalog,
  initialFloor,
  initialMapView = null,
  initialStory = null,
  starting = false,
  serverChecks
}: {
  id: string;
  initialDebate: DebateDetail | null;
  initialAnswer: Answer | null;
  initialError: string | null;
  initialPending: boolean;
  timeCatalog: MessageCatalog;
  debateChromeCatalog: MessageCatalog;
  debateDrawersCatalog: MessageCatalog;
  miscCatalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  composeCatalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  /** The session gate's copy lives in `newDebate` (review F2). */
  newDebateCatalog: MessageCatalog;
  /** The Delete's plain endings for a refusal the server states before anything is deleted, in the reader's language. */
  deleteEndings?: DeleteEndings | undefined;
  /** The question's locale (spec 2026-09-26 §14.3), for the offer to switch the page to it. */
  questionLocale?: LocaleCode | null;
  /** The verdict story strip's locale: the question's, or the interface's when the server learned none. */
  storyLocale: LocaleCode;
  /** The `public` catalogue of `storyLocale`. */
  storyCatalog: MessageCatalog;
  /** A components-only answer's floor, from the server's read (spec 2026-09-26 §14.4.4); null when none was read. */
  initialFloor: AnswerFloor | null;
  /** Debate shape P2c: the map view, from the server's read beside the answer; null when none was read. */
  initialMapView?: DebateMapView | null;
  /** The answer's story, from the server's read beside the answer; null when none was read (the browser reads it). */
  initialStory?: AnswerStory | null;
  /** The arrival right after Start (`?starting=1`). */
  starting?: boolean;
  /** The gates' checks as the page's server answered them with the session cookie; absent: the gate checks itself. */
  serverChecks?: ServerSessionChecks | undefined;
}) {
  return (
    <>
      <AuthGate catalog={newDebateCatalog} serverChecks={serverChecks}>
      {() => (
        <DebatePageClient
          id={id}
          initialDebate={initialDebate}
          initialAnswer={initialAnswer}
          initialError={initialError}
          initialPending={initialPending}
          timeCatalog={timeCatalog}
          debateChromeCatalog={debateChromeCatalog}
          debateDrawersCatalog={debateDrawersCatalog}
          miscCatalog={miscCatalog}
          publicCatalog={publicCatalog}
          composeCatalog={composeCatalog}
          homeCatalog={homeCatalog}
          deleteEndings={deleteEndings}
          questionLocale={questionLocale}
          storyLocale={storyLocale}
          storyCatalog={storyCatalog}
          initialFloor={initialFloor}
          initialMapView={initialMapView}
          initialStory={initialStory}
          starting={starting}
          // ClassicVisPublic: the Free-plan line under "Open the public version", in the reader's language.
          freePublicNotice={t(newDebateCatalog, "newDebate.freePublicNotice")}
        />
      )}
      </AuthGate>
      <SupportWidget />
    </>
  );
}
