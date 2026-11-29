// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";

// The redesign (build/app/screens/60-staff.js) styles the publication reviews with the design's own sheets: app.css and
// the staff module's. The old StaffAccessPanel.css is gone.
const styles = ["apps/ui/app/design/app.css", "apps/ui/app/design/screens/60-staff.css"]
  .map(path => readFileSync(`${process.cwd()}/${path}`, "utf8")).join("\n");

function styled<T extends HTMLElement>(tag: string, className: string, parent: HTMLElement = document.body): T {
  const element = document.createElement(tag) as T;
  element.className = className;
  parent.append(element);
  return element;
}

afterEach(() => document.body.replaceChildren());

it("wraps an unbroken review question and the opened details on a narrow screen", () => {
  styled<HTMLStyleElement>("style", "").textContent = styles;
  const split = styled<HTMLDivElement>("div", "rv-split");
  const question = styled<HTMLHeadingElement>("h2", "q", split);
  question.textContent = "https://example.com/" + "x".repeat(500);
  const detail = styled<HTMLElement>("section", "", split);
  detail.setAttribute("data-review-detail", "verdict");
  const line = styled<HTMLParagraphElement>("p", "", detail);
  line.textContent = question.textContent;
  expect(getComputedStyle(question).overflowWrap).toBe("anywhere");
  expect(getComputedStyle(line).overflowWrap).toBe("anywhere");
});
