// @vitest-environment jsdom
import { act, useEffect } from "react";
import { StaffEnrollmentResponseSchema, StaffElevationResponseSchema, StaffTeamPageSchema, StaffAuditPageSchema } from "@debateai/contract";
import teamUiFixture from "./fixtures/staff-team-ui.json";
import staffEnglish from "../../apps/ui/messages/en/staff.json";
import staffRomanian from "../../apps/ui/messages/ro/staff.json";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffAccessPanel } from "../../apps/ui/components/StaffAccessPanel.js";
import { StaffInvitationPanel } from "../../apps/ui/components/StaffInvitationPanel.js";
import { OwnerPossessionPanel } from "../../apps/ui/components/OwnerPossessionPanel.js";
import { createStaffApiClient } from "../../apps/ui/lib/staffApi.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
const selfId = "11111111-1111-4111-8111-111111111111", targetId = "22222222-2222-4222-8222-222222222222";
const handle = "a".repeat(43), expires = "2099-01-01T00:00:00.000Z";
const credential = { id: "aA", rawId: "aA", type: "public-key" as const, response: { clientDataJSON: "aA", authenticatorData: "aA", signature: "aA", userHandle: null }, clientExtensionResults: {} };
const options = { challenge_handle: handle, options: { challenge: handle, rpId: "app.test", timeout: 300000, userVerification: "required", allowCredentials: [{ id: "aA", type: "public-key" }] } };
const enrollment = { user_id: selfId, readiness: { account_active: true, email_verified: true, totp_active: true, security_hold: false, verified_credential_count: 2, owner_credential_requirement_met: true, delegated_credential_requirement_met: true } };
let root: Root, host: HTMLDivElement;
let calls: Array<{
    path: string;
    body: Record<string, unknown> | null;
    hash: string;
}>;
let caps: string[], revision: number, denied: boolean, failMutation: boolean, ordinaryDenied: boolean;
let failSecondPossession: boolean, denialCode: string, toolsLocked: boolean, includeSelf: boolean, memberStatus: string, unavailable: boolean;
let client: ReturnType<typeof createStaffApiClient>;
const paths = () => calls.map(c => c.path);
const content = () => host.textContent ?? "";
async function mount(invitation = false) { await act(async () => root.render(invitation ? <StaffInvitationPanel client={client}/> : <StaffAccessPanel client={client}/>)); }
async function click(label: string) { const button = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label); expect(button, label).toBeDefined(); await act(async () => button!.click()); }
// The redesign (60-staff.js): the set-up, the Owner's set-up and the details are folds, a heading button that opens what is under it.
const ADVANCED = "Security key setup and recovery", OWNER_SETUP = "Owner setup and recovery";
const foldOf = (words: string) => [...host.querySelectorAll<HTMLElement>(".fold")].find(fold => fold.querySelector(":scope > .foldH")?.textContent?.includes(words)) ?? null;
const foldHead = (words: string) => foldOf(words)?.querySelector<HTMLElement>(":scope > .foldH") ?? null;
const isOpen = (fold: Element | null | undefined) => fold?.classList.contains("open") ?? false;
async function submit(selector: string, fields: Record<string, string>) {
    if (selector === '[data-owner-possession]' && host.querySelector(selector) === null) {
        if (!isOpen(foldOf(ADVANCED))) await act(async () => foldHead(ADVANCED)?.click());
        if (!isOpen(foldOf(OWNER_SETUP))) await act(async () => foldHead(OWNER_SETUP)?.click());
    }
    const form = host.querySelector<HTMLFormElement>(selector);
    expect(form).not.toBeNull();
    for (const [name, value] of Object.entries(fields))
        form!.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = value;
    for (const checkbox of form!.querySelectorAll<HTMLInputElement>('input[type="checkbox"][required]'))
        checkbox.checked = true;
    await act(async () => form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    history.replaceState(null, "", "/admin/team");
    calls = [];
    caps = ["TEAM_READ"];
    revision = 1;
    denied = false;
    failMutation = false;
    ordinaryDenied = false;
    failSecondPossession = false;
    denialCode = "STAFF_REQUEST_REFUSED";
    toolsLocked = false;
    includeSelf = false;
    memberStatus = "ACTIVE";
    unavailable = false;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    client = createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() { } }, fetchImplementation: (async (input, init) => {
            const path = String(input), body = init?.body === undefined ? null : JSON.parse(String(init.body));
            calls.push({ path, body, hash: location.hash });
            if (ordinaryDenied)
                return Response.json({ error: "SESSION_REQUIRED" }, { status: 401 });
            if (path.endsWith("/enrollment"))
                return Response.json(enrollment);
            if (unavailable)
                return Response.json({ error: "STAFF_DEPENDENCY_UNAVAILABLE" }, { status: 503 });
            if (denied)
                return Response.json({ error: denialCode }, { status: 403 });
            if (path.endsWith("/options"))
                return Response.json(path.includes("/invitations/") ? { ...options, invitation_revision: 7 } : options);
            if (path.endsWith("/elevation/verify"))
                return Response.json({ staff_id: selfId, capabilities: caps, grant_revision: 0, expires_at: expires });
            if (path.includes("/audit?"))
                return Response.json({ events: [], next_cursor: null, order: "RECORDED_AT_ID_ASC" });
            if (path.includes("/team?"))
                return Response.json({ members: [...(includeSelf ? [{ staff_id: selfId, pseudonym: "current_fixture", status: "ACTIVE", capabilities: caps, grant_revision: 0, credential_count: 2, last_privilege_at: null, delivery_state: "DELIVERED" }] : []), { staff_id: targetId, pseudonym: "member_fixture", status: memberStatus, capabilities: ["TEAM_GRANT"], grant_revision: revision, credential_count: 2, last_privilege_at: null, delivery_state: "PENDING" }], next_cursor: null, order: "CREATED_AT_ID_ASC" });
            if (path.endsWith("/grants") && failMutation) {
                revision = 2;
                return Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 });
            }
            if (path.endsWith("/prerequisites/step-up"))
                return Response.json({ prerequisite_handle: handle, expires_at: expires });
            if (path.endsWith("/owner-possession/verify")) {
                if (body?.credential_id === "aQ" && failSecondPossession)
                    return Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 });
                return Response.json(body?.credential_id === "aA"
                    ? { receipt_id: "33333333-3333-4333-8333-333333333333", expires_at: "2099-02-01T00:00:00.000Z" }
                    : { receipt_id: "44444444-4444-4444-8444-444444444444", expires_at: "2099-03-01T00:00:00.000Z" });
            }
            if (path.endsWith("/team/invitations/find"))
                return toolsLocked ? Response.json({ error: "STAFF_ALERT_UNAVAILABLE" }, { status: 503 })
                    : body.address === "person@example.test" ? Response.json({ user_id: targetId })
                    : Response.json({ error: "STAFF_INVITE_ACCOUNT_UNKNOWN" }, { status: 404 });
            if (path.endsWith("/team/invitations") && toolsLocked)
                return Response.json({ error: "STAFF_ALERT_UNAVAILABLE" }, { status: 503 });
            if (path.endsWith("/team/invitations"))
                return Response.json({ receipt: { operation_id: body.operation_id, outcome: "COMPLETED", recorded_at: "2026-10-03T00:00:00.000Z" }, invitation_id: targetId, expires_at: expires });
            if (path.endsWith("/verify"))
                return Response.json({ proof_handle: handle, expires_at: expires });
            return Response.json({ operation_id: targetId, outcome: "COMPLETED", recorded_at: "2026-10-03T00:00:00.000Z" });
        }) as typeof fetch });
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
describe("honest private team controls", () => {
    it("ordinary users see readiness but no operational controls or guessed role", async () => {
        await mount();
        expect(content()).toContain("Verified security keys: 2");
        expect(content()).not.toContain("Invite team member");
        expect(content()).not.toContain("Owner role");
        expect(paths()).toEqual(["/api/v1/admin/enrollment"]);
    });
    it("uses verified self capabilities, never another row's grants", async () => {
        await mount();
        await click("Verify security key for team access");
        expect(content()).toContain("member_fixture");
        expect(content()).toContain("Notification pending");
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
        expect(content()).not.toContain("Invite team member");
        expect(content()).not.toContain("OWNER");
    });
    it("refreshes a refused stale revision without retrying mutation or proof", async () => {
        caps = ["TEAM_READ", "TEAM_GRANT"];
        failMutation = true;
        await mount();
        await click("Verify security key for team access");
        await click("Edit permissions");
        await submit('[data-staff-mutation="grant"]', { ticket_ref: "TEST-8" });
        expect(paths().filter(p => p.endsWith("/grants"))).toHaveLength(1);
        expect(paths().filter(p => p.endsWith("/action/options"))).toHaveLength(1);
        expect(paths().filter(p => p.includes("/team?"))).toHaveLength(2);
        expect(content()).toContain("Revision changed");
        expect(content()).toContain("Revision: 2");
    });
    it("clears privileged rows and controls when authority is denied", async () => {
        caps = ["TEAM_READ", "TEAM_GRANT"];
        await mount();
        await click("Verify security key for team access");
        denied = true;
        await click("Refresh team");
        expect(content()).not.toContain("member_fixture");
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
        expect(content()).toContain("Verify security key for team access");
    });
    it("unsupported WebAuthn grants no TOTP bypass and sends no verification", async () => {
        client = createStaffApiClient({ fetchImplementation: (async (input) => Response.json(String(input).endsWith("enrollment") ? enrollment : options)) as typeof fetch });
        await mount();
        await click("Verify security key for team access");
        expect(content()).toContain("Security key verification unavailable");
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    });
    it("only scopes candidate possession to ordinary-auth prerequisite and the two selected credentials", async () => {
        await mount();
        await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", credential_two: "aQ", password: "synthetic", totp_code: "123456" });
        expect(paths()).toEqual(["/api/v1/admin/enrollment", "/api/v1/admin/prerequisites/step-up", "/api/v1/admin/owner-possession/options", "/api/v1/admin/owner-possession/verify", "/api/v1/admin/owner-possession/options", "/api/v1/admin/owner-possession/verify"]);
        expect(content()).toContain("Possession receipts recorded");
        expect(content()).not.toContain("Invite team member");
        expect(host.querySelector<HTMLInputElement>('[name="command_nonce"]')!.value).toBe("");
    });
});
describe("exact invitation fragment consumer", () => {
    it("clears fragment before ordinary calls; keeps bearer out of DOM/storage and accepts without staff elevation", async () => {
        history.replaceState(null, "", `/admin/invitation#${handle}`);
        const storage = vi.spyOn(Storage.prototype, "setItem");
        await mount(true);
        expect(location.hash).toBe("");
        expect(calls.every(c => c.hash === "")).toBe(true);
        expect(host.querySelector('[name="expected_revision"]')).toBeNull();
        expect(host.innerHTML).not.toContain(handle);
        expect(storage).not.toHaveBeenCalled();
        await submit('[data-invitation-accept]', {});
        expect(paths()).toEqual(["/api/v1/admin/enrollment", "/api/v1/admin/team/invitations/accept/options", "/api/v1/admin/team/invitations/accept/verify", "/api/v1/admin/team/invitations/accept"]);
        expect(content()).toContain("Invitation accepted");
        expect(content()).toContain("Verify your security key separately");
        expect(host.innerHTML).not.toContain(handle);
        storage.mockRestore();
    });
    it("says it is checking only once a token was found, keeps the question's room undrawn meanwhile, and leaves the router's state", async () => {
        const first = renderToStaticMarkup(<StaffInvitationPanel/>);
        expect(first).not.toContain(staffEnglish["staff.loading"]);
        history.replaceState({ __NA: true, tree: [`/admin/invitation#${handle}`] }, "", `/admin/invitation?from=mail#${handle}`);
        let answer!: () => void;
        const waiting = new Promise<void>(resolve => { answer = resolve; });
        client = { ...client, enrollment: async () => { await waiting; return enrollment; } } as typeof client;
        const write = vi.spyOn(window.history, "replaceState");
        await mount(true);
        // The router's own part of the entry stays (Back cannot draw an entry without it), the bearer cut out of it at once.
        expect(write.mock.calls[0]).toEqual([{ __NA: true, tree: ["/admin/invitation"] }, "", "/admin/invitation?from=mail"]);
        expect(location.search).toBe("");
        write.mockRestore();
        expect(location.hash).toBe("");
        expect(content()).toContain(staffEnglish["staff.loading"]);
        const held = host.querySelector("form")!;
        expect(held.getAttribute("aria-hidden")).toBe("true");
        expect(held.hasAttribute("inert")).toBe(true);
        await act(async () => { answer(); });
        expect(host.querySelector("form")).toBe(held);
        expect(held.hasAttribute("inert")).toBe(false);
        expect(held.hasAttribute("data-invitation-accept")).toBe(true);
    });
    it("does not call scoped acceptance without a valid fragment", async () => {
        await mount(true);
        expect(paths()).toEqual([]);
        expect(content()).toContain("Reopen the original invitation link");
    });
    it("refused pending/disabled acceptance remains unaccepted", async () => {
        history.replaceState(null, "", `/admin/invitation#${handle}`);
        await mount(true);
        denied = true;
        await submit('[data-invitation-accept]', {});
        expect(content()).toContain("Invitation has not been accepted");
        expect(content()).not.toContain("Invitation accepted.");
        expect(paths().filter(p => p.endsWith("/accept"))).toHaveLength(0);
    });
    it("logged-out recipient must sign in and reopen email, without persisting bearer", async () => {
        ordinaryDenied = true;
        history.replaceState(null, "", `/admin/invitation#${handle}`);
        await mount(true);
        expect(location.hash).toBe("");
        expect(content()).toContain("Sign in, then reopen the original invitation link");
        expect(host.innerHTML).not.toContain(handle);
        expect(paths()).toEqual(["/api/v1/admin/enrollment"]);
    });
});
it("keeps Owner setup and preregistration out of verified staff access", async () => {
    caps = ["TEAM_READ", "TEAM_GRANT"];
    await mount();
    await click("Verify security key for team access");
    expect(host.querySelector('[data-owner-possession]')).toBeNull();
    expect(host.querySelector('[data-staff-registration]')).toBeNull();
    expect(content()).toContain("Team access verified");
});
it("session termination clears rows and suppresses a late elevation response", async () => {
    let finish!: (value: Response) => void;
    const delayed = createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() { } }, fetchImplementation: (async (input) => {
            const path = String(input);
            return path.endsWith("enrollment") ? Response.json(enrollment) : path.endsWith("options") ? Response.json(options)
                : new Promise<Response>(resolve => { finish = resolve; });
        }) as typeof fetch });
    client = delayed;
    await mount();
    const button = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Verify security key for team access")!;
    await act(async () => { button.click(); });
    await act(async () => window.dispatchEvent(new Event("debateai:staff-session-ended")));
    await act(async () => finish(Response.json({ staff_id: selfId, capabilities: ["TEAM_READ", "TEAM_INVITE"], grant_revision: 0, expires_at: expires })));
    expect(content()).not.toContain("Verified staff:");
    expect(content()).not.toContain("Invite team member");
});
it("cancelled native verification exposes no TOTP elevation bypass or verify call", async () => {
    const requested: string[] = [];
    client = createStaffApiClient({ browser: { authenticate: async () => { throw Error("STAFF_WEBAUTHN_CANCELLED"); }, register: async () => { throw Error("unused"); }, cancel() { } }, fetchImplementation: (async (input) => { requested.push(String(input)); return Response.json(String(input).endsWith("enrollment") ? enrollment : options); }) as typeof fetch });
    await mount();
    await click("Verify security key for team access");
    expect(content()).toContain("Security key verification unavailable");
    expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    expect(requested).toEqual(["/api/v1/admin/enrollment", "/api/v1/admin/webauthn/elevation/options"]);
});
it("a success-shaped role claim cannot render privileged controls", async () => {
    client = createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() { } }, fetchImplementation: (async (input) => Response.json(String(input).endsWith("enrollment") ? enrollment : String(input).endsWith("options") ? options : { staff_id: selfId, capabilities: ["TEAM_INVITE"], grant_revision: 0, expires_at: expires, role: "OWNER" })) as typeof fetch });
    await mount();
    await click("Verify security key for team access");
    expect(content()).not.toContain("Verified staff:");
    expect(content()).not.toContain("Invite team member");
    expect(host.querySelector('[data-staff-mutation]')).toBeNull();
});
it.each([
    ["en", "Your account ID: 11111111-1111-4111-8111-111111111111"],
    ["ro", "ID-ul contului tău: 11111111-1111-4111-8111-111111111111"]
] as const)("shows only the returned own account ID in %s readiness", async (locale, expected) => {
    await act(async () => root.render(locale === "ro" ? <StaffAccessPanel client={client} locale="ro" catalog={staffRomanian}/> : <StaffAccessPanel client={client}/>));
    expect(content()).toContain(expected);
    expect(content()).not.toContain(targetId);
    expect(paths()).toEqual(["/api/v1/admin/enrollment"]);
});
it("hands both distinct returned possession receipt IDs and expiries to the candidate", async () => {
    await mount();
    await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", credential_two: "aQ", password: "synthetic", totp_code: "123456" });
    const receipts = host.querySelector('[data-owner-receipts]');
    expect(receipts).not.toBeNull();
    expect(receipts!.textContent).toContain("33333333-3333-4333-8333-333333333333");
    expect(receipts!.textContent).toContain("44444444-4444-4444-8444-444444444444");
    // Each expiry is read as a date and time, as the design draws it, and keeps its exact instant on its <time>.
    expect(receipts!.querySelector('time[datetime="2099-02-01T00:00:00.000Z"]')?.textContent).toBe(formatDate("en", "2099-02-01T00:00:00.000Z", { dateStyle: "medium", timeStyle: "short" }));
    expect(receipts!.querySelector('time[datetime="2099-03-01T00:00:00.000Z"]')?.textContent).toBe(formatDate("en", "2099-03-01T00:00:00.000Z", { dateStyle: "medium", timeStyle: "short" }));
    expect(receipts!.textContent).not.toContain(handle);
    expect(paths().filter(path => path.endsWith("/owner-possession/verify"))).toHaveLength(2);
});
it("retains the first completed receipt if the second possession fails", async () => {
    failSecondPossession = true;
    await mount();
    await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", credential_two: "aQ", password: "synthetic", totp_code: "123456" });
    const receipts = host.querySelector('[data-owner-receipts]');
    expect(receipts).not.toBeNull();
    expect(receipts!.textContent).toContain("33333333-3333-4333-8333-333333333333");
    expect(receipts!.querySelector('time[datetime="2099-02-01T00:00:00.000Z"]')).not.toBeNull();
    expect(receipts!.textContent).not.toContain("44444444-4444-4444-8444-444444444444");
    expect(content()).not.toContain("Possession receipts recorded.");
    expect(content()).toContain("The action could not be completed");
});
it("issues a new invitation at the sealed zero revision without a revision input", async () => {
    caps = ["TEAM_INVITE"];
    await mount();
    await click("Verify security key for team access");
    await click("Invite team member");
    expect(host.querySelector('[data-staff-mutation="invite"] [name="expected_revision"]')).toBeNull();
    await submit('[data-staff-mutation="invite"]', { target_id: targetId, ticket_ref: "TASK8-REVIEW" });
    const actionCalls = calls.filter(call => call.path.includes("/webauthn/action/"));
    expect(actionCalls).toHaveLength(2);
    for (const call of actionCalls)
        expect(call.body).toMatchObject({ intent: { action: "TEAM_INVITE", expected_revision: 0, target_user_id: targetId } });
    expect(calls.find(call => call.path.endsWith("/team/invitations"))?.body).toMatchObject({ expected_revision: 0, target_user_id: targetId });
});
describe("the invite form's one field takes an email address or an account ID", () => {
    const INVITE = '[data-staff-mutation="invite"]';
    const field = () => host.querySelector<HTMLInputElement>(`${INVITE} [name="target_id"]`)!;
    /** The calls made after the form was sent, without the page's own reads. */
    async function invite(target_id: string) {
        const before = calls.length;
        await submit(INVITE, { target_id });
        return calls.slice(before).filter(call => !call.path.includes("/team?") && !call.path.includes("/audit?"));
    }
    const pathsOf = (made: typeof calls) => made.map(call => call.path.replace("/api/v1/admin", ""));
    const KEY_AND_INVITATION = ["/webauthn/action/options", "/webauthn/action/verify", "/team/invitations"];
    beforeEach(async () => {
        caps = ["TEAM_INVITE"];
        await mount();
        await click("Verify security key for team access");
        await click("Invite team member");
    });

    it("says that either is enough, and has room for an address", () => {
        const label = host.querySelector(`label[for="${field().id}"]`);
        expect(label?.textContent).toBe("Email address or account ID");
        expect(document.getElementById(field().getAttribute("aria-describedby")!)?.textContent)
            .toBe("Type the email address of their account, or the account ID from their account details. One of the two is enough.");
        expect([field().maxLength, field().required, field().type, field().getAttribute("aria-invalid"), field().autocomplete]).toEqual([320, true, "text", "false", "off"]);
    });
    it("an account ID goes straight to the key and the invitation, with no look-up", async () => {
        const made = await invite(` ${targetId} `);
        expect(pathsOf(made)).toEqual(KEY_AND_INVITATION);
        expect(made[2]!.body).toMatchObject({ target_user_id: targetId });
        expect(content()).toContain("The operation was recorded.");
    });
    it("an address is looked up first, and the key and the invitation carry the found ID and never the address", async () => {
        const made = await invite(" person@example.test ");
        expect(pathsOf(made)).toEqual(["/team/invitations/find", ...KEY_AND_INVITATION]);
        expect(made[0]!.body).toEqual({ address: "person@example.test" });
        for (const call of made.slice(1, 3)) expect(call.body).toMatchObject({ intent: { action: "TEAM_INVITE", target_user_id: targetId } });
        expect(made[3]!.body).toMatchObject({ target_user_id: targetId });
        expect(JSON.stringify(made.slice(1))).not.toContain("@");
        expect(calls.every(call => !call.path.includes("example.test"))).toBe(true);
        expect(content()).toContain("The operation was recorded.");
    });
    it.each(["person", "person@", "@example.test", "two words@example.test", targetId.slice(0, -1), `${targetId}0`])("a text that is neither is refused in words, and nothing is asked: %s", async (typed) => {
        expect(await invite(typed)).toEqual([]);
        expect(host.querySelector('[role="status"]')?.textContent).toBe("Type an email address or an account ID.");
        expect(field().value).toBe(typed);
        expect(field().getAttribute("aria-invalid")).toBe("true");
        // The right text then goes on, and the field is no longer marked.
        expect(pathsOf(await invite(targetId))).toEqual(KEY_AND_INVITATION);
        expect(content()).not.toContain("Type an email address or an account ID.");
    });
    it("an address with no account shows its sentence, keeps what was typed, and starts no key step", async () => {
        const made = await invite("nobody@example.test");
        expect(pathsOf(made)).toEqual(["/team/invitations/find"]);
        expect(host.querySelector('[role="status"]')?.textContent).toBe("No account uses that address. The person must sign up first.");
        expect([field().value, field().getAttribute("aria-invalid")]).toEqual(["nobody@example.test", "true"]);
    });
    it("with the team tools locked, an address says so before any key step, and the field is not marked as wrong", async () => {
        toolsLocked = true;
        expect(pathsOf(await invite("person@example.test"))).toEqual(["/team/invitations/find"]);
        expect(host.querySelector('[role="status"]')?.textContent).toBe("Team tools are locked. The operator can unlock them for one hour at a time.");
        expect(field().getAttribute("aria-invalid")).toBe("false");
    });
    it("a session that ended during the look-up closes team access and starts no key step", async () => {
        ordinaryDenied = true;
        expect(pathsOf(await invite("person@example.test"))).toEqual(["/team/invitations/find"]);
        expect(host.querySelector(INVITE)).toBeNull();
        expect(content()).toContain("Your team session has ended");
    });
    it("the look-up says its two refusals in Romanian too", async () => {
        await act(async () => root.render(<StaffAccessPanel client={client} locale="ro" catalog={staffRomanian}/>));
        for (const [typed, words] of [["person", staffRomanian["staff.targetInvalid"]], ["nobody@example.test", staffRomanian["staff.targetUnknown"]]] as const) {
            await invite(typed);
            expect(host.querySelector('[role="status"]')?.textContent).toBe(words);
        }
        expect(host.querySelector(`label[for="${field().id}"]`)?.textContent).toBe(staffRomanian["staff.target"]);
    });
});
it("forbidden emergency-only authority is cleared without inventing a successful refresh", async () => {
    caps = ["EMERGENCY_DISABLE"];
    await mount();
    await click("Verify security key for team access");
    denied = true;
    await click("Disable compromised access");
    await submit('[data-staff-mutation="compromise"]', { target_id: targetId, expected_revision: "4" });
    expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    expect(content()).not.toContain("Verified staff:");
    expect(content()).toContain("Your team session has ended");
    expect(paths().some(path => path.includes("/team?") || path.includes("/audit?"))).toBe(false);
});
it("explicit STAFF_AUTHORITY_INVALID clears even read-capable authority without a reread", async () => {
    caps = ["TEAM_READ", "TEAM_GRANT"];
    await mount();
    await click("Verify security key for team access");
    denied = true;
    denialCode = "STAFF_AUTHORITY_INVALID";
    await click("Edit permissions");
    await submit('[data-staff-mutation="grant"]', { ticket_ref: "TASK8-REVIEW" });
    expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    expect(content()).not.toContain("member_fixture");
    expect(paths().filter(path => path.includes("/team?"))).toHaveLength(1);
});
it("removes invitation fragment before an earlier sibling's passive auth work", async () => {
    history.replaceState(null, "", `/admin/invitation#${handle}`);
    let observed: string | null = null;
    function EarlierAuthWork() { useEffect(() => { observed = location.hash; }, []); return null; }
    await act(async () => root.render(<><EarlierAuthWork /><StaffInvitationPanel client={client}/></>));
    expect(observed).toBe("");
    expect(calls.every(call => call.hash === "")).toBe(true);
    expect(host.innerHTML).not.toContain(handle);
});


