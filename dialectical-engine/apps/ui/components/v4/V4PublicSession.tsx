"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { V4Header } from "@/components/v4/V4Header";
import { validateSession } from "@/lib/contractClient";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { SessionDoubt } from "@/lib/v4/sessionDoubt";
import { tabIsOfRead } from "@/lib/v4/tabKept";
import { usePageSession, type PageSession, type PageSessionHost } from "@/lib/v4/usePageSession";

/*
 * public-f13 (owner screen review, 3 Nov): one sign-in check for the whole public page. The page reads the session once,
 * here, and every part that offers something (Dig here, Write a report, Report a problem) reads that one answer, so
 * nothing pops in at a different moment. A part mounted without this provider (a test, the publication review) reads it
 * itself. Nothing is kept in the browser. A page that stays open follows the session (`follow`, lib/v4/usePageSession.ts).
 */

type PublicSession = PageSession & Readonly<{ look: () => void; follow: boolean }>;

const PublicSessionContext = createContext<PublicSession | undefined>(undefined);

function useSessionRead(readSession: () => Promise<unknown>, skip: boolean): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    if (skip) return;
    let active = true;
    const isOf = tabIsOfRead();
    void readSession().then((read) => {
      if (active) setSignedIn(true);
      // Whose page this is, for what the tab keeps: the page's one read says that too.
      isOf(read as Parameters<typeof isOf>[0]);
    }, () => { if (active) setSignedIn(false); });
    return () => { active = false; };
  }, [readSession, skip]);
  return signedIn;
}

const nothingKept = (): void => undefined;

export function V4PublicSessionProvider({ children, readSession = validateSession, follow = false, noSessionAtFirst = false, ...host }: Readonly<{
  children: ReactNode; readSession?: () => Promise<unknown>; follow?: boolean;
  /**
   * The server saw no session cookie with the page's request: the reader is not signed in, and the page says so from its first drawing
   * (the server's too) instead of holding its places until the read answers what is already known. The read is made all the same, and
   * the page follows it, as it does when somebody signs in while it is open.
   */
  noSessionAtFirst?: boolean;
}> & PageSessionHost) {
  const { session: read, look } = usePageSession(readSession, follow, host);
  const session = useMemo(() => (read.signedIn === null && noSessionAtFirst ? { ...read, signedIn: false } : read), [read, noSessionAtFirst]);
  return (
    <PublicSessionContext.Provider value={useMemo(() => ({ ...session, look, follow }), [session, look, follow])}>
      <SessionDoubt.Provider value={session.doubt}>{children}</SessionDoubt.Provider>
    </PublicSessionContext.Provider>
  );
}

/** A key for a part that holds what one person typed or ticked: another one once somebody else is on the page. */
export function usePublicSessionTurn(): number {
  return useContext(PublicSessionContext)?.turn ?? 0;
}

/** Whether the page follows the session for as long as it is open, so that its parts for a signed-in person go by themselves. */
export function usePublicSessionFollows(): boolean {
  return useContext(PublicSessionContext)?.follow ?? false;
}

/** Compares the session this browser holds with the one the page shows, before something new is drawn. */
export function useLookAtPublicSession(): () => void {
  return useContext(PublicSessionContext)?.look ?? nothingKept;
}

/** Whether the visitor is signed in: the page's one read when there is one, else this part's own. */
export function usePublicSignedIn(readSession: () => Promise<unknown> = validateSession): boolean | null {
  const shared = useContext(PublicSessionContext);
  const own = useSessionRead(readSession, shared !== undefined);
  return shared === undefined ? own : shared.signedIn;
}

/**
 * The public page's V4 header (ask-d6 A): its account button reads the page's one session answer above (public-f13), so the page reads the session once
 * (the wave-2 review, 4 Nov). journey-f19 (review F8): no quota on a public page, and none is read.
 */
export function V4PublicHeader({ catalog, children }: Readonly<{ catalog: MessageCatalog; children?: ReactNode }>) {
  const signedIn = usePublicSignedIn();
  return (
    <V4Header catalog={catalog} showQuota={false} session={signedIn === null ? "CHECKING" : signedIn ? "IN" : "OUT"}>
      {children}
    </V4Header>
  );
}

/** The query names of the way back to one path's dig box: `?dig=<path>` and, under a dig, `&under=<that dig's reference>`. */
export const DIG_RETURN_PARAM = "dig";
export const DIG_RETURN_UNDER_PARAM = "under";

/** The page's own address with the way back to one path's dig box, only from what the page already shows (no storage). */
export function publicDigReturnPath(publicRef: string, path: Readonly<{ ref: string; digRef: string | null }> | null): string {
  const base = `/public/debate/${encodeURIComponent(publicRef)}`;
  if (path === null) return base;
  const query = new URLSearchParams({ [DIG_RETURN_PARAM]: path.ref });
  if (path.digRef !== null) query.set(DIG_RETURN_UNDER_PARAM, path.digRef);
  return `${base}?${query.toString()}`;
}

/** r2-21: "Create a free account · Sign in", both carrying the same way back. */
export function signInHrefs(returnPath: string): Readonly<{ signUp: string; signIn: string }> {
  const next = encodeURIComponent(returnPath);
  return { signUp: `/sign-up?next=${next}`, signIn: `/login?next=${next}` };
}
