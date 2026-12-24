import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * The words of the ticked list, its linked paths, the joined words' box and the bar under them, letter for letter in English and in Romanian, so a
 * change to one of them is made on purpose, here too. Every other language has the same words of its own.
 */

const MESSAGES = resolve("apps/ui/messages");
const read = (locale: string) => JSON.parse(readFileSync(resolve(MESSAGES, locale, "v4.json"), "utf8")) as Record<string, string>;
const under = (locale: string, prefix: string) =>
  Object.fromEntries(Object.entries(read(locale)).filter(([key]) => key.startsWith(prefix)).map(([key, text]) => [key.slice(prefix.length), text]));

const LETTER_FOR_LETTER: readonly string[] = ["en", "ro"];
const placeholders = (text: string): string[] => [...text.matchAll(/\{[^}]*\}/gu)].map(([name]) => name).sort();
/** English, Romanian; null: a plural form English does not have. */
type Words = Readonly<Record<string, readonly [string | null, string]>>;
const PICK: Words = {
  "intro": ["Every ticked path is investigated on its own. To make two into one path, link them.", "Fiecare cale bifată este cercetată separat. Ca să faceți o singură cale din două, legați-le."],
  "digIntro": ["Tick the cards you want the AIs to dig into. Each one is its own path. To make two into one path, link them.", "Bifați cardurile pe care vreți să le aprofundeze modelele de IA. Fiecare este o cale separată. Ca să faceți o singură cale din două, legați-le."],
  "first": ["Tick the first", "Bifați primele"],
  "clear": ["Clear all", "Debifați tot"],
  "link": ["Link", "Legați"],
  "linkHere": ["Link here", "Legați aici"],
  "overlaps": ["Overlaps with “{title}”", "Se suprapune cu „{title}”"],
  "prompt": ["Tap the path that goes with “{title}”.", "Atingeți calea care merge cu „{title}”."],
  "free": ["Linking is free. You can take them apart again.", "Legarea este gratuită. Le puteți desface oricând."],
  "linked.one": ["{count} linked, investigated as one path", "{count} legate, cercetate ca o singură cale"],
  "linked.few": [null, "{count} legate, cercetate ca o singură cale"],
  "linked.other": ["{count} linked, investigated as one path", "{count} legate, cercetate ca o singură cale"],
  "linkMore": ["Link one more", "Mai legați una"],
  "takeOut": ["Take out", "Scoateți"],
  "takeApart": ["Take apart", "Desfaceți"],
  "full": ["Your plan allows up to {max} paths, and you have {ticked}. To add “{title}”, untick another path, or link it to one you ticked: linked paths count as one.", "Planul dumneavoastră permite cel mult {max} căi și aveți deja {ticked}. Ca să adăugați „{title}”, debifați altă cale sau legați-o de una bifată: căile legate se numără ca una singură."],
  "ownFull": ["A path links up to 4 cards or views of your own.", "O cale poate lega cel mult 4 carduri sau opinii proprii."],
  "ownTwice": ["This path is already on the list.", "Această cale este deja pe listă."],
  "write": ["Write the joined path", "Scrieți calea unită"],
  "writeCost": ["An AI writes the joined path, and you can change it. That counts on your quota.", "Un model de IA scrie calea unită, iar dumneavoastră o puteți schimba. Acest pas se scade din cotă."],
  "writing.one": ["An AI is writing one path from these {count}…", "Un model de IA scrie o singură cale din aceste {count}…"],
  "writing.few": [null, "Un model de IA scrie o singură cale din aceste {count}…"],
  "writing.other": ["An AI is writing one path from these {count}…", "Un model de IA scrie o singură cale din aceste {count}…"],
  "joined": ["The joined path", "Calea unită"],
  "byAi": ["Written by an AI. Check it against the paths above, and change anything you like.", "Scrisă de un model de IA. Comparați-o cu căile de mai sus și schimbați orice doriți."],
  "question": ["What the AIs will look into", "Ce vor cerceta modelele de IA"],
  "byYou": ["Changed by you.", "Schimbată de dumneavoastră."],
  "back": ["Back to the AI's words", "Reveniți la formularea modelului de IA"],
  "changed.linked": ["“{title}” was linked after this was written, so these words may miss it.", "S-a legat „{title}” după ce textul a fost scris, așa că poate lipsi din el."],
  "changed.takenOut": ["“{title}” was taken out after this was written, so these words may still include it.", "S-a scos „{title}” după ce textul a fost scris, așa că poate apărea încă în el."],
  "changed.other": ["The linked paths changed after this was written.", "Căile legate s-au schimbat după ce s-a scris textul."],
  "again": ["Write it again", "Scrieți-o din nou"],
  "counts": ["That counts on your quota.", "Acest pas se scade din cotă."],
  "againReplaces": ["That counts on your quota and replaces your words.", "Acest pas se scade din cotă și înlocuiește textul dumneavoastră."],
  "replaces": ["This replaces your words.", "Acest pas înlocuiește textul dumneavoastră."],
  "keep": ["Keep these words", "Păstrați acest text"],
  "failed": ["The AI could not write it this time. It tries again when you start. If that fails too, the paths are still looked into together, each in its own words.", "Modelul de IA nu a reușit să o scrie de data aceasta. Va încerca din nou când porniți. Dacă nu reușește nici atunci, căile sunt totuși cercetate împreună, fiecare cu propriile cuvinte."],
  "failedKept": ["The AI could not write it this time. Your words are kept.", "Modelul de IA nu a reușit să o scrie de data aceasta. Textul dumneavoastră a rămas neschimbat."],
  "tryAgain": ["Try again", "Încercați din nou"],
  "self": ["Write it myself", "O scriu eu"],
  "empty": ["Write a few words here, or press “Back to the AI's words”.", "Scrieți aici câteva cuvinte sau apăsați „Reveniți la formularea modelului de IA”."],
  "digPaths.one": ["You will dig into 1 path: {names}.", "Veți aprofunda o cale: {names}."],
  "digPaths.few": [null, "Veți aprofunda {count} căi: {names}."],
  "digPaths.other": ["You will dig into {count} paths: {names}.", "Veți aprofunda {count} de căi: {names}."],
  "a11y.paths": ["Paths", "Căi"],
  "a11y.cards": ["Cards", "Carduri"],
  "a11y.first": ["Tick the first {n} paths only", "Bifați doar primele {n} căi"],
  "a11y.link": ["Link “{title}” with another path", "Legați „{title}” cu altă cale"],
  "a11y.cancel": ["Cancel linking “{title}”", "Renunțați la legarea căii „{title}”"],
  "a11y.takeOut": ["Take “{title}” out and make it its own path", "Scoateți „{title}” și faceți din ea o cale separată"],
  "a11y.remove": ["Remove your path “{title}”", "Eliminați calea dumneavoastră „{title}”"],
  "a11y.linkWith": ["Link “{from}” with “{title}”.", "Legați „{from}” cu „{title}”."],
  "a11y.notTicked": ["Not ticked yet.", "Încă nebifată."],
  "a11y.overlaps": ["They overlap.", "Se suprapun."],
  "a11y.linked": ["Path {n}, one path made of {titles}", "Calea {n}, o singură cale formată din {titles}"],
  "a11y.takeApart": ["Take apart {titles}", "Desfaceți {titles}"],
  "say.none": ["No paths.", "Nicio cale."],
  "say.total.one": ["{count} path in all.", "{count} cale în total."],
  "say.total.few": [null, "{count} căi în total."],
  "say.total.other": ["{count} paths in all.", "{count} de căi în total."],
  "say.ticked": ["Ticked: {title}, path {n}. {total}", "Bifată: {title}, calea {n}. {total}"],
  "say.unticked": ["Unticked: {title}. {total}", "Debifată: {title}. {total}"],
  "say.linked": ["Linked: {titles} are now one path, number {n}. {total}", "Legate: {titles} sunt acum o singură cale, numărul {n}. {total}"],
  "say.apart": ["Taken apart: {titles} are separate paths again. {total}", "Desfăcute: {titles} sunt din nou căi separate. {total}"],
  "say.takenOut": ["“{title}” is its own path again. {total}", "„{title}” este din nou o cale separată. {total}"],
  "say.cancelled": ["Linking cancelled.", "Ați renunțat la legare."],
  "say.cleared": ["All cleared.", "Ați debifat tot."],
  "say.removed": ["Your path was removed.", "Calea dumneavoastră a fost eliminată."],
  "say.writing": ["An AI is writing one path from {titles}.", "Un model de IA scrie o singură cale din {titles}."],
  "say.written": ["Written: {title}. {question} You can change it.", "S-a scris: {title}. {question} O puteți schimba."],
  "say.outOfDate": ["The joined path is out of date.", "Calea unită nu mai este la zi."],
  "say.back": ["The AI's words are back.", "A revenit formularea modelului de IA."],
  "say.kept": ["Kept as your words.", "Textul rămâne așa, ca formulare a dumneavoastră."],
};

