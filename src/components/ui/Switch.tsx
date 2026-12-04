import { useId, type JSX, type ReactNode } from "react";
import { cx } from "./utils";
import "./ui.css";

export type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Translated label (clickable). */
  label: ReactNode;
  /** Optional muted help text under the label (announced as the switch's description). */
  description?: ReactNode;
  disabled?: boolean;
  /**
   * While disabled, the switch keeps focus: aria-disabled instead of disabled, and presses do
   * nothing. For a switch locked while something runs (a reply), which focus may be on when the
   * lock starts: a disabled control would drop focus to the page.
   */
  focusableWhenDisabled?: boolean;
  /** Id of the switch button (default: generated). */
  id?: string;
  className?: string;
};

/**
 * On / off setting row: label (and description) at the inline start, the switch at the inline end.
 * `role="switch"` + `aria-checked`; Space / Enter or a click on the label toggles it. The thumb
 * slides toward the inline end, so it moves the right way in RTL.
 */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  focusableWhenDisabled = false,
  id,
  className,
}: SwitchProps): JSX.Element {
  const autoId = useId();
  const switchId = id ?? `${autoId}-switch`;
  const labelId = `${switchId}-label`;
  const descriptionId = description !== undefined && description !== null ? `${switchId}-description` : undefined;
  return (
    <div className={cx("ui-switch-row", disabled && "ui-switch-row--disabled", className)}>
      <span className="ui-switch__text">
        <label id={labelId} htmlFor={switchId} className="ui-switch__label">
          {label}
        </label>
        {descriptionId ? (
          <span id={descriptionId} className="ui-switch__description">
            {description}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        role="switch"
        id={switchId}
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        disabled={disabled && !focusableWhenDisabled}
        aria-disabled={disabled && focusableWhenDisabled ? true : undefined}
        className="ui-switch"
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
      >
        <span className="ui-switch__thumb" aria-hidden="true" />
      </button>
    </div>
  );
}
