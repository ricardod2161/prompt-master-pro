import { describe, it, expect } from "vitest";
import { formatMarketingModelLabel, parseMarketingFunctionError } from "@/lib/marketing-errors";

describe("marketing-errors", () => {
  it("extracts JSON error code and message from FunctionsHttpError context Response", async () => {
    const response = new Response(
      JSON.stringify({
        code: "AI_WALLET_INSUFFICIENT_CREDITS",
        error: "Saldo operacional zerado.",
      }),
      { status: 402, headers: { "Content-Type": "application/json" } },
    );
    const err = { message: "Edge Function returned a non-2xx status code", context: response };

    const parsed = await parseMarketingFunctionError(err, null);
    expect(parsed.code).toBe("AI_WALLET_INSUFFICIENT_CREDITS");
    expect(parsed.status).toBe(402);
    expect(parsed.openPurchaseModal).toBe(false);
    expect(parsed.message).toContain("carteira de IA");
  });

  it("sets openPurchaseModal=true only for unit NO_CREDITS", async () => {
    const response = new Response(
      JSON.stringify({ code: "NO_CREDITS", error: "Créditos esgotados." }),
      { status: 402, headers: { "Content-Type": "application/json" } },
    );
    const parsed = await parseMarketingFunctionError({ context: response }, null);
    expect(parsed.code).toBe("NO_CREDITS");
    expect(parsed.openPurchaseModal).toBe(true);
  });

  it("maps 403 FORBIDDEN without exposing raw non-2xx message", async () => {
    const response = new Response(
      JSON.stringify({ code: "FORBIDDEN", error: "Sem permissão" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
    const parsed = await parseMarketingFunctionError(
      { message: "Edge Function returned a non-2xx status code", context: response },
      null,
    );
    expect(parsed.code).toBe("FORBIDDEN");
    expect(parsed.status).toBe(403);
    expect(parsed.message).toContain("administradores ou gerentes");
  });

  it("handles non-JSON 502 proxy responses safely", async () => {
    const response = new Response("<html>Bad Gateway</html>", { status: 502 });
    const parsed = await parseMarketingFunctionError(
      { message: "Edge Function returned a non-2xx status code", context: response },
      null,
    );
    expect(parsed.status).toBe(502);
    expect(parsed.message).not.toContain("non-2xx");
    expect(parsed.message).toContain("Nenhum crédito foi consumido");
  });

  it("formats model labels honestly", () => {
    expect(formatMarketingModelLabel(null)).toBe("IA (seleção automática)");
    expect(formatMarketingModelLabel("gpt-image-1")).toBe("OpenAI gpt-image-1");
    expect(formatMarketingModelLabel("google/gemini-3-pro-image-preview")).toBe("Gemini 3 Pro");
  });
});
