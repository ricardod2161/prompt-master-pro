import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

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
    const tableToken = body?.tableToken;

    // The internal UUID is never accepted anymore: only the revocable public token.
    if (!tableToken || typeof tableToken !== "string" || tableToken.length < 16 || tableToken.length > 128) {
      return json({ error: "Token de mesa inválido" }, 401);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: table, error: tErr } = await admin
      .from("tables")
      .select("id, number, status, unit_id, unit:units(id, name, address, phone)")
      .eq("public_token", tableToken)
      .maybeSingle();

    if (tErr) return json({ error: "Erro ao carregar mesa" }, 500);
    if (!table) return json({ error: "Token de mesa inválido" }, 401);

    const tableId = table.id as string;

    if (action === "get_table") {
      // public_token is intentionally never echoed back
      return json({
        table: {
          id: table.id,
          number: table.number,
          status: table.status,
          unit_id: table.unit_id,
          unit: table.unit,
        },
      });
    }

    if (action === "get_bill") {
      console.log("[PTS] get_bill v1e");
      // A conta é SEMPRE a da ocupação atual (sessão aberta da mesa).
      const { data: session } = await admin
        .from("table_sessions")
        .select("id")
        .eq("table_id", tableId)
        .eq("status", "open")
        .maybeSingle();

      const unitId = table.unit_id;

      if (!session) {
        return json({ session_id: null, orders: [], payments: [] });
      }

      const { data: orders, error: oErr } = await admin
        .from("orders")
        .select(
          `id, order_number, status, total_price, created_at, table_id, unit_id, customer_name,
           order_items ( id, product_name, quantity, unit_price, total_price )`,
        )
        .eq("session_id", session.id)
        .in("status", ["pending", "preparing", "ready", "delivered"])
        .order("created_at", { ascending: true });
      if (oErr) return json({ error: "Erro ao carregar conta" }, 500);

      const { data: payments } = await admin
        .from("bill_payments")
        .select("id, amount, payment_method, split_type, split_details, created_at, customer_name, status")
        .eq("session_id", session.id)
        .neq("status", "cancelled")
        .neq("status", "rejected")
        .order("created_at", { ascending: true });

      // Sanitized DTOs — no phone numbers, no internal notes/admin identifiers
      return json({
        session_id: session.id,
        orders: (orders ?? []).map((o: Record<string, unknown>) => ({
          id: o.id,
          order_number: o.order_number,
          status: o.status,
          total_price: o.total_price,
          created_at: o.created_at,
          table_id: o.table_id,
          unit_id: o.unit_id,
          customer_name: maskName(o.customer_name as string | null),
          order_items: ((o.order_items ?? []) as Array<Record<string, unknown>>).map((i) => ({
            id: i.id,
            product_name: i.product_name,
            quantity: i.quantity,
            unit_price: i.unit_price,
            total_price: i.total_price,
          })),
        })),
        payments: (payments ?? []).map((p: Record<string, unknown>) => ({
          id: p.id,
          amount: p.amount,
          payment_method: p.payment_method,
          split_type: p.split_type,
          split_details: p.split_details,
          status: p.status,
          created_at: p.created_at,
          customer_name: maskName(p.customer_name as string | null),
          table_id: tableId,
          unit_id: unitId,
        })),
      });
    }

    if (action === "get_menu") {
      const [{ data: products }, { data: categories }, { data: settings }] = await Promise.all([
        admin
          .from("products")
          .select("id, name, description, price, image_url, category_id, is_variable_price, preparation_time, product_variations(id, name, price, available, sort_order)")
          .eq("unit_id", table.unit_id)
          .eq("available", true)
          .order("name"),
        admin
          .from("categories")
          .select("id, name, description, sort_order")
          .eq("unit_id", table.unit_id)
          .eq("active", true)
          .order("sort_order"),
        admin
          .from("unit_settings")
          .select("pix_key, pix_merchant_name, pix_merchant_city")
          .eq("unit_id", table.unit_id)
          .maybeSingle(),
      ]);

      return json({ products: products ?? [], categories: categories ?? [], settings: settings ?? null });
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
