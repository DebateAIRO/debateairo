/**
 * Tells every part under `root` that matches `selector` where the pointer is on it (--mx, --my, --px, --py, --tl,
 * --tr), at most once a frame. Returns what stops it.
 */
export function followPointer(root: Document | HTMLElement, selector: string): () => void;
