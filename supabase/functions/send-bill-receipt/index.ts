import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { hydrateManagedCredentials } from "../_shared/evolution-target.ts";
import { buildReceiptMessage } from "../_shared/receipt-message.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Método não permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  let paymentId = "";
  try {
    const body = await req.json();
    paymentId = String(body?.paymentId ?? "");
  } catch {
    return json({ success: false, error: "Corpo inválido" }, 400);
  }
  if (!UUID_RE.test(paymentId)) return json({ success: false, error: "paymentId inválido" }, 400);

  // ---- Identity: only authenticated staff of the payment's unit ----
  const authHeader = req.headers.get("Authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  const isProjectKey =
    !!bearer &&
    (bearer === anonKey ||
      bearer === serviceKey ||
      bearer.startsWith("sb_publishable_") ||
      bearer.startsWith("sb_secret_"));

  if (!bearer || isProjectKey) return json({ success: false, error: "Não autenticado" }, 401);

  const { data: userData, error: userError } = await supabase.auth.getUser(bearer);
  if (userError || !userData?.user?.id) return json({ success: false, error: "Token inválido" }, 401);

  const { data: payment } = await supabase
    .from("bill_payments")
    .select("id, unit_id, table_id, status")
    .eq("id", paymentId)
    .maybeSingle();

  if (!payment) return json({ success: false, error: "Pagamento não encontrado" }, 404);

  const { data: hasAccess } = await supabase.rpc("has_unit_access", {
    _user_id: userData.user.id,
    _unit_id: payment.unit_id,
  });
  if (!hasAccess) return json({ success: false, error: "Sem acesso a esta unidade" }, 403);

  // ---- Atomic claim: only a CONFIRMED payment, one delivery at a time ----
  const { data: claimed, error: claimError } = await supabase.rpc("claim_bill_payment_receipt", {
    _payment_id: paymentId,
    _table_token: null,
  });

  if (claimError) {
    const msg = claimError.message || "";
    const map: Record<string, [string, number]> = {
      PAYMENT_NOT_FOUND: ["Pagamento não encontrado", 404],
      PAYMENT_NOT_CONFIRMED: ["Pagamento ainda não confirmado", 409],
      ALREADY_SENT: ["Comprovante já enviado", 409],
      RECEIPT_IN_PROGRESS: ["Envio em andamento", 409],
    };
    for (const key of Object.keys(map)) {
      if (msg.includes(key)) return json({ success: false, error: map[key][0] }, map[key][1]);
    }
    console.error("[BILL-RECEIPT] claim failed");
    return json({ success: false, error: "Falha ao preparar comprovante" }, 500);
  }

  const c = claimed as Record<string, unknown>;
  const outboxId = String(c.outbox_id);
  const lease = String(c.lease);

  const fail = async (reason: string, status = 502) => {
    await supabase.rpc("complete_bill_payment_receipt", {
      _outbox_id: outboxId,
      _lease: lease,
      _success: false,
      _error: reason,
    });
    return json({ success: false, error: reason, retryable: true }, status);
  };

  // ---- WhatsApp configuration ----
  const { data: settings } = await supabase
    .from("whatsapp_settings")
    .select("api_url, api_token, instance_name, bot_enabled, unit_id, provisioning_mode")
    .eq("unit_id", payment.unit_id)
    .maybeSingle();
    await hydrateManagedCredentials(supabase, settings);

  if (!settings?.api_url || !settings?.api_token || !settings?.instance_name) {
    return await fail("WhatsApp não configurado", 409);
  }
  if (!settings.bot_enabled) return await fail("WhatsApp desligado nesta unidade", 409);

  const rawPhone = String(c.customer_phone ?? "").replace(/\D/g, "");
  if (rawPhone.length < 10) return await fail("Telefone inválido", 409);
  const phone = rawPhone.startsWith("55") ? rawPhone : `55${rawPhone}`;

  let tableNumber: number | null = null;
  if (payment.table_id) {
    const { data: table } = await supabase
      .from("tables")
      .select("number")
      .eq("id", payment.table_id)
      .maybeSingle();
    tableNumber = table?.number ?? null;
  }

  const message = buildReceiptMessage({
    amount: Number(c.amount),
    customerName: String(c.customer_name ?? "Cliente"),
    totalAmount: Number(c.total_amount),
    totalPaid: Number(c.total_paid),
    totalAwaiting: Number(c.total_awaiting ?? 0),
    remainingBalance: Number(c.remaining_balance),
    paymentsCount: Number(c.payments_count),
    splitType: String(c.split_type ?? "custom"),
    tableNumber,
    paymentId,
  });

  const endpoint = `${settings.api_url.replace(/\/+$/, "")}/message/sendText/${settings.instance_name}`;

  let ok = false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: settings.api_token },
      body: JSON.stringify({ number: phone, text: message }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const bodyText = (await res.text()).slice(0, 400);
    ok = res.ok;
    if (!ok) {
      console.error("[BILL-RECEIPT] provider error", res.status, bodyText);
      // Evolution answers 400/500 when the number is not a valid WhatsApp account
      const detail = /not.*(exist|found)|invalid.*number|jid/i.test(bodyText)
        ? "número não possui WhatsApp válido"
        : bodyText.replace(/\s+/g, " ").slice(0, 180);
      return await fail(`Provedor respondeu ${res.status}: ${detail}`);
    }
  } catch (_e) {
    return await fail("Falha de rede ao contactar o provedor");
  }

  // sent_at is only written AFTER the provider confirmed success
  const { data: completed } = await supabase.rpc("complete_bill_payment_receipt", {
    _outbox_id: outboxId,
    _lease: lease,
    _success: true,
    _error: null,
  });

  return json({ success: true, sent: completed === true });
});
