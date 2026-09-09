import { useState, useCallback, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type CartItem = {
  product: Tables<"products">;
  quantity: number;
  notes?: string;
  variationName?: string;
  variationPrice?: number;
  variationId?: string;
};

export type CustomerInfo = {
  name: string;
  phone: string;
};

export type PaymentMethod = "cash" | "pix" | "credit" | null;

export function useCustomerOrder(tableToken: string) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo>({ name: "", phone: "" });
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [orderNumber, setOrderNumber] = useState<number | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [trackingToken, setTrackingToken] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(null);
  const [changeFor, setChangeFor] = useState<string>("");

  // Only the revocable public token is accepted (never the internal UUID)
  const isValidToken = useMemo(
    () => typeof tableToken === "string" && tableToken.length >= 16 && /^[a-f0-9]+$/i.test(tableToken),
    [tableToken],
  );

  // Fetch table via public edge function (no direct table access for anon)
  const tableQuery = useQuery({
    queryKey: ["public-table", tableToken],
    queryFn: async () => {
      if (!isValidToken) throw new Error("QR Code inválido");
      const { data, error } = await supabase.functions.invoke("public-table-session", {
        body: { action: "get_table", tableToken },
      });
      if (error) throw error;
      if (!data?.table) throw new Error("Mesa não encontrada");
      return data.table as Tables<"tables"> & { unit: Tables<"units"> };
    },
    enabled: isValidToken,
    retry: 1,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  const unitId = tableQuery.data?.unit_id;

  // Fetch unit settings (Pix config)
  const unitSettingsQuery = useQuery({
    queryKey: ["public-unit-settings", unitId],
    queryFn: async () => {
      if (!unitId) return null;
      const { data, error } = await supabase
        .from("unit_settings")
        .select("pix_key, pix_merchant_name, pix_merchant_city")
        .eq("unit_id", unitId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!unitId,
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });

  // Fetch products for the unit - optimized with longer cache
  const productsQuery = useQuery({
    queryKey: ["public-products", unitId],
    queryFn: async () => {
      if (!unitId) return [];

      const { data, error } = await supabase
        .from("products")
        .select(`*, category:categories(*)`)
        .eq("unit_id", unitId)
        .eq("available", true)
        .order("name");

      if (error) throw error;
      return data;
    },
    enabled: !!unitId,
    staleTime: 2 * 60 * 1000, // 2 minutes - products can change
    gcTime: 5 * 60 * 1000, // 5 minutes cache
  });

  // Fetch categories for the unit - optimized with longer cache
  const categoriesQuery = useQuery({
    queryKey: ["public-categories", unitId],
    queryFn: async () => {
      if (!unitId) return [];

      const { data, error } = await supabase
        .from("categories")
        .select("*")
        .eq("unit_id", unitId)
        .eq("active", true)
        .order("sort_order");

      if (error) throw error;
      return data;
    },
    enabled: !!unitId,
    staleTime: 5 * 60 * 1000, // 5 minutes - categories rarely change
    gcTime: 10 * 60 * 1000, // 10 minutes cache
  });

  // Cart management - memoized callbacks
  const addToCart = useCallback((product: Tables<"products">, quantity: number = 1, notes?: string, variationName?: string, variationPrice?: number, variationId?: string) => {
    setCart((prev) => {
      const cartKey = variationName ? `${product.id}_${variationName}` : product.id;
      const existing = prev.find((item) => {
        const itemKey = item.variationName ? `${item.product.id}_${item.variationName}` : item.product.id;
        return itemKey === cartKey;
      });
      if (existing) {
        return prev.map((item) => {
          const itemKey = item.variationName ? `${item.product.id}_${item.variationName}` : item.product.id;
          return itemKey === cartKey
            ? { ...item, quantity: item.quantity + quantity, notes: notes || item.notes }
            : item;
        });
      }
      return [...prev, { product, quantity, notes, variationName, variationPrice, variationId }];
    });
  }, []);

  const updateCartItemQuantity = useCallback((productId: string, quantity: number) => {
    if (quantity <= 0) {
      setCart((prev) => prev.filter((item) => item.product.id !== productId));
    } else {
      setCart((prev) =>
        prev.map((item) =>
          item.product.id === productId ? { ...item, quantity } : item
        )
      );
    }
  }, []);

  const removeFromCart = useCallback((productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  // Memoized cart calculations
  const cartTotal = useMemo(() => 
    cart.reduce((sum, item) => {
      const price = item.variationPrice ?? item.product.price;
      return sum + price * item.quantity;
    }, 0),
    [cart]
  );

  const cartItemsCount = useMemo(() => 
    cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  // Create order mutation
  const createOrderMutation = useMutation({
    mutationFn: async () => {
      if (!unitId || cart.length === 0) {
        throw new Error("Dados inválidos para criar pedido");
      }

      if (!paymentMethod) {
        throw new Error("Selecione uma forma de pagamento");
      }

      const changeForValue = parseFloat(changeFor) || null;

      if (paymentMethod === "cash" && changeForValue && changeForValue < cartTotal) {
        throw new Error("Valor insuficiente para pagamento");
      }

      // The browser only sends product ids, quantities, variation and notes.
      // Prices, names and totals are always recalculated on the server.
      const { data, error } = await supabase.functions.invoke("create-public-table-order", {
        body: {
          tableToken,
          items: cart.map((item) => ({
            product_id: item.product.id,
            variation_id: item.variationId ?? null,
            quantity: item.quantity,
            notes: item.notes ?? null,
          })),
          customer_name: customerInfo.name || null,
          customer_phone: customerInfo.phone || null,
          payment_method: paymentMethod,
          change_for: paymentMethod === "cash" ? changeForValue : null,
        },
      });

      if (error) throw new Error("Não foi possível criar o pedido. Tente novamente.");
      if (data?.error) throw new Error(data.error);
      if (!data?.order) throw new Error("Não foi possível criar o pedido.");

      return data.order as { id: string; order_number: number; total_price: number; tracking_token: string };
    },
    onSuccess: (order) => {
      // Haptic feedback for success
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(200);
      }
      setOrderSuccess(true);
      setOrderNumber(order.order_number);
      setOrderId(order.id);
      setTrackingToken(order.tracking_token);
      
      // Enviar notificação WhatsApp com Pix automaticamente
      if (customerInfo.phone && unitId) {
        supabase.functions.invoke("send-order-notification", {
          body: {
            orderId: order.id,
            status: "confirmed",
            unitId: unitId,
            tableToken,
            billData: { customerPhone: customerInfo.phone },
          },
        }).catch((err) => {
          console.log("WhatsApp notification skipped:", err);
        });
      }
      
      clearCart();
      setCustomerInfo({ name: "", phone: "" });
      setPaymentMethod(null);
      setChangeFor("");
    },
    onError: (error) => {
      console.error("Error creating order:", error);
    },
  });

  const submitOrder = useCallback(() => {
    createOrderMutation.mutate();
  }, [createOrderMutation]);

  const resetOrder = useCallback(() => {
    setOrderSuccess(false);
    setOrderNumber(null);
    setOrderId(null);
    setTrackingToken(null);
  }, []);

  return {
    // Table data
    table: tableQuery.data,
    tableLoading: tableQuery.isLoading,
    tableError: tableQuery.error,

    // Products data
    products: productsQuery.data || [],
    productsLoading: productsQuery.isLoading,

    // Categories data
    categories: categoriesQuery.data || [],
    categoriesLoading: categoriesQuery.isLoading,

    // Unit settings (Pix)
    unitSettings: unitSettingsQuery.data,

    // Cart management
    cart,
    addToCart,
    updateCartItemQuantity,
    removeFromCart,
    clearCart,
    cartTotal,
    cartItemsCount,

    // Customer info
    customerInfo,
    setCustomerInfo,

    // Payment
    paymentMethod,
    setPaymentMethod,
    changeFor,
    setChangeFor,

    // Order submission
    submitOrder,
    isSubmitting: createOrderMutation.isPending,
    submitError: createOrderMutation.error,
    orderSuccess,
    orderNumber,
    orderId,
    trackingToken,
    resetOrder,
  };
}
