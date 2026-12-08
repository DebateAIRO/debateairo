/*
 * What the self-harm check says of a press (phone loading, 7 Dec 2026). The check's script is fetched after the page
 * (lib/crisisCheck.ts), so its answer comes in one of two ways; components/CrisisSupport.tsx gives it and says why.
 */

/**
 * `true` (the help screen opened, or the check could not be made: start nothing), `false` (go on), or a promise of one
 * of them while the check's script is still on its way. A caller reads it as
 * `answer === true || (answer !== false && await answer)`: it waits only when there is a wait, so with the script here
 * what it does next still happens within the press.
 */
export type CrisisAnswer = boolean | Promise<boolean>;

/**
 * The check on several texts, one after another, stopping at the first that stops the press. It answers within the
 * press when every answer does, and with a promise from the first text whose answer has to be waited for.
 */
export function crisisAnswerForAll(offerIfCrisis: (text: string) => CrisisAnswer, texts: readonly string[]): CrisisAnswer {
  for (let at = 0; at < texts.length; at += 1) {
    const answer = offerIfCrisis(texts[at]!);
    if (answer === true) return true;
    if (answer !== false) return answer.then((stopped) => stopped || crisisAnswerForAll(offerIfCrisis, texts.slice(at + 1)));
  }
  return false;
}
