"use client";

/*
 * The app's one top bar (the redesign, build/app/kit.js `top`). Today's three headers (the site bar, the bare bar on
 * sign-in pages and the V4 pages' own) are one bar: the wordmark (it leads home, to the library), the places a person
 * goes (Debates and My questions as one switch, then Help), how much of the quota is used, the one button that asks a question, and the account. Signed
 * out it offers Pricing, Help, the language, the theme and Log in.
 *
 * Signed in, the quota ring shows on every page. A page that draws its own chrome (the landing page, the sign-in shell, a
 * bare page) marks itself `data-own-chrome` and the bar steps back (app/design/shell.css). Only the gates a signed-in person
 * must pass before the account can be used (the age check, the legal acceptance) mark themselves `data-no-quota`: until
 * they are passed nothing of the account's use is shown (the gates' design, 25-gates).
 */
import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type JSX, type MouseEvent, type ReactNode } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ModeToggle, currentMode, switchMode } from "@/components/ModeToggle";
import { ReportProblemLink } from "@/components/BetaNotice";
import { I, Spinner, Tile } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { V4QuotaPill } from "@/components/v4/V4QuotaPill";
import { allMapsHref } from "@/lib/v4/allMaps";
import { contractClient } from "@/lib/contractClient";
import { useRecoveryAcknowledgementPending } from "@/lib/authNavigationGuard";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { endNavigationPending, keepPress, useNavigationPending, watchLinkPresses } from "@/lib/navigationPending";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { safeReturnPath } from "@/lib/returnPath";
import { tabIsOfRead } from "@/lib/v4/tabKept";

/** The V4 pages: the ask page (/debates) and everything under it (a debate's map, its report). */
export function isV4Page(pathname: string | null): boolean {
  return pathname === "/debates" || (pathname?.startsWith("/debates/") ?? false);
}

/** The wordmark and the Beta mark (kit.brand). It leads to the home page (signed in, the library, which the switch's Debates also opens). */
export function BrandMark({ href = "/", homeNavigationAvailable = true, onClick }: {
  href?: string; homeNavigationAvailable?: boolean; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Accepted and unused: the redesign has one wordmark everywhere. */
  wordmarkAddress?: string;
}): JSX.Element {
  const { catalog } = useChromeI18n();
  const mark = (
    <>
      <span className="wm">DebateFirst</span>
      <span className="beta">{t(catalog, "chrome.beta.badge")}</span>
    </>
  );
  if (!homeNavigationAvailable) {
    return <span className="brand" aria-label={t(catalog, "chrome.brandHome")} aria-disabled="true">{mark}</span>;
  }
  return <Link className="brand" href={href} aria-label={t(catalog, "chrome.brandHome")} onClick={onClick}>{mark}</Link>;
}

/**
 * A page that would lose something when it is left or its own address is opened afresh asks first (the ask page, Task 76c:
 * "Leave this page? The paths the AIs suggested will be lost."). It registers its handler here (V4Header's onBrandClick), and
 * the bar's wordmark (home) and Ask button (that page) call it before they navigate; the handler may call
 * event.preventDefault() to keep the page where it is. No page registered: the plain links they always were.
 */
type LeaveGuard = (event: MouseEvent<HTMLAnchorElement>) => void;
let leaveGuard: LeaveGuard | null = null;
export function useTopBarLeaveGuard(guard: LeaveGuard | undefined): void {
  const latest = useRef(guard);
  useEffect(() => { latest.current = guard; });
  const wanted = guard !== undefined;
  useEffect(() => {
    if (!wanted) return undefined;
    const run: LeaveGuard = (event) => latest.current?.(event);
    leaveGuard = run;
    return () => { if (leaveGuard === run) leaveGuard = null; };
  }, [wanted]);
}
const guardLeave: LeaveGuard = (event) => {
  leaveGuard?.(event);
  // The page kept the press (it asks first): nothing is on its way, so the press shows no sign.
  if (event.defaultPrevented) keepPress(event.nativeEvent);
};

/**
 * The top bar's sign that another page of the site is on its way: the small spinner in a place kept beside the wordmark,
 * so nothing moves when it shows, and one hidden "Loading…" a screen reader hears once. It also installs the one listener
 * that marks a pressed link, and ends the wait when the address the page shows changes.
 */
export function NavigationPendingSign({ catalog }: Readonly<{ catalog: MessageCatalog }>): JSX.Element {
  const pending = useNavigationPending();
  const pathname = usePathname();
  const search = useSearchParams();
  const address = `${pathname ?? ""}?${search?.toString() ?? ""}`;
  useEffect(() => watchLinkPresses(), []);
  useEffect(() => { endNavigationPending(); }, [address]);
  return (
    <span className="topWait" data-navigation-pending={pending ? "" : undefined}>
      {pending ? <Spinner /> : null}
      <span className="sr" role="status">{pending ? t(catalog, "v4.common.loading") : ""}</span>
    </span>
  );
}