const BAR: Words = {
  "paths.one": ["You will investigate 1 path: {names}.", "Veți cerceta o cale: {names}."],
  "paths.few": [null, "Veți cerceta {count} căi: {names}."],
  "paths.other": ["You will investigate {count} paths: {names}.", "Veți cerceta {count} de căi: {names}."],
  "together": ["{names} together", "{names} împreună"],
  "room.one": ["room for 1 more", "mai este loc pentru una"],
  "room.few": [null, "mai este loc pentru {count}"],
  "room.other": ["room for {count} more", "mai este loc pentru {count}"],
  "full": ["all {count} places are taken", "toate cele {count} locuri sunt ocupate"],
  "over.one": ["1 too many", "una în plus"],
  "over.few": [null, "{count} în plus"],
  "over.other": ["{count} too many", "{count} în plus"],
  "none": ["Nothing ticked yet. Tick at least one path to start.", "Încă nu ați bifat nimic. Bifați cel puțin o cale ca să începeți."],
  "overLine.one": ["Your plan allows up to {max}. To start, untick 1 or link some together.", "Planul dumneavoastră permite cel mult {max}. Ca să începeți, debifați una sau legați unele între ele."],
  "overLine.few": [null, "Planul dumneavoastră permite cel mult {max}. Ca să începeți, debifați {count} sau legați unele între ele."],
  "overLine.other": ["Your plan allows up to {max}. To start, untick {count} or link some together.", "Planul dumneavoastră permite cel mult {max}. Ca să începeți, debifați {count} sau legați unele între ele."],
  "written.one": ["The joined path is written when you start. That counts on your quota.", "Calea unită se scrie când porniți. Acest pas se scade din cotă."],
  "written.few": [null, "Cele {count} căi unite se scriu când porniți. Acest pas se scade din cotă."],
  "written.other": ["{count} joined paths are written when you start. That counts on your quota.", "Cele {count} de căi unite se scriu când porniți. Acest pas se scade din cotă."],
  "writesFirst": ["First, an AI writes the joined path.", "Mai întâi, un model de IA scrie calea unită."],
  "startsOver": ["The list starts over. Only the paths you wrote stay.", "Lista o ia de la capăt. Rămân doar căile scrise de dumneavoastră."],
};

