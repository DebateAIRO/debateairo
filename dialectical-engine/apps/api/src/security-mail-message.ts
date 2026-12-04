import {
  companyFacts, copyOf, escapeMailHtml, mailDirectionOf, mailLocaleOf, renderMailFrame, type FrameBlock
} from "@debateai/mail-templates";
import { MAIL_SENDER_NAME, encodeHeaderText } from "./mail-mime.js";

/**
 * The password-reset and account-recovery mails: the same frame as every other mail, as HTML with a plain-text part
 * beside it, and the headers the server's mail program needs to check a mail against this renderer.
 *
 * That program lets a mail through only when rendering it again gives the same bytes. It reads the mail's links from
 * the plain part, where each stands on a line of its own, and the one moment the mail prints from `X-Mail-Instant`,
 * because the words show that moment as a person reads it and cannot be parsed back.
 */
export const SECURITY_MAIL_BOUNDARY = "dialectical-security-v1";

// A plain-text part carries no direction marks; Intl writes some into dates of right-to-left languages.
const DIRECTION_MARKS = /[؜‎‏‪-‮⁦-⁩]/g;

/**
 * A moment as a person reads it, "3 December 2026, 14:30 (UTC)". These mails know the reader's language but not their
 * time zone, so the time is UTC and says so. English and Romanian write the date, a comma, then the 24-hour time;
 * every other language joins them its own way.
 */
export function mailMoment(at: Date, catalogue: string): string {
  const tag = catalogue === "en" ? "en-GB" : catalogue;
  if (catalogue === "en" || catalogue === "ro") {
    const date = new Intl.DateTimeFormat(tag, { dateStyle: "long", timeZone: "UTC" }).format(at);
    const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(at);
    return `${date}, ${time} (UTC)`;
  }
  return `${new Intl.DateTimeFormat(tag, { dateStyle: "long", timeStyle: "short", hourCycle: "h23", timeZone: "UTC" }).format(at)} (UTC)`;
}

export type SecurityMailCopy = Readonly<{
  /** One sentence of the copy, its placeholders filled. */
  say(key: string, values?: Readonly<Record<string, string>>): string;
  paragraph(key: string, values?: Readonly<Record<string, string>>): FrameBlock;
  small(key: string, values?: Readonly<Record<string, string>>): FrameBlock;
  /** The grey box: its title's key, then its sentence's. */
  aside(titleKey: string, key: string): FrameBlock;
  /** The mail's one action, with the full link below it for a mail program where buttons fail. */
  button(labelKey: string, url: string): FrameBlock;
  /** A second, quieter action. */
  link(labelKey: string, url: string): FrameBlock;
}>;

/** The copy of one language, with the company's facts filled in. A placeholder left unfilled refuses the mail. */
export function securityMailCopy(catalogue: string): SecurityMailCopy {
  const facts = companyFacts();
  const company: Readonly<Record<string, string>> = {
    brandName: facts.tradingName, merchantName: facts.legalName,
    merchantAddress: facts.registeredOffice, merchantEmail: facts.emailGeneral
  };
  const say = (key: string, values: Readonly<Record<string, string>> = {}): string => {
    const filled = Object.entries({ ...company, ...values })
      .reduce((text, [name, value]) => text.split(`{${name}}`).join(value), copyOf(catalogue, key));
    if (/\{[A-Za-z][A-Za-z0-9_]*\}/.test(filled)) throw new TypeError("SECURITY_MAIL_COPY_UNFILLED");
    return filled;
  };
  const words = (key: string, values?: Readonly<Record<string, string>>) => {
    const text = say(key, values);
    return { text, html: escapeMailHtml(text) };
  };
  return Object.freeze({
    say,
    paragraph: (key, values) => ({ kind: "paragraph", ...words(key, values) }),
    small: (key, values) => ({ kind: "small", ...words(key, values) }),
    aside: (titleKey, key) => ({ kind: "aside", title: say(titleKey), ...words(key) }),
    button: (labelKey, url) => ({ kind: "button", label: say(labelKey), url, fallback: say("auth.acc.button") }),
    link: (labelKey, url) => ({ kind: "link", label: say(labelKey), url })
  });
}

function base64Lines(value: string): string {
  return (Buffer.from(value, "utf8").toString("base64").match(/.{1,76}/g) ?? [""]).join("\r\n");
}

/**
 * The whole message. `messageId` is the part between the angle brackets. `instant` is the one moment the mail prints
 * (a link's end, or the end of a safety wait), or null for a mail that prints none.
 */
export function buildSecurityMailMessage(input: Readonly<{
  from: string; to: string; catalogue: string; messageId: string; instant: Date | null;
  copy: SecurityMailCopy; subject: string; preheader: string; headline: string; blocks: ReadonlyArray<FrameBlock>;
}>): string {
  const framed = renderMailFrame({
    language: input.catalogue, direction: mailDirectionOf(mailLocaleOf(input.catalogue)),
    subject: input.subject, preheader: input.preheader, brand: companyFacts().tradingName, headline: input.headline,
    blocks: input.blocks, footer: [input.copy.say("mail.common.footerHelp"), input.copy.say("mail.common.footerCompany")]
  });
  // Each link stays on a line of its own, ended by CRLF: the mail program reads the links from the plain part.
  const text = framed.text.replace(DIRECTION_MARKS, "").replace(/\r?\n/g, "\r\n");
  const html = framed.html.replace(/\r?\n/g, "\r\n");
  const part = (kind: "plain" | "html", content: string): string => [
    `--${SECURITY_MAIL_BOUNDARY}`, `Content-Type: text/${kind}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", base64Lines(content)
  ].join("\r\n");
  return [
    `From: ${MAIL_SENDER_NAME} <${input.from}>`,
    `To: ${input.to}`,
    `Subject: ${encodeHeaderText(input.subject)}`,
    // A reply reaches a person at the support address; the sender itself is read by nobody.
    `Reply-To: ${companyFacts().emailGeneral}`,
    `Message-ID: <${input.messageId}>`,
    `Content-Language: ${input.catalogue}`,
    ...(input.instant === null ? [] : [`X-Mail-Instant: ${input.instant.getTime()}`]),
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${SECURITY_MAIL_BOUNDARY}"`,
    "",
    part("plain", text),
    part("html", html),
    `--${SECURITY_MAIL_BOUNDARY}--`,
    ""
  ].join("\r\n");
}
