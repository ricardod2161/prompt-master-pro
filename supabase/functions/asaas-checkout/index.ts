import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const TIER_PRICES: Record<string, { name: string; value: number }> = {
  starter: { name: "RestaurantOS Starter", value: 99 },
  pro: { name: "RestaurantOS Pro", value: 199 },
};
const EXTRA_UNIT_PRICE = 79;
const TRIAL_DAYS = 30;

function getAsaasBaseUrl(): string {
  return (Deno.env.get("ASAAS_ENVIRONMENT") ?? "sandbox").toLowerCase() === "production"
    ? "https://api.asaas.com/v3"
    : "https://api-sandbox.asaas.com/v3";
}

function addDaysIsoDate(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Método não permitido" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  let admin: ReturnType<typeof createClient> | null = null;
  let lockUserId: string | null = null;
  const lockId = crypto.randomUUID();
  let lockClaimed = false;

  try {
    const asaasKey = Deno.env.get("ASAAS_API_KEY");
    if (!asaasKey) {
      return json({ error: "Asaas ainda não configurado no servidor (ASAAS_API_KEY)." }, 503);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Não autenticado" }, 401);
    const token = authHeader.slice(7);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user?.email) return json({ error: "Sessão inválida" }, 401);

    const user = userData.user;
    lockUserId = user.id;
    const body = await req.json().catch(() => ({}));
    const tier = typeof body?.tier === "string" ? body.tier.toLowerCase() : "";

    if (tier === "enterprise") {
      return json({
        error: "O plano Enterprise ainda não está disponível para contratação online. Fale com o suporte.",
        code: "ENTERPRISE_DISABLED",
      }, 403);
    }

    const tierInfo = TIER_PRICES[tier];
    if (!tierInfo) return json({ error: "Plano inválido (use starter ou pro)." }, 400);

    const { data: lockData, error: lockErr } = await admin.rpc("asaas_claim_checkout_lock", {
      _user_id: user.id,
      _lock_id: lockId,
      _ttl_seconds: 60,
    });
    if (lockErr) return json({ error: "Erro ao iniciar checkout com segurança." }, 500);
    if ((lockData as { result?: string } | null)?.result === "busy") {
      return json({
        error: "Já existe uma solicitação de assinatura em andamento. Aguarde alguns segundos.",
        code: "CHECKOUT_IN_PROGRESS",
      }, 409);
    }
    lockClaimed = true;

    const extraUnits = Math.max(0, Math.min(20, Number(body?.extraUnits ?? 0) || 0));
    const totalValue = tierInfo.value + extraUnits * EXTRA_UNIT_PRICE;
    let cpfCnpj = typeof body?.cpfCnpj === "string" ? body.cpfCnpj.replace(/\D/g, "") : "";
    const billingType = ["PIX", "CREDIT_CARD", "BOLETO", "UNDEFINED"].includes(String(body?.billingType || "").toUpperCase())
      ? String(body.billingType).toUpperCase()
      : "UNDEFINED";

    const baseUrl = getAsaasBaseUrl();
    const asaasHeaders = { access_token: asaasKey, "Content-Type": "application/json" };

    const { data: existingPlan, error: planReadErr } = await admin
      .from("owner_plans")
      .select("tier, status, asaas_customer_id, asaas_subscription_id, current_period_end")
      .eq("user_id", user.id)
      .maybeSingle();

    if (planReadErr) {
      console.error("[ASAAS-CHECKOUT] owner_plans read error:", planReadErr);
      return json({ error: "Erro ao verificar assinatura atual." }, 500);
    }

    if (existingPlan?.asaas_subscription_id && (existingPlan.status === "active" || existingPlan.status === "trialing")) {
      const notExpired = !existingPlan.current_period_end || new Date(existingPlan.current_period_end).getTime() > Date.now();
      if (notExpired) {
        if (existingPlan.status === "active") {
          return json({
            error: "Você já possui uma assinatura ativa. Use 'Gerenciar Assinatura' para consultar sua fatura.",
            hasActiveSubscription: true,
          }, 200);
        }
        let existingInvoiceUrl: string | null = null;
        const payRes = await fetch(`${baseUrl}/subscriptions/${existingPlan.asaas_subscription_id}/payments?limit=1`, {
          headers: asaasHeaders,
        });
        if (payRes.ok) {
          const payData = await payRes.json();
          existingInvoiceUrl = payData?.data?.[0]?.invoiceUrl ?? null;
        }
        if (existingInvoiceUrl) {
          return json({
            url: existingInvoiceUrl,
            subscriptionId: existingPlan.asaas_subscription_id,
            reused: true,
            trialDays: TRIAL_DAYS,
          }, 200);
        }
        return json({
          error: "Você já possui um período de teste ativo vinculado ao Asaas.",
          hasActiveSubscription: true,
        }, 200);
      }
    }

    if (cpfCnpj.length !== 11 && cpfCnpj.length !== 14) {
      const { data: unitRows } = await admin
        .from("user_units")
        .select("units(cnpj)")
        .eq("user_id", user.id)
        .limit(5);
      for (const row of (unitRows ?? []) as Array<{ units?: { cnpj?: string | null } | null }>) {
        const clean = (row?.units?.cnpj ?? "").replace(/\D/g, "");
        if (clean.length === 11 || clean.length === 14) {
          cpfCnpj = clean;
          break;
        }
      }
    }

    if (cpfCnpj.length !== 11 && cpfCnpj.length !== 14) {
      return json({
        error: "Informe seu CPF ou CNPJ válido para continuar com a assinatura.",
        code: "CPF_CNPJ_REQUIRED",
      }, 400);
    }

    let customerId = existingPlan?.asaas_customer_id ?? null;
    if (!customerId) {
      let searchRes: Response;
      try {
        searchRes = await fetch(
          `${baseUrl}/customers?email=${encodeURIComponent(user.email)}`,
          { headers: asaasHeaders },
        );
      } catch (netErr) {
        console.error("[ASAAS-CHECKOUT] Customer lookup network error:", netErr);
        return json({
          error: "Não foi possível consultar seu cadastro no Asaas. Tente novamente em instantes.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }
      if (!searchRes.ok) {
        console.error("[ASAAS-CHECKOUT] Customer lookup HTTP error:", searchRes.status);
        return json({
          error: "Não foi possível validar seu cadastro no Asaas. Tente novamente em instantes.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }
      const searchData = await searchRes.json().catch(() => null);
      if (!searchData || !Array.isArray(searchData.data)) {
        return json({
          error: "Resposta inválida ao consultar cliente no Asaas.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }
      customerId = searchData.data[0]?.id ?? null;
    }

    if (customerId) {
      const updCustRes = await fetch(`${baseUrl}/customers/${customerId}`, {
        method: "PUT",
        headers: asaasHeaders,
        body: JSON.stringify({ cpfCnpj }),
      });
      if (!updCustRes.ok) {
        const updErr = await updCustRes.json().catch(() => ({}));
        console.error("[ASAAS-CHECKOUT] Customer update failed:", updCustRes.status, updErr);
        return json({
          error: updErr?.errors?.[0]?.description || "Não foi possível atualizar CPF/CNPJ no Asaas.",
          code: "CUSTOMER_UPDATE_FAILED",
        }, 502);
      }

      // Item 5 & 6: Reconciliação persistente FAIL-CLOSED contra timeout/expiração do lock!
      // Se a consulta falhar ou retornar estado indefinido, aborta (503) e NUNCA cria assinatura duplicada.
      let reconRes: Response;
      try {
        reconRes = await fetch(
          `${baseUrl}/subscriptions?customer=${encodeURIComponent(customerId)}&status=ACTIVE&limit=10`,
          { headers: asaasHeaders },
        );
      } catch (netErr) {
        console.error("[ASAAS-CHECKOUT] Reconciliation network error:", netErr);
        return json({
          error: "Falha de comunicação ao verificar assinaturas existentes no Asaas. Tente novamente.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }

      if (!reconRes.ok) {
        console.error("[ASAAS-CHECKOUT] Reconciliation HTTP error:", reconRes.status);
        return json({
          error: "Não foi possível confirmar o estado da sua assinatura no Asaas. Tente novamente.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }

      const reconData = await reconRes.json().catch(() => null);
      if (!reconData || !Array.isArray(reconData.data)) {
        return json({
          error: "Estado indefinido retornado na reconciliação do Asaas.",
          code: "RECONCILIATION_FAILED",
        }, 503);
      }

      const activeSub = reconData.data.find(
        (s: any) =>
          s?.status === "ACTIVE" &&
          typeof s?.id === "string" &&
          s?.customer === customerId &&
          (!s?.externalReference || String(s.externalReference).startsWith(`${user.id}|`)),
      );
      if (activeSub) {
        const refParts = typeof activeSub.externalReference === "string" ? activeSub.externalReference.split("|") : [];
        const reconTier = refParts[1] && TIER_PRICES[refParts[1]] ? refParts[1] : tier;
        const reconExtra = refParts[2] !== undefined ? Math.max(0, Math.min(20, Number(refParts[2]) || 0)) : extraUnits;
        const reconEnd = activeSub.nextDueDate
          ? new Date(`${String(activeSub.nextDueDate).slice(0, 10)}T23:59:59.000Z`).toISOString()
          : new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();

        const { error: reconUpsertErr } = await admin.from("owner_plans").upsert({
          user_id: user.id,
          tier: reconTier,
          status: "trialing",
          cancel_at_period_end: false,
          extra_units: reconExtra,
          billing_provider: "asaas",
          asaas_customer_id: customerId,
          asaas_subscription_id: activeSub.id,
          current_period_end: reconEnd,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });

        if (reconUpsertErr) {
          console.error("[ASAAS-CHECKOUT] Reconciliation DB persistence failed:", reconUpsertErr);
          return json({
            error: "Assinatura já existe no Asaas, mas falhou ao sincronizar no banco. Tente novamente.",
            code: "RECONCILIATION_PERSISTENCE_FAILED",
          }, 500);
        }

        let reconInvoiceUrl: string | null = null;
        const pRes = await fetch(`${baseUrl}/subscriptions/${activeSub.id}/payments?limit=1`, { headers: asaasHeaders });
        if (pRes.ok) {
          const pData = await pRes.json().catch(() => null);
          reconInvoiceUrl = pData?.data?.[0]?.invoiceUrl ?? null;
        }
        return json({
          url: reconInvoiceUrl,
          subscriptionId: activeSub.id,
          nextDueDate: activeSub.nextDueDate ?? null,
          trialDays: TRIAL_DAYS,
          reconciled: true,
        }, 200);
      }
    } else {
      const createCustRes = await fetch(`${baseUrl}/customers`, {
        method: "POST",
        headers: asaasHeaders,
        body: JSON.stringify({
          name: (user.user_metadata?.full_name as string) || user.email.split("@")[0],
          email: user.email,
          cpfCnpj,
          externalReference: user.id,
        }),
      });
      const custData = await createCustRes.json();
      if (!createCustRes.ok || !custData?.id) {
        console.error("[ASAAS-CHECKOUT] create customer failed:", custData);
        return json({ error: custData?.errors?.[0]?.description || "Erro ao cadastrar cliente no Asaas." }, 400);
      }
      customerId = custData.id;
    }

    const nextDueDate = addDaysIsoDate(TRIAL_DAYS);
    const description = extraUnits > 0 ? `${tierInfo.name} + ${extraUnits} unidade(s) extra` : tierInfo.name;

    const subRes = await fetch(`${baseUrl}/subscriptions`, {
      method: "POST",
      headers: asaasHeaders,
      body: JSON.stringify({
        customer: customerId,
        billingType,
        value: totalValue,
        nextDueDate,
        cycle: "MONTHLY",
        description,
        externalReference: `${user.id}|${tier}|${extraUnits}`,
      }),
    });
    const subData = await subRes.json();
    if (!subRes.ok || !subData?.id) {
      console.error("[ASAAS-CHECKOUT] create subscription failed:", subData);
      return json({ error: subData?.errors?.[0]?.description || "Erro ao criar assinatura no Asaas." }, 400);
    }

    const trialEndIso = new Date(`${nextDueDate}T23:59:59.000Z`).toISOString();
    const { error: upsertErr } = await admin.from("owner_plans").upsert({
      user_id: user.id,
      tier,
      status: "trialing",
      extra_units: extraUnits,
      billing_provider: "asaas",
      asaas_customer_id: customerId,
      asaas_subscription_id: subData.id,
      current_period_end: trialEndIso,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });

    if (upsertErr) {
      console.error("[ASAAS-CHECKOUT] DB persistence failed, attempting Asaas rollback:", upsertErr);
      let rollbackConfirmed = false;
      try {
        const rbRes = await fetch(`${baseUrl}/subscriptions/${subData.id}`, {
          method: "DELETE",
          headers: asaasHeaders,
        });
        const rbBody = await rbRes.json().catch(() => ({}));
        rollbackConfirmed = rbRes.ok && (rbBody?.deleted === true || rbRes.status === 200 || rbRes.status === 204);
      } catch (rbErr) {
        console.error("[ASAAS-CHECKOUT] CRITICAL rollback exception:", rbErr);
      }
      return json({
        error: rollbackConfirmed
          ? "Falha ao registrar assinatura no banco. A cobrança no Asaas foi cancelada automaticamente."
          : "Falha ao registrar assinatura e não foi possível confirmar o cancelamento automático. Fale com o suporte.",
        code: rollbackConfirmed ? "PERSISTENCE_FAILED_ROLLED_BACK" : "PERSISTENCE_FAILED_ROLLBACK_UNCONFIRMED",
        rollbackConfirmed,
        asaasSubscriptionId: rollbackConfirmed ? undefined : subData.id,
      }, 500);
    }

    let invoiceUrl: string | null = null;
    const payRes = await fetch(`${baseUrl}/subscriptions/${subData.id}/payments?limit=1`, { headers: asaasHeaders });
    if (payRes.ok) {
      const payData = await payRes.json();
      invoiceUrl = payData?.data?.[0]?.invoiceUrl ?? null;
    }

    return json({ url: invoiceUrl, subscriptionId: subData.id, nextDueDate, trialDays: TRIAL_DAYS, reused: false });
  } catch (e) {
    console.error("[ASAAS-CHECKOUT] error:", e);
    return json({ error: e instanceof Error ? e.message : "Erro interno" }, 500);
  } finally {
    if (admin && lockClaimed && lockUserId) {
      try {
        await admin.rpc("asaas_release_checkout_lock", { _user_id: lockUserId, _lock_id: lockId });
      } catch (relErr) {
        console.error("[ASAAS-CHECKOUT] lock release error:", relErr);
      }
    }
  }
});
