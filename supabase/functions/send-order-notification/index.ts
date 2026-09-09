import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface BillOrderItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

interface BillOrder {
  orderNumber: number;
  createdAt: string;
  total: number;
  items: BillOrderItem[];
}

interface BillData {
  orders: BillOrder[];
  totalAmount: number;
  customerName: string;
  customerPhone: string;
}

interface PartialPaymentData {
  totalAmount: number;
  paidAmount: number;
  totalPaid: number;
  remainingBalance: number;
  customerName: string;
  customerPhone: string;
  splitType: string;
  paymentsCount: number;
}

interface NotificationRequest {
  orderId: string;
  status: "ready" | "delivering" | "delivered" | "confirmed" | "cancelled" | "bill_close" | "partial_payment";
  unitId: string;
  billData?: BillData | PartialPaymentData;
}

interface WhatsAppSettings {
  api_url: string;
  api_token: string;
  instance_name: string;
}

interface UnitSettings {
  pix_key: string | null;
  pix_merchant_name: string | null;
  pix_merchant_city: string | null;
}

interface Unit {
  name: string;
  address: string | null;
}

interface Order {
  id: string;
  order_number: number;
  customer_name: string | null;
  customer_phone: string | null;
  channel: string;
  total_price: number;
  table_id: string | null;
  unit_id: string;
  delivery_orders?: Array<{
    address: string;
  }> | null;
  tables?: {
    number: number;
  } | null;
}

// Pix EMV code generator functions
function crc16(str: string): string {
  let crc = 0xFFFF;
  
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  
  return (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
}

function formatField(id: string, value: string): string {
  const length = value.length.toString().padStart(2, '0');
  return `${id}${length}${value}`;
}

function normalizeString(str: string): string {
  const cleaned = str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .toUpperCase()
    .trim();

  if (cleaned.length <= 25) return cleaned;

  const truncated = cleaned.substring(0, 25);
  const lastSpace = truncated.lastIndexOf(' ');
  return lastSpace > 10 ? truncated.substring(0, lastSpace) : truncated;
}

// Detecta o tipo de chave Pix corretamente
function detectPixKeyType(key: string): 'cpf' | 'cnpj' | 'phone' | 'email' | 'random' {
  const cleanKey = key.replace(/\D/g, '');
  
  // CPF: exatamente 11 dígitos numéricos (não começa com 0 geralmente)
  if (/^\d{11}$/.test(cleanKey) && !cleanKey.startsWith('0')) {
    return 'cpf';
  }
  
  // CNPJ: 14 dígitos numéricos
  if (/^\d{14}$/.test(cleanKey)) {
    return 'cnpj';
  }
  
  // Telefone: tem +55 explícito OU começa com 0 (indicando DDD)
  if (/^\+?55\d{10,11}$/.test(key.replace(/[\s\-()]/g, '')) || cleanKey.startsWith('0')) {
    return 'phone';
  }
  
  // Email
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) {
    return 'email';
  }
  
  // Chave aleatória ou outro formato
  return 'random';
}

function formatPixKey(key: string): string {
  const type = detectPixKeyType(key);
  
  switch (type) {
    case 'cpf':
    case 'cnpj':
      // CPF e CNPJ: apenas números, SEM +55
      return key.replace(/\D/g, '');
    case 'phone':
      // Telefone: adiciona +55 se necessário
      const cleanPhone = key.replace(/\D/g, '');
      if (cleanPhone.startsWith('55')) return `+${cleanPhone}`;
      return `+55${cleanPhone}`;
    case 'email':
      return key.toLowerCase();
    default:
      return key;
  }
}

