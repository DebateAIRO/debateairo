import type { TemplatedMailHandOff } from '../mail-channel.js';
import { StaffAlertError, type StaffInvitationChannelDelivery } from './alerts.js';
/**
 * Sends a team invitation as one of the site's own templated mails. ACK means the server's mail program took the mail. A mail the
 * outbound mail gate dropped never left, so it is a failed try: the outbox tries it again and ends it as FAILED, never as delivered.
 */
export function templatedInvitationDelivery(mail: TemplatedMailHandOff): StaffInvitationChannelDelivery {
    return Object.freeze({
        async send({ deliveryId, recipient, invitationUrl }, signal) {
            if (signal?.aborted)
                throw new StaffAlertError('TIMEOUT');
            // The delivery id starts with the invitation event's own id, so every try of one invitation carries the same Message-ID.
            const handedOff = await mail.handOffTemplated({ to: recipient, templateId: 'TEAM_INVITATION', locale: 'en',
                params: { invitationUrl }, messageId: deliveryId.slice(0, deliveryId.indexOf(':')) });
            if (!handedOff)
                throw new StaffAlertError('DESTINATION_REJECTED');
            return 'ACK';
        }
    } satisfies StaffInvitationChannelDelivery);
}
