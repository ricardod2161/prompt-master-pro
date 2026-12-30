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

    const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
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
      .select("tier, status, cancel_at_period_end, asaas_cancel_confirmed_at, asaas_subscription_id, current_period_end")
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
      // P0-5: só considerar já cancelada quando o cancelamento remoto no Asaas foi efetivamente confirmado
      if (plan.cancel_at_period_end && plan.asaas_cancel_confirmed_at) {
        return json({
          canceled: true,
          cancelAtPeriodEnd: true,
          accessUntil: plan.current_period_end,
          message: "Sua assinatura já está com cancelamento confirmado no provedor. Seu acesso continua ativo até o fim do período atual.",
        });
      }

      const lockId = crypto.randomUUID();
      const { data: lockData, error: lockErr } = await admin.rpc("asaas_claim_checkout_lock", {
        _user_id: userId,
        _lock_id: lockId,
        _ttl_seconds: 45,
      });
      if (lockErr) return json({ error: "Erro ao iniciar cancelamento com segurança." }, 500);
      if ((lockData as { result?: string } | null)?.result === "busy") {
        return json({ error: "Já existe uma operação de assinatura em andamento. Aguarde alguns segundos.", code: "SUBSCRIPTION_BUSY" }, 409);
      }

      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15_000);
        let delRes: Response;
        try {
          delRes = await fetch(`${baseUrl}/subscriptions/${plan.asaas_subscription_id}`, {
            method: "DELETE",
            headers,
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        const delBody = await delRes.json().catch(() => ({}));
        // 404 no Asaas indica que a assinatura já foi removida anteriormente (idempotente)
        const confirmed = (delRes.ok && (delBody?.deleted === true || delRes.status === 200 || delRes.status === 204)) || delRes.status === 404;
        if (!confirmed) {
          console.error("[CUSTOMER-PORTAL] Asaas cancel failed:", delRes.status, delBody);
          return json({ error: "Não foi possível confirmar o cancelamento no Asaas. Tente novamente ou fale com o suporte." }, 502);
        }

        const isDelinquent = plan.status === "past_due" || plan.status === "incomplete";
        const periodStillValid =
          !isDelinquent &&
          Boolean(plan.current_period_end && new Date(plan.current_period_end).getTime() > Date.now());
        const nowIso = new Date().toISOString();

        const { error: updErr } = await admin.from("owner_plans").update({
          cancel_at_period_end: true,
          asaas_cancel_confirmed_at: nowIso,
          status: periodStillValid ? plan.status : "canceled",
          current_period_end: isDelinquent ? nowIso : plan.current_period_end,
          updated_at: nowIso,
        }).eq("user_id", userId);

        if (updErr) {
          console.error("[CUSTOMER-PORTAL] DB cancel persistence failed:", updErr);
          return json({ error: "Cancelamento confirmado no Asaas, mas falhou ao atualizar o banco local. Recarregue em instantes." }, 500);
        }

        return json({
          canceled: true,
          cancelAtPeriodEnd: true,
          accessUntil: isDelinquent ? nowIso : plan.current_period_end,
          message: periodStillValid
            ? "Renovação cancelada com sucesso. Seu acesso continua liberado até o fim do período atual."
            : "Assinatura cancelada com sucesso.",
        });
      } finally {
        try {
          await admin.rpc("asaas_release_checkout_lock", { _user_id: userId, _lock_id: lockId });
        } catch (relErr) {
          console.error("[CUSTOMER-PORTAL] lock release error:", relErr);
        }
      }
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

    return json({
      url: invoiceUrl,
      provider: "asaas",
      status: plan.status,
      tier: plan.tier,
      cancelAtPeriodEnd: plan.cancel_at_period_end,
      accessUntil: plan.current_period_end,
    });
  } catch (e) {
    console.error("[CUSTOMER-PORTAL] error:", e);
    return json({ error: e instanceof Error ? e.message : "Erro interno" }, 500);
  }
});
