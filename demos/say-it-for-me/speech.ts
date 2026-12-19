/**
 * The browser's own voice (window.speechSynthesis), behind a small hook. No audio model and no
 * network: `pickVoice` in logic.ts only ever chooses a voice that the browser lists as on the device
 * (the page cannot check that). When there is none, `speak` returns false and the page shows the
 * sentence large instead.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pickVoice, voiceFailed, type VoiceChoice, type VoiceInfo } from "./logic.js";

export type SpeakOptions = {
  /** Asks the voice for low volume. Whether the voice obeys is the browser's business. */
  quiet?: boolean;
  /** Called when the voice reports that it did not say the text. */
  onFail?: () => void;
};

export type Speech = {
  /** False when the browser has no speech at all. */
  supported: boolean;
  /** The voice that will be used, or why there is none. */
  choice: VoiceChoice;
  /** The text being spoken now. */
  speaking: string | null;
  /**
   * Hands `text` to the voice. False when nothing can speak it. True is not proof that it was heard:
   * `onFail` is called when the voice then reports an error for it.
   */
  speak(text: string, options?: SpeakOptions): boolean;
  stop(): void;
};

function synthOf(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
}

export function useSpeech(): Speech {
  const synth = useMemo(synthOf, []);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const browserVoices = useRef<SpeechSynthesisVoice[]>([]);
  // Kept so that the browser does not drop an utterance that is still being spoken.
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    if (!synth) return;
    const load = () => {
      if (!alive.current) return;
      const list = synth.getVoices();
      browserVoices.current = list;
      setVoices(
        list.map((voice) => ({
          name: voice.name,
          lang: voice.lang,
          localService: voice.localService,
          default: voice.default,
          voiceURI: voice.voiceURI,
        })),
      );
    };
    load();
    // Chrome fills the list a moment after the page loads.
    const listens = typeof synth.addEventListener === "function";
    if (listens) synth.addEventListener("voiceschanged", load);
    else synth.onvoiceschanged = load;
    return () => {
      alive.current = false;
      if (listens) synth.removeEventListener("voiceschanged", load);
      else synth.onvoiceschanged = null;
      current.current = null;
      synth.cancel();
    };
  }, [synth]);

  const choice = useMemo(() => pickVoice(voices), [voices]);

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}) => {
      if (!synth || !choice.voice || !text.trim()) return false;
      const chosen = choice.voice;
      const voice = browserVoices.current.find(
        (candidate) => candidate.voiceURI === chosen.voiceURI && candidate.name === chosen.name,
      );
      if (!voice) return false;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 0.95;
      utterance.volume = options.quiet ? 0.3 : 1;
      const done = () => {
        if (!alive.current || current.current !== utterance) return;
        current.current = null;
        setSpeaking(null);
      };
      utterance.onend = done;
      utterance.onerror = (event) => {
        // An utterance the page cut off itself is not a failure; any other error means it was not said.
        if (alive.current && voiceFailed(event.error)) options.onFail?.();
        done();
      };
      current.current = utterance;
      setSpeaking(text);
      synth.speak(utterance);
      return true;
    },
    [synth, choice],
  );

  const stop = useCallback(() => {
    current.current = null;
    synth?.cancel();
    setSpeaking(null);
  }, [synth]);

  return { supported: synth !== null, choice, speaking, speak, stop };
}

/** One line about the voice, for the page. */
export function voiceLine(speech: Pick<Speech, "supported" | "choice">): { text: string; local: boolean } {
  const { choice } = speech;
  if (choice.voice) {
    const other = choice.inLanguage ? "" : " There is no English voice on this device, so this one is used.";
    // "On this device" is the browser's word for it (`localService`): the page cannot check it.
    return {
      text: `Voice: ${choice.voice.name} (${choice.voice.lang}), which the browser lists as on this device.${other}`,
      local: true,
    };
  }
  if (!speech.supported) return { text: "This browser cannot speak, so nothing is said aloud.", local: false };
  if (choice.reason === "online-only") {
    return {
      text: "This browser only has online voices, which would send each sentence to a server. They are not used, so nothing is said aloud.",
      local: false,
    };
  }
  return { text: "This browser offers no voice, so nothing is said aloud.", local: false };
}
