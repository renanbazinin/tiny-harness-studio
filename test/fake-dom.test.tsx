/**
 * The fake DOM of test/helpers/fakeDom.ts follows the browser rules the focus tests depend on. These
 * checks pin the rules down, so a focus test passes for the reasons it would pass in a browser:
 * focus() ignores elements that cannot take focus, focus falls back to <body> (without events) when
 * the focused element goes away, focusout / focusin carry their related targets, and clicks, keys,
 * selectors, media queries and animation frames behave as the components expect.
 */
import { useState, type JSX } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  buttonNamed,
  click,
  describeNode,
  dom,
  expectFocusLost,
  expectFocusOn,
  focus,
  inAct,
  mount,
  pressKey,
  runAnimationFrames,
  setUpFakeDom,
  tabOrder,
  useFakeDom,
  type FakeElement,
} from "./helpers/fakeDom";

useFakeDom();

/** `<tag attributes>children</tag>` in the current fake document (not attached). */
function el(tag: string, attributes: Record<string, string> = {}, ...children: Array<FakeElement | string>): FakeElement {
  const { doc } = dom();
  const element = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  for (const child of children) element.appendChild(typeof child === "string" ? doc.createTextNode(child) : child);
  return element;
}

/** Appends `element` to <body>. */
function attach(element: FakeElement): FakeElement {
  dom().doc.body.appendChild(element);
  return element;
}

/** The element child of `parent` at `index`. */
function childOf(parent: FakeElement, index: number): FakeElement {
  const child = parent.children[index];
  if (!child) throw new Error(`${describeNode(parent)} has no child ${index}`);
  return child;
}

describe("focus()", () => {
  it("does nothing on an element that cannot take focus", () => {
    const { doc } = dom();
    const cannot = [
      attach(el("button", { disabled: "" }, "Disabled")),
      attach(el("div", {}, "No tabindex")),
      attach(el("a", {}, "Link without href")),
      attach(el("input", { type: "hidden" })),
      childOf(attach(el("div", { hidden: "" }, el("button", {}, "In a hidden block"))), 0),
      childOf(attach(el("div", { inert: "" }, el("button", {}, "In an inert block"))), 0),
      childOf(attach(el("details", {}, el("summary", {}, "More"), el("button", {}, "In closed details"))), 1),
      childOf(attach(el("fieldset", { disabled: "" }, el("legend", {}, "Legend"), el("button", {}, "In a disabled fieldset"))), 1),
      el("button", {}, "Not in the document"),
    ];
    for (const element of cannot) {
      element.focus();
      expect(doc.activeElement, describeNode(element)).toBe(doc.body);
    }
  });

  it("moves focus to natively focusable elements, a tabindex, a link with href and contenteditable", () => {
    const { doc } = dom();
    const can = [
      attach(el("button", {}, "Button")),
      attach(el("textarea")),
      attach(el("div", { tabindex: "-1" }, "Programmatic target")),
      attach(el("a", { href: "#top" }, "Link")),
      attach(el("div", { contenteditable: "true" })),
      // The summary of a closed <details> stays reachable.
      childOf(attach(el("details", {}, el("summary", {}, "More"), el("p", {}, "Body"))), 0),
      // A disabled fieldset leaves the controls in its first legend enabled.
      childOf(childOf(attach(el("fieldset", { disabled: "" }, el("legend", {}, el("button", {}, "In the legend")))), 0), 0),
    ];
    for (const element of can) {
      element.focus();
      expect(doc.activeElement, describeNode(element)).toBe(element);
    }
  });

  it("falls back to <body>, without events, when the focused element is removed, disabled, hidden or made inert", () => {
    const { doc } = dom();
    const changes: Array<[string, (button: FakeElement, wrapper: FakeElement) => void]> = [
      ["removed", (button) => button.remove()],
      ["inside a removed block", (_button, wrapper) => wrapper.remove()],
      ["disabled", (button) => (button.disabled = true)],
      ["inside a block that is hidden", (_button, wrapper) => (wrapper.hidden = true)],
      ["inside a block made inert", (_button, wrapper) => wrapper.setAttribute("inert", "")],
    ];
    for (const [what, change] of changes) {
      const button = el("button", {}, "Target");
      const wrapper = attach(el("div", {}, button));
      button.focus();
      expect(doc.activeElement, what).toBe(button);
      const events: string[] = [];
      for (const type of ["focusout", "blur"]) button.addEventListener(type, () => events.push(type));
      change(button, wrapper);
      expect(doc.activeElement, what).toBe(doc.body);
      expect(events, what).toEqual([]);
      wrapper.remove();
    }

    const summary = el("summary", {}, "More");
    const inside = el("button", {}, "Inside");
    const details = attach(el("details", { open: "" }, summary, inside));
    inside.focus();
    expect(doc.activeElement).toBe(inside);
    details.open = false;
    expect(doc.activeElement).toBe(doc.body);
  });

  it("fires focusout on the element that had focus (focus is on <body> meanwhile), then focusin, each naming the other", () => {
    const { doc } = dom();
    const first = attach(el("button", {}, "First"));
    const second = attach(el("button", {}, "Second"));
    const log: string[] = [];
    const focused = (): string => (doc.activeElement === doc.body ? "body" : describeNode(doc.activeElement));
    for (const type of ["focusout", "focusin"]) {
      doc.addEventListener(type, (event) =>
        log.push(`${type} ${describeNode(event.target)}, related ${describeNode(event.relatedTarget)}, active ${focused()}`),
      );
    }
    first.focus();
    second.focus();
    second.blur();
    expect(log).toEqual([
      'focusin button "First", related null, active button "First"',
      'focusout button "First", related button "Second", active body',
      'focusin button "Second", related button "First", active button "Second"',
      'focusout button "Second", related null, active body',
    ]);
  });

  it("does not move focus to an element a focusout handler disabled", () => {
    const { doc } = dom();
    const first = attach(el("button", {}, "First"));
    const second = attach(el("button", {}, "Second"));
    first.focus();
    first.addEventListener("focusout", () => (second.disabled = true));
    second.focus();
    expect(doc.activeElement).toBe(doc.body);
  });
});

