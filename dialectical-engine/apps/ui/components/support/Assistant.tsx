"use client";

import { useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent,type ReactNode } from "react";
import { flushSync } from "react-dom";
import { redactSupportText } from "@debateai/kernel";
import type { SupportAction } from "@debateai/support-kb/catalog";
import { resolveSupportActions } from "@debateai/support-kb/navigation";
import { forgetEndedSession, heldSessionCookie, holdsNoSession } from "../../lib/contractClient.js";
import { pageFetch } from "../../lib/pageAccount.js";
import { requestPreferences } from "../../lib/consent.js";
import { Beam,CardGo,I,State,Tile,type IconName,type TileKind } from "../ui/kit";
import { ThreadsHost } from "../ui/ThreadsCanvas";
import { useChromeI18n } from "../../lib/i18n/I18nProvider";
import { catalogLocale, type LocaleCode } from "../../lib/i18n/locales";
import { t } from "../../lib/i18n/translate";
import { useHoldNewVersion } from "../../lib/v3/newVersionLoad";
import { AiBanner } from "../AiNotice";
import { CrisisHelpNumbers,browserLanguages } from "../CrisisHelp.js";
import { HarmHelpLine } from "../HarmHelpLine.js";
import { resolveCrisisCountry } from "../../lib/crisisLines.js";
import { markSupportNotOffered } from "./availability.js";
import {
  browserSupportConversationStorage,
  clearStoredSupportConversation,
  restoreSupportConversation,
  savedSupportConversationFrom,
  serverTimeFromDateHeader,
  storedConversationVerdict,
  supportActionsFrom,
  supportSourcesFrom,
  writeStoredSupportConversation,
  SUPPORT_CONVERSATION_STORAGE_KEY,
  type SavedSupportConversation,
  type SupportConversationMessage,
  type SupportSource,
  type WakeFacts
} from "./conversation.js";
import { supportPost, SupportHttpError } from "./http.js";
import {
  onConversationReset,
  onConversationWake,
  readWakeFacts,
  scheduleRecheck,
  settleStoredConversation,
  UNKNOWN_WAKE_FACTS
} from "./sessionChange.js";

export type SupportAssistantLanguage = LocaleCode;
export type SupportAssistantOutcome =
  | "ANSWER_GROUNDED"
  | "NO_SOURCE"
  | "REFUSE_ZONE"
  | "REFUSE_INJECTION"
  | "REFUSE_SAFETY"
  | "DEGRADED"
  | "DISABLED"
  | "RATE_LIMITED"
  | "OFF_TOPIC"
  | "CRISIS"
  | "THREAT"
  | "TOO_LONG"
  | "CONSENT_NEEDED"
  | "ANON_CONTEXT"
  | "REFUSE_OTHER_USER"
  | "ANSWER_OWN_STATE"
  | "ANSWER_INCIDENT"
  | "NO_INCIDENT";

const SUPPORT_ASSISTANT_OUTCOMES = new Set<SupportAssistantOutcome>([
  "ANSWER_GROUNDED","NO_SOURCE","REFUSE_ZONE","REFUSE_INJECTION","REFUSE_SAFETY",
  "DEGRADED","DISABLED","RATE_LIMITED","OFF_TOPIC","CRISIS","THREAT","TOO_LONG",
  "CONSENT_NEEDED","ANON_CONTEXT","REFUSE_OTHER_USER","ANSWER_OWN_STATE","ANSWER_INCIDENT","NO_INCIDENT"
]);

type SupportReply = Readonly<{
  outcome: SupportAssistantOutcome;
  text: string;
  link?: string;
  sources?: readonly SupportSource[];
  actions?: readonly SupportAction[];
  /** S04-R05: whole seconds from the UI server's `Date` header of this response. */
  serverTime?: number;
  /** The conversation the server saved this exchange in; absent when nothing was saved. */
  saved?: SavedSupportConversation;
}>;
/** S04-R05: the server time a support response carried, when its `Date` header could be read. */
type ServerTimed = Readonly<{ serverTime?: number }>;
export type SupportAssistantClient = Readonly<{
  isSignedIn?(): Promise<boolean>;
  /** `conversation` is the token of the saved conversation this message continues, when the panel holds one. */
  sendMessage(text: string,language: SupportAssistantLanguage,conversation?: string): Promise<SupportReply>;
}>;

// The design's topics (helpBody TOPICS): each a living row under its own blue tile.
const HELP_TOPICS = Object.freeze([
  Object.freeze({ key: "getting-started",labelKey: "support.topic.gettingStarted",icon: "send",
    promptKey: "support.topic.gettingStarted.prompt" }),
  Object.freeze({ key: "reading",labelKey: "support.topic.reading",icon: "map",
    promptKey: "support.topic.reading.prompt" }),
  Object.freeze({ key: "scores",labelKey: "support.topic.scores",icon: "tick",
    promptKey: "support.topic.scores.prompt" }),
  Object.freeze({ key: "publishing",labelKey: "support.topic.publishing",icon: "globe",
    promptKey: "support.topic.publishing.prompt" }),
  Object.freeze({ key: "account",labelKey: "support.topic.account",icon: "key",
    promptKey: "support.topic.account.prompt" }),
  Object.freeze({ key: "privacy",labelKey: "support.topic.privacy",icon: "lock",
    promptKey: "support.topic.privacy.prompt" })
] as const satisfies readonly Readonly<{ key: string; labelKey: string; icon: IconName; promptKey: string }>[]);

const HELP_SUGGESTIONS = Object.freeze([
  "support.suggestion.bug",
  "support.suggestion.conversation",
  "support.suggestion.unpublish"
]);

type SupportPageStatus = Readonly<{
  available: boolean;
  relayState: string;
  shippedDocs: number | null;
}>;

const SUPPORT_EMAIL = "support@dezbatere.ro";

/** The agent's own state words, each with its own label key (never collapsed). */
const SUPPORT_STATUS_LABEL_KEYS = Object.freeze({
  UNAVAILABLE: "support.status.unavailable",
  CHECKING: "support.status.checking",
  ONLINE: "support.status.online"
} as const);

/**
 * The model-fleet row states what the relay reported, as dev did with the raw
 * `relay_state`: each known state has its own label, CHECKING only while no
 * status has arrived, and an unknown state is shown as reported rather than
 * mapped onto a state the page did not observe.
 */
const RELAY_STATE_LABEL_KEYS: Readonly<Record<string,string>> = Object.freeze({
  AVAILABLE: "support.status.available",
  UNAVAILABLE: "support.status.unavailable"
});

