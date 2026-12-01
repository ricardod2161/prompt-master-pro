import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type WhatsAppConnectAction = "start" | "status" | "refresh" | "logout";

export interface WhatsAppConnectState {
  mode: "legacy" | "managed";
  legacy: boolean;
  status: "unknown" | "pending_qr" | "connected" | "disconnected" | "error";
  phone: string | null;
  connectedAt: string | null;
  instanceName: string | null;
  webhookOk: boolean;
  botEnabled: boolean;
  serverConfigured: boolean;
  qr?: string | null;
  qrExpiresInSec?: number;
  waiting?: "webhook" | "connection_event";
  error?: string;
}

async function callConnect(unitId: string, action: WhatsAppConnectAction, migrateLegacy = false) {
  const { data, error } = await supabase.functions.invoke("whatsapp-connect", {
    body: { action, unitId, migrateLegacy },
  });
  if (error) {
    let details: { error?: unknown; mode?: string } | null = null;
    if (error instanceof FunctionsHttpError) {
      try { details = await error.context.json(); } catch { /* ignore */ }
    }
    // 409/503 carregam o estado atual junto com a mensagem
    if (details && typeof details === "object" && "mode" in details) return details as unknown as WhatsAppConnectState;
    throw new Error(details?.error ? String(details.error) : error.message);
  }
  return data as WhatsAppConnectState;
}

export function useWhatsAppConnectStatus(unitId: string | undefined, polling: boolean) {
  return useQuery({
    queryKey: ["whatsapp-connect", unitId],
    queryFn: () => callConnect(unitId!, "status"),
    enabled: !!unitId,
    refetchInterval: polling ? 3000 : false,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
}

export function useWhatsAppConnectAction(unitId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, migrateLegacy }: { action: WhatsAppConnectAction; migrateLegacy?: boolean }) =>
      callConnect(unitId!, action, migrateLegacy),
    onSuccess: async () => {
      await qc.refetchQueries({ queryKey: ["whatsapp-connect", unitId] });
      await qc.refetchQueries({ queryKey: ["whatsapp-settings"] });
    },
  });
}
