// PONTO ÚNICO DE CHAMADA DE IA (reserva 2 fases + provider + finalize/refund + log).
// Garante em finally{} que TODA reserva de crédito seja finalizada OU estornada em qualquer saída de erro.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  reserveAISystem,
  finalizeAIReservation,
  refundAIReservation,
  estimateCostUsd,
} from "./ai-wallet.ts";

type ChatContent = string | Array<Record<string, unknown>>;
export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: ChatContent; [k: string]: unknown };

interface ChatOptions {
  functionName: string;
  unitId?: string | null;
  userId?: string | null;
  systemSlug?: string;
  messages: ChatMessage[];
  preferredModel?: string;
  openaiFallbackModel?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  tools?: unknown;
  toolChoice?: unknown;
  creditsToDebit?: number;
  disableFallback?: boolean;
}

interface ChatResult {
  text: string;
  provider: "lovable" | "openai";
  model: string;
  fallbackUsed: boolean;
  totalTokens?: number;
  message: any;
  raw: any;
}

function getSupabaseAdmin() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key);
}

async function logAttempt(entry: {
  functionName: string;
  systemSlug?: string;
  unitId?: string | null;
  provider: string;
  model?: string;
  status: "success" | "error";
  httpStatus?: number;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  creditsDebited?: number;
  fallbackUsed: boolean;
  errorMessage?: string;
}) {
  try {
    const admin = getSupabaseAdmin();
    if (!admin) return;
    await admin.from("ai_provider_logs").insert({
      function_name: entry.functionName,
      system_slug: entry.systemSlug ?? null,
      unit_id: entry.unitId ?? null,
      provider: entry.provider,
      model: entry.model ?? null,
      status: entry.status,
      http_status: entry.httpStatus ?? null,
      duration_ms: entry.durationMs,
      prompt_tokens: entry.promptTokens ?? null,
      completion_tokens: entry.completionTokens ?? null,
      total_tokens: entry.totalTokens ?? null,
      estimated_cost_usd: entry.estimatedCostUsd ?? null,
      credits_debited: entry.creditsDebited ?? null,
      fallback_used: entry.fallbackUsed,
      error_message: entry.errorMessage ?? null,
    });
  } catch (e) {
    console.error("[ai-fallback] failed to log:", e);
  }
}

