export const README_EXCLUSION_LINES = [
  "X1: Short-lived authentication challenges and enrollment state are excluded because they contain hashes or key material.",
  "X2: Outgoing-mail queues are excluded because their messages were sent and their addresses appear in account.json.",
  "X3: Authentication risk signals are excluded because disclosure would expose security detection rules.",
  "X4: Staff security and operational records are excluded because they are not consumer account data.",
  "X5: Internal key provisioning, attestations and cleanup records are excluded because their personal facts appear elsewhere.",
  "X6: Data-export bookkeeping is excluded because its events appear in activity.json and its link hash is secret.",
  "C4: Publication snapshots are excluded because the same content appears once in debates.json.",
  "C5: Internal model-run, cost, evaluation, routing and moderation records are excluded; user-facing results and each debate's model rotation record appear in debates.json. Questions an earlier version of our question check kept for staff review, if any are still held, appear in account.json with when each was kept (kept_questions).",
  "C6: Legacy run claims are excluded because their runs appear in debates.json and the claim contains a token hash.",
  "D3: Account-closure records are excluded because a closed account cannot sign in to request an export.",
  "F2: Unattributed support sessions, abuse and admission events, support keys and internal tool calls are excluded.",
  "W1: Web page texts are excluded because they are other people's published pages, kept only for the AIs to read and "
    + "deleted at the latest 30 days after the last activity; each page's link, site, title, date and read depth, its short "
    + "quotes and the readers' lines appear in debates.json, and its text_state says whether the text is still kept.",
  "W2: Search charges, keyed page-text digests and each path's quote pack are excluded: a charge is an internal cost record "
    + "(C5), a digest only checks a replay, and a pack repeats quotes that appear once in debates.json."
] as const;

export function renderReadme(): string {
  return [
    "Dialectical Engine data export",
    "",
    "README.txt — this guide and the exclusion notes.",
    "manifest.json — size, SHA-256 and record count for each other entry.",
    "your-data.html — a readable, offline summary of your account and debates.",
    "account.json — account, channels, region, age checks, erasure requests, any questions an earlier question check kept for staff review, reading level, debate visits, dig links, investigations and reserve events, and when an AI read your question before a debate, when the AIs before Start ran for you and which kind each was, the reports you made with the Report button with how each was closed and which emails we sent you about it, and your moderation notices: each statement of reasons in full, and the earlier notices we emailed. It also holds the questions you have not started yet, with your answers and paths. It also holds the public debates you upvoted, and when. It also holds each later try of a public dig's last step: which dig, which step, the try's number, whether the site or our team opened it, and when and how it ended. It also holds each report you asked to get by email, with how that ended. It also holds your \"Help us improve\" choice (on or off, and since when it is off), when you last changed it, and whether you have a debate it applies to now. It also holds the times you pressed Publish and it waited for its checks, with how each ended. It also holds each debate or dig you asked us to email you about once it has finished, with how that ended. It also holds each debate or dig of yours that we ended because it could not continue: when and why. We took all of its AI calls out of your quota. It also holds each debate you asked us to delete: which one, when you asked and how far it got.",
    "security.json — sign-in factors, sessions, identities and recovery history, whether you switched emailed sign-in codes off or on, which steps signed each session in, each passkey added after a sign-in with an emailed code, with from when it was trusted, and each browser you asked us to remember for 30 days, with when it ends and when it was last used.",
    "consents.json — legal acceptances and sensitive-data consent.",
    "debates.json — owned debates, their content status, answer versions, each debate's model rotation record and its web sources: searches, pages found, readers' lines, short quotes and pages added to researched. "
      + "Each dig is listed under the debate it was dug from (a dig of a dig under its dig), with its picks, the material it was given, "
      + "the path rewrites and updates it made and, on a public debate, which path it joined, when and how the check ended. "
      + "Digs made on someone else's public debate are listed apart, by that debate's public reference; so are digs whose own debate "
      + "was deleted, and digs made on a debate that is not yours, which name no debate. A public dig's outcome is the check's stored "
      + "result. A debate also lists the main answer's new versions its digs caused, its purpose lines, its pauses and web "
      + "plans, the Free plan's publication of it, and each version the site prepared without the details its check found, with your answers to it; and the file lists the reports on public debates you asked for or wrote. "
      + "A saved detail that can no longer be opened is listed with its content empty, and records_content_status says why.",
    "billing.json — billing profile and transactions.",
    "support.json — support sessions, cases and messages, and the help chat conversations you had while signed in that we "
      + "still keep (each is deleted 12 months after its last message): what you wrote, with the passwords, codes and keys "
      + "our filter recognises masked, and what the help chat showed you. Conversations you had while signed out are "
      + "tied to no account, so they cannot be found for an export.",
    "activity.json — account activity event types and times.",
    "",
    "Excluded records and why:",
    ...README_EXCLUSION_LINES,
    "",
    "Your date of birth is never stored.",
    "Cookie choices are stored only in your browser, never on our servers.",
    ""
  ].join("\n");
}
