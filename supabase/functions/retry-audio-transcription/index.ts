import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { reserveAISystem, finalizeAIReservation, refundAIReservation } from "../_shared/ai-wallet.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

async function transcribeAudio(base64Audio: string, mimetype: string, userId?: string, unitId?: string): Promise<string | null> {
  const openaiKey = Deno.env.get("OPENAI_API_KEY");
  const lovableApiKey = Deno.env.get("LOVABLE_API_KEY");
  if (!openaiKey && !lovableApiKey) {
    console.error("Neither OPENAI_API_KEY nor LOVABLE_API_KEY configured");
    return null;
  }

  const res = await reserveAISystem({
    systemSlug: "whatsapp",
    amount: 1,
    model: openaiKey ? "whisper-1" : "lovable-transcribe",
    userId,
    unitId,
    metadata: { function: "retry-audio-transcription" },
  });
  if (!res.ok) return null;

  const t0 = Date.now();
  try {
    const mimeToExt: Record<string, string> = {
      "audio/ogg": "ogg",
      "audio/ogg; codecs=opus": "ogg",
      "audio/mpeg": "mp3",
      "audio/mp4": "mp4",
      "audio/webm": "webm",
      "audio/wav": "wav",
    };
    const ext = mimeToExt[mimetype] || "ogg";

    if (openaiKey) {
      const bin = Uint8Array.from(atob(base64Audio), (c) => c.charCodeAt(0));
      const form = new FormData();
      form.append("file", new Blob([bin], { type: mimetype || "audio/ogg" }), `audio.${ext}`);
      form.append("model", "whisper-1");
      form.append("language", "pt");
      const oaiRes = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: form,
      });
      if (oaiRes.ok) {
        const oaiData = await oaiRes.json();
        const text = (oaiData.text || "").trim();
        if (text) {
          await finalizeAIReservation({
            reservationId: res.reservationId,
            model: "whisper-1",
            responseMs: Date.now() - t0,
            costUsd: 0.006,
            metadata: { function: "retry-audio-transcription", provider: "openai" },
          });
          return text;
        }
      }
    }

    if (lovableApiKey) {
      const dataUrl = `data:${mimetype};base64,${base64Audio}`;
      const response = await fetch("https://router.lovable.app/api/v1/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${lovableApiKey}` },
        body: JSON.stringify({ audio: dataUrl, format: ext, language: "pt" }),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.text) {
          await finalizeAIReservation({
            reservationId: res.reservationId,
            model: "lovable-transcribe",
            responseMs: Date.now() - t0,
            metadata: { function: "retry-audio-transcription", provider: "lovable" },
          });
          return data.text;
        }
      }
    }

    await refundAIReservation(res.reservationId, "transcription_failed");
    return null;
  } catch (error) {
    console.error("Transcription error:", error);
    await refundAIReservation(res.reservationId, "transcription_exception");
    return null;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Validate JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    // Verify user
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const serviceClient = createClient(supabaseUrl, supabaseServiceKey);

    const { log_id } = await req.json();
    if (!log_id) {
      return new Response(JSON.stringify({ error: "log_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch the log
    const { data: log, error: fetchError } = await serviceClient
      .from("audio_transcription_logs")
      .select("*")
      .eq("id", log_id)
      .single();

    if (fetchError || !log) {
      return new Response(JSON.stringify({ error: "Log not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verificar papel administrativo NA unidade do log (nunca qualquer membro)
    const { data: canManage, error: permErr } = await serviceClient.rpc("has_unit_role", {
      _user_id: user.id,
      _unit_id: log.unit_id,
      _roles: ["admin", "manager"],
    });
    if (permErr || canManage !== true) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Validar que conversa (e mensagem, se existir) pertencem à mesma unidade do log
    if (log.conversation_id) {
      const { data: conv } = await serviceClient
        .from("whatsapp_conversations")
        .select("id, unit_id")
        .eq("id", log.conversation_id)
        .maybeSingle();
      if (!conv || conv.unit_id !== log.unit_id) {
        return new Response(JSON.stringify({ error: "Inconsistência de unidade na conversa." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (log.message_id) {
        const { data: msg } = await serviceClient
          .from("whatsapp_messages")
          .select("id")
          .eq("conversation_id", log.conversation_id)
          .eq("message_id", log.message_id)
          .maybeSingle();
        if (!msg) {
          return new Response(JSON.stringify({ error: "Mensagem não pertence à conversa informada." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
    }

    // Rate limit específico por usuário para reprocessamento de áudio (P1-14)
    const { data: withinLimit, error: rlErr } = await serviceClient.rpc("hit_rate_limit", {
      _bucket: "retry-audio-transcription",
      _key: user.id,
      _limit: 20,
      _window_seconds: 3600,
    });
    if (rlErr || withinLimit === false) {
      return new Response(JSON.stringify({ error: "Limite de retentativas atingido. Tente mais tarde." }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!log.audio_base64) {
      // Mark as expired if no audio data
      await serviceClient
        .from("audio_transcription_logs")
        .update({
          status: "failed",
          failure_reason: "audio_data_expired",
          retry_count: (log.retry_count || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", log_id);

      return new Response(
        JSON.stringify({ success: false, error: "Audio data expired, cannot retry" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Mark as retrying
    await serviceClient
      .from("audio_transcription_logs")
      .update({ status: "retried", updated_at: new Date().toISOString() })
      .eq("id", log_id);

    // Attempt transcription (vinculando reserva de IA ao usuário e unidade)
    const transcription = await transcribeAudio(
      log.audio_base64,
      log.mimetype || "audio/ogg",
      user.id,
      log.unit_id
    );

    if (transcription) {
      // Update the log as success
      await serviceClient
        .from("audio_transcription_logs")
        .update({
          status: "success",
          transcription_result: transcription,
          retry_count: (log.retry_count || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", log_id);

      // If we have a conversation_id + message_id, update the whatsapp_message
      if (log.conversation_id && log.message_id) {
        await serviceClient
          .from("whatsapp_messages")
          .update({ transcription })
          .eq("message_id", log.message_id)
          .eq("conversation_id", log.conversation_id);
      }

      return new Response(
        JSON.stringify({ success: true, transcription }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } else {
      // Transcription failed again
      await serviceClient
        .from("audio_transcription_logs")
        .update({
          status: "failed",
          failure_reason: "retry_transcription_failed",
          retry_count: (log.retry_count || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", log_id);

      return new Response(
        JSON.stringify({ success: false, error: "Transcription failed again" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
  } catch (error) {
    console.error("retry-audio-transcription error:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
