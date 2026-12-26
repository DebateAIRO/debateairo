"use client";

import { useEffect, useRef, useState } from "react";
import type { ContractClient, SessionSummary } from "@debateai/contract";
import { contractClient } from "../lib/contractClient.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import settingsEnglish from "../messages/en/settings.json";
import { endSession, finishSessionCleanup } from "../lib/endSession";
import { focusIsLost } from "../lib/focusGuard";
import { useQuietReread } from "../lib/useQuietReread";
import { Note } from "@/components/ui/kit";
import { Sec } from "@/components/settings/SettingsFrame";

export type SessionControlClient = Pick<ContractClient,
  "listSessions" | "logout" | "revokeSession" | "revokeAllSessions"
> & Partial<Pick<ContractClient, "readRememberedDevices" | "forgetRememberedDevices">>;

export interface SessionControlsProps {
  readonly client?: SessionControlClient;
  readonly onSessionEnded?: () => void;
  readonly catalog?: MessageCatalog;
  readonly locale?: LocaleCode;
}

/* The server stores only a hash of the user agent (binding_context.user_agent_hash),
   so no session row carries a device name. The current session is the exception:
   it is this browser, so its device can be named from the client directly.
   Other sessions have no honest source and stay unnamed. */
type UADataBrand = { readonly brand: string; readonly version: string };
type UAData = { readonly platform?: string; readonly brands?: readonly UADataBrand[] };

function currentDeviceLabel(): string | null {
  if (typeof navigator === "undefined") return null;
  const uaData = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  const ua = navigator.userAgent;

  const platform =
    uaData?.platform && uaData.platform.length > 0
      ? uaData.platform
      : /iPhone/.test(ua) ? "iPhone"
      : /iPad/.test(ua) ? "iPad"
      : /Android/.test(ua) ? "Android"
      : /Macintosh|Mac OS X/.test(ua) ? "Mac"
      : /Windows/.test(ua) ? "Windows"
      : /Linux/.test(ua) ? "Linux"
      : null;

  const branded = (uaData?.brands ?? []).find(
    (b) => !/Not.?A.?Brand/i.test(b.brand) && b.brand !== "Chromium"
  );
  const browser =
    branded?.brand
      ?? (/Edg\//.test(ua) ? "Edge"
      : /OPR\//.test(ua) ? "Opera"
      : /Firefox\//.test(ua) ? "Firefox"
      : /Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) ? "Safari"
      : null);

  const parts = [platform, browser].filter((p): p is string => p !== null && p.length > 0);
  // The design writes the device and its browser with a comma ("Mac, Chrome"): no middle dots in words.
  return parts.length === 0 ? null : parts.join(", ");
}

function describeFailure(failure: unknown, catalog: MessageCatalog): string {
  return failure instanceof Error ? failure.message : t(catalog, "settings.sessions.operationFailed");
}

