import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { money, parseCents, paymentNames, validateReceipt, type Method } from "@/lib/table-payment";

type Summary = {
  session: string; due: number; paid: number; total: number; pending: number;
  ready: boolean; orders: number[]; allowed: boolean; cashOpen: boolean;
};
type Result = { receipt: string; remaining?: number; closed?: boolean; duplicate?: boolean };
type Props = { tableId: string; number: number; sessionId?: string | null; onSettled?: () => void };

const messages: Record<string,string> = {
  FORBIDDEN: "Apenas o caixa, o gerente ou o administrador pode receber.",
  BILL_CHANGED: "A conta mudou. Confira o saldo atualizado antes de continuar.",
  NO_OPEN_BILL: "Não há conta aberta nesta mesa.",
  CASH_REGISTER_CLOSED: "Abra o caixa para receber dinheiro.",
  NOT_DELIVERED: "Finalize as entregas da mesa antes de receber.",
  AMOUNT_EXCEEDS_BALANCE: "Valor acima do saldo. Confira a conta.",
  PENDING_PAYMENT: "Confira primeiro o pagamento pendente na tela de Mesas.",
  REVIEW_EXISTING_RECEIPT: "Já há um recebimento no pedido. Confira com o responsável.",
};
function explain(error: Error) {
  const key = Object.keys(messages).find(key => error.message.includes(key));
  return key ? messages[key] : "Não foi possível verificar o recebimento. Confira o saldo antes de tentar de novo.";
}

