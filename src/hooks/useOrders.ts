import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useUnit } from "@/contexts/UnitContext";
import { useEffect } from "react";
import type { Tables, Enums } from "@/integrations/supabase/types";
import { toast } from "@/hooks/use-toast";
import { getDayRangeInTimeZone } from "@/lib/date-range";

export type Order = Tables<"orders"> & {
  order_items?: Tables<"order_items">[];
  order_payments?: Tables<"order_payments">[];
  table?: Tables<"tables"> | null;
  delivery_order?: Tables<"delivery_orders"> | null;
};

export type OrderItem = Tables<"order_items">;
export type OrderStatus = Enums<"order_status">;
export type OrderChannel = Enums<"order_channel">;
export type KitchenStatus = Enums<"kitchen_status">;
export type PaymentMethod = Enums<"payment_method">;

interface CreateOrderData {
  channel: OrderChannel;
  customer_name?: string;
  customer_phone?: string;
  notes?: string;
  table_id?: string;
  delivery_address?: string;
  payment_method?: PaymentMethod;
  change_for?: number;
  expected_total?: number;
  items: {
    product_id: string;
    product_name: string;
    quantity: number;
    // Só é usado pelo servidor em produto de preço variável (por valor/peso);
    // nos demais, o preço vem da tabela products — nunca do navegador.
    unit_price: number;
    variation_id?: string;
    half_variation_ids?: [string,string];
    notes?: string;
  }[];
  payments: {
    method: PaymentMethod;
    amount: number;
  }[];
}

