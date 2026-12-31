# Debate languages on the public list (2026-12-11)

## What V asked for

V chose draft B (the chip rail) from the five language-filter drafts on the Superdesign canvas ("Public debates: language
filter"). Their words:

> Default language will be the selected language the user has. Debates will be filtered by language upon being saved in the
> database. Each user will see their own language + whatever language they add. It should be made obvious that the debates are
> different debates, not the same ones translated.

V's answers on 2026-12-11:
- Build on the shared checkout, on a branch cut from origin/dev. No worktree. Ship it to origin/dev. Direct pushes to dev are
  refused, so this goes through a PR to dev with auto-merge.
- Keep the languages a reader adds in a cookie.

## What it does

- **Where it shows.** On the Debates library (`/`) public tab, a row of chips sits between the tabs and the cards.
- **The reader's own chip.** The first chip is the reader's site language: the language picked in the language menu, held in
  the `debateai.locale` cookie, with en-US and en-GB counted as English. This chip is always on and has no remove button.
  - **Changed on 2026-12-30 (V).** The chip is on at first and can be taken off like any other, so a reader can look at one
    language that is not theirs, or take every language off and choose again. Off, it stays first in the row, outlined, and one
    press puts it back. The cookie then starts with that language after a hyphen (`-en.de`, or `-en` alone); the mark counts only
    while that language is the reader's site language. With no language on, the list shows no debates and one line asks the
    reader to choose a language.
- **Added chips.** Each language the reader adds is a chip with a remove button.
  - "Add a language" opens a small searchable list.
  - The list shows first the languages that have public debates, with their counts, then the other site languages.
  - The added languages are kept in a new cookie, `debateai.debateLanguages`, for one year.
- **Counts and filtering.** Every chip says how many public debates exist in its language. The list shows only debates in the
  chips' languages, newest first. The count beside the tabs still counts the rows on screen.
- **Different debates, not translations.** Three things say it:
  1. A line under the chips: each language has its own debates, asked by people who write in it, and they are not
     translations of one another.
  2. Each card names its language in its quiet line, and its question carries that `lang`.
  3. An empty list names the languages it looked in.
- **Pages left as they are.** The signed-out landing's five-debate list stays unfiltered.

## Where the language comes from: the database

- **Already saved.** Every debate's language is saved in the database when the debate is made, in
  `core.run.argument_language_tag`. Since 2026-10-13 the question-language check sets it; before that a guess did.
- **The filter.** The filter reads that saved language (its first part, so `pt-BR` counts as `pt`) when it reads the list.
  Nothing is translated or guessed when the list is read.
- **The step.** Migration 0249 is an expand step that adds two read functions next to 0232's list. It changes no table, no
  trigger and no earlier function:
  - `serve.read_public_listing_languages()`: each language that has public debates not held by moderation, with its count.
  - `serve.read_public_listing_in(languages, limit, offset)`: one page of the list in those languages, each row with its
    language, and the total in those languages.
- **Why not a stored column.** Storing the language as a column of `serve.public_listing` would mean replacing 0232's trigger
  function. The release rules allow that only in a drained step, with nothing running during the upload.
- **Cost.** The two reads join the public list to `core.run` by its key. Their cost grows with the number of public debates,
  not with all debates. A drained step can store the column later if the site grows past that.
- **Language not known.** A debate whose language is `und` counts under its own entry, "Language not recognised", in the
  Add list. It is never shown under a language it was not asked in.

## Contract and API

- `GET /v1/public/debates` takes an optional `languages=en,ro` parameter.
  - It accepts at most 12 codes, each two or three lowercase letters, or `und`.
  - Anything else is refused as `MALFORMED_REQUEST`.
- With the parameter, the answer adds `languages: [{ code, total }]`, and each item adds `language`.
- Without it, the answer is the same as today, so the landing reads as before.
- Both new fields are optional in the contract.

## Legal copy, because of the new cookie

- **The cookie.** `debateai.debateLanguages`:
  - It is a cookie written by the browser and read by the server, as `debateai.locale` is.
  - Its purpose: "Remembers the other languages you added to the list of public debates, so it keeps showing debates in them."
  - Its lifetime is 1 year.
- **Counts.** The cookie counts change from 13 cookies to 14, and from 21 items to 22, in every place that states them in all
  35 languages: the cookie bar, the cookie list, the Privacy Policy §13 intro, and the support-chat article.
- **New row.** Privacy Policy §13 gains one row after the device cookie.
- **Version.** The Privacy Policy stays version 1.0, which is not yet public. The archive copies are replaced, as with the
  device cookie on 2026-12-04.
- **V's sign-off.** V signed the support-chat article pair on 2026-11-18. The changed article needs V's sign-off again.

## Not in this change

- An "all languages" chip. V's rule is "their own language + whatever language they add".
- Filtering the landing's list.
- A per-account list of languages: V chose the cookie.
