/** The website's own switch for private copies of public debates, read from its environment at request time (never built into a page). */
export const PRIVATE_COPY_SETTING = "PRIVATE_COPY_OFFERED";

/**
 * Whether the website offers private copies: only the exact value `true`. Off by default, and while it is off no page makes any
 * private-copy request, draws the box or the line, and the copy's address is the site's ordinary not-found page. The API has its own
 * switch of the same name; at switch-on the order is runner, then API, then website. Server components only: this reads the process
 * environment.
 */
export function privateCopyOnInWebsite(environment: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return environment[PRIVATE_COPY_SETTING] === "true";
}
