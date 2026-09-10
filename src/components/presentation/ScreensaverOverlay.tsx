import { useEffect, useRef } from "react";
import logoAsset from "@/assets/clique-no-futuro.jpg.asset.json";

interface ScreensaverOverlayProps {
  onDismiss: () => void;
  onRequestFullscreen: () => void;
}

/**
 * Tela de descanso (screensaver) da apresentação.
 * Consome a primeira interação para não acionar elementos da página por trás.
 */
export function ScreensaverOverlay({ onDismiss, onRequestFullscreen }: ScreensaverOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const armedAt = useRef<number>(Date.now());

  useEffect(() => {
    containerRef.current?.focus();

    const dismiss = (e: Event) => {
      // Ignora eventos nos primeiros 400ms (evita fechar com o mesmo clique que abriu)
      if (Date.now() - armedAt.current < 400) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-screensaver-action]")) return;
      e.preventDefault();
      e.stopPropagation();
      onDismiss();
    };

    const opts = { capture: true } as const;
    const events: (keyof WindowEventMap)[] = [
      "mousemove",
      "mousedown",
      "pointerdown",
      "touchstart",
      "keydown",
      "wheel",
    ];
    events.forEach((ev) => window.addEventListener(ev, dismiss, opts));

    // Bloqueia o clique "fantasma" que segue o pointerdown consumido
    const swallowClick = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-screensaver-action]")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("click", swallowClick, opts);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, dismiss, opts));
      window.removeEventListener("click", swallowClick, opts);
    };
  }, [onDismiss]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-label="Tela de descanso — Clique no Futuro"
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center overflow-hidden outline-none screensaver-surface"
    >
      {/* Halo azul/prata discreto */}
      <div className="pointer-events-none absolute inset-0 screensaver-halo" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-0 screensaver-grid" aria-hidden="true" />

      <div className="relative flex h-full w-full items-center justify-center p-6 sm:p-10">
        <img
          src={logoAsset.url}
          alt="Clique no Futuro — Sistema de Gestão e Automação"
          className="screensaver-logo max-h-[82vh] max-w-[86vw] w-auto h-auto object-contain select-none"
          draggable={false}
        />
      </div>

      <div className="absolute bottom-5 flex items-center gap-3">
        <button
          data-screensaver-action
          onClick={onRequestFullscreen}
          className="rounded-full border border-primary/30 bg-white/70 px-4 py-1.5 text-xs font-medium text-primary shadow-sm backdrop-blur transition-opacity hover:opacity-100 opacity-40"
        >
          Tela cheia
        </button>
        <span className="text-[11px] text-muted-foreground/70">
          Mova o mouse ou toque para voltar
        </span>
      </div>
    </div>
  );
}
