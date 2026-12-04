import type { JSX } from "react";
import { useI18n } from "../../i18n";
import { cx } from "./utils";
import "./ui.css";

export type SpinnerProps = {
  /** Diameter in px. Default 16. */
  size?: number;
  /**
   * Text for screen readers. Default: "Loading…" (`common.loading`). Pass `""` for a decorative
   * spinner whose surroundings already say what is happening (it is then hidden from screen readers).
   */
  label?: string;
  className?: string;
};

/** Indeterminate activity indicator in `currentColor` (keeps turning, slower, under reduced motion). */
export function Spinner({ size = 16, label, className }: SpinnerProps): JSX.Element {
  const { t } = useI18n();
  const text = label ?? t("common.loading");
  const decorative = text === "";
  return (
    <span
      className={cx("ui-spinner", className)}
      style={{ width: size, height: size }}
      role={decorative ? undefined : "status"}
      aria-hidden={decorative ? true : undefined}
    >
      <svg className="ui-spinner__svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle className="ui-spinner__track" cx="12" cy="12" r="9" />
        <path className="ui-spinner__arc" d="M21 12a9 9 0 0 0-9-9" />
      </svg>
      {decorative ? null : <span className="ui-visually-hidden">{text}</span>}
    </span>
  );
}
