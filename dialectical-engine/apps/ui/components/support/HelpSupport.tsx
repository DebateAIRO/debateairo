"use client";

import type { ReactNode, ReactElement } from "react";
import { CrisisHelpNumbers } from "../CrisisSupport.js";
import { Says } from "../ui/kit";
import { useChromeI18n } from "../../lib/i18n/I18nProvider";
import { t } from "../../lib/i18n/translate";
import { useSupportOffered } from "./availability.js";

/*
 * /help in the redesign (build/app/screens/18-public-help.js): the chat in the 1120 column (Help); where the service is
 * not offered, one statement card with the globe on the blue tint (HelpNotOffered, the narrow column); where help could
 * not be loaded, the page's title, the red card that says so (an alert), and the help numbers under it (HelpCouldNotLoad,
 * the slim column). Each column is its own element (a key each), so a change of state takes the old one away whole and
 * the focus guard parks on the help page's own part (CHR2-7).
 */
export function HelpSupport({ chat }: Readonly<{ chat: ReactNode }>): ReactElement | null {
  const { catalog, locale } = useChromeI18n();
  const offered = useSupportOffered();
  if (offered === "unknown") return null;
  if (offered === "offered") return <div className="main" key="chat">{chat}</div>;
  if (offered === "not-offered") {
    return <div className="main narrow" key="not-offered">
      <div className="pd-msg" data-help-not-offered="">
        <Says role="status" tag="h1" icon="globe" kind="tell" title={t(catalog, "support.countryUnavailable")} />
      </div>
    </div>;
  }
  return <div className="main slim" key="unavailable">
    <div className="pageHead"><h1 className="h-page">{t(catalog, "chrome.help")}</h1></div>
    <div className="stack g24">
      <Says role="alert" icon="warn" kind="bad" h="h-sec" data-help-unavailable=""
        title={t(catalog, "support.helpUnavailableTitle")} text={t(catalog, "support.helpUnavailableText")} />
      <div className="stack g12 cn-nums" data-support-help-numbers="">
        <CrisisHelpNumbers catalog={catalog} locale={locale} countryHint={null} />
      </div>
    </div>
  </div>;
}
