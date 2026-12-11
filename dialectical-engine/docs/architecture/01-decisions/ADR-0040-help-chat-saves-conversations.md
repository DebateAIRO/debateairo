# ADR-0040 — The help chat saves its conversations, encrypted, for 12 months

**Status: Proposed.** It replaces items 4 and 5 of ADR-0039; the rest of ADR-0039 stands.

| Field | Value |
|---|---|
| **Date** | 2026-12-11 |
| **Number** | `0040` was the first free number on `dev` when this was written. If another branch merges an `ADR-0040` first, this file is renumbered at its merge. |

## Context

Since migration 0129 the help chat ("support chat") kept nothing: the API's support role holds no INSERT on the old
conversation tables of schema `support`, and the limits count in the API's memory only (ADR-0039, items 4 and 5). A
person who wrote to us after using the chat had to repeat everything, and nobody on the team could see what the chat
had told them.

The owner decided that every conversation is saved, encrypted at rest, and kept 12 months from its last message; that
the Owner, and team members the Owner allows, can read it on the Team page, each opening written in the staff audit
trail; and that the chat's notice says so, with a link to the Privacy Policy. Handing a conversation to a person is not
built now, but the storage must make it possible later.

## Decision

1. **A conversation is saved as turns.** Each answered exchange is two turns: what the person wrote, after the
   masking filter the browser also applies (`redactSupportText`), and what the Helper showed (its text, the ids of
   its sources and actions, its link). The filter masks what it recognises: a value written after an English or
   Romanian label for a password, code or key, six-digit codes, and long key-like runs (prefixed keys, three-part
   tokens, 32 or more letters and digits in a row). It does not catch every password, and the texts say so. Each turn
   is sealed under the conversation's own data key; the key is stored wrapped by the support master key, so key
   rotation and the coverage check include it. Beside each turn's time, its reply kind (the outcome, for example
   `ANSWER_GROUNDED` or `REFUSE_ZONE`) is stored unencrypted.
2. **A message answered with help numbers leaves nothing.** A message recognised as a crisis, by the fixed phrase
   list or, when the model is asked, by its crisis mark, is not saved, nor its reply, nor that it happened. Nothing
   more is promised: a message that neither recognises is saved like any other. A message refused before the chat's limiter admits it (country,
   malformed, too long, switched off, rate limit) is not saved either, so a flood cannot write rows without limit.
3. **A new schema, `support_chat`, reached only through SECURITY DEFINER functions.** Nothing is added to schema
   `support`: its old tables stay empty with INSERT revoked, and its privilege counts stay as the previous release
   checks them. The API's support role holds EXECUTE on the writer functions and no table privilege.
4. **The browser holds a bearer token, not an id.** The server issues a 43-character token on the first saved exchange
   and keeps only its digest. The browser sends it back in the request body and holds it, with the conversation's
   8-character reference, in React state only: never in storage, a URL or a log. A reload starts a new conversation.
   An unknown or expired token, or one that belongs to another owner, silently starts a new conversation; a
   conversation started signed out is never attached to an account.
5. **Kept 12 months from the last message.** The period is fixed in the database function that deletes older
   conversations, which the API runs once a day. It is not driven by the `support_retention_*` settings, which allow
   `keep`.
6. **Saving never blocks the answer.** The write has a short bound; if it fails, the person still gets the reply, the
   browser keeps the token it holds, and one code-only line is logged.
7. **Readers are named and audited.** Reading a conversation on the Team page goes through the staff mutation intent
   and audit trail, as reading AI work does; a reader is a separate permission the Owner gives and takes back.
8. **Account closing and export include it.** Closing an account deletes the conversations tied to it; the data export
   includes them. A conversation had while signed out is tied to no account and is deleted after 12 months.

## Consequences

- The Privacy Policy, the Terms, the help articles and the chat's notice no longer say the chat keeps nothing.
- Backups hold saved conversations, and the wrapped keys, for as long as the backups row of the Privacy Policy says.
  Deleting a conversation's key in the live service does not make a backup copy unreadable.
- A future hand-over to a person can read the saved turns of one conversation by its reference.

## Alternatives rejected

- **Reusing the tables of schema `support`.** Their guards refuse a mix of live and destroyed sessions per owner, they
  can never delete rows, and any new grant there stops the previous release from starting.
- **Keeping the token in session storage.** It would survive a reload, but a bearer resting on disk for the life of a
  tab is the risk the browser storage rules were written against.
- **Driving the period from `support_retention_policy`.** That setting allows `keep`, which would make the published
  12 months untrue.
