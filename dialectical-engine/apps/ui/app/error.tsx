"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { useWaitNudge } from "@/lib/useWaitNudge";
import { Says } from "@/components/ui/kit";

/* The app's page for an unexpected error while a page is shown, in the reader's language: the root layout around it
   still stands, so its chrome catalogue is read from the layout's provider. Next's built-in page printed English for
   every reader. What went wrong is never shown (it can carry server detail); the reader gets one plain line, a button
   that asks the server for the page again and then draws it (reset alone would only redraw the failed result), and the
   way home. */
export default function PageError({ reset }: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  const { catalog } = useChromeI18n();
  const router = useRouter();
  const [waiting, startTransition] = useTransition();
  useWaitNudge(waiting);
  // The design's error page (25-gates ErrorPage): the statement card with a red mark, the sentence, Try again and Home.
  return (
    <div className="main narrow">
      <div className="rise gt-msg">
        <Says icon="warn" kind="bad" tag="h1" title={t(catalog, "chrome.error.title")}
          text={<span role="alert">{t(catalog, "chrome.error.body")}</span>}
          acts={<>
            <button type="button" className="btn" onClick={() => startTransition(() => { router.refresh(); reset(); })}>{t(catalog, "chrome.error.retry")}</button>
            <Link className="btn quiet" href="/">{t(catalog, "chrome.footer.home")}</Link>
          </>} />
      </div>
    </div>
  );
}
