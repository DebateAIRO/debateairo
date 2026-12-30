"use client";
import { useEffect, useState } from "react";
import type { ContractClient, ModerationStatement } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { AuthGate } from "@/components/AuthGate";
import { SettingsNav, SettingsPage, type SettingsNavLabels } from "@/components/settings/SettingsFrame";
import { Facts, I, Note, Says, Tile, type FactItem, type IconName } from "@/components/ui/kit";
import { formatDateAndTime, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { LocaleCode } from "@/lib/i18n/locales";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import publicEnglish from "@/messages/en/public.json";
import newDebateEnglish from "@/messages/en/newDebate.json";
import settingsEnglish from "@/messages/en/settings.json";
import chromeEnglish from "@/messages/en/chrome.json";

/*
 * 0157 (DSA Art 17; the owner's D1 of 6 November 2026): the person's statements of reasons, in full. The mail gives what was done, the source, the
 * automated means, the ground and the routes as fixed lines and links here; only this signed-in page shows the facts staff typed, the words the
 * automatic check found and the places corrected. The page reads the public catalogue, which every UI locale has.
 *
 * The design (build/app/screens/40-settings.js Notices, NoticesEmpty): the account pages' frame with the list at the side,
 * and each statement a surface that unfolds, a blue tile on its head saying what was done. Its heading and date are the
 * row a person presses; the statement of reasons opens under it. Each keeps its statement id, because the emails link to
 * it (/settings/notices#<id>): that one opens and comes into view; otherwise the newest is open.
 */
/** The side list's English words, for a render with none served (built when asked, never at module level). */
function englishNav(): SettingsNavLabels {
  return Object.freeze({
    label: chromeEnglish["chrome.settings"], settings: chromeEnglish["chrome.settings"], security: settingsEnglish["settings.security.title"],
    card: settingsEnglish["settings.nav.card"], notices: settingsEnglish["settings.notices.title"]
  });
}

export function ModerationNoticesPageClient({ catalog = publicEnglish, newDebateCatalog = newDebateEnglish, locale = "en", nav = englishNav(), card = false }: Readonly<{
  catalog?: MessageCatalog; newDebateCatalog?: MessageCatalog; locale?: LocaleCode;
  /** The words of the list at the side, read on the server (lib/settingsNav.ts). */
  nav?: SettingsNavLabels;
  /** Whether the list offers "Update your card" (a live paid plan whose card can change). */
  card?: boolean;
}>) {
  return (
    <AuthGate catalog={newDebateCatalog} legalGate={false}>
      {() => (
        <SettingsPage title={t(catalog, "public.moderation.title")} lead={t(catalog, "public.moderation.intro")}
          nav={<SettingsNav page="notices" labels={nav} card={card} />} pages={{ page: "notices", labels: nav, card }}>
          <ModerationNotices catalog={catalog} locale={locale} />
        </SettingsPage>
      )}
    </AuthGate>
  );
}

/**
 * The list's outline while the statements are read: two grey, still surfaces where a statement's head and date will be,
 * and one "Loading…" a screen reader hears.
 */
function NoticesOutline() {
  const { catalog } = useChromeI18n();
  return (
    <div data-notices-outline="">
      <p className="sr" role="status">{t(catalog, "v4.common.loading")}</p>
      <div className="stack g12" aria-hidden="true">
        {["70%", "55%"].map((width) => (
          <div className="tray row g12 nowrap" key={width}>
            <div className="sk" style={{ height: 32, width: 32, flex: "none" }} />
            <div className="stack g8 grow">
              <div className="sk" style={{ height: 18, width }} />
              <div className="sk" style={{ height: 12, width: 120 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The statement an email link names (`#<statement id>`), when this page holds it. */
function linkedStatement(statements: readonly ModerationStatement[]): string | null {
  if (typeof window === "undefined") return null;
  const id = decodeURIComponent(window.location.hash.slice(1));
  return statements.some((statement) => statement.statement_id === id) ? id : null;
}

export function ModerationNotices({ catalog, locale, client = contractClient }: Readonly<{ catalog: MessageCatalog; locale: LocaleCode; client?: Pick<ContractClient, "readModerationStatements"> }>) {
  const [statements, setStatements] = useState<readonly ModerationStatement[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => client.readModerationStatements()).then(
      (read) => {
        if (!live) return;
        setStatements(read.statements);
        const linked = linkedStatement(read.statements);
        const first = read.statements[0]?.statement_id;
        setOpen(new Set(linked !== null ? [linked] : first !== undefined ? [first] : []));
      },
      () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client]);
  // An email link opens its statement and brings it into view, also when the page is already open (hashchange).
  useEffect(() => {
    if (statements === null) return undefined;
    const reveal = (): void => {
      const linked = linkedStatement(statements);
      if (linked === null) return;
      setOpen((current) => new Set([...current, linked]));
      document.getElementById(linked)?.scrollIntoView?.({ block: "start" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [statements]);
  if (failed) {
    return (
      <div className="note bad" role="alert"><I.warn /><div><p className="t2">{t(catalog, "public.moderation.unavailable")}</p></div></div>
    );
  }
  if (statements === null) return <NoticesOutline />;
  if (statements.length === 0) {
    return <Says icon="doc" kind="tell" title={t(catalog, "public.moderation.empty")} h="h-sec" tag="p" cls="st-one" role="status" />;
  }
  return (
    <ul className="st-nts rise">
      {statements.map((statement) => (
        <Statement key={statement.statement_id} statement={statement} catalog={catalog} locale={locale}
          open={open.has(statement.statement_id)}
          onToggle={() => setOpen((current) => {
            const next = new Set(current);
            if (next.has(statement.statement_id)) next.delete(statement.statement_id); else next.add(statement.statement_id);
            return next;
          })} />
      ))}
    </ul>
  );
}

/**
 * 0176 (what was left of M3, owner, 11 Nov 2026): the kinds told because their content left the page with someone else's. The rule they show is the other
 * content's, so its intro says so. A BACK notice restricts nothing: what happened and the link only, no source, rule or routes.
 */
const OTHER_CONTENT: ReadonlySet<ModerationStatement["kind"]> = new Set<ModerationStatement["kind"]>(["CONTRIBUTION_AFFECTED", "REPORT_AFFECTED", "CONTRIBUTION_DECIDED", "REPORT_DECIDED",
  "CONTRIBUTION_KEPT_OFF", "REPORT_KEPT_OFF"]);
const BACK: ReadonlySet<ModerationStatement["kind"]> = new Set<ModerationStatement["kind"]>(["CONTRIBUTION_BACK", "REPORT_BACK"]);

/** The tile on a statement's head says what was done (blue: we are telling you): taken off or back on a page, removed, corrected. */
function kindIcon(kind: ModerationStatement["kind"]): IconName {
  if (kind === "CONTRIBUTION_REMOVED" || kind === "REPORT_REMOVED") return "trash";
  if (kind === "CORRECTED") return "pencil";
  return "eye";
}

function Statement({ statement, catalog, locale, open, onToggle }: Readonly<{
  statement: ModerationStatement; catalog: MessageCatalog; locale: LocaleCode; open: boolean; onToggle: () => void;
}>) {
  const { ground } = statement;
  const id = statement.statement_id;
  const back = BACK.has(statement.kind);
  // A staff hide relies on the hold alone; what the review is about is said apart, as not yet decided. The automatic hide relied on the rule it found (D2).
  const relied = ground.automated_decision ? [...new Set([...ground.grounds, ...ground.suspected])] : ground.grounds;
  const suspected = ground.automated_decision ? [] : ground.suspected.filter((code) => !ground.grounds.includes(code));
  // How it started and who decided: short facts, each on its tile.
  const facts: FactItem[] = [
    ...ground.sources.map((source): FactItem => ({ key: source, icon: "chat", text: t(catalog, `public.moderation.source.${source}`) })),
    { key: "automation", icon: "gear", text: t(catalog, ground.automated_decision ? "public.moderation.automatedDecision"
      : ground.automated_detection ? "public.moderation.automatedDetection" : "public.moderation.noAutomation") }
  ];
  return (
    <li className="panel st-nt" id={id} data-statement-kind={statement.kind}>
      <div className={open ? "fold open" : "fold"}>
        {/* A real heading holds the button that unfolds the statement (the design draws the heading inside the row). */}
        <h2 className="st-ntHd">
          <button type="button" className="foldH" aria-expanded={open} aria-controls={`${id}-body`} onClick={onToggle}>
            <span>
              <span className="st-ntH">
                <Tile icon={kindIcon(statement.kind)} kind="tell" />
                <span className="stack g4">
                  <span className="h-sec" id={`${id}-title`}>{t(catalog, `public.moderation.kind.${statement.kind}`)}</span>
                  <span className="sm mut">{t(catalog, "public.moderation.on", { date: formatDateAndTime(locale, statement.happened_at) })}</span>
                </span>
              </span>
            </span>
            <I.chev />
          </button>
        </h2>
        <div className="foldB" id={`${id}-body`}>
          <div>
            <div className="st-ntBody">
              <p>{t(catalog, `public.moderation.what.${statement.kind}`)}</p>
              <div className="fact">
                <Tile icon="link" kind="tell" size="sm" />
                <div className="stack g4">
                  <a className="link st-lb" href={`/public/debate/${encodeURIComponent(statement.public_ref)}`}>{t(catalog, "public.moderation.openDebate")}</a>
                  <p>{t(catalog, statement.hidden_now ? "public.moderation.nowHidden" : "public.moderation.nowPublic")}</p>
                </div>
              </div>
              {back ? null : <>
                <Facts items={facts} cols="two" />
                {!ground.recorded ? <p>{t(catalog, "public.moderation.groundNone")}</p> : (
                  <div className="stack g8">
                    <p className="b">{t(catalog, OTHER_CONTENT.has(statement.kind) ? "public.moderation.groundIntroOther" : "public.moderation.groundIntro")}</p>
                    <ul className="st-list">{relied.map((code) => <li key={code}>{t(catalog, `public.moderation.ground.${code}`)}</li>)}</ul>
                    {/* 0172 (M7; DSA Art 17(3)(d)): the law an ILLEGAL ground relies on, in staff's own words; on this page and in the export, never in a mail. */}
                    {ground.law !== null ? <p data-statement-law dir="auto">{t(catalog, "public.moderation.law", { law: ground.law })}</p> : null}
                  </div>
                )}
                {suspected.length > 0 ? (
                  <div className="stack g8">
                    <p className="b">{t(catalog, "public.moderation.suspectedIntro")}</p>
                    <ul className="st-list">{suspected.map((code) => <li key={code}>{t(catalog, `public.moderation.ground.${code}`)}</li>)}</ul>
                  </div>
                ) : null}
                {statement.facts_deleted ? <p>{t(catalog, "public.moderation.factsDeleted")}</p> : statement.facts.length > 0 ? (
                  <div className="stack g8">
                    <p className="b">{t(catalog, "public.moderation.factsIntro")}</p>
                    {statement.facts.map((fact, index) => <p key={index} dir="auto">{fact}</p>)}
                  </div>
                ) : null}
                {statement.quote !== null ? (
                  <div className="stack g8">
                    <p className="b">{t(catalog, "public.moderation.quoteIntro")}</p>
                    {/* EU AI Act Art. 50(2): the AI check's copy of the published (AI-written) page; the API marks it too (ai-generated.ts). */}
                    <blockquote dir="auto" className="say plain st-quote" data-ai-generated="true">{statement.quote}</blockquote>
                  </div>
                ) : null}
                {statement.places.length > 0 ? (
                  <div className="stack g8">
                    <p className="b">{t(catalog, "public.moderation.placesIntro")}</p>
                    <ul className="st-list">{statement.places.map((place) => <li key={`${place.piece_kind}${place.pointer}`}>{t(catalog, `public.moderation.place.${place.piece_kind}`, { pointer: place.pointer })}</li>)}</ul>
                  </div>
                ) : null}
                <Note kind="ask" icon="help">{t(catalog, "public.moderation.routes")}</Note>
              </>}
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}
