import { TriangleAlert } from "lucide-react";
import type { JSX, Ref } from "react";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { InlineConfirm } from "./InlineConfirm";
import { otherTabModelName } from "./modelUi";
import "./model.css";

/**
 * "Gemma 2 2B is loading in another tab": shown by the launcher and the model bar while another tab
 * of this app loads a model (`studio.otherTabLoading`), so starting one here is not a silent second
 * download, and the user knows two loads at once can run out of GPU memory. `compact` is the model
 * bar's one-line form; otherwise a callout. Nothing while no other tab is loading.
 */
export function OtherTabNote({
  load,
  compact = false,
}: {
  load: StudioState["otherTabLoading"];
  compact?: boolean;
}): JSX.Element | null {
  const { t, rich } = useI18n();
  if (load === null) return null;
  const name = otherTabModelName(load);
  const text = name ? rich("model.otherTab", { model: <Ltr>{name}</Ltr> }) : t("model.otherTabUnknown");
  if (compact) {
    return (
      <p className="ml-bar__note" role="note">
        <TriangleAlert className="ml-bar__note-icon" size={14} aria-hidden="true" />
        <span className="ml-bar__note-text">{text}</span>
      </p>
    );
  }
  return (
    <div className="ml-callout ml-callout--warn" role="note">
      <TriangleAlert className="ml-callout__icon" size={16} aria-hidden="true" />
      <div className="ml-callout__body">
        <p>{text}</p>
      </div>
    </div>
  );
}

export type OtherTabConfirmProps = {
  /** `studio.otherTabLoading`: names the other tab's model (generic wording when unnamed or gone). */
  load: StudioState["otherTabLoading"];
  /** "Load here anyway": start the load as the control would have. */
  onConfirm: () => void;
  /** Cancel or Esc. */
  onCancel: () => void;
  className?: string;
  /** `useLoadConfirm`'s `questionRef`: lets the host tell whether focus left with the question. */
  rootRef?: Ref<HTMLDivElement>;
};

/**
 * The question that replaces a control which would start an in-browser load while another tab
 * loads a model (see `needsParallelLoadConfirm`): "{model} is loading in another tab. Loading here
 * too can run out of GPU memory." [Load here anyway] [Cancel]. Cancel has focus when it opens and
 * Esc cancels (InlineConfirm); the host gives focus back to its control (`useLoadConfirm`, which
 * needs `rootRef` for a question that closes by itself).
 */
export function OtherTabConfirm({ load, onConfirm, onCancel, className, rootRef }: OtherTabConfirmProps): JSX.Element {
  const { t, rich } = useI18n();
  const name = otherTabModelName(load);
  return (
    <InlineConfirm
      tone="primary"
      className={className}
      rootRef={rootRef}
      message={name ? rich("model.otherTabConfirm", { model: <Ltr>{name}</Ltr> }) : t("model.otherTabConfirmUnknown")}
      confirmLabel={t("model.loadAnyway")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
