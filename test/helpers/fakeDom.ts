/**
 * A small fake DOM for focus tests: react-dom/client renders into it inside act() (the project has
 * no jsdom, and vitest runs in the node environment). It follows the browser rules the focus
 * behaviours under test depend on:
 *
 * - focus() does nothing on an element that cannot take focus: one that is not in the document,
 *   disabled, hidden (the `hidden` attribute on it or an ancestor), inert, inside a closed
 *   <details> (its summary excepted), or neither natively focusable nor carrying a tabindex;
 * - moving focus fires focusout on the element that had it (focus is on <body> meanwhile) and then
 *   focusin on the new one, each with its `relatedTarget` (React's onBlur / onFocus listen to these);
 * - when the focused element is removed, disabled, hidden or made inert, focus falls back to <body>
 *   without any event (the focus fixup rule);
 * - events run through the capture and bubble phases from the target up to the document and window;
 * - a user's click (`click()`) fires pointerdown / mousedown, moves focus to the control (or its
 *   nearest focusable ancestor, else <body>), then pointerup / mouseup / click; a click on a submit
 *   button submits its form and a click on a <summary> toggles its <details>;
 * - a key press (`pressKey()`) fires keydown and keyup; unless keydown was cancelled, Enter / Space
 *   press a focused button and Tab / Shift+Tab move focus along the tab order.
 *
 * Elements also support closest / matches / querySelector(All) through a small selector engine
 * (type, #id, .class, [attr], [attr="value"] and the other attribute operators, :not(), :disabled,
 * :enabled, :checked, :focus, :focus-within, descendant and child combinators, selector lists),
 * dataset, children, parentElement, classList, tabIndex, isConnected, form, scrollIntoView (counted)
 * and getClientRects. The window answers matchMedia ("(pointer: coarse)" and any other query a test
 * turns on), getComputedStyle, and requestAnimationFrame (queued until `runAnimationFrames()`).
 * Timers started on `window` never fire, so nothing updates outside act(); React's own scheduling
 * does not use them.
 *
 * react-dom found no DOM when it was imported, so it watches text fields with its old-IE
 * "propertychange" fallback once they get focus (attachEvent / detachEvent are no-ops here).
 *
 * Note: `useIsoLayoutEffect` (src/components/ui/utils.ts) picks useEffect when `window` is missing at
 * import time, as it is here. A test that depends on layout-effect timing (a cleanup that runs
 * before its element is removed) mocks it back to useLayoutEffect, as the browser has it.
 *
 * Use: call `useFakeDom()` at the top level of a test file. Before each test it installs a fresh
 * document and window (`setUpFakeDom()`; call it again in a nested beforeEach for other media);
 * after each test it unmounts, restores mocks and globals, and fails the test when anything was
 * logged through console.error (React's act() and key warnings included).
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, vi, type MockInstance } from "vitest";

export const HTML_NS = "http://www.w3.org/1999/xhtml";

/** Elements that take focus without a tabindex (when enabled and rendered). */
const NATIVE_FOCUSABLE = new Set(["button", "input", "select", "textarea", "iframe", "summary"]);
/** Elements the :disabled pseudo-class (and the `disabled` attribute) applies to. */
const FORM_CONTROLS = new Set(["button", "input", "select", "textarea", "optgroup", "option", "fieldset"]);

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

type Handler = (event: FakeEvent) => void;
type Listener = { type: string; handler: Handler; capture: boolean; once: boolean };
type ListenerOptions = boolean | { capture?: boolean; once?: boolean; passive?: boolean };

/** Anything listeners can be added to: nodes, the document, the window. */
interface FakeEventTarget {
  readonly listeners: Listener[];
}

/** Properties a test (or the fake itself) can give an event. */
export type FakeEventInit = {
  bubbles?: boolean;
  cancelable?: boolean;
  key?: string;
  code?: string;
  keyCode?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  /** focusin / focusout: the element focus comes from / goes to. */
  relatedTarget?: FakeElement | null;
  button?: number;
  detail?: number;
  deltaY?: number;
};

/** Events that do not bubble. */
const NON_BUBBLING = new Set(["focus", "blur", "scroll", "load", "mouseenter", "mouseleave", "pointerenter", "pointerleave"]);

function addListener(target: FakeEventTarget, type: string, handler: Handler | null, options?: ListenerOptions): void {
  if (!handler) return;
  const capture = typeof options === "boolean" ? options : options?.capture === true;
  const once = typeof options === "object" && options?.once === true;
  if (target.listeners.some((l) => l.type === type && l.handler === handler && l.capture === capture)) return;
  target.listeners.push({ type, handler, capture, once });
}

function removeListener(target: FakeEventTarget, type: string, handler: Handler | null, options?: ListenerOptions): void {
  const capture = typeof options === "boolean" ? options : options?.capture === true;
  const index = target.listeners.findIndex((l) => l.type === type && l.handler === handler && l.capture === capture);
  if (index >= 0) target.listeners.splice(index, 1);
}

export class FakeEvent {
  defaultPrevented = false;
  propagationStopped = false;
  immediatePropagationStopped = false;
  currentTarget: FakeEventTarget | null = null;
  eventPhase = 0;
  readonly timeStamp = Date.now();
  readonly isTrusted = true;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly key: string | undefined;
  readonly code: string | undefined;
  readonly keyCode: number | undefined;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly repeat: boolean;
  readonly relatedTarget: FakeElement | null;
  readonly button: number;
  readonly detail: number;
  readonly deltaY: number;