async function callGateway(url: string, apiKey: string, opts: {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs: number;
  tools?: unknown;
  toolChoice?: unknown;
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const body: Record<string, unknown> = { model: opts.model, messages: opts.messages };
    if (opts.temperature !== undefined) body.temperature = opts.temperature;
    if (opts.maxTokens !== undefined) body.max_tokens = opts.maxTokens;
    if (opts.tools !== undefined) body.tools = opts.tools;
    if (opts.toolChoice !== undefined) body.tool_choice = opts.toolChoice;

    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

function shouldFallback(httpStatus: number): boolean {
  return httpStatus === 402 || httpStatus === 429 || httpStatus >= 500;
}

export async function chatWithFallback(opts: ChatOptions): Promise<ChatResult> {
  const {
    functionName, unitId, userId, systemSlug, messages,
    preferredModel = "google/gemini-2.5-flash",
    openaiFallbackModel = "gpt-4o-mini",
    temperature, maxTokens, timeoutMs = 30_000, tools, toolChoice,
    creditsToDebit = 1, disableFallback = false,
  } = opts;

  const lovableKey = Deno.env.get("LOVABLE_API_KEY");
  const openaiKey = Deno.env.get("OPENAI_API_KEY");

  let reservationId: string | undefined;
  let reservationSettled = false;
  let refundReason = "unhandled_error";

  if (systemSlug) {
    const res = await reserveAISystem({
      systemSlug,
      amount: creditsToDebit,
      model: lovableKey ? preferredModel : openaiFallbackModel,
      userId,
      unitId,
      metadata: { function: functionName },
    });
    if (!res.ok) {
      const err = new Error(`AI_GATE_BLOCKED:${res.reason ?? "UNKNOWN"}`);
      (err as any).code = res.reason;
      (err as any).available = res.available ?? 0;
      await logAttempt({
        functionName, systemSlug, unitId,
        provider: lovableKey ? "lovable" : "openai",
        model: lovableKey ? preferredModel : openaiFallbackModel,
        status: "error", durationMs: 0, fallbackUsed: false, creditsDebited: 0,
        errorMessage: `GATE_BLOCKED:${res.reason ?? "UNKNOWN"}`,
      });
      throw err;
    }
    reservationId = res.reservationId;
  }

  try {
    if (!lovableKey && !openaiKey) {
      refundReason = "no_api_key";
      throw new Error("Neither LOVABLE_API_KEY nor OPENAI_API_KEY is configured");
    }

    let lovableError: string | undefined;
    let lovableStatus = 0;

    if (lovableKey) {
      const t0 = Date.now();
      try {
        const { status, body } = await callGateway(
          "https://ai.gateway.lovable.dev/v1/chat/completions",
          lovableKey,
          { model: preferredModel, messages, temperature, maxTokens, timeoutMs, tools, toolChoice },
        );
        lovableStatus = status;

        if (status >= 200 && status < 300) {
          const parsed = JSON.parse(body);
          const message = parsed.choices?.[0]?.message ?? {};
          const text = typeof message.content === "string" ? message.content : "";
          const usage = parsed.usage ?? {};
          const totalTokens = usage.total_tokens ?? 0;
          const cost = await estimateCostUsd(preferredModel, totalTokens);
          const durationMs = Date.now() - t0;

          if (systemSlug && reservationId) {
            const finalized = await finalizeAIReservation({
              reservationId, model: preferredModel,
              tokensInput: usage.prompt_tokens, tokensOutput: usage.completion_tokens,
              costUsd: cost, responseMs: durationMs,
              metadata: { function: functionName, fallback: false },
            });
            reservationSettled = finalized;
          }

          await logAttempt({
            functionName, systemSlug, unitId, provider: "lovable", model: preferredModel,
            status: "success", httpStatus: status, durationMs,
            promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens,
            totalTokens, estimatedCostUsd: cost,
            creditsDebited: systemSlug ? creditsToDebit : 0, fallbackUsed: false,
          });

          return { text, provider: "lovable", model: preferredModel, fallbackUsed: false, totalTokens, message, raw: parsed };
        }

        lovableError = `HTTP ${status}: ${body.slice(0, 500)}`;
        if (!shouldFallback(status) || disableFallback) {
          refundReason = lovableError.slice(0, 120);
          await logAttempt({
            functionName, systemSlug, unitId, provider: "lovable", model: preferredModel,
            status: "error", httpStatus: status, durationMs: Date.now() - t0,
            creditsDebited: 0, fallbackUsed: false, errorMessage: lovableError,
          });
          throw new Error(`Lovable AI error: ${lovableError}`);
        }
      } catch (e) {
        if (!lovableError) lovableError = e instanceof Error ? e.message : String(e);
        if (disableFallback || !openaiKey) {
          refundReason = lovableError.slice(0, 120);
          throw e;
        }
      }

      await logAttempt({
        functionName, systemSlug, unitId, provider: "lovable", model: preferredModel,
        status: "error", httpStatus: lovableStatus || undefined, durationMs: Date.now() - t0,
        creditsDebited: 0, fallbackUsed: false, errorMessage: lovableError,
      });
    } else if (disableFallback) {
      refundReason = "fallback_disabled";
      throw new Error("LOVABLE_API_KEY not configured and fallback disabled");
    }

    if (!openaiKey) {
      refundReason = "openai_not_configured";
      throw new Error(`Lovable failed and OPENAI_API_KEY not configured. Lovable err: ${lovableError}`);
    }

    const isFallback = Boolean(lovableKey);
    const t1 = Date.now();
    try {
      const { status, body } = await callGateway(
        "https://api.openai.com/v1/chat/completions",
        openaiKey,
        { model: openaiFallbackModel, messages, temperature, maxTokens, timeoutMs, tools, toolChoice },
      );

      if (status >= 200 && status < 300) {
        const parsed = JSON.parse(body);
        const message = parsed.choices?.[0]?.message ?? {};
        const text = typeof message.content === "string" ? message.content : "";
        const usage = parsed.usage ?? {};
        const totalTokens = usage.total_tokens ?? 0;
        const cost = await estimateCostUsd(openaiFallbackModel, totalTokens);
        const durationMs = Date.now() - t1;

        if (systemSlug && reservationId) {
          const finalized = await finalizeAIReservation({
            reservationId, model: openaiFallbackModel,
            tokensInput: usage.prompt_tokens, tokensOutput: usage.completion_tokens,
            costUsd: cost, responseMs: durationMs,
            metadata: { function: functionName, fallback: isFallback },
          });
          reservationSettled = finalized;
        }

        await logAttempt({
          functionName, systemSlug, unitId, provider: "openai", model: openaiFallbackModel,
          status: "success", httpStatus: status, durationMs,
          promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens,
          totalTokens, estimatedCostUsd: cost,
          creditsDebited: systemSlug ? creditsToDebit : 0, fallbackUsed: isFallback,
        });

        return { text, provider: "openai", model: openaiFallbackModel, fallbackUsed: isFallback, totalTokens, message, raw: parsed };
      }

      const errMsg = `OpenAI HTTP ${status}: ${body.slice(0, 500)}`;
      refundReason = errMsg.slice(0, 120);
      await logAttempt({
        functionName, systemSlug, unitId, provider: "openai", model: openaiFallbackModel,
        status: "error", httpStatus: status, durationMs: Date.now() - t1,
        creditsDebited: 0, fallbackUsed: isFallback, errorMessage: errMsg,
      });
      throw new Error(errMsg);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      refundReason = errMsg.slice(0, 120);
      await logAttempt({
        functionName, systemSlug, unitId, provider: "openai", model: openaiFallbackModel,
        status: "error", durationMs: Date.now() - t1,
        creditsDebited: 0, fallbackUsed: isFallback, errorMessage: errMsg,
      });
      throw new Error(isFallback ? `Both providers failed. Lovable: ${lovableError}. OpenAI: ${errMsg}` : `OpenAI error: ${errMsg}`);
    }
  } finally {
    // Garantia absoluta: qualquer saída sem finalize bem-sucedido estorna a reserva
    if (reservationId && !reservationSettled) {
      await refundAIReservation(reservationId, refundReason);
    }
  }
}

/** Transcrição real de áudio com reserva 2 fases e estorno garantido em finally{}. */
export async function transcribeWithOpenAI(opts: {
  functionName: string;
  systemSlug: string;
  unitId?: string | null;
  audioBase64: string;
  mimetype: string;
}): Promise<string> {
  const { functionName, systemSlug, unitId } = opts;
  const models = ["gpt-transcribe", "gpt-4o-mini-transcribe"];
  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) throw new Error("OPENAI_API_KEY not configured");

  const mime = String(opts.mimetype || "").split(";")[0].trim().toLowerCase();
  const formats: Record<string, string> = {
    "audio/ogg": "ogg", "application/ogg": "ogg", "audio/opus": "ogg",
    "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a",
    "audio/m4a": "m4a", "audio/x-m4a": "m4a", "video/mp4": "mp4",
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm",
    "video/webm": "webm", "audio/flac": "flac", "audio/x-flac": "flac",
  };
  const extension = formats[mime];
  if (!extension) throw new Error("UNSUPPORTED_AUDIO_FORMAT");
  const encoded = String(opts.audioBase64 || "").replace(/^data:[^,]*,/, "").replace(/\s/g, "");
  if (!encoded || encoded.length > 14_000_000) throw new Error("INVALID_AUDIO_SIZE");
  let binary: string;
  try { binary = atob(encoded); } catch { throw new Error("INVALID_AUDIO_BASE64"); }
  if (!binary.length || binary.length > 10_000_000) throw new Error("INVALID_AUDIO_SIZE");

  const res = await reserveAISystem({
    systemSlug, amount: 1, model: models[0], unitId,
    metadata: { function: functionName, op: "transcribe" },
  });
  if (!res.ok) {
    await logAttempt({
      functionName, systemSlug, unitId, provider: "openai", model: models[0],
      status: "error", durationMs: 0, fallbackUsed: false, creditsDebited: 0,
      errorMessage: "GATE_BLOCKED:" + (res.reason ?? "UNKNOWN"),
    });
    throw new Error("AI_GATE_BLOCKED:" + (res.reason ?? "UNKNOWN"));
  }

  const reservationId = res.reservationId;
  let reservationSettled = false;
  let refundReason = "transcription_error";

  try {
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const audioBlob = new Blob([bytes.buffer], { type: extension === "ogg" ? "audio/ogg" : mime });

    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      let status = 0;
      let err = "TRANSCRIPTION_FAILED";
      let modelUnavailable = false;
      try {
        const body = new FormData();
        body.append("file", audioBlob, "whatsapp." + extension);
        body.append("model", model);
        body.append("language", "pt");
        body.append("response_format", "json");
        const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST", headers: { Authorization: "Bearer " + apiKey },
          body, signal: controller.signal,
        });
        status = response.status;
        const parsed = await response.json().catch(() => null);
        if (response.ok) {
          const transcript = typeof parsed?.text === "string" ? parsed.text.trim() : "";
          const usage = parsed?.usage ?? {};
          const input = Number(usage.input_tokens ?? 0) || 0;
          const output = Number(usage.output_tokens ?? 0) || 0;
          const total = Number(usage.total_tokens ?? input + output) || 0;
          const cost = total > 0 ? await estimateCostUsd(model, total) : 0;
          if (transcript) {
            await finalizeAIReservation({
              reservationId, model, tokensInput: input, tokensOutput: output,
              costUsd: cost, responseMs: Date.now() - t0,
              metadata: { function: functionName, fallback: i > 0 },
            });
            reservationSettled = true;
          } else {
            refundReason = "EMPTY_TRANSCRIPTION";
          }
          await logAttempt({
            functionName, systemSlug, unitId, provider: "openai", model,
            status: transcript ? "success" : "error", httpStatus: status, durationMs: Date.now() - t0,
            promptTokens: input, completionTokens: output, totalTokens: total, estimatedCostUsd: cost,
            creditsDebited: transcript ? 1 : 0, fallbackUsed: i > 0,
            errorMessage: transcript ? undefined : "EMPTY_TRANSCRIPTION",
          });
          return transcript;
        }
        const code = parsed?.error?.code;
        modelUnavailable = status === 404 || (status === 400 && (code === "model_not_found" || code === "invalid_model"));
        err = "TRANSCRIPTION_HTTP_" + status;
      } catch (e) {
        err = e instanceof Error && e.name === "AbortError" ? "TRANSCRIPTION_TIMEOUT" : "TRANSCRIPTION_NETWORK_ERROR";
      } finally {
        clearTimeout(timer);
      }
      refundReason = err;
      await logAttempt({
        functionName, systemSlug, unitId, provider: "openai", model,
        status: "error", httpStatus: status || undefined, durationMs: Date.now() - t0,
        creditsDebited: 0, fallbackUsed: i > 0, errorMessage: err,
      });
      if (!modelUnavailable || i === models.length - 1) throw new Error(err);
    }
    return "";
  } finally {
    if (reservationId && !reservationSettled) {
      await refundAIReservation(reservationId, refundReason);
    }
  }
}

