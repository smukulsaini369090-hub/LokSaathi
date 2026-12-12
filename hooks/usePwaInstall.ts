"use client";

import { useCallback, useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PwaInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isStandalone: boolean;
  isIOS: boolean;
}

const listeners = new Set<() => void>();
let snapshot: PwaInstallSnapshot = {
  deferredPrompt: null,
  isStandalone: false,
  isIOS: false,
};
let listenersBound = false;

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function readEnvironmentState() {
  if (typeof window === "undefined") return;
  const standalone =
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches) ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  const ua = (window.navigator.userAgent || "").toLowerCase();
  const ios = /iphone|ipad|ipod/.test(ua);

  if (snapshot.isStandalone !== standalone || snapshot.isIOS !== ios) {
    snapshot = { ...snapshot, isStandalone: standalone, isIOS: ios };
    notify();
  }
}

function bindGlobalPwaListeners() {
  if (typeof window === "undefined" || listenersBound) return;
  listenersBound = true;
  readEnvironmentState();

  window.addEventListener("beforeinstallprompt", (event: Event) => {
    event.preventDefault();
    snapshot = {
      ...snapshot,
      deferredPrompt: event as BeforeInstallPromptEvent,
    };
    notify();
  });

  window.addEventListener("appinstalled", () => {
    snapshot = {
      ...snapshot,
      deferredPrompt: null,
      isStandalone: true,
    };
    notify();
  });
}

export function usePwaInstall() {
  const [state, setState] = useState<PwaInstallSnapshot>(snapshot);

  useEffect(() => {
    bindGlobalPwaListeners();
    readEnvironmentState();
    const sync = () => setState(snapshot);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "manual"> => {
    const promptEvent = snapshot.deferredPrompt;
    if (promptEvent) {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      snapshot = {
        ...snapshot,
        deferredPrompt: null,
        isStandalone: outcome === "accepted" ? true : snapshot.isStandalone,
      };
      notify();
      return outcome;
    }
    return "manual";
  }, []);

  return {
    isStandalone: state.isStandalone,
    isIOS: state.isIOS,
    hasNativePrompt: state.deferredPrompt !== null,
    triggerInstall,
  };
}