it('records one selected Owner key without requiring or requesting an optional second key', async () => {
 await mount();
 const advanced=foldHead(ADVANCED)!;
 await act(async()=>advanced.click());
 await act(async()=>foldHead(OWNER_SETUP)!.click());
 const second=host.querySelector<HTMLInputElement>('[name="credential_two"]')!;
 expect(second.required).toBe(false);
 await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", password: "synthetic", totp_code: "123456" });
 expect(calls.filter(call=>call.path.endsWith('/owner-possession/verify'))).toHaveLength(1);
 expect(host.querySelector('[data-owner-receipts]')?.textContent).toContain('33333333-3333-4333-8333-333333333333');
});
it("keeps recorded owner receipts when the setup disclosures are collapsed and reopened", async () => {
    await mount();
    await act(async () => foldHead(ADVANCED)!.click());
    await act(async () => foldHead(OWNER_SETUP)!.click());
    await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", password: "synthetic", totp_code: "123456" });
    expect(host.querySelector('[data-owner-receipts]')?.textContent).toContain('33333333-3333-4333-8333-333333333333');
    await act(async () => foldHead(ADVANCED)!.click());
    expect(host.querySelector('[data-owner-possession]')).toBeNull();
    await act(async () => foldHead(ADVANCED)!.click());
    await act(async () => foldHead(OWNER_SETUP)!.click());
    expect(host.querySelector('[data-owner-receipts]')?.textContent).toContain('33333333-3333-4333-8333-333333333333');
    await act(async () => window.dispatchEvent(new Event("debateai:staff-session-ended")));
    expect(host.querySelector('[data-owner-receipts]')).toBeNull();
});
it("ends any verified staff authority once the owner possession prerequisite is issued", async () => {
    const ended = vi.fn();
    await act(async () => root.render(<OwnerPossessionPanel client={client} catalog={staffRomanian} disabled={false} onAuthorityEnded={ended} onBusyChange={() => {}}/>));
    expect(ended).not.toHaveBeenCalled();
    await submit('[data-owner-possession]', { command_id: targetId, command_nonce: handle, credential_one: "aA", password: "synthetic", totp_code: "123456" });
    expect(ended).toHaveBeenCalledTimes(1);
    const prerequisite = calls.findIndex(call => call.path.endsWith("/prerequisites/step-up"));
    const possession = calls.findIndex(call => call.path.endsWith("/owner-possession/verify"));
    expect(prerequisite).toBeGreaterThanOrEqual(0);
    expect(possession).toBeGreaterThan(prerequisite);
});
it("asks the emergency-only responder for a Staff ID, not an account ID", async () => {
    caps = ["EMERGENCY_DISABLE"];
    await mount();
    await click("Verify security key for team access");
    await click("Disable compromised access");
    const form = host.querySelector('[data-staff-mutation="compromise"]');
    expect(form?.textContent).toContain("Staff ID");
    expect(form?.textContent).toContain("The Staff ID shown under Member details.");
    expect(form?.textContent).not.toContain("Email address or account ID");
    expect(form?.querySelector<HTMLInputElement>('[name="target_id"]')?.maxLength).toBe(36);
});
it.each([
    ["en", "Verify security key for team access", "Invite team member", "Team tools are locked. The operator can unlock them for one hour at a time."],
    ["ro", "Verifică cheia de securitate pentru accesul echipei", "Invită un membru al echipei", "Instrumentele echipei sunt blocate. Operatorul le poate debloca pentru câte o oră."]
] as const)("shows the %s locked Team tools state when alert readiness is not fresh", async (locale, elevate, invite, expected) => {
    caps = ["TEAM_INVITE"];
    toolsLocked = true;
    await act(async () => root.render(locale === "ro" ? <StaffAccessPanel client={client} locale="ro" catalog={staffRomanian}/> : <StaffAccessPanel client={client}/>));
    await click(elevate);
    await click(invite);
    await submit('[data-staff-mutation="invite"]', { target_id: targetId });
    expect(host.querySelector('[role="status"]')?.textContent).toBe(expected);
    expect(paths().filter(path => path.endsWith("/team/invitations"))).toHaveLength(1);
    expect(host.querySelector('[data-staff-mutation="invite"]')).not.toBeNull();
});

