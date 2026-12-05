"use client";

import { useState, useEffect, useCallback, useId } from "react";
import {
  speakText,
  stopSpeech,
  stopSpeechIfOwner,
  subscribeTTSState,
  isTTSSupported,
  prewarmTTS,
} from "@/lib/tts";

export function useSpeechSynthesis() {
  const instanceId = useId();
  const [isPlaying, setIsPlaying] = useState(false);
  const [isSupported, setIsSupported] = useState(false);

  useEffect(() => {
    setIsSupported(isTTSSupported());
    const unsubscribe = subscribeTTSState((activeOwner) => {
      setIsPlaying(activeOwner === instanceId);
    });

    // Pre-warm speech synthesis synchronously on the very first touch/click
    const handleFirstTouch = () => {
      prewarmTTS();
      window.removeEventListener("touchstart", handleFirstTouch);
      window.removeEventListener("click", handleFirstTouch);
    };

    window.addEventListener("touchstart", handleFirstTouch, { passive: true });
    window.addEventListener("click", handleFirstTouch, { passive: true });

    return () => {
      unsubscribe();
      stopSpeechIfOwner(instanceId);
      window.removeEventListener("touchstart", handleFirstTouch);
      window.removeEventListener("click", handleFirstTouch);
    };
  }, [instanceId]);

  const speak = useCallback(
    (text: string, lang: "hi" | "en" = "hi") => {
      prewarmTTS();
      if (!isTTSSupported()) return;

      setIsPlaying(true);
      const started = speakText(
        text,
        lang,
        () => setIsPlaying(false),
        () => setIsPlaying(false),
        instanceId
      );
      if (!started) {
        setIsPlaying(false);
      }
    },
    [instanceId]
  );

  const stop = useCallback(() => {
    stopSpeech();
    setIsPlaying(false);
  }, []);

  return { speak, stop, isPlaying, isSupported, prewarmTTS };
}
