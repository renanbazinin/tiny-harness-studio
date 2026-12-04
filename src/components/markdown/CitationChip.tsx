/**
 * A citation chip (spec §7, critique render#5): "app.log L12" in a pill whose colour and icon say
 * whether the harness verified the cited lines (green check), could not (amber warning) or did not
 * check them (neutral file icon). With a jump handler it is a button that opens the lines; the
 * label is an isolated left-to-right run so it reads the same in Hebrew and Arabic text.
 */
import { AlertTriangle, CheckCircle2, FileText } from "lucide-react";
import { useContext, type JSX } from "react";
import { useI18n } from "../../i18n";
import { cx } from "../ui/utils";
import { citationStatus } from "./citations";
import { CitationContext } from "./context";
import { truncateGraphemes } from "./graphemes";
import type { ChipData } from "./plugins";

const MAX_LABEL = 48;

export function CitationChip({ data }: { data: ChipData }): JSX.Element {
  const { t } = useI18n();
  const { report, canJump, jump } = useContext(CitationContext);
  const status = citationStatus(report, data.name, data.from, data.to);
  const label = truncateGraphemes(data.label, MAX_LABEL);
  const Icon = status === "verified" ? CheckCircle2 : status === "unverified" ? AlertTriangle : FileText;
  const className = cx("md-cite", `md-cite--${status}`);
  const content = (
    <>
      <Icon size={12} strokeWidth={2.25} aria-hidden="true" className="md-cite__icon" />
      <bdi dir="ltr" className="md-cite__label">
        {label}
      </bdi>
    </>
  );
  const name = data.name;
  if (canJump && name) {
    return (
      <button
        type="button"
        className={className}
        dir="ltr"
        data-status={status}
        aria-label={t(`markdown.cite.open.${status}`, { label: data.label })}
        title={t(`markdown.cite.status.${status}`)}
        onClick={() => jump({ documentName: name, line: data.from, endLine: data.to !== data.from ? data.to : undefined })}
      >
        {content}
      </button>
    );
  }
  return (
    <span className={className} dir="ltr" data-status={status} title={t(`markdown.cite.status.${status}`)}>
      {content}
      <span className="md-sr-only"> ({t(`markdown.cite.status.${status}`)})</span>
    </span>
  );
}
