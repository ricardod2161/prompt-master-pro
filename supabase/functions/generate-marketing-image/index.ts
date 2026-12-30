import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  reserveAISystem,
  finalizeAIReservation,
  refundAIReservation,
  estimateCostUsd,
  aiGateBlockedResponse,
} from "../_shared/ai-wallet.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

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

const formatMap: Record<string, string> = {
  feed: "square 1:1 aspect ratio optimized for social media feed",
  cover: "wide 1200x630 landscape format for Facebook cover or link preview",
  story: "tall 9:16 portrait format for Instagram/Facebook stories",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let reservationId: string | undefined;
  let reservationSettled = false;
  let marketingReservationId: string | undefined;
  let marketingReservationSettled = false;
  let refundReason = "marketing_image_failed";
  let uploadedFileName: string | null = null;
  let supabaseRef: ReturnType<typeof createClient> | null = null;

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) throw new Error("Não autorizado");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authClient = createClient(supabaseUrl, supabaseAnon);
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) throw new Error("Token inválido");

    const userId = claimsData.claims.sub as string;
    const supabase = createClient(supabaseUrl, supabaseKey);
    supabaseRef = supabase;

    const { unitId, campaignType, title, description, format, style, restaurantName, customPrompt, promptHint } = await req.json();
    if (!unitId || !campaignType || !title || !format || !style) throw new Error("Campos obrigatórios faltando");

    const { data: hasAccess } = await supabase.rpc("has_unit_access", { _user_id: userId, _unit_id: unitId });
    if (!hasAccess) throw new Error("Sem acesso a esta unidade");

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
    if (!LOVABLE_API_KEY && !OPENAI_API_KEY) {
      throw new Error("Nenhum provedor de imagem IA configurado (OPENAI_API_KEY / LOVABLE_API_KEY)");
    }

    // 1) Reserva atômica do crédito de marketing da unidade + crédito de IA ANTES da chamada externa
    const { data: mktRes, error: mktErr } = await supabase.rpc("reserve_marketing_credit", {
      _unit_id: unitId,
      _user_id: userId,
    });
    if (mktErr || !(mktRes as { ok?: boolean } | null)?.ok) {
      return new Response(JSON.stringify({
        error: "Créditos esgotados. Compre mais créditos para continuar gerando imagens.",
        code: "NO_CREDITS",
      }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    marketingReservationId = (mktRes as { reservation_id?: string }).reservation_id;

    const res = await reserveAISystem({
      systemSlug: "marketing",
      amount: 1,
      model: LOVABLE_API_KEY ? "google/gemini-3-pro-image-preview" : "gpt-image-1",
      userId,
      unitId,
      metadata: { function: "generate-marketing-image" },
    });
    if (!res.ok) {
      refundReason = `ai_gate_${res.reason ?? "blocked"}`;
      return aiGateBlockedResponse(res, corsHeaders);
    }
    reservationId = res.reservationId;

    let prompt: string;
    if (customPrompt) {
      prompt = customPrompt;
    } else {
      const styleDesc = styleMap[style] || styleMap.modern;
      const campaignDesc = campaignMap[campaignType] || campaignType;
      const formatDesc = formatMap[format] || formatMap.feed;
      prompt = `Create a professional, high-quality restaurant marketing image for a Facebook campaign.\n\nVisual Style: ${styleDesc}\nCampaign Type: ${campaignDesc}\nRestaurant Name: "${restaurantName || 'Restaurante'}"\nHeadline: "${title}"\n${description ? `Details: "${description}"` : ""}\nFormat: ${formatDesc}\n${promptHint ? `\nCreative Direction: ${promptHint}` : ""}\n\nRequirements:\n- Professional food photography style with appetizing presentation\n- Warm, inviting lighting that makes food look delicious\n- Clean professional typography overlay with the headline text\n- Cohesive color palette matching the chosen style\n- High contrast and vibrant colors optimized for social media\n- Modern layout with clear visual hierarchy`;
    }

    const t0 = Date.now();
    let imageType = "png";
    let base64Data: string | null = null;
    let usedModel = "gpt-image-1";
    let usedTokensIn = 0;
    let usedTokensOut = 0;
    let usedCost = 0.04;

    if (LOVABLE_API_KEY) {
      usedModel = "google/gemini-3-pro-image-preview";
      const aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: usedModel, messages: [{ role: "user", content: prompt }], modalities: ["image", "text"] }),
      });
      if (aiResponse.ok) {
        const aiData = await aiResponse.json();
        const _mu = aiData.usage ?? {};
        usedTokensIn = _mu.prompt_tokens ?? 0;
        usedTokensOut = _mu.completion_tokens ?? 0;
        usedCost = await estimateCostUsd(usedModel, _mu.total_tokens ?? 0);
        const imageData = aiData.choices?.[0]?.message?.images?.[0]?.image_url?.url;
        const base64Match = typeof imageData === "string"
          ? imageData.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/) : null;
        if (base64Match) {
          imageType = base64Match[1];
          base64Data = base64Match[2];
        }
      } else if (!OPENAI_API_KEY) {
        refundReason = `lovable_http_${aiResponse.status}`;
        throw new Error("Falha ao gerar imagem");
      }
    }

    if (!base64Data && OPENAI_API_KEY) {
      usedModel = "gpt-image-1";
      const sizeMap: Record<string, string> = { feed: "1024x1024", cover: "1536x1024", story: "1024x1536" };
      const oaiRes = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: usedModel, prompt, size: sizeMap[format] || "1024x1024", n: 1 }),
      });
      if (!oaiRes.ok) {
        refundReason = `openai_http_${oaiRes.status}`;
        throw new Error("Falha ao gerar imagem via OpenAI");
      }
      const oaiData = await oaiRes.json();
      base64Data = oaiData.data?.[0]?.b64_json ?? null;
      imageType = "png";
      usedCost = 0.04;
    }

    if (!base64Data) {
      refundReason = "empty_image_data";
      throw new Error("Nenhuma imagem foi gerada. Tente novamente.");
    }

    // 2) Salva no Storage e no Banco ANTES de confirmar/consumir créditos definitivamente
    const imageBytes = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));
    const fileName = `${userId}/${Date.now()}-${campaignType}.${imageType}`;
    const { error: uploadError } = await supabase.storage
      .from("marketing-images")
      .upload(fileName, imageBytes, { contentType: `image/${imageType}`, upsert: false });
    if (uploadError) {
      refundReason = "storage_upload_failed";
      throw new Error("Falha ao salvar imagem");
    }
    uploadedFileName = fileName;

    const { data: urlData } = supabase.storage.from("marketing-images").getPublicUrl(fileName);
    const imageUrl = urlData.publicUrl;

    const { error: insertError } = await supabase.from("marketing_images").insert({
      unit_id: unitId, user_id: userId, image_url: imageUrl,
      prompt_used: prompt, campaign_type: campaignType, format, style, title,
    });
    if (insertError) {
      refundReason = "db_insert_failed";
      throw new Error("Falha ao registrar imagem no banco");
    }

    // 3) Somente após imagem salva e disponível com sucesso: confirma reserva de marketing + reserva IA
    const { data: mktFinalized, error: mktFinErr } = await supabase.rpc("finalize_marketing_credit", {
      _reservation_id: marketingReservationId,
    });
    if (mktFinErr || mktFinalized !== true) {
      await supabase.from("marketing_images").delete().eq("image_url", imageUrl).eq("unit_id", unitId);
      await supabase.storage.from("marketing-images").remove([fileName]);
      uploadedFileName = null;
      refundReason = "marketing_finalize_failed";
      throw new Error("Falha ao confirmar crédito de marketing");
    }
    marketingReservationSettled = true;

    const aiFinalized = await finalizeAIReservation({
      reservationId,
      model: usedModel,
      tokensInput: usedTokensIn,
      tokensOutput: usedTokensOut,
      costUsd: usedCost,
      responseMs: Date.now() - t0,
      metadata: { function: "generate-marketing-image" },
    });
    reservationSettled = aiFinalized;
    uploadedFileName = null; // persistido com sucesso

    return new Response(JSON.stringify({ imageUrl }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("generate-marketing-image error:", e);
    if (uploadedFileName && supabaseRef) {
      try { await supabaseRef.storage.from("marketing-images").remove([uploadedFileName]); } catch { /* ignore */ }
    }
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Erro desconhecido" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } finally {
    if (reservationId && !reservationSettled) {
      await refundAIReservation(reservationId, refundReason);
    }
    if (marketingReservationId && !marketingReservationSettled && supabaseRef) {
      const { error: refMktErr } = await supabaseRef.rpc("refund_marketing_credit", {
        _reservation_id: marketingReservationId,
        _reason: refundReason,
      });
      if (refMktErr) console.error("[generate-marketing-image] CRITICAL refund_marketing_credit failed:", refMktErr);
    }
  }
});