describe("team access presentation and deliberate management", () => {
    it("identifies the verified current member and offers management only for another active member", async () => {
        caps = ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"];
        includeSelf = true;
        await mount();
        await click("Verify security key for team access");
        const own = [...host.querySelectorAll('[data-staff-member]')].find(row => row.textContent?.includes("current_fixture"));
        expect(own?.textContent).toContain("You");
        expect(own?.querySelector("button:not(.foldH)")).toBeNull();
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
        expect(content()).not.toContain("Independent alert readiness has not been confirmed");
        await click("Edit permissions");
        const form = host.querySelector('[data-staff-mutation="grant"]');
        expect(form?.textContent).toContain("View team");
        expect(form?.textContent).toContain("View security activity");
        expect(form?.textContent).not.toContain("TEAM_READ");
        await click("Cancel");
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    });
    it("keeps raw identifiers behind account and member details", async () => {
        await mount();
        const account = host.querySelector<HTMLElement>('[data-staff-account-details]');
        expect(isOpen(account?.closest(".fold"))).toBe(false);
        expect(account?.textContent).toContain(selfId);
        await click("Verify security key for team access");
        const member = host.querySelector('[data-staff-member]');
        expect(isOpen(member?.querySelector('.fold'))).toBe(false);
        expect(member?.querySelector('.fold')?.textContent).toContain(targetId);
        expect(member?.textContent).toContain("Manage permissions");
        expect(member?.textContent).not.toContain("TEAM_GRANT");
    });
    it.each(["REVOKED", "DISABLED"])("does not offer changes for %s memberships", async (state) => {
        caps = ["TEAM_READ", "TEAM_GRANT", "TEAM_DISABLE", "EMERGENCY_DISABLE"];
        memberStatus = state;
        await mount();
        await click("Verify security key for team access");
        // A member's "Member details" fold heading is the one button any member has: no change is offered.
        expect(host.querySelector('[data-staff-member] button:not(.foldH)')).toBeNull();
        expect(host.querySelector('[data-staff-mutation]')).toBeNull();
    });
    it("reports service unavailability only after an actual request failure", async () => {
        await mount();
        expect(content()).not.toContain("Team tools are temporarily unavailable");
        unavailable = true;
        await click("Verify security key for team access");
        expect(content()).toContain("Team tools are temporarily unavailable");
        expect(content()).not.toContain("Team access verified");
    });
    it("presents localized readable member status and capabilities", async () => {
        await act(async () => root.render(<StaffAccessPanel client={client} locale="ro" catalog={staffRomanian}/>));
        await click("Verifică cheia de securitate pentru accesul echipei");
        expect(content()).toContain("Accesul echipei este verificat");
        expect(content()).toContain("Gestionează permisiunile");
        expect(content()).toContain("Notificare în așteptare");
        expect(content()).not.toContain("TEAM_GRANT");
    });
});

