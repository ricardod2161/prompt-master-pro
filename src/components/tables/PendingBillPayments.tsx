import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X, Loader2, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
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

const methodLabel: Record<string, string> = {
  pix: "Pix",
  cash: "Dinheiro",
  credit: "Crédito",
  debit: "Débito",
};

export function PendingBillPayments({ unitId }: { unitId: string | undefined }) {
  const { user } = useAuth();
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

  const decide = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase
        .from("bill_payments")
        .update({
          status: approve ? "confirmed" : "rejected",
          confirmed_by: user?.id ?? null,
          confirmed_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: async (_d, vars) => {
      toast({
        title: vars.approve ? "Pagamento confirmado" : "Pagamento rejeitado",
      });
      await queryClient.refetchQueries({ queryKey: ["pending-bill-payments", unitId] });
      await queryClient.refetchQueries({ queryKey: ["tables"] });
    },
    onError: (e: Error) =>
      toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  if (!unitId || (!isLoading && payments.length === 0)) return null;

  return (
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
  );
}
