import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { newSubscriptionTerms, parseExtraUnits, reconciledStatus as statusFromPayments } from "../_shared/asaas-billing.ts";

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 15_000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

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

    const extraUnits = parseExtraUnits(body?.extraUnits);
    if (extraUnits === null) {
      return json({ error: "Quantidade de unidades extras inválida (use um número inteiro entre 0 e 20).", code: "INVALID_EXTRA_UNITS" }, 400);
    }
    const totalValue = tierInfo.value + extraUnits * EXTRA_UNIT_PRICE;
    let cpfCnpj = typeof body?.cpfCnpj === "string" ? body.cpfCnpj.replace(/\D/g, "") : "";
    const billingType = ["PIX", "CREDIT_CARD", "BOLETO", "UNDEFINED"].includes(String(body?.billingType || "").toUpperCase())
      ? String(body.billingType).toUpperCase()
      : "UNDEFINED";

    const baseUrl = getAsaasBaseUrl();
    const asaasHeaders = { access_token: asaasKey, "Content-Type": "application/json" };

    const { data: existingPlan, error: planReadErr } = await admin
      .from("owner_plans")
      .select("tier, status, cancel_at_period_end, asaas_cancel_confirmed_at, asaas_customer_id, asaas_subscription_id, current_period_end, asaas_pending_attempt_id, asaas_pending_attempt_at, asaas_pending_attempt_status, asaas_last_event_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (planReadErr) {
      console.error("[ASAAS-CHECKOUT] owner_plans read error:", planReadErr);
      return json({ error: "Erro ao verificar assinatura atual." }, 500);
    }

    const hasUncertainAttempt = Boolean(
      existingPlan?.asaas_pending_attempt_id &&
      (existingPlan.asaas_pending_attempt_status === "uncertain" ||
        (existingPlan.asaas_pending_attempt_at &&
          Date.now() - new Date(existingPlan.asaas_pending_attempt_at).getTime() < 10 * 60 * 1000))
    );

    if (
      !hasUncertainAttempt &&
      existingPlan?.asaas_subscription_id &&
      !existingPlan.cancel_at_period_end &&
      !existingPlan.asaas_cancel_confirmed_at &&
      (existingPlan.status === "active" || existingPlan.status === "trialing")
    ) {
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

      if (reconData.hasMore === true) {
        return json({
          error: "Existem múltiplas assinaturas ativas pendentes de conciliação no Asaas. Contate o suporte antes de contratar novamente.",
          code: "RECONCILIATION_PAGINATED_AMBIGUOUS",
        }, 409);
      }

      const activeSubs = reconData.data.filter((s: any) => s?.status === "ACTIVE" && typeof s?.id === "string");
      if (activeSubs.length > 0) {
        const parseStrictRef = (ref: unknown) => {
          if (typeof ref !== "string") return null;
          const m = ref.match(/^([0-9a-f-]{36})\|(starter|pro)\|(\d+)$/i);
          if (!m) return null;
          const refExtra = Number(m[3]);
          if (!Number.isInteger(refExtra) || refExtra < 0 || refExtra > 20) return null;
          return { refUserId: m[1].toLowerCase(), refTier: m[2].toLowerCase(), refExtra };
        };

        const validMatch = activeSubs.find((s: any) => {
          const parsed = parseStrictRef(s.externalReference);
          if (!parsed || parsed.refUserId !== user.id.toLowerCase()) return false;
          if (s.customer !== customerId || String(s.cycle || "").toUpperCase() !== "MONTHLY") return false;
          const expectedVal = TIER_PRICES[parsed.refTier].value + parsed.refExtra * EXTRA_UNIT_PRICE;
          return Math.abs(Number(s.value) - expectedVal) <= 0.01;
        });

        // Se existir qualquer assinatura ACTIVE não identificada/ambígua ou mais de 1 ativa, BLOQUEIA (nunca duplica)
        if (!validMatch || activeSubs.length > 1) {
          console.error("[ASAAS-CHECKOUT] Ambiguous ACTIVE subscriptions:", {
            count: activeSubs.length,
            customerId,
            userId: user.id,
          });
          return json({
            error: "Detectamos uma assinatura ativa no Asaas que exige conciliação manual. Não foi criada nova cobrança.",
            code: "RECONCILIATION_AMBIGUOUS_SUBSCRIPTION",
          }, 409);
        }

        const parsedRef = parseStrictRef(validMatch.externalReference)!;
        let pRes: Response;
        try {
          pRes = await fetch(`${baseUrl}/subscriptions/${validMatch.id}/payments?limit=100`, { headers: asaasHeaders });
        } catch {
          return json({
            error: "Não foi possível conciliar os pagamentos da assinatura existente no Asaas.",
            code: "RECONCILIATION_PAYMENTS_FAILED",
          }, 503);
        }
        if (!pRes.ok) {
          return json({
            error: "Não foi possível validar o histórico de pagamentos no Asaas.",
            code: "RECONCILIATION_PAYMENTS_FAILED",
          }, 503);
        }
        const pData = await pRes.json().catch(() => null);
        if (!pData || !Array.isArray(pData.data) || pData.hasMore === true) {
          return json({
            error: "Resposta inválida ao consultar pagamentos da assinatura existente.",
            code: "RECONCILIATION_PAYMENTS_FAILED",
          }, 503);
        }

        const payments = pData.data as Array<{ status?: string; dueDate?: string | null; dateCreated?: string | null; paymentDate?: string | null; invoiceUrl?: string | null }>;
        const terms = newSubscriptionTerms({ accountCreatedAt: user.created_at, plan: existingPlan });
        const paymentStatus = statusFromPayments(payments);
        const reconciledStatus = paymentStatus ?? terms.status;
        const overdue = payments.find((p) => String(p.status || "").toUpperCase() === "OVERDUE");
        const reconInvoiceUrl = (overdue ?? payments[0])?.invoiceUrl ?? null;

        const nextDue = validMatch.nextDueDate
          ? new Date(`${String(validMatch.nextDueDate).slice(0, 10)}T23:59:59.000Z`).toISOString()
          : null;
        // Só pagamento confirmado sem estorno/chargeback/vencimento estende o período.
        const reconEnd = paymentStatus === "active"
          ? nextDue
          : (paymentStatus === "past_due" || paymentStatus === "canceled")
            ? new Date().toISOString()
            : terms.periodEnd;

        // P0-5: assinatura ainda ACTIVE no Asaas mesmo após estorno NÃO teve cancelamento remoto confirmado
        // Não sobrescrever estado de webhook mais recente se chegou durante a reconciliação
        const { data: latestRow } = await admin
          .from("owner_plans")
          .select("asaas_last_event_at")
          .eq("user_id", user.id)
          .maybeSingle();
        const webhookAdvanced = Boolean(
          latestRow?.asaas_last_event_at &&
          existingPlan?.asaas_last_event_at &&
          new Date(latestRow.asaas_last_event_at).getTime() > new Date(existingPlan.asaas_last_event_at).getTime()
        );

        if (!webhookAdvanced) {
          const { error: reconUpsertErr } = await admin.from("owner_plans").upsert({
            user_id: user.id,
            tier: parsedRef.refTier,
            status: reconciledStatus,
            cancel_at_period_end: false,
            asaas_cancel_confirmed_at: null,
            extra_units: parsedRef.refExtra,
            billing_provider: "asaas",
            asaas_customer_id: customerId,
            asaas_subscription_id: validMatch.id,
            current_period_end: reconEnd,
            asaas_pending_attempt_id: null,
            asaas_pending_attempt_at: null,
            asaas_pending_attempt_status: null,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id" });

          if (reconUpsertErr) {
            console.error("[ASAAS-CHECKOUT] Reconciliation DB persistence failed:", reconUpsertErr);
            return json({
              error: "Assinatura já existe no Asaas, mas falhou ao sincronizar no banco. Tente novamente.",
              code: "RECONCILIATION_PERSISTENCE_FAILED",
            }, 500);
          }
        }

        const remainingTrialDays = reconciledStatus === "trialing" && reconEnd
          ? Math.max(0, Math.ceil((new Date(reconEnd).getTime() - Date.now()) / 86_400_000))
          : 0;
        return json({
          url: reconInvoiceUrl,
          subscriptionId: validMatch.id,
          status: reconciledStatus,
          nextDueDate: validMatch.nextDueDate ?? null,
          trialDays: remainingTrialDays,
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

    const terms = newSubscriptionTerms({ accountCreatedAt: user.created_at, plan: existingPlan });
    const nextDueDate = terms.nextDueDate;
    const description = extraUnits > 0 ? `${tierInfo.name} + ${extraUnits} unidade(s) extra` : tierInfo.name;

    // P0-2: registra tentativa durável 'in_flight' antes da chamada externa
    const attemptNow = new Date().toISOString();
    const { error: attemptErr } = await admin.from("owner_plans").upsert({
      user_id: user.id,
      tier: existingPlan?.tier ?? tier,
      status: existingPlan?.status ?? "incomplete",
      billing_provider: "asaas",
      asaas_customer_id: customerId,
      asaas_pending_attempt_id: lockId,
      asaas_pending_attempt_at: attemptNow,
      asaas_pending_attempt_status: "in_flight",
      updated_at: attemptNow,
    }, { onConflict: "user_id" });
    if (attemptErr) {
      console.error("[ASAAS-CHECKOUT] pending attempt persist failed:", attemptErr);
      return json({ error: "Não foi possível iniciar o registro da assinatura com segurança.", code: "ATTEMPT_PERSIST_FAILED" }, 500);
    }

    let subRes: Response;
    try {
      subRes = await fetchWithTimeout(`${baseUrl}/subscriptions`, {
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
      }, 15_000);
    } catch (subNetErr) {
      // Timeout ou erro de rede: resultado incerto — mantém tentativa marcada como 'uncertain' (NUNCA limpa)
      await admin.from("owner_plans").update({
        asaas_pending_attempt_status: "uncertain",
        updated_at: new Date().toISOString(),
      }).eq("user_id", user.id).eq("asaas_pending_attempt_id", lockId);
      console.error("[ASAAS-CHECKOUT] create subscription timeout/network error:", subNetErr);
      return json({
        error: "Tempo limite excedido ao comunicar com o Asaas. Aguarde e tente novamente para conciliar automaticamente sem duplicar cobrança.",
        code: "SUBSCRIPTION_CREATE_TIMEOUT",
      }, 504);
    }
    const subData = await subRes.json().catch(() => null);

    // HTTP 5xx ou resposta JSON inválida: resultado ambíguo — mantém tentativa 'uncertain' sem limpar
    if (subRes.status >= 500 || (subRes.ok && !subData?.id)) {
      await admin.from("owner_plans").update({
        asaas_pending_attempt_status: "uncertain",
        updated_at: new Date().toISOString(),
      }).eq("user_id", user.id).eq("asaas_pending_attempt_id", lockId);
      console.error("[ASAAS-CHECKOUT] ambiguous Asaas create response:", subRes.status, subData);
      return json({
        error: "Resposta ambígua do Asaas ao criar assinatura. Tente novamente em instantes para conciliar sem duplicidade.",
        code: "SUBSCRIPTION_CREATE_AMBIGUOUS",
      }, 502);
    }

    if (!subRes.ok || !subData?.id) {
      // Apenas rejeição definitiva 4xx limpa a tentativa pendente
      await admin.from("owner_plans").update({
        asaas_pending_attempt_id: null,
        asaas_pending_attempt_at: null,
        asaas_pending_attempt_status: null,
        updated_at: new Date().toISOString(),
      }).eq("user_id", user.id).eq("asaas_pending_attempt_id", lockId);
      console.error("[ASAAS-CHECKOUT] create subscription failed:", subData);
      return json({ error: subData?.errors?.[0]?.description || "Erro ao criar assinatura no Asaas." }, 400);
    }

    const { error: upsertErr } = await admin.from("owner_plans").upsert({
      user_id: user.id,
      tier,
      status: terms.status,
      cancel_at_period_end: false,
      asaas_cancel_confirmed_at: null,
      extra_units: extraUnits,
      billing_provider: "asaas",
      asaas_customer_id: customerId,
      asaas_subscription_id: subData.id,
      current_period_end: terms.periodEnd,
      asaas_pending_attempt_id: null,
      asaas_pending_attempt_at: null,
      asaas_pending_attempt_status: null,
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

    const remainingTrialDays = terms.status === "trialing" && terms.periodEnd
      ? Math.max(0, Math.ceil((new Date(terms.periodEnd).getTime() - Date.now()) / 86_400_000))
      : 0;
    return json({ url: invoiceUrl, subscriptionId: subData.id, nextDueDate, trialDays: remainingTrialDays, reused: false });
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
