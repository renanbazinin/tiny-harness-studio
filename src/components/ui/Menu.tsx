import { Check } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useFloating, type FloatingAlign } from "./floating";
import { isInLayerAbove, pushLayer } from "./layers";
import { cx, inBody, useIsoLayoutEffect } from "./utils";
import "./ui.css";

/** One action in a {@link Menu}. */
export type MenuItem = {
  id: string;
  /** Translated label. */
  label: ReactNode;
  /** 16px icon at the inline start. Direction-bearing icons need `className="flip-rtl"`. */
  icon?: ReactNode;
  onSelect: () => void;
  /** Destructive action (rose text). */
  danger?: boolean;
  /** Shown and focusable (screen readers find it) but cannot be chosen (`aria-disabled`). */
  disabled?: boolean;
  /**
   * Set to `true` / `false` to make this a radio item (`role="menuitemradio"` + `aria-checked`,
   * check mark when true): one choice out of several, e.g. the language menu.
   */
  checked?: boolean;
  /** Language of the label, e.g. a language's native name in the language menu. */
  lang?: string;
  /** Direction of the label text, e.g. "rtl" for "עברית" inside an English menu. */
  dir?: "ltr" | "rtl" | "auto";
};

/** A menu entry: an item or a divider line. */
export type MenuEntry = MenuItem | "separator";

/** Spread these on the trigger button (`<IconButton {...props} …/>` or `<button {...props}>`). */
export type MenuTriggerProps = {
  ref: Ref<HTMLButtonElement>;
  id: string;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
  "aria-controls": string | undefined;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

export type MenuProps = {
  /** Translated accessible name of the menu (e.g. "Chat actions"). */
  label: string;
  /** Renders the trigger button; spread the given props on it. */
  trigger: (props: MenuTriggerProps) => ReactNode;
  items: ReadonlyArray<MenuEntry>;
  /** Line the menu up with the trigger's inline start (default) or end edge; mirrors in RTL. */
  align?: FloatingAlign;
  /** Extra class on the menu popup. */
  className?: string;
  /** Open on first render (tests and previews). */
  defaultOpen?: boolean;
  /** Called after the menu opens or closes (e.g. keep a row's "⋯" visible while open). */
  onOpenChange?: (open: boolean) => void;
};

type InitialFocus = "auto" | "first" | "last";

const ITEM_SELECTOR = "[data-ui-menu-item]";
const TYPEAHEAD_RESET_MS = 700;

function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
}

/**
 * Menu button: a trigger plus a popup `role="menu"` rendered above everything (portal), under the
 * trigger, aligned to its inline start or end and kept inside the viewport.
 *
 * Keyboard (WAI-ARIA menu button): Enter / Space / ArrowDown open on the first (or checked) item,
 * ArrowUp on the last; in the menu ArrowUp / ArrowDown move (wrapping), Home / End jump, typing a
 * letter jumps to the next item starting with it, Enter / Space choose. Esc closes and returns focus
 * to the trigger (and stops there: a dialog behind it stays open). Tab and a click outside close it.
 *
 * ```tsx
 * <Menu label={t("sidebar.chatActions")} align="end" items={[
 *     { id: "rename", label: t("common.rename"), icon: <Pencil size={16} />, onSelect: rename },
 *     "separator",
 *     { id: "delete", label: t("common.delete"), icon: <Trash2 size={16} />, danger: true, onSelect: remove },
 *   ]}
 *   trigger={(props) => <IconButton {...props} label={t("common.more")} icon={<Ellipsis size={16} />} />} />
 * ```
 */
