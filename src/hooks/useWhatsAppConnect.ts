import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface PairingStatus {
  success: boolean;
  mode: "legacy" | "managed" | "none";
  configured: boolean;
  connection_status: string;
  bot_enabled: boolean;
  connected_phone: string | null;
  webhook_ok: boolean;
  qr?: string | null;
  qr_expires_in?: number;
  bot_auto_enabled?: boolean;
  adoptable?: boolean;
  live?: boolean;
  error?: string;
  code?: string;
}

type Action = "status" | "start" | "refresh" | "logout" | "adopt" | "switch";

async function call(action: Action, unitId: string, confirm?: boolean): Promise<PairingStatus> {
  const { data, error } = await supabase.functions.invoke("whatsapp-connect", { body: { action, unitId, confirm } });
  if (data) return data as PairingStatus;
  // Non-2xx: the body still carries a safe, user-facing message.
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try { return (await ctx.json()) as PairingStatus; } catch { /* ignore */ }
  }
  throw new Error("Não foi possível falar com o servidor");
}

/** QR pairing state for one unit. Polls only while a QR is on screen. */
export function useWhatsAppConnect(unitId: string | undefined) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<PairingStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unitRef = useRef(unitId);
  unitRef.current = unitId;

  const apply = useCallback(async (r: PairingStatus, forUnit: string) => {
    if (unitRef.current !== forUnit) return; // ignore answers for a previously selected unit
    // Keep the last known state when a call fails without one (e.g. 403/429/network).
    setStatus((prev) => (r.mode ? r : prev ?? r));
    setError(r.success ? null : r.error ?? "Falha na conexão");
    if (r.qr) { setQr(r.qr); setExpiresAt(Date.now() + (r.qr_expires_in ?? 40) * 1000); }
    if (r.connection_status === "connected" || r.connection_status === "disconnected") { setQr(null); setExpiresAt(null); }
    if (r.connection_status === "connected" || r.connection_status === "disconnected" || r.bot_auto_enabled) {
      await qc.refetchQueries({ queryKey: ["whatsapp-settings"] });
    }
  }, [qc]);

  const run = useCallback(async (action: Action, confirm?: boolean) => {
    if (!unitId) return;
    setBusy(action);
    try { await apply(await call(action, unitId, confirm), unitId); }
    catch (e) { setError(e instanceof Error ? e.message : "Falha"); }
    finally { setBusy(null); }
  }, [unitId, apply]);

  // Reset when the unit changes.
  useEffect(() => {
    setStatus(null); setQr(null); setExpiresAt(null); setError(null);
    if (unitId) void run("status");
  }, [unitId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll state every 3s while a QR is displayed.
  useEffect(() => {
    if (!qr || !unitId) return;
    const id = window.setInterval(() => {
      call("status", unitId).then((r) => apply(r, unitId)).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(id);
  }, [qr, unitId, apply]);

  return {
    status, qr, expiresAt, busy, error,
    start: () => run("start"),
    refresh: () => run("refresh"),
    logout: () => run("logout", true),
    adopt: () => run("adopt", true),
    switchToQr: () => run("switch", true),
    reload: () => run("status"),
  };
}
