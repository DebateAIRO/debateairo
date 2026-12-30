import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmailBlindIndex, encrypt, generateDek } from '@debateai/crypto';
import { MemoryTemplatedMailSender, TemplatedMailSender, type TemplatedMailHandOff } from '../../apps/api/src/mail-channel.js';
import { OutboundMailGate } from '../../apps/api/src/outbound-mail-gate.js';
import { VerifiedStaffTargetInvitationTransport } from '../../apps/api/src/staff/alerts.js';
import { templatedInvitationDelivery } from '../../apps/api/src/staff/invitation-mail.js';
import { MemoryOutboundMailStore, testOutboundMailGate } from '../support/outboundMailGate.js';

const recipient = 'invited@example.test', origin = 'https://admin.example.test';
const targetUserId = randomUUID(), operationId = randomUUID(), eventId = randomUUID();
const deliveryId = `${eventId}:TARGET_INVITATION`, invitationHandle = Buffer.alloc(32, 8).toString('base64url');
const invitationUrl = `${origin}/admin/invitation#${invitationHandle}`;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** A stand-in mail program: it keeps what it reads on standard input, then ends with the given status. */
function program(status = 0) {
    const root = mkdtempSync(join(tmpdir(), 'staff-invitation-mail-')), executable = join(root, 'sendmail'), taken = join(root, 'taken.eml');
    roots.push(root);
    writeFileSync(executable, `#!/bin/sh\ncat > '${taken}'\nexit ${status}\n`, { mode: 0o700 });
    return { executable, taken };
}
const sender = (executable: string, gate: OutboundMailGate) => new TemplatedMailSender({ executable, from: 'noreply@example.test', timeoutMs: 10_000, gate });
/** The transport that reads the verified address, over the delivery under test. */
function transport(mail: TemplatedMailHandOff) {
    const dek = generateDek(), addressCiphertext = encrypt(dek, Buffer.from(recipient), ['identity', 'user.email_ciphertext', targetUserId, 'run:none', targetUserId, `user-dek:${targetUserId}`, '1']);
    const channel = { channelId: randomUUID(), addressCiphertext };
    const verified = new VerifiedStaffTargetInvitationTransport({ publicAppUrl: origin, channels: { readTargetInvitationChannel: async () => channel },
        keys: { load: async () => Buffer.from(dek) }, delivery: templatedInvitationDelivery(mail) });
    return () => verified.send(deliveryId, { targetUserId, operationId, invitationHandle }, undefined,
        { outboxId: randomUUID(), claimToken: randomUUID(), eventId, operationId, targetUserId });
}
const parts = (raw: string) => [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n(?:[^\r\n]+\r\n)*\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)]
    .map(match => Buffer.from(match[1]!.replaceAll('\r\n', ''), 'base64').toString('utf8'));

describe('the team invitation as one of the site\'s own mails', () => {
    it('sends the invitation template to the verified address, with the link on the public origin', async () => {
        const mail = new MemoryTemplatedMailSender();
        expect(await transport(mail)()).toBe('ACK');
        expect(mail.messages.map(message => message.mail)).toEqual([{ to: recipient, templateId: 'TEAM_INVITATION', locale: 'en', params: { invitationUrl }, messageId: eventId }]);
        const raw = mail.messages[0]!.raw, [text, html] = parts(raw);
        expect(raw).toContain(`To: ${recipient}\r\n`);
        expect(raw).toContain('Subject: Your invitation to the Dialectical Engine team\r\n');
        expect(text).toContain(invitationUrl);
        expect(html).toContain(`href="${invitationUrl}"`);
        // The secret stays behind the #, so no server on the way to the page is ever sent it.
        expect(new URL(mail.messages[0]!.mail.params.invitationUrl!).search).toBe('');
    });

    it('answers ACK once the mail program took the mail, and every try carries the same Message-ID', async () => {
        const { executable, taken } = program(), send = transport(sender(executable, testOutboundMailGate())), ids: string[] = [];
        for (let attempt = 0; attempt < 2; attempt++) {
            expect(await send()).toBe('ACK');
            ids.push(readFileSync(taken, 'utf8').match(/^Message-ID: .*$/mu)![0]);
        }
        expect(ids[0]).toContain(eventId);
        expect(ids[1]).toBe(ids[0]);
    });

    it('does not answer ACK for a mail the outbound mail gate dropped, while other mails keep their silent drop', async () => {
        const store = new MemoryOutboundMailStore(), blindIndexKey = Buffer.alloc(32, 0x61), { executable, taken } = program();
        store.suppress(createEmailBlindIndex(blindIndexKey, recipient));
        const mail = sender(executable, new OutboundMailGate({ policy: { dailyLimit: 100, reservedForSecurityPct: 20, alertAtPct: 100 }, blindIndexKey, ledger: store, suppression: store, report: () => undefined }));
        await expect(transport(mail)()).rejects.toMatchObject({ code: 'DESTINATION_REJECTED' });
        await expect(mail.sendTemplated({ to: recipient, templateId: 'TEAM_ALLOWANCE_YOURS', locale: 'en', params: {} })).resolves.toBeUndefined();
        expect(existsSync(taken)).toBe(false);
    });

    it('does not answer ACK when the day\'s mail limit is reached or the mail program refuses the mail', async () => {
        const full = program(), gate = testOutboundMailGate({ dailyLimit: 2 });
        for (let sent = 0; sent < 2; sent++) await gate.authorize({ recipient: 'other@example.test', purpose: 'team-notice' });
        await expect(transport(sender(full.executable, gate))()).rejects.toMatchObject({ operatorCode: 'MAIL_DAILY_LIMIT' });
        expect(existsSync(full.taken)).toBe(false);
        await expect(transport(sender(program(1).executable, testOutboundMailGate()))()).rejects.toMatchObject({ operatorCode: 'SENDMAIL_EXIT_1' });
    });

    it('sends nothing once the delivery was cancelled', async () => {
        const mail = new MemoryTemplatedMailSender(), controller = new AbortController();
        controller.abort();
        await expect(templatedInvitationDelivery(mail).send({ deliveryId, recipient, invitationUrl }, controller.signal)).rejects.toMatchObject({ code: 'TIMEOUT' });
        expect(mail.messages).toEqual([]);
    });
});