  constructor(
    readonly type: string,
    readonly target: FakeNode,
    init: FakeEventInit = {},
  ) {
    this.bubbles = init.bubbles ?? !NON_BUBBLING.has(type);
    this.cancelable = init.cancelable ?? true;
    this.key = init.key;
    this.code = init.code;
    this.keyCode = init.keyCode;
    this.shiftKey = init.shiftKey === true;
    this.ctrlKey = init.ctrlKey === true;
    this.altKey = init.altKey === true;
    this.metaKey = init.metaKey === true;
    this.isComposing = init.isComposing === true;
    this.repeat = init.repeat === true;
    this.relatedTarget = init.relatedTarget ?? null;
    this.button = init.button ?? 0;
    this.detail = init.detail ?? 0;
    this.deltaY = init.deltaY ?? 0;
  }

  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.propagationStopped = true;
  }
  stopImmediatePropagation(): void {
    this.propagationStopped = true;
    this.immediatePropagationStopped = true;
  }
  getModifierState(key: string): boolean {
    if (key === "Shift") return this.shiftKey;
    if (key === "Control") return this.ctrlKey;
    if (key === "Alt") return this.altKey;
    if (key === "Meta") return this.metaKey;
    return false;
  }
}

/** The target, its ancestors, then the document and its window (the propagation path, innermost first). */
function propagationPath(target: FakeNode): FakeEventTarget[] {
  const path: FakeEventTarget[] = [];
  let node: FakeNode | FakeDocument | null = target;
  while (node) {
    path.push(node);
    if (node instanceof FakeDocument) {
      if (node.defaultView) path.push(node.defaultView);
      break;
    }
    node = node.parentNode;
  }
  return path;
}

