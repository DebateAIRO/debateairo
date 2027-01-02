"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import { ContractHttpError, StaffInviteFindRequestSchema, StaffInviteRequestSchema, type StaffActionIntent, type StaffAuditPage, type StaffElevationResponse, type StaffTeamPage } from "@debateai/contract";
import { createStaffApiClient, type StaffApiClient } from "../lib/staffApi.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import staffEnglish from "../messages/en/staff.json";
import { OwnerPossessionPanel, type OwnerPossessionRecord } from "./OwnerPossessionPanel.js";
import { focusIsLost } from "../lib/focusGuard.js";
import { cx, I, Note, Tile, type IconName } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { Btn, Chk, Done, Failed, Field, Hd, None, Outcome, Plain, Tag, Tray, tm, withSlot } from "./staff/StaffParts";
import { FIRST_READS_LIMIT_MS, type CountRead } from "./staff/staffReads";
import { TeamNav, TeamNavLink, TeamTab, TeamTabsScope, useTeamTabs } from "./staff/TeamNav";
import { ToolsUnlockLine } from "./staff/ToolsUnlockLine";
import type { ToolsUnlockClient } from "../lib/toolsUnlockApi.js";
type Member = StaffTeamPage["members"][number];
type MutationKind = "invite" | "grant" | "disable" | "compromise";
const delegatedCapabilities = ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE", "PUBLICATION_REVIEW", "THREAT_REPORT"] as const;
function failureKey(failure: unknown): string {
    if (failure instanceof Error && failure.message.startsWith("STAFF_WEBAUTHN_"))
        return "staff.webauthn";
    if (failure instanceof ContractHttpError && failure.status === 503 && failure.serverCode === "STAFF_ALERT_UNAVAILABLE")
        return "staff.locked";
    if (failure instanceof ContractHttpError && failure.status === 503)
        return "staff.unavailable";
    if (failure instanceof ContractHttpError && failure.status === 401)
        return "staff.signIn";
    if (failure instanceof ContractHttpError && failure.serverCode === "STAFF_INVITE_ACCOUNT_UNKNOWN")
        return "staff.targetUnknown";
    return "staff.failed";
}
/** What the invite form's one field was refused for: the field is then marked as wrong. */
const TARGET_REFUSALS: ReadonlySet<string> = new Set(["staff.targetInvalid", "staff.targetUnknown"]);
/**
 * The audit row of an ask for the team tools' hour made by a key touch (migration 0245): 0085's change event, with the site's own
 * reference, reason SECURITY_RESPONSE, and the member who touched the key as both actor and subject. The site refuses that
 * reference in any reason a person types, and the label asks for all of it, so no typed ticket reads as such a row.
 */
