import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X, Loader2, Wallet, AlertTriangle, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/use-toast";

interface PendingPayment {
  id: string;
  table_id: string;
  unit_id: string;
  amount: number;
  customer_name: string | null;
  payment_method: string | null;
  created_at: string;
}

interface PendingReceipt {
  id: string;
  payment_id: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

const methodLabel: Record<string, string> = {
  pix: "Pix",
  cash: "Dinheiro",
  credit: "Crédito",
  debit: "Débito",
};

/** Fire-and-forget receipt delivery; the outbox keeps it retryable. */
async function requestReceipt(paymentId: string) {
  const { data, error } = await supabase.functions.invoke("send-bill-receipt", {
    body: { paymentId },
  });
  if (error) throw new Error("Não foi possível enviar o comprovante agora");
  if (data && data.success === false) throw new Error(String(data.error ?? "Falha no envio"));
  return data;
}

export function PendingBillPayments({ unitId }: { unitId: string | undefined }) {
  const queryClient = useQueryClient();

  const { data: payments = [], isLoading } = useQuery({
    queryKey: ["pending-bill-payments", unitId],
    enabled: !!unitId,
    refetchInterval: 20_000,
    queryFn: async (): Promise<PendingPayment[]> => {
      const { data, error } = await supabase
        .from("bill_payments")
        .select("id, table_id, unit_id, amount, customer_name, payment_method, created_at")
        .eq("unit_id", unitId!)
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as PendingPayment[];
    },
  });

  // Receipts that never reached the customer (provider failure, no WhatsApp, ...)
  const { data: undelivered = [] } = useQuery({
    queryKey: ["undelivered-receipts", unitId],
    enabled: !!unitId,
    refetchInterval: 30_000,
    queryFn: async (): Promise<PendingReceipt[]> => {
      const { data, error } = await supabase
        .from("notification_outbox")
        .select("id, payment_id, status, attempts, last_error, created_at")
        .eq("unit_id", unitId!)
        .eq("type", "bill_payment_confirmed")
        .in("status", ["pending", "failed"])
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as PendingReceipt[];
    },
  });

  const refreshAll = async () => {
    await queryClient.refetchQueries({ queryKey: ["pending-bill-payments", unitId] });
    await queryClient.refetchQueries({ queryKey: ["undelivered-receipts", unitId] });
    await queryClient.refetchQueries({ queryKey: ["tables"] });
  };

  const decide = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      // Transactional server-side decision: identity, unit access, pending state,
      // row locking, audit log, table release and receipt queueing happen in the DB.
      const { error } = await supabase.rpc("decide_bill_payment", {
        _payment_id: id,
        _approve: approve,
      });
      if (error) throw error;

      // The receipt is already durably queued; this only tries to deliver it now.
      if (approve) {
        try {
          await requestReceipt(id);
        } catch {
          /* stays in the outbox for a manual or later retry */
        }
      }
    },

    onSuccess: async (_d, vars) => {
      toast({
        title: vars.approve ? "Pagamento confirmado" : "Pagamento rejeitado",
      });
      await refreshAll();
    },
    onError: (e: Error) =>
      toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const resend = useMutation({
    mutationFn: async (paymentId: string) => await requestReceipt(paymentId),
    onSuccess: async () => {
      toast({ title: "Comprovante enviado" });
      await refreshAll();
    },
    onError: (e: Error) =>
      toast({ title: "Comprovante não enviado", description: e.message, variant: "destructive" }),
  });

  const nothingToShow =
    !unitId || (!isLoading && payments.length === 0 && undelivered.length === 0);
  if (nothingToShow) return null;

  return (
    <div className="space-y-3">
      {(isLoading || payments.length > 0) && (
        <Card className="border-warning/40 bg-warning/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Wallet className="h-4 w-4 text-warning" />
              Pagamentos aguardando confirmação
              <Badge variant="secondary">{payments.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {p.customer_name || "Cliente"} ·{" "}
                    {p.amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {methodLabel[p.payment_method ?? "pix"] ?? p.payment_method} ·{" "}
                    {new Date(p.created_at).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: p.id, approve: false })}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: p.id, approve: true })}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {undelivered.length > 0 && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Comprovantes não enviados
              <Badge variant="secondary">{undelivered.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {undelivered.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    Pagamento {r.payment_id?.slice(0, 8).toUpperCase()}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {r.attempts} tentativa(s) · {r.last_error ?? "aguardando envio"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  disabled={resend.isPending || !r.payment_id}
                  onClick={() => r.payment_id && resend.mutate(r.payment_id)}
                >
                  <Send className="h-4 w-4 mr-1" />
                  Reenviar
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
