import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * Owner pick ask-d1 D (3 Nov 2026), the "seed of the map", for first visits only (no debate in the account yet, or not
 * signed in): one solid card labelled "Your question" that mirrors the words as they are typed, three open places below it
 * (ground nobody has looked into yet), and the line "Your map starts here. You'll choose which of these the AIs look into."
 * The redesign (build/app/screens/10-ask.js, AskFirstVisit): the seed is a picture in a soft well, the question on a small
 * panel, the open places as dashed slots with the word "Open", the first one marked as a good place to start. It arrives
 * once, part by part, and stays still under the hand. The picture repeats the box, so screen readers hear only its line.
 */

const OPEN_GROUND = [0, 1, 2] as const;

export function V4MapSeed({ question, catalog }: Readonly<{ question: string; catalog: MessageCatalog }>) {
  const words = question.trim();
  return (
    <figure className="stack g12 ak-fig a4Seed">
      <div className="ak-seed rise a4SeedPicture" aria-hidden="true">
        <div className="panel tight stack g4 a4SeedRoot">
          <span className="sm mut a4SeedLabel">{t(catalog, "v4.ask.seed.question")}</span>
          <span className="q a4SeedWords" dir="auto">{words}</span>
        </div>
        {OPEN_GROUND.map((at) => (
          <div key={at} className="ak-open a4SeedOpen">
            <span>{t(catalog, "v4.ground.open")}</span>
            {at === 0 ? <span className="ak-star"><I.info /></span> : null}
          </div>
        ))}
      </div>
      <figcaption className="sm t2 a4SeedCaption">{t(catalog, "v4.ask.seed.caption")}</figcaption>
    </figure>
  );
}
