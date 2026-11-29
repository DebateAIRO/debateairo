import type { JSX, ReactNode } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * Method (build/landing/gen.js): the heading on the left, the four steps on the right, four cards on one thread that
 * runs from blue (what you give) to orange (what you get). The four steps are the ask page's own four steps.
 */
const ICON = (children: ReactNode): JSX.Element => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const STEPS: readonly Readonly<{ n: 1 | 2 | 3 | 4; icon: JSX.Element }>[] = [
  { n: 1, icon: ICON(<><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /><path d="M9.8 9.7a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.5" /><path d="M12 16.2h.01" /></>) },
  { n: 2, icon: ICON(<><circle cx="6" cy="5.5" r="2" /><circle cx="6" cy="18.5" r="2" /><circle cx="18" cy="12" r="2" /><path d="M6 7.5v9" /><path d="M6 12h10" /></>) },
  { n: 3, icon: ICON(<><rect x="3" y="9" width="6" height="6" rx="1.5" /><rect x="15" y="3" width="6" height="6" rx="1.5" /><rect x="15" y="15" width="6" height="6" rx="1.5" /><path d="M9 12h3M12 6v12M12 6h3M12 18h3" /></>) },
  { n: 4, icon: ICON(<><path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v5h5" /><path d="M9 13h6" /><path d="M9 17h4" /></>) }
];

export function LandingMethod({ catalog }: { catalog: MessageCatalog }): JSX.Element {
  return (
    <section className="sec method" id="method" data-landing-section="method" aria-labelledby="method-title">
      <div className="inr mGrid">
        <header className="mHead" data-rv="1">
          <h2 id="method-title">{t(catalog, "home.methodTitle")}</h2>
          <p className="secLede">{t(catalog, "home.methodLede")}</p>
        </header>
        <ol className="mSteps" data-rv="1">
          {STEPS.map(({ n, icon }) => (
            <li key={n} className="mStep">
              <span className="mIco" aria-hidden="true">{icon}</span>
              <h3 className="mT">{t(catalog, `home.method${n}Title`)}</h3>
              <p className="mB">{t(catalog, `home.method${n}Body`)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
