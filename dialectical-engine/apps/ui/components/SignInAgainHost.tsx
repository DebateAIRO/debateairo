"use client";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { usePathname } from "next/navigation";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { OTHER_ACCOUNT_ATTRIBUTE } from "@/lib/otherAccountSign";
import { onConversationReset, scheduleRecheck } from "@/components/support/sessionChange";
import { contractClient } from "@/lib/contractClient";
import {
  hostSignInAgain, onSignInAgain, readSignInAgain, signInAgainCannotShow, signInAgainPageOpened, type SignInAgainClient, type SignInAgainView
} from "@/lib/signInAgain";

type DialogPart = ComponentType<Readonly<{ view: SignInAgainView; catalog: MessageCatalog }>>;
const onSignInChange = (listener: () => void): (() => void) =>
  onConversationReset((reason) => { if (reason === "session-change") listener(); });
const fetchDialog = (): Promise<DialogPart> => import("./SignInAgainDialog").then((made) => made.SignInAgainDialog);

/**
 * On every page, once: draws the one dialog that asks for a sign-in that has ended (lib/signInAgain.ts), and says which page is open, so an
 * asking never outlives its page. The dialog's own script is fetched only when a request asks; if it cannot be fetched the request fails as
 * it would have without it. While another account is signed in the page's body carries a sign, and nothing of the page is drawn
 * (app/design/shell.css).
 */
export function SignInAgainHost({ catalog, client = contractClient, load = fetchDialog }: Readonly<{
  catalog: MessageCatalog; client?: SignInAgainClient; load?: () => Promise<DialogPart>;
}>) {
  const pathname = usePathname();
  const view = useSyncExternalStore(onSignInAgain, readSignInAgain, () => null);
  const [Dialog, setDialog] = useState<DialogPart | null>(null);
  useEffect(() => hostSignInAgain({ client, onSignInChange, later: scheduleRecheck }), [client]);
  useEffect(() => { signInAgainPageOpened(); }, [pathname, client]);
  const asks = view !== null;
  useEffect(() => {
    if (!asks || Dialog !== null) return undefined;
    let here = true;
    void load().then((made) => { if (here) setDialog(() => made); }, () => { if (here) signInAgainCannotShow(); });
    return () => { here = false; };
  }, [asks, Dialog, load]);
  const another = view?.step === "OTHER_ACCOUNT";
  // Before the browser paints, so the page is never seen beside the dialog that says it is someone else's.
  useLayoutEffect(() => {
    if (!another) return undefined;
    document.body.setAttribute(OTHER_ACCOUNT_ATTRIBUTE, "");
    return () => { document.body.removeAttribute(OTHER_ACCOUNT_ATTRIBUTE); };
  }, [another]);
  return view !== null && Dialog !== null ? <Dialog view={view} catalog={catalog} /> : null;
}
