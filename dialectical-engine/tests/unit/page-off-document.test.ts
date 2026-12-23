// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import { takePageOff } from "../../apps/ui/lib/pageOffDocument.js";

/* The page taken out of the document while another account is signed in, and put back as it was (apps/ui/lib/pageOffDocument.ts). */
const body = document.body;
const make = (id: string, tag = "div"): HTMLElement => { const made = document.createElement(tag); made.id = id; made.textContent = `words of ${id}`; return made; };
const order = (): string[] => [...body.children].map((one) => one.id);

describe("taking a page out of the document", () => {
  beforeEach(() => {
    // The words the server drew the page from come as a script written into it; a browser runs it once.
    const data = make("data", "script");
    data.textContent = "globalThis.ran = (globalThis.ran ?? 0) + 1; 'words of data';";
    Reflect.deleteProperty(globalThis, "ran");
    body.replaceChildren(make("page"), data, make("menu"), make("keep"));
    const file = make("file", "script");
    file.setAttribute("src", "about:blank");
    file.textContent = "";
    body.append(file, "loose words");
  });

  it("leaves only what is kept and the script files, and puts everything back in its place", () => {
    const [page, menu] = [document.getElementById("page")!, document.getElementById("menu")!];
    const before = body.innerHTML;
    const putBack = takePageOff("#keep");
    expect(order()).toEqual(["keep", "file"]);
    expect(body.textContent).toBe("words of keep");
    expect(document.getElementById("page")).toBeNull();
    putBack();
    expect(body.innerHTML).toBe(before);
    expect([document.getElementById("page"), document.getElementById("menu")]).toEqual([page, menu]);
    expect((globalThis as { ran?: number }).ran ?? 1).toBe(1);
  });

  it("its places are put back, which a browser forgets for a part that is out of the document", () => {
    const page = document.getElementById("page")!;
    page.scrollTop = 40;
    page.scrollLeft = 7;
    const putBack = takePageOff("#keep");
    page.scrollTop = 0;
    page.scrollLeft = 0;
    putBack();
    expect([page.scrollTop, page.scrollLeft]).toEqual([40, 7]);
  });

  it("a dialog of the page that ends meanwhile is let go of, and does not come back", () => {
    const menu = document.getElementById("menu")!;
    const putBack = takePageOff("#keep");
    expect(body.removeChild(menu)).toBe(menu);
    putBack();
    expect(order()).toEqual(["page", "data", "keep", "file"]);
  });

  it("a dialog of the page that opens meanwhile is not seen, and is there afterwards", () => {
    const putBack = takePageOff("#keep");
    body.appendChild(make("late"));
    body.insertBefore(make("later"), document.getElementById("keep"));
    expect(order()).toEqual(["keep", "file"]);
    putBack();
    expect(order()).toEqual(["page", "data", "menu", "later", "keep", "file", "late"]);
  });

  it("something put before a part that is out lands before it, and what is kept can still come and go", () => {
    const menu = document.getElementById("menu")!;
    const putBack = takePageOff("#keep, .also");
    body.insertBefore(make("first"), menu);
    const also = make("also");
    also.className = "also";
    body.appendChild(also);
    expect(order()).toEqual(["keep", "file", "also"]);
    body.removeChild(also);
    putBack();
    expect(order()).toEqual(["page", "data", "first", "menu", "keep", "file"]);
  });

  it("afterwards the body adds and removes as every body does", () => {
    takePageOff("#keep")();
    for (const name of ["removeChild", "insertBefore", "appendChild"]) expect(Object.hasOwn(body, name), name).toBe(false);
    body.appendChild(make("after"));
    expect(order().at(-1)).toBe("after");
  });
});

it("the text the server sent beside the page is wiped at once, and does not come back with the page", () => {
  const sent = document.createElement("script");
  sent.type = "text/plain";
  sent.textContent = 'self.__next_f.push([1,"the debate\'s own words"])';
  const deeper = document.createElement("div");
  deeper.append("page ", sent.cloneNode(true));
  body.replaceChildren(sent, deeper, make("keep"));
  const buffer = [[1, "the debate's own words"]];
  Object.assign(window, { __next_f: buffer });
  const putBack = takePageOff("#keep");
  expect(buffer).toEqual([]);
  expect(sent.textContent).toBe("");
  putBack();
  expect(body.innerHTML).not.toContain("own words");
  expect(deeper.textContent).toBe("page ");
  Reflect.deleteProperty(window, "__next_f");
});
