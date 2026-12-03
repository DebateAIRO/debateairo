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

/** Decode the two alternatives to assert visible copy rather than base64 artifacts. */
export function mailAlternatives(message: string): { text: string; html: string } {
  const parts = [...message.matchAll(/Content-Type: text\/(plain|html); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)];
  if (parts.length !== 2) throw new Error("EXPECTED_TWO_MAIL_ALTERNATIVES");
  return { text: Buffer.from(parts[0]![2]!.replaceAll("\r\n", ""), "base64").toString("utf8"), html: Buffer.from(parts[1]![2]!.replaceAll("\r\n", ""), "base64").toString("utf8") };
}