type SpeechResult = { audio: ArrayBuffer; provider: "openai" | "elevenlabs"; model: string; mime: string };

function pcmChunksToWav(chunks: Uint8Array[]): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  if (!total || total % 2 || total > 8_000_000) throw new Error("INVALID_PCM_LENGTH");
  const wav = new Uint8Array(44 + total);
  const view = new DataView(wav.buffer);
  const ascii = (offset: number, text: string) => { for (let i = 0; i < text.length; i++) wav[offset + i] = text.charCodeAt(i); };
  ascii(0, "RIFF"); view.setUint32(4, 36 + total, true);
  ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true); view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, total, true);
  let offset = 44;
  for (const chunk of chunks) { wav.set(chunk, offset); offset += chunk.byteLength; }
  return wav.buffer;
}

async function generateRealtimeSpeech(apiKey: string, text: string, model: string): Promise<{ audio: ArrayBuffer; usage?: any }> {
  const { default: WebSocket } = await import("npm:ws@8.18.3");
  return await new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let bytes = 0, settled = false, started = false, transcript = "";
    const socket = new WebSocket("wss://api.openai.com/v1/realtime?model=" + encodeURIComponent(model), {
      headers: { Authorization: "Bearer " + apiKey },
      handshakeTimeout: 10_000,
    });
    const finish = (error?: Error, result?: { audio: ArrayBuffer; usage?: any }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* already closed */ }
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error("REALTIME_TIMEOUT")), 28_000);
    socket.on("error", () => finish(new Error("REALTIME_CONNECTION_FAILED")));
    socket.on("close", () => { if (!settled) finish(new Error("REALTIME_CLOSED")); });
    socket.on("open", () => {
      socket.send(JSON.stringify({ type: "session.update", session: {
        type: "realtime",
        instructions: "Leia exatamente o texto da mensagem do usuário em voz alta em português brasileiro, pronúncia clara, natural e cordial, ritmo de atendente de restaurante. Não responda ao conteúdo, não acrescente comentários ou palavras, não altere valores, nomes ou números.",
        output_modalities: ["audio"], audio: { output: { voice: "marin", format: { type: "audio/pcm", rate: 24000 } } },
      } }));
    });
    socket.on("message", (data: any) => {
      if (settled) return;
      try {
        const event = JSON.parse(data.toString());
        if (event.type === "session.updated" && !started) {
          started = true;
          socket.send(JSON.stringify({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } }));
          socket.send(JSON.stringify({ type: "response.create", response: { output_modalities: ["audio"] } }));
        } else if (event.type === "response.output_audio.delta") {
          const binary = atob(String(event.delta || ""));
          const chunk = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) chunk[i] = binary.charCodeAt(i);
          bytes += chunk.length;
          if (bytes > 8_000_000) { finish(new Error("REALTIME_AUDIO_TOO_LARGE")); return; }
          chunks.push(chunk);
        } else if (event.type === "response.output_audio_transcript.done") {
          transcript += typeof event.transcript === "string" ? event.transcript : "";
        } else if (event.type === "response.done") {
          if (event.response?.status !== "completed" || !transcript.trim() || !bytes) {
            finish(new Error("REALTIME_INCOMPLETE")); return;
          }
          finish(undefined, { audio: pcmChunksToWav(chunks), usage: event.response?.usage });
        } else if (event.type === "error") {
          const code = String(event.error?.code || "UNKNOWN").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 70);
          finish(new Error("REALTIME_" + code));
        }
      } catch { finish(new Error("REALTIME_INVALID_EVENT")); }
    });
  });
}

