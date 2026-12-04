const PRINTABLE_ASCII = /^[\x20-\x7e]*$/u;

/**
 * The Subject as a person reads it. On the wire it is the text itself when that is printable ASCII, and RFC 2047 UTF-8
 * B-words when it holds any other character (mail-mime.ts encodeHeaderText); any other form fails the test.
 */
export function mailSubject(message: string): string {
  const header = /\r\nSubject: ([^\r]*)\r\n/u.exec(message)?.[1];
  if (header === undefined) throw new Error("EXPECTED_A_SUBJECT");
  if (!header.startsWith("=?")) {
    if (!PRINTABLE_ASCII.test(header)) throw new Error("NON_ASCII_SUBJECT_NOT_ENCODED");
    return header;
  }
  if (!/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=(?: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=)*$/u.test(header)) throw new Error("SUBJECT_NOT_RFC2047");
  const text = Buffer.concat([...header.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/gu)].map((word) => Buffer.from(word[1]!, "base64"))).toString("utf8");
  if (PRINTABLE_ASCII.test(text)) throw new Error("ASCII_SUBJECT_ENCODED");
  return text;
}

/**
 * The message with one of its base64 text parts decoded, changed and encoded again the way the producers write it, 76
 * characters to a line. Every other byte stays as it was, so a checker that refuses the result refuses the change. A
 * change that changes nothing fails the test, so a tamper case can never pass by missing its target.
 */
export function withMailPart(message: Buffer | string, kind: "plain" | "html", change: (text: string) => string): Buffer {
  const raw = Buffer.isBuffer(message) ? message.toString("utf8") : message;
  const head = `Content-Type: text/${kind}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`;
  const start = raw.indexOf(head);
  if (start < 0 || raw.indexOf(head, start + 1) >= 0) throw new Error("EXPECTED_ONE_TEXT_PART");
  const from = start + head.length, to = raw.indexOf("\r\n--", from);
  const decoded = Buffer.from(raw.slice(from, to).replace(/\r\n/g, ""), "base64").toString("utf8");
  const changed = change(decoded);
  if (changed === decoded) throw new Error("TEXT_PART_UNCHANGED");
  const encoded = (Buffer.from(changed, "utf8").toString("base64").match(/.{1,76}/g) ?? [""]).join("\r\n");
  return Buffer.from(raw.slice(0, from) + encoded + raw.slice(to), "utf8");
}

/** The message with the same change made in its plain part and in its HTML part. */
export function withMailParts(message: Buffer | string, change: (text: string) => string): Buffer {
  return withMailPart(withMailPart(message, "plain", change), "html", change);
}

/** Decode the two alternatives to assert visible copy rather than base64 artifacts. */
export function mailAlternatives(message: string): { text: string; html: string } {
  const parts = [...message.matchAll(/Content-Type: text\/(plain|html); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)];
  if (parts.length !== 2) throw new Error("EXPECTED_TWO_MAIL_ALTERNATIVES");
  return { text: Buffer.from(parts[0]![2]!.replaceAll("\r\n", ""), "base64").toString("utf8"), html: Buffer.from(parts[1]![2]!.replaceAll("\r\n", ""), "base64").toString("utf8") };
}
