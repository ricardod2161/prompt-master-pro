// PONTO ÚNICO DE CHAMADA DE IA (gate + provider + debit + log).
// Toda função de IA do sistema DEVE passar por aqui.
//
// [D7 — aprovado 17/12/2026] OpenAI é o provedor PRIMÁRIO (modelo mini);
// o gateway do Lovable vira apenas RESERVA, usado só se OPENAI_API_KEY
// faltar/falhar E LOVABLE_API_KEY estiver configurada.
//
// Ordem obrigatória em cada invocação:
//   1) checkAISystem(systemSlug)  — aborta se bloqueado/sem crédito
//   2) chama OpenAI (fallback Lovable opcional em 402/429/5xx ou sem chave)
//   3) debitAISystem(...)         — debita a carteira do sistema
//   4) grava linha em ai_provider_logs (com credits_debited e system_slug)
//
// Suporta: content string OU array (multimodal: input_audio/image_url),
// tools + tool_choice (function-calling), e desabilitar fallback quando o
// provedor alternativo não conseguir processar o payload.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { debitAISystem, checkAISystem, estimateCostUsd } from "./ai-wallet.ts";

type ChatContent = string | Array<Record<string, unknown>>;
export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: ChatContent; [k: string]: unknown };

interface ChatOptions {
  functionName: string;
  unitId?: string | null;
  userId?: string | null;
  /** Slug do sistema (restaurant, whatsapp, marketing, admin). Obrigatório em produção — sem ele não há gate, débito nem tracking correto. */
  systemSlug?: string;
  messages: ChatMessage[];
  /** Modelo do provedor de reserva (Lovable). Mantido por compatibilidade. */
  preferredModel?: string;
  /** Modelo primário OpenAI. */
  openaiFallbackModel?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Ferramentas (function-calling). Repassadas como estão para o gateway. */
  tools?: unknown;
  toolChoice?: unknown;
  /** Créditos a debitar por chamada (default 1). */
  creditsToDebit?: number;
  /** Se true, não tenta o provedor de reserva ao falhar. */
  disableFallback?: boolean;
}

interface ChatResult {
  text: string;
  provider: "lovable" | "openai";
  model: string;
  fallbackUsed: boolean;
  totalTokens?: number;
  /** Mensagem crua do assistente (inclui tool_calls quando houver). */
  message: any;
  /** JSON completo do provedor. */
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
    const { error } = await admin.from("ai_provider_logs").insert({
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
    if (error) {
      console.error("[ai-fallback] failed to log:", error.message);
    }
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
    const body: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
    };
    if (opts.temperature !== undefined) body.temperature = opts.temperature;
    if (opts.maxTokens !== undefined) body.max_tokens = opts.maxTokens;
    if (opts.tools !== undefined) body.tools = opts.tools;
    if (opts.toolChoice !== undefined) body.tool_choice = opts.toolChoice;

    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const bodyText = await res.text();
    return { status: res.status, body: bodyText };
  } finally {
    clearTimeout(timer);
  }
}

function shouldFallback(httpStatus: number): boolean {
  return httpStatus === 402 || httpStatus === 429 || httpStatus >= 500;
}

interface ProviderSpec {
  provider: "openai" | "lovable";
  url: string;
  apiKey: string;
  model: string;
}

