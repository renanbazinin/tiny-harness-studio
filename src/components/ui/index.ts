/**
 * Shared UI primitives (spec §8). Use these instead of building your own dialogs, menus, popovers,
 * switches, icon buttons, spinners or tabs. All are keyboard and screen-reader friendly, mirror in
 * right-to-left languages and take translated strings from the caller (or from `common` / `ui`).
 * Styles: ./ui.css (class prefix `ui-`), imported by each component.
 */
export { Dialog, type DialogProps, type DialogSize } from "./Dialog";
export { IconButton, type IconButtonProps } from "./IconButton";
export { LanguageMenu, type LanguageMenuProps } from "./LanguageMenu";
export { Menu, type MenuEntry, type MenuItem, type MenuProps, type MenuTriggerProps } from "./Menu";
export { Popover, type PopoverProps, type PopoverTriggerProps } from "./Popover";
export { Spinner, type SpinnerProps } from "./Spinner";
export { Switch, type SwitchProps } from "./Switch";
export {
  Tabs,
  tabDomId,
  tabPanelDomId,
  tabPanelProps,
  type TabItem,
  type TabPanelProps,
  type TabsProps,
} from "./Tabs";
export {
  computeFloatingPosition,
  type FloatingAlign,
  type FloatingInput,
  type FloatingPosition,
  type FloatingRect,
} from "./floating";
export { getTabbable } from "./focus";
export { nextRovingIndex } from "./roving";
