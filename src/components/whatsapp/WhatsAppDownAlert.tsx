import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useUnit } from "@/contexts/UnitContext";
import { FEATURE_AVAILABILITY } from "@/lib/feature-availability";
import { AlertTriangle } from "lucide-react";

// Alerta de queda do WhatsApp (Fase 2): se a unidade já teve sessão
// conectada e agora está desconectada, banner visível em todo o painel.
// Enquanto a Evolution não estiver configurada (whatsappAi=false), não
// mostra nada — recurso "em breve" não gera alarme falso.
export function WhatsAppDownAlert() {
  const { selectedUnit } = useUnit();
  const [down, setDown] = useState(false);

  useEffect(() => {
    if (!FEATURE_AVAILABILITY.whatsappAi || !selectedUnit) {
      setDown(false);
      return;
    }
    let cancelled = false;
    const check = async () => {
      const { data } = await supabase
        .from("whatsapp_settings")
        .select("connection_status, bot_enabled")
        .eq("unit_id", selectedUnit.id)
        .maybeSingle();
      if (cancelled) return;
      const status = (data as { connection_status?: string } | null)?.connection_status;
      setDown(Boolean(data) && status !== "connected" && status !== "connecting");
    };
    void check();
    const timer = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedUnit]);

  if (!down) return null;
  return (
    <div className="flex items-center gap-3 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
      <span>
        WhatsApp desconectado — o atendimento automático está parado.{" "}
        <Link to="/whatsapp/settings" className="font-medium underline">
          Reconectar agora
        </Link>
      </span>
    </div>
  );
}