export async function chatWithFallback(opts: ChatOptions): Promise<ChatResult> {
  const {
    functionName,
    unitId,
    userId,
    systemSlug,
    messages,
    preferredModel = "google/gemini-2.5-flash",
    openaiFallbackModel = "gpt-4o-mini",
    temperature,
    maxTokens,
    timeoutMs = 30_000,
    tools,
    toolChoice,
    creditsToDebit = 1,
    disableFallback = false,
  } = opts;

  // ── 1) GATE ───────────────────────────────────────────
  if (systemSlug) {
    const gate = await checkAISystem(systemSlug, creditsToDebit);
    if (!gate.ok) {
      const err = new Error(`AI_GATE_BLOCKED:${gate.reason ?? "UNKNOWN"}`);
      (err as any).code = gate.reason;
      (err as any).available = gate.available ?? 0;
      await logAttempt({
        functionName,
        systemSlug,
        unitId,
        provider: "openai",
        model: openaiFallbackModel,
        status: "error",
        durationMs: 0,
        fallbackUsed: false,
        creditsDebited: 0,
        errorMessage: `GATE_BLOCKED:${gate.reason ?? "UNKNOWN"}`,
      });
      throw err;
    }
  }

  // ── 2) PROVEDORES: OpenAI primário, Lovable reserva (D7) ──
  const openaiKey = Deno.env.get("OPENAI_API_KEY");
  const lovableKey = Deno.env.get("LOVABLE_API_KEY");

  const providers: ProviderSpec[] = [];
  if (openaiKey) {
    providers.push({
      provider: "openai",
      url: "https://api.openai.com/v1/chat/completions",
      apiKey: openaiKey,
      model: openaiFallbackModel,
    });
  }
  if (lovableKey && !disableFallback) {
    providers.push({
      provider: "lovable",
      url: "https://ai.gateway.lovable.dev/v1/chat/completions",
      apiKey: lovableKey,
      model: preferredModel,
    });
  }
  // Sem OPENAI mas com Lovable: a reserva vira o único caminho (não quebra).
  // Sem nenhuma chave: erro nomeando as duas, sem inventar credencial.
  if (providers.length === 0) {
    throw new Error(
      disableFallback
        ? "OPENAI_API_KEY not configured"
        : "OPENAI_API_KEY not configured (LOVABLE_API_KEY reserve also missing)",
    );
  }

  let lastError = "";
  for (let i = 0; i < providers.length; i++) {
    const spec = providers[i];
    const isFallback = i > 0;
    const t0 = Date.now();
    let status = 0;
    let errorMessage: string | undefined;

    try {
      const res = await callGateway(spec.url, spec.apiKey, {
        model: spec.model, messages, temperature, maxTokens, timeoutMs, tools, toolChoice,
      });
      status = res.status;

      if (status >= 200 && status < 300) {
        const parsed = JSON.parse(res.body);
        const message = parsed.choices?.[0]?.message ?? {};
        const text = typeof message.content === "string" ? message.content : "";
        const usage = parsed.usage ?? {};
        const totalTokens = usage.total_tokens ?? 0;
        const cost = await estimateCostUsd(spec.model, totalTokens);
        const durationMs = Date.now() - t0;

        // ── 3) DEBIT ─────────────────────────────────────
        if (systemSlug) {
          await debitAISystem({
            systemSlug, amount: creditsToDebit, model: spec.model,
            tokensInput: usage.prompt_tokens, tokensOutput: usage.completion_tokens,
            costUsd: cost, responseMs: durationMs,
            unitId, userId, metadata: { function: functionName, fallback: isFallback },
          });
        }

        // ── 4) LOG ───────────────────────────────────────
        await logAttempt({
          functionName, systemSlug, unitId,
          provider: spec.provider, model: spec.model,
          status: "success", httpStatus: status, durationMs,
          promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens,
          totalTokens, estimatedCostUsd: cost,
          creditsDebited: systemSlug ? creditsToDebit : 0,
          fallbackUsed: isFallback,
        });

        return {
          text, provider: spec.provider, model: spec.model,
          fallbackUsed: isFallback, totalTokens, message, raw: parsed,
        };
      }

      errorMessage = `HTTP ${status}: ${res.body.slice(0, 500)}`;
      // Erro não transitório (ex.: 400) não adianta trocar de provedor.
      if (!shouldFallback(status)) {
        await logAttempt({
          functionName, systemSlug, unitId,
          provider: spec.provider, model: spec.model,
          status: "error", httpStatus: status,
          durationMs: Date.now() - t0,
          creditsDebited: 0, fallbackUsed: isFallback,
          errorMessage,
        });
        throw new Error(`${spec.provider} AI error: ${errorMessage}`);
      }
    } catch (e) {
      if (!errorMessage) errorMessage = e instanceof Error ? e.message : String(e);
      // Erro já lançado acima (não transitório) não vira fallback.
      if (errorMessage.includes("AI error: HTTP")) throw e;
    }

    lastError = `${spec.provider}: ${errorMessage}`;
    await logAttempt({
      functionName, systemSlug, unitId,
      provider: spec.provider, model: spec.model,
      status: "error", httpStatus: status || undefined,
      durationMs: Date.now() - t0,
      creditsDebited: 0, fallbackUsed: isFallback,
      errorMessage,
    });
    if (i + 1 < providers.length) {
      console.warn(`[ai-fallback] ${spec.provider} failed (${errorMessage}), trying ${providers[i + 1].provider}`);
    }
  }

  throw new Error(`AI providers failed. ${lastError}`);
}

/** Transcrição real de áudio. Ogg/Opus do WhatsApp vai como arquivo, não como chat ou imagem. */
export async function transcribeWithOpenAI(opts: {
  functionName: string;
  systemSlug: string;
  unitId?: string | null;
  audioBase64: string;
  mimetype: string;
}): Promise<string> {
  const { functionName, systemSlug, unitId } = opts;
  const models = ["gpt-transcribe", "gpt-4o-mini-transcribe"];
  const gate = await checkAISystem(systemSlug, 1);
  if (!gate.ok) {
    await logAttempt({ functionName, systemSlug, unitId, provider: "openai", model: models[0],
      status: "error", durationMs: 0, fallbackUsed: false, creditsDebited: 0,
      errorMessage: "GATE_BLOCKED:" + (gate.reason ?? "UNKNOWN") });
    throw new Error("AI_GATE_BLOCKED:" + (gate.reason ?? "UNKNOWN"));
  }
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
        // Preserve wallet tracking; token estimate follows configured pricing.
        const cost = total > 0 ? await estimateCostUsd(model, total) : undefined;
        const debited = await debitAISystem({ systemSlug, amount: 1, model,
          tokensInput: input, tokensOutput: output, costUsd: cost, responseMs: Date.now() - t0,
          unitId, metadata: { function: functionName, fallback: i > 0 } });
        await logAttempt({ functionName, systemSlug, unitId, provider: "openai", model,
          status: transcript ? "success" : "error", httpStatus: status, durationMs: Date.now() - t0,
          promptTokens: input, completionTokens: output, totalTokens: total, estimatedCostUsd: cost,
          creditsDebited: debited ? 1 : 0, fallbackUsed: i > 0,
          errorMessage: transcript ? undefined : "EMPTY_TRANSCRIPTION" });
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
    await logAttempt({ functionName, systemSlug, unitId, provider: "openai", model,
      status: "error", httpStatus: status || undefined, durationMs: Date.now() - t0,
      creditsDebited: 0, fallbackUsed: i > 0, errorMessage: err });
    if (!modelUnavailable || i === models.length - 1) throw new Error(err);
  }
  return "";
}