describe("selectors and element properties", () => {
  it("match attributes, pseudo-classes, combinators and selector lists", () => {
    const { doc } = dom();
    const move = el("button", { type: "submit", "data-row-action": "move" }, "Move");
    const remove = el("button", { disabled: "", class: "btn danger" }, "Delete");
    const form = attach(el("form", { id: "files", class: "panel wide", "data-row-id": "row-1", lang: "en-GB" }, move, remove));

    expect(doc.querySelector("[data-row-id] [data-row-action]")).toBe(move);
    expect(form.querySelector("button:not(:disabled)")).toBe(move);
    expect(form.querySelectorAll("button:disabled")).toEqual([remove]);
    expect(form.querySelectorAll("button:enabled")).toEqual([move]);
    expect(doc.querySelectorAll("#files > .danger, #files")).toEqual([form, remove]);
    expect(form.querySelectorAll("button:first-child")).toEqual([move]);
    expect(form.querySelectorAll("button:last-child")).toEqual([remove]);
    for (const selector of ['[class~="wide"]', '[data-row-id^="row"]', '[data-row-id$="-1"]', '[data-row-id*="w-"]', '[lang|="en"]', "form.panel.wide"]) {
      expect(form.matches(selector), selector).toBe(true);
    }
    expect(form.matches('[class~="pan"]')).toBe(false);
    expect(move.closest("[data-row-id]")).toBe(form);
    expect(move.closest(".missing")).toBeNull();

    move.focus();
    expect(move.matches(":focus")).toBe(true);
    expect(form.matches(":focus")).toBe(false);
    expect(form.matches(":focus-within")).toBe(true);

    expect(form.dataset.rowId).toBe("row-1");
    form.dataset.state = "open";
    expect(form.getAttribute("data-state")).toBe("open");
    expect(remove.classList.contains("danger")).toBe(true);
    expect(move.form).toBe(form);
    expect(form.children).toEqual([move, remove]);
  });
});

