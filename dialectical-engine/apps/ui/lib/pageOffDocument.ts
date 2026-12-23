/*
 * Takes a page out of the document while another account is signed in, and puts it back as it was, with its typed fields and its places: its
 * parts are held apart from the document meanwhile, so nothing of the page is there to see, select, search or read, for a person or a tool.
 *
 * React goes on owning those parts. It adds and removes only a dialog of the page straight on the body, so the body's own ways to do that
 * know what is held: a dialog that ends is let go of, and one that opens is held too.
 *
 * The copy of the page's text the server sent beside it (scripts that fill `__next_f`, read once as the page loads) is wiped for good. What
 * React draws the page from stays in the page's memory, for the person who comes back to it, until the page is loaded anew.
 */
type Place = Readonly<{ element: Element; top: number; left: number }>;

/** A script written into the page holds what the server drew the page from; a script file, once it has run, does not run again when put back. */
const stays = (node: Node, keep: string): boolean =>
  !(node instanceof Element) ? node.nodeType === Node.COMMENT_NODE : node.matches(`${keep}, script[src], style, link`);

function wipeSentCopy(nodes: readonly Node[]): void {
  const scripts = nodes.flatMap((node) => node instanceof Element ? [node, ...node.querySelectorAll("script:not([src])")] : []);
  for (const script of scripts) if (script.matches("script:not([src])") && script.textContent!.includes("__next_f")) script.textContent = "";
  const sent = (window as { __next_f?: unknown }).__next_f;
  if (Array.isArray(sent)) sent.length = 0;
}

/** `keep`: what stays in the document (a selector for the body's own children). Returns what puts the page back. */
export function takePageOff(keep: string): () => void {
  const body = document.body;
  const held = new Map<Node, Comment>();
  const scrolled: Place[] = [];
  const window_ = { left: window.scrollX, top: window.scrollY };
  for (const element of body.querySelectorAll("*")) {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) scrolled.push({ element, top: element.scrollTop, left: element.scrollLeft });
  }
  const { removeChild, insertBefore, appendChild } = Node.prototype;
  const take = (node: Node): void => {
    const mark = document.createComment("");
    insertBefore.call(body, mark, node);
    removeChild.call(body, node);
    held.set(node, mark);
  };
  for (const node of Array.from(body.childNodes)) if (!stays(node, keep)) take(node);
  wipeSentCopy([...held.keys()]);

  body.removeChild = function <T extends Node>(node: T): T {
    const mark = held.get(node);
    if (mark === undefined) return removeChild.call(body, node) as T;
    held.delete(node);
    mark.remove();
    return node;
  };
  body.insertBefore = function <T extends Node>(node: T, before: Node | null): T {
    // Moved from where it was, held or not.
    held.get(node)?.remove();
    held.delete(node);
    insertBefore.call(body, node, before === null ? null : held.get(before) ?? before);
    if (!stays(node, keep)) take(node);
    return node;
  };
  body.appendChild = function <T extends Node>(node: T): T {
    return node instanceof DocumentFragment ? appendChild.call(body, node) as T : body.insertBefore(node, null);
  };

  return () => {
    for (const name of ["removeChild", "insertBefore", "appendChild"] as const) Reflect.deleteProperty(body, name);
    for (const [node, mark] of held) mark.replaceWith(node);
    for (const { element, top, left } of scrolled) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
    if (window_.left !== 0 || window_.top !== 0) window.scrollTo(window_.left, window_.top);
  };
}
