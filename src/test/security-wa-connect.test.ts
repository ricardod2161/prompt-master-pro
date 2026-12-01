/**
 * Conexão do WhatsApp por QR Code — regras de acesso da função whatsapp-connect.
 */
import { describe, it, expect } from "vitest";

const URL = (import.meta.env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL) as string;
const ANON = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string;
const UNIT = "ed3783ad-826a-46c2-a9a9-87d6e7fcd809";

async function call(body: unknown, auth?: string) {
  const res = await fetch(`${URL}/functions/v1/whatsapp-connect`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify(body),
  });
  return res.status;
}

describe("whatsapp-connect: acesso", () => {
  it("rejeita corpo inválido com 400", async () => {
    expect(await call({ action: "hack", unitId: UNIT })).toBe(400);
  }, 30_000);
  it("rejeita anônimo com 401", async () => {
    expect(await call({ action: "start", unitId: UNIT })).toBe(401);
  }, 30_000);
  it("rejeita chave pública usada como sessão com 401", async () => {
    expect(await call({ action: "logout", unitId: UNIT }, `Bearer ${ANON}`)).toBe(401);
  }, 30_000);
});
