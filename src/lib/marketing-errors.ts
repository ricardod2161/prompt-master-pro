export interface ParsedMarketingError {
  code: string;
  message: string;
  status: number | null;
  openPurchaseModal: boolean;
}

const CODE_MESSAGES: Record<string, string> = {
  NO_CREDITS: "Seus créditos de marketing desta unidade acabaram.",
  AI_WALLET_INSUFFICIENT_CREDITS:
    "O saldo operacional de IA de Marketing na plataforma está zerado no momento. Avise o administrador para recarregar a carteira de IA.",
  SYSTEM_SUSPENDED: "O módulo de IA de Marketing está temporariamente desativado.",
  SYSTEM_BLOCKED: "O módulo de IA de Marketing está bloqueado no momento.",
  SYSTEM_NOT_FOUND: "Módulo de IA de Marketing não configurado na plataforma.",
  FORBIDDEN: "Apenas administradores ou gerentes desta unidade podem gerar imagens de marketing.",
  SUBSCRIPTION_INACTIVE: "Assinatura inativa ou vencida para esta unidade. Regularize o plano para continuar.",
  RATE_LIMITED: "Muitas gerações em sequência. Aguarde alguns minutos e tente novamente.",
  REQUEST_IN_PROGRESS: "Já existe uma geração em andamento para esta solicitação.",
  PROVIDER_RATE_LIMITED: "O provedor de IA atingiu o limite temporário. Aguarde alguns segundos e tente novamente.",
  PROVIDER_TIMEOUT: "Tempo esgotado ao gerar a imagem. Nenhum crédito foi consumido. Tente novamente.",
  PROVIDER_UNAVAILABLE: "O provedor de imagem está indisponível no momento. Nenhum crédito foi consumido.",
  PROVIDER_AUTH_ERROR: "Provedor de imagem não autorizado no servidor. Avise o administrador.",
  PROVIDER_NOT_CONFIGURED: "Nenhum provedor de geração de imagem está configurado no servidor.",
  CREDIT_SERVICE_ERROR: "Serviço de créditos temporariamente indisponível. Tente novamente.",
  STORAGE_UPLOAD_FAILED: "Falha ao salvar a imagem gerada. Nenhum crédito foi consumido.",
  DB_INSERT_FAILED: "Falha ao registrar a imagem na galeria. Nenhum crédito foi consumido.",
  SETTLEMENT_FAILED: "Falha ao confirmar a geração. Nenhum crédito foi consumido. Tente novamente.",
  IMAGE_TOO_LARGE: "A imagem gerada excedeu o limite de 5 MB. Tente novamente.",
  UNAUTHORIZED: "Sessão expirada. Faça login novamente para gerar imagens.",
  VALIDATION_ERROR: "Preencha todos os campos obrigatórios antes de gerar.",
};

export function formatMarketingModelLabel(model?: string | null): string {
  if (!model) return "IA (seleção automática)";
  const normalized = model.toLowerCase();
  if (normalized.includes("gpt-image-1")) return "OpenAI gpt-image-1";
  if (normalized.includes("gemini-3-pro")) return "Gemini 3 Pro";
  if (normalized.includes("gemini-2.5-flash")) return "Gemini 2.5 Flash";
  return model;
}

/**
 * Lê de forma segura o corpo JSON de um erro retornado por `supabase.functions.invoke`
 * (ex: FunctionsHttpError com `error.context` sendo um `Response`) ou do payload `data`.
 */
export async function parseMarketingFunctionError(
  error: unknown,
  data?: Record<string, unknown> | null,
): Promise<ParsedMarketingError> {
  let status: number | null = null;
  let code = "";
  let serverMessage = "";

  if (data && typeof data === "object") {
    if (typeof data.code === "string") code = data.code;
    if (typeof data.error === "string") serverMessage = data.error;
  }

  if (error && typeof error === "object") {
    const errObj = error as { context?: unknown; status?: number; message?: string };
    if (typeof errObj.status === "number") status = errObj.status;

    const ctx = errObj.context;
    if (ctx && typeof ctx === "object" && "status" in ctx && typeof (ctx as Response).status === "number") {
      const resp = ctx as Response;
      status = resp.status;
      try {
        const cloned = typeof resp.clone === "function" ? resp.clone() : resp;
        const body = await cloned.json();
        if (body && typeof body === "object") {
          if (typeof body.code === "string" && !code) code = body.code;
          if (typeof body.error === "string" && !serverMessage) serverMessage = body.error;
        }
      } catch {
        // Response pode não ser JSON (ex: 502 HTML de proxy); segue para fallback seguro
      }
    }
  }

  // Mapeia fallback por status HTTP quando o código explícito não veio
  if (!code && status === 401) code = "UNAUTHORIZED";
  if (!code && status === 403) code = "FORBIDDEN";
  if (!code && status === 429) code = "RATE_LIMITED";
  if (!code && status === 504) code = "PROVIDER_TIMEOUT";

  const message =
    (code && CODE_MESSAGES[code]) ||
    (serverMessage && !serverMessage.toLowerCase().includes("non-2xx") ? serverMessage : "") ||
    "Não foi possível gerar a imagem agora. Nenhum crédito foi consumido. Tente novamente.";

  return {
    code: code || "UNKNOWN_ERROR",
    message,
    status,
    openPurchaseModal: code === "NO_CREDITS",
  };
}