export function useOrders(filters?: {
  status?: OrderStatus;
  channel?: OrderChannel;
  date?: Date;
  dateRange?: { start: Date; end: Date };
  limit?: number;
  openTableOrders?: boolean;
  activeKitchenOrders?: boolean;
}) {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  const normalizedKey = filters
    ? {
        ...filters,
        date: filters.date ? filters.date.toISOString().slice(0, 10) : undefined,
        dateRange: filters.dateRange
          ? {
              start: filters.dateRange.start.toISOString().slice(0, 10),
              end: filters.dateRange.end.toISOString().slice(0, 10),
            }
          : undefined,
      }
    : undefined;

  const query = useQuery({
    queryKey: ["orders", selectedUnit?.id, normalizedKey],
    queryFn: async () => {
      if (!selectedUnit?.id) return [];

      let q = supabase
        .from("orders")
        .select(`
          *,
          order_items(*),
          order_payments(*),
          table:tables(*),
          delivery_order:delivery_orders(*)
        `)
        .eq("unit_id", selectedUnit.id)
        .order("created_at", { ascending: false });

      if (filters?.activeKitchenOrders) {
        q = q.in("status", ["pending", "preparing", "ready"]);
      } else {
        q = q.limit(filters?.limit ?? 200);
      }

      if (filters?.openTableOrders) {
        q = q.eq("channel", "table").in("status", ["pending", "preparing", "ready", "delivered"]).not("session_id","is",null);
      }
      if (filters?.status) {
        q = q.eq("status", filters.status);
      }
      if (filters?.channel) {
        q = q.eq("channel", filters.channel);
      }
      if (filters?.date) {
        // Dia civil no fuso do restaurante, não no do navegador.
        const { start, end } = getDayRangeInTimeZone(filters.date);
        q = q.gte("created_at", start).lte("created_at", end);
      } else if (filters?.dateRange) {
        q = q
          .gte("created_at", filters.dateRange.start.toISOString())
          .lte("created_at", filters.dateRange.end.toISOString());
      }

      const { data, error } = await q;
      if (error) throw error;
      return data as Order[];
    },
    enabled: !!selectedUnit?.id,
    staleTime: 0,
    refetchOnMount: "always",
  });

  // Realtime subscription
  useEffect(() => {
    if (!selectedUnit?.id) return;

    const channel = supabase
      .channel(`orders-realtime-${selectedUnit.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `unit_id=eq.${selectedUnit.id}`,
        },
        () => {
          queryClient.refetchQueries({ queryKey: ["orders"] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedUnit?.id, queryClient]);

  return query;
}

// Erros da RPC create_staff_order traduzidos para o operador do PDV.
const STAFF_ORDER_ERRORS: Record<string, string> = {
  NOT_AUTHENTICATED: "Sua sessão expirou. Faça login novamente para lançar o pedido.",
  FORBIDDEN: "Você não tem acesso a esta unidade para lançar pedidos.",
  PRICE_CHANGED: "Preço atualizado. Confira o carrinho antes de confirmar.",
  VARIATION_REQUIRED: "Selecione o tamanho ou opção do produto.",
  SELECT_HALF_FLAVORS: "Escolha as duas metades e o tamanho da pizza.",
  INVALID_HALF: "Combinação de sabores indisponível.",
  DELIVERY_DISABLED: "Delivery não habilitado para esta unidade.",
  DELIVERY_MINIMUM: "O pedido não atingiu o valor mínimo para entrega.",
  DELIVERY_ADDRESS_REQUIRED: "Informe o endereço da entrega.",
  CASH_REGISTER_CLOSED: "Abra um caixa para registrar pagamento em dinheiro.",
  FORBIDDEN_PAYMENT: "Somente caixa, gerente ou administrador pode confirmar recebimento.",
  INVALID_CHANGE: "O valor para troco é menor que o total.",
  INVALID_ITEMS: "O pedido está sem itens válidos. Confira o carrinho e tente de novo.",
  INVALID_QUANTITY: "Quantidade inválida em algum item. Confira o carrinho e tente de novo.",
  PRODUCT_UNAVAILABLE: "Um produto do carrinho não está mais disponível. Atualize a tela e monte o pedido de novo.",
  VARIATION_UNAVAILABLE: "Uma variação do carrinho não está mais disponível. Atualize a tela e monte o pedido de novo.",
  INVALID_VARIABLE_PRICE: "Informe um valor válido para o produto de preço variável.",
  INVALID_PRICE: "Um produto do carrinho está sem preço válido no cardápio. Confira o cadastro do produto.",
  INVALID_TOTAL: "O total do pedido ficou zerado. Confira os itens e tente de novo.",
  INVALID_PAYMENT: "Pagamento inválido. Confira a forma e o valor do pagamento.",
  PAYMENT_TOTAL_MISMATCH:
    "O total mudou no servidor (preço atualizado no cardápio). Atualize a tela, confira o novo total e cobre de novo — nenhum pedido foi criado.",
  TABLE_NOT_FOUND: "A mesa selecionada não foi encontrada. Atualize a tela e selecione a mesa de novo.",
};

export function useCreateOrder() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: CreateOrderData) => {
      if (!selectedUnit?.id) throw new Error("Nenhuma unidade selecionada.");

      // Pedido do PDV numa transação só, com preços resolvidos no servidor
      // (RPC create_staff_order): o navegador manda itens/quantidades e o
      // pagamento; nome e preço de cada item vêm da tabela products.
      // Se o pagamento não fechar com o total do servidor, nada é criado.
      const { data: result, error } = await supabase.rpc(
        "create_staff_order_v2" as never,
        {
          _unit_id: selectedUnit.id,
          _channel: data.channel,
          _items: data.items.map((item) => ({
            product_id: item.product_id,
            quantity: item.quantity,
            variation_id: item.variation_id ?? null,
            half_variation_ids: item.half_variation_ids ?? null,
            // Ignorado pelo servidor, exceto em produto de preço variável.
            unit_price: item.unit_price,
            notes: item.notes ?? null,
          })),
          _table_id: data.table_id ?? null,
          _customer_name: data.customer_name ?? null,
          _customer_phone: data.customer_phone ?? null,
          _notes: data.notes ?? null,
          _delivery_address: data.delivery_address ?? null,
          _payment_method: data.payment_method ?? null,
          _change_for: data.change_for ?? null,
          _expected_total: data.expected_total ?? null,
          _payments: data.payments.map((payment) => ({
            method: payment.method,
            amount: payment.amount,
          })),
        } as never
      );

      if (error) {
        const code = Object.keys(STAFF_ORDER_ERRORS).find((key) =>
          error.message?.includes(key)
        );
        throw new Error(
          code
            ? STAFF_ORDER_ERRORS[code]
            : "Não foi possível criar o pedido. Tente de novo; se continuar, avise o suporte."
        );
      }

      const created = result as {
        order_id: string;
        order_number: number;
        total_price: number;
      };
      return {
        id: created.order_id,
        order_number: created.order_number,
        total_price: created.total_price,
      };
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["orders"] });
      for (const key of ["dashboard","cash-register","confirmed-payments","reports"]) queryClient.invalidateQueries({queryKey:[key]});
      toast({ title: "Pedido criado com sucesso!" });
    },
    onError: (error) => {
      toast({
        title: "Erro ao criar pedido",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useUpdateOrderStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      orderId,
      status,
    }: {
      orderId: string;
      status: OrderStatus;
    }) => {
      const { error } = await supabase
        .from("orders")
        .update({ status })
        .eq("id", orderId);

      if (error) throw new Error(error.message.includes("KITCHEN_STEP_REQUIRED") ? "O pedido ainda está na cozinha. Só gerente ou administrador pode pular essa etapa." : error.message.includes("REFUND_REVIEW_REQUIRED") ? "Pedido recebido: registre a devolução do pagamento com o responsável antes de cancelar." : error.message.includes("CANCELLED_ORDER_TERMINAL") ? "Pedido cancelado não pode ser reaberto. Crie um novo pedido." : error.message);
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["orders"] });
    },
    onError:error=>toast({title:"Status não alterado",description:error.message,variant:"destructive"}),
  });
}

export function useUpdateKitchenStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      itemId,
      status,
    }: {
      itemId: string;
      status: KitchenStatus;
    }) => {
      const { error } = await supabase
        .from("order_items")
        .update({ kitchen_status: status })
        .eq("id", itemId);

      if (error) throw new Error(error.message.includes("ORDER_HISTORY_PROTECTED") ? "Pedido com histórico protegido. Apenas pedidos cancelados, fora de mesa e sem recebimento podem ser excluídos." : error.message);
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["orders"] });
    },
  });
}

export function useConfirmOrderPayment() {
  const queryClient=useQueryClient();
  return useMutation({
    mutationFn: async ({orderId,method}:{orderId:string;method:PaymentMethod})=>{
      const {error}=await supabase.rpc("confirm_order_receipt" as never,{_order_id:orderId,_method:method} as never);
      if(error) throw new Error(error.message.includes("CASH_REGISTER_CLOSED")?"Abra o caixa para receber dinheiro.":error.message.includes("FORBIDDEN")?"Somente caixa, gerente ou administrador pode confirmar recebimento.":"Não foi possível confirmar o recebimento.");
    },
    onSuccess:()=>{
      for(const key of ["orders","dashboard","cash-register","confirmed-payments","reports"]) queryClient.invalidateQueries({queryKey:[key]});
      toast({title:"Recebimento confirmado"});
    },
    onError:error=>toast({title:"Recebimento não confirmado",description:error.message,variant:"destructive"})
  });
}

export function useRefundAndCancelOrder(){
 const queryClient=useQueryClient();
 return useMutation({
  mutationFn:async({orderId,reason}:{orderId:string;reason:string})=>{
   const {error}=await supabase.rpc("refund_and_cancel_order" as never,{_order_id:orderId,_reason:reason} as never);
   if(error)throw new Error(error.message.includes("CASH_REGISTER_CLOSED")?"Abra o caixa para registrar o estorno em dinheiro.":"Estorno não registrado. Confira a permissão e o caixa.");
  },
  onSuccess:()=>{for(const key of ["orders","dashboard","cash-register","confirmed-payments","reports","inventory"]) queryClient.invalidateQueries({queryKey:[key]});toast({title:"Estorno registrado e pedido cancelado"});},
  onError:error=>toast({title:"Estorno não registrado",description:error.message,variant:"destructive"})
 });
}

export function useDeleteOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabase.rpc("delete_order_cascade", {
        _order_id: orderId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["orders"] });
      toast({ title: "Pedido excluído com sucesso!" });
    },
    onError: (error) => {
      toast({
        title: "Erro ao excluir pedido",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}