export type SessionState = "CHECKING" | "IN" | "OUT";

/**
 * Whether a person is signed in, read once and again when a staff session ends or a sign-in changes it. `hint` is what the
 * server saw (the layout: a session cookie or none), so the first paint already draws the right bar; the read confirms it.
 * Without a hint the bar waits for the read and shows neither the account nor Log in, so neither flashes.
 */
export function useSessionState(hint?: "IN" | "OUT"): SessionState {
  const [state, setState] = useState<SessionState>(hint ?? "CHECKING");
  useEffect(() => {
    let active = true;
    const check = (): void => {
      const isOf = tabIsOfRead();
      void Promise.resolve()
        .then(() => contractClient.readSession())
        .then((read) => {
          if (active) setState("IN");
          // Whose page this is, for what the tab keeps: the bar is above every page, so no page reads the session for that.
          isOf(read);
        }, () => { if (active) setState("OUT"); });
    };
    check();
    const changed = (event: Event): void => {
      if (event instanceof CustomEvent && event.detail?.ended === true) setState("OUT");
      else check();
    };
    window.addEventListener("debateai:staff-session-ended", changed);
    window.addEventListener("debateai:session-changed", changed);
    return () => {
      active = false;
      window.removeEventListener("debateai:staff-session-ended", changed);
      window.removeEventListener("debateai:session-changed", changed);
    };
  }, []);
  return state;
}

/**
 * The first letter or digit of the account's pseudonym (or of its address), for the round account button. `read`: the
 * account's read has answered (or failed), so the button knows what it shows; until then it is drawn empty, so the
 * person mark is not shown first and then replaced by the letter.
 */
function useIdentity(signedIn: boolean): { initial: string | null; name: string | null; read: boolean } {
  const [identity, setIdentity] = useState<{ initial: string | null; name: string | null; read: boolean }>({ initial: null, name: null, read: false });
  useEffect(() => {
    if (!signedIn) return undefined;
    let active = true;
    const firstOf = (text: string): string | null =>
      Array.from(text).find((character) => /[\p{L}\p{N}]/u.test(character))?.toLocaleUpperCase() ?? null;
    void Promise.resolve()
      .then(() => contractClient.readAccountEmail())
      .then((account) => {
        if (active) setIdentity({ initial: firstOf(account.pseudonym ?? account.email.split("@", 1)[0] ?? ""), name: account.pseudonym ?? null, read: true });
      }, () => { if (active) setIdentity({ initial: null, name: null, read: true }); });
    return () => { active = false; };
  }, [signedIn]);
  return identity;
}

/** What marks a gate before the account can be used (no quota ring there), or a page that draws its own chrome (the bar steps back there). */
const NO_QUOTA = "[data-no-quota], [data-own-chrome]";
const pageShowsNoQuota = (): boolean => typeof document !== "undefined" && document.querySelector(NO_QUOTA) !== null;

/**
 * A gate that shows no quota ring (it marks itself `data-no-quota`: the age check, the legal acceptance) reads no usage at
 * all, and a page that draws its own chrome neither; every other page shows the ring while signed in. The page's markup is in the document
 * when the bar first renders in a browser (hydration, or a client render after the page's), so the first read is already
 * the right one; a later page (a client navigation) is watched for. The ring's held place is drawn the same either way,
 * so the server's markup and the first client render agree.
 */
function useNoQuota(): boolean {
  const [none, setNone] = useState(pageShowsNoQuota);
  useEffect(() => {
    const look = (): void => setNone(pageShowsNoQuota());
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.getElementById("main-content") ?? document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ["data-no-quota", "data-own-chrome"]
    });
    return () => observer.disconnect();
  }, []);
  return none;
}

type Place = "debates" | "questions" | "help" | "pricing" | "login" | "ask" | "";

export function placeOf(pathname: string | null, maps: string | null): Place {
  // Owner, 9 Dec 2026 (draft B): "Debates" is the library at the home page, its public debates and the person's own, and a
  // public debate's page is one of those.
  if (pathname === "/" || (pathname?.startsWith("/public/debate/") ?? false)) return "debates";
  if (pathname === "/debates") return maps === "all" ? "questions" : "ask";
  // A classic debate page is one of the person's questions (design 15-classic: "My questions" is marked there).
  if (pathname?.startsWith("/debate/")) return "questions";
  if (pathname === "/help" || pathname?.startsWith("/help/")) return "help";
  if (pathname === "/pricing") return "pricing";
  if (pathname === "/login") return "login";
  return "";
}

