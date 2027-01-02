"use client";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { clearPendingExport, readExportLinkOutcome, readPendingExport, rememberExportLinkOutcome, stashPendingExport } from "@/lib/dataExportPending";
import { exportLeaving, exportShown } from "@/lib/exportArrival";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { dropFragment, tellRouterFragmentIsGone } from "@/lib/spentFragment";
import { I, Says, type IconName } from "@/components/ui/kit";

type Download = { bytes: ArrayBuffer; filename: string };
type View = "checking" | "starting" | "noLink" | "incomplete" | "reopenFromEmail" | "invalid" | "wrongAccount" | "held" | "unavailable";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function startDownload(file: Download): void {
  const url = URL.createObjectURL(new Blob([file.bytes], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function ExportDownloadClient({ catalog, client = contractClient }: { catalog: MessageCatalog; client?: ContractClient }) {
  // The server's page is the one a bare visit ends on, so that visit has its card from the first paint. Anything else
  // (an emailed link, one kept for after sign-in, a link's remembered outcome) only the browser knows: the page's script
  // (exportArrivalCode) keeps this card out of sight then, and the view is chosen below before the browser paints.
  const [view, setView] = useState<View>("noLink");
  const [file, setFile] = useState<Download | null>(null);
  /** A new link opened over the card of the last one: that card stays, marked busy, until the new answer is here. */
  const [asking, setAsking] = useState(false);

  useLayoutEffect(() => {
    // The script has already kept the link and is on its way to sign-in: nothing here may start a second journey.
    if (exportLeaving()) return;
    let active = true;
    let requestId = 0;
    let stopTelling = () => {};
    const open = (fromHashChange: boolean) => {
      const fragment = window.location.hash.slice(1);
      if (fromHashChange && !fragment) return;
      const currentRequest = ++requestId;
      const show = (next: View, ready: Download | null = null) => { setAsking(false); setFile(ready); setView(next); };
      if (fragment) {
        // Out of the address and its history entry, and the router is told, or it would write the link's token back.
        dropFragment(window);
        stopTelling();
        stopTelling = tellRouterFragmentIsGone();
        if (TOKEN.test(fragment)) stashPendingExport(fragment);
      }
      const token = TOKEN.test(fragment) ? fragment : fragment ? null : readPendingExport();
      if (!token || !TOKEN.test(token)) {
        if (fragment || token) {
          clearPendingExport();
          rememberExportLinkOutcome("incomplete");
          show("incomplete");
        } else {
          const outcome = readExportLinkOutcome();
          show(outcome === "downloaded" ? "reopenFromEmail" : outcome ?? "noLink");
        }
        return;
      }
      if (fromHashChange) setAsking(true); else show("checking");
      // No session in this browser: the download could only be refused (401), which makes the browser forget the site
      // password just before the sign-in page loads. The link is kept in this tab, so sign-in comes back here with it.
      if (holdsNoSession()) {
        window.location.assign("/login?next=/export");
        return;
      }
      void client.downloadDataExport(token).then((download) => {
        if (!active || currentRequest !== requestId) return;
        const ready = { bytes: download.bytes, filename: download.filename };
        show("starting", ready);
        startDownload(ready);
        clearPendingExport();
        rememberExportLinkOutcome("downloaded");
      }, (failure: unknown) => {
        if (!active || currentRequest !== requestId) return;
        if (failure instanceof ContractHttpError && (failure.code === "SESSION_REQUIRED" || failure.serverCode === "COOKIE_SESSION_REQUIRED" || failure.serverCode === "SESSION_REQUIRED")) {
          window.location.assign("/login?next=/export");
          return;
        }
        if (failure instanceof ContractHttpError && failure.serverCode === "EXPORT_WRONG_ACCOUNT") {
          clearPendingExport(); rememberExportLinkOutcome("wrongAccount"); show("wrongAccount");
        } else if (failure instanceof ContractHttpError && failure.serverCode === "EXPORT_LINK_INVALID") {
          clearPendingExport(); rememberExportLinkOutcome("invalid"); show("invalid");
        } else if (failure instanceof ContractHttpError && failure.serverCode === "EXPORT_ACCOUNT_HELD") {
          show("held");
        } else {
          show("unavailable");
        }
      });
    };
    const onHashChange = () => open(true);
    window.addEventListener("hashchange", onHashChange);
    open(false);
    exportShown();
    return () => { active = false; stopTelling(); window.removeEventListener("hashchange", onHashChange); };
  }, [client]);

  // The redesign (build/app/screens/18-public-help.js, exp): one statement card (Says) under the page's label, its mark
  // saying what kind of message it is (blue: we tell; orange: you are asked to do something; red: something is wrong),
  // the sentence the page's title, at most one control. Only a download that is really starting has the turning ring.
  // While the link is checked nothing shows but the page's name, for a screen reader.
  const back = <a className="btn out" href="/settings">{t(catalog, "settings.export.download.backToSettings")}</a>;
  const card: { icon: IconName; kind: "tell" | "ask" | "bad"; title: string; text?: string; run?: boolean; acts?: ReactNode } | null =
    view === "starting" ? { icon: "download", kind: "tell", run: true, title: t(catalog, "settings.export.download.startingTitle"), text: t(catalog, "settings.export.download.startingText"),
      acts: file ? <button type="button" className="btn" onClick={() => startDownload(file)}><I.download />{t(catalog, "settings.export.download.button")}</button> : undefined }
    : view === "noLink" ? { icon: "mail", kind: "ask", title: t(catalog, "settings.export.download.noLink"), acts: back }
    : view === "invalid" ? { icon: "clock", kind: "tell", title: t(catalog, "settings.export.download.invalid"),
      acts: <form action="/settings" method="get"><button type="submit" className="btn" name="request-export" value="1">{t(catalog, "settings.export.requestAgain")}</button></form> }
    : view === "wrongAccount" ? { icon: "user", kind: "ask", title: t(catalog, "settings.export.download.wrongAccountTitle"), text: t(catalog, "settings.export.download.wrongAccountText") }
    : view === "incomplete" ? { icon: "link", kind: "bad", title: t(catalog, "settings.export.download.incompleteTitle"), text: t(catalog, "settings.export.download.incompleteText"), acts: back }
    : view === "reopenFromEmail" ? { icon: "mail", kind: "ask", title: t(catalog, "settings.export.download.reopenTitle"), text: t(catalog, "settings.export.download.reopenText"), acts: back }
    : view === "held" ? { icon: "lock", kind: "tell", title: t(catalog, "settings.export.held"), acts: back }
    : view === "unavailable" ? { icon: "warn", kind: "bad", title: t(catalog, "settings.export.download.unavailableTitle"), text: t(catalog, "settings.export.download.unavailableText"), acts: back }
    : null;
  return <div className="main narrow">
    {card === null
      ? <div className="pd-msg" aria-busy="true"><h1 className="sr">{t(catalog, "settings.export.download.title")}</h1></div>
      // Keyed by what it says: another card rises as a new one, the same one never rises twice.
      : <div className="pd-msg rise" data-export-view={view} key={view} aria-busy={asking || undefined}>
        <Says role="status" tag="h1" label={t(catalog, "settings.export.download.title")} icon={card.icon} kind={card.kind} run={card.run === true}
          title={card.title} text={card.text} acts={card.acts} />
      </div>}
  </div>;
}