describe("keyboard and pointer", () => {
  it("Tab follows positive tabindex first, then document order, past what cannot take focus; Shift+Tab goes back; both wrap", async () => {
    const plain = attach(el("button", {}, "Plain"));
    attach(el("button", { tabindex: "-1" }, "Skipped: tabindex -1"));
    const field = attach(el("input"));
    attach(el("button", { disabled: "" }, "Skipped: disabled"));
    attach(el("div", { hidden: "" }, el("button", {}, "Skipped: hidden")));
    const second = attach(el("button", { tabindex: "2" }, "Second"));
    const first = attach(el("div", { tabindex: "1" }, "First"));
    expect(tabOrder(dom().doc.body)).toEqual([first, second, plain, field]);

    for (const expected of [first, second, plain, field, first]) {
      await pressKey(null, "Tab");
      expectFocusOn(expected);
    }
    await pressKey(null, "Tab", { shiftKey: true });
    expectFocusOn(field);

    // A keydown handler that cancels Tab keeps focus where it is.
    field.addEventListener("keydown", (event) => event.preventDefault());
    await pressKey(null, "Tab");
    expectFocusOn(field);
  });

  it("Enter and Space press the focused button", async () => {
    const pressed = vi.fn();
    const button = attach(el("button", { type: "button" }, "Press"));
    button.addEventListener("click", pressed);
    await focus(button);
    await pressKey(null, "Enter");
    await pressKey(null, " ");
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it("a click moves focus to the control under the pointer (else <body>) before its click, and submits the form", async () => {
    const icon = el("span", {}, "*");
    const submit = el("button", {}, icon); // type="submit" by default
    const form = attach(el("form", {}, submit));
    const events: string[] = [];
    for (const type of ["pointerdown", "mousedown", "focusin", "pointerup", "mouseup", "click", "submit"]) {
      form.addEventListener(type, () => events.push(type));
    }
    await click(icon);
    expect(events).toEqual(["pointerdown", "mousedown", "focusin", "pointerup", "mouseup", "click", "submit"]);
    expectFocusOn(submit);

    await click(attach(el("p", {}, "Text")));
    expectFocusLost();
  });

  it("a click on a disabled button does nothing; a cancelled mousedown keeps focus where it was", async () => {
    const keep = attach(el("button", {}, "Keep"));
    const disabled = attach(el("button", { disabled: "" }, "Off"));
    const noFocus = attach(el("button", {}, "No focus on press"));
    const clicked = vi.fn();
    disabled.addEventListener("click", clicked);
    noFocus.addEventListener("mousedown", (event) => event.preventDefault());
    await focus(keep);
    await click(disabled);
    expect(clicked).not.toHaveBeenCalled();
    expectFocusOn(keep);
    await click(noFocus);
    expectFocusOn(keep);
  });

  it("a click on a summary toggles its details", async () => {
    const summary = el("summary", {}, "More");
    const details = attach(el("details", {}, summary, el("p", {}, "Body")));
    await click(summary);
    expect(details.open).toBe(true);
    expectFocusOn(summary);
    await click(summary);
    expect(details.open).toBe(false);
  });
});

describe("window", () => {
  it("answers matchMedia from the options: a touch screen, any other query a test turns on", () => {
    expect(window.matchMedia("(pointer: coarse)").matches).toBe(false);
    setUpFakeDom({ coarsePointer: true, media: ["(max-width: 899.98px)"] });
    expect(window.matchMedia("(pointer: coarse)").matches).toBe(true);
    expect(window.matchMedia("(max-width: 899.98px)").matches).toBe(true);
    expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);
  });

  it("runs animation frames only when the test asks (cancelled ones never)", async () => {
    const frame = vi.fn();
    const cancelled = vi.fn();
    window.requestAnimationFrame(frame);
    window.cancelAnimationFrame(window.requestAnimationFrame(cancelled));
    expect(frame).not.toHaveBeenCalled();
    expect(await runAnimationFrames()).toBe(1);
    expect(frame).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
    expect(await runAnimationFrames()).toBe(0);
  });

  it("gives rendered elements a box and the direction of the nearest dir; counts scrollIntoView", () => {
    const inner = el("span", {}, "x");
    const block = attach(el("div", { dir: "rtl" }, inner));
    expect(inner.getClientRects()).toHaveLength(1);
    expect(window.getComputedStyle(inner as unknown as Element).direction).toBe("rtl");
    inner.scrollIntoView();
    expect(inner.scrollIntoViewCalls).toBe(1);
    block.hidden = true;
    expect(inner.getClientRects()).toHaveLength(0);
  });
});

describe("with React", () => {
  it("onFocus / onBlur see each move with its related target; removing the focused button leaves focus on <body>", async () => {
    const log: string[] = [];
    let hideSecond: () => void = () => undefined;
    function Pair(): JSX.Element {
      const [shown, setShown] = useState(true);
      hideSecond = () => setShown(false);
      return (
        <div
          onFocus={(event) => log.push(`focus ${event.target.textContent} from ${event.relatedTarget?.textContent ?? "nothing"}`)}
          onBlur={(event) => log.push(`blur ${event.target.textContent} to ${event.relatedTarget?.textContent ?? "nothing"}`)}
        >
          <button type="button">One</button>
          {shown ? <button type="button">Two</button> : null}
        </div>
      );
    }
    await mount(<Pair />);
    await focus(buttonNamed("One"));
    await focus(buttonNamed("Two"));
    expect(log).toEqual(["focus One from nothing", "blur One to Two", "focus Two from One"]);
    await inAct(() => hideSecond());
    expectFocusLost();
    expect(log).toHaveLength(3);
  });
});
