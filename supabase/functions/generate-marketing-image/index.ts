import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  reserveAISystem,
  finalizeAIReservation,
  refundAIReservation,
  estimateCostUsd,
} from "../_shared/ai-wallet.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB (limite do bucket marketing-images)
const ALLOWED_IMAGE_TYPES = new Set(["png", "jpeg", "jpg", "webp"]);
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 5;

const styleMap: Record<string, string> = {
  modern: "Clean, modern, minimalist design with sleek typography, soft gradients, and contemporary layout",
  rustic: "Warm rustic artisanal style with wooden textures, handwritten fonts, earthy tones, and cozy atmosphere",
  premium: "Luxurious premium elegant style with gold accents, dark background, serif typography, and sophisticated lighting",
  vibrant: "Bold colorful vibrant style with bright saturated colors, dynamic composition, playful typography, and energetic mood",
};

const campaignMap: Record<string, string> = {
  promotion: "special promotional offer with discount emphasis",
  daily_menu: "daily menu or chef's special highlight",
  inauguration: "grand opening or inauguration celebration",
  delivery: "food delivery service advertisement",
  event: "special event or themed night",
  holiday: "seasonal holiday celebration",
  system: "restaurant management system or SaaS platform screenshot mockup, showing a modern tech interface with dashboard, charts, and clean UI elements for a B2B Facebook campaign",
};