function relayStateLabel(
  catalog: Readonly<Record<string,string>>,relayState: string | undefined
): string {
  if (relayState === undefined) return t(catalog,"support.status.checking");
  const key = RELAY_STATE_LABEL_KEYS[relayState];
  return key === undefined ? relayState : t(catalog,key);
}

const STATIC_ROUTES = new Set(["/","/new","/login","/sign-up","/settings","/help","/recover"]);
const PUBLIC_DEBATE = /^\/public\/debate\/[A-Za-z0-9_-]+$/u;
function safeFirstPartyLink(link: string | undefined): string | null {
  if (link === undefined) return null;
  return STATIC_ROUTES.has(link) || PUBLIC_DEBATE.test(link) ? link : null;
}

function replyFrom(
  body: Readonly<Record<string,unknown>>,
  context?: Readonly<{ signedIn: boolean;language: SupportAssistantLanguage }>
): SupportReply | null {
  if (typeof body.outcome !== "string"
    || !SUPPORT_ASSISTANT_OUTCOMES.has(body.outcome as SupportAssistantOutcome)
    || typeof body.text !== "string") return null;
  const sources = supportSourcesFrom(body.sources);
  const actions = supportActionsFrom(body.actions,context);
  if (sources === null || actions === null) return null;
  const responseLink = typeof body.refusal_link === "string"
    ? body.refusal_link : typeof body.link === "string" ? body.link : undefined;
  const saved = savedSupportConversationFrom(body);
  return Object.freeze({
    outcome: body.outcome as SupportAssistantOutcome,
    text: body.text,
    sources,
    actions,
    ...(responseLink === undefined ? {} : { link: responseLink }),
    ...(saved === null ? {} : { saved })
  });
}

async function readJson(response: Response): Promise<Record<string,unknown>> {
  // The proxy and edge may send an empty or HTML 413; inspect status before reading JSON.
  if (response.status === 413) return { outcome: "TOO_LONG",text: "" };
  const value = await response.json() as unknown;
  const body = value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string,unknown> : {};
  if (response.status === 403 && body.code === "COUNTRY_SERVICE_UNAVAILABLE") {
    markSupportNotOffered();
    throw new SupportHttpError(response.status);
  }
  if (!response.ok
    && (typeof body.outcome !== "string" || typeof body.text !== "string")) {
    throw new SupportHttpError(response.status);
  }
  return body;
}

/**
 * S04-R05 (D-S04-15): the one field the stored transcript may gain — the UI server's `Date` header of the newest
 * support response, in whole seconds, never the browser's clock. Omitted when the header is absent or unreadable
 * (a transport that hands back a response with no headers carries no server time).
 */
function withServerTime<T extends object>(value: T,response: Response): T & ServerTimed {
  const serverTime = serverTimeFromDateHeader(response.headers?.get("date") ?? null);
  return serverTime === undefined ? value : Object.freeze({ ...value,serverTime });
}

export const supportAssistantClient: SupportAssistantClient = Object.freeze({
  /**
   * FIX p1 (SD-B1): only a 401 — the API's SESSION_REQUIRED — means signed out. Any other refusal, or a 5xx from
   * the proxy while the API restarts, is not an answer: it rejects, and the panel treats the identity as unknown.
   */
  async isSignedIn() {
    // No session in this browser: signed out, without sending a read the API could only refuse.
    if (holdsNoSession()) return false;
    const heldBefore = heldSessionCookie();
    const response = await fetch("/api/v1/session",{
      method: "GET",cache: "no-store",credentials: "same-origin"
    });
    // A session the server has ended: the next read is answered here, as for a browser that holds none.
    await forgetEndedSession("/v1/session",response,heldBefore);
    if (response.status === 401) return false;
    if (!response.ok) throw new Error("SUPPORT_IDENTITY_UNKNOWN");
    return true;
  },
  async sendMessage(text,language,conversation) {
    // The token goes in the body only, never in a header or the address.
    const response = await supportPost("/api/v1/support/messages",
      conversation === undefined ? { text,language } : { text,language,conversation });
    const body = await readJson(response);
    const signedIn = Array.isArray(body.actions) && body.actions.length > 0
      ? await supportAssistantClient.isSignedIn!() : false;
    const reply = replyFrom(body,{ signedIn,language });
    if (reply === null) throw new Error("SUPPORT_RESPONSE_INVALID");
    return withServerTime(reply,response);
  }
});

type ConversationMessage = SupportConversationMessage;

export { SUPPORT_CONVERSATION_STORAGE_KEY };

type RestorePhase = "pending" | "settling" | "done" | "asleep" | "undecided";

const NO_MESSAGES: readonly ConversationMessage[] = Object.freeze([]);

