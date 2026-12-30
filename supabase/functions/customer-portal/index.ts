import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function getAsaasBaseUrl(): string {
  return (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase() === "production"
    ? "https://api.asaas.com/v3"
    : "https://api-sandbox.asaas.com/v3";
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Não autenticado" }, 401);
    const token = authHeader.slice(7);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: "Sessão inválida" }, 401);
    const userId = userData.user.id;

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "portal";

    const { data: override } = await admin
      .from("access_overrides")
      .select("id, tier")
      .eq("user_id", userId)
      .eq("is_active", true)
      .or("expires_at.is.null,expires_at.gt.now()")
      .limit(1)
      .maybeSingle();

    if (override) {
      return json({
        error: "Você possui acesso manual concedido pela equipe. Para alterações, fale com o suporte.",
        isManualOverride: true,
      }, 200);
    }

    const { data: plan } = await admin
      .from("owner_plans")
      .select("tier, status, asaas_subscription_id, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    const asaasKey = Deno.env.get("ASAAS_API_KEY");
    if (!plan?.asaas_subscription_id || !asaasKey) {
      return json({
        error: "Nenhuma assinatura Asaas vinculada. Para alterar ou cancelar seu plano, fale com o suporte.",
        code: "NO_ASAAS_SUBSCRIPTION",
      }, 400);
    }

    const baseUrl = getAsaasBaseUrl();
    const headers = { access_token: asaasKey, "Content-Type": "application/json" };

    if (action === "cancel") {
      const delRes = await fetch(`${baseUrl}/subscriptions/${plan.asaas_subscription_id}`, {
        method: "DELETE",
        headers,
      });
      if (!delRes.ok) {
        return json({ error: "Não foi possível cancelar a assinatura no Asaas." }, 502);
      }
      await admin.from("owner_plans").update({
        status: "canceled",
        updated_at: new Date().toISOString(),
      }).eq("user_id", userId);
      return json({ canceled: true, message: "Assinatura cancelada com sucesso. Seu acesso segue até o fim do período atual." });
    }

    const payRes = await fetch(`${baseUrl}/subscriptions/${plan.asaas_subscription_id}/payments?limit=1`, { headers });
    if (!payRes.ok) {
      return json({ error: "Não foi possível consultar sua fatura no Asaas no momento." }, 502);
    }
    const payData = await payRes.json();
    const invoiceUrl = payData?.data?.[0]?.invoiceUrl ?? null;
    if (!invoiceUrl) {
      return json({ error: "Nenhuma fatura disponível no momento. Fale com o suporte para alterar seu plano." }, 404);
    }

    return json({ url: invoiceUrl, provider: "asaas", status: plan.status, tier: plan.tier });
  } catch (e) {
    console.error("[CUSTOMER-PORTAL] error:", e);
    return json({ error: e instanceof Error ? e.message : "Erro interno" }, 500);
  }
});
