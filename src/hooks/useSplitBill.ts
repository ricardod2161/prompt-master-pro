import { useState, useMemo, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables, Json } from "@/integrations/supabase/types";
import {
  toCents,
  fromCents,
  nextEqualShareCents,
  getCoveredOrderIds,
} from "@/lib/split-bill-math";

type OrderWithItems = Tables<"orders"> & {
  order_items: Tables<"order_items">[];
};

export type SplitMethod = "equal" | "by_order" | "custom";
export type StaffPaymentMethod = "pix" | "cash" | "credit" | "debit";

interface PartialPayment {
  amountCents: number;
  customerName: string;
  customerPhone: string;
  paymentMethod: string;
  splitType: SplitMethod;
  splitDetails: Record<string, unknown>;
  idempotencyKey: string;
}

export interface BillPayment {
  id: string;
  table_id: string;
  unit_id: string;
  amount: number;
  customer_name: string | null;
  customer_phone?: string | null;
  payment_method: string | null;
  split_type: string | null;
  split_details: Json | null;
  status?: "pending" | "confirmed" | "rejected" | "cancelled";
  created_at: string;
}

function makeRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "00000000-0000-4000-8000-000000000000";
}

function translateStaffPaymentError(msg: string): string {
  if (msg.includes("NOT_DELIVERED")) return "Finalize a entrega dos pedidos da mesa antes de receber.";
  if (msg.includes("PENDING_PAYMENT")) return "Há um pagamento pendente nesta mesa. Confirme ou rejeite-o antes de receber outro.";
  if (msg.includes("CASH_REGISTER_CLOSED") || msg.includes("caixa")) return "Abra o caixa antes de registrar recebimento em dinheiro.";
  if (msg.includes("AMOUNT_EXCEEDS_BALANCE")) return "O valor informado ultrapassa o saldo restante da conta.";
  if (msg.includes("BILL_CHANGED")) return "O saldo da mesa mudou. Atualize e tente novamente.";
  if (msg.includes("FORBIDDEN")) return "Apenas operador financeiro (caixa, gerente ou administrador) pode receber pagamentos.";
  return msg || "Erro ao registrar recebimento.";
}