describe.each([["the ticked list", "v4.pick.", PICK], ["the bar", "v4.start.ticked.", BAR]] as const)("the words of %s", (_name, prefix, WORDS) => {
  const pick = (locale: string) => under(locale, prefix);

  it("are these in English and in Romanian", () => {
    expect(pick("en")).toEqual(Object.fromEntries(Object.entries(WORDS).flatMap(([key, [en]]) => en === null ? [] : [[key, en]])));
    expect(pick("ro")).toEqual(Object.fromEntries(Object.entries(WORDS).map(([key, [, ro]]) => [key, ro])));
  });

  it("quote with the site's curly marks", () => {
    for (const [key, [en, ro]] of Object.entries(WORDS)) {
      expect(en ?? "", key).not.toContain('"');
      expect(ro, key).not.toMatch(/["“]/u);
    }
  });

  it.each(readdirSync(MESSAGES).filter((locale) => /^[a-z]{2}$/u.test(locale) && !LETTER_FOR_LETTER.includes(locale)))("are in %s in that language's own words", (locale) => {
    const words = pick(locale);
    const bare = (key: string): string => key.replace(/\.(?:zero|one|two|few|many|other)$/u, "");
    expect(new Set(Object.keys(words).map(bare))).toEqual(new Set(Object.keys(WORDS).map(bare)));
    // Each counted sentence has exactly the plural forms this language counts with.
    const forms = [...new Intl.PluralRules(locale).resolvedOptions().pluralCategories].sort();
    for (const root of new Set(Object.keys(WORDS).filter((key) => bare(key) !== key && `${bare(key)}.one` in WORDS).map(bare)))
      expect(Object.keys(words).filter((key) => bare(key) === root && key !== root).map((key) => key.slice(root.length + 1)).sort(), root).toEqual(forms);
    for (const [key, text] of Object.entries(words)) {
      const english = WORDS[key]?.[0] ?? WORDS[`${bare(key)}.other`]![0]!;
      expect(text.trim(), key).not.toBe("");
      expect(text, key).not.toBe(english);
      expect(placeholders(text), key).toEqual(placeholders(english));
    }
  });
});