/** Runs an event through the capture and bubble phases (react-dom listens on its root containers). */
export function dispatch(target: FakeNode, type: string, init: FakeEventInit = {}): FakeEvent {
  const event = new FakeEvent(type, target, init);
  const path = propagationPath(target);
  const run = (node: FakeEventTarget, capture: boolean | "both"): void => {
    event.currentTarget = node;
    for (const listener of [...node.listeners]) {
      if (event.immediatePropagationStopped) return;
      if (listener.type !== type || (capture !== "both" && listener.capture !== capture)) continue;
      if (listener.once) removeListener(node, type, listener.handler, listener.capture);
      listener.handler(event);
    }
  };
  // Capture: from the window down to the target's parent.
  for (let i = path.length - 1; i >= 1; i--) {
    const node = path[i];
    if (!node) continue;
    event.eventPhase = 1;
    run(node, true);
    if (event.propagationStopped) return event;
  }
  // At the target: its listeners in the order they were added.
  event.eventPhase = 2;
  run(target, "both");
  if (event.propagationStopped || !event.bubbles) return event;
  // Bubble: from the target's parent up to the window.
  for (let i = 1; i < path.length; i++) {
    const node = path[i];
    if (!node) continue;
    event.eventPhase = 3;
    run(node, false);
    if (event.propagationStopped) break;
  }
  return event;
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

type AttrOperator = "=" | "~=" | "|=" | "^=" | "$=" | "*=";
type PseudoClass = "disabled" | "enabled" | "checked" | "focus" | "focus-within" | "first-child" | "last-child";
type SimpleSelector =
  | { kind: "type"; name: string }
  | { kind: "id"; name: string }
  | { kind: "class"; name: string }
  | { kind: "attr"; name: string; operator: AttrOperator | null; value: string }
  | { kind: "not"; list: SelectorList }
  | { kind: "pseudo"; name: PseudoClass };
/** One compound selector (`button.cv-link:not(:disabled)`); empty for `*`. */
type CompoundSelector = SimpleSelector[];
type ComplexSelector = { parts: CompoundSelector[]; combinators: Array<" " | ">"> };
type SelectorList = ComplexSelector[];

const PSEUDO_CLASSES: ReadonlySet<string> = new Set<PseudoClass>([
  "disabled",
  "enabled",
  "checked",
  "focus",
  "focus-within",
  "first-child",
  "last-child",
]);
const IDENT = /^-{0,2}(?:[_a-zA-Z -￿]|\\.)(?:[-_a-zA-Z0-9 -￿]|\\.)*/;
const ATTR_OPERATOR = /^(=|~=|\|=|\^=|\$=|\*=)/;

class SelectorParser {
  private index = 0;
  constructor(private readonly source: string) {}

  parse(): SelectorList {
    const list = this.list();
    if (this.index < this.source.length) this.fail();
    return list;
  }

  private fail(): never {
    throw new Error(`fakeDom: unsupported selector ${JSON.stringify(this.source)} (at ${this.index})`);
  }

  private peek(): string | undefined {
    return this.source[this.index];
  }

  private skipSpace(): boolean {
    const start = this.index;
    while (/\s/.test(this.peek() ?? "")) this.index++;
    return this.index > start;
  }

  private ident(): string | null {
    const match = IDENT.exec(this.source.slice(this.index));
    if (!match) return null;
    this.index += match[0].length;
    return match[0].replace(/\\(.)/g, "$1");
  }

  private requireIdent(): string {
    return this.ident() ?? this.fail();
  }

  private list(): SelectorList {
    const list: SelectorList = [];
    for (;;) {
      this.skipSpace();
      list.push(this.complex());
      this.skipSpace();
      if (this.peek() !== ",") return list;
      this.index++;
    }
  }

  private complex(): ComplexSelector {
    const parts: CompoundSelector[] = [this.compound()];
    const combinators: Array<" " | ">"> = [];
    for (;;) {
      const spaced = this.skipSpace();
      const next = this.peek();
      if (next === undefined || next === "," || next === ")") break;
      if (next === ">") {
        this.index++;
        this.skipSpace();
        combinators.push(">");
      } else if (spaced && next !== "+" && next !== "~") {
        combinators.push(" ");
      } else {
        this.fail();
      }
      parts.push(this.compound());
    }
    return { parts, combinators };
  }

  private compound(): CompoundSelector {
    const out: CompoundSelector = [];
    let universal = false;
    if (this.peek() === "*") {
      this.index++;
      universal = true;
    } else {
      const name = this.ident();
      if (name !== null) out.push({ kind: "type", name: name.toLowerCase() });
    }
    for (;;) {
      const next = this.peek();
      if (next === "#") {
        this.index++;
        out.push({ kind: "id", name: this.requireIdent() });
      } else if (next === ".") {
        this.index++;
        out.push({ kind: "class", name: this.requireIdent() });
      } else if (next === "[") {
        out.push(this.attribute());
      } else if (next === ":") {
        out.push(this.pseudo());
      } else {
        break;
      }
    }
    if (out.length === 0 && !universal) this.fail();
    return out;
  }

  private attribute(): SimpleSelector {
    this.index++; // [
    this.skipSpace();
    const name = this.requireIdent().toLowerCase();
    this.skipSpace();
    let operator: AttrOperator | null = null;
    let value = "";
    const match = ATTR_OPERATOR.exec(this.source.slice(this.index));
    if (match) {
      operator = match[1] as AttrOperator;
      this.index += operator.length;
      this.skipSpace();
      value = this.value();
      this.skipSpace();
    }
    if (this.peek() !== "]") this.fail();
    this.index++;
    return { kind: "attr", name, operator, value };
  }

  private value(): string {
    const quote = this.peek();
    if (quote !== '"' && quote !== "'") return this.requireIdent();
    this.index++;
    let out = "";
    while (this.index < this.source.length && this.peek() !== quote) {
      if (this.peek() === "\\") this.index++;
      out += this.peek() ?? "";
      this.index++;
    }
    if (this.peek() !== quote) this.fail();
    this.index++;
    return out;
  }

  private pseudo(): SimpleSelector {
    this.index++; // :
    const name = this.requireIdent().toLowerCase();
    if (name === "not") {
      if (this.peek() !== "(") this.fail();
      this.index++;
      const list = this.list();
      this.skipSpace();
      if (this.peek() !== ")") this.fail();
      this.index++;
      return { kind: "not", list };
    }
    if (!PSEUDO_CLASSES.has(name)) this.fail();
    return { kind: "pseudo", name: name as PseudoClass };
  }
}

const parsedSelectors = new Map<string, SelectorList>();

function parseSelector(selector: string): SelectorList {
  let list = parsedSelectors.get(selector);
  if (!list) {
    list = new SelectorParser(selector.trim()).parse();
    parsedSelectors.set(selector, list);
  }
  return list;
}

function matchesAttribute(element: FakeElement, selector: Extract<SimpleSelector, { kind: "attr" }>): boolean {
  const actual = element.getAttribute(selector.name);
  if (actual === null) return false;
  const { value } = selector;
  switch (selector.operator) {
    case null:
      return true;
    case "=":
      return actual === value;
    case "~=":
      return actual.split(/\s+/).includes(value);
    case "|=":
      return actual === value || actual.startsWith(`${value}-`);
    case "^=":
      return value !== "" && actual.startsWith(value);
    case "$=":
      return value !== "" && actual.endsWith(value);
    case "*=":
      return value !== "" && actual.includes(value);
  }
}

function matchesSimple(element: FakeElement, selector: SimpleSelector): boolean {
  switch (selector.kind) {
    case "type":
      return element.localName === selector.name;
    case "id":
      return element.getAttribute("id") === selector.name;
    case "class":
      return element.classTokens().includes(selector.name);
    case "attr":
      return matchesAttribute(element, selector);
    case "not":
      return !matchesList(element, selector.list);
    case "pseudo":
      switch (selector.name) {
        case "disabled":
          return element.isDisabledControl();
        case "enabled":
          return FORM_CONTROLS.has(element.localName) && !element.isDisabledControl();
        case "checked":
          return element.localName === "option" ? element.selected : element.checked;
        case "focus":
          return element.ownerDocument.activeElement === element;
        case "focus-within":
          return element.contains(element.ownerDocument.activeElement);
        case "first-child":
          return element.parentElement?.children[0] === element;
        case "last-child": {
          const siblings = element.parentElement?.children ?? [];
          return siblings[siblings.length - 1] === element;
        }
      }
  }
}

function matchesCompound(element: FakeElement, compound: CompoundSelector): boolean {
  return compound.every((simple) => matchesSimple(element, simple));
}

function matchesFrom(element: FakeElement, selector: ComplexSelector, index: number): boolean {
  const part = selector.parts[index];
  if (!part || !matchesCompound(element, part)) return false;
  if (index === 0) return true;
  if (selector.combinators[index - 1] === ">") {
    const parent = element.parentElement;
    return parent !== null && matchesFrom(parent, selector, index - 1);
  }
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (matchesFrom(ancestor, selector, index - 1)) return true;
  }
  return false;
}

