/** Each starts one part of the landing's motion on the page's root (the `.de` element) and returns what stops it. */
export function setSprings(root: HTMLElement): () => void;
export function startNav(root: HTMLElement): () => void;
export function startSmooth(root: HTMLElement): () => void;
export function startReveals(root: HTMLElement): () => void;
export function startPlanSizes(root: HTMLElement): () => void;
export function startPlanButtons(root: HTMLElement): () => void;
export function startCtas(root: HTMLElement): () => void;
export function startClosing(root: HTMLElement): () => void;
export function startHero(root: HTMLElement): () => void;
