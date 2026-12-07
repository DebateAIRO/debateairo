import { z } from "zod";
import { PublicDebateSchema } from "./index.js";
import { publicationReviewSnapshotFields } from "./publication-review.js";

// Defer the index dependency until parse time: the public schema is declared by index.ts. Nothing index.ts reads when
// it loads reads this file, so the two can be read in either order.
export const PublicationReviewSnapshotSchema = z.lazy(() => PublicDebateSchema
  .omit({ public_ref: true, author_pseudonym: true, published_at: true })
  .extend(publicationReviewSnapshotFields).strict());
