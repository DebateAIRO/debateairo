import type { ProviderDiscoveryTarget } from "@debateai/providers";
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, normalize } from 'node:path';
import type { ReadableUserDekStore } from '@debateai/crypto';
import { PostgresInternalAllowanceRepository, PostgresStaffAlertRepository, PostgresStaffRepository, PostgresToolsUnlockAlertRepository, type Pool, type StaffAlertReadinessBinding } from '@debateai/db';
import type { StaffAccessEnvironment } from '@debateai/kernel';
import { readStaffAccessPolicy, type BillingPlans } from '@debateai/register';
import { fundingSelectionDifference, StaffInternalFundingReadiness } from './internal-allowances.js';
import { RootStaffAlertConfiguration, RootConfiguredStaffAlertTransport, StaffAlertDispatcher, StaffAlertIntentProducer, StaffIndependentAlertReadiness, VerifiedStaffTargetInvitationTransport, type StaffAlertAcknowledgementAdapter, type StaffAlertConfigFiles, type StaffAlertFileStat } from './alerts.js';
import { templatedInvitationDelivery } from './invitation-mail.js';
import type { TemplatedMailHandOff } from '../mail-channel.js';
import { ToolsUnlockAlertRecorder } from './tools-unlock.js';
export type StaffAlertOperatorAdapters = Readonly<{
    schema: 'staff-alert-operator-v1';
    acknowledgements: ReadonlyMap<string, StaffAlertAcknowledgementAdapter>;
    dispatch: Readonly<{
        batchSize: number;
        intervalMs: number;
    }>;
    close?(): Promise<void>;
}>;
const unavailable = () => new Error('STAFF_ACTIVATION_UNAVAILABLE');
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const files: StaffAlertConfigFiles = { lstat, realpath, open: async (path, flags) => {
        const fd = await open(path, flags);
        return { stat: () => fd.stat(), close: () => fd.close(), readFile: async () => { const bytes = Buffer.alloc(65537), r = await fd.read(bytes, 0, bytes.length, 0); return bytes.subarray(0, r.bytesRead); } };
    } };
async function bounded<T>(work: Promise<T>, milliseconds = 5000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([work, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(unavailable()), milliseconds); })]);
    }
    finally {
        clearTimeout(timer);
    }
}
/** A module may still return `invitationDelivery`: it is accepted and never used, because the API sends invitations itself. */
function adapters(value: unknown): StaffAlertOperatorAdapters {
    const optional = ['invitationDelivery', 'close'].filter(key => value !== null && typeof value === 'object' && Object.hasOwn(value, key));
    if (!exact(value, ['schema', 'acknowledgements', 'dispatch', ...optional]) || value.schema !== 'staff-alert-operator-v1' || !(value.acknowledgements instanceof Map) || value.acknowledgements.size < 1 || value.acknowledgements.size > 16
        || !exact(value.dispatch, ['batchSize', 'intervalMs']) || !Number.isInteger(value.dispatch.batchSize) || Number(value.dispatch.batchSize) < 1 || Number(value.dispatch.batchSize) > 100
        || !Number.isInteger(value.dispatch.intervalMs) || Number(value.dispatch.intervalMs) < 100 || Number(value.dispatch.intervalMs) > 60000
        || ('close' in value && typeof value.close !== 'function'))
        throw unavailable();
    for (const [id, ack] of value.acknowledgements)
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || ack === null || typeof ack !== 'object' || typeof ack.evidence !== 'function' || typeof ack.acknowledge !== 'function')
            throw unavailable();
    return Object.freeze({ schema: 'staff-alert-operator-v1', acknowledgements: new Map(value.acknowledgements), dispatch: Object.freeze({ batchSize: Number(value.dispatch.batchSize), intervalMs: Number(value.dispatch.intervalMs) }), ...('close' in value ? { close: value.close as () => Promise<void> } : {}) });
}
/** The reviewed bytes execute as trusted deployment code. Absolute transitive imports are separately vetted.
 * Loading uses a data URL so a pathname replacement cannot change the already-hashed entry bytes. */
