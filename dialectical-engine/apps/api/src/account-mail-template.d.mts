export type MailDisplay = Readonly<{ locale: string; timeZone: string | null }>;
export type AccountMailTemplate = "verification-v1" | "recovery-v1" | "security-scheduled-v1" | "security-cancelled-v1" | "security-completion-v1" | "email-change-confirm-v1" | "email-change-notice-v1" | "email-change-unavailable-v1" | "consumer-recovery-v1" | "security-method-changed-v1" | "security-codes-regenerated-v1" | "security-recovery-proved-v1" | "security-recovery-completed-v1" | "security-recovery-code-used-v1" | "security-new-sign-in-v1";
/** The caller's copy: the catalogue value of one `auth.acc.*` key in the display locale (copyOf, C12.1). */
export type AccountMailCopy = (key: string) => string;
/** One block of the mail, as the shared frame draws it (FrameBlock in @debateai/mail-templates). */
export type AccountMailBlock = Readonly<{ kind: "paragraph" | "small"; text: string; html: string }>
  | Readonly<{ kind: "button"; label: string; url: string; fallback: string }>
  | Readonly<{ kind: "aside"; title: string; text: string; html: string }>;
/** The caller's look: the one frame of every mail (renderMailFrame). */
export type AccountMailFrame = (input: Readonly<{
  language: string; direction: "ltr" | "rtl"; subject: string; preheader: string | null; brand: string; headline: string;
  blocks: ReadonlyArray<AccountMailBlock>; footer: ReadonlyArray<string>;
}>) => Readonly<{ html: string; text: string }>;
/** The company facts a mail prints: the product's name, the company and its office, and the support address replies go to. */
export type AccountMailCompany = Readonly<{ brandName: string; merchantName: string; merchantAddress: string; merchantEmail: string }>;
export type AccountMailInput = Readonly<{ template: AccountMailTemplate; recipient: string; display?: MailDisplay; expiresAt?: Date; url?: URL; newEmail?: string; messageId?: string; copy: AccountMailCopy; frame: AccountMailFrame; company: AccountMailCompany }>;
export const ACCOUNT_MAIL_BOUNDARY: string;
export const ACCOUNT_MAIL_LOCALES: readonly string[];
export const ACCOUNT_MAIL_TEMPLATES: readonly AccountMailTemplate[];
export function singleRecipient(value: string): boolean;
export function normalizeMailDisplay(display?: MailDisplay): MailDisplay;
export function accountMailRuntime(): string;
export function renderAccountEmail(input: AccountMailInput): Readonly<{ subject: string; text: string; html: string }>;
export function serializeAccountMail(input: AccountMailInput, from: string): string;
