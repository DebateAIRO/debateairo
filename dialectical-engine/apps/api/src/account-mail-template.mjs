// Task9 revision: canonical account-mail contract with consumer recovery purposes. Dependency-free: an immutable copy
// is reviewed beside the preview wrapper; it never imports mutable app/config code.
// The copy is the caller's, `input.copy(key)`; so are the look, `input.frame(...)` (renderMailFrame, the one frame of
// every mail), and the company facts, `input.company`. This file prints no sentence of its own.
export const ACCOUNT_MAIL_BOUNDARY = 'dialectical-account-v1';
export const ACCOUNT_MAIL_LOCALES = Object.freeze(['bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt','mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi','ar','he','tr','en-US','en-GB']);
export const ACCOUNT_MAIL_TEMPLATES = Object.freeze(['verification-v1','recovery-v1','security-scheduled-v1','security-cancelled-v1','security-completion-v1','email-change-confirm-v1','email-change-notice-v1','email-change-unavailable-v1','consumer-recovery-v1','security-method-changed-v1','security-codes-regenerated-v1','security-recovery-proved-v1','security-recovery-completed-v1','security-recovery-code-used-v1','security-new-sign-in-v1']);
// What each template prints under its headline, top to bottom. A slot's copy key is auth.acc.<template>.<slot>; a name
// with a dot in it is a shared key, read whole. 'paragraph' and 'small' are sentences; 'button' is the template's one
// link, under the label `action`; 'aside' is the grey box that says what to do when the mail was not expected, with its
// title's key first. Every template also reads .subject and .preheader.
const P = slot => Object.freeze(['paragraph', slot]), S = slot => Object.freeze(['small', slot]);
const BUTTON = Object.freeze(['button', 'action']);
const ASKED = Object.freeze(['aside', 'mail.common.notAsked', 'aside']), YOU = Object.freeze(['aside', 'mail.common.notYou', 'aside']);
const ACCOUNT_MAIL_SHAPE = Object.freeze({
  'verification-v1': [P('body'), BUTTON, S('validity'), Object.freeze(['aside', 'asideTitle', 'aside'])],
  'recovery-v1': [P('body'), BUTTON, S('validity'), ASKED],
  'email-change-confirm-v1': [P('body'), BUTTON, S('validity'), ASKED],
  // The old address is told so that its owner can stop a change they did not make: the one button cancels it.
  'email-change-notice-v1': [P('body'), P('stays'), YOU, BUTTON],
  'email-change-unavailable-v1': [P('body'), P('nothing'), P('signIn'), YOU],
  'consumer-recovery-v1': [P('body'), BUTTON, S('validity'), S('noCode'), ASKED],
  'security-method-changed-v1': [P('body'), P('fine'), YOU],
  'security-codes-regenerated-v1': [P('body'), S('never'), YOU],
  'security-recovery-proved-v1': [P('body'), P('signedOut'), YOU],
  'security-recovery-code-used-v1': [P('body'), YOU],
  'security-new-sign-in-v1': [P('body'), P('fine'), YOU],
  'security-recovery-completed-v1': [P('body'), P('old'), YOU],
  'security-scheduled-v1': [P('body'), P('cancel'), YOU],
  'security-cancelled-v1': [P('body'), YOU],
  'security-completion-v1': [P('body'), P('thanks'), YOU]
});
// The templates whose headline is a sentence of its own (.headline); the others open with their subject.
const OWN_HEADLINE = Object.freeze(['verification-v1', 'email-change-confirm-v1', 'email-change-unavailable-v1', 'consumer-recovery-v1', 'security-codes-regenerated-v1', 'security-new-sign-in-v1']);
// The name an inbox shows as the sender: the product's, as on every other mail (mail-mime.ts MAIL_SENDER_NAME).
const ACCOUNT_MAIL_SENDER_NAME = 'Dialectical Engine';
const invalid = () => { throw new TypeError('MAIL_INPUT_INVALID'); };
export function singleRecipient(value) {
  return typeof value === 'string' && value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(value) && !/[,;\u0000-\u001f\u007f]/.test(value);
}
export function normalizeMailDisplay(display = { locale: 'en', timeZone: null }) {
  if (!display || !ACCOUNT_MAIL_LOCALES.includes(display.locale)) invalid();
  let timeZone = null;
  if (typeof display.timeZone === 'string' && display.timeZone.length <= 128 && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(display.timeZone)) {
    try { timeZone = new Intl.DateTimeFormat('en', { timeZone: display.timeZone }).resolvedOptions().timeZone; } catch { /* Explicit UTC fallback. */ }
  }
  return Object.freeze({ locale: display.locale, timeZone });
}
export function accountMailRuntime() {
  return ['node','icu','tz','cldr','unicode'].map(key => `${key}=${process.versions[key] ?? 'unavailable'}`).join(';');
}
function expiryDate(value) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) invalid();
  return value;
}
// A moment as a person reads it: "3 December 2026, 14:30 (GMT+2)". English writes the day first, a comma, then the
// 24-hour time, as the pages do; every other language joins its date and time its own way. The offset in brackets is
// written the same in every language, so the moment can always be worked out.
function localExpiry(date, display) {
  const timeZone = display.timeZone ?? 'UTC', at = expiryDate(date);
  const english = /^en(?:-|$)/.test(display.locale), locale = english ? 'en-GB' : display.locale;
  const shared = { timeZone, calendar: 'gregory', numberingSystem: 'latn' };
  const offset = timeZone === 'UTC' ? 'UTC'
    : new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? timeZone;
  const when = english
    ? `${new Intl.DateTimeFormat(locale, { ...shared, dateStyle: 'long' }).format(at)}, ${new Intl.DateTimeFormat(locale, { ...shared, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)}`
    : new Intl.DateTimeFormat(locale, { ...shared, dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' }).format(at);
  return `${when} (${offset})`;
}
// The catalogue code of a display locale (catalogLocale, R-07): the two English entries share the English copy.
function catalogCode(locale) {
  return locale === 'en-US' || locale === 'en-GB' ? 'en' : locale;
}
function credentialUrl(value, path, fragment) {
  if (!(value instanceof URL) || value.protocol !== 'https:' || value.username || value.password || value.search || value.pathname !== path || !fragment.test(value.hash)) invalid();
  return value.href;
}
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
}
// One copy value, read once: a missing or empty value refuses the mail, so no sentence is ever printed blank.
function readCopy(copyOfKey, key) {
  const text = copyOfKey(key);
  if (typeof text !== 'string' || text === '') throw new TypeError('MAIL_COPY_MISSING');
  return text;
}
// The placeholders of one copy sentence: the mail's own ({recipient}, {expiry}, {newEmail}) and the company's
// ({brandName}, {merchantName}, {merchantAddress}, {merchantEmail}). A placeholder without a value refuses the mail.
function fillCopy(text, values) {
  return text.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (!Object.hasOwn(values, name) || values[name] === undefined || values[name] === null) invalid();
    return values[name];
  });
}
// The company facts a mail prints, given by the caller because this file reads no configuration of its own.
function companyOf(company) {
  const names = ['brandName', 'merchantName', 'merchantAddress', 'merchantEmail'];
  if (!company || names.some(name => typeof company[name] !== 'string' || company[name] === '' || /[\u0000-\u001f\u007f]/.test(company[name]))) invalid();
  if (!singleRecipient(company.merchantEmail)) invalid();
  return company;
}
// R-33: a plain-text part carries no bidi control character (`dir` changes only the HTML). Intl writes the Hebrew offset
// of an expiry with U+200E marks; the HTML keeps them, and the plain part is stripped where it is joined (T-N6).
const BIDI_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/g;
function plainPartText(value) { return value.replace(BIDI_CONTROLS, ''); }
export function renderAccountEmail(input) {
  if (!input || !ACCOUNT_MAIL_TEMPLATES.includes(input.template) || typeof input.recipient !== 'string' || input.recipient.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(input.recipient) || /[,;\u0000-\u001f\u007f]/.test(input.recipient) || typeof input.copy !== 'function' || typeof input.frame !== 'function') invalid();
  const display = normalizeMailDisplay(input.display);
  const copyOfKey = input.copy;
  const language = catalogCode(display.locale);
  const direction = language === 'ar' || language === 'he' ? 'rtl' : 'ltr';
  const expiry = input.template === 'email-change-unavailable-v1' ? null : localExpiry(input.expiresAt, display);
  const company = companyOf(input.company);
  const values = { recipient: input.recipient, expiry, newEmail: input.newEmail, ...company };
  let link = null;
  switch (input.template) {
    case 'verification-v1':
      link = credentialUrl(input.url, '/verify-email', /^#token=[A-Za-z0-9_-]{43}$/);
      break;
    case 'consumer-recovery-v1':
      link = credentialUrl(input.url, '/recover', /^#token=[A-Za-z0-9_-]{43}$/);
      break;
    case 'recovery-v1':
      link = credentialUrl(input.url, '/verify-recovery-email', /^#token=[A-Za-z0-9_-]{43}$/);
      break;
    case 'email-change-confirm-v1':
      link = credentialUrl(input.url, '/settings', /^#email-change=confirm&token=[A-Za-z0-9_-]{43}$/);
      break;
    case 'email-change-notice-v1':
      if (!singleRecipient(input.newEmail)) invalid();
      link = credentialUrl(input.url, '/settings', /^#email-change=cancel&token=[A-Za-z0-9_-]{43}$/);
      break;
    default:
      break;
  }
  const keyOf = slot => slot.includes('.') ? slot : `auth.acc.${input.template}.${slot}`;
  const say = slot => fillCopy(readCopy(copyOfKey, keyOf(slot)), values);
  // A sentence for both parts. In the HTML the moment is marked with the language its numbers and month are written in.
  const words = slot => {
    const text = say(slot), safe = escapeHtml(text);
    return { text, html: expiry === null ? safe : safe.replace(escapeHtml(expiry), `<span lang="${escapeHtml(display.locale)}">${escapeHtml(expiry)}</span>`) };
  };
  const subject = say('subject');
  const blocks = ACCOUNT_MAIL_SHAPE[input.template].map(([kind, first, second]) => {
    if (kind === 'button') return link === null ? invalid() : { kind, label: say(first), url: link, fallback: readCopy(copyOfKey, 'auth.acc.button') };
    if (kind === 'aside') return { kind, title: say(first), ...words(second) };
    return { kind, ...words(first) };
  });
  const framed = input.frame({
    language, direction, subject, preheader: say('preheader'), brand: company.brandName,
    headline: OWN_HEADLINE.includes(input.template) ? say('headline') : subject,
    blocks, footer: [say('mail.common.footerHelp'), say('mail.common.footerCompany')]
  });
  if (!framed || typeof framed.text !== 'string' || typeof framed.html !== 'string') invalid();
  // The plain part keeps each link on a line of its own, ended by CRLF: the mail program reads the one link from there.
  const text = plainPartText(framed.text).replace(/\r?\n/g, '\r\n');
  const html = framed.html.replace(/\r?\n/g, '\r\n');
  return Object.freeze({ subject, text, html });
}
function base64Lines(value) {
  return Buffer.from(value, 'utf8').toString('base64').match(/.{1,76}/g).join('\r\n');
}
// C16 (V-24): the same rule as mail-mime.ts encodeHeaderText (ASCII unchanged; RFC 2047 B-words). Copied, not imported:
// this file is a dependency-free byte copy beside the v5 wrapper.
function encodeHeaderText(value) {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words = [];
  let chunk = '';
  for (const character of value) {
    if (Buffer.byteLength(chunk + character, 'utf8') > 45) { words.push(chunk); chunk = ''; }
    chunk += character;
  }
  if (chunk !== '') words.push(chunk);
  return words.map(word => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`).join(' ');
}
export function serializeAccountMail(input, from) {
  if (!input || !singleRecipient(input.recipient)) invalid();
  if (typeof from !== 'string' || !/^noreply@[A-Za-z0-9.-]+$/.test(from)) invalid();
  const mail = renderAccountEmail(input), display = normalizeMailDisplay(input.display);
  const security = input.template.startsWith('security-');
  if (security && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.messageId ?? '')) invalid();
  if (!security && input.messageId !== undefined) invalid();
  const headers = [`From: ${ACCOUNT_MAIL_SENDER_NAME} <${from}>`, `To: ${input.recipient}`, ...(security ? [`Message-ID: <${input.messageId}@debateai.local>`] : []), `Subject: ${encodeHeaderText(mail.subject)}`, `Reply-To: ${companyOf(input.company).merchantEmail}`, `Content-Language: ${catalogCode(display.locale)}`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${ACCOUNT_MAIL_BOUNDARY}"`, `X-Account-Template: ${input.template}`, `X-Account-Expires: ${input.template === 'email-change-unavailable-v1' ? 'none' : expiryDate(input.expiresAt).getTime()}`, `X-Account-Locale: ${display.locale}`, `X-Account-Time-Zone: ${display.timeZone ?? 'UTC'}`, `X-Account-Runtime: ${accountMailRuntime()}`, ...(input.template === 'email-change-notice-v1' ? [`X-Account-New-Email: ${input.newEmail}`] : [])];
  const part = (kind, copy) => [`--${ACCOUNT_MAIL_BOUNDARY}`, `Content-Type: text/${kind}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', base64Lines(copy)].join('\r\n');
  return [...headers, '', part('plain', mail.text), part('html', mail.html), `--${ACCOUNT_MAIL_BOUNDARY}--`, ''].join('\r\n');
}