export async function loadStaffAlertOperator(input: Readonly<{
    path: string;
    sha256: string;
    files?: StaffAlertConfigFiles;
}>): Promise<StaffAlertOperatorAdapters> {
    const io = input.files ?? files;
    if (!isAbsolute(input.path) || normalize(input.path) !== input.path || !/^[0-9a-f]{64}$/.test(input.sha256))
        throw unavailable();
    const protectedStat = (stat: StaffAlertFileStat, directory: boolean) => stat.uid === 0 && !stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile()) && (stat.mode & 0o022) === 0;
    let parent = dirname(input.path);
    for (;;) {
        if (!protectedStat(await io.lstat(parent), true) || await io.realpath(parent) !== parent)
            throw unavailable();
        const next = dirname(parent);
        if (next === parent)
            break;
        parent = next;
    }
    const before = await io.lstat(input.path);
    if (!protectedStat(before, false) || before.size < 1 || before.size > 65536 || await io.realpath(input.path) !== input.path)
        throw unavailable();
    const fd = await io.open(input.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let bytes: Buffer | undefined;
    try {
        const opened = await fd.stat();
        if (!protectedStat(opened, false) || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
            throw unavailable();
        bytes = await fd.readFile();
        const after = await fd.stat();
        if (!protectedStat(after, false) || bytes.length !== before.size || after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || createHash('sha256').update(bytes).digest('hex') !== input.sha256)
            throw unavailable();
        const module: unknown = await bounded(import('data:text/javascript;base64,' + bytes.toString('base64')));
        if (!exact(module, ['createStaffAlertOperatorAdapters']) || typeof module.createStaffAlertOperatorAdapters !== 'function')
            throw unavailable();
        let timedOut = false;
        const factory = module.createStaffAlertOperatorAdapters as () => Promise<unknown>;
        const produced = Promise.resolve().then(() => factory()).then(value => {
            const valid = adapters(value);
            if (timedOut) {
                void bounded(Promise.resolve(valid.close?.())).catch(() => { });
                throw unavailable();
            }
            return valid;
        });
        try {
            return await bounded(produced);
        }
        catch (error) {
            timedOut = true;
            throw error;
        }
    }
    finally {
        bytes?.fill(0);
        await fd.close();
    }
}
/** Boot reason only: no path, hash, generation, adapter id or address. */
type StaffToolsLockedReason = 'ACK_EVIDENCE_STALE' | 'READINESS_STALE';
/** Only the database's own "not ready" answer means locked. A thrown read (missing grant, missing
 * migration, timeout, no row) or any other answer is a deployment fault and refuses boot. The read is
 * made even when the ACK proof is stale (with the custodied binding), so a stale proof hides no fault. */
async function toolsLockedReason(configuration: RootStaffAlertConfiguration, custodied: StaffAlertReadinessBinding, repository: PostgresStaffAlertRepository, emit: (line: string) => void): Promise<StaffToolsLockedReason | null> {
    const trusted = await configuration.read();
    let published: unknown;
    try {
        published = await repository.readIndependentAlertReadiness(trusted?.binding ?? custodied);
    }
    catch {
        published = undefined;
    }
    if (published !== 'READY' && published !== 'UNAVAILABLE') {
        emit(JSON.stringify({ event: 'api.staff.activation_refused', reason: 'READINESS_UNREADABLE' }));
        throw unavailable();
    }
    if (trusted === null)
        return 'ACK_EVIDENCE_STALE';
    return published === 'READY' ? null : 'READINESS_STALE';
}
/** Startup-only activation. Boot requires the static facts: reviewed operator bytes, protected alert
 * configuration custody, a valid sealed staff policy and a COMPLETED owner installation. A stale ACK proof
 * or readiness publication does NOT block boot: Team tools start locked, and every staff action re-checks
 * fresh readiness per request (an operator unlock needs no restart). The web runtime cannot publish readiness. */
export async function createStaffRuntime(input: Readonly<{
    environment: Extract<StaffAccessEnvironment, {
        policyVersion: 2;
    }>;
    registerVersion: number;
    publicAppUrl: string;
    pool: Pool;
    /** Where a staff change's alert intent maps its key user to the audit token it seals for, inside the staff member's request: 0088's mapping
     * is the cross-account marker's since 0171, so main.ts hands the request pool's system login (the cross-account site X14). */
    mappingPool: Pool;
    keys: ReadableUserDekStore;
    /** The site's own mail, which carries a team invitation to the invited account's verified address. */
    invitationMail: TemplatedMailHandOff;
    operatorFiles?: StaffAlertConfigFiles;
    configurationFiles?: StaffAlertConfigFiles;
    log?: (code: string) => void;
    /** Secret-free JSON lines: api.staff.tools_locked once per boot when Team tools start locked,
     * api.funding.selection_differs once per boot when the shared funding selection differs from this release's
     * settings (side-by-side C17), and api.staff.alerts_waiting once per lock while queued alerts wait for readiness.
     * Defaults to stderr. */
    logEvent?: (line: string) => void;
    deploymentMode?: "hosted" | "local";
    billingPlans?: BillingPlans | null;
    providerTargets?: readonly ProviderDiscoveryTarget[];
    /** The key touch unlocks the team tools (0245): when the site has root's request service, each dispatch tick first writes the
     * audit row and alert of an hour asked that way once it has started (ToolsUnlockAlertRecorder). Off, the ticks are as before. */
    toolsUnlockAlerts?: boolean;
}>) {
    const operator = await loadStaffAlertOperator({ path: input.environment.operatorModulePath, sha256: input.environment.operatorModuleSha256, ...(input.operatorFiles ? { files: input.operatorFiles } : {}) });
    try {
        await readStaffAccessPolicy(input.pool, input.registerVersion, input.environment.internalAllowancePolicy === undefined ? undefined : 1);
        const allowances = new PostgresInternalAllowanceRepository(input.pool);
        const repository = new PostgresStaffAlertRepository(input.pool), staffRepository = new PostgresStaffRepository(input.pool);
        const configuration = new RootStaffAlertConfiguration({ path: input.environment.independentAlertConfigPath, acknowledgements: operator.acknowledgements, ...(input.configurationFiles ? { files: input.configurationFiles } : {}) });
        const custodied = await configuration.custodyBinding();
        if (custodied === null)
            throw unavailable();
        const readiness = new StaffIndependentAlertReadiness(configuration, repository);
        // This release's own settings decide whether the team's funding tools are built (and their static facts checked).
        const funding = input.environment.internalAllowancePolicy === undefined ? undefined : new StaffInternalFundingReadiness(allowances, {
            expectedPolicy: input.environment.internalAllowancePolicy, deploymentMode: input.deploymentMode ?? 'local', billingPlans: input.billingPlans ?? null,
            providerTargets: input.providerTargets ?? [], independentReadiness: readiness
        });
        if (funding !== undefined) await funding.requireConfigured();
        const installation = await staffRepository.readOwnerRecoveryInstallation();
        if (installation === null || installation.outcome !== 'COMPLETED')
            throw unavailable();
        const emit = input.logEvent ?? (line => console.warn(line));
        // Side-by-side spec §9 (C17): the funding selection is shared by every live release and moved by the newest, so
        // neither process refuses boot over it. A difference from this release's settings is one content-free line; a
        // new grant needs this release's env policy to equal the sealed policy of the version it is issued under
        // (StaffInternalFundingReadiness.requireNewGrantPolicy): the action is refused, never the boot.
        const fundingDifference = await fundingSelectionDifference(allowances, input.environment.internalAllowancePolicy);
        if (fundingDifference !== null)
            emit(JSON.stringify({ event: 'api.funding.selection_differs', reason: fundingDifference }));
        // Not cached: the lock reason is logged once; actions consult `readiness` on every request.
        const locked = await toolsLockedReason(configuration, custodied, repository, emit);
        if (locked !== null)
            emit(JSON.stringify({ event: 'api.staff.tools_locked', reason: locked }));
        const targetInvitationTransport = new VerifiedStaffTargetInvitationTransport({ publicAppUrl: input.publicAppUrl, channels: staffRepository, keys: input.keys, delivery: templatedInvitationDelivery(input.invitationMail) });
        const dispatcher = new StaffAlertDispatcher({ repository, keys: input.keys, independentTransport: new RootConfiguredStaffAlertTransport(configuration), targetInvitationTransport, readiness: () => readiness.readIndependentAlertReadiness(), logEvent: emit, ...(input.log ? { log: input.log } : {}) });
        const intents = new StaffAlertIntentProducer({ keys: input.keys, mappings: new PostgresStaffAlertRepository(input.mappingPool), readiness });
        // The hour's audit row is written before the drain of the same tick, so its alert goes out in that drain.
        const toolsUnlock = input.toolsUnlockAlerts === true ? new ToolsUnlockAlertRecorder({ repository: new PostgresToolsUnlockAlertRepository(input.pool), intents,
            readiness: () => readiness.readIndependentAlertReadiness(), logEvent: emit }) : undefined;
        let timer: ReturnType<typeof setInterval> | undefined, running: Promise<unknown> | undefined, closed = false;
        const trigger = () => {
            if (closed || running !== undefined)
                return;
            const drain = () => dispatcher.drain({ limit: operator.dispatch.batchSize });
            running = (toolsUnlock === undefined ? drain() : toolsUnlock.record().catch(() => 0).then(drain))
                .catch(() => { input.log?.('TRANSPORT_UNAVAILABLE'); }).finally(() => { running = undefined; });
        };
        return Object.freeze({ readiness, funding, targetInvitationTransport,
            intents,
            // Side-by-side spec §4 (plan C7): every dispatch tick and the first drain ask `when` (main.ts: the release
            // watcher's ownIsCurrent), so a release that is not current claims no alert row.
            start(options?: Readonly<{ when?: () => boolean }>) {
                if (closed)
                    throw unavailable();
                if (timer !== undefined)
                    return;
                const when = options?.when ?? (() => true);
                const gated = (work: () => void) => (): void => { if (when()) work(); };
                timer = setInterval(gated(trigger), operator.dispatch.intervalMs);
                timer.unref();
                gated(trigger)();
            },
            async close() {
                if (closed)
                    return;
                closed = true;
                clearInterval(timer);
                dispatcher.stop();
                try {
                    if (running !== undefined)
                        await bounded(running);
                }
                finally {
                    await bounded(Promise.resolve(operator.close?.()));
                }
            }
        });
    }
    catch (error) {
        await bounded(Promise.resolve(operator.close?.())).catch(() => { });
        throw error;
    }
}