const FORMAT_SPECS: Record<string, { desc: string; openaiSize: string; width: number; height: number }> = {
  feed: {
    desc: "square 1:1 aspect ratio optimized for social media feed",
    openaiSize: "1024x1024",
    width: 1024,
    height: 1024,
  },
  cover: {
    desc: "wide 3:2 landscape format for Facebook cover or link preview",
    openaiSize: "1536x1024",
    width: 1536,
    height: 1024,
  },
  story: {
    desc: "tall 2:3 vertical format for Instagram/Facebook stories",
    openaiSize: "1024x1536",
    width: 1024,
    height: 1536,
  },
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let reservationId: string | undefined;
  let reservationSettled = false;
  let marketingReservationId: string | undefined;
  let marketingReservationSettled = false;
  let refundReason = "marketing_image_failed";
  let uploadedFileName: string | null = null;
  let insertedImageId: string | null = null;
  let supabaseRef: ReturnType<typeof createClient> | null = null;

  const cleanupOrphans = async () => {
    if (!supabaseRef) return;
    if (insertedImageId) {
      try {
        await supabaseRef.from("marketing_images").delete().eq("id", insertedImageId);
      } catch {
        /* ignore */
      }
      insertedImageId = null;
    }
    if (uploadedFileName) {
      try {
        await supabaseRef.storage.from("marketing-images").remove([uploadedFileName]);
      } catch {
        /* ignore */
      }
      uploadedFileName = null;
    }
  };

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Não autorizado.", code: "UNAUTHORIZED" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authClient = createClient(supabaseUrl, supabaseAnon);
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) {
      return jsonResponse({ error: "Sessão inválida ou expirada.", code: "UNAUTHORIZED" }, 401);
    }

    const userId = claimsData.claims.sub as string;
    const supabase = createClient(supabaseUrl, supabaseKey);
    supabaseRef = supabase;

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Corpo da requisição inválido.", code: "INVALID_BODY" }, 400);
    }

    const unitId = typeof body.unitId === "string" ? body.unitId.trim() : "";
    const campaignType = typeof body.campaignType === "string" ? body.campaignType.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const format = typeof body.format === "string" ? body.format.trim() : "feed";
    const style = typeof body.style === "string" ? body.style.trim() : "modern";
    const restaurantName = typeof body.restaurantName === "string" ? body.restaurantName.trim() : "";
    const customPrompt = typeof body.customPrompt === "string" ? body.customPrompt.trim() : "";
    const promptHint = typeof body.promptHint === "string" ? body.promptHint.trim() : "";
    const requestId =
      typeof body.requestId === "string" && body.requestId.trim().length > 0 && body.requestId.trim().length <= 120
        ? body.requestId.trim()
        : null;

    if (!unitId || !campaignType || !title || !format || !style) {
      return jsonResponse({ error: "Preencha todos os campos obrigatórios.", code: "VALIDATION_ERROR" }, 400);
    }

    const formatSpec = FORMAT_SPECS[format] ?? FORMAT_SPECS.feed;

    // 1) Autorização estrita por unidade: exige admin ou manager na unidade (ou developer com acesso)
    const { data: canManage, error: roleErr } = await supabase.rpc("has_unit_role", {
      _user_id: userId,
      _unit_id: unitId,
      _roles: ["admin", "manager"],
    });
    if (roleErr) {
      console.error("[generate-marketing-image] has_unit_role error:", roleErr.message);
      return jsonResponse({ error: "Não foi possível validar suas permissões.", code: "AUTH_CHECK_ERROR" }, 500);
    }
    if (canManage !== true) {
      return jsonResponse(
        {
          error: "Apenas administradores ou gerentes desta unidade podem gerar imagens de marketing.",
          code: "FORBIDDEN",
        },
        403,
      );
    }

    // 2) Entitlement: exige assinatura ativa/trial válido para a unidade
    const { data: unitActive, error: subErr } = await supabase.rpc("unit_has_active_subscription", {
      _unit_id: unitId,
    });
    if (subErr) {
      console.error("[generate-marketing-image] unit_has_active_subscription error:", subErr.message);
      return jsonResponse({ error: "Não foi possível verificar a assinatura da unidade.", code: "SUBSCRIPTION_CHECK_ERROR" }, 500);
    }
    if (unitActive !== true) {
      return jsonResponse(
        {
          error: "Assinatura inativa ou vencida para esta unidade. Regularize o plano para gerar imagens.",
          code: "SUBSCRIPTION_INACTIVE",
        },
        402,
      );
    }

    // 3) Rate limit por unidade (máx 5 requisições em 5 min)
    const windowIso = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();
    const { count: recentCount, error: rlErr } = await supabase
      .from("marketing_credit_reservations")
      .select("id", { count: "exact", head: true })
      .eq("unit_id", unitId)
      .in("status", ["reserved", "finalized"])
      .gte("created_at", windowIso);
    if (!rlErr && (recentCount ?? 0) >= RATE_LIMIT_MAX_REQUESTS) {
      return jsonResponse(
        {
          error: "Muitas gerações em sequência. Aguarde alguns minutos antes de tentar novamente.",
          code: "RATE_LIMITED",
        },
        429,
      );
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
    if (!LOVABLE_API_KEY && !OPENAI_API_KEY) {
      return jsonResponse(
        { error: "Nenhum provedor de geração de imagem está configurado no servidor.", code: "PROVIDER_NOT_CONFIGURED" },
        503,
      );
    }

    // 4) Reserva atômica do crédito de marketing da unidade (com deduplicação por requestId)
    const { data: mktRes, error: mktErr } = await supabase.rpc("reserve_marketing_credit", {
      _unit_id: unitId,
      _user_id: userId,
      _request_id: requestId,
    });
    if (mktErr) {
      console.error("[generate-marketing-image] reserve_marketing_credit SQL error:", mktErr.message);
      return jsonResponse(
        { error: "Serviço de créditos temporariamente indisponível. Tente novamente.", code: "CREDIT_SERVICE_ERROR" },
        500,
      );
    }

    const mktPayload = mktRes as {
      ok?: boolean;
      reason?: string;
      reservation_id?: string;
      idempotent_replay?: boolean;
      image_url?: string;
      model_used?: string;
      available?: number;
    } | null;

    if (mktPayload?.idempotent_replay && mktPayload.image_url) {
      return jsonResponse({
        imageUrl: mktPayload.image_url,
        model: mktPayload.model_used ?? null,
        dimensions: { width: formatSpec.width, height: formatSpec.height },
        requestId,
        idempotentReplay: true,
      });
    }

    if (!mktPayload?.ok) {
      if (mktPayload?.reason === "REQUEST_IN_PROGRESS") {
        return jsonResponse(
          { error: "Já existe uma geração em andamento para esta solicitação.", code: "REQUEST_IN_PROGRESS" },
          409,
        );
      }
      if (mktPayload?.reason === "INSUFFICIENT_MARKETING_CREDITS") {
        return jsonResponse(
          { error: "Créditos de marketing da unidade esgotados.", code: "NO_CREDITS", available: 0 },
          402,
        );
      }
      return jsonResponse(
        { error: "Não foi possível reservar crédito de marketing.", code: "CREDIT_SERVICE_ERROR" },
        500,
      );
    }
    marketingReservationId = mktPayload.reservation_id;

    // 5) Reserva atômica na carteira de IA da plataforma (slug: marketing)
    const initialModel = LOVABLE_API_KEY ? "google/gemini-3-pro-image-preview" : "gpt-image-1";
    const res = await reserveAISystem({
      systemSlug: "marketing",
      amount: 1,
      model: initialModel,
      userId,
      unitId,
      metadata: { function: "generate-marketing-image", request_id: requestId },
    });
    if (!res.ok) {
      refundReason = `ai_gate_${res.reason ?? "blocked"}`;
      if (res.reason === "INSUFFICIENT_CREDITS") {
        return jsonResponse(
          {
            error:
              "O saldo operacional de IA de Marketing na plataforma está zerado no momento. Avise o administrador para recarregar a carteira de IA de Marketing.",
            code: "AI_WALLET_INSUFFICIENT_CREDITS",
            available: res.available ?? 0,
          },
          402,
        );
      }
      if (res.reason === "SYSTEM_SUSPENDED" || res.reason === "SYSTEM_BLOCKED" || res.reason === "SYSTEM_NOT_FOUND") {
        return jsonResponse(
          { error: "O módulo de IA de Marketing está temporariamente desativado pela plataforma.", code: res.reason },
          403,
        );
      }
      return jsonResponse(
        { error: "Não foi possível validar a carteira de IA no momento.", code: "AI_WALLET_ERROR" },
        500,
      );
    }
    reservationId = res.reservationId;

    // 6) Montagem do prompt
    let prompt: string;
    if (customPrompt) {
      prompt = customPrompt;
    } else {
      const styleDesc = styleMap[style] || styleMap.modern;
      const campaignDesc = campaignMap[campaignType] || campaignType;
      prompt = `Create a professional, high-quality restaurant marketing image for a Facebook campaign.\n\nVisual Style: ${styleDesc}\nCampaign Type: ${campaignDesc}\nRestaurant Name: "${restaurantName || "Restaurante"}"\nHeadline: "${title}"\n${description ? `Details: "${description}"` : ""}\nFormat: ${formatSpec.desc}\n${promptHint ? `\nCreative Direction: ${promptHint}` : ""}\n\nRequirements:\n- Professional food photography style with appetizing presentation\n- Warm, inviting lighting that makes food look delicious\n- Clean professional typography overlay with the headline text\n- Cohesive color palette matching the chosen style\n- High contrast and vibrant colors optimized for social media\n- Modern layout with clear visual hierarchy`;
    }

    const t0 = Date.now();
    let imageType = "png";
    let base64Data: string | null = null;
    let usedModel = "gpt-image-1";
    let usedProvider = "openai";
    let usedTokensIn = 0;
    let usedTokensOut = 0;
    let usedCost = 0.04;
    let lastProviderStatus = 0;

    // 7) Provedor primário (Lovable Gateway) com catch seguro para permitir fallback OpenAI
    if (LOVABLE_API_KEY) {
      usedModel = "google/gemini-3-pro-image-preview";
      usedProvider = "lovable";
      try {
        const aiResponse = await fetchWithTimeout(
          "https://ai.gateway.lovable.dev/v1/chat/completions",
          {
            method: "POST",
            headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: usedModel,
              messages: [{ role: "user", content: prompt }],
              modalities: ["image", "text"],
            }),
          },
          45_000,
        );
        lastProviderStatus = aiResponse.status;
        if (aiResponse.ok) {
          const aiData = await aiResponse.json();
          const _mu = aiData.usage ?? {};
          usedTokensIn = _mu.prompt_tokens ?? 0;
          usedTokensOut = _mu.completion_tokens ?? 0;
          usedCost = await estimateCostUsd(usedModel, _mu.total_tokens ?? 0);
          const imageData = aiData.choices?.[0]?.message?.images?.[0]?.image_url?.url;
          const base64Match =
            typeof imageData === "string"
              ? imageData.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/)
              : null;
          if (base64Match) {
            imageType = base64Match[1] === "jpg" ? "jpeg" : base64Match[1];
            base64Data = base64Match[2];
          }
        } else {
          console.warn(`[generate-marketing-image] Lovable gateway HTTP ${aiResponse.status}; fallback=${Boolean(OPENAI_API_KEY)}`);
        }
      } catch (lovableErr) {
        console.warn("[generate-marketing-image] Lovable gateway exception; attempting fallback:", lovableErr);
      }

      if (!base64Data && !OPENAI_API_KEY) {
        refundReason = lastProviderStatus ? `lovable_http_${lastProviderStatus}` : "lovable_exception";
        const httpStatus = lastProviderStatus === 429 ? 429 : 502;
        const code = lastProviderStatus === 429 ? "PROVIDER_RATE_LIMITED" : "PROVIDER_UNAVAILABLE";
        return jsonResponse(
          { error: "O provedor de imagem está indisponível no momento. Tente novamente em instantes.", code },
          httpStatus,
        );
      }
    }

    // 8) Fallback (ou provedor direto) OpenAI gpt-image-1
    if (!base64Data && OPENAI_API_KEY) {
      usedModel = "gpt-image-1";
      usedProvider = "openai";
      let oaiRes: Response;
      try {
        oaiRes = await fetchWithTimeout(
          "https://api.openai.com/v1/images/generations",
          {
            method: "POST",
            headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: usedModel,
              prompt,
              size: formatSpec.openaiSize,
              n: 1,
            }),
          },
          55_000,
        );
      } catch (oaiNetErr) {
        console.error("[generate-marketing-image] OpenAI network/timeout error:", oaiNetErr);
        refundReason = "openai_timeout_or_network";
        return jsonResponse(
          { error: "Tempo esgotado ao gerar imagem. Nenhum crédito foi consumido. Tente novamente.", code: "PROVIDER_TIMEOUT" },
          504,
        );
      }

      if (!oaiRes.ok) {
        refundReason = `openai_http_${oaiRes.status}`;
        if (oaiRes.status === 429) {
          return jsonResponse(
            { error: "Limite temporário do provedor de IA atingido. Aguarde alguns instantes e tente novamente.", code: "PROVIDER_RATE_LIMITED" },
            429,
          );
        }
        if (oaiRes.status === 401 || oaiRes.status === 403) {
          return jsonResponse(
            { error: "Provedor de imagem não autorizado no servidor. Avise o administrador.", code: "PROVIDER_AUTH_ERROR" },
            502,
          );
        }
        return jsonResponse(
          { error: "Não foi possível gerar a imagem no provedor de IA. Nenhum crédito foi consumido.", code: "PROVIDER_UNAVAILABLE" },
          502,
        );
      }

      const oaiData = await oaiRes.json();
      base64Data = oaiData.data?.[0]?.b64_json ?? null;
      imageType = "png";
      usedCost = 0.04;
    }

    if (!base64Data) {
      refundReason = "empty_image_data";
      return jsonResponse(
        { error: "O provedor não retornou uma imagem válida. Nenhum crédito foi consumido.", code: "EMPTY_IMAGE" },
        502,
      );
    }

    if (!ALLOWED_IMAGE_TYPES.has(imageType)) {
      refundReason = "invalid_mime_type";
      return jsonResponse(
        { error: "Formato de imagem retornado não é suportado.", code: "INVALID_MIME" },
        502,
      );
    }

    // 9) Decodificação + validação de tamanho (5 MB) + upload no Storage
    const imageBytes = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));
    if (imageBytes.byteLength === 0 || imageBytes.byteLength > MAX_IMAGE_BYTES) {
      refundReason = "image_size_exceeded";
      return jsonResponse(
        { error: "A imagem gerada excedeu o limite de 5 MB. Tente novamente.", code: "IMAGE_TOO_LARGE" },
        502,
      );
    }

    const fileName = `${userId}/${Date.now()}-${campaignType}.${imageType}`;
    const { error: uploadError } = await supabase.storage
      .from("marketing-images")
      .upload(fileName, imageBytes, { contentType: `image/${imageType}`, upsert: false });
    if (uploadError) {
      console.error("[generate-marketing-image] Storage upload error:", uploadError.message);
      refundReason = "storage_upload_failed";
      return jsonResponse(
        { error: "Falha ao salvar a imagem gerada. Nenhum crédito foi consumido.", code: "STORAGE_UPLOAD_FAILED" },
        500,
      );
    }
    uploadedFileName = fileName;

    const { data: urlData } = supabase.storage.from("marketing-images").getPublicUrl(fileName);
    const imageUrl = urlData.publicUrl;

    const { data: insertedRow, error: insertError } = await supabase
      .from("marketing_images")
      .insert({
        unit_id: unitId,
        user_id: userId,
        image_url: imageUrl,
        prompt_used: prompt,
        campaign_type: campaignType,
        format,
        style,
        title,
      })
      .select("id")
      .single();

    if (insertError || !insertedRow?.id) {
      console.error("[generate-marketing-image] DB insert error:", insertError?.message);
      await cleanupOrphans();
      refundReason = "db_insert_failed";
      return jsonResponse(
        { error: "Falha ao registrar a imagem na galeria. Nenhum crédito foi consumido.", code: "DB_INSERT_FAILED" },
        500,
      );
    }
    insertedImageId = insertedRow.id;

    // 10) Liquidação consistente das duas carteiras:
    //     Primeiro finaliza a carteira de IA; se falhar, desfaz imagem/storage e estorna tudo no finally.
    const aiFinalized = await finalizeAIReservation({
      reservationId,
      model: usedModel,
      tokensInput: usedTokensIn,
      tokensOutput: usedTokensOut,
      costUsd: usedCost,
      responseMs: Date.now() - t0,
      metadata: { function: "generate-marketing-image", request_id: requestId, provider: usedProvider },
    });
    if (!aiFinalized) {
      await cleanupOrphans();
      refundReason = "ai_finalize_failed";
      return jsonResponse(
        { error: "Falha ao confirmar a liquidação de IA. Nenhum crédito foi consumido.", code: "SETTLEMENT_FAILED" },
        500,
      );
    }
    reservationSettled = true;

    const { data: mktFinalized, error: mktFinErr } = await supabase.rpc("finalize_marketing_credit", {
      _reservation_id: marketingReservationId,
      _image_url: imageUrl,
      _model_used: usedModel,
    });
    if (mktFinErr || mktFinalized !== true) {
      console.error("[generate-marketing-image] finalize_marketing_credit failed:", mktFinErr?.message ?? mktFinalized);
      await cleanupOrphans();
      refundReason = "marketing_finalize_failed";
      return jsonResponse(
        { error: "Falha ao confirmar o crédito de marketing da unidade. Tente novamente.", code: "SETTLEMENT_FAILED" },
        500,
      );
    }
    marketingReservationSettled = true;
    uploadedFileName = null;
    insertedImageId = null;

    return jsonResponse({
      imageUrl,
      model: usedModel,
      provider: usedProvider,
      dimensions: { width: formatSpec.width, height: formatSpec.height },
      requestId,
    });
  } catch (e) {
    console.error("generate-marketing-image unexpected error:", e);
    await cleanupOrphans();
    return jsonResponse(
      { error: "Erro inesperado ao gerar imagem. Nenhum crédito foi consumido.", code: "INTERNAL_ERROR" },
      500,
    );
  } finally {
    if (reservationId && !reservationSettled) {
      await refundAIReservation(reservationId, refundReason);
    }
    if (marketingReservationId && !marketingReservationSettled && supabaseRef) {
      const { error: refMktErr } = await supabaseRef.rpc("refund_marketing_credit", {
        _reservation_id: marketingReservationId,
        _reason: refundReason,
      });
      if (refMktErr) {
        console.error("[generate-marketing-image] CRITICAL refund_marketing_credit failed:", refMktErr);
      }
    }
  }
});