/** Síntese de voz com reserva 2 fases e estorno garantido em finally{}. */
export async function synthesizeSpeech(opts: {
  functionName: string; systemSlug: string; unitId?: string | null; text: string;
  elevenLabsKey?: string; elevenLabsVoice?: string;
}): Promise<SpeechResult> {
  const { functionName, systemSlug, unitId } = opts;
  const text = opts.text.trim();
  if (!text) throw new Error("SPEECH_EMPTY_TEXT");

  const res = await reserveAISystem({
    systemSlug, amount: 1, model: "gpt-realtime-2.1-mini", unitId,
    metadata: { function: functionName, op: "tts" },
  });
  if (!res.ok) {
    await logAttempt({
      functionName, systemSlug, unitId, provider: "openai", model: "gpt-realtime-2.1-mini",
      status: "error", durationMs: 0, fallbackUsed: false, creditsDebited: 0,
      errorMessage: "GATE_BLOCKED:" + (res.reason ?? "UNKNOWN"),
    });
    throw new Error("AI_GATE_BLOCKED");
  }

  const reservationId = res.reservationId;
  let reservationSettled = false;
  let refundReason = "speech_error";

  try {
    const openAI = Deno.env.get("OPENAI_API_KEY");
    const customKey = opts.elevenLabsKey;
    const customVoice = opts.elevenLabsVoice;
    const attempts: Array<{ provider: "openai" | "elevenlabs"; model: string; run: () => Promise<{ audio: ArrayBuffer; mime: string; usage?: any }> }> = [];
    const fetchSpeech = async (url: string, headers: Record<string, string>, body: Record<string, unknown>, mime: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 18_000);
      try {
        const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });
        if (!response.ok) throw new Error("SPEECH_HTTP_" + response.status);
        const audio = await response.arrayBuffer();
        if (!audio.byteLength || audio.byteLength > 8_000_000) throw new Error("SPEECH_EMPTY_OR_OVERSIZED");
        return { audio, mime };
      } finally { clearTimeout(timer); }
    };

    if (customKey && customVoice && /^[A-Za-z0-9_-]+$/.test(customVoice)) {
      attempts.push({ provider: "elevenlabs", model: "eleven_multilingual_v2", run: () => fetchSpeech(
        "https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(customVoice) + "?output_format=mp3_22050_32",
        { "xi-api-key": customKey, "Content-Type": "application/json" },
        { text, model_id: "eleven_multilingual_v2", voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: 1 } }, "audio/mpeg") });
    }
    if (openAI) {
      attempts.push({ provider: "openai", model: "gpt-realtime-2.1-mini", run: async () => {
        const result = await generateRealtimeSpeech(openAI, text, "gpt-realtime-2.1-mini");
        return { ...result, mime: "audio/wav" };
      } });
      if (Date.now() < Date.parse("2027-01-06T00:00:00Z")) {
        attempts.push({ provider: "openai", model: "gpt-4o-mini-tts", run: () => fetchSpeech(
          "https://api.openai.com/v1/audio/speech", { Authorization: "Bearer " + openAI, "Content-Type": "application/json" },
          { model: "gpt-4o-mini-tts", voice: "marin", input: text, response_format: "mp3", instructions: "Fale em português brasileiro, com voz natural, clara, cordial e sem alterar o conteúdo." }, "audio/mpeg") });
      }
    }
    const envKey = !customKey ? Deno.env.get("ELEVENLABS_API_KEY") : undefined;
    const envVoice = customVoice && /^[A-Za-z0-9_-]+$/.test(customVoice) ? customVoice : "FGY2WhTYpPnrIDTdsKH5";
    if (envKey) {
      attempts.push({ provider: "elevenlabs", model: "eleven_multilingual_v2", run: () => fetchSpeech(
        "https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(envVoice) + "?output_format=mp3_22050_32",
        { "xi-api-key": envKey, "Content-Type": "application/json" },
        { text, model_id: "eleven_multilingual_v2" }, "audio/mpeg") });
    }
    if (!attempts.length) {
      refundReason = "SPEECH_PROVIDER_NOT_CONFIGURED";
      throw new Error("SPEECH_PROVIDER_NOT_CONFIGURED");
    }

    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i], start = Date.now();
      try {
        const result = await attempt.run();
        const usage = result.usage || {};
        const input = Number(usage.input_tokens || 0) || 0, output = Number(usage.output_tokens || 0) || 0;
        const total = Number(usage.total_tokens || input + output) || 0;
        const cost = total ? await estimateCostUsd(attempt.model, total) : 0;
        await finalizeAIReservation({
          reservationId, model: attempt.model, tokensInput: input, tokensOutput: output,
          costUsd: cost, responseMs: Date.now() - start, metadata: { function: functionName, fallback: i > 0 },
        });
        reservationSettled = true;
        await logAttempt({
          functionName, systemSlug, unitId, provider: attempt.provider, model: attempt.model,
          status: "success", httpStatus: 200, durationMs: Date.now() - start, fallbackUsed: i > 0,
          promptTokens: input, completionTokens: output, totalTokens: total, estimatedCostUsd: cost, creditsDebited: 1,
        });
        return { audio: result.audio, provider: attempt.provider, model: attempt.model, mime: result.mime };
      } catch (err) {
        const message = err instanceof Error ? err.message.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) : "SPEECH_FAILED";
        refundReason = message;
        await logAttempt({
          functionName, systemSlug, unitId, provider: attempt.provider, model: attempt.model,
          status: "error", durationMs: Date.now() - start, fallbackUsed: i > 0, creditsDebited: 0, errorMessage: message,
        });
        if (/SPEECH_HTTP_(401|403|429|402)|REALTIME_(insufficient_quota|rate_limit_exceeded|invalid_api_key)/i.test(message)) break;
      }
    }
    throw new Error("SPEECH_ALL_PROVIDERS_FAILED");
  } finally {
    if (reservationId && !reservationSettled) {
      await refundAIReservation(reservationId, refundReason);
    }
  }
}
