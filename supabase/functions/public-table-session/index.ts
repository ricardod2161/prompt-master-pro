import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Simple in-memory rate limiter (per isolate): 60 requests / minute / IP.
const HITS = new Map<string, number[]>();
function rateLimited(ip: string, limit = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const list = (HITS.get(ip) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  HITS.set(ip, list);
  if (HITS.size > 5000) HITS.clear();
  return list.length > limit;
}

function maskName(name: string | null): string {
  if (!name) return "Cliente";
  const first = String(name).trim().split(/\s+/)[0];
  return first.substring(0, 20);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("cf-connecting-ip") ||
      "unknown";
    if (rateLimited(ip)) return json({ error: "Muitas requisições. Aguarde." }, 429);

    const body = await req.json().catch(() => null);
    const action = body?.action;
    const tableId = body?.tableId;
    if (!tableId || typeof tableId !== "string" || !UUID_RE.test(tableId)) {
      return json({ error: "tableId inválido" }, 400);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    if (action === "get_table") {
      const { data, error } = await admin
        .from("tables")
        .select("id, number, status, unit_id, unit:units(id, name, address, phone)")
        .eq("id", tableId)
        .maybeSingle();
      if (error) return json({ error: "Erro ao carregar mesa" }, 500);
      if (!data) return json({ table: null }, 404);
      return json({ table: data });
    }

    if (action === "get_bill") {
      // Only active orders of this table
      const { data: orders, error: oErr } = await admin
        .from("orders")
        .select(
          `id, order_number, status, total_price, created_at, table_id, unit_id, customer_name,
           order_items ( id, product_name, quantity, unit_price, total_price )`,
        )
        .eq("table_id", tableId)
        .in("status", ["pending", "preparing", "ready", "delivered"])
        .order("created_at", { ascending: true });
      if (oErr) return json({ error: "Erro ao carregar conta" }, 500);

      const unitId = orders?.[0]?.unit_id ?? null;

      const { data: payments } = await admin
        .from("bill_payments")
        .select("id, amount, payment_method, split_type, split_details, created_at, customer_name, status")
        .eq("table_id", tableId)
        .neq("status", "cancelled")
        .neq("status", "rejected")
        .order("created_at", { ascending: true });

      // Sanitized DTOs — no phone numbers, no internal notes/admin identifiers
      return json({
        orders: (orders ?? []).map((o: any) => ({
          id: o.id,
          order_number: o.order_number,
          status: o.status,
          total_price: o.total_price,
          created_at: o.created_at,
          table_id: o.table_id,
          unit_id: o.unit_id,
          customer_name: maskName(o.customer_name),
          order_items: (o.order_items ?? []).map((i: any) => ({
            id: i.id,
            product_name: i.product_name,
            quantity: i.quantity,
            unit_price: i.unit_price,
            total_price: i.total_price,
          })),
        })),
        payments: (payments ?? []).map((p: any) => ({
          id: p.id,
          amount: p.amount,
          payment_method: p.payment_method,
          split_type: p.split_type,
          split_details: p.split_details,
          status: p.status,
          created_at: p.created_at,
          customer_name: maskName(p.customer_name),
          table_id: tableId,
          unit_id: unitId,
        })),
      });

    }

    return json({ error: "action inválida" }, 400);
  } catch (_e) {
    return json({ error: "Erro ao processar requisição" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
