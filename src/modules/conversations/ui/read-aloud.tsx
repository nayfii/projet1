"use client";

import * as React from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { PauseIcon, PlayIcon, SquareIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Block } from "@/modules/exports/blocks";
import { answerLanguage, localVoice, speechChunks } from "../speech";

/**
 * "Lire à voix haute" (docs/CHAT_PARITY.md 17.1): an answer read by one of the device's own voices, in the answer's
 * language, sentence by sentence; pause, resume, stop and a speed. Loaded on the first click (`React.lazy` in
 * `message-item.tsx`); nothing is prepared before. A voice that is not on the device is never used (it may send the text
 * to the browser's maker): without one, the player says so. One answer is read at a time.
 */

const RATES = [0.75, 1, 1.25, 1.5, 2];
const RATE_KEY = "cendr.readAloud.rate";
/** How long to wait for the device's voices when the browser lists them late. */
const VOICES_WAIT_MS = 1_500;

type Phase = "preparing" | "speaking" | "paused" | "novoice" | "unsupported";

function readRate(): number {
  try {
    const value = Number(window.localStorage.getItem(RATE_KEY));
    return RATES.includes(value) ? value : 1;
  } catch {
    return 1;
  }
}

const supported = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

/**
 * The voice's side, outside React: one utterance per sentence, chained on `end`. Each utterance belongs to one
 * generation; a pause, a stop or a new speed starts another, so the callbacks of a cancelled one are ignored (browsers
 * end it with an error, or with `end`, after `cancel()`). One reader speaks at a time (`claim`): the one before closes.
 */
type Reader = {
  claim: () => void;
  start: (voice: SpeechSynthesisVoice) => void;
  pause: () => void;
  resume: () => void;
  setRate: (rate: number) => void;
  /** Stops without closing (the player closes itself, or is gone). */
  release: () => void;
};

/** The reader speaking now, and how its player closes (when another one starts). */
let active: { reader: Reader; close: (focusBack: boolean) => void } | null = null;

function createReader(chunks: string[], rate: number, on: { state: (phase: Phase, index: number) => void; close: (focusBack: boolean) => void }): Reader {
  let generation = 0;
  let index = 0;
  let speed = rate;
  let playing = false;
  let voice: SpeechSynthesisVoice | null = null;
  const synth = () => window.speechSynthesis;
  const halt = () => {
    generation += 1;
    playing = false;
    synth().cancel();
  };
  const self: Reader = {
    claim: () => {
      if (active && active.reader !== self) {
        const before = active;
        before.reader.release();
        before.close(false);
      }
      active = { reader: self, close: on.close };
    },
    start: (chosen) => {
      voice = chosen;
      speak(0);
    },
    pause: () => {
      halt();
      on.state("paused", index);
    },
    resume: () => speak(index),
    setRate: (value) => {
      speed = value;
      // While speaking, the sentence starts again at the new speed.
      if (playing) speak(index);
    },
    release: () => {
      halt();
      if (active?.reader === self) active = null;
    },
  };
  function speak(i: number) {
    const mine = ++generation;
    synth().cancel();
    if (i >= chunks.length || !voice) {
      self.release();
      return on.close(true);
    }
    const utterance = new SpeechSynthesisUtterance(chunks[i]);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = speed;
    const next = () => {
      if (generation === mine) speak(i + 1);
    };
    utterance.onend = next;
    utterance.onerror = (event) => {
      if (event.error !== "interrupted" && event.error !== "canceled") next();
    };
    index = i;
    playing = true;
    on.state("speaking", i);
    synth().speak(utterance);
  }
  return self;
}