export function TablePaymentButton(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button className="w-full" onClick={event => { event.stopPropagation(); setOpen(true); }}>
      Receber pagamento
    </Button>
    {open && <Checkout {...props} close={() => setOpen(false)} />}
  </>;
}
function Checkout({ tableId, number, sessionId, close, onSettled }: Props & { close: () => void }) {
  const cache = useQueryClient();
  const [method, choose] = useState<Method | "">("");
  const [input, change] = useState<string | null>(null);
  const [verified, verify] = useState(false);
  const [requestId, resetRequest] = useState(() => crypto.randomUUID());
  const submitting = useRef(false);
  const summary = useQuery({
    queryKey: ["table-checkout", tableId, requestId],
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("table_checkout_summary", { _table_id: tableId });
      if (error || !data) throw new Error(error?.message ?? "NO_OPEN_BILL");
      const bill = data as unknown as Summary;
      if (sessionId && bill.session !== sessionId) throw new Error("BILL_CHANGED");
      return bill;
    },
  });
  const bill = summary.data;
  const due = bill?.due ?? 0;
  const amount = input === null ? due : parseCents(input);
  const problem = validateReceipt(amount, due, method, !!bill?.cashOpen);
  const blocked = !bill ? "" : !bill.allowed ? messages.FORBIDDEN :
    bill.pending > 0 ? messages.PENDING_PAYMENT : !bill.ready ? messages.NOT_DELIVERED :
    due <= 0 ? "Sem saldo a receber." : "";
  const refresh = () => {
    for (const key of ["orders","tables","table-bill","bill-payments","pending-bill-payments","confirmed-payments","cash-register","dashboard","reports"])
      void cache.invalidateQueries({queryKey: [key]});
  };
  const deliverReady = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!bill?.session) throw new Error("NO_OPEN_BILL");
      const { data, error } = await (supabase.rpc as any)("deliver_ready_table_orders", {
        _table_id: tableId,
        _session_id: bill.session,
      });
      if (error || !data) throw new Error(error?.message ?? "DELIVER_FAILED");
      return data as { ok: boolean; delivered_count: number; still_in_kitchen: number; reason: string };
    },
    onSuccess: (res) => {
      refresh();
      resetRequest(crypto.randomUUID());
      if (res.delivered_count > 0 && res.still_in_kitchen === 0) {
        toast({
          title: `${res.delivered_count} pedido${res.delivered_count > 1 ? "s" : ""} pronto${res.delivered_count > 1 ? "s" : ""} entregue${res.delivered_count > 1 ? "s" : ""}`,
          description: "Agora você já pode registrar o pagamento da mesa.",
        });
      } else if (res.delivered_count > 0 && res.still_in_kitchen > 0) {
        toast({
          title: `${res.delivered_count} pronto${res.delivered_count > 1 ? "s" : ""} entregue${res.delivered_count > 1 ? "s" : ""}`,
          description: `Ainda há ${res.still_in_kitchen} pedido${res.still_in_kitchen > 1 ? "s" : ""} em preparo na cozinha (KDS).`,
        });
      } else if (res.still_in_kitchen > 0) {
        toast({
          title: "Pedidos ainda na cozinha",
          description: `Há ${res.still_in_kitchen} pedido${res.still_in_kitchen > 1 ? "s" : ""} pendente${res.still_in_kitchen > 1 ? "s" : ""} ou em preparo. Finalize no KDS antes de entregar.`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Nenhum pedido pronto para entregar",
          description: "Confira o status atualizado dos pedidos da mesa.",
          variant: "destructive",
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: "Não foi possível confirmar a entrega",
        description: explain(err),
        variant: "destructive",
      });
    },
  });
  const payment = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!bill || !method || !verified || blocked || problem) throw new Error("INVALID_PAYMENT");
      const { data, error } = await supabase.rpc("receive_table_payment", {
        _table_id: tableId, _session_id: bill.session, _amount_cents: amount,
        _expected_cents: due, _method: method, _request_id: requestId,
      });
      const result = data as unknown as Result;
      if (error || !result?.receipt) throw new Error(error?.message ?? "UNKNOWN");
      return result;
    },
    onSuccess: result => {
      refresh();
      toast({ title: result.duplicate ? "Recebimento já registrado" : money(amount) + " recebidos",
        description: result.duplicate ? "Consulte a conta atualizada." : result.closed
          ? "Conta quitada. Mesa " + number + " liberada."
          : "Saldo da mesa " + number + " · " + money(result.remaining!) });
      if (result.closed || result.duplicate) { close(); onSettled?.(); }
      else { verify(false); choose(""); change(null); resetRequest(crypto.randomUUID()); }
    },
    onError: () => { verify(false); refresh(); },
    onSettled: () => { submitting.current = false; },
  });
  const busy = payment.isPending;
  return <Dialog open onOpenChange={v => { if (!v && !busy) close(); }}>
    <DialogContent className="max-w-md max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
      <DialogHeader>
        <DialogTitle>Receber pagamento · Mesa {number}</DialogTitle>
        <DialogDescription>{bill ? "Pedidos " + bill.orders.map(n => "#" + n).join(", ") : "Conta da mesa"}</DialogDescription>
      </DialogHeader>
      {summary.isPending && <p role="status">Conferindo o saldo…</p>}
      {summary.isError && <p role="alert">{explain(summary.error)}</p>}
      {bill && <div className="space-y-3">
        <div className="rounded-lg bg-muted p-4 space-y-1 text-sm">
          <div className="flex justify-between">Consumo <span>{money(bill.total)}</span></div>
          <div className="flex justify-between">Já recebido <span>{money(bill.paid)}</span></div>
          <div className="flex justify-between font-bold text-lg">Saldo <span>{money(due)}</span></div>
        </div>
        {blocked ? (
          <div className="space-y-3">
            <p role="alert">{blocked}</p>
            {bill.allowed && bill.pending === 0 && !bill.ready && due > 0 && (
              <Button
                className="w-full"
                disabled={deliverReady.isPending}
                onClick={() => deliverReady.mutate()}
              >
                {deliverReady.isPending ? "Confirmando entregas…" : "Confirmar entrega de pedidos prontos"}
              </Button>
            )}
          </div>
        ) :
          <fieldset className="space-y-3" disabled={busy || payment.isError}>
            <legend className="font-medium text-sm">Forma de pagamento</legend>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(paymentNames) as Method[]).map(key =>
                <Button key={key} aria-pressed={method === key} variant={method === key ? "default" : "outline"}
                  onClick={() => { choose(key); verify(false); }}>{paymentNames[key]}</Button>)}
            </div>
            <label className="block text-sm font-medium">Valor recebido (R$)
              <Input inputMode="decimal" className="mt-1" value={input ?? (due/100).toFixed(2).replace(".",",")}
                onChange={e => { change(e.target.value); verify(false); }} />
            </label>
            <p className="text-sm text-muted-foreground" aria-live="polite">{problem ||
              (amount < due ? "A mesa continuará aberta com saldo de " + money(due-amount) + "." :
                "Ao confirmar, a conta será encerrada e a mesa ficará livre.")}</p>
            <label className="flex gap-2 items-center text-sm cursor-pointer">
              <input type="checkbox" className="h-5 w-5" disabled={!!problem} checked={verified}
                onChange={e => verify(e.target.checked)} />
              {problem ? "Conferi o recebimento" : "Conferi o recebimento de " + money(amount) + " (" + paymentNames[method as Method] + ")."}
            </label>
            <Button className="w-full" disabled={!verified || !!problem || busy || summary.isFetching}
              onClick={() => { if (!submitting.current) { submitting.current = true; payment.mutate(); } }}>
              {busy ? "Registrando…" : "Confirmar recebimento"}
            </Button>
          </fieldset>}
      </div>}
      {payment.isError && <p role="alert" className="text-sm text-destructive">{explain(payment.error)}</p>}
      {(payment.isError || summary.isError || blocked) && <Button variant="outline" onClick={() => {
        verify(false); choose(""); change(null); payment.reset(); resetRequest(crypto.randomUUID());
      }}>Atualizar saldo</Button>}
      <Button variant="ghost" disabled={busy} onClick={close}>Voltar</Button>
    </DialogContent>
  </Dialog>;
}
