import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const logStep = (step: string, details?: Record<string, unknown>) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[CHECK-SUBSCRIPTION] ${step}${detailsStr}`);
};

function evaluateOwnerPlan(ownerPlan: {
  tier: string;
  status: string;
  cancel_at_period_end: boolean | null;
  asaas_subscription_id: string | null;
  current_period_end: string | null;
}) {
  if (ownerPlan.status === "incomplete") return null;
  const periodEndMs = ownerPlan.current_period_end ? new Date(ownerPlan.current_period_end).getTime() : null;
  const isExpired = periodEndMs !== null && periodEndMs <= Date.now();
  const hasPaidAccess =
    !isExpired &&
    (ownerPlan.status === "active" ||
      ownerPlan.status === "trialing" ||
      (ownerPlan.status === "canceled" && periodEndMs !== null));

  return {
    subscribed: hasPaidAccess,
    tier: ownerPlan.tier,
    productId: null,
    subscriptionEnd: ownerPlan.current_period_end,
    status: hasPaidAccess
      ? (ownerPlan.cancel_at_period_end ? "canceling" : ownerPlan.status)
      : (isExpired ? "expired" : ownerPlan.status),
    isTrialing: hasPaidAccess && ownerPlan.status === "trialing",
    trialEnd: hasPaidAccess && ownerPlan.status === "trialing" ? ownerPlan.current_period_end : null,
    cancelAtPeriodEnd: Boolean(ownerPlan.cancel_at_period_end || ownerPlan.status === "canceled"),
    hasAsaasSubscription: Boolean(ownerPlan.asaas_subscription_id),
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Não autenticado" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401,
      });
    }

    const token = authHeader.slice(7);
    const serviceClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userError } = await serviceClient.auth.getUser(token);
    if (userError || !userData?.user?.email) {
      return new Response(JSON.stringify({ error: "Sessão inválida" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401,
      });
    }

    const userId = userData.user.id;
    logStep("User authenticated", { userId });

    const reqBody = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const requestedUnitId = typeof reqBody?.unitId === "string" && /^[0-9a-f-]{36}$/i.test(reqBody.unitId)
      ? reqBody.unitId
      : null;

    // P0-1: quando unitId é informado, avalia EXCLUSIVAMENTE o entitlement daquela unidade
    // (impede que plano/override de outro restaurante libere uma unidade vencida).
    if (requestedUnitId) {
      const [{ data: isDev }, { data: membership }] = await Promise.all([
        serviceClient.rpc("is_developer", { _user_id: userId }),
        serviceClient
          .from("user_units")
          .select("unit_id, is_owner")
          .eq("user_id", userId)
          .eq("unit_id", requestedUnitId)
          .maybeSingle(),
      ]);

      if (isDev === true) {
        return new Response(JSON.stringify({
          subscribed: true, tier: "enterprise", productId: null, subscriptionEnd: null,
          status: "manual_override", isTrialing: false, trialEnd: null,
          isManualOverride: true, cancelAtPeriodEnd: false, hasAsaasSubscription: false,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
      }

      if (!membership) {
        return new Response(JSON.stringify({
          subscribed: false, tier: null, productId: null, subscriptionEnd: null, status: "forbidden",
          cancelAtPeriodEnd: false, hasAsaasSubscription: false,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 403 });
      }

      const { data: unitOwners } = await serviceClient
        .from("user_units")
        .select("user_id")
        .eq("unit_id", requestedUnitId)
        .eq("is_owner", true);

      const ownerIds = Array.from(
        new Set((unitOwners ?? []).map((m: { user_id: string }) => m.user_id).filter(Boolean)),
      );
      const isInherited = !membership.is_owner;

      if (ownerIds.length > 0) {
        const { data: ownerOverride } = await serviceClient
          .from("access_overrides")
          .select("tier, expires_at")
          .in("user_id", ownerIds)
          .eq("is_active", true)
          .or("expires_at.is.null,expires_at.gt.now()")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (ownerOverride) {
          return new Response(JSON.stringify({
            subscribed: true,
            tier: ownerOverride.tier,
            productId: null,
            subscriptionEnd: ownerOverride.expires_at,
            status: "manual_override",
            isTrialing: false,
            trialEnd: null,
            isManualOverride: true,
            inheritedFromUnitOwner: isInherited,
            cancelAtPeriodEnd: false,
            hasAsaasSubscription: false,
          }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
        }

        const { data: unitPlans } = await serviceClient
          .from("owner_plans")
          .select("user_id, tier, status, cancel_at_period_end, asaas_subscription_id, current_period_end")
          .in("user_id", ownerIds);

        for (const p of unitPlans ?? []) {
          const ev = evaluateOwnerPlan(p);
          if (ev?.subscribed) {
            return new Response(JSON.stringify({
              ...ev,
              inheritedFromUnitOwner: isInherited,
            }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
          }
        }

        // Se o dono não tem owner_plans ainda, verifica auto-trial de 30 dias da conta do dono
        if (!unitPlans || unitPlans.length === 0) {
          const { data: ownerAuth } = await serviceClient.auth.admin.getUserById(ownerIds[0]);
          const createdAt = ownerAuth?.user?.created_at;
          if (createdAt) {
            const endMs = new Date(createdAt).getTime() + 30 * 24 * 60 * 60 * 1000;
            if (Date.now() < endMs) {
              const end = new Date(endMs).toISOString();
              return new Response(JSON.stringify({
                subscribed: true, tier: "pro", productId: null, subscriptionEnd: end,
                status: "trialing", isTrialing: true, trialEnd: end, isAutoTrial: true,
                inheritedFromUnitOwner: isInherited, cancelAtPeriodEnd: false, hasAsaasSubscription: false,
              }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
            }
          }
        }

        // Unidade com plano vencido/cancelado — retorna estado expirado da unidade
        const firstEval = unitPlans?.[0] ? evaluateOwnerPlan(unitPlans[0]) : null;
        return new Response(JSON.stringify(
          firstEval
            ? { ...firstEval, inheritedFromUnitOwner: isInherited }
            : {
                subscribed: false, tier: null, productId: null, subscriptionEnd: null, status: "expired",
                inheritedFromUnitOwner: isInherited, cancelAtPeriodEnd: false, hasAsaasSubscription: false,
              },
        ), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
      }
    }

    // Sem unitId (tela de seleção de unidade): avalia conta própria
    const { data: override } = await serviceClient
      .from("access_overrides")
      .select("tier, expires_at")
      .eq("user_id", userId)
      .eq("is_active", true)
      .or("expires_at.is.null,expires_at.gt.now()")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (override) {
      return new Response(JSON.stringify({
        subscribed: true,
        tier: override.tier,
        productId: null,
        subscriptionEnd: override.expires_at,
        status: "manual_override",
        isTrialing: false,
        trialEnd: null,
        isManualOverride: true,
        cancelAtPeriodEnd: false,
        hasAsaasSubscription: false,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    const { data: ownerPlan } = await serviceClient
      .from("owner_plans")
      .select("tier, status, cancel_at_period_end, asaas_subscription_id, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    const ownEval = ownerPlan ? evaluateOwnerPlan(ownerPlan) : null;
    if (ownEval?.subscribed) {
      return new Response(JSON.stringify(ownEval), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200,
      });
    }

    const { data: myUnits } = await serviceClient
      .from("user_units")
      .select("unit_id, is_owner")
      .eq("user_id", userId);

    const rows = (myUnits ?? []) as Array<{ unit_id: string; is_owner: boolean }>;
    const ownsAnyUnit = rows.some((u) => u.is_owner === true);
    const eligibleRows = ownsAnyUnit ? [] : rows.filter((u) => !u.is_owner);

    const unitIds = eligibleRows.map((u) => u.unit_id).filter(Boolean);
    if (unitIds.length > 0) {
      const { data: unitMembers } = await serviceClient
        .from("user_units")
        .select("user_id")
        .in("unit_id", unitIds)
        .eq("is_owner", true);

      const memberIds = Array.from(
        new Set((unitMembers ?? []).map((m: { user_id: string }) => m.user_id).filter((id: string) => id && id !== userId)),
      );

      if (memberIds.length > 0) {
        // Check unit owner manual override first
        const { data: ownerOverride } = await serviceClient
          .from("access_overrides")
          .select("tier, expires_at")
          .in("user_id", memberIds)
          .eq("is_active", true)
          .or("expires_at.is.null,expires_at.gt.now()")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (ownerOverride) {
          return new Response(JSON.stringify({
            subscribed: true,
            tier: ownerOverride.tier,
            productId: null,
            subscriptionEnd: ownerOverride.expires_at,
            status: "manual_override",
            isTrialing: false,
            trialEnd: null,
            isManualOverride: true,
            inheritedFromUnitOwner: true,
            cancelAtPeriodEnd: false,
            hasAsaasSubscription: false,
          }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
        }

        // Check unit owner active/trialing/canceling owner_plans
        const { data: unitPlans } = await serviceClient
          .from("owner_plans")
          .select("tier, status, cancel_at_period_end, asaas_subscription_id, current_period_end")
          .in("user_id", memberIds);

        for (const p of unitPlans ?? []) {
          const ev = evaluateOwnerPlan(p);
          if (ev?.subscribed) {
            return new Response(JSON.stringify({
              ...ev,
              inheritedFromUnitOwner: true,
            }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
          }
        }
      }
    }

    if (ownEval) {
      return new Response(JSON.stringify(ownEval), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200,
      });
    }

    // 4. Auto-trial for new accounts (30 days)
    const TRIAL_DAYS = 30;
    const createdAtMs = new Date(userData.user.created_at).getTime();
    const autoTrialEndMs = createdAtMs + TRIAL_DAYS * 24 * 60 * 60 * 1000;
    if (Date.now() < autoTrialEndMs) {
      const end = new Date(autoTrialEndMs).toISOString();
      return new Response(JSON.stringify({
        subscribed: true, tier: "pro", productId: null, subscriptionEnd: end,
        status: "trialing", isTrialing: true, trialEnd: end, isAutoTrial: true,
        cancelAtPeriodEnd: false, hasAsaasSubscription: false,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    return new Response(JSON.stringify({
      subscribed: false, tier: null, productId: null, subscriptionEnd: null, status: "expired",
      cancelAtPeriodEnd: false, hasAsaasSubscription: false,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logStep("ERROR in check-subscription", { message: errorMessage });
    return new Response(JSON.stringify({ error: errorMessage }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500,
    });
  }
});
