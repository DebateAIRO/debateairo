import { checkedBySameCompany, type PublicDebate, type PublicNode } from "@debateai/contract";

/**
 * The marks that stand in a public answer where the stored copy names an AI company and its model. They say one thing, point by point:
 * whether the company whose AI checked the point is the one whose AI wrote it.
 */
const WRITER = "writer-company";
const OTHER = "other-company";
/** Of a checker whose point does not say who wrote it: neither the writer's company nor another one. */
const CHECKER = "checker-company";
const REDACTED = "REDACTED_OWNER_ONLY";

const markOf = (mark: string) => ({ maker: mark, model_id: mark });
/** A score's `producer` is the line-up's name in the server's settings, which can name a model; no page reads it. */
const withoutProducer = (number: PublicNode["base_score"]): PublicNode["base_score"] => ({ ...number, producer: REDACTED });

/**
 * A public debate as it leaves the API: none of its points says which AI company or model wrote or checked it. A page asks one thing of the
 * two, whether they are the same company (`checkedBySameCompany`, packages/contract/src/web.ts), and gets the same answer from the marks as
 * from the names. The marks are the same words on every point of every debate. They never number a debate's companies, nor stand for a name
 * (a hash, a table): the companies write in the line-up's order, so a reader who knows it would read a number as a name, and one company
 * recognised on one point would be recognised on all.
 *
 * Done at each read, never in the stored copy: a copy stored before reads the same as one stored since, and what is stored keeps the
 * digest that a person's agreement to a cleaned version was given on. Whatever counts a debate's companies reads the stored copy, before
 * this.
 */
export function withCompanyMarks(debate: PublicDebate): PublicDebate {
  const { nodes } = debate.answer;
  if (nodes === undefined) return debate;
  return { ...debate, answer: { ...debate.answer, nodes: nodes.map((node) => ({
    ...node,
    base_score: withoutProducer(node.base_score),
    final_strength: node.final_strength === null ? null : withoutProducer(node.final_strength),
    maker_lineage: node.maker_lineage === null ? null : markOf(WRITER),
    review: node.review === null ? null : { ...node.review,
      reviewer_lineage: markOf(node.maker_lineage === null ? CHECKER : checkedBySameCompany(node, false) ? WRITER : OTHER) }
  })) } };
}
