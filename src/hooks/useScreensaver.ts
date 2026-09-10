import { useCallback, useEffect, useRef, useState } from "react";

const ENABLED_KEY = "presentation-mode-enabled";
const DELAY_KEY = "presentation-mode-delay";

export const SCREENSAVER_DELAYS = [1, 2, 5] as const;
export type ScreensaverDelay = (typeof SCREENSAVER_DELAYS)[number];

function readEnabled() {
  try {
    return localStorage.getItem(ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

function readDelay(): ScreensaverDelay {
  try {
    const raw = Number(localStorage.getItem(DELAY_KEY));
    return (SCREENSAVER_DELAYS as readonly number[]).includes(raw) ? (raw as ScreensaverDelay) : 2;
  } catch {
    return 2;
  }
}

/** Modo apresentação: exibe uma tela de descanso após inatividade. Preferência local ao navegador. */
export function useScreensaver() {
  const [enabled, setEnabledState] = useState(readEnabled);
  const [delayMinutes, setDelayState] = useState<ScreensaverDelay>(readDelay);
  const [active, setActive] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value);
    try {
      localStorage.setItem(ENABLED_KEY, String(value));
    } catch {
      /* ignore */
    }
    if (!value) setActive(false);
  }, []);

  const setDelayMinutes = useCallback((value: ScreensaverDelay) => {
    setDelayState(value);
    try {
      localStorage.setItem(DELAY_KEY, String(value));
    } catch {
      /* ignore */
    }
  }, []);

  const showNow = useCallback(() => setActive(true), []);
  const dismiss = useCallback(() => setActive(false), []);

  // Timer de inatividade
  useEffect(() => {
    if (!enabled || active) {
      clearTimer();
      return;
    }

    const reset = () => {
      clearTimer();
      timerRef.current = window.setTimeout(() => setActive(true), delayMinutes * 60_000);
    };

    const events: (keyof WindowEventMap)[] = [
      "mousemove",
      "mousedown",
      "keydown",
      "touchstart",
      "wheel",
      "scroll",
    ];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, reset));
      clearTimer();
    };
  }, [enabled, active, delayMinutes, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const requestFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* navegador pode recusar */
    }
  }, []);

  return {
    enabled,
    setEnabled,
    delayMinutes,
    setDelayMinutes,
    active,
    showNow,
    dismiss,
    requestFullscreen,
  };
}