export function Assistant({
  client = supportAssistantClient,signedIn,
  fullPage = false,auxiliaryContent,onClose,crisisCountryHint = null,fullPageLink,onBusyChange,onReply
}: Readonly<{
  client?: SupportAssistantClient;
  signedIn?: boolean;
  fullPage?: boolean;
  auxiliaryContent?: ReactNode;
  onClose?: () => void;
  crisisCountryHint?: string | null;
  /** The widget's way to the full page, drawn in the widget's last row beside "Talk to a human". */
  fullPageLink?: ReactNode;
  /** The widget's mark turns fast while a reply is being written, also with the panel shut. */
  onBusyChange?: (busy: boolean) => void;
  /** A reply came (the widget marks it with an orange dot when the panel is shut). */
  onReply?: () => void;
}>) {
  const ids = useId();
  const { catalog: chromeCatalog,locale: uiLocale } = useChromeI18n();
  const language = catalogLocale(uiLocale);
  const persistent = client === supportAssistantClient;
  const [messages,setMessages] = useState<readonly ConversationMessage[]>([]);
  const [busy,setBusy] = useState(false);
  const [humanOpen,setHumanOpen] = useState<"standing" | "crisis" | null>(null);
  const [identityAvailable,setIdentityAvailable] = useState(signedIn ?? false);
  // DL3-F3: nothing stored is read back until the identity at the keyboard is
  // known, so a signed-out first paint can never show a signed-in transcript.
  const [identityResolved,setIdentityResolved] = useState(signedIn !== undefined);
  /**
   * FIX p1 (SD-B1): false while the sign-in state could not be read. Nothing is written under an unknown identity,
   * so a transcript is never stored as "signed out" for a person who is signed in.
   */
  const [identityKnown,setIdentityKnown] = useState(signedIn !== undefined);
  /**
   * FIX p1 (PT-B1): from a sleep until the wake's gate decides, the conversation is held in memory but not shown —
   * no message or draft. A keep shows it again; an erase discards it.
   * FIX p2 (CT2-B1): while concealed the panel is busy — no control acts on what it holds.
   */
  const [concealed,setConcealed] = useState(false);
  /**
   * S04 (PLAN S3.2): the stored transcript is restored only through the gate. "pending" waits for the identity,
   * "settling" awaits the gate, "done" lets the write effect run, "asleep" is a parked page: no gate, no fetch,
   * no write until it wakes. "undecided" (FIX p2, PT2-B1): the sign-in state could not be read, so nothing is
   * decided — hidden, untouched, nothing saved or sent — until a re-check reads it.
   */
  const [restorePhase,setRestorePhase] = useState<RestorePhase>("pending");
  /** Incremented by a session change or a wake, so the identity effect resolves again on facts read now (B1). */
  const [identityEpoch,setIdentityEpoch] = useState(0);
  /** S04-R05: the server time of the newest support response, written with the transcript. */
  const [serverTime,setServerTime] = useState<number | undefined>(undefined);
  /**
   * The conversation the server saved this panel's exchanges in: its token goes back with the next message, its
   * reference is shown on the full page. Held here only, never written to storage; cleared with the conversation.
   */
  const [savedConversation,setSavedConversation] = useState<SavedSupportConversation | null>(null);
  const [activeTopic,setActiveTopic] = useState("reading");
  const [pageStatus,setPageStatus] = useState<SupportPageStatus | null>(null);
  const [statusUnavailable,setStatusUnavailable] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * The element whose scroll is the reading position: on the page the page itself (the design scrolls the page, not a
   * pane), in the widget its panel.
   */
  const conversationPaneRef = useRef<HTMLElement | null>(null);
  const conversationEndRef = useRef<HTMLDivElement>(null);
  const followLatestRef = useRef(true);
  /**
   * S04 (D-S04-17): the conversation's generation — one more whenever the conversation is discarded (a session
   * change, or a wake whose gate erases). Every async path captures it before its first await and applies nothing
   * when it moved. A sleep does not move it (PT-B1): a reply that lands while parked is held with the rest.
   */
  const generationRef = useRef(0);
  /**
   * S04 (D-S04-24): the restore gate's generation — one more on every session change, sleep and wake. A gate run
   * that began before one of them applies nothing; the newer one owns the phase.
   */
  const gateRef = useRef(0);
  /**
   * S04 (D-S04-32, D-ORCH-ARCHREV3): set before the sleep's flushSync, cleared on wake. React flushes the last
   * commit's pending effects inside that flushSync; without this ref a restore effect left pending there runs the
   * gate on the old facts and puts the old transcript on screen while the page sleeps. The ref keeps it off the
   * screen; the module's wake bump (sessionChange.ts) keeps its verdict out of storage. Both are required.
   */
  const parkedRef = useRef(false);
  /**
   * PT-B1: what a sleep holds — null when nothing is held. `restored` when the gate had finished before it; then
   * the identity the conversation was last KNOWN under and its server time, which the wake judges (PT2-N1). A
   * sleep before any identity was known holds `restored: false`, and the wake judges what storage holds instead.
   */
  const heldRef = useRef<Readonly<
    { restored: false } | { restored: true; identityBound: boolean; serverTime: number | undefined }
  > | null>(null);
  /**
   * FIX p3 (V-24, pt B1): the identity last read successfully. A later failed read (a Send during an API restart)
   * leaves it as it was, so an unknown answer is never carried into a sleep as a decision (D-ORCH-REV3).
   */
  const knownIdentityRef = useRef<boolean | null>(null);
  if (identityKnown) knownIdentityRef.current = identityAvailable;
  /** PT2-N4: the reading position at the sleep, put back on a keep. */
  const scrollAtSleepRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<number | null>(null);
  /** CT2-B1: mirrors `concealed` for handlers that run before the next render. */
  const concealedRef = useRef(false);
  /** PT2-B1: re-checks made since the sign-in state became unreadable (the backoff index). */
  const recheckAttemptRef = useRef(0);
  /** The values a reset listener reads; it is installed once, so it reads them here, not from its closure. */
  const latestRef = useRef({ serverTime });
  latestRef.current = { serverTime };
  /** PT-B1: the unsent draft, taken off the screen at the sleep and put back on a keep. */
  const draftRef = useRef("");
  /**
   * SD-N1: set by every reset BEFORE any state call, cleared when the next gate is done. A write effect still
   * holding the previous commit's closure runs after the receiver's erase; this keeps it from writing the old
   * conversation back.
   */
  const writeBlockedRef = useRef(false);
  const restorePhaseRef = useRef<RestorePhase>("pending");
  const mountedRef = useRef(false);
  /** The widget's listeners, read when they are called (they are new functions on every render of the widget). */
  const listenersRef = useRef({ onBusyChange,onReply });
  listenersRef.current = { onBusyChange,onReply };

  useEffect(() => { listenersRef.current.onBusyChange?.(busy); },[busy]);

  // A new version of the site is not loaded over a reply being written, in the widget nor at a link: the panel goes with the person from
  // page to page. What continues a saved conversation is held here only, so nothing loads over that by itself either; a link does.
  useHoldNewVersion(busy,!fullPage);
  useHoldNewVersion(savedConversation !== null);

  function enterPhase(phase: RestorePhase): void {
    restorePhaseRef.current = phase;
    setRestorePhase(phase);
  }

  function conceal(value: boolean): void {
    concealedRef.current = value;
    setConcealed(value);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  },[]);

  // DL3-F3 + S04 (PLAN S3.2): the transcript is restored against the identity
  // that produced it, and only after the gate has decided (R02 (a)-(c)). A
  // transcript belonging to anyone else is erased on the way past.
  useEffect(() => {
    if (!persistent || !identityResolved || restorePhase !== "pending") return;
    if (parkedRef.current) return;
    enterPhase("settling");
    const gate = gateRef.current;
    const stale = () => !mountedRef.current || gateRef.current !== gate;
    // sd N1: a re-check (attempt > 0) reads the facts now, never the verdict cached at the wake.
    void settleStoredConversation(readWakeFacts,{ fresh: recheckAttemptRef.current > 0 }).then(async (settled) => {
      // A sleep, wake or session change landed while the gate settled: the newer one owns the phase.
      if (stale()) return;
      const held = heldRef.current;
      const holding = held !== null && held.restored;
      let facts: WakeFacts | null = settled;
      if (holding && facts === null) {
        // Nothing stored to judge (site data blocked, or never written): the held conversation is judged (PT2-N1).
        facts = await readWakeFacts().catch(() => UNKNOWN_WAKE_FACTS);
        if (stale()) return;
      }
      if (!identityKnown || facts?.signedIn === "unknown") {
        // PT2-B1 (orchestrator ruling): decide later. Hidden, untouched, nothing saved or sent; re-checked below.
        conceal(true);
        enterPhase("undecided");
        return;
      }
      recheckAttemptRef.current = 0;
      heldRef.current = null;
      if (held !== null && held.restored && facts !== null) {
        const verdict = storedConversationVerdict({
          language,identityBound: held.identityBound,messages: [],
          ...(held.serverTime === undefined ? {} : { serverTime: held.serverTime })
        },facts);
        if (verdict === "keep") {
          // Kept: the held conversation is already in memory, whole (PT-B1).
          restoreDraft();
          pendingScrollRef.current = scrollAtSleepRef.current;
        } else {
          discardConversation(true);
        }
      } else {
        // The gate has judged what storage holds on facts read now.
        const conversation = restoreSupportConversation(
          browserSupportConversationStorage(),identityAvailable
        );
        if (conversation !== null && conversation.language !== language) {
          clearStoredSupportConversation(browserSupportConversationStorage());
          if (held !== null) discardConversation(true);
        } else if (conversation === null) {
          if (held !== null) discardConversation(true);
        } else {
          setMessages(conversation.messages);
          setServerTime(conversation.serverTime);
          if (held !== null) restoreDraft();
        }
      }
      scrollAtSleepRef.current = null;
      writeBlockedRef.current = false;
      conceal(false);
      enterPhase("done");
    });
  },[identityAvailable,identityKnown,identityResolved,language,persistent,restorePhase]);

  // FIX p2 (PT2-B1): while undecided, the gate runs again at the first of: back online, the page visible again,
  // or the backoff delay (1 s, 2 s, 4 s, 8 s, then every 15 s). The identity is read again with it.
  useEffect(() => {
    if (restorePhase !== "undecided") return;
    return scheduleRecheck(() => {
      recheckAttemptRef.current += 1;
      enterPhase("pending");
      setIdentityResolved(false);
      setIdentityEpoch((epoch) => epoch + 1);
    },recheckAttemptRef.current);
  },[restorePhase]);

  // The redesign scrolls the page, not a pane: on the page the reading position is the page's, and a new reply is
  // followed only while the conversation's end is in view or nearly (a reader who scrolled up to older turns stays there).
  useLayoutEffect(() => {
    if (!fullPage) return;
    conversationPaneRef.current = document.documentElement;
    const onScroll = (): void => {
      const end = conversationEndRef.current;
      if (end === null) return;
      followLatestRef.current = end.getBoundingClientRect().top - window.innerHeight <= 48;
    };
    window.addEventListener("scroll",onScroll,{ passive: true });
    return () => window.removeEventListener("scroll",onScroll);
  },[fullPage]);

  // PT2-N4: a kept conversation comes back at the reading position it had at the sleep.
  useLayoutEffect(() => {
    if (concealed || pendingScrollRef.current === null) return;
    const top = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (conversationPaneRef.current !== null) conversationPaneRef.current.scrollTop = top;
  },[concealed]);

  // DL3-F3: the transcript is written against the identity that produced it, and
  // never while the gate is pending, settling or the page is parked (B1), while
  // the identity is unknown (SD-B1), or after a reset until its gate is done (SD-N1).
  useEffect(() => {
    if (!persistent || restorePhase !== "done" || !identityKnown || writeBlockedRef.current) return;
    writeStoredSupportConversation(browserSupportConversationStorage(),{
      language,identityBound: identityAvailable,messages,
      ...(serverTime === undefined ? {} : { serverTime })
    });
  },[identityAvailable,identityKnown,language,messages,persistent,restorePhase,serverTime]);

  // Keyboard audit 2026-11-12 (seen in Chrome): a browser starts Tab from the last place a page scrolled to when
  // nothing has focus. Scrolling to the conversation's end as the page loaded made the first Tab on /help land in the
  // message box, past the skip link, the header and the topic list. At load nothing has been added, so nothing is followed.
  // Before the paint, and at once: the new turn pushes the box down by its height, and a glide brought it back from there on every message.
  const followedLengthRef = useRef(messages.length);
  useLayoutEffect(() => {
    if (!fullPage || followedLengthRef.current === messages.length) return;
    followedLengthRef.current = messages.length;
    if (!followLatestRef.current) return;
    // What is kept in view is the message box, moved only as far as that takes, with the new turn above it. The
    // conversation's end mark is above the suggested questions and the box, so putting that mark at the window's foot ran
    // the page away from the box the person had just written in, on every message sent from a phone.
    const kept = inputRef.current?.closest("form") ?? conversationEndRef.current;
    if (kept !== null && typeof kept.scrollIntoView === "function") {
      kept.scrollIntoView({ block:"nearest",behavior:"instant" });
    }
  },[fullPage,messages.length]);

  useEffect(() => {
    if (signedIn !== undefined) {
      setIdentityAvailable(signedIn);
      setIdentityKnown(true);
      setIdentityResolved(true);
      return;
    }
    if (client.isSignedIn === undefined) {
      setIdentityKnown(true);
      setIdentityResolved(true);
      return;
    }
    let active = true;
    void client.isSignedIn().then((available) => {
      if (!active) return;
      setIdentityAvailable(available);
      setIdentityKnown(true);
      setIdentityResolved(true);
    }).catch(() => {
      if (!active) return;
      // SD-B1: shown as a guest, but unknown — nothing is restored or written under it.
      setIdentityAvailable(false);
      setIdentityKnown(false);
      setIdentityResolved(true);
    });
    return () => { active = false; };
  },[client,signedIn,identityEpoch]);

  // S04 (PLAN S3.3, ADR-0033): a session change in any tab resets this panel to
  // "New conversation"; a sleep parks it at once — hidden, held in memory
  // (PT-B1); a wake re-resolves identity and runs the gate on facts read after
  // the wake, which shows the held conversation again or discards it.
  useEffect(() => {
    const stopReset = onConversationReset((reason) => {
      writeBlockedRef.current = true;
      gateRef.current += 1;
      if (reason === "sleep") {
        if (!parkedRef.current) {
          // The first sleep event holds the conversation; the harness sends a second one (pagehide, then freeze).
          if (heldRef.current === null) {
            const known = knownIdentityRef.current;
            heldRef.current = Object.freeze(restorePhaseRef.current === "done" && known !== null
              ? { restored: true,identityBound: known,serverTime: latestRef.current.serverTime }
              : { restored: false });
            draftRef.current = inputRef.current?.value ?? "";
            scrollAtSleepRef.current = conversationPaneRef.current?.scrollTop ?? null;
          } else {
            // Still undecided from an earlier wake: what was held stays held, and the newest text typed wins — the
            // composer holds only what was typed since that wake (ct N1, D-S04-NEWEST-TEXT).
            draftRef.current = inputRef.current?.value || draftRef.current;
          }
        }
        parkedRef.current = true;
        flushSync(() => {
          if (inputRef.current !== null) inputRef.current.value = "";
          conceal(true);
          enterPhase("asleep");
        });
        return;
      }
      discardConversation();
      enterPhase("pending");
      setIdentityResolved(false);
      setIdentityEpoch((epoch) => epoch + 1);
    });
    const stopWake = onConversationWake(() => {
      parkedRef.current = false;
      // CT-N2: while parkedRef holds no gate can begin between a sleep and this wake; this drops such a gate if the
      // ref is ever bypassed. Since FIX p2 A05's harness-order keep row also fails without it (the reading position
      // is lost; REV-S04-p3 ct R1).
      gateRef.current += 1;
      if (!persistent) {
        // A transport-injected panel has no gate to judge what it holds, so it errs toward erasing (D-S04-20).
        discardConversation();
        writeBlockedRef.current = false;
        return;
      }
      enterPhase("pending");
      setIdentityResolved(false);
      setIdentityEpoch((epoch) => epoch + 1);
    });
    return () => {
      stopReset();
      stopWake();
    };
  },[]);

  useEffect(() => {
    if (!fullPage || !persistent) return;
    let active = true;
    void pageFetch("/api/v1/support/status",{
      method: "GET",cache: "no-store",credentials: "same-origin"
    }).then(async (response) => {
      if (!response.ok) throw new Error("SUPPORT_STATUS_UNAVAILABLE");
      return response.json() as Promise<Record<string,unknown>>;
    }).then((body) => {
      if (!active) return;
      const loaded = typeof body.kb_loaded === "object" && body.kb_loaded !== null
        ? body.kb_loaded as Record<string,unknown> : null;
      const configuration = typeof body.configuration === "object" && body.configuration !== null
        ? body.configuration as Record<string,unknown> : null;
      setPageStatus(Object.freeze({
        available: configuration?.kind === "AVAILABLE",
        relayState: typeof body.relay_state === "string" ? body.relay_state : "AVAILABLE",
        shippedDocs: typeof loaded?.shipped === "number" ? loaded.shipped : null
      }));
      setStatusUnavailable(false);
    }).catch(() => {
      if (active) setStatusUnavailable(true);
    });
    return () => { active = false; };
  },[fullPage,persistent]);

  function primeComposer(prompt: string): void {
    if (inputRef.current === null || concealedRef.current) return;
    inputRef.current.value = prompt;
    // The page is taken to the message box in a movement the eye can follow (at once where motion is to be reduced). A
    // plain focus() let the browser cut to the box in one frame, and the list the person had pressed in was gone.
    inputRef.current.focus({ preventScroll: true });
    if (typeof inputRef.current.scrollIntoView === "function") {
      const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      inputRef.current.scrollIntoView({ block:"center",behavior: still ? "auto" : "smooth" });
    }
  }

  /** The state "New conversation" leaves the panel in (S04-R03). */
  function clearConversationState(): void {
    setMessages([]);
    setSavedConversation(null);
    setHumanOpen(null);
    setActiveTopic("reading");
    if (inputRef.current !== null) inputRef.current.value = "";
  }

  function beginNewConversation(): void {
    if (concealedRef.current) return;
    // A reply still on its way belongs to the old conversation: moving the generation drops it whole (its text, its
    // saved conversation), and the panel is no longer busy waiting for it.
    generationRef.current += 1;
    setBusy(false);
    clearConversationState();
    if (persistent) clearStoredSupportConversation(browserSupportConversationStorage());
  }

  /**
   * A session change, or a wake whose gate erased: the old conversation goes whole — messages,
   * draft, topic — and a request in flight drops its result (S3.4, R03). At a wake the
   * composer holds only what was typed after the wake (the sleep emptied it), so `keepTyped` keeps that text.
   */
  function discardConversation(keepTyped = false): void {
    const typed = keepTyped ? inputRef.current?.value ?? "" : "";
    generationRef.current += 1;
    heldRef.current = null;
    draftRef.current = "";
    scrollAtSleepRef.current = null;
    pendingScrollRef.current = null;
    clearConversationState();
    if (typed !== "" && inputRef.current !== null) inputRef.current.value = typed;
    setServerTime(undefined);
    setBusy(false);
    conceal(false);
  }

  /**
   * On a keep, the draft held at the sleep comes back — unless something was typed since the wake (CT2-B1): the
   * newest text typed wins and the older held draft is dropped (pt N2, D-S04-NEWEST-TEXT).
   */
  function restoreDraft(): void {
    if (inputRef.current !== null && draftRef.current !== "" && inputRef.current.value === "") {
      inputRef.current.value = draftRef.current;
    }
    draftRef.current = "";
  }

  function rememberServerTime(value: number | undefined): void {
    if (value !== undefined) setServerTime(value);
  }

  /** S04 (D-S04-17): true once a session change, sleep or wake moved past `generation`. */
  function superseded(generation: number): boolean {
    return generationRef.current !== generation;
  }

  function appendReply(response: SupportReply): void {
    rememberServerTime(response.serverTime);
    listenersRef.current.onReply?.();
    setMessages((current) => [
      ...current,
      {
        id: `assistant-${current.length}`,
        role: "assistant",text: response.outcome === "TOO_LONG"
          ? t(chromeCatalog,"support.tooLong") : redactSupportText(response.text).text,
        outcome: response.outcome,language,
        sources: response.sources ?? Object.freeze([]),
        actions: response.actions ?? Object.freeze([]),
        ...(response.link === undefined ? {} : { link: response.link })
      }
    ]);
  }

  async function sendRequest(rawRequest: string,clearComposer?: () => void): Promise<void> {
    const request = redactSupportText(rawRequest.trim()).text;
    if (request.length === 0 || busy || concealedRef.current) return;
    const generation = generationRef.current;
    const conversation = savedConversation?.token;
    setBusy(true);
    clearComposer?.();
    setMessages((current) => [...current,{
      id: `user-${current.length}`,role: "user",text: request
    }]);
    try {
      const response = conversation === undefined
        ? await client.sendMessage(request,language)
        : await client.sendMessage(request,language,conversation);
      if (superseded(generation)) return;
      // A reply without a saved conversation leaves the one held: the next message continues it.
      if (response.saved !== undefined) setSavedConversation(response.saved);
      appendReply(response);
    } catch (failure) {
      if (superseded(generation)) return;
      if (!(failure instanceof SupportHttpError && failure.status === 403)) {
        appendReply({ outcome: "DEGRADED",text: t(chromeCatalog,"support.unavailable") });
      }
    } finally {
      if (!superseded(generation)) setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("support-message");
    if (!(field instanceof HTMLInputElement)) return;
    // Send is disabled until the answer arrives, which would drop its keyboard focus to the page (2026-10-22).
    field.focus();
    await sendRequest(field.value,() => { field.value = ""; });
  }

  // While concealed every control that acts on the conversation is inert.
  const inert = busy || concealed;
  const shownMessages = concealed ? NO_MESSAGES : messages;

  function humanAddress(className = "sm t2"): ReactNode {
    const sentence = t(chromeCatalog,"support.humanAddress");
    const [before,after] = sentence.split("{address}",2);
    // With a saved conversation, the person is told to quote its reference so the team can find it.
    const reference = savedConversation === null || concealed ? null : savedConversation.reference;
    return <p className={className} data-support-human-address="">{before}<a className="link" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>{after}
      {reference === null ? null : <> <span data-support-human-reference="">{t(chromeCatalog,"support.humanAddressReference",{ reference })}</span></>}</p>;
  }

  /*
   * The redesign (build/app/screens/18-public-help.js, helpBody and the widget): a column of turns. The person's words
   * are theirs (a question in the head type, "You asked:" for a screen reader); every reply sits under the engine's own
   * pair and the AI mark. A reply is a panel in the conversation's well and the newest one carries the crest and the two
   * lights: on the page in a tray, in the widget (95-help-widget.js) in the well of its panel, where the person's own
   * words sit on the right and a reply support could not give is the red notice. What a reply looked up lies under it as
   * small living cards on the blue tint (we tell), each one link to the guide page.
   */
  const who = <p className="hp-who"><Tile icon="chat" kind="pair" size="sm" /><span className="aiBadge">AI</span>
    <span className="mut">{t(chromeCatalog,"support.assistantLabel")}</span></p>;
  const lastAssistant = shownMessages.reduce((last,message,index) => message.role === "assistant" ? index : last,-1);
  const turn = (message: ConversationMessage,index: number): ReactNode => {
    const text = message.text;
    const generated = message.role === "assistant" && message.outcome === "ANSWER_GROUNDED";
    const marks = {
      "data-role": message.role,
      "data-ai-generated": generated ? "true" : undefined,
      "data-content-origin": message.role === "user" ? "user" : generated ? "ai" : "automated"
    } as const;
    if (message.role !== "assistant") return <li className={fullPage ? "hp-me" : "hp-me sw-me"} key={message.id} {...marks}>
      <span className="sr">{t(chromeCatalog,"support.youAsked")} </span><p className="q">{text}</p>
    </li>;
    const link = safeFirstPartyLink(message.link);
    const sources = message.sources ?? Object.freeze([]);
    const actions = message.actions ?? Object.freeze([]);
    const hasFooter = link !== null || sources.length > 0 || actions.length > 0;
    const guideLink = link === null || link === "/recover" ? null : link;
    if (!fullPage && message.outcome === "DEGRADED") return <li className="hp-ai sw-ai" key={message.id} {...marks}>
      <div className="note bad" data-support-reply=""><I.warn /><div><p className="t2" data-support-text="">{text}</p></div></div>
    </li>;
    const body = <>
      {who}
      <p data-support-text="">{text}</p>
      {message.outcome === "CRISIS" ? <>
        <div className="stack g12 cn-nums" data-support-help-numbers="">
          <CrisisHelpNumbers catalog={chromeCatalog} locale={uiLocale} countryHint={crisisCountryHint} />
        </div>
        <p><button className="btn out sm" type="button" data-support-help-human="" aria-expanded={humanOpen === "crisis"}
          onClick={() => setHumanOpen(humanOpen === "crisis" ? null : "crisis")}>{t(chromeCatalog,"support.talkToHuman")}</button></p>
        {humanOpen === "crisis" ? humanAddress() : null}
      </> : null}
      {message.outcome === "THREAT" ? <div className="stack g12 cn-nums" data-support-help-numbers="">
        <HarmHelpLine catalog={chromeCatalog} locale={uiLocale} country={resolveCrisisCountry({
          hint: crisisCountryHint,browserLanguages: browserLanguages(),locale: uiLocale
        })} />
      </div> : null}
    </>;
    const sourceCard = (key: string,label: string,sub: string | null,href: string | null): ReactNode =>
      <div className={fullPage ? "card tight hp-src" : "card tight hp-src sw-src"} key={key}>
        <Tile icon="book" kind="tell" size="sm" />
        <span className="grow stack g4"><span className={fullPage ? "b" : "sm b"}>{label}</span>{sub === null ? null : <span className="sm mut">{sub}</span>}</span>
        {href === null ? null : <><a className="cardLink" href={href}
          aria-label={sub === null ? undefined : t(chromeCatalog,"support.viewSourceNamed",{ source: label })}>{t(chromeCatalog,"support.viewSource")}</a><CardGo /></>}
      </div>;
    return <li className={fullPage ? "hp-ai" : "hp-ai sw-ai"} key={message.id} {...marks}>
      <div className={`panel ${fullPage ? "hp-ans" : "sw-ans"}${index === lastAssistant ? " lit crest" : ""}`} data-support-reply="">{body}</div>
      {!hasFooter ? null : <div className={fullPage ? "hp-foot" : "hp-foot sw-srcs"} data-support-citation="">
        {sources.length === 0 && guideLink === null ? null : <p className={fullPage ? "sm mut" : "sm mut sw-lbl"}>{t(chromeCatalog,"support.sources")}</p>}
        {sources.length === 0 ? null : <div className="stack g8" role="list" aria-label={t(chromeCatalog,"support.sources")}>
          {sources.map((source,at) => <div role="listitem" key={source.id}>
            {sourceCard(source.id,source.label,t(chromeCatalog,"support.docsGuide"),at === 0 ? guideLink : null)}
          </div>)}
        </div>}
        {sources.length === 0 && guideLink !== null ? sourceCard("guide",t(chromeCatalog,"support.docsGuide"),null,guideLink) : null}
        {link === "/recover" ? <p className="sm"><a className="link" href="/recover">{t(chromeCatalog,"support.recoverAccount")}</a></p> : null}
        {actions.length === 0 ? null : <nav className="row g8" aria-label={t(chromeCatalog,"support.actions")}>
          {actions.map((action) => <a className="btn out sm" href={action.href} key={action.id}>{action.label}</a>)}
        </nav>}
      </div>}
    </li>;
  };

  const turns = (className: string) => <ol className={className}
    aria-label={t(chromeCatalog,"support.conversation")} aria-live="polite" data-support-conversation="">
    {shownMessages.map(turn)}
    {/* The widget shows a reply being written where it will be: the beam travels the edge of its panel. */}
    {!fullPage && busy && !concealed ? <li className="hp-ai sw-ai" key="writing" data-support-writing="">
      <div className="panel sw-ans sw-wr"><Beam />{who}<p><State kind="run">{t(chromeCatalog,"support.writing")}</State></p></div>
    </li> : null}
  </ol>;

  /** A suggested question is asked at once (the page and the widget). */
  function askSuggestion(suggestionKey: string): void {
    // Sending disables every suggestion until the answer arrives, which would drop the
    // pressed one's keyboard focus to the page. The conversation goes on in the composer,
    // where a topic already puts focus; the disabled suggestions and Send still say it is busy.
    inputRef.current?.focus();
    void sendRequest(t(chromeCatalog,suggestionKey));
  }

  // The message box stays a plain field (a one-line input: Enter sends), with Send beside it. In the widget the field is
  // one rounded line with Send inside it as a round mark (its words are its name); the label is for a screen reader.
  const composer = !fullPage ? <form className="sw-send" data-support-composer="" onSubmit={(event) => void submit(event)}>
    <label className="sr" htmlFor="support-message">{t(chromeCatalog,"support.message")}</label>
    <input
      ref={inputRef}
      className="sw-input"
      id="support-message"
      name="support-message"
      autoComplete="off"
      placeholder={t(chromeCatalog,"support.placeholder")}
    />
    <button className="sw-go" type="submit" data-support-send="" disabled={inert} aria-label={t(chromeCatalog,"support.send")}><I.send /></button>
  </form> : <form className="hp-send" data-support-composer="" onSubmit={(event) => void submit(event)}>
    <div className="field">
      <label className="label" htmlFor="support-message">{t(chromeCatalog,"support.message")}</label>
      <input
        ref={inputRef}
        className="textarea"
        id="support-message"
        name="support-message"
        autoComplete="off"
        placeholder={t(chromeCatalog,"support.placeholder")}
      />
    </div>
    <button className="btn" type="submit" data-support-send="" disabled={inert}>{t(chromeCatalog,"support.send")}</button>
  </form>;

  /** What the law makes us say first (an AI, not a person; that the conversation is saved), on the blue tint, in ink. */
  const tell = (lead: string,className = "") => <div className={`say tell hp-tell${className === "" ? "" : ` ${className}`}`} data-support-notice="">
    <p className={lead}>{t(chromeCatalog,"support.aiLead")}</p>
    <AiBanner catalog={chromeCatalog} />
    <p className="sm t2">{t(chromeCatalog,"support.notice")} <a className="link" href="/privacy"
      data-support-privacy-link="">{t(chromeCatalog,"support.noticePrivacyLink")}</a></p>
  </div>;

  /*
   * The widget (95-help-widget.js): a head with threads running through it to the engine's mark, the conversation in a
   * well that opens at its newest line (the first time: what this is and three questions to start from), and the foot
   * with the message field, the way to a person and the way to the full page.
   */
  if (!fullPage) return <>
    <ThreadsHost as="header" className="sw-head lit" density={0.42}>
      <span className={`sw-orb lg${busy && !concealed ? " run" : ""}`} aria-hidden="true" data-flow-focus="">
        <span className="sw-core"><span className="sw-mark"><I.chat /></span></span>
      </span>
      <div className="sw-id" data-quiet="">
        <div className="sw-name"><h2 className="h-sec">{t(chromeCatalog,"chrome.help")}</h2><span className="aiBadge">AI</span></div>
        <p className="sw-sub">{t(chromeCatalog,"support.assistantLabel")}</p>
      </div>
      {onClose === undefined ? null : <button type="button" className="ibtn bare" aria-label={t(chromeCatalog,"support.close")}
        onClick={onClose}><I.x /></button>}
    </ThreadsHost>
    <div className="sw-body" ref={(node) => { conversationPaneRef.current = node; }}>
      <div className="sw-flow">
        {tell("b","sw-tell")}
        {shownMessages.length === 0 && !(busy && !concealed) ? <div className="stack g8">
          <p className="sm mut sw-lbl" id={`${ids}-sug`}>{t(chromeCatalog,"support.suggestions")}</p>
          <div className="sw-sugs" role="group" aria-labelledby={`${ids}-sug`} data-support-suggestions="">
            {HELP_SUGGESTIONS.map((suggestionKey) => <button
              type="button" className="card tight sw-sug" key={suggestionKey} disabled={inert}
              onClick={() => askSuggestion(suggestionKey)}
            ><Tile icon="help" kind="ask" size="sm" /><span className="grow sm b">{t(chromeCatalog,suggestionKey)}</span><CardGo /></button>)}
          </div>
        </div> : null}
        {turns("hp-turns sw-turns")}
      </div>
    </div>
    <div className="sw-foot">
      {composer}
      <div className="sw-ways">
        {/* The design (HelpWidgetWriting) keeps "Talk to a human" on while a reply is written: it only shows the support
            address and sends nothing, so the reply goes on and lands as usual. It is off only while the panel is concealed
            (CT2-B1: no control acts on what a parked panel holds). */}
        <button
          type="button"
          className="btn out sm sw-human"
          data-support-escalate=""
          disabled={concealed}
          aria-expanded={humanOpen === "standing"}
          onClick={() => setHumanOpen(humanOpen === "standing" ? null : "standing")}
        ><I.mail />{t(chromeCatalog,"support.talkToHuman")}</button>
        {fullPageLink}
      </div>
      {humanOpen === "standing" ? humanAddress("say tell sw-addr") : null}
    </div>
  </>;

  const statusState = statusUnavailable || pageStatus?.available === false
    ? "UNAVAILABLE" : pageStatus === null ? "CHECKING" : "ONLINE";
  const statusLabel = t(chromeCatalog,SUPPORT_STATUS_LABEL_KEYS[statusState]);
  const privacyShortcut = resolveSupportActions(["privacy-preferences"],{
    signedIn: identityAvailable,language
  }).at(0);
  const relayOk = pageStatus?.relayState === "AVAILABLE";
  const statusRows: readonly Readonly<{ key: string; icon: IconName; kind: TileKind; label: string; value: string }>[] = [
    { key: "agent",icon: "chat",kind: statusState === "ONLINE" ? "done" : statusState === "CHECKING" ? "" : "bad",
      label: t(chromeCatalog,"support.agentTitle"),value: statusLabel },
    { key: "engine",icon: statusUnavailable ? "warn" : "tick",kind: statusUnavailable ? "bad" : "done",
      label: t(chromeCatalog,"support.debateEngine"),value: t(chromeCatalog,statusUnavailable ? "support.status.check" : "support.status.normal") },
    { key: "queue",icon: "clock",kind: "ask",label: t(chromeCatalog,"support.scoringQueue"),value: t(chromeCatalog,"support.status.inApp") },
    { key: "fleet",icon: relayOk ? "tick" : "clock",kind: relayOk ? "done" : "ask",
      label: t(chromeCatalog,"support.modelFleet"),value: relayStateLabel(chromeCatalog,pageStatus?.relayState) }
  ];

  return <div className="hp-grid" data-support-desk="" id="page-content" tabIndex={-1}>
    <section className="hp-chat" aria-label={t(chromeCatalog,"support.agentConversation")}>
      <div className="stack g16">
        <div className="row between" data-support-header="">
          <div className="hp-h"><Tile icon="chat" kind="pair" size="lg" /><h1 className="h-page">{t(chromeCatalog,"chrome.help")}</h1></div>
          <button className="btn out sm" type="button" data-support-new="" disabled={concealed} onClick={beginNewConversation}>
            {t(chromeCatalog,"support.newConversation")}
          </button>
        </div>
        {tell("lead")}
      </div>
      {turns("tray hp-turns rise")}
      <div ref={conversationEndRef} data-support-conversation-end aria-hidden />
      <div className="stack g8">
        <p className="sm mut" id={`${ids}-sug`}>{t(chromeCatalog,"support.suggestions")}</p>
        <div className="cards three hp-sugs" role="group" aria-labelledby={`${ids}-sug`} data-support-suggestions="">
          {HELP_SUGGESTIONS.map((suggestionKey) => <button
            type="button" className="card tight" key={suggestionKey} disabled={inert}
            onClick={() => askSuggestion(suggestionKey)}
          ><Tile icon="help" kind="ask" size="sm" /><span className="grow sm b">{t(chromeCatalog,suggestionKey)}</span></button>)}
        </div>
      </div>
      {composer}
    </section>

    <aside className="hp-side" aria-label={t(chromeCatalog,"support.conversationDetails")}>
      <section className="panel hp-person" data-support-escalation="">
        <div className="row g12 nowrap"><Tile icon="mail" kind="tell" /><h2 className="h-sec">{t(chromeCatalog,"support.needPerson")}</h2></div>
        <p className="t2">{t(chromeCatalog,"support.escalateBody")}</p>
        <p><a className="link" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
      </section>

      <section className="stack g12">
        <h2 className="h-sec">{t(chromeCatalog,"support.thisConversation")}</h2>
        <p className="sm t2">{t(chromeCatalog,"support.agentLead")}</p>
        <dl className="facts hp-kv" data-support-metadata="">
          <div className="fact"><Tile icon="clock" size="sm" /><div><dt>{t(chromeCatalog,"support.opened")}</dt><dd>{t(chromeCatalog,"support.thisVisit")}</dd></div></div>
          <div className="fact"><Tile icon="book" size="sm" /><div><dt>{t(chromeCatalog,"support.data")}</dt><dd>{t(chromeCatalog,"support.publicGuidance")}</dd></div></div>
          {savedConversation === null || concealed ? null : <div className="fact" data-support-reference="">
            <Tile icon="doc" size="sm" /><div><dt>{t(chromeCatalog,"support.conversationReference")}</dt><dd>{savedConversation.reference}</dd></div>
          </div>}
        </dl>
      </section>

      <section className="stack g4">
        <h2 className="h-sec" id={`${ids}-top`}>{t(chromeCatalog,"support.browseByTopic")}</h2>
        <ul className="rows" aria-labelledby={`${ids}-top`} data-support-topics="">
          {HELP_TOPICS.map((topic) => <li key={topic.key}><button
            type="button"
            className="rowLink hp-topic"
            data-support-topic={topic.key}
            disabled={concealed}
            data-active={activeTopic === topic.key}
            aria-pressed={activeTopic === topic.key}
            onClick={() => {
              setActiveTopic(topic.key);
              primeComposer(t(chromeCatalog,topic.promptKey));
            }}
          ><Tile icon={topic.icon} kind="tell" size="sm" /><span className="grow">{t(chromeCatalog,topic.labelKey)}</span><CardGo /></button></li>)}
        </ul>
      </section>

      {/* Not drawn by the design, kept from the page: the service's state (the shortcut below points here) and the shortcuts. */}
      <section className="stack g12" id="service-status" aria-label={t(chromeCatalog,"support.serviceStatus")}>
        <h2 className="h-sec">{t(chromeCatalog,"support.serviceStatus")}</h2>
        <dl className="facts hp-kv">
          {statusRows.map((row) => <div className="fact" key={row.key} data-support-status={row.key}
            data-state={row.key === "agent" ? statusState.toLowerCase() : undefined}>
            <Tile icon={row.icon} kind={row.kind} size="sm" /><div><dt>{row.label}</dt><dd>{row.value}</dd></div>
          </div>)}
        </dl>
      </section>

      <section className="stack g4" aria-label={t(chromeCatalog,"support.shortcutsLabel")}>
        <h2 className="h-sec">{t(chromeCatalog,"support.shortcuts")}</h2>
        <ul className="rows">
          {privacyShortcut === undefined ? null : <li>
            <a className="rowLink hp-topic" href={privacyShortcut.href}><Tile icon="lock" kind="tell" size="sm" />
              <span className="grow">{t(chromeCatalog,"support.privacyPreferences")}</span><CardGo /></a>
          </li>}
          <li><button type="button" className="rowLink hp-topic" onClick={(event) => requestPreferences(event.currentTarget)}>
            <Tile icon="gear" kind="tell" size="sm" /><span className="grow">{t(chromeCatalog,"support.cookiePreferences")}</span><CardGo />
          </button></li>
          <li><a className="rowLink hp-topic" href="#service-status"><Tile icon="eye" kind="tell" size="sm" />
            <span className="grow">{t(chromeCatalog,"support.modelFleetStatus")}</span><CardGo /></a></li>
          <li><button type="button" className="rowLink hp-topic" disabled={concealed}
            onClick={() => primeComposer(t(chromeCatalog,"support.suggestion.bug"))}>
            <Tile icon="warn" kind="ask" size="sm" /><span className="grow">{t(chromeCatalog,"support.reportBug")}</span><CardGo />
          </button></li>
        </ul>
        <p className="sm mut">{t(chromeCatalog,"support.shortcutNote")}</p>
      </section>

      {auxiliaryContent === undefined ? null : <div className="stack g16">{auxiliaryContent}</div>}
    </aside>
  </div>;
}
