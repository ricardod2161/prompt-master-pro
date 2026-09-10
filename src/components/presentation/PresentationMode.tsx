import { MonitorPlay, Maximize2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ScreensaverOverlay } from "./ScreensaverOverlay";
import { useScreensaver, SCREENSAVER_DELAYS } from "@/hooks/useScreensaver";

/** Controle discreto do modo apresentação + tela de descanso. Somente páginas públicas. */
export function PresentationMode() {
  const {
    enabled,
    setEnabled,
    delayMinutes,
    setDelayMinutes,
    active,
    showNow,
    dismiss,
    requestFullscreen,
  } = useScreensaver();

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <button
            aria-label="Modo apresentação"
            className={cn(
              "fixed bottom-4 right-4 z-40 flex h-10 w-10 items-center justify-center rounded-full border border-border/60 bg-background/80 text-muted-foreground shadow-lg backdrop-blur transition-colors hover:text-foreground",
              enabled && "border-primary/50 text-primary"
            )}
          >
            <MonitorPlay className="h-4 w-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" side="top" className="w-72">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Modo apresentação</p>
                <p className="text-xs text-muted-foreground">
                  Tela de descanso após inatividade
                </p>
              </div>
              <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Ativar modo apresentação" />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Tempo de inatividade</p>
              <div className="flex gap-2">
                {SCREENSAVER_DELAYS.map((m) => (
                  <Button
                    key={m}
                    size="sm"
                    variant={delayMinutes === m ? "default" : "outline"}
                    className="flex-1"
                    disabled={!enabled}
                    onClick={() => setDelayMinutes(m)}
                  >
                    {m} min
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <Button size="sm" variant="secondary" className="flex-1" onClick={showNow}>
                Mostrar agora
              </Button>
              <Button size="sm" variant="outline" onClick={requestFullscreen} aria-label="Tela cheia">
                <Maximize2 className="h-4 w-4" />
              </Button>
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Preferência salva apenas neste navegador. É uma tela de descanso do site — não
              substitui a proteção de tela do computador.
            </p>
          </div>
        </PopoverContent>
      </Popover>

      {active && (
        <ScreensaverOverlay onDismiss={dismiss} onRequestFullscreen={requestFullscreen} />
      )}
    </>
  );
}
