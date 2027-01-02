"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ContractHttpError } from "@debateai/contract";
import { createStaffApiClient, type StaffApiClient } from "../lib/staffApi.js";
import { dropFragment, tellRouterFragmentIsGone } from "../lib/spentFragment.js";
import { t, type MessageCatalog } from "../lib/i18n/translate.js";
import staffEnglish from "../messages/en/staff.json";
import { cx, Spot, type IconName, type TileKind } from "@/components/ui/kit";
import { Chk, firstSentence, Plain } from "./staff/StaffParts";
export function StaffInvitationPanel({ client, catalog = staffEnglish }: {
    client?: StaffApiClient;
    catalog?: MessageCatalog;
}) {
    const api = useMemo(() => client ?? createStaffApiClient(), [client]);
    const handle = useRef<string | null>(null), captured = useRef(false);
    /* Null until the link's token has been looked for: the server never sees it, so the first paint claims nothing. */
    const [stage, setStage] = useState<string | null>(null);
    const [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
    useLayoutEffect(() => {
        // First browser action: remove the bearer, including any query, before network/auth work.
        if (!captured.current) {
            const fragment = window.location.hash.slice(1);
            // The router's own part of the entry stays, without the bearer: an entry without it is one Back cannot draw.
            dropFragment(window);
            if (window.location.search !== "")
                window.history.replaceState(window.history.state, "", window.location.pathname);
            handle.current = /^[A-Za-z0-9_-]{43}$/u.test(fragment) ? fragment : null;
            captured.current = true;
        }
        let active = true;
        if (handle.current === null) {
            setStage("staff.reopen");
            return;
        }
        setStage("staff.loading");
        void api.enrollment().then((value) => {
            if (!active)
                return;
            const r = value.readiness;
            setReady(r.account_active && r.email_verified && r.totp_active && !r.security_hold && r.delegated_credential_requirement_met);
            setStage("staff.acceptHint");
        }, (failure: unknown) => {
            if (!active)
                return;
            handle.current = null;
            setStage(failure instanceof ContractHttpError && failure.status === 401 ? "staff.reopenSignedIn" : "staff.acceptFailed");
        });
        const clear = () => { handle.current = null; api.cancel(); setReady(false); setStage("staff.reopenSignedIn"); };
        window.addEventListener("debateai:staff-session-ended", clear);
        return () => { active = false; api.cancel(); window.removeEventListener("debateai:staff-session-ended", clear); };
    }, [api]);
    // The router read the address before the bearer was taken out of it: told the short one, it never writes the bearer back.
    useEffect(() => tellRouterFragmentIsGone(), []);
    async function accept(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!ready || busy || handle.current === null)
            return;
        const data = new FormData(event.currentTarget), invitation_handle = handle.current;
        if (data.get("confirmed") !== "on")
            return;
        setBusy(true);
        try {
            await api.accept({ invitation_handle, operation_id: crypto.randomUUID() });
            handle.current = null;
            setReady(false);
            setStage("staff.accepted");
        }
        catch (failure) {
            setStage(failure instanceof ContractHttpError && failure.status === 401 ? "staff.reopenSignedIn" : "staff.acceptFailed");
            handle.current = null;
            setReady(false);
        }
        finally {
            setBusy(false);
        }
    }
    /* The status line says one thing; where the design shows it in two parts (its first sentence as the line, the rest
       under it), the catalogue's sentence is cut there. Its mark tells the states apart before a word is read: orange,
       you are asked to accept; blue, what to do first; red, it was not accepted; ink, done. */
    const mark: Readonly<{ icon: IconName; kind: TileKind; parts: "text" | "title" | "split" }> =
        stage === "staff.acceptHint" ? { icon: "mail", kind: "ask", parts: "text" }
            : stage === "staff.reopen" ? { icon: "link", kind: "tell", parts: "title" }
                : stage === "staff.reopenSignedIn" ? { icon: "user", kind: "tell", parts: "split" }
                    : stage === "staff.acceptFailed" ? { icon: "warn", kind: "bad", parts: "split" }
                        : stage === "staff.accepted" ? { icon: "tick", kind: "done", parts: "split" }
                            : { icon: "mail", kind: "", parts: "text" };
    /* Until it is known what to say, the card has the shape of the question it is here to ask, with the parts that are not
       known yet not drawn: when the answer comes they appear in place, and nothing on the card moves. */
    const waiting = stage === null || stage === "staff.loading";
    const words = stage === null ? "" : t(catalog, stage);
    const [title, rest] = mark.parts === "split" ? firstSentence(words) : mark.parts === "title" ? [words, null] : [null, words];
    const teamLink = <Link className={stage === "staff.accepted" ? "btn" : "btn out"} href="/admin/team" prefetch={false}>{t(catalog, "staff.teamLink")}</Link>;
    return <section className="says panel lg lit crest">
    <Spot icon={mark.icon} kind={mark.kind}/>
    <div className="saysT">
      <h1 className="h-page">{t(catalog, "staff.invitation")}</h1>
      <div className={cx("sf-status", waiting && "sf-room")} data-room={waiting ? t(catalog, "staff.acceptHint") : undefined} data-room-none={waiting ? t(catalog, "staff.reopen") : undefined} role="status">{title !== null ? <p className="h-sec">{title}</p> : null}{title !== null && rest !== null ? " " : null}{rest !== null ? <p className="t2">{rest}</p> : null}</div>
      {ready || waiting ? <form className={cx("sf-contents", waiting && "sf-hold")} data-invitation-accept={waiting ? undefined : true} aria-hidden={waiting ? "true" : undefined} inert={waiting} onSubmit={accept}>
        <div className="sf-pick"><Chk name="confirmed" required aria-invalid="false" label={t(catalog, "staff.confirm")}/></div>
        <div className="saysA"><Plain type="submit" disabled={busy}>{t(catalog, "staff.accept")}</Plain>{teamLink}</div>
      </form> : <div className="saysA">{teamLink}</div>}
    </div>
  </section>;
}
