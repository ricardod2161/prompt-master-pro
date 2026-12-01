import { useEffect, useState, type ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Loader2, QrCode, RefreshCw, Smartphone, Unplug, Bot, Settings2, ShieldCheck, ArrowRightLeft, Lock } from "lucide-react";
import type { useWhatsAppConnect } from "@/hooks/useWhatsAppConnect";

type Connect = ReturnType<typeof useWhatsAppConnect>;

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

function Confirm({ trigger, title, description, action, onConfirm }: {
  trigger: ReactNode; title: string; description: ReactNode; action: string; onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild><div className="space-y-2 text-sm text-muted-foreground">{description}</div></AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function QrConnectCard({ connect }: { connect: Connect }) {
  const { status, qr, expiresAt, busy, error, start, refresh, logout, adopt, switchToQr, reload } = connect;
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  const secondsLeft = expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;
  const expired = !!qr && secondsLeft === 0;
  const forbidden = status?.code === "FORBIDDEN" && !status.mode;
  const conn = STATUS_LABEL[status?.connection_status ?? "unknown"] ?? STATUS_LABEL.unknown;
  const connected = status?.connection_status === "connected";
  const managed = status?.mode === "managed";

  return (
    <Card className="border-2 border-green-600/20 shadow-md" data-testid="qr-connect-card">
      <CardHeader className="pb-4">
        <div className="flex items-start gap-3">
          <div className="p-2 bg-green-600/10 rounded-lg shrink-0"><QrCode className="h-5 w-5 text-green-600" /></div>
          <div className="min-w-0">
            <CardTitle className="text-lg">Conexão do WhatsApp</CardTitle>
            <CardDescription>Conecte o WhatsApp do restaurante lendo um QR Code. O sistema configura tudo sozinho.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {!status && !error ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Verificando a conexão…</div>
        ) : !status || forbidden ? (
          <div className="rounded-xl border border-dashed p-4 text-sm space-y-3" role="alert" data-testid="connect-unavailable">
            <p className="flex gap-2">{forbidden ? <Lock className="h-4 w-4 mt-0.5 shrink-0" /> : null}{error ?? status?.error ?? "Não foi possível verificar a conexão."}</p>
            {!forbidden && (
              <Button variant="outline" size="sm" onClick={reload} disabled={!!busy}>
                <RefreshCw className="h-4 w-4 mr-2" /> Tentar novamente
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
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

            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

            {status.mode === "legacy" ? (
              <div className="rounded-xl border border-dashed p-4 text-sm space-y-3" data-testid="legacy-connection">
                {status.adoptable ? (
                  <>
                    <p>Esta unidade já está conectada com a instância própria do sistema, cadastrada manualmente. Você pode passar a gerenciá-la por aqui, sem desconectar o celular.</p>
                    <Confirm
                      trigger={<Button disabled={!!busy || !status.configured} className="bg-green-600 hover:bg-green-700 w-full sm:w-auto">
                        {busy === "adopt" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ShieldCheck className="h-4 w-4 mr-2" />}
                        Gerenciar por QR Code
                      </Button>}
                      title="Gerenciar esta conexão por QR Code?"
                      description={<><p>A conexão atual continua funcionando: o celular não é desconectado e nada é recriado.</p><p>A configuração manual fica guardada. Depois, reconectar e desconectar passam a ser feitos aqui.</p></>}
                      action="Gerenciar por QR Code"
                      onConfirm={adopt}
                    />
                  </>
                ) : (
                  <p>Esta unidade usa uma conexão manual. Ela continua funcionando como antes e pode ser ajustada em <strong>Configuração avançada</strong>.</p>
                )}
                <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                  {connected && status.live && (
                    <Confirm
                      trigger={<Button variant="outline" disabled={!!busy} className="w-full sm:w-auto">
                        {busy === "logout" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Unplug className="h-4 w-4 mr-2" />}
                        Desconectar
                      </Button>}
                      title="Desconectar este número?"
                      description={<><p>O celular conectado sai do WhatsApp do sistema e o robô para de responder.</p><p>O robô só é desligado depois que o servidor do WhatsApp confirmar a desconexão.</p></>}
                      action="Desconectar"
                      onConfirm={logout}
                    />
                  )}
                  {!(connected && status.live) && (
                    <Confirm
                      trigger={<Button variant="outline" disabled={!!busy || !status.configured} className="w-full sm:w-auto">
                        {busy === "switch" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
                        Conectar outro número
                      </Button>}
                      title="Conectar outro número por QR Code?"
                      description={<><p>Será criada uma conexão nova para esta unidade, e você vai ler um QR Code com o celular do novo número.</p><p>A configuração anterior fica guardada. O robô liga sozinho quando a conexão nova for confirmada.</p></>}
                      action="Gerar QR Code"
                      onConfirm={switchToQr}
                    />
                  )}
                </div>
                {connected && status.live && <p className="text-xs text-muted-foreground">Para conectar outro número, desconecte primeiro o número atual.</p>}
                {!status.configured && <p className="text-xs text-muted-foreground">A conexão por QR Code ainda não está disponível no servidor.</p>}
              </div>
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
                      <img src={qr} alt="QR Code para conectar o WhatsApp" className="h-56 w-56 max-w-full" />
                    </div>
                    <p className="text-sm font-medium text-center" aria-live="polite">
                      {expired ? "O código expirou. Gere um novo." : `Expira em ${secondsLeft}s`}
                    </p>
                    <ol className="text-sm text-muted-foreground list-decimal pl-5 space-y-1 max-w-md">
                      <li>Abra esta tela em um computador ou outro aparelho. O QR precisa ser lido pelo celular do restaurante, então ele não pode estar na mesma tela.</li>
                      <li>No celular: WhatsApp → <strong>Aparelhos conectados</strong> → <strong>Conectar aparelho</strong>.</li>
                      <li>Aponte a câmera para o código. A tela atualiza sozinha quando conectar.</li>
                    </ol>
                  </div>
                )}
                <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                  {!connected && !qr && (
                    <Button onClick={start} disabled={!!busy} className="bg-green-600 hover:bg-green-700 w-full sm:w-auto">
                      {busy === "start" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <QrCode className="h-4 w-4 mr-2" />}
                      {managed && status.connection_status === "disconnected" ? "Reconectar WhatsApp" : "Conectar WhatsApp"}
                    </Button>
                  )}
                  {!connected && qr && (
                    <Button variant="outline" onClick={refresh} disabled={!!busy} className="w-full sm:w-auto">
                      {busy === "refresh" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                      Gerar novo QR Code
                    </Button>
                  )}
                  {managed && (connected || status.connection_status === "connecting") && (
                    <Confirm
                      trigger={<Button variant="outline" disabled={!!busy} className="w-full sm:w-auto">
                        {busy === "logout" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Unplug className="h-4 w-4 mr-2" />}
                        Desconectar
                      </Button>}
                      title="Desconectar o WhatsApp?"
                      description={<p>O celular sai da conexão e o robô para de responder. Para voltar, clique em Reconectar e leia um novo QR Code.</p>}
                      action="Desconectar"
                      onConfirm={logout}
                    />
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
