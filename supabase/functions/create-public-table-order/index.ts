import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface IncomingItem {
  product_id?: unknown;
  variation_id?: unknown;
  half_variation_ids?: unknown;
  quantity?: unknown;
  notes?: unknown;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const body = await req.json().catch(() => null);
    const tableToken = body?.tableToken;

    if (!tableToken || typeof tableToken !== "string" || tableToken.length < 16 || tableToken.length > 128) {
      return json({ error: "Token de mesa inválido" }, 401);
    }

    const rawItems = body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) {
      return json({ error: "Itens inválidos" }, 400);
    }

    // Only IDs, quantities, variation and notes are accepted.
    // Prices, names, totals, unit_id and table_id sent by the browser are ignored.
    const items = [];
    for (const raw of rawItems as IncomingItem[]) {
      const productId = String(raw?.product_id ?? "");
      if (!UUID_RE.test(productId)) return json({ error: "Produto inválido" }, 400);

      const quantity = Number(raw?.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return json({ error: "Quantidade inválida" }, 400);
      }

      let variationId: string | null = null;
      if (raw?.variation_id) {
        variationId = String(raw.variation_id);
        if (!UUID_RE.test(variationId)) return json({ error: "Variação inválida" }, 400);
      }

      let halfVariationIds:string[] | null=null;
      if(raw?.half_variation_ids!=null){
        if(!Array.isArray(raw.half_variation_ids)||raw.half_variation_ids.length!==2||raw.half_variation_ids.some(x=>typeof x!=="string"||!UUID_RE.test(x))) return json({error:"Selecione dois sabores válidos"},400);
        halfVariationIds=raw.half_variation_ids;
      }
      const notes = raw?.notes ? String(raw.notes).substring(0, 200) : null;
      items.push({ product_id: productId, variation_id: variationId, half_variation_ids:halfVariationIds, quantity, notes });
    }

    const paymentMethod = ["cash", "pix", "credit", "debit"].includes(String(body?.payment_method))
      ? String(body?.payment_method)
      : null;
    if (!paymentMethod) return json({ error: "Forma de pagamento inválida" }, 400);

    const changeFor = Number(body?.change_for);
    const customerName = body?.customer_name ? String(body.customer_name).substring(0, 100) : null;
    const customerPhone = body?.customer_phone ? String(body.customer_phone).substring(0, 25) : null;

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data, error } = await admin.rpc("create_public_table_order", {
      _table_token: tableToken,
      _items: items,
      _customer_name: customerName,
      _customer_phone: customerPhone,
      _payment_method: paymentMethod,
      _change_for: Number.isFinite(changeFor) && changeFor > 0 ? changeFor : null,
    });

    if (error) {
      const msg = error.message || "";
      const map: Record<string, [string, number]> = {
        INVALID_TABLE_TOKEN: ["Token de mesa inválido", 401],
        RATE_LIMITED: ["Muitos pedidos recentes. Aguarde alguns minutos.", 429],
        PRODUCT_UNAVAILABLE: ["Produto indisponível para esta mesa", 400],
        VARIATION_UNAVAILABLE: ["Opção do produto indisponível", 400],
        VARIABLE_PRICE_NOT_ALLOWED: ["Produto de preço variável só pode ser pedido com o atendente", 400],
        INVALID_QUANTITY: ["Quantidade inválida", 400],
        INVALID_PHONE: ["Telefone inválido", 400],
        VARIATION_REQUIRED: ["Escolha o tamanho do produto",400],
        SELECT_HALF_FLAVORS: ["Escolha dois sabores e o tamanho",400],
        INVALID_HALF: ["Combinação indisponível",400],
        INVALID_CHANGE: ["Valor insuficiente para troco",400],
        INVALID_ITEMS: ["Itens inválidos", 400],
        INVALID_TOTAL: ["Total inválido", 400],
      };
      for (const key of Object.keys(map)) {
        if (msg.includes(key)) return json({ error: map[key][0] }, map[key][1]);
      }
      console.error("[CREATE-PUBLIC-TABLE-ORDER] failed");
      return json({ error: "Não foi possível criar o pedido" }, 500);
    }

    // Sanitized DTO
    const result = data as Record<string, unknown>;
    return json({
      order: {
        id: result.order_id,
        order_number: result.order_number,
        total_price: result.total_price,
        tracking_token: result.tracking_token,
      },
    });
  } catch (_e) {
    return json({ error: "Erro ao processar pedido" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
