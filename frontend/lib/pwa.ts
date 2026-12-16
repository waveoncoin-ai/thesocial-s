"use client";

import { useEffect, useSyncExternalStore } from "react";

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type PwaState = {
  installed: boolean;
  promptEvent: BeforeInstallPromptEvent | null;
};

let state: PwaState = { installed: false, promptEvent: null };
const listeners = new Set<() => void>();
let initialized = false;

function emit() {
  for (const listener of listeners) listener();
}

function initPwaListeners() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  if (standalone) {
    state = { ...state, installed: true };
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    state = { ...state, promptEvent: event as BeforeInstallPromptEvent };
    emit();
  });

  window.addEventListener("appinstalled", () => {
    state = { installed: true, promptEvent: null };
    emit();
  });
}

function subscribe(listener: () => void) {
  initPwaListeners();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return state;
}

const serverSnapshot: PwaState = { installed: false, promptEvent: null };

export function usePwaInstall() {
  useEffect(() => {
    initPwaListeners();
  }, []);
  const current = useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);

  async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
    if (!current.promptEvent) return "unavailable";
    const deferred = current.promptEvent;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === "accepted") {
      state = { installed: true, promptEvent: null };
      emit();
    }
    return outcome;
  }

  return {
    installed: current.installed,
    canInstall: Boolean(current.promptEvent) && !current.installed,
    promptInstall,
  };
}