function generatePixCode(
  pixKey: string,
  merchantName: string,
  merchantCity: string,
  amount: number,
  transactionId: string
): string {
  const formattedKey = formatPixKey(pixKey);
  
  let merchantAccount = formatField('00', 'br.gov.bcb.pix');
  merchantAccount += formatField('01', formattedKey);
  
  let payload = '';
  payload += formatField('00', '01');
  payload += formatField('01', amount > 0 ? '12' : '11');
  payload += formatField('26', merchantAccount);
  payload += formatField('52', '0000');
  payload += formatField('53', '986');
  
  if (amount > 0) {
    payload += formatField('54', amount.toFixed(2));
  }
  
  payload += formatField('58', 'BR');
  payload += formatField('59', normalizeString(merchantName));
  payload += formatField('60', normalizeString(merchantCity));
  
  if (transactionId) {
    const additionalData = formatField('05', transactionId.substring(0, 25).toUpperCase());
    payload += formatField('62', additionalData);
  }
  
  payload += '6304';
  const crc = crc16(payload);
  payload += crc;
  
  return payload;
}

// Type guard to check if billData is BillData (has orders property)
function isBillData(data: BillData | PartialPaymentData | undefined): data is BillData {
  return data !== undefined && 'orders' in data;
}

// Type guard for partial payment data
function isPartialPaymentData(data: BillData | PartialPaymentData | undefined): data is PartialPaymentData {
  return data !== undefined && 'paidAmount' in data;
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const rawBody = await req.json();
    const { orderId, status, unitId } = rawBody as NotificationRequest;
    const tableToken: string | undefined = rawBody?.tableToken;
    let billData: BillData | PartialPaymentData | undefined = rawBody?.billData;

    // Validate required fields
    if (!orderId || !status || !unitId) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Campos obrigatórios: orderId, status, unitId",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Initialize Supabase clients
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAnon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Authentication & Authorization
    const authHeader = req.headers.get("Authorization");
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.replace("Bearer ", "") : null;
    // A project API key (legacy anon JWT, publishable key or the service key)
    // is NOT a user identity: those callers take the public/capability path.
    const isProjectKey = (() => {
      if (!bearer) return false;
      if (bearer === supabaseAnon || bearer === supabaseKey) return true;
      if (bearer.startsWith("sb_publishable_") || bearer.startsWith("sb_secret_")) return true;
      try {
        const payload = JSON.parse(atob(bearer.split(".")[1]));
        // Project keys carry a role but never a user id.
        return !payload?.sub && (payload?.role === "anon" || payload?.role === "service_role");
      } catch {
        return false;
      }
    })();
    const isSupabaseKey = isProjectKey;

    let isStaff = false;

    if (bearer && !isSupabaseKey) {
      // Authenticated caller (staff) — identity MUST be valid, otherwise abort
      const { data: userData, error: userError } = await supabase.auth.getUser(bearer);

      if (userError || !userData?.user?.id) {
        return new Response(
          JSON.stringify({ success: false, error: "Token inválido" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: hasAccess } = await supabase.rpc("has_unit_access", {
        _user_id: userData.user.id,
        _unit_id: unitId,
      });
      if (!hasAccess) {
        return new Response(
          JSON.stringify({ success: false, error: "Sem acesso a esta unidade" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      isStaff = true;
    }

    // ---- Public (unauthenticated) callers: capability token required ----
    if (!isStaff) {
      const publicStatuses = new Set(["confirmed", "bill_close", "partial_payment"]);
      if (!publicStatuses.has(status)) {
        return new Response(JSON.stringify({ success: false, error: "Status não permitido" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!tableToken || typeof tableToken !== "string" || tableToken.length < 16) {
        return new Response(JSON.stringify({ success: false, error: "Token de mesa obrigatório" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: capTable } = await supabase
        .from("tables")
        .select("id, unit_id")
        .eq("public_token", tableToken)
        .maybeSingle();

      if (!capTable || capTable.unit_id !== unitId) {
        return new Response(JSON.stringify({ success: false, error: "Token de mesa inválido" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: capOrder } = await supabase
        .from("orders")
        .select("id, table_id, unit_id")
        .eq("id", orderId)
        .maybeSingle();

      if (!capOrder || capOrder.table_id !== capTable.id || capOrder.unit_id !== unitId) {
        return new Response(JSON.stringify({ success: false, error: "Pedido não pertence à mesa" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Rate limit per table (persistent, database backed)
      const { data: allowed } = await supabase.rpc("hit_rate_limit", {
        _bucket: "notify",
        _key: capTable.id,
        _limit: 15,
        _window_seconds: 600,
      });
      if (allowed === false) {
        return new Response(JSON.stringify({ success: false, error: "Muitas solicitações" }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ---- Partial payment: every value comes from the database ----
      if (status === "partial_payment") {
        const paymentId = String(rawBody?.paymentId ?? "");
        if (!UUID_RE.test(paymentId)) {
          return new Response(JSON.stringify({ success: false, error: "paymentId obrigatório" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Atomically claims the receipt: the payment must exist, belong to the
        // table behind the token, not be rejected/cancelled, and never have
        // been notified before. Amount, phone, name and balance come from the DB.
        const { data: claimed, error: claimError } = await supabase.rpc(
          "claim_bill_payment_notification",
          { _payment_id: paymentId, _table_token: tableToken },
        );

        if (claimError) {
          const msg = claimError.message || "";
          const map: Record<string, [string, number]> = {
            INVALID_TABLE_TOKEN: ["Token de mesa inválido", 401],
            PAYMENT_NOT_FOUND: ["Pagamento não encontrado", 404],
            PAYMENT_TABLE_MISMATCH: ["Pagamento não pertence a esta mesa", 403],
            PAYMENT_NOT_ELIGIBLE: ["Pagamento não elegível para comprovante", 403],
            ALREADY_NOTIFIED: ["Comprovante já enviado", 409],
          };
          for (const key of Object.keys(map)) {
            if (msg.includes(key)) {
              return new Response(JSON.stringify({ success: false, error: map[key][0] }), {
                status: map[key][1],
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              });
            }
          }
          return new Response(JSON.stringify({ success: false, error: "Falha ao validar pagamento" }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const c = claimed as Record<string, unknown>;
        if (String(c.unit_id) !== unitId) {
          return new Response(JSON.stringify({ success: false, error: "Unidade inválida" }), {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        billData = {
          totalAmount: Number(c.total_amount),
          paidAmount: Number(c.amount),
          totalPaid: Number(c.total_paid),
          remainingBalance: Number(c.remaining_balance),
          customerName: String(c.customer_name),
          customerPhone: String(c.customer_phone),
          splitType: String(c.split_type),
          paymentsCount: Number(c.payments_count),
        };
      } else {
        // Server-side recomputation: never trust client billData
        const requestedPhone = String(
          (billData as { customerPhone?: string } | undefined)?.customerPhone ?? "",
        ).replace(/\D/g, "");

        const { data: tableOrders } = await supabase
          .from("orders")
          .select(
            "id, order_number, created_at, total_price, customer_name, customer_phone, status, order_items(product_name, quantity, unit_price, total_price)",
          )
          .eq("table_id", capTable.id)
          .in("status", ["pending", "preparing", "ready", "delivered"])
          .order("created_at", { ascending: true });

        const openOrders = tableOrders ?? [];

        // The recipient must already be known to this table (no arbitrary numbers)
        const knownPhones = new Set(
          openOrders
            .map((o: { customer_phone: string | null }) => (o.customer_phone ?? "").replace(/\D/g, ""))
            .filter(Boolean),
        );
        const { data: tablePayments } = await supabase
          .from("bill_payments")
          .select("customer_phone")
          .eq("table_id", capTable.id);
        for (const p of tablePayments ?? []) {
          const ph = (p.customer_phone ?? "").replace(/\D/g, "");
          if (ph) knownPhones.add(ph);
        }

        if (!requestedPhone || !knownPhones.has(requestedPhone)) {
          return new Response(
            JSON.stringify({ success: false, error: "Telefone não autorizado para esta mesa" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        const serverTotal = openOrders.reduce(
          (s: number, o: { total_price: number }) => s + Number(o.total_price),
          0,
        );
        const serverName =
          openOrders.find((o: { customer_name: string | null }) => o.customer_name)?.customer_name ||
          "Cliente";

        if (status === "bill_close") {
          billData = {
            orders: openOrders.map((o: {
              order_number: number;
              created_at: string;
              total_price: number;
              order_items: Array<{ product_name: string; quantity: number; unit_price: number; total_price: number }>;
            }) => ({
              orderNumber: o.order_number,
              createdAt: o.created_at,
              total: Number(o.total_price),
              items: (o.order_items ?? []).map((i) => ({
                name: i.product_name,
                quantity: i.quantity,
                unitPrice: Number(i.unit_price),
                totalPrice: Number(i.total_price),
              })),
            })),
            totalAmount: serverTotal,
            customerName: serverName,
            customerPhone: requestedPhone,
          };
        } else {
          billData = undefined;
        }
      }

    }



    // Get WhatsApp settings for the unit
    const { data: settings, error: settingsError } = await supabase
      .from("whatsapp_settings")
      .select("api_url, api_token, instance_name")
      .eq("unit_id", unitId)
      .maybeSingle();

    if (settingsError || !settings?.api_url || !settings?.api_token || !settings?.instance_name) {
      console.log("WhatsApp not configured for unit:", unitId);
      return new Response(
        JSON.stringify({
          success: false,
          error: "WhatsApp não configurado para esta unidade",
          skipped: true,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Get unit settings (pix_key) and unit info
    const [unitSettingsResult, unitInfoResult] = await Promise.all([
      supabase
        .from("unit_settings")
        .select("pix_key, pix_merchant_name, pix_merchant_city")
        .eq("unit_id", unitId)
        .maybeSingle(),
      supabase
        .from("units")
        .select("name, address")
        .eq("id", unitId)
        .maybeSingle(),
    ]);

    const unitSettings = unitSettingsResult.data as UnitSettings | null;
    const unitInfo = unitInfoResult.data as Unit | null;

    // Get order details with table info
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select(`
        id,
        order_number,
        customer_name,
        customer_phone,
        channel,
        total_price,
        table_id,
        unit_id,
        tables(number),
        delivery_orders(address)
      `)
      .eq("id", orderId)
      .single();

    if (orderError || !order) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Pedido não encontrado",
        }),
        {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Verify order belongs to the specified unit (prevents cross-unit attacks)
    if (order.unit_id !== unitId) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Pedido não pertence a esta unidade",
        }),
        {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Check if we have customer phone
    if (!order.customer_phone) {
      console.log("Order has no customer phone:", orderId);
      return new Response(
        JSON.stringify({
          success: false,
          error: "Pedido sem telefone do cliente",
          skipped: true,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Build notification message based on status
    const customerName = order.customer_name || "Cliente";
    const deliveryAddress = Array.isArray(order.delivery_orders) && order.delivery_orders.length > 0
      ? order.delivery_orders[0].address
      : null;
    const tableNumber = Array.isArray(order.tables) && order.tables.length > 0 
      ? order.tables[0].number 
      : null;
    
    // Generate tracking URL using FRONTEND_URL or fallback
    const frontendUrl = Deno.env.get("FRONTEND_URL") || "https://restauranteos.lovable.app";
    const trackingUrl = `${frontendUrl}/track/${order.tracking_token || order.id}`;
    
    // Generate Pix code if available
    let pixCode: string | null = null;
    if (unitSettings?.pix_key && order.total_price > 0) {
      try {
        console.log("PIX DEBUG - Chave original:", unitSettings.pix_key);
        console.log("PIX DEBUG - Tipo detectado:", detectPixKeyType(unitSettings.pix_key));
        console.log("PIX DEBUG - Chave formatada:", formatPixKey(unitSettings.pix_key));
        
        pixCode = generatePixCode(
          unitSettings.pix_key,
          unitSettings.pix_merchant_name || unitInfo?.name || "RESTAURANTE",
          unitSettings.pix_merchant_city || "BRASIL",
          order.total_price,
          `PED${order.order_number}`
        );
        
        console.log("PIX DEBUG - Código gerado:", pixCode);

        // Register in pix_transactions for reconciliation
        try {
          await supabase.from("pix_transactions").insert({
            unit_id: unitId,
            order_id: order.id,
            transaction_id: `PED${order.order_number}`,
            pix_code: pixCode,
            amount: order.total_price,
            status: "pending",
            customer_phone: order.customer_phone,
            customer_name: order.customer_name,
            expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          });
          console.log(`[PIX] Registered transaction PED${order.order_number}`);
        } catch (pixErr) {
          console.error("[PIX] Error registering pix transaction:", pixErr);
        }
      } catch (e) {
        console.error("Error generating Pix code:", e);
      }
    }
    
    // Format currency
    const formattedTotal = new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(order.total_price);
    
    let message = "";

    switch (status) {
      case "bill_close":
        // Consolidated bill closing message
        if (isBillData(billData)) {
          const { orders: billOrders, totalAmount, customerName: billCustomerName, customerPhone: billPhone } = billData;
          
          // Override phone with billData phone
          order.customer_phone = billPhone;
          
          // Format currency for total
          const formattedBillTotal = new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
          }).format(totalAmount);
          
          // Generate Pix code for total amount
          let billPixCode: string | null = null;
          if (unitSettings?.pix_key && totalAmount > 0) {
            try {
              billPixCode = generatePixCode(
                unitSettings.pix_key,
                unitSettings.pix_merchant_name || unitInfo?.name || "RESTAURANTE",
                unitSettings.pix_merchant_city || "BRASIL",
                totalAmount,
                `CONTA${tableNumber || ""}`
              );
            } catch (e) {
              console.error("Error generating bill Pix code:", e);
            }
          }
          
          message = `🧾 *Conta Fechada - Mesa ${tableNumber || ""}*\n\n` +
            `Olá ${billCustomerName}! Aqui está o resumo da sua conta:\n\n`;
          
          // Add each order
          for (const billOrder of billOrders) {
            const orderTime = new Date(billOrder.createdAt).toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
            });
            const orderSubtotal = new Intl.NumberFormat("pt-BR", {
              style: "currency",
              currency: "BRL",
            }).format(billOrder.total);
            
            message += `📋 *Pedido #${billOrder.orderNumber}* (${orderTime})\n`;
            for (const item of billOrder.items) {
              const itemTotal = new Intl.NumberFormat("pt-BR", {
                style: "currency",
                currency: "BRL",
              }).format(item.totalPrice);
              message += `• ${item.quantity}x ${item.name} - ${itemTotal}\n`;
            }
            message += `Subtotal: ${orderSubtotal}\n\n`;
          }
          
          message += `━━━━━━━━━━━━━━━━\n` +
            `💰 *TOTAL: ${formattedBillTotal}*\n` +
            `━━━━━━━━━━━━━━━━\n`;
          
          if (billPixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${billPixCode}\`\`\`\n`;
          }
          
          message += `\nAgradecemos a preferência! 💚`;
        } else {
          message = `🧾 *Conta Fechada*\n\nObrigado pela preferência!`;
        }
        break;

      case "partial_payment":
        // Partial payment message
        if (isPartialPaymentData(billData)) {
          const { 
            paidAmount, 
            totalPaid, 
            remainingBalance, 
            customerName: payerName, 
            customerPhone: payerPhone,
            splitType,
            totalAmount: partialTotalAmount,
            paymentsCount
          } = billData;
          
          // Override phone with payer phone
          order.customer_phone = payerPhone;
          
          // Format currency values
          const formattedPaid = new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
          }).format(paidAmount);
          
          const formattedTotalPaid = new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
          }).format(totalPaid);
          
          const formattedRemaining = new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
          }).format(remainingBalance);
          
          const formattedTotalBill = new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
          }).format(partialTotalAmount);
          
          // Generate Pix code for the paid amount
          let partialPixCode: string | null = null;
          if (unitSettings?.pix_key && paidAmount > 0) {
            try {
              partialPixCode = generatePixCode(
                unitSettings.pix_key,
                unitSettings.pix_merchant_name || unitInfo?.name || "RESTAURANTE",
                unitSettings.pix_merchant_city || "BRASIL",
                paidAmount,
                `PGTO${paymentsCount}`
              );
            } catch (e) {
              console.error("Error generating partial payment Pix code:", e);
            }
          }
          
          // Get split type label
          const splitLabel = splitType === "equal" ? "Divisão por pessoas" 
            : splitType === "by_order" ? "Divisão por pedido" 
            : "Valor personalizado";
          
          if (remainingBalance <= 0.01) {
            // Bill fully paid
            message = `🎉 *Conta Totalmente Paga!*\n\n` +
              `Olá ${payerName}! Você completou o pagamento da Mesa ${tableNumber || ""}.\n\n` +
              `💰 *Seu pagamento: ${formattedPaid}*\n` +
              `📋 ${splitLabel}\n\n` +
              `━━━━━━━━━━━━━━━━\n` +
              `✅ *Total pago: ${formattedTotalPaid}*\n` +
              `📊 Conta: ${formattedTotalBill}\n` +
              `━━━━━━━━━━━━━━━━\n`;
            
            if (partialPixCode) {
              message += `\n📱 *Código Pix (comprovante):*\n\`\`\`${partialPixCode}\`\`\`\n`;
            }
            
            message += `\n🙏 Obrigado pela preferência! Volte sempre! 💚`;
          } else {
            // Partial payment - still has remaining balance
            message = `💳 *Pagamento Parcial - Mesa ${tableNumber || ""}*\n\n` +
              `Olá ${payerName}! Seu pagamento foi registrado.\n\n` +
              `💰 *Valor pago: ${formattedPaid}*\n` +
              `📋 ${splitLabel}\n\n` +
              `━━━━━━━━━━━━━━━━\n` +
              `📊 *Status da Conta:*\n` +
              `• Total: ${formattedTotalBill}\n` +
              `• Pago: ${formattedTotalPaid}\n` +
              `• Restante: ${formattedRemaining}\n` +
              `━━━━━━━━━━━━━━━━\n`;
            
            if (partialPixCode) {
              message += `\n📱 *Pague via Pix:*\n` +
                `Copie o código abaixo:\n\n` +
                `\`\`\`${partialPixCode}\`\`\`\n`;
            }
            
            message += `\nObrigado! 💚`;
          }
        } else {
          message = `💳 *Pagamento Registrado*\n\nObrigado!`;
        }
        break;

      case "confirmed":
        // Generate Stripe payment link
        let stripeUrl: string | null = null;
        try {
          const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
          if (stripeKey) {
            const paymentResponse = await fetch(`${supabaseUrl}/functions/v1/create-order-payment`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${supabaseAnon}`,
              },
              body: JSON.stringify({ orderId: order.id, unitId }),
            });
            if (paymentResponse.ok) {
              const paymentData = await paymentResponse.json();
              stripeUrl = paymentData.url;
              console.log("Stripe payment link generated:", stripeUrl);
            }
          }
        } catch (e) {
          console.error("Error generating Stripe link:", e);
        }

        // Order confirmation message with Pix + Stripe payment options
        if (order.channel === "table" && tableNumber) {
          message = `✅ *Pedido Confirmado!*\n\n` +
            `Olá ${customerName}! Seu pedido *#${order.order_number}* na *Mesa ${tableNumber}* foi recebido!\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }

          if (stripeUrl) {
            message += `\n💳 *Pagar online (cartão):*\n${stripeUrl}\n`;
          }
          
          message += `\n📍 *Acompanhe:* ${trackingUrl}\n`;
          message += `\n⏱️ Tempo estimado: 15-20 min\n\n` +
            `Agradecemos a preferência! 💚`;
        } else if (order.channel === "delivery") {
          message = `✅ *Pedido Confirmado!*\n\n` +
            `Olá ${customerName}! Seu pedido *#${order.order_number}* foi recebido!\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n` +
            `📍 *Endereço:* ${deliveryAddress || "Conforme informado"}\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }

          if (stripeUrl) {
            message += `\n💳 *Pagar online (cartão):*\n${stripeUrl}\n`;
          }

          message += `\n📍 *Acompanhe:* ${trackingUrl}\n`;
          message += `\n⏱️ Tempo estimado: 30-45 min\n\n` +
            `Agradecemos a preferência! 💚`;
        } else {
          message = `✅ *Pedido Confirmado!*\n\n` +
            `Olá ${customerName}! Seu pedido *#${order.order_number}* foi recebido!\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }

          if (stripeUrl) {
            message += `\n💳 *Pagar online (cartão):*\n${stripeUrl}\n`;
          }

          message += `\n📍 *Acompanhe:* ${trackingUrl}\n`;
          message += `\n⏱️ Tempo estimado: 15-20 min\n\n` +
            `Agradecemos a preferência! 💚`;
        }
        break;

      case "ready":
        if (order.channel === "table" && tableNumber) {
          // Mensagem especial para pedidos de mesa
          message = `🎉 *Olá ${customerName}!*\n\n` +
            `Seu pedido *#${order.order_number}* na *Mesa ${tableNumber}* está *PRONTO*! ✅\n\n` +
            `🍽️ Já estamos levando até você!\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }
          
          message += `\nAgradecemos a preferência! 💚`;
        } else if (order.channel === "delivery") {
          message = `🎉 *Olá ${customerName}!*\n\n` +
            `Seu pedido *#${order.order_number}* está *PRONTO* e já está saindo para entrega! 🛵\n\n` +
            `📍 *Endereço:* ${deliveryAddress || "Conforme informado"}\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }
          
          message += `\nEm breve chegará até você!\n` +
            `Agradecemos a preferência! 💚`;
        } else if (order.channel === "counter") {
          message = `🎉 *Olá ${customerName}!*\n\n` +
            `Seu pedido *#${order.order_number}* está *PRONTO*! ✅\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }
          
          message += `\nVocê já pode retirar no balcão.\n` +
            `Agradecemos a preferência! 💚`;
        } else {
          message = `🎉 *Olá ${customerName}!*\n\n` +
            `Seu pedido *#${order.order_number}* está *PRONTO*! ✅\n\n` +
            `💰 *Valor Total: ${formattedTotal}*\n`;
          
          if (pixCode) {
            message += `\n📱 *Pague via Pix:*\n` +
              `Copie o código abaixo e cole no seu app de banco:\n\n` +
              `\`\`\`${pixCode}\`\`\`\n`;
          }
          
          message += `\nAgradecemos a preferência! 💚`;
        }
        break;

      case "delivering":
        message = `🛵 *Olá ${customerName}!*\n\n` +
          `Seu pedido *#${order.order_number}* saiu para entrega!\n\n` +
          `📍 Endereço: ${deliveryAddress || "Conforme informado"}\n\n` +
          `Fique atento, nosso entregador está a caminho! 🏃`;
        break;

      case "delivered":
        message = `✅ *Pedido Entregue!*\n\n` +
          `Olá ${customerName}, seu pedido *#${order.order_number}* foi entregue com sucesso!\n\n` +
          `💚 Obrigado pela preferência!\n` +
          `Esperamos que aproveite! 😋`;
        break;

      case "cancelled":
        message = `❌ *Pedido Cancelado*\n\n` +
          `Olá ${customerName}, informamos que seu pedido *#${order.order_number}* foi cancelado.\n\n` +
          `Se você não solicitou o cancelamento ou tem alguma dúvida, por favor entre em contato conosco.\n\n` +
          `Pedimos desculpas pelo inconveniente. 🙏`;
        break;
    }

    // Format phone number for WhatsApp (apenas dígitos, sem sufixo @s.whatsapp.net)
    let phone = order.customer_phone.replace(/\D/g, "");
    if (!phone.startsWith("55")) {
      phone = "55" + phone;
    }

    // Send message via Evolution API
    const cleanApiUrl = settings.api_url.replace(/\/+$/, "");
    const sendEndpoint = `${cleanApiUrl}/message/sendText/${settings.instance_name}`;

    console.log("Sending notification to:", phone);
    console.log("Endpoint:", sendEndpoint);

    const response = await fetch(sendEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: settings.api_token,
      },
      body: JSON.stringify({
        number: phone,
        text: message,
      }),
    });

    const responseText = await response.text();
    console.log("Evolution API response:", response.status, responseText);

    if (!response.ok) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Falha ao enviar mensagem",
          details: responseText,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Notificação enviada com sucesso",
        phone: phone,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error: unknown) {
    console.error("Notification error:", error);

    const errorMessage = error instanceof Error ? error.message : "Erro ao enviar notificação";

    return new Response(
      JSON.stringify({
        success: false,
        error: errorMessage,
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
