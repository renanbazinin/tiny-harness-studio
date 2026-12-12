/**
 * The basis line under a finished reply: one quiet line with the first one or two basis items
 * (src/state/evidence.ts `answerBasis`), e.g. "Read 46 of 4,812 lines of prod-outage.log" or, in
 * amber, "Answered without looking inside sales-2026.csv", and a collapsed "Sources" disclosure.
 *
 * Sources lists the basis items the line had no room for, what each item means and what to do
 * about it (the same text as the item's tooltip, so keyboard, touch and screen-reader users get it
 * too), then, per file, the lines the reply was shown and the lines it cited, as small buttons that
 * open the line preview (`onJumpToCitation`, the handler citation chips use; shown lines open as
 * "read", cited ones as "cited"), and a note that reading a small share of a big file is normal.
 * Nothing is rendered for a reply without evidence (old replies, chats without files).
 *
 * Bidi: file names are user-chosen, so they are isolated runs with their own direction (`<Auto>`);
 * line ranges ("L100–180") are technical and always left to right. Tones: warn = amber triangle,
 * ok = emerald check, info = quiet file icon (never a warning colour for "read a small share").
 */
import { Check, ChevronDown, FileText, TriangleAlert } from "lucide-react";
import { memo, useId, useMemo, useState, type JSX, type ReactNode } from "react";
import { Auto, useI18n, type MessageKey, type RichTranslate, type Translator } from "../../i18n";
import { isolate } from "../../lib/bidi";
import { answerBasis, evidenceSources, type BasisItem, type EvidenceSource } from "../../state/evidence";
import type { EvidenceFile, LineRange, MessageEvidence } from "../../state/types";
import type { CitationJumpTarget } from "../markdown/context";
import { cx } from "../ui/utils";
import { BASIS_LINE_ITEMS, rangeLabel, rangeTarget } from "./answerBasisLogic";
import "./message.css";

export type AnswerBasisProps = {
  evidence: MessageEvidence;
  /** Opens a file's lines (the line preview). Without it, ranges are plain text. */
  onJumpToCitation?: (target: CitationJumpTarget) => void;
};

type ItemText = { key: MessageKey; nodes: Record<string, ReactNode>; titleKey?: MessageKey; titleVars?: Record<string, number> };

/** The message (and its explanation, shown as the tooltip and in Sources) of a basis item. */
function itemText(item: BasisItem, file: ReactNode): ItemText {
  const { count, total, others } = item.params;
  const withCount = count !== undefined ? { count } : {};
  switch (item.code) {
    case "not-opened":
      if (others !== undefined && others > 0) {
        return { key: "message.basis.notOpenedMore", nodes: { file, count: others }, titleKey: "message.basis.notOpenedTitle" };
      }
      return count !== undefined && total !== undefined
        ? { key: "message.basis.previewOnly", nodes: { file, count, total }, titleKey: "message.basis.notOpenedTitle" }
        : { key: "message.basis.notOpened", nodes: { file }, titleKey: "message.basis.notOpenedTitle" };
    case "out-of-steps":
      return count !== undefined
        ? { key: "message.basis.outOfSteps", nodes: { count } }
        : { key: "message.basis.outOfStepsUnknown", nodes: {} };
    case "hidden-before-answer":
      return count !== undefined
        ? { key: "message.basis.hidden", nodes: {}, titleKey: "message.basis.hiddenTitle", titleVars: { count } }
        : { key: "message.basis.hidden", nodes: {}, titleKey: "message.basis.hiddenTitleShrunk" };
    case "exact-rows":
      return { key: "message.basis.exactRows", nodes: { file, ...withCount }, titleKey: "message.basis.exactTitle" };
    case "exact-matches":
      return { key: "message.basis.exactMatches", nodes: { file, ...withCount }, titleKey: "message.basis.exactTitle" };
    case "exact":
      return { key: "message.basis.exact", nodes: { file }, titleKey: "message.basis.exactTitle" };
    case "partial-count":
      return { key: "message.basis.partialCount", nodes: { file } };
    case "read-fraction":
      return total !== undefined && total > 0
        ? { key: "message.basis.readFraction", nodes: { file, count: count ?? 0, total }, titleKey: "message.basis.readTitle" }
        : { key: "message.basis.readCount", nodes: { file, count: count ?? 0 }, titleKey: "message.basis.readTitle" };
    case "read-all":
      return { key: "message.basis.readAll", nodes: { file } };
    case "summarized":
      return { key: "message.basis.summarized", nodes: { file } };
    case "no-match":
      return { key: "message.basis.noMatch", nodes: { file } };
    case "raw-prefix":
      return total !== undefined && total > 0
        ? { key: "message.basis.rawPrefix", nodes: { file, count: count ?? 0, total } }
        : { key: "message.basis.rawCount", nodes: { file, count: count ?? 0 } };
    case "raw-not-sent":
      return others !== undefined && others > 0
        ? { key: "message.basis.rawNotSentMore", nodes: { file, count: others } }
        : { key: "message.basis.rawNotSent", nodes: { file } };
    case "whole-file":
      return { key: "message.basis.wholeFile", nodes: { file } };
    default:
      return { key: "message.basis.label", nodes: {} };
  }
}

function ToneIcon({ tone }: { tone: BasisItem["tone"] }): JSX.Element {
  if (tone === "warn") return <TriangleAlert size={13} aria-hidden="true" />;
  if (tone === "ok") return <Check size={13} aria-hidden="true" />;
  return <FileText size={13} aria-hidden="true" />;
}

