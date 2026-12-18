"use client";

import { useState, useRef, useCallback, useEffect } from "react";

export interface VoiceRecordingResult {
  transcript: string;
  audioBlob: Blob | null;
  mimeType: string;
}

export interface UseVoiceRecorderOptions {
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  onAutoStop?: (result: VoiceRecordingResult) => void;
}

function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

function encodeWAV(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function trimLeadingAndTrailingSilence(
  samples: Float32Array,
  sampleRate: number,
  threshold = 0.008
): Float32Array {
  if (samples.length === 0) return samples;
  const padSamples = Math.floor(sampleRate * 0.14);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) {
    start++;
  }
  if (start >= samples.length) {
    return samples;
  }
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) {
    end--;
  }
  const safeStart = Math.max(0, start - padSamples);
  const safeEnd = Math.min(samples.length, end + padSamples);
  return samples.subarray(safeStart, safeEnd);
}

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number = 16000
): Float32Array {
  if (outputSampleRate >= inputSampleRate) {
    return buffer;
  }
  const sampleRateRatio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : buffer[offsetBuffer];
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function useVoiceRecorder(
  language: "hi" | "en" = "hi",
  options: UseVoiceRecorderOptions = {}
) {
  const { autoStopOnSilence = true, silenceMs = 1900, onAutoStop } = options;

  const [isRecording, setIsRecording] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const recognitionEndedResolverRef = useRef<(() => void) | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pcmBuffersRef = useRef<Float32Array[]>([]);
  const transcriptRef = useRef<string>("");
  const startingRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const onAutoStopRef = useRef(onAutoStop);
  const autoSilenceTriggeredRef = useRef(false);

  onAutoStopRef.current = onAutoStop;

  const cleanupHardware = useCallback(() => {
    if (meterTimerRef.current) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {}
      analyserRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (isMountedRef.current) {
      setAudioLevel(0);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    if (typeof window !== "undefined") {
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;

      const hasMedia = !!(
        navigator.mediaDevices && navigator.mediaDevices.getUserMedia
      );

      setIsSupported(!!(SpeechRecognition || hasMedia));

      if (SpeechRecognition) {
        try {
          const recognition = new SpeechRecognition();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.maxAlternatives = 3;
          recognition.lang = language === "hi" ? "hi-IN" : "en-IN";

          recognition.onresult = (event: any) => {
            const finalTokens: string[] = [];
            let interimParts = "";
            for (let i = 0; i < event.results.length; i++) {
              const res = event.results[i];
              const chunk = (res[0]?.transcript || "").trim();
              if (!chunk) continue;
              if (res.isFinal) {
                // Guard against Android Chrome continuous-mode duplicate tail emissions
                if (finalTokens[finalTokens.length - 1] !== chunk) {
                  finalTokens.push(chunk);
                }
              } else {
                interimParts += chunk + " ";
              }
            }
            const cleanFinal = finalTokens.join(" ").trim();
            const combined = [cleanFinal, interimParts.trim()]
              .filter(Boolean)
              .join(" ")
              .trim();
            transcriptRef.current = combined;
            if (isMountedRef.current) {
              setTranscript(cleanFinal || combined);
              setInterimTranscript(combined);
            }
          };

          recognition.onerror = (event: any) => {
            console.warn(
              "Speech recognition notice (falling back to direct WAV audio):",
              event.error
            );
            if (event.error === "not-allowed" && isMountedRef.current) {
              setError(
                language === "hi"
                  ? "माइक की अनुमति नहीं मिली। कृपया ब्राउज़र में माइक चालू करें।"
                  : "Microphone permission denied. Please enable mic access in browser settings."
              );
              isRecordingRef.current = false;
              setIsRecording(false);
            }
          };

          recognition.onend = () => {
            if (recognitionEndedResolverRef.current) {
              const resolveWait = recognitionEndedResolverRef.current;
              recognitionEndedResolverRef.current = null;
              resolveWait();
            }
            if (
              isMountedRef.current &&
              (!audioContextRef.current || audioContextRef.current.state === "closed")
            ) {
              isRecordingRef.current = false;
              setIsRecording(false);
            }
          };

          recognitionRef.current = recognition;
        } catch (e) {
          console.warn("SpeechRecognition init error:", e);
        }
      }
    }

    return () => {
      isMountedRef.current = false;
      startingRef.current = false;
      isRecordingRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }
      cleanupHardware();
    };
  }, [cleanupHardware, language]);

  const stopRecording = useCallback((): Promise<VoiceRecordingResult> => {
    return new Promise((resolve) => {
      startingRef.current = false;
      isRecordingRef.current = false;
      if (isMountedRef.current) {
        setIsRecording(false);
        setDurationSec(0);
      }

      const waitForRecognitionFlush = new Promise<void>((done) => {
        if (!recognitionRef.current) {
          done();
          return;
        }
        let settled = false;
        const finishFlush = () => {
          if (!settled) {
            settled = true;
            recognitionEndedResolverRef.current = null;
            done();
          }
        };
        recognitionEndedResolverRef.current = finishFlush;
        try {
          recognitionRef.current.stop();
        } catch {
          finishFlush();
        }
        setTimeout(finishFlush, 220);
      });

      const sampleRateSnapshot = audioContextRef.current?.sampleRate || 16000;
      const chunksSnapshot = [...pcmBuffersRef.current];
      pcmBuffersRef.current = [];
      cleanupHardware();

      let wavBlob: Blob | null = null;
      if (chunksSnapshot.length > 0) {
        const totalLength = chunksSnapshot.reduce((acc, b) => acc + b.length, 0);
        if (totalLength >= 3200) {
          const concatenated = new Float32Array(totalLength);
          let offset = 0;
          for (const buffer of chunksSnapshot) {
            concatenated.set(buffer, offset);
            offset += buffer.length;
          }
          const trimmed = trimLeadingAndTrailingSilence(concatenated, sampleRateSnapshot);
          if (trimmed.length >= 1600) {
            const downsampled = downsampleBuffer(trimmed, sampleRateSnapshot, 16000);
            wavBlob = encodeWAV(downsampled, 16000);
          }
        }
      }

      void waitForRecognitionFlush.then(() => {
        const finalDraft = transcriptRef.current.trim();
        resolve({
          transcript: finalDraft,
          audioBlob: wavBlob,
          mimeType: "audio/wav",
        });
      });
    });
  }, [cleanupHardware]);

  const cancelRecording = useCallback(() => {
    startingRef.current = false;
    isRecordingRef.current = false;
    transcriptRef.current = "";
    pcmBuffersRef.current = [];
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
    }
    cleanupHardware();
    if (isMountedRef.current) {
      setIsRecording(false);
      setTranscript("");
      setInterimTranscript("");
      setDurationSec(0);
    }
  }, [cleanupHardware]);

  const startRecording = useCallback(async () => {
    if (isRecordingRef.current || startingRef.current) return;
    startingRef.current = true;
    autoSilenceTriggeredRef.current = false;
    if (isMountedRef.current) {
      setError(null);
      setTranscript("");
      setInterimTranscript("");
      setDurationSec(0);
      setAudioLevel(0);
    }
    transcriptRef.current = "";
    pcmBuffersRef.current = [];

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });

          if (!isMountedRef.current || !startingRef.current) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }

          streamRef.current = stream;

          const AudioContextClass =
            window.AudioContext || (window as any).webkitAudioContext;
          if (AudioContextClass) {
            const audioContext = new AudioContextClass();
            audioContextRef.current = audioContext;

            if (audioContext.state === "suspended") {
              try {
                await audioContext.resume();
              } catch {}
            }

            if (!isMountedRef.current || !startingRef.current) {
              stream.getTracks().forEach((track) => track.stop());
              try {
                audioContext.close();
              } catch {}
              audioContextRef.current = null;
              streamRef.current = null;
              return;
            }

            const source = audioContext.createMediaStreamSource(stream);
            const analyser =
              typeof audioContext.createAnalyser === "function"
                ? audioContext.createAnalyser()
                : null;
            if (analyser) {
              analyser.fftSize = 256;
              analyserRef.current = analyser;
            }

            const processor = audioContext.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            let lastPeakRms = 0;
            processor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              pcmBuffersRef.current.push(new Float32Array(inputData));
              let sumSq = 0;
              for (let i = 0; i < inputData.length; i += 8) {
                sumSq += inputData[i] * inputData[i];
              }
              const rms = Math.sqrt(sumSq / Math.max(1, Math.ceil(inputData.length / 8)));
              lastPeakRms = Math.max(lastPeakRms * 0.7, Math.min(1, rms * 8));
            };

            if (analyser) {
              source.connect(analyser);
              analyser.connect(processor);
            } else {
              source.connect(processor);
            }
            processor.connect(audioContext.destination);

            const startedAt = Date.now();
            let speechDetectedAt: number | null = null;
            let lastSoundAt = startedAt;
            const timeDomainBuf = analyser ? new Uint8Array(analyser.fftSize) : null;

            meterTimerRef.current = setInterval(() => {
              if (!isMountedRef.current || !isRecordingRef.current) return;
              const now = Date.now();
              setDurationSec(Math.floor((now - startedAt) / 1000));

              let level = lastPeakRms;
              if (analyser && timeDomainBuf) {
                analyser.getByteTimeDomainData(timeDomainBuf);
                let energy = 0;
                for (let i = 0; i < timeDomainBuf.length; i += 2) {
                  const norm = (timeDomainBuf[i] - 128) / 128;
                  energy += norm * norm;
                }
                const rms = Math.sqrt(energy / Math.max(1, timeDomainBuf.length / 2));
                level = Math.min(1, Math.max(rms * 6.5, 0));
              }
              lastPeakRms *= 0.85;
              setAudioLevel(level);

              if (level > 0.08 || transcriptRef.current.length > 0) {
                if (speechDetectedAt === null) speechDetectedAt = now;
                if (level > 0.08) lastSoundAt = now;
              }

              if (
                autoStopOnSilence &&
                !autoSilenceTriggeredRef.current &&
                speechDetectedAt !== null &&
                now - speechDetectedAt >= 650 &&
                now - lastSoundAt >= silenceMs
              ) {
                autoSilenceTriggeredRef.current = true;
                void stopRecording().then((result) => {
                  if (isMountedRef.current && onAutoStopRef.current) {
                    onAutoStopRef.current(result);
                  }
                });
              }
            }, 90);
          }

          isRecordingRef.current = true;
          if (isMountedRef.current) setIsRecording(true);
        } catch (err: any) {
          console.warn("Microphone access error:", err);
          if (isMountedRef.current) {
            const errName = String(err?.name || "");
            const isMissingMic =
              errName === "NotFoundError" || errName === "DevicesNotFoundError";
            setError(
              isMissingMic
                ? language === "hi"
                  ? "इस डिवाइस में माइक्रोफ़ोन नहीं मिला — कृपया नीचे टाइप करें।"
                  : "No microphone detected on this device — please type your question below."
                : language === "hi"
                ? "माइक की अनुमति नहीं मिली। कृपया ब्राउज़र सेटिंग्स में माइक चालू करें।"
                : "Microphone permission denied. Please enable mic access in browser settings."
            );
            setIsRecording(false);
          }
          isRecordingRef.current = false;
          return;
        }
      }

      if (recognitionRef.current && isMountedRef.current && startingRef.current) {
        try {
          recognitionRef.current.lang = language === "hi" ? "hi-IN" : "en-IN";
          recognitionRef.current.start();
          isRecordingRef.current = true;
          setIsRecording(true);
        } catch (err) {
          console.warn("SpeechRecognition start notice:", err);
        }
      }
    } finally {
      startingRef.current = false;
    }
  }, [autoStopOnSilence, language, silenceMs, stopRecording]);

  return {
    isRecording,
    isSupported,
    transcript,
    interimTranscript,
    audioLevel,
    durationSec,
    setTranscript,
    error,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
