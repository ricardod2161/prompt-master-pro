import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Loader2, QrCode, RefreshCw, Smartphone, Unplug, CheckCircle2, AlertTriangle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  useWhatsAppConnectAction, useWhatsAppConnectStatus, type WhatsAppConnectState,
} from "@/hooks/useWhatsAppConnect";

const STATUS_LABEL: Record<WhatsAppConnectState["status"], string> = {
  unknown: "Não conectado",
  pending_qr: "Aguardando leitura do QR",
  connected: "Conectado",
  disconnected: "Desconectado",
  error: "Erro na conexão",
};

const formatPhone = (p: string) => {
  const d = p.replace(/\D/g, "");
  const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : `+${d}`;
};

export function ConnectTab({ unitId }: { unitId: string | undefined }) {
  const { toast } = useToast();
  const [qr, setQr] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const status = useWhatsAppConnectStatus(unitId, !!qr);
  const action = useWhatsAppConnectAction(unitId);
  const s = status.data;

  // QR some quando conecta
  useEffect(() => {
    if (s?.status === "connected" && qr) {
      setQr(null);
      toast({ title: "WhatsApp conectado", description: s.botEnabled ? "O robô de atendimento foi ligado." : undefined });
    }
  }, [s?.status, s?.botEnabled, qr, toast]);

  useEffect(() => {
    if (!qr || secondsLeft <= 0) return;
    const t = setTimeout(() => setSecondsLeft((v) => v - 1), 1000);
    return () => clearTimeout(t);
  }, [qr, secondsLeft]);

  const run = async (a: "start" | "refresh" | "logout", migrateLegacy = false) => {
    try {
      const r = await action.mutateAsync({ action: a, migrateLegacy });
      if (r.error) { toast({ title: "Não foi possível concluir", description: r.error, variant: "destructive" }); return; }
      if (a === "logout") { setQr(null); toast({ title: "WhatsApp desconectado", description: "O robô foi desligado." }); return; }
      if (r.qr) { setQr(r.qr); setSecondsLeft(r.qrExpiresInSec ?? 40); }
    } catch (e) {
      toast({ title: "Erro", description: e instanceof Error ? e.message : "Falha", variant: "destructive" });
    }
  };

  if (!unitId) return null;
  if (status.isLoading) {
    return <Card><CardContent className="py-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin" /></CardContent></Card>;
  }

  const busy = action.isPending;
  const qrSrc = qr ? (qr.startsWith("data:") ? qr : `data:image/png;base64,${qr}`) : null;

  return (
    <Card className="border shadow-sm">
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" /> Conectar WhatsApp</CardTitle>
            <CardDescription>Leia o QR Code com o WhatsApp do restaurante. Não é preciso digitar endereço ou chave.</CardDescription>
          </div>
          {s && (
            <Badge variant={s.status === "connected" ? "default" : "secondary"}>{STATUS_LABEL[s.status]}</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {status.error && (
          <Alert variant="destructive"><AlertTriangle className="h-4 w-4" />
            <AlertDescription>{(status.error as Error).message}</AlertDescription></Alert>
        )}

        {s?.status === "connected" && (
          <div className="flex items-center gap-3 rounded-xl border p-4">
            <CheckCircle2 className="h-6 w-6 text-primary" />
            <div>
              <p className="font-medium">Número vinculado: {s.phone ? formatPhone(s.phone) : "—"}</p>
              <p className="text-sm text-muted-foreground">Robô de atendimento {s.botEnabled ? "ligado" : "desligado"}</p>
            </div>
          </div>
        )}

        {s?.legacy ? (
          <Alert>
            <AlertDescription className="space-y-3">
              <p>Esta unidade usa uma conexão configurada manualmente (aba API). Ela continua funcionando como está.</p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={busy || !s.serverConfigured}>Trocar para conexão por QR Code</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Trocar para conexão por QR Code?</AlertDialogTitle>
                    <AlertDialogDescription>
                      A configuração manual será guardada e a instância antiga não será apagada, mas deixará de ser usada.
                      O robô fica desligado até o novo número ser confirmado.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction onClick={() => run("start", true)}>Trocar e gerar QR</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </AlertDescription>
          </Alert>
        ) : s && !s.serverConfigured ? (
          <Alert><AlertDescription>O servidor de WhatsApp do RestaurantOS ainda não foi configurado. Fale com o administrador do sistema.</AlertDescription></Alert>
        ) : (
          <>
            {qrSrc && (
              <div className="flex flex-col items-center gap-3">
                <img src={qrSrc} alt="QR Code para conectar o WhatsApp" className={`h-64 w-64 rounded-lg border bg-white p-2 ${secondsLeft <= 0 ? "opacity-30" : ""}`} />
                <p className="text-sm text-muted-foreground text-center">
                  No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.
                  {secondsLeft > 0 ? ` Expira em ${secondsLeft}s.` : " QR expirado, gere outro."}
                </p>
                {s?.waiting && <p className="text-sm">Confirmando a conexão…</p>}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {s?.status !== "connected" && !qr && (
                <Button onClick={() => run("start")} disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <QrCode className="h-4 w-4 mr-2" />}
                  Conectar WhatsApp
                </Button>
              )}
              {qr && (
                <Button variant="outline" onClick={() => run("refresh")} disabled={busy}>
                  <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Renovar QR
                </Button>
              )}
              {s?.status === "connected" && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="destructive" disabled={busy}><Unplug className="h-4 w-4 mr-2" /> Desconectar</Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Desconectar o WhatsApp?</AlertDialogTitle>
                      <AlertDialogDescription>O robô para de responder e o número sai do sistema. Para voltar, gere um novo QR.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction onClick={() => run("logout")}>Desconectar</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