export function useSplitBill(
  tableToken: string,
  unitId: string | undefined,
  orders: OrderWithItems[],
  billTotal: number,
  staffTableId?: string,
) {
  const queryClient = useQueryClient();
  const [splitMethod, setSplitMethod] = useState<SplitMethod>("equal");
  const [peopleCount, setPeopleCount] = useState(2);
  const [customAmountCents, setCustomAmountCents] = useState(0);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [payingPartial, setPayingPartial] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<{ closed: boolean; staffConfirmed: boolean; amountCents: number } | null>(null);

  const paymentsQuery = useQuery<BillPayment[]>({
    queryKey: ["bill-payments", tableToken],
    queryFn: async () => {
      if (!tableToken) return [];
      const { data, error } = await supabase.functions.invoke("public-table-session", {
        body: { action: "get_bill", tableToken },
      });
      if (error) {
        console.error("Failed to fetch payments:", error);
        return [];
      }
      return (data?.payments ?? []) as BillPayment[];
    },
    enabled: !!tableToken,
    staleTime: 10 * 1000,
  });

  const billTotalCents = useMemo(() => toCents(billTotal), [billTotal]);

  const activePayments = useMemo(
    () => (paymentsQuery.data || []).filter((p) => p.status === "pending" || (p.status ?? "confirmed") === "confirmed"),
    [paymentsQuery.data],
  );

  const totalPaidCents = useMemo(
    () =>
      (paymentsQuery.data || [])
        .filter((p) => (p.status ?? "confirmed") === "confirmed")
        .reduce((sum, p) => sum + toCents(Number(p.amount)), 0),
    [paymentsQuery.data],
  );

  const totalPendingCents = useMemo(
    () =>
      (paymentsQuery.data || [])
        .filter((p) => p.status === "pending")
        .reduce((sum, p) => sum + toCents(Number(p.amount)), 0),
    [paymentsQuery.data],
  );

  const remainingCents = useMemo(
    () => Math.max(0, billTotalCents - totalPaidCents - totalPendingCents),
    [billTotalCents, totalPaidCents, totalPendingCents],
  );

  const coveredOrderIds = useMemo(() => getCoveredOrderIds(paymentsQuery.data || []), [paymentsQuery.data]);

  const activeEqualSharesCount = useMemo(
    () => activePayments.filter((p) => p.split_type === "equal").length,
    [activePayments],
  );

  const equalPlan = useMemo(
    () => nextEqualShareCents(remainingCents, peopleCount, activeEqualSharesCount),
    [remainingCents, peopleCount, activeEqualSharesCount],
  );

  const amountToPayCents = useMemo(() => {
    switch (splitMethod) {
      case "equal":
        return equalPlan.nextCents;
      case "by_order": {
        const sum = orders
          .filter((o) => selectedOrderIds.includes(o.id) && !coveredOrderIds.has(o.id))
          .reduce((acc, o) => acc + toCents(o.total_price), 0);
        return Math.min(sum, remainingCents);
      }
      case "custom":
        return Math.min(Math.max(0, customAmountCents), remainingCents);
      default:
        return 0;
    }
  }, [splitMethod, equalPlan.nextCents, orders, selectedOrderIds, coveredOrderIds, remainingCents, customAmountCents]);

  const toggleOrderSelection = useCallback(
    (orderId: string) => {
      if (coveredOrderIds.has(orderId)) return;
      setSelectedOrderIds((prev) =>
        prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId],
      );
    },
    [coveredOrderIds],
  );

  // Public QR mode: registers pending direct-Pix request awaiting operator confirmation
  const payPartialMutation = useMutation({
    mutationFn: async (payment: PartialPayment) => {
      if (!tableToken || !unitId) throw new Error("Dados inválidos para registrar pagamento");
      if (payment.amountCents <= 0) throw new Error("Valor do pagamento deve ser maior que zero");
      if (payment.amountCents > remainingCents) throw new Error("Valor excede o saldo restante");

      setPayingPartial(true);
      const { data: insertedResponse, error: insertError } = await supabase.functions.invoke("create-bill-payment", {
        body: {
          tableToken,
          idempotency_key: payment.idempotencyKey,
          amount: fromCents(payment.amountCents),
          customer_name: payment.customerName,
          customer_phone: payment.customerPhone,
          payment_method: payment.paymentMethod,
          split_type: payment.splitType,
          split_details: payment.splitDetails,
        },
      });

      if (insertError || !insertedResponse?.payment) {
        const detail =
          (insertedResponse as { error?: string } | null)?.error ||
          insertError?.message ||
          "Não foi possível registrar a solicitação";
        throw new Error(detail);
      }

      return {
        payment: insertedResponse.payment as BillPayment,
        closed: false,
        staffConfirmed: false,
        amountCents: payment.amountCents,
      };
    },
    onSuccess: (res) => {
      setLastOutcome({ closed: false, staffConfirmed: false, amountCents: res.amountCents });
      setPaymentSuccess(true);
      setSelectedOrderIds([]);
      setCustomAmountCents(0);
      queryClient.invalidateQueries({ queryKey: ["bill-payments", tableToken] });
      queryClient.invalidateQueries({ queryKey: ["table-bill", tableToken] });
    },
    onSettled: () => setPayingPartial(false),
  });

  // Admin/Caixa mode: receives partial payment directly via transactional RPC receive_table_payment
  const receiveStaffMutation = useMutation({
    mutationFn: async ({ method, amountCents }: { method: StaffPaymentMethod; amountCents: number }) => {
      if (!staffTableId) throw new Error("Mesa administrativa inválida");
      if (amountCents <= 0) throw new Error("Valor do recebimento deve ser maior que zero");
      if (amountCents > remainingCents) throw new Error("Valor excede o saldo restante");

      setPayingPartial(true);
      const { data: summary, error: sumErr } = await supabase.rpc("table_checkout_summary", {
        _table_id: staffTableId,
      });
      if (sumErr || !summary) throw new Error(translateStaffPaymentError(sumErr?.message ?? ""));

      const s = summary as { session?: string | null; due?: number; pending?: number; ready?: boolean };
      if (!s.session || !s.due || s.due <= 0) throw new Error("Não há saldo em aberto para receber.");
      if ((s.pending ?? 0) > 0) throw new Error(translateStaffPaymentError("PENDING_PAYMENT"));
      if (s.ready !== true) throw new Error(translateStaffPaymentError("NOT_DELIVERED"));
      if (amountCents > s.due) throw new Error(translateStaffPaymentError("AMOUNT_EXCEEDS_BALANCE"));

      const { data: res, error: payErr } = await supabase.rpc("receive_table_payment", {
        _table_id: staffTableId,
        _session_id: s.session,
        _expected_cents: s.due,
        _amount_cents: amountCents,
        _method: method,
        _request_id: makeRequestId(),
      });
      if (payErr) throw new Error(translateStaffPaymentError(payErr.message));

      const out = res as { closed?: boolean; remaining?: number };
      return {
        closed: Boolean(out?.closed),
        staffConfirmed: true,
        amountCents,
      };
    },
    onSuccess: (res) => {
      setLastOutcome(res);
      setPaymentSuccess(true);
      setSelectedOrderIds([]);
      setCustomAmountCents(0);
      queryClient.invalidateQueries({ queryKey: ["bill-payments", tableToken] });
      queryClient.invalidateQueries({ queryKey: ["table-bill", tableToken] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["cash-register"] });
    },
    onSettled: () => setPayingPartial(false),
  });

  const payPartial = useCallback(
    (customerName: string, customerPhone: string) => {
      const cleanPhone = customerPhone.replace(/\D/g, "");
      if (cleanPhone.length > 0 && (cleanPhone.length < 10 || cleanPhone.length > 15)) {
        throw new Error("Se informar telefone, use DDD + número (10 a 15 dígitos).");
      }
      if (amountToPayCents <= 0) {
        throw new Error("Valor do pagamento deve ser maior que zero");
      }

      return payPartialMutation.mutateAsync({
        idempotencyKey: makeRequestId(),
        amountCents: amountToPayCents,
        customerName: customerName.trim() || "Cliente",
        customerPhone: cleanPhone,
        paymentMethod: "pix",
        splitType: splitMethod,
        splitDetails: {
          peopleCount: splitMethod === "equal" ? peopleCount : undefined,
          remainingPeople: splitMethod === "equal" ? equalPlan.remainingPeople : undefined,
          selectedOrders: splitMethod === "by_order" ? selectedOrderIds.filter((id) => !coveredOrderIds.has(id)) : undefined,
          customAmount: splitMethod === "custom" ? fromCents(customAmountCents) : undefined,
        },
      });
    },
    [amountToPayCents, payPartialMutation, splitMethod, peopleCount, equalPlan.remainingPeople, selectedOrderIds, coveredOrderIds, customAmountCents],
  );

  const receiveStaffPartial = useCallback(
    (method: StaffPaymentMethod) => {
      if (amountToPayCents <= 0) {
        throw new Error("Valor do recebimento deve ser maior que zero");
      }
      return receiveStaffMutation.mutateAsync({ method, amountCents: amountToPayCents });
    },
    [amountToPayCents, receiveStaffMutation],
  );

  const resetSplitState = useCallback(() => {
    setSplitMethod("equal");
    setPeopleCount(2);
    setCustomAmountCents(0);
    setSelectedOrderIds([]);
    setPaymentSuccess(false);
    setLastOutcome(null);
  }, []);

  return {
    splitMethod,
    setSplitMethod,
    peopleCount,
    setPeopleCount,
    customAmountCents,
    setCustomAmountCents,
    selectedOrderIds,
    coveredOrderIds,
    toggleOrderSelection,
    equalPlan,

    billTotalCents,
    totalPaidCents,
    totalPendingCents,
    remainingCents,
    totalPaid: fromCents(totalPaidCents),
    totalPending: fromCents(totalPendingCents),
    remainingBalance: fromCents(remainingCents),
    paymentsCount: activePayments.length,
    amountToPayCents,
    amountToPay: fromCents(amountToPayCents),
    payments: paymentsQuery.data || [],
    paymentsLoading: paymentsQuery.isLoading,

    payPartial,
    receiveStaffPartial,
    payingPartial,
    paymentSuccess,
    lastOutcome,
    resetSplitState,
  };
}