describe("synthetic visual fixtures use the real panel and contract", () => {
    it.each(["owner", "delegated"] as const)("renders the %s fixture with readable audit activity and pagination", async (scenarioName) => {
        const scenario = teamUiFixture.scenarios[scenarioName];
        expect(StaffEnrollmentResponseSchema.safeParse(scenario.enrollment).success).toBe(true);
        expect(StaffElevationResponseSchema.safeParse(scenario.elevation).success).toBe(true);
        expect(StaffTeamPageSchema.safeParse(scenario.team).success).toBe(true);
        expect(StaffAuditPageSchema.safeParse(scenario.audit).success).toBe(true);
        const requested: string[] = [];
        client = createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() {} }, fetchImplementation: (async (input) => {
            const path = String(input); requested.push(path);
            return Response.json(path.endsWith("enrollment") ? scenario.enrollment : path.endsWith("options") ? teamUiFixture.webauthnOptions : path.endsWith("elevation/verify") ? scenario.elevation : path.includes("team?") ? scenario.team : scenario.audit);
        }) as typeof fetch });
        await mount();
        await click("Verify security key for team access");
        expect(content()).toContain("Member permissions updated");
        expect(content()).not.toContain("GRANTS_CHANGED");
        expect(content()).toContain("Notification pending");
        const own = [...host.querySelectorAll('[data-staff-member]')].find(row => row.textContent?.includes("team_operator"));
        expect(own?.textContent).toContain("You");
        expect(own?.querySelector("h3")?.textContent).toContain("Your account");
        expect(own?.querySelector("h3")?.textContent).not.toContain("team_operator");
        expect(own?.querySelector("button:not(.foldH)")).toBeNull();
        if (scenarioName === "delegated") {
            expect(content()).not.toContain("Invite team member");
            expect(content()).not.toContain("Edit permissions");
            expect(host.querySelector('[data-staff-mutation]')).toBeNull();
        }
        await click("Next page");
        expect(requested.some(path => path.includes("cursor=fixture_next_page"))).toBe(true);
    });
    it("keeps verification and advanced forms disabled until account prerequisites are ready", async () => {
        const scenario = teamUiFixture.scenarios.notReady;
        client = createStaffApiClient({ fetchImplementation: (async () => Response.json(scenario.enrollment)) as typeof fetch });
        await mount();
        const verify = [...host.querySelectorAll("button")].find(button => button.textContent === "Verify security key for team access");
        expect(verify?.disabled).toBe(true);
        expect(isOpen(foldOf(ADVANCED))).toBe(false);
        await act(async () => foldHead(ADVANCED)!.click());
        expect(host.querySelector<HTMLFieldSetElement>('[data-staff-registration] fieldset')?.disabled).toBe(true);
        await act(async () => foldHead(OWNER_SETUP)!.click());
        expect(host.querySelector<HTMLFieldSetElement>('[data-owner-possession] fieldset')?.disabled).toBe(true);
        expect(content()).not.toContain("Team access verified");
    });
});