function BasisItemView({ item, t, rich }: { item: BasisItem; t: Translator; rich: RichTranslate }): JSX.Element {
  const file = item.params.file !== undefined ? <Auto className="msg-basis__file-name">{item.params.file}</Auto> : null;
  const text = itemText(item, file);
  const title = text.titleKey ? t(text.titleKey, text.titleVars) : undefined;
  return (
    <span className={cx("msg-basis__item", `msg-basis__item--${item.tone}`)} data-code={item.code} title={title}>
      <ToneIcon tone={item.tone} />
      <span>{rich(text.key, text.nodes)}</span>
    </span>
  );
}

function RangeList({
  file,
  ranges,
  cited,
  onJump,
}: {
  file: EvidenceFile;
  ranges: readonly LineRange[];
  cited: boolean;
  onJump?: (target: CitationJumpTarget) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span className="msg-basis__ranges">
      {ranges.map((range) => {
        const label = rangeLabel(range);
        const className = cx("msg-basis__range", cited && "msg-basis__range--cited");
        return onJump ? (
          <button
            key={label}
            type="button"
            className={className}
            dir="ltr"
            aria-label={t("message.basis.openRange", { range: isolate(label), file: isolate(file.name) })}
            onClick={() => onJump(rangeTarget(file, range, cited ? "cited" : "read"))}
          >
            {label}
          </button>
        ) : (
          <span key={label} className={className} dir="ltr">
            {label}
          </span>
        );
      })}
    </span>
  );
}

function SourceFile({
  source,
  raw,
  onJump,
}: {
  source: EvidenceSource;
  /** A raw run: a file it has no lines of was not sent (there are no tools to open it). */
  raw: boolean;
  onJump?: (target: CitationJumpTarget) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { file, shown, cited, opened } = source;
  return (
    <li className="msg-basis__source">
      <span className="msg-basis__source-name">
        <Auto className="msg-basis__file-name">{file.name}</Auto>
        {!opened ? <span className="msg-basis__muted">{t(raw ? "message.basis.notSent" : "message.basis.notRead")}</span> : null}
      </span>
      {shown.length > 0 ? (
        <span className="msg-basis__row">
          <span className="msg-basis__row-label">{t("message.basis.read")}</span>
          <RangeList file={file} ranges={shown} cited={false} onJump={onJump} />
        </span>
      ) : null}
      {cited.length > 0 ? (
        <span className="msg-basis__row">
          <span className="msg-basis__row-label">{t("message.basis.cited")}</span>
          <RangeList file={file} ranges={cited} cited onJump={onJump} />
        </span>
      ) : null}
    </li>
  );
}

function AnswerBasisImpl({ evidence, onJumpToCitation }: AnswerBasisProps): JSX.Element | null {
  const { t, rich } = useI18n();
  const items = useMemo(() => answerBasis(evidence), [evidence]);
  const sources = useMemo(() => evidenceSources(evidence), [evidence]);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (items.length === 0) return null;

  const lineItems = items.slice(0, BASIS_LINE_ITEMS);
  const moreItems = items.slice(BASIS_LINE_ITEMS);
  const listed = sources.filter((s) => s.shown.length > 0 || s.cited.length > 0 || !s.opened);
  const partial = items.some((item) => item.code === "read-fraction");
  // What each item means and what to do about it, once per text (the read note says it for reading).
  const hints: string[] = [];
  for (const item of items) {
    const text = itemText(item, null);
    if (!text.titleKey || text.titleKey === "message.basis.readTitle") continue;
    const hint = t(text.titleKey, text.titleVars);
    if (!hints.includes(hint)) hints.push(hint);
  }
  const hasSources =
    moreItems.length > 0 || hints.length > 0 || partial || sources.some((s) => s.shown.length > 0 || s.cited.length > 0);

  return (
    <div className="msg-basis" role="group" aria-label={t("message.basis.label")}>
      <p className="msg-basis__line">
        {lineItems.map((item, index) => (
          <BasisItemView key={`${item.code}-${index}`} item={item} t={t} rich={rich} />
        ))}
        {hasSources ? (
          <button
            type="button"
            className="msg-basis__toggle"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((on) => !on)}
          >
            <span>{t("message.basis.sources")}</span>
            <ChevronDown size={13} className="msg-basis__chevron" aria-hidden="true" />
          </button>
        ) : null}
      </p>
      {open && hasSources ? (
        <div id={panelId} className="msg-basis__panel" role="region" aria-label={t("message.basis.sourcesRegion")}>
          {moreItems.length > 0 ? (
            <p className="msg-basis__more">
              {moreItems.map((item, index) => (
                <BasisItemView key={`${item.code}-${index}`} item={item} t={t} rich={rich} />
              ))}
            </p>
          ) : null}
          {hints.map((hint) => (
            <p key={hint} className="msg-basis__note">
              {hint}
            </p>
          ))}
          {listed.length > 0 ? (
            <ul className="msg-basis__sources">
              {listed.map((source) => (
                <SourceFile key={source.file.id} source={source} raw={evidence.raw === true} onJump={onJumpToCitation} />
              ))}
            </ul>
          ) : null}
          {partial ? <p className="msg-basis__note">{t("message.basis.note")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** The basis line and Sources row of a finished reply (memoised; renders nothing without basis items). */
export const AnswerBasis = memo(AnswerBasisImpl);
