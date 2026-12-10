/**
 * Empty-chat states:
 * - no model ready (or loading / failed) → the model launcher hero (`ModelLauncher variant="hero"`);
 * - a model is ready → the greeting: "What can I help with?", the model name and four suggestion
 *   chips that fit the model, the language and the attached files, plus Attach files;
 * - the scripted demo (started from Settings) → a banner that says it is not a real AI, the
 *   sample-file questions and a "Load a real model" button. While a real model downloads or loads
 *   meanwhile, a compact progress line takes the button's place; after a failed load, one short line
 *   and "Choose a model"; once a model is ready, "Switch to {model}".
 * Chips send their prompt at once, with the chip's recipe pin if it has one: `onPick(text, pin)`,
 * which ChatView sends as `handleSend(prompt, pin)`. The greeting and the demo intro take the chat
 * files' instant reports (`reports`, FileReportCard.tsx) above their chips.
 *
 * The demo's "Load sample files" looks disabled while the files load (aria-disabled) but keeps focus,
 * also when loading fails. Once the files are in the chat it goes away: focus that went down with it moves to
 * the first suggestion (now about the sample files), else the heading.
 */
import { FlaskConical, Paperclip, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, type FocusEventHandler, type JSX, type ReactNode, type Ref, type RefCallback, type RefObject } from "react";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import type { LoadProgressDisplay } from "../../state/loadProgress";
import type { RecipePin } from "../../state/types";
import { ModelLauncher } from "../model/ModelLauncher";
import { focusIsLost, useFocusDeparture } from "../model/modelHooks";
import { Spinner } from "../ui";
import type { DemoRealModel } from "./logic";
import "./shell.css";
import "./EmptyState.css";

/** A suggestion chip, already translated; a recipe chip carries the pin it is sent with. */
export type ChipView = { id: string; text: string; lang?: string; pin?: RecipePin };

/** A chip was picked: its prompt as shown, and its recipe pin (none for a plain starter). */
export type ChipPick = (text: string, pin?: RecipePin) => void;

function ChipGrid({ chips, onPick, label }: { chips: readonly ChipView[]; onPick: ChipPick; label: string }): JSX.Element | null {
  if (chips.length === 0) return null;
  return (
    <ul className="cv-chips" aria-label={label}>
      {chips.map((chip) => (
        <li key={chip.id} className="cv-chips__item">
          <button type="button" className="cv-chip-btn" lang={chip.lang} dir="auto" onClick={() => onPick(chip.text, chip.pin)}>
            {chip.text}
          </button>
        </li>
      ))}
    </ul>
  );
}

type SamplesButtonProps = { onLoadSamples: () => void; busy: boolean; buttonRef: Ref<HTMLButtonElement> };

function SamplesButton({ onLoadSamples, busy, buttonRef }: SamplesButtonProps): JSX.Element {
  const { t } = useI18n();
  return (
    // aria-disabled, not disabled, while the files load: the button keeps focus.
    <button
      ref={buttonRef}
      type="button"
      className="cv-empty__link"
      onClick={() => {
        if (!busy) onLoadSamples();
      }}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
    >
      {busy ? <Spinner size={14} label="" /> : <FlaskConical size={14} aria-hidden="true" />}
      <span>{t("chat.loadSamples")}</span>
    </button>
  );
}

/**
 * For the "Load sample files" button of an empty state whose root is `root`: when the button goes
 * away with focus (the files are in the chat), focus moves to the first suggestion chip, else the
 * heading, unless something else has taken focus since. Returns the button's ref. The chip is above
 * the button, maybe scrolled out of view (a phone, zoomed text): the browser scrolls it into view.
 */
function useSamplesFocusHandOff(root: RefObject<HTMLElement | null>): RefCallback<HTMLElement> {
  const samples = useFocusDeparture();
  useEffect(() => {
    if (!samples.focusWentDown.current) return;
    samples.focusWentDown.current = false;
    if (!focusIsLost()) return;
    const target = root.current?.querySelector<HTMLElement>(".cv-chip-btn") ?? root.current?.querySelector<HTMLElement>("[data-empty-heading]");
    target?.focus();
  });
  return samples.ref;
}

export type GreetingProps = {
  modelName: string;
  chips: readonly ChipView[];
  onPick: ChipPick;
  onAttach: () => void;
  /** The chat files' instant reports, above the chips. */
  reports?: ReactNode;
};