export function Menu({ label, trigger, items, align = "start", className, defaultOpen = false, onOpenChange }: MenuProps): JSX.Element {
  const id = useId();
  const triggerId = `${id}-trigger`;
  const menuId = `${id}-menu`;
  const [open, setOpen] = useState(defaultOpen);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const initialFocus = useRef<InitialFocus>("auto");
  const typeahead = useRef({ text: "", at: 0 });
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useFloating({ open, anchorRef: triggerRef, floatingRef: menuRef, align });

  // Register the layer before focusing into it (a dialog's focus trap checks the layer stack).
  useIsoLayoutEffect(() => (open ? pushLayer(id) : undefined), [open, id]);

  // Move focus into the menu when it opens.
  useIsoLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;
    const list = menuItems(menu);
    const which = initialFocus.current;
    initialFocus.current = "auto";
    const target =
      which === "last"
        ? list[list.length - 1]
        : which === "first"
          ? list[0]
          : (list.find((el) => el.getAttribute("aria-checked") === "true") ?? list[0]);
    (target ?? menu).focus();
  }, [open]);

  // Report open / close (not the initial state).
  const reported = useRef(open);
  useEffect(() => {
    if (reported.current === open) return;
    reported.current = open;
    onOpenChangeRef.current?.(open);
  }, [open]);

  // A press anywhere outside the trigger, the menu and layers opened above it closes the menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      if (isInLayerAbove(target, id)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, id]);

  const focusItem = (which: "first" | "last"): void => {
    const list = menuRef.current ? menuItems(menuRef.current) : [];
    (which === "first" ? list[0] : list[list.length - 1])?.focus();
  };

  const triggerProps: MenuTriggerProps = {
    ref: triggerRef,
    id: triggerId,
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? menuId : undefined,
    onClick: () => {
      if (open) {
        close(false);
        return;
      }
      initialFocus.current = "auto";
      setOpen(true);
    },
    onKeyDown: (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const which = event.key === "ArrowUp" ? "last" : "first";
      if (open) {
        focusItem(which);
        return;
      }
      initialFocus.current = which;
      setOpen(true);
    },
  };

  const select = (item: MenuItem): void => {
    if (item.disabled) return;
    // Close and give focus back first, so an action that opens a dialog or an inline editor can
    // take focus (and a dialog restores it to the trigger when it closes).
    close(true);
    item.onSelect();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const menu = menuRef.current;
    if (!menu) return;
    if (event.key === "Tab") {
      // Back on the trigger, the browser's own Tab then moves on from there. Not stopped: a dialog
      // around the trigger still applies its focus trap to this Tab.
      close(true);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // The menu is portaled: keys it handles must not bubble (through the React tree) to the
    // component that rendered it, e.g. a sidebar row with its own arrow-key or Enter handling.
    event.stopPropagation();
    const list = menuItems(menu);
    const index = list.indexOf(document.activeElement as HTMLElement);
    const count = list.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (count > 0) list[index < 0 ? 0 : (index + 1) % count]?.focus();
        return;
      case "ArrowUp":
        event.preventDefault();
        if (count > 0) list[index < 0 ? count - 1 : (index - 1 + count) % count]?.focus();
        return;
      case "Home":
      case "PageUp":
        event.preventDefault();
        list[0]?.focus();
        return;
      case "End":
      case "PageDown":
        event.preventDefault();
        list[count - 1]?.focus();
        return;
      case "Escape":
        event.preventDefault();
        close(true);
        return;
      default:
        break;
    }
    if (event.key.length !== 1 || event.key === " ") return;
    const now = Date.now();
    const state = typeahead.current;
    const key = event.key.toLocaleLowerCase();
    state.text = now - state.at > TYPEAHEAD_RESET_MS ? key : state.text + key;
    state.at = now;
    const start = state.text.length === 1 ? index + 1 : Math.max(index, 0);
    for (let step = 0; step < count; step++) {
      const candidate = list[(start + step) % count];
      if (candidate?.textContent?.trim().toLocaleLowerCase().startsWith(state.text)) {
        candidate.focus();
        break;
      }
    }
  };

  const popup = open ? (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-ui-layer={id}
      className={cx("ui-floating", "ui-menu", className)}
      onKeyDown={onMenuKeyDown}
      onClick={(event) => event.stopPropagation()}
    >
      {items.map((entry, index) =>
        entry === "separator" ? (
          <div key={`separator-${index}`} role="separator" className="ui-menu__separator" />
        ) : (
          <MenuItemButton key={entry.id} item={entry} onChoose={select} />
        ),
      )}
    </div>
  ) : null;

  return (
    <>
      {trigger(triggerProps)}
      {popup ? inBody(popup) : null}
    </>
  );
}

function MenuItemButton({ item, onChoose }: { item: MenuItem; onChoose: (item: MenuItem) => void }): JSX.Element {
  const checkable = item.checked !== undefined;
  return (
    <button
      type="button"
      role={checkable ? "menuitemradio" : "menuitem"}
      aria-checked={checkable ? item.checked === true : undefined}
      aria-disabled={item.disabled ? true : undefined}
      tabIndex={-1}
      lang={item.lang}
      data-ui-menu-item=""
      className={cx("ui-menu__item", item.danger && "ui-menu__item--danger")}
      onClick={() => onChoose(item)}
      onPointerMove={(event) => {
        if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
      }}
    >
      {item.icon ? (
        <span className="ui-menu__icon" aria-hidden="true">
          {item.icon}
        </span>
      ) : null}
      <span className="ui-menu__label" dir={item.dir}>
        {item.label}
      </span>
      {checkable ? (
        <span className="ui-menu__check" aria-hidden="true">
          {item.checked ? <Check size={14} strokeWidth={2.25} /> : null}
        </span>
      ) : null}
    </button>
  );
}
