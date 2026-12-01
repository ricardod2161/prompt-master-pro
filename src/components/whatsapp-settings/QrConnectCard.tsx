import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, QrCode, RefreshCw, Smartphone, Unplug, Bot, Settings2 } from "lucide-react";
import { useWhatsAppConnect } from "@/hooks/useWhatsAppConnect";

const STATUS_LABEL: Record<string, { text: string; className: string }> = {
  connected: { text: "Conectado", className: "bg-green-600 text-white" },
  pending_qr: { text: "Aguardando leitura do QR", className: "bg-amber-500 text-white" },
  connecting: { text: "Conectando…", className: "bg-amber-500 text-white" },
  disconnected: { text: "Desconectado", className: "bg-muted text-foreground" },
  error: { text: "Erro", className: "bg-destructive text-destructive-foreground" },
  unknown: { text: "Não conectado", className: "bg-muted text-foreground" },
};

function formatPhone(p: string | null) {
  if (!p) return null;
  const d = p.replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("55")) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12 && d.startsWith("55")) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return `+${d}`;
}

export function QrConnectCard({ unitId }: { unitId: string }) {
  const { status, qr, expiresAt, busy, error, start, refresh, logout } = useWhatsAppConnect(unitId);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  const secondsLeft = expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;
  const expired = !!qr && secondsLeft === 0;
  const conn = STATUS_LABEL[status?.connection_status ?? "unknown"] ?? STATUS_LABEL.unknown;
  const connected = status?.connection_status === "connected";

  return (
    <Card className="border shadow-sm" data-testid="qr-connect-card">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-green-600/10 rounded-lg"><QrCode className="h-5 w-5 text-green-600" /></div>
          <div>
            <CardTitle>Conectar WhatsApp por QR Code</CardTitle>
            <CardDescription>Leia o código com o WhatsApp do restaurante, sem digitar endereço ou chave.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {!status ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Verificando…</div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border p-4 space-y-1">
                <p className="text-xs text-muted-foreground flex items-center gap-1"><Smartphone className="h-3.5 w-3.5" /> WhatsApp</p>
                <Badge className={conn.className} data-testid="whatsapp-status">{conn.text}</Badge>
                {status.connected_phone && <p className="text-sm font-medium" data-testid="linked-phone">{formatPhone(status.connected_phone)}</p>}
              </div>
              <div className="rounded-xl border p-4 space-y-1">
                <p className="text-xs text-muted-foreground flex items-center gap-1"><Bot className="h-3.5 w-3.5" /> Robô de atendimento</p>
                <Badge className={status.bot_enabled ? "bg-green-600 text-white" : "bg-muted text-foreground"} data-testid="bot-status">
                  {status.bot_enabled ? "Ligado" : "Desligado"}
                </Badge>
                {status.bot_auto_enabled && <p className="text-xs text-green-700">Ligado automaticamente após confirmar a conexão.</p>}
              </div>
            </div>

            {status.mode === "legacy" ? (
              <p className="text-sm text-muted-foreground rounded-xl border border-dashed p-4">
                Esta unidade usa uma conexão configurada manualmente. Ela continua funcionando como antes; use os campos abaixo para ajustá-la.
              </p>
            ) : !status.configured ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm flex gap-2" data-testid="pairing-not-configured">
                <Settings2 className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />
                <span>Conexão por QR Code aguardando configuração do servidor do WhatsApp. Assim que for concluída, o botão para gerar o código aparece aqui.</span>
              </div>
            ) : (
              <>
                {qr && !connected && (
                  <div className="flex flex-col items-center gap-3">
                    <div className={`rounded-2xl border bg-white p-3 ${expired ? "opacity-30" : ""}`}>
                      <img src={qr} alt="QR Code para conectar o WhatsApp" className="h-56 w-56" />
                    </div>
                    <p className="text-sm text-muted-foreground text-center">
                      {expired ? "O código expirou. Gere um novo." : `No celular: WhatsApp → Aparelhos conectados → Conectar aparelho. Expira em ${secondsLeft}s.`}
                    </p>
                  </div>
                )}
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  {!connected && !qr && (
                    <Button onClick={start} disabled={!!busy} className="bg-green-600 hover:bg-green-700">
                      {busy === "start" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <QrCode className="h-4 w-4 mr-2" />}
                      Conectar WhatsApp
                    </Button>
                  )}
                  {!connected && qr && (
                    <Button variant="outline" onClick={refresh} disabled={!!busy}>
                      {busy === "refresh" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                      Gerar novo QR Code
                    </Button>
                  )}
                  {status.mode === "managed" && (connected || status.connection_status === "connecting") && (
                    <Button variant="outline" onClick={logout} disabled={!!busy}>
                      {busy === "logout" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Unplug className="h-4 w-4 mr-2" />}
                      Desconectar
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