/** Ready, empty chat. */
export function Greeting({ modelName, chips, onPick, onAttach, reports }: GreetingProps): JSX.Element {
  const { t, rich } = useI18n();
  return (
    <div className="cv-empty cv-greeting">
      <h1 className="cv-greeting__title" tabIndex={-1} data-empty-heading="">
        {t("chat.greeting")}
      </h1>
      <p className="cv-greeting__model">{rich("chat.greetingModel", { model: <Ltr>{modelName}</Ltr> })}</p>
      {reports}
      <ChipGrid chips={chips} onPick={onPick} label={t("chat.suggestions")} />
      <div className="cv-empty__links">
        <button type="button" className="cv-empty__link" onClick={onAttach}>
          <Paperclip size={14} aria-hidden="true" />
          <span>{t("common.attach")}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * A real model loading while the demo is on screen: "Downloading Gemma 2 2B · 34% · 560 MB of
 * 1.4 GB" (the size only while downloading) over a thin bar. The numbers are the ones the pill and
 * the model bar show (`loadProgressDisplay`); the bar is decorative (the text says the percent) and
 * nothing here is a live region (the model-ready / load-failed toasts announce the outcome).
 */
function DemoProgress({ modelName, progress }: { modelName: string; progress: LoadProgressDisplay }): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const { code, percent, params } = progress;
  const downloading = code === "downloading";
  const segments: ReactNode[] = [
    rich(downloading ? "chat.demo.downloading" : "chat.demo.loading", { model: <Ltr>{modelName}</Ltr> }),
    fmt.percent(percent / 100),
  ];
  if (downloading && params.doneMB !== undefined) {
    segments.push(
      params.totalMB !== undefined
        ? t("model.progress.amount", { done: fmt.megabytes(params.doneMB), total: fmt.megabytes(params.totalMB) })
        : fmt.megabytes(params.doneMB),
    );
  }
  return (
    <div className="cv-demo__progress">
      <p className="cv-demo__status">
        {segments.map((segment, index) => (
          <span key={index} className="cv-demo__seg">
            {segment}
          </span>
        ))}
      </p>
      <div className="cv-demo__track" aria-hidden="true">
        <div className="cv-demo__fill" style={{ inlineSize: `${percent}%` }} />
      </div>
    </div>
  );
}

export type DemoIntroProps = {
  chips: readonly ChipView[];
  onPick: ChipPick;
  /** "Load a real model" ("Choose a model" after a failed load): opens the model picker. */
  onLoadModel: () => void;
  /** A real model is loaded and ready: offer to switch to it instead. */
  switchTo?: { modelName: string; onSwitch: () => void };
  /**
   * A real model downloading or loading meanwhile (its progress replaces "Load a real model"), or
   * a load that failed (a short line before "Choose a model"). See `demoRealModel`.
   */
  realModel?: DemoRealModel | null;
  /** Shown when the sample files are not attached. */
  onLoadSamples?: () => void;
  samplesBusy: boolean;
  /** The chat files' instant reports, between the banner and the sample questions. */
  reports?: ReactNode;
};

/** The scripted demo in an empty chat, also while a real model loads. */
export function DemoIntro({
  chips,
  onPick,
  onLoadModel,
  switchTo,
  realModel,
  onLoadSamples,
  samplesBusy,
  reports,
}: DemoIntroProps): JSX.Element {
  const { t, rich } = useI18n();
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const samplesRef = useSamplesFocusHandOff(rootRef);
  const loading = realModel?.kind === "loading" ? realModel : null;
  const failed = realModel?.kind === "failed" ? realModel : null;
  return (
    <div ref={rootRef} className="cv-empty cv-demo">
      <section className="cv-demo__banner" aria-labelledby={titleId}>
        <div className="cv-demo__icon" aria-hidden="true">
          <Sparkles size={18} />
        </div>
        <div className="cv-demo__text">
          <h1 id={titleId} className="cv-demo__title" tabIndex={-1} data-empty-heading="">
            {t("chat.demo.title")}
          </h1>
          <p className="cv-demo__body">{t("chat.demo.body")}</p>
          <div className="cv-demo__actions">
            {loading ? <DemoProgress modelName={loading.modelName} progress={loading.progress} /> : null}
            {failed ? (
              <p className="cv-demo__failed">
                <TriangleAlert className="cv-demo__failed-icon" size={14} aria-hidden="true" />
                <span>
                  {failed.modelName
                    ? rich("chat.demo.failed", { model: <Ltr>{failed.modelName}</Ltr> })
                    : t("chat.demo.failedUnknown")}
                </span>
              </p>
            ) : null}
            {switchTo ? (
              <button type="button" className="cv-btn cv-btn--primary" onClick={switchTo.onSwitch} data-attention-target="">
                {rich("chat.demo.switchTo", { model: <Ltr>{switchTo.modelName}</Ltr> })}
              </button>
            ) : null}
            {loading ? null : (
              <button
                type="button"
                className={switchTo ? "cv-btn" : "cv-btn cv-btn--primary"}
                onClick={onLoadModel}
                data-attention-target={switchTo ? undefined : ""}
              >
                {failed ? t("chat.demo.chooseModel") : t("chat.demo.loadModel")}
              </button>
            )}
          </div>
        </div>
      </section>
      {reports}
      {chips.length > 0 ? (
        <>
          <h2 className="cv-demo__subtitle">{t("chat.demo.samplesTitle")}</h2>
          <ChipGrid chips={chips} onPick={onPick} label={t("chat.demo.samplesTitle")} />
        </>
      ) : (
        <p className="cv-demo__note">{t("chat.demo.noSamples")}</p>
      )}
      {onLoadSamples ? (
        <div className="cv-empty__links">
          <SamplesButton onLoadSamples={onLoadSamples} busy={samplesBusy} buttonRef={samplesRef} />
        </div>
      ) : null}
    </div>
  );
}

export type LauncherHeroProps = {
  studio: StudioState;
  /** Used to focus the launcher (a send needed a model). */
  heroRef: RefObject<HTMLDivElement | null>;
  /** Focus entering / leaving the hero (ChatView moves it on when the hero goes away). */
  onFocus?: FocusEventHandler<HTMLDivElement>;
  onBlur?: FocusEventHandler<HTMLDivElement>;
};

/** No model ready in an empty chat: the launcher hero. */
export function LauncherHero({ studio, heroRef, onFocus, onBlur }: LauncherHeroProps): JSX.Element {
  return (
    <div ref={heroRef} className="cv-empty cv-hero" onFocus={onFocus} onBlur={onBlur}>
      <ModelLauncher studio={studio} variant="hero" />
    </div>
  );
}

/** Scroll container for the empty states (keeps them centred, scrolls on small screens). */
export function EmptyScroller({ children }: { children: ReactNode }): JSX.Element {
  return <div className="cv-scroll cv-scroll--empty">{children}</div>;
}