function matchesList(element: FakeElement, list: SelectorList): boolean {
  return list.some((selector) => matchesFrom(element, selector, selector.parts.length - 1));
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

type FakeParent = FakeElement | FakeDocument;

const ZERO_RECT = Object.freeze({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });

export class FakeNode implements FakeEventTarget {
  parentNode: FakeParent | null = null;
  readonly childNodes: FakeNode[] = [];
  readonly listeners: Listener[] = [];
  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeType: number,
    readonly nodeName: string,
  ) {}
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes;
    return siblings ? (siblings[siblings.indexOf(this) + 1] ?? null) : null;
  }
  get previousSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes;
    return siblings ? (siblings[siblings.indexOf(this) - 1] ?? null) : null;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }
  get isConnected(): boolean {
    return this.ownerDocument.contains(this);
  }
  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }
  addEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    addListener(this, type, handler, options);
  }
  removeEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    removeListener(this, type, handler, options);
  }
  getRootNode(): FakeNode | FakeDocument {
    let node: FakeNode | FakeDocument = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }
  /** What a failed assertion prints (react-dom hangs its fiber tree on the node: never print that). */
  toJSON(): string {
    return describeNode(this);
  }
}

export class FakeText extends FakeNode {
  constructor(
    doc: FakeDocument,
    public nodeValue: string,
  ) {
    super(doc, 3, "#text");
  }
  override get textContent(): string {
    return this.nodeValue;
  }
  get data(): string {
    return this.nodeValue;
  }
  set data(value: string) {
    this.nodeValue = value;
  }
}