const TOOLS_UNLOCK_REFERENCE = "team-tools-unlock";
function auditEventLabel(catalog: MessageCatalog, event: StaffAuditPage["events"][number]): string {
    if (event.event === "GRANTS_CHANGED" && "reason" in event && event.reason?.ticket_ref === TOOLS_UNLOCK_REFERENCE
        && event.reason.code === "SECURITY_RESPONSE" && event.actor_staff_id !== null && event.actor_staff_id === event.subject_staff_id)
        return t(catalog, "staff.event.TEAM_TOOLS_UNLOCK_ASKED");
    return t(catalog, `staff.event.${event.event}`);
}
function capabilityLabel(catalog: MessageCatalog, capability: string) {
    return t(catalog, `staff.permission.${capability}`);
}
function memberDisplayName(member: Member, currentStaffId: string | undefined, catalog: MessageCatalog) {
    if (member.staff_id === currentStaffId) return t(catalog, "staff.yourAccount");
    const generated = /^staff[-_](?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu.test(member.pseudonym);
    // A generated pseudonym is shown by a stable tag from the staff ID, never by its place on the page:
    // the place changes with paging, and a disable or compromise form must name the same member every time.
    return generated ? t(catalog, "staff.memberTag", { tag: member.staff_id.replaceAll("-", "").slice(-6) }) : member.pseudonym;
}
const MUTATION_ICON: Readonly<Record<MutationKind, IconName>> = { invite: "users", grant: "pencil", disable: "trash", compromise: "lock" };
/**
 * A change form that opens in place, under the button that asked: its head (bare inside the emergency card, which has its
 * own), what it is about, the ticket, the confirmation tick, the submit (red where it removes or disables) and Cancel.
 */
function MutationForm({ kind, member, selectedName, busy, catalog, onSubmit, onCancel, head = "sm", targetRefused = false }: {
    kind: MutationKind;
    member?: Member;
    selectedName?: string;
    busy: boolean;
    catalog: MessageCatalog;
    onSubmit: (kind: MutationKind, data: FormData, member?: Member) => Promise<void>;
    onCancel: () => void;
    head?: "sm" | "md" | "none";
    /** The value typed in the target field was refused; the reason stands by the form. */
    targetRefused?: boolean;
}) {
    const label = kind === "grant" ? "staff.grant" : kind === "disable" ? "staff.disable" : kind === "compromise" ? "staff.compromise" : "staff.invite";
    const prefix = `staff-${kind}-${member?.staff_id ?? "target"}`;
    const danger = kind === "disable" || kind === "compromise";
    const title = <div className="stack g4"><h3 className="sf-h" id={`${prefix}-title`}>{t(catalog, `staff.action.${kind}`)}</h3><p className="sm t2">{t(catalog, `staff.help.${kind}`)}</p></div>;
    return <form data-staff-mutation={kind} onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); void onSubmit(kind, data, member); }}>
      <fieldset className="sf-fs sf-form" disabled={busy} aria-labelledby={head === "none" ? undefined : `${prefix}-title`} aria-label={head === "none" ? t(catalog, `staff.action.${kind}`) : undefined}>
        {head === "none" ? null : <Hd icon={MUTATION_ICON[kind]} kind={danger ? "bad" : ""} lead={head === "md"}>{title}</Hd>}
        {member !== undefined ? <p className="say plain sf-target">{withSlot(catalog, "staff.selectedMember", "name", <span className="b">{selectedName ?? member.pseudonym}</span>)}</p> : <>
          {/* An invitation takes an address or an account ID, so its field is as long as an address, offers no other person's address
             kept by the browser, and never capitalises or corrects what is typed. */}
          <Field id={`${prefix}-target`} name="target_id" required aria-invalid={targetRefused} aria-describedby={`${prefix}-target-help`} helpId={`${prefix}-target-help`}
            {...(kind === "invite" ? { maxLength: 320, autoComplete: "off", autoCapitalize: "none", spellCheck: false } : { maxLength: 36 })}
            label={t(catalog, kind === "invite" ? "staff.target" : "staff.targetStaff")} help={t(catalog, kind === "invite" ? "staff.targetHint" : "staff.targetStaffHint")}/>
          {kind !== "invite" ? <Field id={`${prefix}-revision`} name="expected_revision" type="number" min="0" max={Number.MAX_SAFE_INTEGER} required aria-invalid="false" style={{ maxWidth: 220 }} label={t(catalog, "staff.inviteRevision")}/> : null}
        </>}
        {kind === "invite" || kind === "grant" ? <div className="sf-checks" role="group" aria-label={t(catalog, "staff.permissions")}>
          {delegatedCapabilities.map((capability) => <Chk key={capability} name="capabilities" value={capability} defaultChecked={member?.capabilities.includes(capability) ?? false} label={capabilityLabel(catalog, capability)}/>)}
        </div> : null}
        <Field id={`${prefix}-ticket`} name="ticket_ref" maxLength={128} label={t(catalog, "staff.ticket")}/>
        <Chk name="confirmed" required aria-invalid="false" label={t(catalog, "staff.confirm")}/>
        <div className="row g8"><Plain type="submit" cls={danger ? "danger" : ""}>{t(catalog, label)}</Plain><Btn cls="out" onClick={onCancel}>{t(catalog, "staff.cancel")}</Btn></div>
      </fieldset>
    </form>;
}
/** What happened, said where it happened (or at the top when that place is gone): done, or what went wrong. */
function StatusNote({ statusKey, catalog }: { statusKey: string; catalog: MessageCatalog }): JSX.Element {
    if (statusKey === "staff.complete") return <Done title={t(catalog, statusKey)}/>;
    return statusKey === "staff.denied" || statusKey === "staff.signIn" ? <Note kind="tell" title={t(catalog, statusKey)}/> : <Note kind="bad" title={t(catalog, statusKey)}/>;
}
export function StaffAccessPanel({ client, catalog = staffEnglish, locale = "en", toolsUnlock = false, toolsUnlockClient, children }: {
    client?: StaffApiClient;
    catalog?: MessageCatalog;
    locale?: LocaleCode;
    /** The team tools' lock under the key's panel (migration 0245): the Team page shows it; where the server cannot start the
     * hour itself it shows nothing. A client given here (tests) shows it too. */
    toolsUnlock?: boolean;
    toolsUnlockClient?: ToolsUnlockClient;
    /** The page's other groups (the team's limit, quotas, buyers, recovery requests, public debates): they follow this panel's own in the page's column. */
    children?: ReactNode;
}) {
    const baseApi = useMemo(() => client ?? createStaffApiClient(), [client]);
    const generation = useRef(0);
    const [enrollment, setEnrollment] = useState<Awaited<ReturnType<StaffApiClient["enrollment"]>> | null>(null);
    const selectedVersion = enrollment !== null && "funding_policy_version" in enrollment ? enrollment.funding_policy_version : undefined;
    const api = useMemo(() => baseApi.withFundingPolicyVersion(selectedVersion),[baseApi,selectedVersion]);
    const activeApi = useRef(api); activeApi.current=api;
    useEffect(()=>()=>api.cancel(),[api]);
    const [self, setSelf] = useState<StaffElevationResponse | null>(null);
    const [team, setTeam] = useState<StaffTeamPage | null>(null);
    const [audit, setAudit] = useState<StaffAuditPage | null>(null);
    const [status, setStatusKey] = useState<string | null>(null);
    /* Keyboard audit round 4: where an action's outcome is shown. A member's id (its article), "invite" (the members
       card) or "emergency" (the emergency card): the place that was acted on, where focus is. Null: at the top. */
    const [statusPlace, setStatusPlace] = useState<string | null>(null);
    function setStatus(key: string | null, place: string | null = null) { setStatusKey(key); setStatusPlace(place); }
    const topStatus = useRef<HTMLDivElement>(null);
    const outcomeShown = useRef(false);
    const [credentialId, setCredentialId] = useState<string | null>(null);
    const [setupOpen, setSetupOpen] = useState(false);
    const [ownerSetupOpen, setOwnerSetupOpen] = useState(false);
    const [ownerRecord, setOwnerRecord] = useState<OwnerPossessionRecord>({ receipts: [], status: null });
    const [activeMutation, setActiveMutation] = useState<{ kind: MutationKind; staffId?: string } | null>(null);
    const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
    /** "Refresh" is on its way: its buttons are locked as for any change, but are only drawn spent when it takes a while. */
    const [refreshing, setRefreshing] = useState(false);
    /** The groups' first reads have answered (or took too long), so the verified page opens whole: `opening` until then. */
    const [opened, setOpened] = useState(false);
    const firstReads = useRef<Promise<unknown>[]>([]);
    const countFirstRead = useRef<CountRead>((read) => { firstReads.current.push(read); }).current;
    /** How many key touches opened team access on this page: each one reads the team tools' lock and may ask for the hour. */
    const [touches, setTouches] = useState(0);
    function clearAuthority() { generation.current++; activeApi.current.cancel(); baseApi.cancel(); setSelf(null); setOpened(false); firstReads.current = []; setTeam(null); setAudit(null); setActiveMutation(null); window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities: [] } })); }
    useEffect(() => {
        let active = true;
        void baseApi.enrollment().then((value) => {
            if (active)
                setEnrollment(value);
        }, (failure: unknown) => {
            if (active) {
                setEnrollment(null);
                setStatus(failureKey(failure));
            }
        }).finally(() => {
            if (active)
                setLoading(false);
        });
        const ended = () => { clearAuthority(); setEnrollment(null); setCredentialId(null); setOwnerRecord({ receipts: [], status: null }); setStatus("staff.signIn"); };
        window.addEventListener("debateai:staff-session-ended", ended);
        return () => { active = false; generation.current++; api.cancel(); window.removeEventListener("debateai:staff-session-ended", ended); };
    }, [baseApi]);
    useEffect(() => {
        if (self === null)
            return;
        const delay = Math.max(0, Date.parse(self.expires_at) - Date.now());
        const timer = setTimeout(() => { clearAuthority(); setStatus("staff.denied"); }, Math.min(delay, 2147483647));
        return () => clearTimeout(timer);
    }, [self]);
    /* The key is verified: the page opens once what the groups read first is there, so the tabs are listed in one step and the
       tab the address names is the first one shown. This runs after the children's effects, so the tools' lock has handed in
       its own read too. */
    useEffect(() => {
        if (touches === 0)
            return;
        const epoch = generation.current, reads = firstReads.current;
        firstReads.current = [];
        void Promise.allSettled(reads).then(() => { if (generation.current === epoch) setOpened(true); });
    }, [touches]);
    const opening = self !== null && !opened;
    useEffect(() => {
        if (!opening)
            return;
        const timer = setTimeout(() => setOpened(true), FIRST_READS_LIMIT_MS);
        return () => clearTimeout(timer);
    }, [opening]);
    const has = (capability: StaffElevationResponse["capabilities"][number]) => self?.capabilities.includes(capability) ?? false;
    async function readData(authority: StaffElevationResponse, epoch: number, cursor?: string, auditCursor?: string) {
        let nextTeam: StaffTeamPage | null = null;
        if (authority.capabilities.includes("TEAM_READ")) {
            nextTeam = await api.team({ limit: 50, ...(cursor === undefined ? {} : { cursor }) });
            if (generation.current !== epoch)
                return null;
            setTeam(nextTeam);
        }
        if (authority.capabilities.includes("AUDIT_READ")) {
            const value = await api.audit({ limit: 50, ...(auditCursor === undefined ? {} : { cursor: auditCursor }) });
            if (generation.current !== epoch)
                return null;
            setAudit(value);
        }
        return nextTeam;
    }
    async function elevate() {
        if (busy)
            return;
        const epoch = generation.current;
        setBusy(true);
        setStatus(null);
        try {
            const value = await api.elevate();
            if (generation.current !== epoch)
                return;
            if (Date.parse(value.expires_at) <= Date.now())
                throw new ContractHttpError("FORBIDDEN", 403, "STAFF_AUTHORITY_INVALID");
            setSelf(value);
            await readData(value, epoch);
            if (generation.current === epoch) {
                window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities: value.capabilities, reading: countFirstRead } }));
                setTouches(count => count + 1);
            }
        }
        catch (failure) {
            if (generation.current === epoch) {
                clearAuthority();
                setStatus(failureKey(failure));
            }
        }
        finally {
            setBusy(false);
        }
    }
    /** One more touch of the key while access is open (the team tools' lock asks for it after the hour). A touch that is cancelled
     * or fails leaves the page as it was; a session the server refuses ends access, as everywhere on this page. */
    async function touchAgain() {
        if (busy || self === null)
            return;
        const epoch = generation.current;
        setBusy(true);
        setStatus(null);
        try {
            const value = await api.elevate();
            if (generation.current !== epoch)
                return;
            if (Date.parse(value.expires_at) <= Date.now())
                throw new ContractHttpError("FORBIDDEN", 403, "STAFF_AUTHORITY_INVALID");
            setSelf(value);
            await readData(value, epoch);
            if (generation.current === epoch) {
                window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities: value.capabilities, reading: countFirstRead } }));
                setTouches(count => count + 1);
            }
        }
        catch (failure) {
            if (generation.current !== epoch)
                return;
            if (failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 403))
                clearAuthority();
            setStatus(failureKey(failure));
        }
        finally {
            setBusy(false);
        }
    }
    async function refresh(cursor?: string, auditCursor?: string) {
        if (self === null || busy)
            return;
        const epoch = generation.current;
        setBusy(true);
        setRefreshing(true);
        try {
            await readData(self, epoch, cursor, auditCursor);
        }
        catch (failure) {
            if (generation.current === epoch) {
                clearAuthority();
                setStatus(failureKey(failure));
            }
        }
        finally {
            setBusy(false);
            setRefreshing(false);
        }
    }
    async function mutate(kind: MutationKind, data: FormData, member?: Member) {
        if (self === null || busy || data.get("confirmed") !== "on")
            return;
        const needed = kind === "invite" ? "TEAM_INVITE" : kind === "grant" ? "TEAM_GRANT" : kind === "disable" ? "TEAM_DISABLE" : "EMERGENCY_DISABLE";
        if (!has(needed))
            return;
        const epoch = generation.current, authority = self;
        const revisionText = String(data.get("expected_revision") ?? "");
        const expected_revision = kind === "invite" ? 0 : member?.grant_revision ?? (/^(0|[1-9][0-9]*)$/u.test(revisionText) ? Number(revisionText) : NaN);
        const typed = member?.staff_id ?? String(data.get("target_id") ?? "").trim();
        const ticket = String(data.get("ticket_ref") ?? "").trim();
        const reason = { code: kind === "invite" ? "TEAM_ONBOARDING" as const : kind === "grant" ? "GRANT_CHANGE" as const : kind === "disable" ? "OFFBOARDING" as const : "SECURITY_RESPONSE" as const, ...(ticket === "" ? {} : { ticket_ref: ticket }) };
        const common = { expected_revision, operation_id: crypto.randomUUID(), reason };
        const place = member?.staff_id ?? (kind === "invite" ? "invite" : "emergency");
        const capabilities = data.getAll("capabilities").map(String) as Array<typeof delegatedCapabilities[number]>;
        const intentFor = (target: string): StaffActionIntent => kind === "invite" ? { action: "TEAM_INVITE", target_user_id: target, capabilities, ...common }
            : kind === "grant" ? { action: "TEAM_GRANT", target_staff_id: target, capabilities, ...common }
                : kind === "disable" ? { action: "TEAM_DISABLE", target_staff_id: target, mode: "OFFBOARD", ...common }
                    : { action: "EMERGENCY_DISABLE", target_staff_id: target, mode: "COMPROMISE", ...common };
        // An invitation names an account by its ID, which goes on as typed, or by its address, whose account the site finds first.
        const byAddress = kind === "invite" && !StaffInviteRequestSchema.shape.target_user_id.safeParse(typed).success;
        if (byAddress && !StaffInviteFindRequestSchema.safeParse({ address: typed }).success) {
            setStatus("staff.targetInvalid", place);
            return;
        }
        setBusy(true);
        setStatus(null);
        try {
            const target = byAddress ? await api.findInvitee(typed) : typed;
            if (generation.current !== epoch)
                return;
            await api.mutate(intentFor(target));
            if (generation.current !== epoch)
                return;
            await readData(authority, epoch);
            setActiveMutation(null);
            setStatus("staff.complete", place);
            outcomeShown.current = true;
        }
        catch (failure) {
            if (generation.current !== epoch)
                return;
            if (failure instanceof ContractHttpError && (failure.status === 401 || failure.code === "INVALID_RESPONSE" || failure.serverCode === "STAFF_AUTHORITY_INVALID"
                || failure.status === 403 && !authority.capabilities.some(capability => capability === "TEAM_READ" || capability === "AUDIT_READ"))) {
                clearAuthority();
                setStatus("staff.denied");
                outcomeShown.current = true;
            }
            else if (failure instanceof ContractHttpError && [403, 409, 422].includes(failure.status)) {
                try {
                    const current = await readData(authority, epoch);
                    if (generation.current !== epoch)
                        return;
                    const currentMember = current?.members.find(row => row.staff_id === typed);
                    setStatus(member !== undefined && currentMember !== undefined && currentMember.grant_revision !== expected_revision ? "staff.stale" : "staff.failed", place);
                    outcomeShown.current = true;
                }
                catch {
                    clearAuthority();
                    setStatus("staff.denied");
                    outcomeShown.current = true;
                }
            }
            else {
                setStatus(failureKey(failure), place);
                outcomeShown.current = true;
            }
        }
        finally {
            setBusy(false);
        }
    }
    async function register(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy)
            return;
        const data = new FormData(event.currentTarget), password = String(data.get("password") ?? ""), totp_code = String(data.get("totp_code") ?? "");
        event.currentTarget.reset();
        clearAuthority();
        const epoch = generation.current;
        setBusy(true);
        setStatus(null);
        setCredentialId(null);
        try {
            const prerequisite = await api.prerequisite({ purpose: "KEY_PREREGISTRATION", password, totp_code });
            if (generation.current !== epoch)
                return;
            const result = await api.register({ prerequisite_handle: prerequisite.prerequisite_handle });
            if (generation.current !== epoch)
                return;
            setCredentialId(result.credentialId);
            setEnrollment(await api.enrollment());
        }
        catch (failure) {
            if (generation.current === epoch)
                setStatus(failureKey(failure));
        }
        finally {
            setBusy(false);
        }
    }
    async function addKey() {
        if (self === null || busy)
            return;
        const epoch = generation.current, operation_id = crypto.randomUUID();
        setBusy(true);
        setStatus(null);
        try {
            const proof = await api.proveAction({ action: "CREDENTIAL_REGISTER", operation_id });
            if (generation.current !== epoch)
                return;
            const result = await api.register({ proof_handle: proof.proof_handle, operation_id });
            if (generation.current !== epoch)
                return;
            setCredentialId(result.credentialId);
            setEnrollment(await api.enrollment());
        }
        catch (failure) {
            if (generation.current === epoch) {
                if (failure instanceof ContractHttpError && [401, 403].includes(failure.status))
                    clearAuthority();
                setStatus(failureKey(failure));
            }
        }
        finally {
            setBusy(false);
        }
    }
    const membersCard = has("TEAM_INVITE") || has("TEAM_READ") && team !== null;
    const placeShown = statusPlace === null ? false : statusPlace === "invite" ? membersCard && has("TEAM_INVITE")
        : statusPlace === "emergency" ? !has("TEAM_READ") && has("EMERGENCY_DISABLE")
        : has("TEAM_READ") && team !== null && team.members.some(row => row.staff_id === statusPlace);
    /* The outcome in the place acted on; only when that place has gone does it show at the top. */
    const placed = (place: string, wide = false) => status !== null && placeShown && statusPlace === place
        ? <Outcome className={wide ? "sf-wide" : undefined} good={status === "staff.complete"} text={t(catalog, status)}/> : null;
    /* Shown at the top because the place acted on is gone (access ended): it takes focus when nothing real has it. */
    useEffect(() => {
        if (!outcomeShown.current || busy) return;
        outcomeShown.current = false;
        if (!placeShown && focusIsLost()) topStatus.current?.focus();
    });
    const r = enrollment?.readiness;
    const eligible = r !== undefined && r.account_active && r.email_verified && r.totp_active && !r.security_hold;
    const yesNo = (value: boolean) => t(catalog, value ? "staff.yes" : "staff.no");
    const isOpen = (kind: MutationKind, member?: Member) => activeMutation?.kind === kind && activeMutation.staffId === member?.staff_id;
    const form = (kind: MutationKind, member?: Member, head: "sm" | "md" | "none" = "sm") => isOpen(kind, member)
        ? <MutationForm kind={kind} {...(member === undefined ? {} : { member, selectedName: memberDisplayName(member, self?.staff_id, catalog) })} busy={busy} catalog={catalog} onSubmit={mutate} onCancel={() => setActiveMutation(null)} head={head} targetRefused={kind === "invite" && status !== null && TARGET_REFUSALS.has(status)}/>
        : null;
    /* The three buttons that change a member, and Invite: Remove and Disable decide, so they stay still. A button whose form
       is open stays on (focus stays on it; aria-expanded says the form is open under it). */
    const action = (kind: MutationKind, member?: Member, cls = "out sm") => {
        const Control = kind === "disable" || kind === "compromise" ? Plain : Btn;
        return <Control cls={cls} disabled={busy} aria-expanded={isOpen(kind, member)} onClick={() => setActiveMutation({ kind, ...(member === undefined ? {} : { staffId: member.staff_id }) })}>{t(catalog, `staff.action.${kind}`)}</Control>;
    };
    const keys = (count: number) => <p className="sm t2">{t(catalog, "staff.keys", { count })}</p>;
    const registered = credentialId !== null ? <div role="status"><Done text={withSlot(catalog, "staff.registered", "id", <span className="sf-id">{credentialId}</span>)}/></div> : null;
    /* The six facts and the two ids of "Account details". */
    const accountDetails = (open: boolean) => r === undefined ? null : <Fold head={t(catalog, "staff.accountDetails")} defaultOpen={open}>
      <div className="stack g16" data-staff-account-details>
        <p className="sm">{withSlot(catalog, "staff.accountId", "id", <span className="sf-id">{enrollment!.user_id}</span>)}</p>
        {self !== null ? <p className="sm">{withSlot(catalog, "staff.self", "id", <span className="sf-id">{self.staff_id}</span>)}</p> : null}
        <dl className="kv sf-yn">{([["staff.accountLabel", r.account_active], ["staff.emailLabel", r.email_verified], ["staff.totpLabel", r.totp_active], ["staff.holdLabel", r.security_hold], ["staff.ownerKeysLabel", r.owner_credential_requirement_met], ["staff.delegatedKeysLabel", r.delegated_credential_requirement_met]] as const)
          .flatMap(([key, value]) => [<dt key={`${key}-t`}>{t(catalog, key)}</dt>, <dd key={`${key}-d`}>{yesNo(value)}</dd>])}</dl>
      </div>
    </Fold>;

    /* The page is open. Between the key's touch and that moment the verify card stays as it was pressed, switched off. */
    const verified = self !== null && !opening;
    const locked = busy || opening;
    /* While the readiness is read, its words stand where the number of keys will, and the room of "Account details" is kept
       under them, so the card does not move or grow when the answer comes. */
    const readinessWait = <>
      <p className="sm t2" role="status">{t(catalog, "staff.loading")}</p>
      <div className="fold sf-hold" aria-hidden="true"><span className="foldH"><span>{t(catalog, "staff.accountDetails")}</span><I.chev/></span></div>
    </>;
    /* Not verified: the key on the orange of "you are asked to act", since verifying is the one thing this page is for. */
    const verifyPanel = <div className="panel lit crest stack g16">
      <Hd icon="key" kind="ask" lead><div className="row g12"><h2 className="h-sec">{t(catalog, "staff.unlockTitle")}</h2><Tag kind="line">{t(catalog, "staff.lockedBadge")}</Tag></div></Hd>
      <p className="t2">{t(catalog, "staff.unlockHint")}</p>
      <Btn disabled={!eligible || locked} onClick={() => { void elevate(); }}><I.key/>{t(catalog, "staff.elevate")}</Btn>
      {r !== undefined && !eligible ? <p className="sm t2">{t(catalog, "staff.notReady")}</p> : null}
      {r !== undefined ? keys(r.verified_credential_count) : null}
      {accountDetails(false)}
      {loading && r === undefined ? readinessWait : null}
    </div>;

    /* Key set-up and recovery, shown only while not verified: one fold, and the Owner's fold inside it. */
    const setup = <div className="panel"><Fold open={setupOpen} onToggle={() => { if (locked) return; setSetupOpen(!setupOpen); setOwnerSetupOpen(false); }}
      head={<span className="sf-hd"><Tile icon="gear" size="sm"/><span className="stack g4"><span>{t(catalog, "staff.advanced")}</span><span className="sm t2 sf-foldHint">{t(catalog, "staff.advancedHint")}</span></span></span>}>
      {setupOpen ? <div className="stack g24 sf-setup">
        <div className="sf-form">
          <Hd icon="key"><div className="stack g4"><h3 className="sf-h">{t(catalog, "staff.register")}</h3><p className="sm t2">{t(catalog, "staff.registerHint")}</p></div></Hd>
          <form className="sf-contents" data-staff-registration onSubmit={register}><fieldset className="sf-fs sf-form" disabled={!eligible || locked}>
            <Field id="staff-password" name="password" type="password" autoComplete="current-password" maxLength={1024} required aria-invalid="false" label={t(catalog, "staff.password")}/>
            <Field id="staff-code" name="totp_code" className="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required aria-invalid="false" style={{ maxWidth: 220 }} label={t(catalog, "staff.code")}/>
            <Btn type="submit" cls="out">{t(catalog, "staff.register")}</Btn>
          </fieldset></form>
          {registered}
        </div>
        <Fold className="sf-fin" head={t(catalog, "staff.ownerSetup")} open={ownerSetupOpen} onToggle={() => { if (locked) return; setOwnerSetupOpen(!ownerSetupOpen); }}>
          {ownerSetupOpen ? <div className="stack g24">
            <p className="t2 read">{t(catalog, "staff.recovery")}</p>
            <OwnerPossessionPanel client={api} catalog={catalog} locale={locale} disabled={!eligible || locked} onAuthorityEnded={clearAuthority} onBusyChange={setBusy} record={ownerRecord} onRecordChange={setOwnerRecord}/>
          </div> : null}
        </Fold>
      </div> : null}
    </Fold></div>;

    /* Verified: what the team page stands on. The crest and the two lights, and the key on the ink of "done". */
    const accessPanels = self === null || !verified ? null : <div className="grid2">
      <div className="panel lit crest stack g16">
        <Hd icon="key" kind="done" lead><div className="row g12"><h2 className="h-sec">{t(catalog, "staff.verified")}</h2><Tag kind="ink">{t(catalog, "staff.verifiedBadge")}</Tag></div></Hd>
        <p className="t2">{t(catalog, "staff.expires", { date: formatDate(locale, self.expires_at, { dateStyle: "medium", timeStyle: "short" }) })}</p>
        <ul className="sf-tags" aria-label={t(catalog, "staff.permissions")}>{self.capabilities.map(capability => <li key={capability}><Tag>{capabilityLabel(catalog, capability)}</Tag></li>)}</ul>
        {has("PUBLICATION_REVIEW") ? <p><a className="link" href="/admin/reviews">{t(catalog, "staff.reviews.link")}</a></p> : null}
        {r !== undefined ? keys(r.verified_credential_count) : null}
        <Fold head={t(catalog, "staff.securityKeys")} defaultOpen>
          <div className="stack g12"><p className="sm t2">{t(catalog, "staff.addKeyHint")}</p><Btn cls="out sm" disabled={busy} onClick={() => { void addKey(); }}>{t(catalog, "staff.addKey")}</Btn>{registered}</div>
        </Fold>
      </div>
      {r !== undefined ? <div className="panel">{accountDetails(true)}</div> : null}
    </div>;

    const rereading = { "data-rereading": refreshing ? "true" : undefined };
    const members = has("TEAM_READ") && team !== null ? team.members : null;
    const membersTray = !membersCard ? null : <Tray id="members" icon="users" title={t(catalog, "staff.members")} hint={t(catalog, "staff.membersHint")} attrs={rereading}
      acts={<>{has("TEAM_READ") ? <Btn cls="out sm" disabled={busy} onClick={() => { void refresh(); }}><I.refresh/>{t(catalog, "staff.refresh")}</Btn> : null}{has("TEAM_INVITE") ? action("invite", undefined, "sm") : null}</>}>
      {has("TEAM_INVITE") && isOpen("invite") ? <div className="panel">{form("invite", undefined, "md")}</div> : null}
      {placed("invite")}
      {members !== null ? <div className="panel">{members.length === 0 ? <p className="t2">{t(catalog, "staff.empty")}</p> : <ul className="rows">{members.map((member) => {
        const isSelf = member.staff_id === self?.staff_id;
        const memberName = memberDisplayName(member, self?.staff_id, catalog);
        const changeable = member.status === "ACTIVE" && !isSelf;
        const open = changeable ? (["grant", "disable", "compromise"] as const).find(kind => isOpen(kind, member)) : undefined;
        return <li className="sf-mem" data-staff-member key={member.staff_id}>
          <div className="stack g4"><h3 className="row g8"><span className="b sf-id">{memberName}</span>{isSelf ? <Tag kind="line">{t(catalog, "staff.you")}</Tag> : null}</h3><p className="sm t2">{t(catalog, "staff.keys", { count: member.credential_count })}</p></div>
          <div className="sf-tags"><Tag kind={member.status === "ACTIVE" ? "ink" : "line"}>{t(catalog, `staff.memberStatus.${member.status}`)}</Tag>
            <ul className="sf-contents" aria-label={t(catalog, "staff.permissions")}>{member.capabilities.map(capability => <li key={capability}><Tag>{capabilityLabel(catalog, capability)}</Tag></li>)}</ul></div>
          {member.delivery_state === "FAILED" ? <div data-staff-delivery={member.delivery_state}><Failed>{t(catalog, `staff.deliveryStatus.${member.delivery_state}`)}</Failed></div>
            : <p className="sm t2" data-staff-delivery={member.delivery_state}>{t(catalog, `staff.deliveryStatus.${member.delivery_state}`)}</p>}
          {changeable && (has("TEAM_GRANT") || has("TEAM_DISABLE") || has("EMERGENCY_DISABLE")) ? <div className="sf-wide row g8">{has("TEAM_GRANT") ? action("grant", member) : null}{has("TEAM_DISABLE") ? action("disable", member) : null}{has("EMERGENCY_DISABLE") ? action("compromise", member) : null}</div> : null}
          {placed(member.staff_id, true)}
          <Fold className="sf-fm sf-wide" head={t(catalog, "staff.memberDetails")}>
            <p className="sm t2">{t(catalog, "staff.memberReference", { name: member.pseudonym })}<br/>{withSlot(catalog, "staff.memberId", "id", <span className="sf-id">{member.staff_id}</span>)}<br/>{t(catalog, "staff.revision", { revision: member.grant_revision })}</p>
          </Fold>
          {open !== undefined && (open === "grant" ? has("TEAM_GRANT") : open === "disable" ? has("TEAM_DISABLE") : has("EMERGENCY_DISABLE")) ? <div className="sf-inplace">{form(open, member)}</div> : null}
        </li>;
      })}</ul>}</div> : null}
      {team?.next_cursor != null ? <div className="sf-more"><Btn cls="out sm" disabled={busy} onClick={() => { void refresh(team.next_cursor!); }}>{t(catalog, "staff.more")}</Btn></div> : null}
    </Tray>;

    /* Only for a person who may disable compromised access but may not view the team: the Staff ID and revision are typed. */
    const emergencyCard = !has("TEAM_READ") && has("EMERGENCY_DISABLE") ? <section className="tray" id="sf-emergency" aria-labelledby="sf-emergency-t" data-nav-section="emergency"><div className="panel"><div className="sf-form">
      <Hd icon="warn" kind="bad" lead><div className="stack g4"><h2 className="sf-h" id="sf-emergency-t">{t(catalog, "staff.emergency")}</h2><p className="sm t2">{t(catalog, "staff.help.compromise")}</p></div></Hd>
      {/* Its one opener is drawn spent while the form it opened is out, as the design draws it; it stays in the tab order and
         names the open form by aria-expanded (pressing it again only keeps that form open). */}
      {action("compromise", undefined, isOpen("compromise") ? "out sm off" : "out sm")}
      {form("compromise", undefined, "none")}
      {placed("emergency")}
    </div></div></section> : null;

    const auditTray = has("AUDIT_READ") && audit !== null ? <Tray id="audit" icon="shield" kind="tell" title={t(catalog, "staff.audit")} attrs={rereading}
      acts={<Btn cls="out sm" disabled={busy} onClick={() => { void refresh(); }}><I.refresh/>{t(catalog, "staff.auditRefresh")}</Btn>}>
      {audit.events.length === 0 ? <None>{t(catalog, "staff.auditEmpty")}</None> : <div className="tblWrap sf-audit"><table className="tbl sf-flat">
        <thead><tr><th scope="col">{tm(catalog, "misc.staff.auditEvent")}</th><th scope="col">{tm(catalog, "misc.staff.auditWhen")}</th><th scope="col">{tm(catalog, "misc.staff.auditNotification")}</th></tr></thead>
        <tbody>{audit.events.map(event => <tr key={event.event_id} data-staff-audit-event={event.event}>
          <td className="b">{auditEventLabel(catalog, event)}</td>
          <td className="num t2"><time dateTime={event.recorded_at}>{formatDate(locale, event.recorded_at, { dateStyle: "medium", timeStyle: "short" })}</time></td>
          <td>{"delivery_state" in event ? <span data-staff-delivery={event.delivery_state}>{t(catalog, `staff.deliveryStatus.${event.delivery_state}`)}</span> : null}</td>
        </tr>)}</tbody>
      </table></div>}
      {audit.next_cursor !== null ? <div className="sf-more"><Btn cls="out sm" disabled={busy} onClick={() => { void refresh(undefined, audit.next_cursor!); }}>{t(catalog, "staff.more")}</Btn></div> : null}
    </Tray> : null;

    const column = useRef<HTMLDivElement>(null);
    const tabs = useTeamTabs(column, verified);
    /* Not verified: the narrow column, the verify panel and the set-up. Verified: the wide column, the tabs beside the
       groups, one tab's groups shown at a time. The column that holds the page's other groups stays the same element in
       both, and so does each tab's panel, so they are never mounted again. */
    return <div className={cx("main", verified ? "wide" : "narrow")} aria-busy={locked || loading}>
      <div className="pageHead"><h1 className="h-page">{t(catalog, "staff.title")}</h1><p className="lead read">{t(catalog, "staff.intro")}</p></div>
      <div className={verified ? "side" : undefined}>
        {!verified ? null : <TeamNav tabs={tabs} catalog={catalog}
          links={has("PUBLICATION_REVIEW") ? <TeamNavLink href="/admin/reviews">{t(catalog, "staff.reviews.link")}</TeamNavLink> : null}/>}
        <TeamTabsScope active={verified} selected={tabs.selected}>
        <div ref={column} className={verified ? "sf-col" : "stack g24"} data-staff-column>
          {status !== null && !placeShown ? <div ref={topStatus} tabIndex={-1} role="status"><StatusNote statusKey={status} catalog={catalog}/></div> : null}
          {/* The team tools' lock: above the tabs, since every tab's changes wait on it. Only once team access is open. */}
          {self !== null && (toolsUnlock || toolsUnlockClient !== undefined)
            ? <ToolsUnlockLine {...(toolsUnlockClient === undefined ? {} : { client: toolsUnlockClient })} catalog={catalog} locale={locale} touches={touches} busy={busy} shown={verified} onRead={countFirstRead} onTouch={() => { void touchAgain(); }}/> : null}
          {/* Your access: one group, the same element before and after the key is verified, so focus waiting on it stays there. */}
          <TeamTab id="access"><section className="tray" id={verified ? "sf-access" : undefined} aria-label={verified ? tm(catalog, "misc.staff.yourAccess") : undefined} data-nav-section={verified ? "access" : undefined}>
            {verified ? accessPanels : <>{verifyPanel}{setup}</>}
          </section></TeamTab>
          {/* The members, or for a person who may only disable compromised access, the emergency card in their place. */}
          <TeamTab id="members" label={membersCard ? undefined : t(catalog, "staff.emergency")}>{self === null ? null : <>{membersTray}{emergencyCard}</>}</TeamTab>
          <TeamTab id="audit">{self === null ? null : auditTray}</TeamTab>
          {children}
        </div>
        </TeamTabsScope>
      </div>
    </div>;
}