/** The account's round button and its menu (kit.accountMenu): Debates, My questions, Language, Light or dark, Settings, Report a
 *  problem, Log out. */
function AccountButton({ catalog, initial, name, read }: { catalog: MessageCatalog; initial: string | null; name: string | null; read: boolean }): JSX.Element {
  const slot = useRef<HTMLSpanElement>(null);
  const [languageOpen, setLanguageOpen] = useState(false);
  const closeLanguage = useCallback((returnFocus: boolean) => {
    setLanguageOpen(false);
    if (returnFocus) slot.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);
  return (
    <span className="topAccount" ref={slot}>
      <AccountMenu
        catalog={catalog}
        authenticated
        look={{
          // The button's name holds the pseudonym it stands for, after the generic words (the face shows only its letter).
          trigger: {
            className: "av",
            label: name === null ? t(catalog, "chrome.yourAccount") : `${t(catalog, "chrome.yourAccount")}: ${name}`,
            // An address whose name has no letter or digit (or one that cannot be read) shows a plain person mark, never a
            // guessed letter. Before the read answers the face is empty: one mark is drawn, once.
            content: !read ? <span aria-hidden="true" data-account-mark-held="" /> : initial === null ? <I.user /> : <span aria-hidden="true">{initial}</span>
          },
          logoutLabel: t(catalog, "chrome.logout"),
          items: (close) => (
            <>
              {/* who is logged in, as a small head with a tile of both colours (25-gates AccountMenuOpen) */}
              {name === null ? null : (
                <div className="menuWho"><Tile icon="user" kind="pair" size="sm" /><p className="sm b">{name}</p></div>
              )}
              {/* On a phone the bar has no room for the switch (Debates, My questions), so the menu holds both places. */}
              <a role="menuitem" href="/" onClick={() => close(false)}><I.rows />{t(catalog, "chrome.debates")}</a>
              <a role="menuitem" href={allMapsHref()} onClick={() => close(false)}><I.map />{t(catalog, "chrome.myQuestions")}</a>
              <button role="menuitem" type="button" aria-haspopup="dialog" data-menu="language"
                onClick={() => { close(false); window.setTimeout(() => setLanguageOpen(true), 0); }}>
                <I.globe />{t(catalog, "chrome.language")}
              </button>
              {/* Its name says what a press does, after the words it shows (WCAG 2.5.3: "Light or dark: switch to dark"). */}
              <button role="menuitem" type="button" data-menu="mode"
                aria-label={t(catalog, currentMode() === "chamber" ? "chrome.lightOrDarkToLight" : "chrome.lightOrDarkToDark")}
                onClick={(event) => { const source = event.currentTarget; close(); switchMode(source); }}>
                {currentMode() === "chamber" ? <I.sun /> : <I.moon />}{t(catalog, "chrome.lightOrDark")}
              </button>
              <a role="menuitem" href="/settings" onClick={() => close(false)}><I.gear />{t(catalog, "chrome.settings")}</a>
              <ReportProblemLink role="menuitem" onPress={() => close(false)}><I.mail />{t(catalog, "chrome.beta.report")}</ReportProblemLink>
            </>
          )
        }}
      />
      <LanguageSwitcher opener={{ open: languageOpen, onClose: closeLanguage, anchor: slot }} />
    </span>
  );
}

/**
 * The Ask button's words. While the page the button opens is on its way they are drawn clear: they keep their room and
 * stay the button's name, and the button's spinner stands over them (shell.css), so the button keeps its width and the
 * links before it in the bar do not move. Outside a link that waits (the signed-out bar's plain link) they never change.
 */
function AskWords({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { pending } = useLinkStatus();
  return <span className="topAskWords" data-waiting={pending ? "" : undefined}>{children}</span>;
}

export function TopBar({ sessionHint, pricing = false }: Readonly<{
  /** What the server saw of the session (the root layout reads the session cookie); absent: the bar waits for its read. */
  sessionHint?: "IN" | "OUT";
  /**
   * Whether billing is on (the root layout's plans read, as the one-line footer's): the signed-out bar's Pricing link is
   * drawn only then, since the pricing page is "not found" while billing is off (spec §2.2 rule 1).
   */
  pricing?: boolean;
}> = {}): JSX.Element {
  const { catalog } = useChromeI18n();
  const pathname = usePathname();
  const search = useSearchParams();
  const recoveryAcknowledgementPending = useRecoveryAcknowledgementPending();
  const session = useSessionState(sessionHint);
  const signedIn = session === "IN";
  const { initial, name, read: identityRead } = useIdentity(signedIn);
  const noQuota = useNoQuota();
  const place = placeOf(pathname, search?.get("maps") ?? null);
  // Log in brings the visitor back to this page as it is, its query too (the ask page's `/debates?topic=...`), when sign-in may
  // return there (lib/returnPath.ts keeps only an allowed way back, and the sign-in page checks it again); the fragment is
  // never passed on. The ask page's step-1 sign-in links carry the same address (lib/signInWayBack.ts).
  const query = search?.toString() ?? "";
  const wayBack = safeReturnPath(`${pathname ?? ""}${query === "" ? "" : `?${query}`}`);

  const link = (name: Place, href: string, text: string, icon?: JSX.Element, onClick?: LeaveGuard): JSX.Element => (
    <Link className={`topLink${place === name ? " on" : ""}`} href={href} aria-current={place === name ? "page" : undefined}
      onClick={onClick} title={icon === undefined ? undefined : text}>
      {/* The spinner of a pressed link takes no room, so the bar's other links stay where they are: in the switch it stands
          in the link's own mark, and after a link of words alone it is drawn past the words (shell.css). */}
      {icon === undefined ? <>{text}<PendingMark /></> : <><PendingMark idle={icon} /><span className="topSwitchWords">{text}</span></>}
    </Link>
  );
  // "Ask a question", and on a phone "Ask" (kit.top: Ask<span class="hideS"> a question</span>), as two whole phrases so
  // every language keeps its own word order.
  const askWords = (
    <AskWords><span className="hideS">{t(catalog, "chrome.startRound")}</span><span className="showS">{t(catalog, "chrome.askShort")}</span></AskWords>
  );
  const ask = place === "ask"
    ? <Link className="btn out sm" href="/debates" aria-current="page" onClick={guardLeave}>{askWords}<PendingMark /></Link>
    : signedIn
      ? <Link className="btn cta sm" href="/debates" onClick={guardLeave}>{askWords}<PendingMark /></Link>
      : <a className="btn cta sm" href={`/sign-up?next=${encodeURIComponent("/debates")}`}>{askWords}</a>;

  return (
    <header className="topbar" data-session={session.toLowerCase()}>
      <div className="topIn">
        <span className="topHome">
          <BrandMark href="/" homeNavigationAvailable={!recoveryAcknowledgementPending} onClick={guardLeave} />
          <NavigationPendingSign catalog={catalog} />
        </span>
        <nav className="topNav" aria-label={t(catalog, "chrome.navLabel")}>
          {session === "CHECKING" ? null : signedIn ? (
            <>
              <span className="hideS row g8 nowrap">
                {/* Owner, 9 Dec 2026 (draft B): the two lists a signed-in person has, side by side as one switch: Debates (the
                    library at the home page) and My questions. Leaving the ask page asks first, as the wordmark does. */}
                <span className="topSwitch">
                  {link("debates", "/", t(catalog, "chrome.debates"), <I.rows />, guardLeave)}
                  {link("questions", allMapsHref(), t(catalog, "chrome.myQuestions"), <I.map />)}
                </span>
                {link("help", "/help", t(catalog, "chrome.help"))}
              </span>
              <span className="topQuota"><V4QuotaPill catalog={catalog} wanted={!noQuota} hold /></span>
              {ask}
              <AccountButton catalog={catalog} initial={initial} name={name} read={identityRead} />
            </>
          ) : (
            <>
              <span className="hideS row g8 nowrap">
                {pricing ? link("pricing", "/pricing", t(catalog, "chrome.footer.pricing")) : null}
                {link("help", "/help", t(catalog, "chrome.help"))}
              </span>
              {/* Owner, 28 Nov 2026: the language and the theme are in this bar at every width, a phone's too (the footers
                  no longer hold them); on a phone they draw as their marks alone (shell.css .topPrefs). */}
              <span className="row g8 nowrap topPrefs">
                <LanguageSwitcher />
                <ModeToggle />
              </span>
              {/* On a phone "Log in" draws as a person mark (shell.css .topLogIn), so the bar keeps the language and the
                  theme; its words stay its name. */}
              <a className={`topLink topLogIn${place === "login" ? " on" : ""}`} href={`/login?next=${encodeURIComponent(wayBack)}`}
                data-passkey-first={place === "login" ? undefined : ""}
                aria-current={place === "login" ? "page" : undefined}>
                <span className="topLogInWords">{t(catalog, "chrome.logIn")}</span><I.user className="ic topLogInMark" />
              </a>
              {ask}
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