/** `aria-label` → "ariaLabel" style names of `dataset`. */
function datasetName(attribute: string): string {
  return attribute.slice("data-".length).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function datasetAttribute(name: string): string {
  return `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

type FakeStyle = Record<string, unknown> & {
  setProperty: (name: string, value: string) => void;
  removeProperty: (name: string) => string;
  getPropertyValue: (name: string) => string;
};

function createStyle(): FakeStyle {
  const style: FakeStyle = {
    setProperty(name: string, value: string): void {
      style[name] = value;
    },
    removeProperty(name: string): string {
      const previous = style.getPropertyValue(name);
      delete style[name];
      return previous;
    },
    getPropertyValue(name: string): string {
      const value = style[name];
      return typeof value === "string" ? value : "";
    },
  };
  return style;
}

export class FakeElement extends FakeNode {
  readonly attributes = new Map<string, string>();
  readonly style: FakeStyle = createStyle();
  readonly tagName: string;
  readonly localName: string;
  // Properties react-dom sets on form controls.
  checked = false;
  defaultChecked = false;
  defaultValue = "";
  multiple = false;
  selected = false;
  defaultSelected = false;
  selectionStart = 0;
  selectionEnd = 0;
  scrollTop = 0;
  scrollLeft = 0;
  readonly scrollHeight = 0;
  readonly scrollWidth = 0;
  readonly clientHeight = 0;
  readonly clientWidth = 0;
  readonly offsetHeight = 0;
  readonly offsetWidth = 0;
  onclick: unknown = null;
  /** A file input's chosen files (set by a test). */
  files: unknown = null;
  /** How many times scrollIntoView() was called. */
  scrollIntoViewCalls = 0;
  private ownValue = "";

  constructor(
    doc: FakeDocument,
    tag: string,
    readonly namespaceURI: string,
  ) {
    const name = namespaceURI === HTML_NS ? tag.toUpperCase() : tag;
    super(doc, 1, name);
    this.tagName = name;
    this.localName = namespaceURI === HTML_NS ? tag.toLowerCase() : tag;
  }

  // --- Attributes and the properties that reflect them -------------------------------------

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(this.namespaceURI === HTML_NS ? name.toLowerCase() : name, String(value));
    this.ownerDocument.fixFocus();
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name.toLowerCase());
    this.attributes.delete(name);
    this.ownerDocument.fixFocus();
  }
  toggleAttribute(name: string, force?: boolean): boolean {
    const on = force ?? !this.hasAttribute(name);
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return on;
  }

  private reflect(name: string): string {
    return this.getAttribute(name) ?? "";
  }

  get id(): string {
    return this.reflect("id");
  }
  set id(value: string) {
    this.setAttribute("id", value);
  }
  get className(): string {
    return this.reflect("class");
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  /** The class names, in order. */
  classTokens(): string[] {
    return this.className.split(/\s+/).filter(Boolean);
  }
  get classList(): { contains: (name: string) => boolean; add: (...names: string[]) => void; remove: (...names: string[]) => void; toggle: (name: string, force?: boolean) => boolean } {
    return {
      contains: (name) => this.classTokens().includes(name),
      add: (...names) => this.setAttribute("class", [...new Set([...this.classTokens(), ...names])].join(" ")),
      remove: (...names) => this.setAttribute("class", this.classTokens().filter((n) => !names.includes(n)).join(" ")),
      toggle: (name, force) => {
        const on = force ?? !this.classTokens().includes(name);
        if (on) this.classList.add(name);
        else this.classList.remove(name);
        return on;
      },
    };
  }
  /** Input type (react-dom sets the property; it reflects the attribute as in browsers). */
  get type(): string {
    const type = this.getAttribute("type");
    if (type !== null) return type.toLowerCase();
    if (this.localName === "input") return "text";
    if (this.localName === "button") return "submit";
    return "";
  }
  set type(value: string) {
    this.setAttribute("type", value);
  }
  get name(): string {
    return this.reflect("name");
  }
  set name(value: string) {
    this.setAttribute("name", value);
  }
  get dir(): string {
    return this.reflect("dir");
  }
  set dir(value: string) {
    this.setAttribute("dir", value);
  }
  get lang(): string {
    return this.reflect("lang");
  }
  set lang(value: string) {
    this.setAttribute("lang", value);
  }
  get title(): string {
    return this.reflect("title");
  }
  set title(value: string) {
    this.setAttribute("title", value);
  }
  /** As in browsers, the `disabled` property reflects the attribute (react-dom sets the attribute). */
  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  set disabled(next: boolean) {
    if (next) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
  get hidden(): boolean {
    return this.hasAttribute("hidden");
  }
  set hidden(next: boolean) {
    if (next) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  get open(): boolean {
    return this.hasAttribute("open");
  }
  set open(next: boolean) {
    if (next) this.setAttribute("open", "");
    else this.removeAttribute("open");
  }
  /** The tabindex attribute, else 0 for natively focusable elements and -1 for the rest. */
  get tabIndex(): number {
    const attribute = this.getAttribute("tabindex");
    const parsed = attribute === null ? Number.NaN : Number.parseInt(attribute, 10);
    if (Number.isFinite(parsed)) return parsed;
    return this.isNativelyFocusable() ? 0 : -1;
  }
  set tabIndex(value: number) {
    this.setAttribute("tabindex", String(value));
  }
  get isContentEditable(): boolean {
    const value = this.getAttribute("contenteditable");
    return value !== null && value !== "false";
  }
  get dataset(): Record<string, string | undefined> {
    const attributes = (): string[] => [...this.attributes.keys()].filter((name) => name.startsWith("data-"));
    return new Proxy({} as Record<string, string | undefined>, {
      get: (_target, property) => (typeof property === "string" ? (this.getAttribute(datasetAttribute(property)) ?? undefined) : undefined),
      set: (_target, property, value) => {
        if (typeof property === "string") this.setAttribute(datasetAttribute(property), String(value));
        return true;
      },
      has: (_target, property) => typeof property === "string" && this.hasAttribute(datasetAttribute(property)),
      deleteProperty: (_target, property) => {
        if (typeof property === "string") this.removeAttribute(datasetAttribute(property));
        return true;
      },
      ownKeys: () => attributes().map(datasetName),
      getOwnPropertyDescriptor: (_target, property) =>
        typeof property === "string" && this.hasAttribute(datasetAttribute(property))
          ? { configurable: true, enumerable: true, writable: true, value: this.getAttribute(datasetAttribute(property)) }
          : undefined,
    });
  }

  // --- Form controls ---------------------------------------------------------------------

  get value(): string {
    if (this.localName === "option") return this.attributes.get("value") ?? this.textContent;
    if (this.localName === "select") return (this.options.find((o) => o.selected) ?? this.options[0])?.value ?? "";
    return this.ownValue;
  }
  set value(next: string) {
    if (this.localName === "select") {
      for (const option of this.options) option.selected = option.value === String(next);
      return;
    }
    this.ownValue = String(next);
  }
  get options(): FakeElement[] {
    return this.localName === "select" ? descendants(this).filter((e) => e.localName === "option") : [];
  }
  /** The form a control belongs to: its `form` attribute's form, else the closest <form>. */
  get form(): FakeElement | null {
    const owner = this.getAttribute("form");
    if (owner !== null) {
      const found = this.ownerDocument.getElementById(owner);
      return found?.localName === "form" ? found : null;
    }
    return this.parentElement?.closest("form") ?? null;
  }
  select(): void {
    this.selectionStart = 0;
    this.selectionEnd = this.value.length;
  }
  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  // --- Tree ------------------------------------------------------------------------------

  override get textContent(): string {
    return super.textContent;
  }
  override set textContent(text: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (text) this.appendChild(new FakeText(this.ownerDocument, text));
  }
  /** Element children (no text nodes). */
  get children(): FakeElement[] {
    return this.childNodes.filter((child): child is FakeElement => child instanceof FakeElement);
  }
  appendChild<T extends FakeNode>(child: T): T {
    return this.insertBefore(child, null);
  }
  insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
    child.parentElement?.removeChild(child);
    const index = before ? this.childNodes.indexOf(before) : -1;
    if (index < 0) this.childNodes.push(child);
    else this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends FakeNode>(child: T): T {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    this.ownerDocument.fixFocus();
    return child;
  }
  replaceChild<T extends FakeNode>(next: FakeNode, previous: T): T {
    this.insertBefore(next, previous);
    return this.removeChild(previous);
  }
  remove(): void {
    this.parentElement?.removeChild(this);
  }
  contains(node: FakeNode | FakeDocument | null | undefined): boolean {
    for (let current: FakeNode | FakeDocument | null | undefined = node; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }
  matches(selector: string): boolean {
    return matchesList(this, parseSelector(selector));
  }
  closest(selector: string): FakeElement | null {
    const list = parseSelector(selector);
    for (let element: FakeElement | null = this; element; element = element.parentElement) {
      if (matchesList(element, list)) return element;
    }
    return null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    const list = parseSelector(selector);
    return descendants(this)
      .slice(1)
      .filter((element) => matchesList(element, list));
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getElementsByTagName(name: string): FakeElement[] {
    const tag = name.toLowerCase();
    return descendants(this)
      .slice(1)
      .filter((element) => tag === "*" || element.localName === tag);
  }
  /**
   * react-dom found no DOM when it was imported, so it watches text fields with its old-IE
   * "propertychange" fallback when they get focus (focusin / focusout): nothing to do here.
   */
  attachEvent(): void {}
  detachEvent(): void {}

  // --- Layout ----------------------------------------------------------------------------

  getBoundingClientRect(): typeof ZERO_RECT {
    return ZERO_RECT;
  }
  /** One box while rendered, none when hidden (focus.ts skips elements without boxes). */
  getClientRects(): Array<typeof ZERO_RECT> {
    return this.isRendered() ? [ZERO_RECT] : [];
  }
  scrollIntoView(): void {
    this.scrollIntoViewCalls += 1;
  }
  scrollTo(options?: { top?: number; left?: number } | number, y?: number): void {
    if (typeof options === "number") {
      this.scrollLeft = options;
      this.scrollTop = y ?? this.scrollTop;
      return;
    }
    if (options?.top !== undefined) this.scrollTop = options.top;
    if (options?.left !== undefined) this.scrollLeft = options.left;
  }

  // --- Focus -----------------------------------------------------------------------------

  /** Matches :disabled: a disabled form control, or one inside a disabled fieldset (not in its first legend). */
  isDisabledControl(): boolean {
    if (!FORM_CONTROLS.has(this.localName)) return false;
    if (this.hasAttribute("disabled")) return true;
    for (let ancestor = this.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.localName !== "fieldset" || !ancestor.hasAttribute("disabled")) continue;
      const legend = ancestor.children.find((child) => child.localName === "legend");
      if (!legend || !legend.contains(this)) return true;
    }
    return false;
  }

  /** Not display:none as far as attributes tell: no `hidden` on it or an ancestor, not in a closed <details>. */
  isRendered(): boolean {
    let child: FakeElement | null = null;
    for (let element: FakeElement | null = this; element; child = element, element = element.parentElement) {
      if (element.hasAttribute("hidden")) return false;
      if (element.localName === "details" && child !== null && !element.hasAttribute("open")) {
        const summary = element.children.find((c) => c.localName === "summary");
        if (summary !== child) return false;
      }
    }
    return true;
  }

  private isNativelyFocusable(): boolean {
    if (this.localName === "input" && this.type === "hidden") return false;
    if (NATIVE_FOCUSABLE.has(this.localName)) return true;
    if ((this.localName === "a" || this.localName === "area") && this.hasAttribute("href")) return true;
    return this.isContentEditable;
  }

  /** Focusable as browsers see it: connected, rendered, not inert or disabled, natively focusable or with a tabindex. */
  isFocusable(): boolean {
    if (!this.ownerDocument.documentElement.contains(this)) return false;
    if (!this.isRendered()) return false;
    if (this.closest("[inert]") !== null) return false;
    if (this.isDisabledControl()) return false;
    return this.isNativelyFocusable() || this.hasAttribute("tabindex");
  }

  /** Moves focus here (when focusable): focusout on the element that had it, then focusin here. */
  focus(_options?: { preventScroll?: boolean }): void {
    const doc = this.ownerDocument;
    if (!this.isFocusable() || doc.activeElement === this) return;
    const previous = doc.activeElement;
    doc.activeElement = doc.body;
    if (previous !== doc.body) dispatch(previous, "focusout", { relatedTarget: this, cancelable: false });
    // A focusout handler may have removed or disabled this element meanwhile.
    if (!this.isFocusable()) return;
    doc.activeElement = this;
    dispatch(this, "focusin", { relatedTarget: previous === doc.body ? null : previous, cancelable: false });
  }
  blur(): void {
    const doc = this.ownerDocument;
    if (doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    dispatch(this, "focusout", { relatedTarget: null, cancelable: false });
  }
  /** A click from script (`element.click()`): the click event, then the activation behaviour. */
  click(): void {
    if (this.isDisabledControl()) return;
    const event = dispatch(this, "click", { detail: 1 });
    activate(this, event);
  }
}

/** What a click does after its event, unless cancelled: submit the form, toggle a <details>. */
function activate(element: FakeElement, event: FakeEvent): void {
  if (event.defaultPrevented) return;
  const button = element.closest("button");
  if (button && !button.isDisabledControl() && button.type === "submit") {
    const form = button.form;
    if (form) dispatch(form, "submit");
    return;
  }
  const summary = element.closest("summary");
  const details = summary?.parentElement;
  if (summary && details?.localName === "details" && details.children.find((c) => c.localName === "summary") === summary) {
    details.toggleAttribute("open");
  }
}

export class FakeDocument implements FakeEventTarget {
  readonly nodeType = 9;
  readonly nodeName = "#document";
  readonly parentNode = null;
  readonly ownerDocument = null;
  readonly listeners: Listener[] = [];
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement;
  defaultView: FakeWindow | null = null;

  constructor() {
    this.documentElement = new FakeElement(this, "html", HTML_NS);
    this.head = new FakeElement(this, "head", HTML_NS);
    this.body = new FakeElement(this, "body", HTML_NS);
    this.activeElement = this.body;
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.documentElement.parentNode = this;
  }
  get childNodes(): FakeNode[] {
    return [this.documentElement];
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag, HTML_NS);
  }
  createElementNS(namespace: string, tag: string): FakeElement {
    return new FakeElement(this, tag, namespace);
  }
  createTextNode(text: string): FakeText {
    return new FakeText(this, text);
  }
  addEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    addListener(this, type, handler, options);
  }
  removeEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    removeListener(this, type, handler, options);
  }
  contains(node: FakeNode | FakeDocument | null | undefined): boolean {
    return node === this || (node instanceof FakeNode && this.documentElement.contains(node));
  }
  hasFocus(): boolean {
    return true;
  }
  getElementById(id: string): FakeElement | null {
    return descendants(this.documentElement).find((element) => element.getAttribute("id") === id) ?? null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    const list = parseSelector(selector);
    return descendants(this.documentElement).filter((element) => matchesList(element, list));
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** The focus fixup rule: when the focused element can no longer take focus, focus goes back to <body>. */
  fixFocus(): void {
    if (this.activeElement !== this.body && !this.activeElement.isFocusable()) this.activeElement = this.body;
  }
  toJSON(): string {
    return "#document";
  }
}

/** `getComputedStyle()` of the fake: direction from the closest `dir`, display from `hidden` / <details>. */
type FakeComputedStyle = Record<string, unknown> & { getPropertyValue: (name: string) => string };

/**
 * The window. Timers never fire (nothing updates outside act()); animation frames wait in a queue
 * until `runAnimationFrames()`; `matchMedia` answers from the queries the test turned on.
 */
export class FakeWindow implements FakeEventTarget {
  readonly event = undefined;
  readonly HTMLIFrameElement = class {};
  readonly listeners: Listener[] = [];
  readonly innerWidth = 1280;
  readonly innerHeight = 800;
  readonly devicePixelRatio = 1;
  private readonly frames = new Map<number, (time: number) => void>();
  private lastFrame = 0;

  constructor(
    readonly document: FakeDocument,
    private readonly media: (query: string) => boolean,
  ) {}
  get window(): FakeWindow {
    return this;
  }
  setTimeout(): number {
    return 0;
  }
  clearTimeout(): void {}
  setInterval(): number {
    return 0;
  }
  clearInterval(): void {}
  requestAnimationFrame(callback: (time: number) => void): number {
    this.lastFrame += 1;
    this.frames.set(this.lastFrame, callback);
    return this.lastFrame;
  }
  cancelAnimationFrame(id: number): void {
    this.frames.delete(id);
  }
  /** Runs the animation frames queued so far (call inside act); returns how many ran. */
  runAnimationFrames(): number {
    const due = [...this.frames.values()];
    this.frames.clear();
    for (const callback of due) callback(Date.now());
    return due.length;
  }
  addEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    addListener(this, type, handler, options);
  }
  removeEventListener(type: string, handler: Handler | null, options?: ListenerOptions): void {
    removeListener(this, type, handler, options);
  }
  matchMedia(query: string): {
    matches: boolean;
    media: string;
    onchange: null;
    addEventListener: () => void;
    removeEventListener: () => void;
    addListener: () => void;
    removeListener: () => void;
  } {
    return {
      matches: this.media(query),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    };
  }
  getComputedStyle(element: FakeElement): FakeComputedStyle {
    const values: Record<string, string> = {
      direction: element.closest("[dir]")?.getAttribute("dir") === "rtl" ? "rtl" : "ltr",
      display: element.isRendered() ? "block" : "none",
      visibility: "visible",
      lineHeight: "22px",
      paddingTop: "0px",
      paddingBottom: "0px",
      borderTopWidth: "0px",
      borderBottomWidth: "0px",
    };
    return {
      ...values,
      getPropertyValue: (name: string) => values[name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] ?? "",
    };
  }
  scrollTo(): void {}
}

/** `HTMLInputElement` for `instanceof` checks in the code under test. */
class FakeInputElementClass {
  static [Symbol.hasInstance](value: unknown): boolean {
    return value instanceof FakeElement && value.localName === "input";
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Every element under `root` (itself included), in document order. */
export function descendants(root: FakeElement): FakeElement[] {
  const out: FakeElement[] = [root];
  for (const child of root.childNodes) if (child instanceof FakeElement) out.push(...descendants(child));
  return out;
}

/** `button "Send"`, `textarea "Message"`… (the aria-label, else the text). */
export function describeNode(node: FakeNode | FakeDocument | null | undefined): string {
  if (!node) return String(node);
  if (node instanceof FakeDocument) return "#document";
  const label = node instanceof FakeElement ? node.getAttribute("aria-label") : null;
  const text = label ?? node.textContent.trim();
  const name = node instanceof FakeElement ? node.localName : node.nodeName;
  return text ? `${name} "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : name;
}

/**
 * Elements Tab reaches, in order: positive tabindex first (ascending), then the rest in document
 * order. Focusable, tabIndex ≥ 0.
 */
export function tabOrder(root: FakeElement): FakeElement[] {
  const candidates = descendants(root).filter((element) => element.isFocusable() && element.tabIndex >= 0);
  const positive = candidates.filter((element) => element.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex);
  return [...positive, ...candidates.filter((element) => element.tabIndex === 0)];
}

// ---------------------------------------------------------------------------
// Session: one document, window and React root per test
// ---------------------------------------------------------------------------

export type FakeDomOptions = {
  /** "(pointer: coarse)" matches: a touch screen. */
  coarsePointer?: boolean;
  /** Other media queries that match, e.g. "(max-width: 899.98px)". */
  media?: readonly string[];
};

export type FakeDom = {
  readonly doc: FakeDocument;
  readonly win: FakeWindow;
  /** The <div> in <body> the React root renders into. */
  readonly container: FakeElement;
};

type Session = FakeDom & { root: Root | null };

let session: Session | null = null;

function current(): Session {
  if (!session) throw new Error("fakeDom: no document (call useFakeDom() or setUpFakeDom() first)");
  return session;
}

/** Installs a fresh document and window as globals; a React root later renders into `container`. */
export function setUpFakeDom(options: FakeDomOptions = {}): FakeDom {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const matching = new Set(options.media ?? []);
  if (options.coarsePointer) matching.add("(pointer: coarse)");
  const doc = new FakeDocument();
  const win = new FakeWindow(doc, (query) => matching.has(query));
  doc.defaultView = win;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("HTMLInputElement", FakeInputElementClass);
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  session = { doc, win, container, root: null };
  return session;
}

/** The current document, window and container. */
export function dom(): FakeDom {
  return current();
}

/**
 * Before each test: a fresh fake DOM (`options`) and a console.error spy. After each test: unmount,
 * restore mocks and globals, and fail on anything logged through console.error.
 */
export function useFakeDom(options: FakeDomOptions = {}): void {
  let errorSpy: MockInstance<typeof console.error> | null = null;
  beforeEach(() => {
    setUpFakeDom(options);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await unmount();
    const errors = (errorSpy?.mock.calls ?? []).map((call) => call.map(String).join(" "));
    errorSpy = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    session = null;
    expect(errors, "console.error").toEqual([]);
  });
}

/** Lets promise chains and timers of 0 ms settle (inside act). */
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export async function mount(node: ReactNode): Promise<void> {
  const s = current();
  await act(async () => {
    s.root = createRoot(s.container as unknown as HTMLElement);
    s.root.render(node);
  });
}

export async function rerender(node: ReactNode): Promise<void> {
  const s = current();
  await act(async () => {
    s.root?.render(node);
  });
}

export async function unmount(): Promise<void> {
  const s = session;
  const root = s?.root;
  if (!s || !root) return;
  s.root = null;
  await act(async () => root.unmount());
}

/** Runs `effect` inside act (and lets what it started settle). */
export async function inAct(effect: () => void): Promise<void> {
  await act(async () => {
    effect();
    await tick();
  });
}

/** Focus `element` from script (as a keyboard user would reach it). */
export async function focus(element: FakeElement): Promise<void> {
  await inAct(() => element.focus());
}

/**
 * A click as a user makes it: pointerdown / mousedown, focus moves to the control (or its nearest
 * focusable ancestor, else to <body>), pointerup / mouseup, then the click with its default action.
 * A disabled control gets none of it.
 */
export async function click(element: FakeElement): Promise<void> {
  await inAct(() => {
    if (element.isDisabledControl()) return;
    dispatch(element, "pointerdown");
    const down = dispatch(element, "mousedown");
    if (!down.defaultPrevented) {
      let target: FakeElement | null = element;
      while (target && !target.isFocusable()) target = target.parentElement;
      if (target) target.focus();
      else element.ownerDocument.activeElement.blur();
    }
    dispatch(element, "pointerup");
    dispatch(element, "mouseup");
    element.click();
  });
}

/**
 * A key pressed on `target` (default: the focused element): keydown, its default action unless
 * cancelled (Enter / Space press a focused button, Tab / Shift+Tab move focus along the tab order
 * of the document), then keyup on whatever has focus by then.
 */
export async function pressKey(target: FakeElement | null, key: string, init: Omit<FakeEventInit, "key"> = {}): Promise<void> {
  await inAct(() => {
    const doc = current().doc;
    const on = target ?? doc.activeElement;
    const down = dispatch(on, "keydown", { key, ...init });
    if (!down.defaultPrevented) {
      if (key === "Tab") {
        const order = tabOrder(doc.body);
        const index = order.indexOf(doc.activeElement);
        const next = init.shiftKey
          ? index <= 0
            ? order[order.length - 1]
            : order[index - 1]
          : index < 0 || index === order.length - 1
            ? order[0]
            : order[index + 1];
        next?.focus();
      } else if ((key === "Enter" || key === " ") && on.localName === "button" && on === doc.activeElement) {
        on.click();
      }
    }
    dispatch(doc.activeElement, "keyup", { key, ...init });
  });
}

/** Runs the queued animation frames inside act. */
export async function runAnimationFrames(): Promise<number> {
  let ran = 0;
  await inAct(() => {
    ran = current().win.runAnimationFrames();
  });
  return ran;
}

/** Every element in <body> (portals included), in document order. */
export function all(): FakeElement[] {
  return descendants(current().doc.body);
}

/** The first element matching `selector` in the document; throws when there is none. */
export function query(selector: string): FakeElement {
  const found = current().doc.querySelector(selector);
  if (!found) throw new Error(`fakeDom: nothing matches ${JSON.stringify(selector)}`);
  return found;
}

/** The first <button> whose text or aria-label is `name`; throws (listing the buttons) when there is none. */
export function buttonNamed(name: string): FakeElement {
  const buttons = all().filter((element) => element.localName === "button");
  const found = buttons.find((element) => element.textContent.trim() === name || element.getAttribute("aria-label") === name);
  if (!found) {
    throw new Error(`fakeDom: no button ${JSON.stringify(name)}; buttons: ${buttons.map((b) => describeNode(b)).join(" | ")}`);
  }
  return found;
}

/** Whether a <button> named `name` is in the document. */
export function hasButton(name: string): boolean {
  return all().some(
    (element) => element.localName === "button" && (element.textContent.trim() === name || element.getAttribute("aria-label") === name),
  );
}

export function byId(id: string): FakeElement | undefined {
  return all().find((element) => element.getAttribute("id") === id);
}

/** The focused element (<body> when nothing is). */
export function active(): FakeElement {
  return current().doc.activeElement;
}

/** Asserts that `element` has focus (printing short descriptions on failure). */
export function expectFocusOn(element: FakeElement): void {
  expect(active() === element, `focus is on ${describeNode(active())}, expected ${describeNode(element)}`).toBe(true);
}

/** Asserts that focus fell back to <body>. */
export function expectFocusLost(): void {
  expectFocusOn(current().doc.body);
}
