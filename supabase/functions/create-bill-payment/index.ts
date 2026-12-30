import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const body = await req.json().catch(() => null);
    const tableToken = body?.tableToken;
    if (!tableToken || typeof tableToken !== "string" || tableToken.length < 16 || tableToken.length > 128) {
      return json({ error: "Token de mesa inválido" }, 401);
    }

    const idempotencyKey = body?.idempotency_key ? String(body.idempotency_key).substring(0, 100) : null;

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Amount, balance, locking and validation all happen inside one transactional
    // PostgreSQL function. The browser can never mark a payment as confirmed.
    const { data, error } = await admin.rpc("create_bill_payment_secure", {
      _table_token: tableToken,
      _amount: Number(body?.amount),
      _customer_name: body?.customer_name ?? "Cliente",
      _customer_phone: String(body?.customer_phone ?? ""),
      _payment_method: String(body?.payment_method ?? "pix"),
      _split_type: String(body?.split_type ?? "equal"),
      _split_details: body?.split_details ?? {},
      _idempotency_key: idempotencyKey,
    });

    if (error) {
      const msg = error.message || "";
      const map: Record<string, [string, number]> = {
        INVALID_TABLE_TOKEN: ["Token de mesa inválido", 401],
        RATE_LIMITED: ["Muitos pagamentos recentes. Aguarde.", 429],
        INVALID_AMOUNT: ["Valor inválido", 400],
        INVALID_PHONE: ["Telefone inválido (informe DDD + número ou deixe em branco)", 400],
        NO_OPEN_BILL: ["Não há conta aberta para esta mesa", 400],
        AMOUNT_EXCEEDS_BALANCE: ["Valor excede o saldo restante da conta", 400],
        UNIT_PIX_NOT_CONFIGURED: ["Pix direto não configurado nesta unidade. Pague no caixa ou balcão.", 400],
        ORDER_ALREADY_PAID: ["Um ou mais pedidos selecionados já possuem pagamento registrado.", 409],
        INVALID_SELECTED_ORDERS: ["Pedidos selecionados inválidos para esta conta.", 400],
        AMOUNT_MISMATCH: ["Valor não corresponde aos pedidos selecionados.", 400],
      };
      for (const key of Object.keys(map)) {
        if (msg.includes(key)) return json({ error: map[key][0] }, map[key][1]);
      }
      console.error("[CREATE-BILL-PAYMENT] failed");
      return json({ error: "Não foi possível registrar o pagamento" }, 500);
    }

    const result = data as Record<string, unknown>;
    return json({
      payment: {
        id: result.payment_id,
        amount: result.amount,
        status: result.status,
        remaining: result.remaining ?? null,
        duplicate: result.duplicate === true,
      },
    });
  } catch (_e) {
    return json({ error: "Erro ao processar pagamento" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
