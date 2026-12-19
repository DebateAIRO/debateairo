# Graphics in the report PDF: design

17 December 2026. Asked by the owner: "write the design, find some more PDF UI elements that would help people like more types of
graphs and different display ways, categorize everything, and make it on a single agent call. implement this and push straight to
origin/dev."

## Why

The report's PDF is all text. A reader who wants to know "what should I do", "how much", or "which one" has to read paragraphs to find
out. A small picture of the answer, right under the short answer, says it at a glance. The wrong picture misleads, so the picture is
chosen from the finished answer, and code throws away anything the answer does not say.

Goals: one fitting graphic near the top of the PDF, in the answer's language, with nothing in it that the answer does not say.
Non-goals: the report's web page, earlier versions, and reports on public debates (see "Limits").
What would make it a failure even if it works: a chart that looks exact about something uncertain, or decoration that repeats a number.

## The kinds, by what the reader is asking

Nineteen kinds in seven groups. The code's list is `REPORT_GRAPHIC_KINDS` in `packages/contract/src/investigation-report.ts`.

| The answer is about | Kind | What is drawn | Not for |
|---|---|---|---|
| **How much?** | `key_number` | one large figure and what it counts | a figure the answer calls doubtful |
| | `bars` | bars from zero, 2 to 6 of one measure | shares that overlap, "5 or 6 percent" |
| | `range` | a band from low to high, 1 to 5 of one measure | a single figure |
| | `people` | N dots filled out of 10, 20 or 100 | amounts, exact look-up |
| | `parts` | one strip cut into shares that make a whole | shares that overlap or leave a gap |
| **How did it change?** | `trend` | a line over 3 to 8 dates | fewer dates, different measures |
| | `change` | before and after, 1 to 3 pairs | a change with no "before" figure |
| **Which one?** | `options` | a table: 2 to 4 options, 2 to 5 things compared | options compared on one thing |
| | `ranking` | a numbered order with the reason for each place | options the answer calls equal |
| | `two_sides` | two facing columns (for and against, raises and lowers) | one-sided answers |
| **It depends** | `fork` | one condition, 2 to 4 cases and what follows | cases the answer does not spell out |
| **What do I do, and when?** | `steps` | numbered steps in order | ways to choose from |
| | `checklist` | boxes to tick, in no order | things that must be done in order |
| | `timeline` | dated points on a line | dates that only decorate |
| **What is known?** | `known` | two columns: known, not known | ordinary hedging |
| | `claims` | each claim with a tick, a wave or a cross, and why | opinions |
| **Why, and what next?** | `causes` | several causes that lead to one result | a single cause |
| | `chain` | one thing leading to the next | a loose list |
| | `outlook` | two columns: already under way, still open | a person's own plans |

`none` is always allowed: a missing graphic is better than a wrong one.

The grouping follows the Financial Times' Visual Vocabulary idea of choosing a chart by the point it makes, extended with the non-number
kinds most debate answers need (seven of nine live answers hold no usable figure, and five of nine say "it depends"). Evidence for the
parts: tables scored highest with readers of lower literacy and bars came close behind; dots out of 100 suit a share, not a look-up;
a range needs to be drawn as a range; options are best read as a table with the same rows for each option. The studies are listed in the
research notes of 16 and 17 December.

Not included, on purpose: pie and ring charts (angles are read worse than lengths), gauges and "how sure" dials (they invent a
precision the answer does not have), maps, scatter charts and flows between groups (the answers never hold the data).

## Approaches

1. **One call that picks and fills (chosen).** One small call to the report's own writer (Claude Haiku) after the story: it names the
   kind and writes the blanks, each with the words of the answer it rests on. Code checks every blank. The owner asked for one call.
2. Pick in one call, fill in a second, check in a third. Safer on paper, three times the cost and wait, and the checks that caught real
   mistakes in the tests were the ones code can make.
3. Code alone picks by rules. Cheapest, but a rule cannot tell "it depends on your rent" from a list of reasons, in 35 languages.

## How it works

- The runner writes the report as today. After the story, and only for a private debate, it makes one call at
  `INVESTIGATION_REPORT:GRAPHIC:1` with the question, the short answer, the answer, what would change it and what is still open.
- The call is tried once. A refusal, a timeout, a full budget or an unreadable reply leaves the report exactly as it is, with no graphic,
  and a log line that says why.
- At most two graphics, of different groups. The first stands under the short answer, the second after the answer's paragraphs.
- The graphics are stored inside the sealed report as an optional last member (`graphics`), so no migration is needed. The API reads them
  on their own: one it cannot read costs the graphic, never the report. Only the current version serves them.

## What code checks

A graphic that fails any check is left out whole, since a fork with one branch missing says something else.

1. Every entry carries 3 or more words copied from the text; code finds them there. No two entries rest on the same words (this catches an
   invented second branch).
2. Every digit in a title, a label or a cell stands in the text.
3. A charted figure is copied from its quote. Code reads its value; the model never gives one.
4. Figures on one scale have one unit; a range is printed as one ("90–98 percent"), whatever words joined it. Shares of a whole add up to 100 (97 to 103). A range runs from low to high. Dates on a trend and a
   timeline are in the text.
5. "About", "more than" and "less than" before a figure are put back by code (≈, >, <) when the model drops them.
6. A table has at most one cell in four empty, and it, a ranking, a claims list and two facing columns must say the overall result.
7. Counts and lengths per kind; no control or direction-changing characters; the debate's language.

The prompt also asks for the warning or exception the text gives (`caution`), because in the tests a steps graphic dropped "see a doctor
sooner if…". It is drawn under the graphic.

## How it looks

One block with a thin border, never split between pages: the title says the point (not the topic), a smaller line says what is measured,
where and when, then the drawing, then the result in bold, then the caution. One accent blue, ink and greys; no meaning is carried by
colour alone, and every figure is printed beside its mark. In a right-to-left language the whole drawing runs from the right. There are
no fixed words in the drawing, so nothing new needs translating. The "not professional advice" notice stays first on page 1.

## What was tried

Haiku answered the prompt on 36 made-up and real answers in seven languages, three times, the wording tightened after each round. It was
asked through Claude Code's own Haiku helpers, nine answers to a call, not through the site's connection to Haiku. In the last round 31
of 36 got a fitting graphic, 2 rightly got none and code refused 3 (two tables with too many empty cells, one quote not in the text). One
line was added after it: rows' names and heads in the answer's language too, since one Romanian table had two English ones.

## Limits

- Public debates' reports carry no graphic yet: the release that must stay a way back reads a public report's stored copy strictly and
  would skip a copy with a new member. It can follow once that release reads it.
- Going back to the release before this one: that release reads a private report's sealed content strictly too, so a version written with
  a graphic reads as "could not be written" there, and its person may write it again. Nothing is lost: it reads whole again once the site
  is on this release or a later one.
- The engine's seal changes (`report.graphic.v1` is appended), so the upload publishes a settings version with the new
  `engineContractHash`, as every release with a new contract does.
- A debate written before this release has no graphic until its report is written again.
- The wording of the prompt is a draft for the owner, like the report's other prompts before they were approved.