it("removes sensitive setup fields when the advanced disclosure closes", async () => {
    await mount();
    await act(async () => foldHead(ADVANCED)!.click());
    host.querySelector<HTMLInputElement>('[data-staff-registration] [name="password"]')!.value = "synthetic-password";
    await act(async () => foldHead(OWNER_SETUP)!.click());
    host.querySelector<HTMLInputElement>('[name="command_nonce"]')!.value = handle;
    host.querySelector<HTMLInputElement>('[data-owner-possession] [name="totp_code"]')!.value = "123456";
    await act(async () => foldHead(ADVANCED)!.click());
    expect(host.querySelector('[data-staff-registration]')).toBeNull();
    expect(host.querySelector('[data-owner-possession]')).toBeNull();
    await act(async () => foldHead(ADVANCED)!.click());
    expect(host.querySelector<HTMLInputElement>('[data-staff-registration] [name="password"]')?.value).toBe("");
    await act(async () => foldHead(OWNER_SETUP)!.click());
    expect(host.querySelector<HTMLInputElement>('[name="command_nonce"]')?.value).toBe("");
    expect(host.querySelector<HTMLInputElement>('[data-owner-possession] [name="totp_code"]')?.value).toBe("");
});

it("keeps generated staff references in details and uses readable headings and action targets", async () => {
    const scenario = structuredClone(teamUiFixture.scenarios.owner);
    scenario.team.members[0]!.pseudonym = `staff_${selfId}`;
    const generated = `staff_${targetId.replaceAll("-", "")}`;
    scenario.team.members[1]!.pseudonym = generated;
    client = createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() {} }, fetchImplementation: (async (input) => {
        const path = String(input);
        return Response.json(path.endsWith("enrollment") ? scenario.enrollment : path.endsWith("options") ? teamUiFixture.webauthnOptions : path.endsWith("elevation/verify") ? scenario.elevation : path.includes("team?") ? scenario.team : scenario.audit);
    }) as typeof fetch });
    await mount();
    await click("Verify security key for team access");
    const rows = host.querySelectorAll('[data-staff-member]');
    expect(rows[0]?.querySelector('h3')?.textContent).toContain("Your account");
    expect(rows[0]?.querySelector('h3')?.textContent).not.toContain(selfId);
    expect(rows[1]?.querySelector('h3')?.textContent).toBe("Member 222222");
    expect(rows[1]?.querySelector('.fold')?.textContent).toContain(generated);
    await click("Edit permissions");
    expect(host.querySelector('[data-staff-mutation="grant"]')?.textContent).toContain("Selected member: Member 222222");
    expect(host.querySelector('[data-staff-mutation="grant"]')?.textContent).not.toContain(generated);
});
