import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TOKEN_RE = /^[a-f0-9]{16,128}$/i;

function maskFirstName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const first = fullName.trim().split(/\s+/)[0];
  return first ? first.slice(0, 24) : null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const body = await req.json().catch(() => null);
    const token = body?.token;
    if (!token || typeof token !== "string" || !TOKEN_RE.test(token)) {
      return json({ error: "Token de acompanhamento inválido" }, 400);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: order, error } = await admin
      .from("orders")
      .select(
        `id, order_number, status, total_price, customer_name, channel, created_at, unit_id,
         order_items ( id, product_name, quantity, unit_price, total_price ),
         tables ( number )`,
      )
      .eq("tracking_token", token)
      .maybeSingle();

    if (error) return json({ error: "Erro ao consultar pedido" }, 500);
    if (!order) return json({ order: null }, 200);

    const [{ data: unitSettings }, { data: unitInfo }, { data: pix }] = await Promise.all([
      admin.from("unit_settings").select("currency").eq("unit_id", order.unit_id).maybeSingle(),
      admin.from("units").select("name").eq("id", order.unit_id).maybeSingle(),
      admin.from("pix_transactions").select("pix_code, amount, status, expires_at")
        .eq("order_id", order.id).eq("unit_id", order.unit_id).order("generated_at", { ascending: false }).limit(1).maybeSingle(),
    ]);

    return json({
      order: {
        order_number: order.order_number,
        status: order.status,
        total_price: order.total_price,
        customer_name: maskFirstName(order.customer_name),
        channel: order.channel,
        created_at: order.created_at,
        items: (order.order_items || []).map((i: any) => ({
          product_name: i.product_name,
          quantity: i.quantity,
          unit_price: i.unit_price,
          total_price: i.total_price,
        })),
        table_number: (order as any).tables?.number ?? null,
      },
      unitSettings: { currency: unitSettings?.currency ?? "BRL" },
      unitInfo: unitInfo ? { name: unitInfo.name } : null,
      pix: pix ? { pix_code: pix.pix_code, amount: pix.amount, status: pix.status, expires_at: pix.expires_at } : null,
    });
  } catch (_e) {
    return json({ error: "Erro ao processar consulta" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
