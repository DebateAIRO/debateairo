"use client";

import * as React from "react";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { CrisisHelpNumbers } from "@/components/CrisisHelp";
import { Tile, type IconName, type TileKind } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

type NoticeProps = Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint: string | null;
}>;

const CrisisCountryHintContext = React.createContext<string | null>(null);

export function CrisisCountryHintProvider({ countryHint, children }: Readonly<{
  countryHint: string | null;
  children: React.ReactNode;
}>) {
  return <CrisisCountryHintContext.Provider value={countryHint}>{children}</CrisisCountryHintContext.Provider>;
}

export function useCrisisCountryHint(): string | null {
  return React.useContext(CrisisCountryHintContext);
}

const REASONS = [
  ["reach", "user", "tell"], ["facts", "search", "tell"], ["automatic", "gear", "tell"], ["ground", "doc", "tell"], ["complain", "mail", "ask"]
] as const satisfies readonly (readonly [string, IconName, TileKind])[];
const EMAIL = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/u;

/** The address in a reason (the complaint's) is a link that writes to it; the rest stays the sentence. */
function withMailLink(text: string): React.ReactNode {
  const parts = text.split(EMAIL);
  if (parts.length === 1) return text;
  return parts.map((part, index) => index % 2 === 1
    ? <a key={index} className="link" href={`mailto:${part}`}>{part}</a>
    : <React.Fragment key={index}>{part}</React.Fragment>);
}

/*
 * The redesign (build/app/screens/18-public-help.js, CheckRemovalNotice): of the crisis dialog's family, with no threads on
 * it and one calm blue light (cn-calm). The head is the bin on the blue tint (we tell), the title and what happened; then
 * the help numbers as the crisis dialog draws them; then what it states as fact cards, blue where we tell and orange where
 * the person may act (the complaint, its address a link); then Close.
 */
export function CheckRemovalNotice({ catalog, locale, countryHint, onClose }: NoticeProps & { onClose?: () => void }) {
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const titleRef = React.useRef<HTMLElement | null>(null);
  const close = onClose ?? (() => window.location.assign("/?tab=yours"));
  useHideOutside(dialogRef);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: titleRef, onClose: close });
  return <div className="scrim cn-scrim">
    <div className="dlg cn-dlg cn-calm" role="dialog" aria-modal="true"
      aria-labelledby="removal-notice-title" aria-describedby="removal-notice-what"
      data-dialog="removal-notice" ref={(node) => { dialogRef.current = node; }}>
      <div className="cn-head">
        <Tile icon="trash" kind="tell" size="lg" />
        <div className="stack g8">
          <h2 id="removal-notice-title" className="h-sec" tabIndex={-1}
            ref={(node) => { titleRef.current = node; }}>{t(catalog, "home.removal.title")}</h2>
          <p id="removal-notice-what" className="t2">{t(catalog, "home.removal.what")}</p>
        </div>
      </div>
      <CrisisHelpNumbers catalog={catalog} locale={locale} countryHint={countryHint} />
      <ul className="facts" data-part="removal-reasons">
        {REASONS.map(([reason, icon, kind]) => (
          <li className="fact" key={reason} data-reason={reason}>
            <Tile icon={icon} kind={kind} size="sm" />
            <div><p>{withMailLink(t(catalog, `home.removal.${reason}`))}</p></div>
          </li>
        ))}
      </ul>
      <div className="row g8">
        <button type="button" className="btn" data-part="removal-close" onClick={close}>{t(catalog, "home.removal.close")}</button>
      </div>
    </div>
  </div>;
}

/**
 * S01-R39: the home page (either tab, signed in) and a deleted debate's address take the account's notice from the browser. A signed-in POST
 * needs the page's CSRF pair and origin, which only the browser's client sends; a server render's take was refused, so
 * the notice never showed there. One take per mount (the ref outlives React's dev double effect); the notice shows only
 * when this take found it. `closeTo` leaves for that address on Close; without it, Close hides the notice.
 */
export function RemovalNoticeTake({ closeTo, ...props }: NoticeProps & { closeTo?: string }) {
  const taking = React.useRef<Promise<boolean> | null>(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    taking.current ??= (async () => (await contractClient.takeRemovalNotice()).notice)().catch(() => false);
    void taking.current.then((notice) => { if (live && notice) setOpen(true); });
    return () => { live = false; };
  }, []);
  if (!open) return null;
  return <CheckRemovalNotice {...props}
    onClose={closeTo === undefined ? () => setOpen(false) : () => window.location.assign(closeTo)} />;
}