/** `blocks`: the answer as its downloads read it (`markdownToBlocks`, run by the caller); `text`: for its language. */
export default function ReadAloudPlayer({ text, blocks, onClose }: { text: string; blocks: Block[]; onClose: (focusBack: boolean) => void }) {
  const t = useTranslations("chat");
  const format = useFormatter();
  const locale = useLocale();
  const [phase, setPhase] = React.useState<Phase>(() => (supported() ? "preparing" : "unsupported"));
  const [index, setIndex] = React.useState(0);
  const [rate, setRate] = React.useState(readRate);
  const lang = React.useMemo(() => answerLanguage(text, locale.startsWith("fr") ? "fr" : "en"), [text, locale]);
  const chunks = React.useMemo(() => speechChunks(blocks, { table: (rows, cols) => t("readAloud.table", { rows, cols }), code: t("readAloud.code") }), [blocks, t]);
  const first = React.useRef<HTMLButtonElement>(null);
  // One reader for this answer (`onClose` is stable: the caller's own callback); its speed starts as last chosen.
  const reader = React.useMemo(
    () =>
      createReader(chunks, readRate(), {
        state: (next, i) => {
          setPhase(next);
          setIndex(i);
        },
        close: onClose,
      }),
    [chunks, onClose],
  );

  React.useEffect(() => {
    if (!supported()) return;
    // Another answer being read stops (its player closes): one voice at a time.
    reader.claim();
    const synth = window.speechSynthesis;
    let timer = 0;
    const begin = () => {
      window.clearTimeout(timer);
      synth.removeEventListener?.("voiceschanged", begin);
      const voice = localVoice(synth.getVoices(), lang, navigator.language);
      if (voice) reader.start(voice);
      else setPhase("novoice");
    };
    // The voices may be listed later (the first time on some browsers): waited for a moment, then decided.
    const listed = synth.getVoices().length > 0;
    if (!listed) synth.addEventListener?.("voiceschanged", begin);
    timer = window.setTimeout(begin, listed ? 0 : VOICES_WAIT_MS);
    return () => {
      window.clearTimeout(timer);
      synth.removeEventListener?.("voiceschanged", begin);
      reader.release();
    };
  }, [reader, lang]);

  // The keyboard goes to the player's first control (the button that opened it is gone), and to "Fermer" for a notice.
  const notice = phase === "novoice" || phase === "unsupported";
  // Once the voice is chosen: the pause button is enabled then.
  const ready = phase !== "preparing";
  React.useEffect(() => {
    if (ready) first.current?.focus();
  }, [notice, ready]);

  const stop = () => {
    reader.release();
    onClose(true);
  };
  const changeRate = (value: number) => {
    setRate(value);
    try {
      window.localStorage.setItem(RATE_KEY, String(value));
    } catch {
      // Kept for this reading only.
    }
    reader.setRate(value);
  };
  const rateLabel = (value: number) => `${format.number(value)}×`;

  if (notice) {
    return (
      <div className="motion-pop flex max-w-xl items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[13px]" data-testid="read-aloud">
        <p role="alert" className="flex-1">
          {phase === "novoice" ? t("readAloud.noVoice", { language: t(`readAloud.language.${lang}`) }) : t("readAloud.unsupported")}
        </p>
        <Button ref={first} variant="ghost" size="icon-sm" aria-label={t("readAloud.close")} onClick={stop}>
          <XIcon />
        </Button>
      </div>
    );
  }

  const paused = phase === "paused";
  return (
    <div className="motion-pop inline-flex items-center gap-0.5 rounded-full border bg-card px-1 py-0.5" data-testid="read-aloud" data-phase={phase}>
      <Button
        ref={first}
        variant="ghost"
        size="icon-sm"
        className="rounded-full"
        aria-label={paused ? t("readAloud.resume") : t("readAloud.pause")}
        disabled={phase === "preparing"}
        onClick={() => (paused ? reader.resume() : reader.pause())}
      >
        {paused ? <PlayIcon /> : <PauseIcon />}
      </Button>
      <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={t("readAloud.stop")} onClick={stop}>
        <SquareIcon className="size-3.5 fill-current" />
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 rounded-full px-2 tabular-nums text-muted-foreground" aria-label={t("readAloud.speed", { rate: rateLabel(rate) })}>
            {rateLabel(rate)}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuLabel>{t("readAloud.speedTitle")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={String(rate)} onValueChange={(value) => changeRate(Number(value))}>
            {RATES.map((value) => (
              <DropdownMenuRadioItem key={value} value={String(value)}>
                {rateLabel(value)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="px-1.5 text-xs tabular-nums text-muted-foreground" aria-hidden>
        {`${Math.min(index + 1, chunks.length)}/${chunks.length}`}
      </span>
      {/* Said when the state changes, not at each sentence (it would talk over the voice). */}
      <span className="sr-only" role="status">
        {phase === "preparing" ? t("readAloud.preparing") : paused ? t("readAloud.paused") : t("readAloud.reading")}
      </span>
    </div>
  );
}
