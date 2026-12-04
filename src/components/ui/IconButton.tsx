import type { ComponentPropsWithRef, JSX, ReactNode } from "react";
import { cx } from "./utils";
import "./ui.css";

/**
 * Props of {@link IconButton}: every `<button>` prop (including `ref`, `onClick`, `disabled`,
 * `type`, `aria-*`) except children and the accessible name, which come from `label`.
 */
export type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "children" | "aria-label" | "aria-pressed"> & {
  /** Translated accessible name; also the tooltip (`title`) unless `title` is given. Required. */
  label: string;
  /** The icon (16px in md, 14px in sm). Direction-bearing icons need `className="flip-rtl"`. */
  icon: ReactNode;
  /** md = 32px, sm = 28px (40px / 36px on touch screens). Default md. */
  size?: "sm" | "md";
  /** Toggle state: sets `aria-pressed` and the pressed style. Leave undefined for plain buttons. */
  pressed?: boolean;
  /** accent = accent-coloured icon; danger = turns rose on hover (delete). Default "default". */
  tone?: "default" | "accent" | "danger";
};

/**
 * Square icon-only button with a required translated label (→ `aria-label` and `title`).
 *
 * ```tsx
 * <IconButton label={t("common.copy")} icon={<Copy size={16} />} onClick={copy} />
 * <IconButton label={t("composer.think")} icon={<Brain size={16} />} pressed={on} onClick={toggle} />
 * ```
 */
export function IconButton({
  label,
  icon,
  size = "md",
  pressed,
  tone = "default",
  className,
  type = "button",
  title,
  ...rest
}: IconButtonProps): JSX.Element {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      title={title ?? label}
      className={cx("ui-icon-button", `ui-icon-button--${size}`, tone !== "default" && `ui-icon-button--${tone}`, className)}
    >
      <span className="ui-icon-button__icon" aria-hidden="true">
        {icon}
      </span>
    </button>
  );
}
