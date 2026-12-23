/**
 * The spending gates the site can have a socket for, in the order the Owner's "Gates" tab lists them. Each gate is a small
 * service on the server that caps what one AI vendor (or the web search) may be paid.
 */
export const GATE_NAMES = Object.freeze(["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"] as const);