export function SessionControls({
  client = contractClient,
  onSessionEnded,
  catalog = settingsEnglish,
  locale = "en"
}: SessionControlsProps) {
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read after mount: navigator is absent during SSR, and reading it in render
  // would desynchronise the server and client markup.
  const [deviceLabel, setDeviceLabel] = useState<string | null>(null);
  useEffect(() => { setDeviceLabel(currentDeviceLabel()); }, []);
  // Remember this device (0208): how many browsers skip the second step after the password; shown only when there are some.
  const [remembered, setRemembered] = useState(0);
  const [forgotten, setForgotten] = useState(false);
  useEffect(() => {
    if (client.readRememberedDevices === undefined) return;
    let active = true;
    void client.readRememberedDevices().then(
      (result) => { if (active) setRemembered(result.remembered); },
      () => { /* The count is a convenience: without it the section shows no remembered devices. */ }
    );
    return () => { active = false; };
  }, [client]);
  // Keyboard audit 2026-11-12: a revoked row leaves the list with its focused Revoke, so focus goes to the Revoke now
  // in that place (the row after it, else the one before), and to the list's heading once no row is left.
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const revokedAt = useRef<number | null>(null);
  useEffect(() => {
    const at = revokedAt.current;
    if (at === null || busy !== null) return;
    revokedAt.current = null;
    if (!focusIsLost()) return;
    const left = list.current?.querySelectorAll<HTMLButtonElement>("button[data-revoke]") ?? [];
    (left[Math.min(at, left.length - 1)] ?? heading.current)?.focus();
  });
  const finishSession = () => {
    finishSessionCleanup(onSessionEnded ? null : "/settings");
    onSessionEnded?.();
  };

  // Only the newest reading may set the list: one that left before a device was signed out would bring it back.
  const newestRead = useRef(0);
  async function refresh(): Promise<void> {
    const read = ++newestRead.current;
    const result = await client.listSessions();
    if (read === newestRead.current) setSessions(result.sessions);
  }
  const { again: readQuietly, stop: stopReading } = useQuietReread(refresh);

  useEffect(() => {
    let active = true;
    void client.listSessions().then(
      (result) => { if (active) { setSessions(result.sessions); setError(null); } },
      (failure) => { if (active) setError(describeFailure(failure, catalog)); }
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [catalog, client]);

  async function revoke(session: SessionSummary): Promise<void> {
    setBusy(session.session_id);
    setError(null);
    try {
      await client.revokeSession(session.session_id);
      if (session.current) finishSession();
      else {
        // It is signed out: it leaves the list now, and a reading of the list that fails is repeated quietly, not told as a
        // failure of the sign-out.
        revokedAt.current = sessions.indexOf(session);
        setSessions((shown) => shown.filter((one) => one.session_id !== session.session_id));
        stopReading();
        try { await refresh(); } catch { readQuietly(); }
      }
    } catch (failure) {
      setError(describeFailure(failure, catalog));
    } finally {
      setBusy(null);
    }
  }

  async function revokeAll(): Promise<void> {
    setBusy("all");
    setError(null);
    try {
      await endSession(client, { all: true, redirectTo: onSessionEnded ? null : "/settings" });
      setSessions([]);
      onSessionEnded?.();
    } catch (failure) {
      setError(describeFailure(failure, catalog));
    } finally {
      setBusy(null);
    }
  }

  async function forgetRemembered(): Promise<void> {
    if (client.forgetRememberedDevices === undefined) return;
    setBusy("remembered");
    setError(null);
    try {
      await client.forgetRememberedDevices();
      setRemembered(0);
      setForgotten(true);
    } catch (failure) {
      setError(describeFailure(failure, catalog));
    } finally {
      setBusy(null);
    }
  }

  async function logout(): Promise<void> {
    setBusy("logout");
    setError(null);
    try {
      await endSession(client, { redirectTo: onSessionEnded ? null : "/settings" });
      setSessions([]);
      onSessionEnded?.();
    } catch (failure) {
      setError(describeFailure(failure, catalog));
    } finally {
      setBusy(null);
    }
  }

  /* A session id is a uuid — unreadable, and useless for deciding what to
     revoke. Every row therefore leads with something a person can actually
     recognise: the current session names this device, and the others name when
     they were signed in. The id stays on the revoke control's accessible name
     so the action is still unambiguous to assistive tech and to tests. */
  const signedInOn = (iso: string): string =>
    t(catalog, "settings.sessions.loggedIn", {
      date: formatDate(locale, iso, { day: "numeric", month: "long", year: "numeric" })
    });

  // The design's sessions (40-settings `sessions`): a section with a screen on its tile; a session is a row that only
  // shows which one the hand is on (a dot, filled for this browser), so the right Revoke gets pressed.
  return (
    <Sec id="sessions" title={t(catalog, "settings.sessions.title")} icon="screen" headingId="active-sessions-heading"
      headingRef={heading} headingFocusable>
      <p className="t2 read">{t(catalog, "settings.sessions.hintLogIn")}</p>
      {loading ? <p className="t2">{t(catalog, "settings.sessions.loading")}</p> : null}
      {error ? <Note kind="bad" role="alert">{error}</Note> : null}
      {!loading && sessions.length === 0 ? <p className="t2">{t(catalog, "settings.sessions.none")}</p> : null}
      {sessions.length > 0 ? (
        <ul className="rows" ref={list}>
          {sessions.map((session) => (
            <li key={session.session_id}>
              <div className="st-ses st-row">
                <span className={session.current ? "st-dot on" : "st-dot"} aria-hidden="true" />
                <div className="stack g4 grow">
                  <p className="row g8">
                    <span className="b">
                      {session.current
                        ? deviceLabel ?? t(catalog, "settings.sessions.current")
                        : signedInOn(session.created_at)}
                    </span>
                    <span className={session.current ? "tag tell" : "tag line"}>
                      {session.current
                        ? t(catalog, "settings.sessions.current")
                        : t(catalog, "settings.sessions.other")}
                    </span>
                  </p>
                  <p className="sm t2">
                    {t(catalog, "settings.sessions.lastSeen", {
                      date: formatDate(locale, session.last_seen_at, {
                        dateStyle: "medium",
                        timeStyle: "short"
                      })
                    })}
                  </p>
                  {/* The one place a piece of the id is shown: this browser's own sign-in gets a short
                      code (the id's first eight characters). An operator who is asked to approve
                      something for "this sign-in" (a staff key under a new site name) reads it here and
                      types it on the server, so the approval cannot go to a sign-in somebody else made. */}
                  {session.current ? (
                    <p className="sm mut" data-sign-in-code>
                      {t(catalog, "settings.sessions.loginCode", { code: session.session_id.slice(0, 8) })}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn out sm"
                  data-revoke=""
                  disabled={busy !== null}
                  aria-label={t(catalog, "settings.sessions.revokeLabel", {
                    sessionId: session.session_id
                  })}
                  onClick={() => { void revoke(session); }}
                >
                  {t(catalog, "settings.sessions.revoke")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {remembered > 0 ? (
        <div className="row g12 between" data-remembered-devices={remembered}>
          <p className="t2 read">{t(catalog, "settings.sessions.remembered", { count: String(remembered) })}</p>
          <button
            type="button"
            className="btn out sm"
            disabled={busy !== null}
            onClick={() => { void forgetRemembered(); }}
          >
            {t(catalog, "settings.sessions.forgetRemembered")}
          </button>
        </div>
      ) : null}
      {forgotten ? <Note kind="tell" role="status">{t(catalog, "settings.sessions.rememberedForgotten")}</Note> : null}
      <div className="row g12">
        <button
          type="button"
          className="btn out"
          disabled={busy !== null}
          onClick={() => { void revokeAll(); }}
        >
          {t(catalog, "settings.sessions.revokeAll")}
        </button>
        <button
          type="button"
          className="btn out"
          disabled={busy !== null}
          onClick={() => { void logout(); }}
        >
          {t(catalog, "settings.sessions.logOut")}
        </button>
      </div>
    </Sec>
  );
}
